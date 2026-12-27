import {unlinkNestedJunctions} from '../lib/runtime/external-asset-pool.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import {mkdir,mkdtemp,readFile,rm,writeFile,symlink} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {beginUnityCache} from '../lib/runtime/unity-library-cache.mjs';
import {fastCheckUnityCSharp} from '../lib/runtime/unity-fast-compile.mjs';

async function fixture(t) {
  const root=await mkdtemp(path.join(os.tmpdir(),'tf-seed-'));
  t.after(()=>rm(root,{recursive:true,force:true,maxRetries:4}));
  const put=async (name,value='data')=>{
    const file=path.join(root,name);
    await mkdir(path.dirname(file),{recursive:true});
    await writeFile(file,value);
  };
  for(const name of ['repo','copy']){
    await put(name+'/ProjectSettings/ProjectVersion.txt','m_EditorVersion: 6000.6.5f1');
    await put(name+'/Packages/packages-lock.json','{}');
  }
  const repoPath=path.join(root,'repo'),worktreePath=path.join(root,'copy'),cacheRoot=path.join(root,'cache');
  const start=dir=>beginUnityCache(dir,repoPath,cacheRoot);
  return {root,put,repoPath,worktreePath,cacheRoot,start};
}

for(const store of ['Artifacts','DataStore']) test(store+' survives clean assertion failure only',async t=>{
  const {put,repoPath,worktreePath,start}=await fixture(t);
  const cache=await start(repoPath);
  for(const name of ['ArtifactDB','SourceAssetDB',store+'/blob','Pipeline/state','Bee/x','Pipeline/TempArtifacts/a',
    'Pipeline/ArtifactDB-lock','Pipeline/SourceAssetDB-lock','Pipeline/a.pid','Pipeline/a.lock','Pipeline/obj/a'])
    await put('repo/Library/'+name);
  await cache.finish(false);
  assert.equal(cache.telemetry.saved,false);
  await cache.finish(false,null,{cleanTestFailure:true,timedOut:true});
  assert.equal(cache.telemetry.saved,false);
  await cache.finish(false,null,{cleanTestFailure:true});
  assert.equal(cache.telemetry.saved,true);
  assert.equal((await start(worktreePath)).telemetry.seeded,true);
  const has=name=>existsSync(path.join(worktreePath,'Library',name));
  assert.ok(has(store+'/blob') && has('Pipeline/state'));
  for(const name of ['Bee','Pipeline/TempArtifacts','Pipeline/ArtifactDB-lock','Pipeline/SourceAssetDB-lock',
    'Pipeline/a.pid','Pipeline/a.lock','Pipeline/obj']) assert.equal(has(name),false);
});

test('native copy resolves repo and snapshot package references without restoring script outputs',async t=>{
  const {root,put,repoPath,worktreePath,cacheRoot,start}=await fixture(t);
  await put('repo/.taskflow/project.json','{"externalAssets":[]}');
  await put('editor/Data/DotNetSdk/sdk/8/Roslyn/bincore/csc.dll');
  await put('editor/Data/Managed/UnityEngine/UnityEngine.CoreModule.dll');
  await put('copy/Assets/Scripts/Game.asmdef','{"name":"Game"}');
  await put('copy/Assets/Scripts/Main.cs');
  await put('repo/Library/ScriptAssemblies/Unity.InputSystem.dll');
  await put('repo/Library/ScriptAssemblies/OldGame.dll');
  const check=()=>fastCheckUnityCSharp({repoPath,worktreePath,cacheRoot,env:{UNITY_EDITOR_PATH:path.join(root,'editor')},
    execImpl:async (_,args)=>{
      if(args[0]==='--version') return;
      const rsp=await readFile(args[1].slice(1),'utf8');
      assert.match(rsp,/Unity.InputSystem.dll/u);
      assert.doesNotMatch(rsp,/OldGame.dll/u);
      throw Object.assign(Error('compile'),{stdout:'Main.cs(2,1): error CS0103: missing'});
    }});
  assert.match((await check()).errorsText || '',/CS0103/u);
  await (await start(repoPath)).finish(true);
  await rm(path.join(repoPath,'Library'),{recursive:true});
  assert.match((await check()).errorsText || '',/CS0103/u);
  await start(worktreePath);
  assert.equal(existsSync(path.join(worktreePath,'Library/ScriptAssemblies')),false);
});

test('incomplete or linked blob store cannot replace a generation after failure',async t=>{
  const {put,repoPath,worktreePath,start}=await fixture(t);
  const cache=await start(repoPath);
  await put('repo/Library/ArtifactDB');
  await put('repo/Library/SourceAssetDB');
  await symlink(worktreePath,path.join(repoPath,'Library/DataStore'),'junction');
  await cache.finish(false,null,{cleanTestFailure:true});
  assert.equal(cache.telemetry.saved,false);
});

import {cleanUnityAssertion,failureFrames} from '../lib/agentic/workflow/unity-diagnostics.mjs';
import {clippedFailure,failureDetails,selectReworkTasks} from '../lib/agentic/workflow/unity-failure-context.mjs';
import {createUnityQuickCheckBridge,runFilteredUnityTest} from '../lib/runtime/unity-quick-check.mjs';
import {withPersistentVerifyStage} from '../lib/runtime/incremental-verify-stage.mjs';

test('only matching fresh completed failed XML with a normal test exit qualifies',async t=>{
  const {repoPath,put}=await fixture(t);
  const now=Date.now(),pid=process.pid;
  const file='repo/Logs/taskflow-verify/playmode-results-'+now+'-'+pid+'.xml';
  const xml='<test-run result="Failed" total="1" failed="1" passed="0"><test-case fullname="A.B" result="Failed"><failure><message>expected</message></failure></test-case></test-run>';
  await put(file,xml);
  const check=(extra={})=>cleanUnityAssertion(pid,now,repoPath,{code:1,stderr:'Error: PlayMode 未全部通过，退出码 2',...extra});
  assert.equal(await check(),true);
  assert.equal(await check({killed:true}),false);
  assert.equal(await check({stderr:'Error: EditMode 未全部通过，退出码 2'}),false);
  assert.equal(await check({stderr:'Error: PlayMode 未全部通过，退出码 3'}),false);
  await put(file,xml.slice(0,-2));
  assert.equal(await check(),false);
  const text=failureDetails({testResult:{ok:false,stderr:'x'.repeat(4500)+'\nGame.cs(3,5): error CS0103\n'+'y'.repeat(3500),
    stdout:'[unity-tests] PlayMode failed=1',diagnostics:failureFrames(xml)}});
  const clipped=clippedFailure(text,2000);
  assert.match(clipped,/Game.cs\(3,5\): error CS0103/u);
  assert.match(clipped,/- FAIL A.B:/u);
  assert.match(clipped,/PlayMode failed=1/u);
});

test('skipped compiler reports unavailable and probes reject undeclared junctions',async t=>{
  const {repoPath,worktreePath,put}=await fixture(t);
  const bridge=createUnityQuickCheckBridge({cwd:repoPath,runCompile:async()=>({ok:true,skipped:true,reason:'no_refs'})});
  const result=await bridge.invoke({mode:'compile'});
  assert.equal(result.ok,false);
  assert.equal(result.reason,'no_refs');
  await put('copy/keep');
  await symlink(worktreePath,path.join(repoPath,'foreign'),'junction');
  await assert.rejects(runFilteredUnityTest({cwd:repoPath,platform:'EditMode',testFilter:'A.B',isolateWorkspace:true,
    launch:()=>assert.fail('must not launch')}),/Undeclared probe link/u);
  assert.ok(existsSync(path.join(worktreePath,'keep')));
});

test('persistent stage rejects source drift and sweeps stale visual evidence and Library',async t=>{
  const {repoPath,cacheRoot,put}=await fixture(t);
  const run=fn=>withPersistentVerifyStage({worktreePath:repoPath,cacheRoot,projectKey:'unity',manifest:{},fn});
  await assert.rejects(run(async ({stageDir})=>{
    for (const name of ['visual-qa','Library']) await mkdir(path.join(stageDir,name));
    await put('repo/Assets/Changed.cs');
    return {ok:true};
  }),/source changed/u);
  await run(({stageDir,invalidation})=>{
    assert.equal(invalidation.kind,'cold_rebuild');
    for (const name of ['visual-qa','Library']) assert.equal(existsSync(path.join(stageDir,name)),false);
    assert.ok(existsSync(path.join(stageDir,'Assets/Changed.cs')));
    return {ok:true};
  });
});

test('Unity repair prefers exact source ownership over a runner stack and shared directory',()=>{
  const cards=[
    {id:'TASK-002',dependsOn:[],writePaths:['scripts/run-unity-tests.mjs','Assets/Tests/']},
    {id:'TASK-005',dependsOn:['TASK-002'],writePaths:['Assets/Tests/V22ChineseLayoutEditModeTests.cs']},
  ];
  const text='at scripts/run-unity-tests.mjs:23\nAssets/Tests/V22ChineseLayoutEditModeTests.cs:42';
  for (const evidence of [text,'TASK-005','V22ChineseLayoutEditModeTests.cs']) {
    assert.deepEqual(selectReworkTasks(cards,evidence,'abc'),[{...cards[1],dependsOn:[]}]);
  }
});

test('cleanup never walks a replaced probe root',async t=>{
  const {repoPath,worktreePath,root}=await fixture(t);
  const link=path.join(root,'alias');
  await symlink(repoPath,link,'junction');
  const nested=path.join(repoPath,'keep');
  await symlink(worktreePath,nested,'junction');
  await unlinkNestedJunctions(link);
  assert.ok(existsSync(nested));
});
