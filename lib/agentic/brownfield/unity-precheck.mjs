import { projectVerificationCacheRoot } from '../../runtime/unity-probe-cache.mjs';
import { fastCheckUnityCSharp } from '../../runtime/unity-fast-compile.mjs';
import { runFilteredUnityTest, unityCompilerError, validUnityFilter } from '../../runtime/unity-quick-check.mjs';
import { buildFailedRepoTestResult } from '../workflow/brownfield-verification.mjs';
import { withEphemeralVerifyWorkspace } from './verify-workspace.mjs';

export function traceCompileSkip(check,tracer) {
  if (check.skipped && check.reason !== 'not_unity_project') tracer?.log?.('coding','warn','unity_fast_compile_skipped',check.reason);
}

export async function maybeFailFastUnityCompile({ parsed, cwd, opts, preSnapshot, baseCommitSha, rollbackId, runSource }) {
  const isUnityRunner = parsed.args.some(arg => /(?:^|[\\/])run-unity-tests\.mjs$/iu.test(arg));
  if (runSource !== 'coding' || opts.independent || !isUnityRunner || opts.skipFastUnityCompile === true) return null;
  const cacheRoot=await projectVerificationCacheRoot(cwd,opts.dataDir).catch(()=>null);
  const fastCompile = await fastCheckUnityCSharp({ worktreePath: cwd, repoPath: opts.repoPath || cwd, cacheRoot, signal: opts.signal });
  traceCompileSkip(fastCompile,opts.tracer);
  if (fastCompile.skipped || fastCompile.ok) return null;
  opts.tracer?.log?.(
    runSource,
    'warn',
    'unity_fast_compile',
    `Roslyn 离线编译预检在 ${(fastCompile.durationMs / 1000).toFixed(1)}s 内拦截到 ${fastCompile.errors.length} 个 C# 错误（跳过 6 分钟 Unity 启动）。`,
  );
  return buildFailedRepoTestResult({
    command: parsed.command,
    stderr: fastCompile.errorsText,
    errorCode: 'unity_fast_compile_error',
    actualExecuted: true,
    worktreePath: cwd,
    snapshot: preSnapshot,
    baseCommitSha,
    rollbackId,
    runSource,
  });
}

export function extractFailedUnityTests(failureText,limit=8) {
  const names = new Set(), hints = new Set(), failed = new Set();
  for (const line of String(failureText || '').split(/\r?\n/u)) {
    const name = /(?:^|\s)- FAIL\s+([\w.+]+)(?:\(.*?\))?\s*:/u.exec(line)?.[1];
    if (name && names.size < limit) names.add(name);
    const platform = /\b(EditMode|PlayMode)\b/u.exec(line)?.[1];
    if (!platform) continue;
    hints.add(platform);
    if (/\bfailed=[1-9]/u.test(line)) failed.add(platform);
  }
  return { names:[...names], platforms:names.size ? [...(failed.size ? failed : hints)] : [] };
}

function filterGroups(names) {
  const groups = [];
  for (const name of names.filter(validUnityFilter)) {
    const combined = [groups.at(-1),name].join(';');
    if (groups.length && combined.length <= 200) groups[groups.length-1] = combined;
    else groups.push(name);
  }
  return groups;
}

function confirmedPrecheckFailure(result) {
  if (result.timedOut || result.stopReason || result.signal || result.killed || result.aborted ||
      result.terminationConfirmed===false) return false;
  const details = [result.error,...result.failures || []].join('\n');
  if (/Unity timeout|ETIMEDOUT/iu.test(details)) return false;
  if (result.compileError || unityCompilerError.test(details)) return true;
  if (result.cleanTestFailure !== undefined) return result.cleanTestFailure === true;
  // Older adapters only returned counts and the failing case lines.
  return result.failed > 0 && result.total >= result.failed && /^- FAIL /mu.test(details);
}

async function checkPriorCases(dir, groups, platforms, opts) {
  const run = opts.runFilteredTest || runFilteredUnityTest;
  const log = entry=>opts.tracer?.log?.('coding','info','unity_library_cache',entry);
  for (const testFilter of groups) {
    let matched = false;
    for (const platform of platforms) {
      const result = await run({cwd:dir,repoPath:opts.repoPath,signal:opts.signal,platform,testFilter,
        ephemeralStage:true,probeMounts:opts.probeMounts,timeoutMs:opts.quickTestTimeoutMs,log});
      if (result.ok) {
        matched = true;
        continue;
      }
      // With no platform hint a test may only exist in the other suite.
      if (result.noMatches) continue;
      if (!confirmedPrecheckFailure(result)) {
        opts.tracer?.log?.('coding','warn','unity_filtered_inconclusive',String(result.failures));
        return null;
      }
      return ['[unity-tests] '+platform+' total='+result.total+' failed='+result.failed,
        ...(result.failures || []),result.error].filter(Boolean).join('\n');
    }
    if (!matched) {
      opts.tracer?.log?.('coding','warn','unity_filter_unmatched',testFilter);
      return null;
    }
  }
  return null;
}

export async function failedFirst({parsed,cwd,opts,preSnapshot,baseCommitSha,rollbackId,runSource}) {
  if (runSource !== 'coding' || opts.independent || opts.skipFailedFirstCheck === true
    || !parsed.args.some(arg => /(?:^|[\\/])run-unity-tests\.mjs$/iu.test(arg))) return null;
  const {names,platforms} = extractFailedUnityTests(opts.priorFailureText,24);
  const groups = filterGroups(names);
  if (!groups.length) return null;
  const start = Date.now();
  const targets = platforms.length ? platforms : ['EditMode','PlayMode'];
  const stderr = await withEphemeralVerifyWorkspace(cwd,(dir,probeMounts)=>
    checkPriorCases(dir,groups,targets,{...opts,probeMounts,repoPath:opts.repoPath || cwd}),false)
    .catch(err=>{
      opts.tracer?.log?.('coding','warn','unity_filtered_unavailable',err.message || String(err));
      return null;
    });
  opts.signal?.throwIfAborted();
  if (!stderr) return null;
  const failure = buildFailedRepoTestResult({command:parsed.command,stderr,actualExecuted:true,
    durationMs:Date.now()-start,errorCode:'unity_filtered_precheck_failed',worktreePath:cwd,
    snapshot:preSnapshot,baseCommitSha,rollbackId,runSource});
  return {...failure,stderr,fastFilteredPrecheck:true};
}
