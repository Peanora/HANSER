import { classifyHostException, hostVerificationFailure } from '../../runtime/unity-readiness.mjs';
import { verificationCacheRoot } from '../../runtime/unity-probe-cache.mjs';
import { withVerificationFixtures } from '../../runtime/verification-fixtures.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { withPersistentVerifyStage } from '../../runtime/incremental-verify-stage.mjs';
import { unitySetting } from '../../runtime/project-compat.mjs';
import { readProjectManifest } from '../../runtime/project-manifest.mjs';
import { withUnityCache } from '../../runtime/unity-library-cache.mjs';
import { attachBrownfieldTestMetadata, buildFailedRepoTestResult, inspectWorktreeVerificationState, parseVerifyCommand, partialTest } from '../workflow/brownfield-verification.mjs';
import { visualFingerprints } from '../workflow/visual-qa-loop.mjs';
import { failedFirst, maybeFailFastUnityCompile } from './unity-precheck.mjs';
import { execParsedVerifyCommand } from './verify-process.mjs';
import { withEphemeralVerifyWorkspace } from './verify-workspace.mjs';

const digestText = value=>createHash('sha256').update(String(value ?? '')).digest('hex');

async function detectHeadMutationDuringTest(preSnapshot, cwd, command, result) {
  if (!preSnapshot.isGitRepo || !preSnapshot.headCommitSha) return;
  const postSnapshot = await inspectWorktreeVerificationState({
    worktreePath: cwd,
    verifyCommandOverride: command,
    includeDiff: false,
  });
  if (postSnapshot.headCommitSha && postSnapshot.headCommitSha !== preSnapshot.headCommitSha) {
    result.ok = false;
    result.exitCode = result.exitCode || 1;
    result.errorCode = 'worktree_head_changed_during_test';
    result.stderr = `${result.stderr}\n测试执行期间工作区 HEAD 发生变化（${preSnapshot.headCommitSha.slice(0, 10)} → ${postSnapshot.headCommitSha.slice(0, 10)}）。`.trim();
  }
}

function cachedVerify(root,dir,opts,verify,cacheRoot=undefined) {
  return withUnityCache(dir,opts.repoPath || root,verify,
    entry=>opts.tracer?.log?.(opts.runSource || 'coding','info','unity_library_cache',entry),cacheRoot);
}

function independentUnity(parsed,opts) {
  return (opts.independent || (opts.runSource && opts.runSource !== 'coding'))
    && parsed.args.some(arg=>/(?:^|[\\/])run-unity-tests\.mjs$/iu.test(arg));
}

async function playModeCommand(parsed,dir) {
  const script = parsed.args.find(arg=>/^(?:\.\/)?(?:scripts\/)?run-unity-tests\.mjs$/iu.test(arg.replaceAll('\\','/')));
  if (!script) return null;
  const file = path.resolve(dir,script);
  if (path.relative(file,await realpath(file))) return null;
  const source = await readFile(file,'utf8');
  if (/(?:HANSER|TASKFLOW)_UNITY_TEST_PLATFORM/u.test(source)) return parsed;
  // Pre-selector repositories would just execute EditMode again. Use the
  // host template solely for extra diagnostics after the frozen runner failed.
  if (!/scripts[\\/]/iu.test(script) && !/run\(['"]PlayMode['"]\)/u.test(source)) return null;
  const host = fileURLToPath(new URL('../../runtime/templates/run-unity-tests.mjs',import.meta.url));
  return {...parsed,executable:process.execPath,args:[host],useShell:false};
}

function appendPlayMode(first,extra) {
  const combined = key=>[first[key],extra[key]].filter(Boolean).join('\n');
  const clean = !extra.editModeOnly && (extra.ok || extra.cleanTestFailure);
  return {...first,editModeOnly:false,cleanTestFailure:Boolean(clean),
    ...(!clean && {skipSaveReason:extra.skipSaveReason || 'playmode_collection_failed'}),
    timedOut:extra.timedOut,durationMs:first.durationMs+extra.durationMs,
    stdout:combined('stdout'),stderr:combined('stderr'),diagnostics:combined('diagnostics')};
}

const UNITY_TIMEOUT_LOG_DIRS = Object.freeze([
  ['Logs', 'taskflow-verify'],
  ['Logs', 'hanser-verify'],
]);

// Legacy standalone logs have no runner PID. Live verification uses only
// unityTimeoutDiagnostics inside verify-process, while the PID is still known.
async function newestLegacyUnityLogPath(dir) {
  const candidates = [];
  for (const segments of UNITY_TIMEOUT_LOG_DIRS) {
    const folder = path.join(dir, ...segments);
    const names = await readdir(folder).catch(() => []);
    for (const name of names) {
      if (!/^unity-(?:editmode|playmode)-\d+\.log$/iu.test(name)) continue;
      const fullPath = path.join(folder, name);
      const info = await stat(fullPath).catch(() => null);
      if (info?.isFile()) candidates.push({ fullPath, name, mtimeMs: info.mtimeMs });
    }
  }
  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return candidates[0] || null;
}

export async function attachUnityTimeoutLogTail(dir, result) {
  if (!result || result.ok) return result;
  const timedOut = result.timedOut === true || /\bETIMEDOUT\b/u.test(String(result.stderr || ''));
  if (!timedOut) return result;
  const latest = await newestLegacyUnityLogPath(dir);
  if (!latest) return result.timedOut ? result : { ...result, timedOut: true };
  const raw = await readFile(latest.fullPath, 'utf8').catch(() => '');
  const lines = raw.split(/\r?\n/u).filter(line => line.trim().length > 0);
  if (!lines.length) return result.timedOut ? result : { ...result, timedOut: true };
  const tail = lines.slice(-40).join('\n').slice(-3200);
  const block = `[unity-timeout-log-tail ${latest.name}]\n${tail}`;
  return {
    ...result,
    timedOut: true,
    stderr: [result.stderr, block].filter(Boolean).join('\n'),
    diagnostics: [result.diagnostics, block].filter(Boolean).join('\n'),
  };
}

async function verifySweep(parsed,dir,timeoutMs,opts,bindings) {
  const first = await execParsedVerifyCommand(parsed,dir,timeoutMs,opts.signal,bindings);
  if (!('editModeOnly' in first) || !first.editModeOnly || independentUnity(parsed,opts) ||
      unitySetting('UNITY_COLLECT_BOTH')==='0') return first;
  const remaining = timeoutMs - first.durationMs;
  if (remaining <= 0) return first;
  try {
    const diagnostic = await playModeCommand(parsed,dir);
    if (!diagnostic) return first;
    const extra = await execParsedVerifyCommand(diagnostic,dir,remaining,opts.signal,{
      ...bindings,HANSER_UNITY_TEST_PLATFORM:'PlayMode',
    });
    return appendPlayMode(first,extra);
  } catch (error) {
    opts.signal?.throwIfAborted();
    return {...first,cleanTestFailure:false,skipSaveReason:'playmode_collection_failed',
      stderr:first.stderr+'\nPlayMode 诊断未完成 '+error.message};
  }
}

// Object identity is host-local. Deserialized checkpoints must verify again.
const issued = new WeakSet();

export function isTrustedFullUnityEvidence(result,bundle,live) {
  const stamp = result?.trustedFullUnityVerify;
  return issued.has(stamp) && result.ok === true && !partialTest(result) &&
    result.runSource === 'coding' && live.dirty === false && !result.worktreeDirty && !live.worktreeDirty &&
    matchesUnityRun(stamp,result,live) && matchesUnityBundle(stamp,result,bundle);
}

function matchesUnityRun(stamp,result,live) {
  return stamp.executionId === result.executionId && stamp.commit === live.headCommitSha &&
    result.commitSha === stamp.commit && result.treeSha === stamp.tree && result.command === live.expectedCommand &&
    stamp.tree === live.treeSha && stamp.commandFingerprint === digestText(live.expectedCommand || '');
}

function matchesUnityBundle(stamp,result,bundle) {
  return bundle?.testResult?.ok === true && !partialTest(bundle.testResult) &&
    bundle.testResult.commitSha === stamp.commit && bundle.testResult.treeSha === stamp.tree &&
    stamp.baseline === digestText(JSON.stringify(result.visualBaseline || {})) &&
    JSON.stringify(bundle?.trustedFullUnityVerify) === JSON.stringify(stamp) &&
    JSON.stringify(bundle?.visualBaseline) === JSON.stringify(result.visualBaseline);
}

async function executeVerifyInTargetDir(parsed, cwd, timeoutMs, preSnapshot, opts) {
  const manifest = await readProjectManifest(cwd);
  const isolatedUnity = independentUnity(parsed,opts);
  const persistent = manifest?.buildCache?.persistentStage === true;
  if (!isolatedUnity && persistent && !parsed.args.some(arg=>arg.endsWith('run-unity-tests.mjs'))) {
    return withPersistentVerifyStage({
      worktreePath: cwd, manifest, signal: opts.signal,
      fn: async ({ stageDir, executionId, verifying }) => {
        await verifying();
        const result = await cachedVerify(cwd,stageDir,opts,()=>verifySweep(parsed, stageDir, timeoutMs, opts, {
          HANSER_EXECUTION_ID: executionId,
          HANSER_UE_RESIDENT: process.env.HANSER_UE_RESIDENT ?? '1',
          HANSER_UE_DAEMON_SCRIPT: fileURLToPath(new URL('../../../scripts/ue-resident-daemon.mjs', import.meta.url)),
          HANSER_CANDIDATE_COMMIT: preSnapshot.headCommitSha || '',
        }));
        return { ...result, executionId };
      },
    });
  }
  const executionId = randomUUID();
  const verifyBindings = { HANSER_EXECUTION_ID:executionId, HANSER_CANDIDATE_COMMIT:preSnapshot.headCommitSha || '' };
  const unity = parsed.args.some(arg=>/(?:^|[\\/])run-unity-tests\.mjs$/iu.test(arg));
  const shouldIsolate = isolatedUnity || (opts.isolateCleanRun !== false && (unity || (preSnapshot.isGitRepo && !preSnapshot.worktreeDirty)));
  const started = Date.now();
  let workspacePrepMs = 0;
  const execute = dir => unity
    ? withVerificationFixtures(cwd,dir,pins=>verifySweep(parsed,dir,timeoutMs,opts,{
        ...verifyBindings,...pins,HANSER_UNITY_ISOLATED_PROJECT:path.resolve(dir),
      }),opts.repoPath)
    : verifySweep(parsed,dir,timeoutMs,opts,verifyBindings);
  const result = await (shouldIsolate ? withEphemeralVerifyWorkspace(cwd, async (dir,mounts)=>{
    workspacePrepMs = Date.now()-started;
    const cacheRoot = unity ? await verificationCacheRoot(mounts,opts.dataDir) : undefined;
    return cachedVerify(cwd,dir,opts,execute,cacheRoot);
  })
    : execParsedVerifyCommand(parsed,cwd,timeoutMs,opts.signal,verifyBindings));
  return reportVerification(result,opts,workspacePrepMs,executionId,shouldIsolate);
}

function reportVerification(result,opts,workspacePrepMs,executionId,shouldIsolate) {
  const timing = result.unityCacheTimings;
  const cache = result.unityCache;
  const verificationTelemetry = {workspacePrepMs,repoVerifyMs:result.durationMs,
    cacheRestoreMs:timing?.cacheRestoreMs ?? 0,cacheSaveMs:timing?.cacheSaveMs ?? 0,
    cacheSkipReason:timing?.cacheSkipReason ?? cache?.skipSaveReason ?? cache?.restoreError ?? null};
  opts.tracer?.log?.(opts.runSource || 'coding','info','verification_phases',JSON.stringify(verificationTelemetry));
  return {...result, executionId,verificationTelemetry,isolatedWorkspace:shouldIsolate};
}

function normalizeVerifyOptions(optionsOrTimeout, _worktreePath = null) {
  const opts = typeof optionsOrTimeout === 'number' ? { timeoutMs: optionsOrTimeout } : (optionsOrTimeout || {});
  const defaultTimeoutMs = Infinity;
  return {
    opts,
    timeoutMs: opts.timeoutMs ?? defaultTimeoutMs,
    runSource: opts.runSource || 'coding',
    baseCommitSha: opts.baseCommitSha || null,
    rollbackId: opts.rollbackId ?? null,
  };
}

export async function runRepoVerifyCommand(worktreePath, verifyCommand, optionsOrTimeout = undefined) {
  const { opts, timeoutMs, runSource, baseCommitSha, rollbackId } = normalizeVerifyOptions(optionsOrTimeout, worktreePath);
  const preSnapshot = opts.snapshot || await inspectWorktreeVerificationState({
    worktreePath,
    baseCommitSha,
    verifyCommandOverride: verifyCommand || null,
    includeDiff: false,
  });

  if (!preSnapshot.exists) {
    return buildFailedRepoTestResult({
      command: verifyCommand || '',
      stderr: preSnapshot.error || `隔离工作区目录不存在：${worktreePath}`,
      errorCode: 'missing_worktree',
      actualExecuted: false,
      worktreePath,
      snapshot: preSnapshot,
      baseCommitSha,
      rollbackId,
      runSource,
    });
  }

  const parsed = parseVerifyCommand(verifyCommand);
  if (!parsed.ok) {
    return buildFailedRepoTestResult({
      command: parsed.command,
      stderr: parsed.error,
      errorCode: parsed.errorCode,
      actualExecuted: false,
      worktreePath,
      snapshot: preSnapshot,
      baseCommitSha,
      rollbackId,
      runSource,
    });
  }

  const cwd = preSnapshot.worktreePath || worktreePath;
  const context = { parsed, cwd, opts, preSnapshot, baseCommitSha, rollbackId, runSource };
  const fastFailure = await maybeFailFastUnityCompile(context) || await failedFirst(context);
  if (fastFailure) return fastFailure;
  const files = await visualFingerprints(cwd).catch(()=>null);
  const result = await executeVerifyInTargetDir(parsed, cwd, timeoutMs, preSnapshot, opts)
    .catch(error=>{ throw classifyHostException(error); });
  if (hostVerificationFailure(result)) result.faultOwner='host';
  await detectHeadMutationDuringTest(preSnapshot, cwd, parsed.command, result);
  const evidence = attachBrownfieldTestMetadata({...result, visualBaseline:files && {head:preSnapshot.headCommitSha,files}}, { snapshot: preSnapshot, worktreePath: cwd, baseCommitSha, rollbackId, runSource });
  return stampFullVerify(opts,files,evidence);
}

function stampFullVerify(opts,files,evidence) {
  if (!opts.snapshot && files && evidence.isolatedWorkspace && evidence.runSource === 'coding' && evidence.ok === true &&
      evidence.exitCode === 0 && !partialTest(evidence) && !evidence.worktreeDirty &&
      evidence.commitSha && evidence.treeSha && evidence.command === 'node scripts/run-unity-tests.mjs' &&
      evidence.fullUnity) {
    const stamp = Object.freeze({isolatedWorkspace:true,unfilteredEnv:true,suitesComplete:true,
      executionId:evidence.executionId,commit:evidence.commitSha,tree:evidence.treeSha,
      commandFingerprint:digestText(evidence.command),baseline:digestText(JSON.stringify(evidence.visualBaseline))});
    issued.add(stamp);
    evidence.trustedFullUnityVerify = stamp;
  }
  return evidence;
}
