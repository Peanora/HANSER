import { createProbeSession } from './unity-probe-session.mjs';
import { validProbeNames, probePatterns, checkProbeCoverage } from './unity-probe-filter.mjs';
import { probeCacheRoot } from './unity-probe-cache.mjs';
import { runProcess } from './managed-process.mjs';
import { editorEnvironment, editorForProject } from './unity-candidate.mjs';
import { cp, lstat, mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { readProjectManifest } from './project-manifest.mjs';
import { resolveEffectiveExternalAssets, syncExternalAssetJunctions, unlinkNestedJunctions } from './external-asset-pool.mjs';
import { fastCheckUnityCSharp } from './unity-fast-compile.mjs';
import { bootstrapReferences, withUnityCache } from './unity-library-cache.mjs';

const platforms = ['EditMode', 'PlayMode'];
const skipProbeDirs = new Set([
  '.git', 'visual-qa', 'node_modules', 'Library', 'Temp', 'Logs', 'UserSettings',
  '.utmp', '.hanser-tmp', 'Saved', 'Intermediate', 'DerivedDataCache',
]);
const tool = {
  name: 'unity_quick_check',
  description: 'Host Unity diagnostics only. Compile C# or run named tests (defaults to EditMode).',
  inputSchema: {
    type: 'object', required: ['mode'], additionalProperties: false,
    properties: {
      mode: { type: 'string', enum: ['compile', 'test'] },
      testPlatform: { type: 'string', enum: platforms },
      testFilter: { type: 'string' },
    },
  },
};

export function validUnityFilter(value) {
  return typeof value === 'string' && /^[\w.+*;-]{1,200}$/u.test(value)
    && value.split(';').every(part => !part.startsWith('-') && /\w/u.test(part));
}

function failedCases(xml) {
  const failures = [];
  for (const item of xml.split('<test-case ').slice(1)) {
    const tag = item.split('>', 1)[0];
    if (!isNUnitFailedResult(/result="([^"]+)"/u.exec(tag)?.[1])) continue;
    const name = /fullname="([^"]+)"/u.exec(tag)?.[1] || 'unknown';
    const detail = item.split('</test-case>', 1)[0].split('<failure>')[1] || '';
    failures.push('- FAIL '+name+': '+detail.replace(/<!\[CDATA\[|\]\]>|<\/?(?:message|stack-trace|failure)>/gu,' ').trim().slice(0,1200));
  }
  return failures;
}

function runSummary(xml) {
  const tag = /<test-run\b[^>]*>/u.exec(xml)?.[0] || '';
  const attrs = Object.fromEntries([...tag.matchAll(/(\w+)="([^"]+)"/gu)].map(m => [m[1],m[2]]));
  const counts = {total:Number(attrs.total || 0),passed:Number(attrs.passed || 0),failed:Number(attrs.failed || 0),
    skipped:Number(attrs.skipped || 0),inconclusive:Number(attrs.inconclusive || 0)};
  const {total,passed,failed,skipped,inconclusive} = counts;
  const complete = total > 0 && Object.values(counts).every(n=>Number.isSafeInteger(n) && n >= 0)
    && passed + failed + skipped + inconclusive === total && xml.trimEnd().endsWith('</test-run>');
  return {attrs,counts,complete};
}

export function isNUnitFailedResult(result) {
  return /^Failed(?:\([^)]*\))?$/u.test(result);
}

export function parseUnityResults(xml) {
  const {attrs,counts,complete} = runSummary(xml);
  const failures = failedCases(xml);
  const ok = complete && attrs.result === 'Passed' && counts.passed === counts.total && attrs.failed === '0' && !failures.length;
  return { ok, ...counts, failures };
}

export function completedAssertionFailure(text,exitCode) {
  // OneTimeSetUp can fail a whole suite without producing one detail per case.
  const {attrs,counts,complete} = runSummary(text);
  return [0,2].includes(exitCode) && complete && isNUnitFailedResult(attrs.result) && counts.failed > 0;
}

export const unityCompilerError = /Scripts have compiler errors|Compilation failed|\berror CS\d+/iu;

import { unitySetting } from './project-compat.mjs';

function quickTimeout(option,warm,mounted) {
  for (const value of [option,unitySetting('UNITY_QUICK_TEST_TIMEOUT_MS')]) {
    const ms = Number(value);
    if (Number.isInteger(ms) && ms > 0 && ms <= 2_147_483_647) return ms;
  }
  if (warm) return 240_000;
  return mounted ? 720_000 : 420_000;
}

function appendProcessFailure(child,log,failures,cleanTestFailure) {
  if (!cleanTestFailure) {
    failures.push('Unity '+(child.stopReason || 'exit '+child.exitCode)+' '+child.stderr.slice(-500));
  }
  if (!cleanTestFailure || !failures.length) {
    const errors = [log,child.stdout,child.stderr].join('\n').split('\n').filter(line=>unityCompilerError.test(line)).slice(-8).join('\n');
    failures.push((errors || log || 'Unity 未返回有效的通过结果。').slice(-2000));
  }
}

function testOutcome(child,text,log) {
  const result = parseUnityResults(text);
  const normal = child.terminationConfirmed && !child.signal && !child.stopReason;
  const compileError = normal && unityCompilerError.test([log,child.stdout,child.stderr].join('\n'));
  const ok = normal && !compileError && child.exitCode === 0 && result.ok;
  const cleanTestFailure = normal && !compileError && completedAssertionFailure(text,child.exitCode);
  const noMatches = normal && !compileError && result.total === 0 && /<test-run\b[^>]*\btotal="0"/u.test(text)
    && text.trimEnd().endsWith('</test-run>');
  if (!ok) appendProcessFailure(child,log,result.failures,cleanTestFailure);
  const passedCases=ok ? [...text.replace(/<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?-->/gu,'')
    .matchAll(/<test-case\s[^>]*?\bfullname="([^"]+)"[^>]*>/gu)].map(m=>m[1]) : [];
  return {...result,ok,passedCases,noMatches,compileError,cleanTestFailure,timedOut:child.stopReason==='timeout',
    terminationConfirmed:child.terminationConfirmed,signal:child.signal,stopReason:child.stopReason};
}

async function launchTests({cwd,platform,testFilter,signal,timeoutMs,isolateWorkspace,ephemeralStage,namedOnly}, dir) {
  const xml = path.join(dir,'results.xml');
  const log = path.join(dir,'unity.log');
  const {exe} = await editorForProject(cwd);
  const args = ['-batchmode',...(platform==='EditMode'?['-nographics']:[]),'-projectPath',cwd,
    '-runTests','-testPlatform',platform,'-testFilter',namedOnly ? probePatterns(testFilter).join(';') : testFilter,
    '-testResults',xml,'-logFile',log];
  const child = await runProcess(exe,args,{cwd:dir,env:editorEnvironment(isolateWorkspace || ephemeralStage ? cwd : undefined),signal,timeoutMs});
  signal?.throwIfAborted();
  const text = await readFile(xml,'utf8').catch(()=>'');
  return testOutcome(child,text,await readFile(log,'utf8').catch(()=>''));
}

async function prepareProbe(cwd, repoPath, dir) {
  const probeDir = path.join(dir, 'project');
  const skip = new Set([...skipProbeDirs].map(name => path.resolve(cwd, name)));
  let links = null;
  async function cleanup() {
    await links?.cleanup?.().catch(() => {});
    await unlinkNestedJunctions(probeDir).catch(() => {});
  }
  try {
    const manifest = await readProjectManifest(repoPath || cwd).catch(() => null)
      || await readProjectManifest(cwd).catch(() => null);
    const mounts = await resolveEffectiveExternalAssets({ manifest });
    links = await syncExternalAssetJunctions(cwd, probeDir, mounts);
    await cp(cwd, probeDir, {
      recursive: true,
      filter: async src => {
        const resolved = path.resolve(src);
        if (skip.has(resolved) || links.skipResolvedPaths.has(resolved)) return false;
        if ((await lstat(src)).isSymbolicLink()) throw Error('Undeclared probe link: '+src);
        return true;
      },
    });
    await links.remount();
    return {project:probeDir,mounts,skip:new Set([...skip,...links.skipResolvedPaths]),cleanup};
  } catch (error) {
    await cleanup();
    throw error;
  }
}

async function withIsolatedProbe(cwd, repoPath, dir, fn) {
  const probe = await prepareProbe(cwd,repoPath,dir);
  try { return await fn(probe.project,probe.mounts); }
  finally { await probe.cleanup(); }
}

export async function runFilteredUnityTest(options) {
  const {cwd,repoPath,platform,testFilter,signal,isolateWorkspace=false} = options;
  if (!platforms.includes(platform) || !validUnityFilter(testFilter)) throw Error('无效的 Unity 测试筛选条件');
  signal?.throwIfAborted();
  const start = Date.now();
  const dir = await mkdtemp(path.join(os.tmpdir(),'tf-unity-check-'));
  try {
    // A previous group may have left a Library in the same probe. Restore never
    // overwrites it, but a later completed group can still publish its import.
    const execIn = async (target, mounts = []) => {
      const run = (project,warm) => (options.launch || launchTests)({
        ...options,cwd:project,timeoutMs:quickTimeout(options.timeoutMs,warm,mounts.length>0),
      },dir);
      const cacheRoot = isolateWorkspace || options.ephemeralStage
        ? await probeCacheRoot(isolateWorkspace ? mounts : options.probeMounts, options.dataDir) : undefined;
      return withUnityCache(target,repoPath || cwd,run,options.log,cacheRoot);
    };
    const result = isolateWorkspace
      ? await withIsolatedProbe(cwd,repoPath,dir,execIn)
      : await execIn(cwd);
    return {...result,durationMs:Date.now()-start};
  } finally {
    await rm(dir,{recursive:true,force:true,maxRetries:8,retryDelay:150}).catch(error => {
      // Windows can keep a handle open after Unity has returned a complete result.
      const message = 'unity_probe_cleanup_failed '+JSON.stringify({dir,code:error.code});
      (options.log || console.warn)(message);
    });
  }
}

function validate(args) {
  if (!args || !['compile','test'].includes(args.mode)
    || Object.keys(args).some(key=>!Object.hasOwn(tool.inputSchema.properties,key))) throw Error('无效的快速自检参数');
  if (args.testPlatform !== undefined && !platforms.includes(args.testPlatform)) throw Error('无效的测试平台');
  if ((args.mode === 'test' || args.testFilter !== undefined) && !validProbeNames(args.testFilter))
    throw Error('请指定有效的 testFilter');
}

function compileReport(result) {
  return {ok:result.ok===true && !result.skipped,diagnosticOnly:true,mode:'compile',durationMs:result.durationMs,
    skipped:Boolean(result.skipped),...(result.skipped ? {reason:result.reason} : {}),
    ...(result.checkedAssemblies ? {checkedAssemblies:result.checkedAssemblies} : {}),
    errorCount:result.errors?.length ?? 0,errorsText:result.errorsText || result.errors?.slice(0,8).join('\n') || result.reason || ''};
}

function useHotEditor(repairCard) {
  const setting = unitySetting('UNITY_HOT_RUNNER');
  return setting === undefined ? Boolean(repairCard) : setting === '1';
}

function workerProbe(hot,compileOnly,start,runFilteredTest,idleTimeoutMs) {
  if (!hot || compileOnly || (!start && runFilteredTest !== runFilteredUnityTest)) return null;
  return createProbeSession({
    prepare:prepareProbe,start,parseResult:testOutcome,cold:runFilteredTest,
    timeout:quickTimeout(undefined,false,true),idleTimeoutMs,
  });
}

export function createUnityQuickCheckBridge({cwd,repoPath,signal,maxCalls=Infinity,compileOnly=false,
  repairCard=false,hot=useHotEditor(repairCard),startHotEditor=undefined,hotIdleTimeoutMs=120000,
  runCompile=fastCheckUnityCSharp,runFilteredTest=runFilteredUnityTest}) {
  const session=workerProbe(hot,compileOnly,startHotEditor,runFilteredTest,hotIdleTimeoutMs);
  const runTest=session?.run || runFilteredTest;
  let calls = 0;
  const reject = error => ({ok:false,diagnosticOnly:true,error});
  const diagnostic=compileOnly ? {
    ...tool,description:'Compile C# after editing. The host runs the complete Unity suites on the integrated commit.',
    inputSchema:{...tool.inputSchema,properties:{mode:{type:'string',enum:['compile']}}},
  } : tool;
  return {tool:diagnostic,compileOnly,async dispose(){await session?.dispose();},async invoke(args, context={}) {
    if (calls++ >= maxCalls) return reject('已达本轮快速自检上限');
    try {
      validate(args);
      if (compileOnly && (args.mode!=='compile' || Object.keys(args).length!==1))
        return reject('最小原型仅预检编译。集成后由宿主独立执行完整测试。');
      const active = context.signal && signal ? AbortSignal.any([signal,context.signal]) : context.signal || signal;
      active?.throwIfAborted();
      const {mode,testPlatform:platform='EditMode',testFilter} = args;
      if (mode === 'compile') {
        const bootstrapRefs = compileOnly ? await bootstrapReferences(cwd,repoPath) : null;
        const result = await runCompile({worktreePath:cwd,repoPath,signal:active,bootstrapRefs,dataDir:context.dataDir,includePredefined:compileOnly});
        return compileReport(result);
      }
      const result = await runTest({cwd,repoPath,platform,testFilter,namedOnly:true,isolateWorkspace:true,signal:active,dataDir:context.dataDir});
      return {...checkProbeCoverage(result,testFilter),diagnosticOnly:true,mode,platform,testFilter};
    } catch (err) {
      return reject(err.message);
    }
  }};
}
