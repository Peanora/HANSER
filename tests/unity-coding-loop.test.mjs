import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { runRepoVerifyCommand } from '../lib/agentic/brownfield.mjs';

const legacy = [
  "import {mkdirSync, writeFileSync, existsSync} from 'node:fs';",
  "const suite=process.env.TASKFLOW_UNITY_TEST_PLATFORM || 'EditMode';",
  "if(process.env.TASKFLOW_UNITY_TEST_FILTER) throw Error('leaked filter');",
  "if(suite==='PlayMode' && !existsSync('Library/DataStore/blob')) throw Error('cold');",
  "mkdirSync('Library/DataStore',{recursive:true});",
  "for(const file of ['ArtifactDB','SourceAssetDB','DataStore/blob']) writeFileSync('Library/'+file,'ok');",
  "mkdirSync('Logs/taskflow-verify',{recursive:true});",
  "const xml='Logs/taskflow-verify/'+suite.toLowerCase()+'-results-'+Date.now()+'-'+process.pid+'.xml';",
  "const name=suite+'.City.Bake';",
  "writeFileSync(xml,'<test-run result=\"Failed\" total=\"2\" passed=\"0\" failed=\"1\" inconclusive=\"1\"><test-case result=\"Failed\" fullname=\"'+name+'\"><failure><message>bad</message></failure></test-case></test-run>');",
  "console.log('[unity-tests] '+suite+' total=2 failed=1');",
  "console.error('- FAIL '+name+': bad');",
  "throw Error(suite+' 未全部通过，退出码 2');",
].join('\n');

async function fixture(t,source) {
  const root=await mkdtemp(path.join(os.tmpdir(),'tf-loop-'));
  const cwd=path.join(root,'repo');
  const env=process.env;
  process.env={...env,UNITY_EDITOR_PATH:process.execPath,TASKFLOW_UNITY_CACHE_DIR:root,
    TASKFLOW_UNITY_CACHE_ROOT:path.join(root,'cache'),TASKFLOW_UNITY_TEST_FILTER:'Injected',
    TASKFLOW_UNITY_TEST_PLATFORM:'PlayMode'};
  delete process.env.TASKFLOW_UNITY_COLLECT_BOTH;
  t.after(async()=>{process.env=env;await rm(root,{recursive:true,force:true,maxRetries:4});});
  for (const name of ['ProjectSettings','Packages','scripts']) await mkdir(path.join(cwd,name),{recursive:true});
  await writeFile(path.join(cwd,'ProjectSettings/ProjectVersion.txt'),'m_EditorVersion: 6000.6.5f1');
  await writeFile(path.join(cwd,'Packages/packages-lock.json'),'{}');
  const script=path.join(cwd,'scripts/run-unity-tests.mjs');
  await writeFile(script,source);
  const run=(opts={})=>runRepoVerifyCommand(cwd,'node scripts/run-unity-tests.mjs',{
    runSource:'coding',skipFastUnityCompile:true,snapshot:{exists:true,isGitRepo:true,worktreeDirty:false,worktreePath:cwd},...opts,
  });
  return {root,run,script};
}

test('frozen EditMode failure supplements PlayMode once in the same warm probe only for coding',async t=>{
  const {run,script}=await fixture(t,legacy);
  const result=await run();
  assert.equal(result.ok,false);
  assert.equal(result.cleanTestFailure,true);
  assert.equal(result.unityCache.saved,true);
  for (const platform of ['EditMode','PlayMode']) {
    assert.match(result.stderr,new RegExp('- FAIL '+platform+'.City.Bake','u'));
    assert.match(result.diagnostics,new RegExp('- FAIL '+platform+'.City.Bake','u'));
    assert.equal(result.stdout.split('[unity-tests] '+platform).length,2);
  }
  for (const options of [{independent:true},...['api_test','e2e_test','review','release'].map(runSource=>({runSource}))]) {
    const independent=await run(options);
    assert.equal(independent.ok,false);
    assert.match(independent.stdout,/EditMode/u);
    assert.doesNotMatch(independent.stdout,/PlayMode/u);
  }
  process.env.TASKFLOW_UNITY_COLLECT_BOTH='0';
  assert.doesNotMatch((await run()).stdout,/PlayMode/u);
  assert.equal(await readFile(script,'utf8'),legacy);
});

test('a pre-selector frozen script uses the host PlayMode template for diagnostics, never for acceptance',async t=>{
  const {root,script,run}=await fixture(t,legacy.replace('process.env.TASKFLOW_UNITY_TEST_PLATFORM','undefined'));
  const shim=path.join(root,'editor.mjs');
  await writeFile(shim,[
    "import child from 'node:child_process';",
    "import {syncBuiltinESMExports} from 'node:module';",
    "import {writeFileSync,existsSync} from 'node:fs';",
    "child.spawnSync=(_,args)=>{",
    " if(args[args.indexOf('-testPlatform')+1]!=='PlayMode'||args.includes('-testFilter')||!existsSync('Library/DataStore/blob')) throw Error('bad probe');",
    " writeFileSync(args[args.indexOf('-testResults')+1],'<test-run result=\"Passed\" total=\"1\" passed=\"1\" failed=\"0\"></test-run>');",
    " return {status:0};",
    "};syncBuiltinESMExports();",
  ].join('\n'));
  process.env.NODE_OPTIONS='--import='+pathToFileURL(shim).href;
  const original=await readFile(script,'utf8');
  const result=await run();
  assert.equal(result.ok,false);
  assert.equal(result.cleanTestFailure,true);
  assert.match(result.stdout,/EditMode[\s\S]+PlayMode total=1 passed=1/u);
  assert.equal(await readFile(script,'utf8'),original);
});

test('no second PlayMode after a full sweep, compile error, or missing XML',async t=>{
  const {run,script}=await fixture(t,legacy);
  for(const extra of ["console.error('Compilation failed');","console.log('[unity-tests] PlayMode total=0');",
    "console.error('Scripts have compiler errors');","console.error('Assets/X.cs(1,1): error CS1001');","process.exit(1);"]) {
    await writeFile(script,legacy.replace('throw Error(suite+',extra+'\nthrow Error(suite+'));
    const result=await run();
    assert.equal(result.ok,false);
    assert.doesNotMatch(result.stderr,/PlayMode.City/u);
    assert.equal(result.unityCache.saved,false);
    assert.ok(result.unityCache.skipSaveReason);
  }
});

test('inconclusive prechecks fall through to one unfiltered sweep, only real failures short circuit',async t=>{
  const {run}=await fixture(t,"console.log(process.env.TASKFLOW_UNITY_TEST_FILTER || process.env.TASKFLOW_UNITY_TEST_PLATFORM || 'full')");
  const precheck=outcome=>run({priorFailureText:'[unity-tests] EditMode failed=1\n- FAIL City.Test: bad',
    runFilteredTest:async()=>outcome});
  for (const outcome of [
    {ok:false,failures:['Unity timeout']},{ok:false,total:3,failed:1,timedOut:true},
    {ok:false,total:1,failed:1,terminationConfirmed:false},{ok:false,total:1,failed:1,cleanTestFailure:false},
    {ok:false,noMatches:true},{ok:false,total:3,failed:0,failures:['Unity exit 1']},{ok:true},
  ]) {
    const result=await precheck(outcome);
    assert.equal(result.ok,true,JSON.stringify(outcome));
    assert.equal(result.stdout.trim(),'full');
  }
  for(const outcome of [{ok:false,total:2,failed:1,cleanTestFailure:true,failures:['- FAIL City.Test: bad']},
    {ok:false,total:0,failed:0,compileError:true,failures:['Assets/Foo.cs: error CS0029']}]) {
    const result=await precheck(outcome);
    assert.equal(result.ok,false);
    assert.equal(result.fastFilteredPrecheck,true);
    assert.ok(result.stderr.includes(outcome.failures[0]));
  }
});

test('failed-first includes prior cases beyond the eight-name preview and batches by filter length',async t=>{
  const {run}=await fixture(t,"console.log(process.env.TASKFLOW_UNITY_TEST_FILTER || process.env.TASKFLOW_UNITY_TEST_PLATFORM || 'full')");
  const names=Array.from({length:12},(_,i)=>'City.Tests.LegacyCase'+i);
  const priorFailureText=['[unity-tests] PlayMode total=12 failed=12',...names.map(n=>'- FAIL '+n+': bad')].join('\n');
  const groups=[];
  const result=await run({priorFailureText,runFilteredTest:async ({platform,testFilter})=>{
    groups.push({platform,testFilter});
    return {ok:true};
  }});
  assert.deepEqual(groups.flatMap(row=>row.testFilter.split(';')),names);
  assert.ok(groups.every(row=>row.platform==='PlayMode' && row.testFilter.length<=200));
  assert.equal(result.stdout.trim(),'full');
});
