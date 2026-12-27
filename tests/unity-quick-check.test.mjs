import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { createUnityQuickCheckBridge, parseUnityResults, runFilteredUnityTest } from '../lib/runtime/unity-quick-check.mjs';
import { extractFailedUnityTests, runRepoVerifyCommand } from '../lib/agentic/brownfield.mjs';

const priorFailureText = '- FAIL Game.Tests.A: expected 1\n- FAIL Game.Tests.A: actual 0\n[unity-tests] PlayMode total=2 failed=1';

test('failed-first extracts names across stderr/stdout and limits to eight', () => {
  assert.deepEqual(extractFailedUnityTests(priorFailureText), {names:['Game.Tests.A'], platforms:['PlayMode']});
  assert.deepEqual(extractFailedUnityTests('[unity-tests] EditMode failed=1\n- FAIL Game.Test(2,3): mismatch'),
    {names:['Game.Test'],platforms:['EditMode']});
  assert.deepEqual(extractFailedUnityTests('EditMode passed=1'), {names:[], platforms:[]});
  assert.equal(extractFailedUnityTests(Array.from({length:10},(_,i)=>'- FAIL T.'+i+': x').join('\n')).names.length,8);
});

test('quick checks are bounded diagnostic calls with no unfiltered fallback', async () => {
  let runs=0;
  const bridge=createUnityQuickCheckBridge({cwd:'work',repoPath:'repo',maxCalls:8,
    runCompile:async ({worktreePath})=>({ok:false,errors:[worktreePath],errorsText:'CS1000',durationMs:3}),
    runFilteredTest:async ({testFilter,platform})=>{runs++; return {ok:true,total:1,passed:1,failed:0,skipped:0,failures:[],platform,testFilter};}});
  for (const testFilter of ['', '*','A|B','-quit','A'.repeat(201),'A B'])
    assert.equal((await bridge.invoke({mode:'test',testFilter})).ok,false);
  const compile=await bridge.invoke({mode:'compile'});
  assert.equal(compile.errorCount,1);
  assert.equal(compile.diagnosticOnly,true);
  const check=await bridge.invoke({mode:'test',testFilter:'A.B;A.C'});
  assert.equal(check.platform,'EditMode');
  assert.equal(check.diagnosticOnly,true);
  assert.equal(runs,1);
  assert.equal((await bridge.invoke({mode:'compile'})).error,'已达本轮快速自检上限');
});

test('Unity results require completed nonempty passing run and preserve failed case details',()=>{
  const xml='<test-run result="Passed" total="1" passed="1" failed="0" skipped="0"></test-run>';
  assert.ok(parseUnityResults(xml).ok);
  assert.equal(parseUnityResults(xml.replaceAll('1','0')).ok,false);
  assert.equal(parseUnityResults(xml.slice(0,-1)).ok,false);
  const bad='<test-run result="Failed" total="1" passed="0" failed="1"><test-case fullname="A.B" result="Failed"><failure><message><![CDATA[expected 42]]></message></failure></test-case></test-run>';
  assert.match(JSON.stringify(parseUnityResults(bad).failures),/A.B.*expected 42/u);
});

test('frozen runner executes only after successful precheck and always unfiltered for independent checks',async t=>{
  const env = process.env;
  process.env = {...env,TASKFLOW_UNITY_TEST_FILTER:'Injected',TASKFLOW_UNITY_TEST_PLATFORM:'EditMode'};
  t.after(()=>{ process.env=env; });
  const cwd=await mkdtemp(path.join(os.tmpdir(),'tf-fast-'));
  t.after(()=>rm(cwd,{recursive:true,force:true}));
  const file=path.join(cwd,'run-unity-tests.mjs');
  const source="console.log(process.env.TASKFLOW_UNITY_TEST_FILTER || process.env.TASKFLOW_UNITY_TEST_PLATFORM || 'full')";
  await writeFile(file,source);
  let calls=0;
  const opts={runSource:'coding',priorFailureText,skipFastUnityCompile:true,runFilteredTest:async ({platform,testFilter})=>{
    calls++;
    assert.equal(platform,'PlayMode');
    assert.equal(testFilter,'Game.Tests.A');
    return {ok:calls>1,total:1,failed:calls===1?1:0,failures:['- FAIL Game.Tests.A: expected 1']};
  }};
  const run=extra=>runRepoVerifyCommand(cwd,'node run-unity-tests.mjs',{...opts,...extra});
  const fail=await run();
  assert.equal(fail.fastFilteredPrecheck,true);
  assert.equal(fail.actualExecuted,true);
  assert.equal(fail.ok,false);
  assert.match(fail.stderr,/expected 1/u);
  assert.doesNotMatch(fail.stdout,/full/u);
  for (const extra of [{},{skipFailedFirstCheck:true},{independent:true},...['api_test','release','review','e2e_test'].map(runSource=>({runSource}))])
    assert.equal((await run(extra)).stdout.trim(),'full');
  assert.equal(calls,2);
  const renamed=await run({runFilteredTest:async()=>({ok:false,noMatches:true,total:0})});
  assert.equal(renamed.stdout.trim(),'full');
  assert.equal(await readFile(file,'utf8'),source);
  await writeFile(file,"console.error('regression');process.exitCode=1");
  const regression=await run();
  assert.equal(regression.ok,false);
  assert.match(regression.stderr,/regression/u);
  assert.equal(calls,3);
});

test('cancelled quick checks never start host work',async()=>{
  let ran=false;
  const bridge=createUnityQuickCheckBridge({cwd:'work',runCompile:()=>{ran=true;}});
  const result=await bridge.invoke({mode:'compile'},{signal:AbortSignal.abort()});
  assert.equal(result.ok,false);
  assert.equal(ran,false);
});

test('standalone runner passes only the requested platform/filter and defaults to both',async t=>{
  const cwd=await mkdtemp(path.join(os.tmpdir(),'tf-template-'));
  t.after(()=>rm(cwd,{recursive:true,force:true}));
  await mkdir(path.join(cwd,'ProjectSettings'));
  await writeFile(path.join(cwd,'ProjectSettings/ProjectVersion.txt'),'m_EditorVersion: 6000.0.1f1');
  const template=new URL('../lib/runtime/templates/run-unity-tests.mjs',import.meta.url);
  const script=`
    import child from 'node:child_process';
    import {syncBuiltinESMExports} from 'node:module';
    import {writeFileSync} from 'node:fs';
    child.spawnSync=(_,args)=>{
      console.log(JSON.stringify(args));
      writeFileSync(args[args.indexOf('-testResults')+1],'<test-run result="Passed" total="1" passed="1" failed="0"></test-run>');
      return {status:0};
    };
    syncBuiltinESMExports();
    await import(${JSON.stringify(template.href)});
  `;
  const run=(filter,platform)=>spawnSync(process.execPath,['--input-type=module','-e',script],{
    cwd,encoding:'utf8',env:{...process.env,UNITY_EDITOR_PATH:process.execPath,
      TASKFLOW_UNITY_TEST_FILTER:filter,TASKFLOW_UNITY_TEST_PLATFORM:platform},
  });
  const full=run();
  assert.equal(full.status,0,full.stderr);
  assert.match(full.stdout,/EditMode[\s\S]+PlayMode/u);
  assert.doesNotMatch(full.stdout,/-testFilter/u);
  const single=run('A.B','PlayMode');
  assert.equal(single.status,0,single.stderr);
  assert.match(single.stdout,/"-testFilter","A.B"/u);
  assert.doesNotMatch(single.stdout,/EditMode|-nographics/u);
  assert.notEqual(run('A|B','EditMode').status,0);
});

test('isolated quick-check probe never pollutes the agent live copy with Unity outputs', async t => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), 'tf-agent-copy-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  await mkdir(path.join(cwd, 'Assets'), { recursive: true });
  await mkdir(path.join(cwd, 'ProjectSettings'), { recursive: true });
  await writeFile(path.join(cwd, 'Assets/Player.cs'), 'class Player {}');
  await writeFile(path.join(cwd, 'ProjectSettings/ProjectVersion.txt'), 'm_EditorVersion: 6000.6.5f1');
  let probePath = null;
  const result = await runFilteredUnityTest({
    cwd,
    repoPath: cwd,
    platform: 'PlayMode',
    testFilter: 'PlayerTests.Move',
    isolateWorkspace: true,
    launch: async ({ cwd: target }) => {
      probePath = target;
      assert.notEqual(path.resolve(target), path.resolve(cwd));
      await mkdir(path.join(target, 'visual-qa'), { recursive: true });
      await writeFile(path.join(target, 'visual-qa/runtime-proof.json'), '{"ok":true}');
      await writeFile(path.join(target, 'visual-qa/shot.png'), Buffer.from([137, 80, 78, 71]));
      return { ok: true, total: 1, passed: 1, failed: 0, skipped: 0, failures: [] };
    },
  });
  assert.equal(result.ok, true);
  assert.ok(probePath);
  const { existsSync } = await import('node:fs');
  assert.equal(existsSync(path.join(cwd, 'visual-qa')), false);
  assert.equal(existsSync(path.join(cwd, 'Library')), false);
  assert.equal(existsSync(probePath), false);
});

test('runner failure stays red while a fresh assertion warms the next isolated run',async t=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'tf-red-'));
  const cwd=path.join(root,'project');
  const env=process.env;
  process.env={...env,TASKFLOW_UNITY_CACHE_ROOT:path.join(root,'cache')};
  t.after(async()=>{ process.env=env; await rm(root,{recursive:true,force:true,maxRetries:4}); });
  for (const name of ['ProjectSettings','Packages']) await mkdir(path.join(cwd,name),{recursive:true});
  await writeFile(path.join(cwd,'ProjectSettings/ProjectVersion.txt'),'m_EditorVersion: 6000.6.5f1');
  await writeFile(path.join(cwd,'Packages/packages-lock.json'),'{}');
  const file=path.join(cwd,'run-unity-tests.mjs');
  await writeFile(file,[
    "import {mkdirSync,writeFileSync,existsSync} from 'node:fs';",
    "if (existsSync('Library/DataStore/blob')) console.log('warm');",
    "mkdirSync('Logs/taskflow-verify',{recursive:true});",
    "mkdirSync('Library/DataStore',{recursive:true});",
    "for(const name of ['ArtifactDB','SourceAssetDB','DataStore/blob']) writeFileSync('Library/'+name,'ok');",
    "writeFileSync('Logs/taskflow-verify/editmode-results-'+Date.now()+'-'+process.pid+'.xml',",
    "'<test-run result=\"Failed\" total=\"1\" failed=\"1\" passed=\"0\"><test-case result=\"Failed\" fullname=\"Demo.Bad\"><failure><message>bad</message></failure></test-case></test-run>');",
    "console.log('[unity-tests] EditMode total=1 failed=1');",
    "console.error('- FAIL Demo.Bad: bad');",
    "throw Error('EditMode 未全部通过，退出码 2');",
  ].join('\n'));
  const opts={runSource:'coding',skipFastUnityCompile:true,snapshot:{exists:true,isGitRepo:true,worktreeDirty:false,worktreePath:cwd}};
  const run=()=>runRepoVerifyCommand(cwd,'node run-unity-tests.mjs',opts);
  const first=await run();
  assert.equal(first.ok,false);
  assert.equal(first.unityCache.saved,true,first.stderr);
  assert.match(first.diagnostics,/- FAIL Demo.Bad:/u);
  const second=await run();
  assert.equal(second.ok,false);
  assert.equal(second.libraryCacheHit,true);
  assert.match(second.stdout,/warm/u);
});
