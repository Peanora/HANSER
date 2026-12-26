import { runProcess } from './managed-process.mjs';
import { editorEnvironment, editorForProject } from './unity-candidate.mjs';
import { existsSync } from 'node:fs';
import { cp, lstat, mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { readProjectManifest } from './project-manifest.mjs';
import { resolveEffectiveExternalAssets, syncExternalAssetJunctions, unlinkNestedJunctions } from './external-asset-pool.mjs';
import { fastCheckUnityCSharp } from './unity-fast-compile.mjs';
import { withUnityCache } from './unity-library-cache.mjs';

const platforms = ['EditMode', 'PlayMode'];
const skipProbeDirs = new Set([
  '.git', 'visual-qa', 'node_modules', 'Library', 'Temp', 'Logs', 'UserSettings',
  '.utmp', '.taskflow-tmp', 'Saved', 'Intermediate', 'DerivedDataCache',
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
    if (!tag.includes('result="Failed"')) continue;
    const name = /fullname="([^"]+)"/u.exec(tag)?.[1] || 'unknown';
    const detail = item.split('</test-case>', 1)[0].split('<failure>')[1] || '';
    failures.push('- FAIL '+name+': '+detail.replace(/<!\[CDATA\[|\]\]>|<\/?(?:message|stack-trace|failure)>/gu,' ').trim().slice(0,1200));
  }
  return failures;
}

export function parseUnityResults(xml) {
  const tag = /<test-run\b[^>]*>/u.exec(xml)?.[0] || '';
  const attrs = Object.fromEntries([...tag.matchAll(/(\w+)="([^"]+)"/gu)].map(m => [m[1],m[2]]));
  const total = Number(attrs.total || 0);
  const passed = Number(attrs.passed || 0);
  const failed = Number(attrs.failed || 0);
  const failures = failedCases(xml);
  const ok = attrs.result === 'Passed' && total > 0 && passed === total && attrs.failed === '0'
    && !failures.length && xml.includes('</test-run>');
  return { ok, total, passed, failed, skipped:Number(attrs.skipped || 0), failures };
}

export function completedAssertionFailure(text,exitCode) {
  if (![0,2].includes(exitCode) || !/<test-run\b[^>]*\bresult="Failed"/u.test(text)
    || !text.trimEnd().endsWith('</test-run>')) return false;
  const {total,failed,passed,skipped,failures} = parseUnityResults(text);
  return total > 0 && failed > 0 && failed === failures.length && passed+failed+skipped === total;
}

function cleanAssertion(child,text) {
  return child.terminationConfirmed && !child.signal && !child.stopReason && completedAssertionFailure(text,child.exitCode);
}

async function launchTests({cwd,platform,testFilter,signal}, dir) {
  const xml = path.join(dir,'results.xml');
  const log = path.join(dir,'unity.log');
  const {exe} = await editorForProject(cwd);
  const args = ['-batchmode',...(platform==='EditMode'?['-nographics']:[]),'-projectPath',cwd,
    '-runTests','-testPlatform',platform,'-testFilter',testFilter,'-testResults',xml,'-logFile',log];
  const child = await runProcess(exe,args,{cwd:dir,env:editorEnvironment(),signal,timeoutMs:180_000});
  signal?.throwIfAborted();
  const text = await readFile(xml,'utf8').catch(()=>'');
  const result = parseUnityResults(text);
  result.cleanTestFailure = cleanAssertion(child,text);
  if (child.stopReason || child.exitCode !== 0 || !child.terminationConfirmed) {
    result.ok = false;
    result.failures.push('Unity '+(child.stopReason || 'exit '+child.exitCode)+' '+child.stderr.slice(-500));
  } else if (result.total === 0 && text.includes('total="0"') && text.includes('</test-run>')) {
    result.noMatches = true;
  }
  if (!result.ok && (!result.total || !result.failures.length)) {
    const tail = await readFile(log,'utf8').catch(()=>'');
    result.failures.push('Unity 未返回有效的通过结果。'+tail.slice(-2000));
  }
  return result;
}

async function withIsolatedProbe(cwd, repoPath, dir, fn) {
  const probeDir = path.join(dir, 'project');
  const skip = new Set([...skipProbeDirs].map(name => path.resolve(cwd, name)));
  let links = null;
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
    return await fn(probeDir);
  } finally {
    await links?.cleanup?.().catch(() => {});
    await unlinkNestedJunctions(probeDir).catch(() => {});
  }
}

export async function runFilteredUnityTest(options) {
  const {cwd,repoPath,platform,testFilter,signal,isolateWorkspace=false} = options;
  if (!platforms.includes(platform) || !validUnityFilter(testFilter)) throw Error('无效的 Unity 测试筛选条件');
  signal?.throwIfAborted();
  const start = Date.now();
  const dir = await mkdtemp(path.join(os.tmpdir(),'tf-unity-check-'));
  try {
    const execIn = async target => {
      const run = () => (options.launch || launchTests)({...options,cwd:target},dir);
      return existsSync(path.join(target,'Library')) ? await run()
        : await withUnityCache(target,repoPath || cwd,run);
    };
    const result = isolateWorkspace
      ? await withIsolatedProbe(cwd,repoPath,dir,execIn)
      : await execIn(cwd);
    const {ok,total,passed,failed,skipped,failures} = result;
    return {ok,total,passed,failed,skipped,failures,...(result.noMatches ? {noMatches:true} : {}),durationMs:Date.now()-start};
  } finally {
    await rm(dir,{recursive:true,force:true,maxRetries:8,retryDelay:150});
  }
}

function validate(args) {
  if (!args || !['compile','test'].includes(args.mode)
    || Object.keys(args).some(key=>!Object.hasOwn(tool.inputSchema.properties,key))) throw Error('无效的快速自检参数');
  if (args.testPlatform !== undefined && !platforms.includes(args.testPlatform)) throw Error('无效的测试平台');
  if ((args.mode === 'test' || args.testFilter !== undefined) && !validUnityFilter(args.testFilter))
    throw Error('请指定有效的 testFilter');
}

function compileReport(result) {
  return {ok:result.ok && !result.skipped,diagnosticOnly:true,mode:'compile',durationMs:result.durationMs,
    skipped:Boolean(result.skipped),...(result.skipped ? {reason:result.reason} : {}),
    errorCount:result.errors?.length ?? 0,errorsText:result.errorsText || result.errors?.slice(0,8).join('\n') || result.reason || ''};
}

export function createUnityQuickCheckBridge({cwd,repoPath,signal,maxCalls=6,
  runCompile=fastCheckUnityCSharp,runFilteredTest=runFilteredUnityTest}) {
  let calls = 0;
  const reject = error => ({ok:false,diagnosticOnly:true,error});
  return {tool, async invoke(args, context={}) {
    if (calls++ >= maxCalls) return reject('已达本轮快速自检上限');
    try {
      validate(args);
      const active = context.signal && signal ? AbortSignal.any([signal,context.signal]) : context.signal || signal;
      active?.throwIfAborted();
      const {mode,testPlatform:platform='EditMode',testFilter} = args;
      if (mode === 'compile') {
        const result = await runCompile({worktreePath:cwd,repoPath,signal:active});
        return compileReport(result);
      }
      const result = await runFilteredTest({cwd,repoPath,platform,testFilter,isolateWorkspace:true,signal:active});
      return {...result,diagnosticOnly:true,mode,platform,testFilter};
    } catch (err) {
      return reject(err.message);
    }
  }};
}
