import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile, readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import { allocateRepairCards } from '../lib/agentic/workflow/task-ledger.mjs';
import { unityLayerCheck } from '../lib/agentic/workflow/unity-layer-checks.mjs';
import { summarizeRunTiming } from '../lib/agentic/reports/run-timing.mjs';
import { saveReviewSnapshot,loadReviewSnapshot } from '../lib/agentic/review/snapshot-store.mjs';
import { buildReviewScope } from '../lib/agentic/review/scope.mjs';
import { reviewPolicyHash,bindRevisionScope } from '../lib/agentic/review/revision-scope.mjs';
import { runRepoVerifyCommand } from '../lib/agentic/brownfield/verification.mjs';
import { enforceCodingVerification } from '../lib/agentic/workflow/brownfield-nodes/coding-verification.mjs';
import * as windows from '../lib/runtime/unity-windows.mjs';

async function temp(t) {
  const root=await mkdtemp(path.join(os.tmpdir(),'perf-test-'));
  t.after(()=>rm(root,{recursive:true,force:true,maxRetries:4}));
  return root;
}

async function put(root,name,text='contents') {
  const file=path.join(root,name);
  await mkdir(path.dirname(file),{recursive:true});
  await writeFile(file,text);
}

test('wait intervals win over overlapping attempts and concurrent model windows',()=>{
  const state={waits:[{startedAt:50,finishedAt:90},{startedAt:70,finishedAt:100}],modelWindows:[[20,70],[40,110]]};
  const attempts=[{nodeId:'coding',attemptNo:1,startedAt:10,finishedAt:110,durationMs:100},
    {nodeId:'review',attemptNo:2,startedAt:60,finishedAt:120,durationMs:60}];
  const out=summarizeRunTiming({run:{createdAt:0},state,attempts,endedAt:140});
  assert.deepEqual([out.waitMs,out.activeMs,out.unattributedMs,out.overlapMs],[50,60,30,10]);
  assert.equal(out.nodes.review.retryMs,20);
  assert.equal(out.modelWallMs,40);
  assert.equal(out.modelElapsedMs,90);
  assert.equal(out.elapsedWithoutWaitMs,90);
});

test('same diagnosed case and same specialist combine approved writes, never dependencies or owners',()=>{
  const tasks=['x','y'].map(id=>({id,owner:'a',writePaths:['Assets/'+id+'.cs'],instruction:'fix '+id}));
  const allocate=list=>allocateRepairCards({state:{repositoryProfile:{engine:'unity'}}},list,'- FAIL Game.FlowTests.Enter: got false','a'.repeat(40));
  const cards=allocate(tasks);
  assert.equal(cards.length,1);
  assert.deepEqual(cards[0].sourceTaskIds,['x','y']);
  assert.deepEqual(cards[0].writePaths,['Assets/x.cs','Assets/y.cs']);
  assert.match(cards[0].instruction,/fix y/u);
  assert.equal(allocate([tasks[0],{...tasks[1],owner:'b'}]).length,2);
  assert.equal(allocate([tasks[0],{...tasks[1],dependsOn:['x']}]).length,2);
});

test('failed case narrows an intermediate repair check but absent case still requires full verification',async()=>{
  const ctx={resolvedVerify:'node scripts/run-unity-tests.mjs',inspection:{existingPaths:[
    'ProjectSettings/ProjectVersion.txt','Assets/Tests/PlayMode/FlowTests.cs']},integrationWt:{worktreePath:'work'}};
  const task={repairCard:true,caseNames:['Game.FlowTests.Enter']};
  const check=passedCases=>unityLayerCheck(ctx,task,['Assets/Runtime.cs'],'head',{
    compile:async()=>({ok:true}),filter:async({platform,testFilter})=>{
      assert.equal(platform,'PlayMode');
      assert.equal(testFilter,'FlowTests');
      return {ok:true,passedCases,passed:1,total:1};
    }});
  assert.equal((await check(task.caseNames))?.partialVerification,'affected_tests');
  assert.equal(await check(['Game.FlowTests.Other']),null);
  ctx.inspection.existingPaths.push('Assets/Tests/EditMode/FlowTests.cs');
  assert.equal(await check(task.caseNames),null);
});

test('host lock never sends a developer a game repair, genuine test failure remains actionable',async()=>{
  const ctx={state:{},run:{},tracer:{finishNode(){},registerArtifact(){},log(){}}};
  const check=result=>enforceCodingVerification(ctx,{testResult:{ok:false,actualExecuted:true,stderr:'failure',...result}});
  await assert.rejects(check({errorCode:'EBUSY'}),{faultOwner:'host'});
  await assert.rejects(check({errorCode:'EBUSY',cleanTestFailure:true}),error=>error.code==='coding_verification_failed' && !error.faultOwner);
});

test('declared fixture, stage order and writable isolated space checked before dispatch',async t=>{
  const {checkUnityReadiness}=await import('../lib/runtime/unity-readiness.mjs');
  const repoPath=await temp(t);
  const check=(policy,tempRoot=repoPath)=>checkUnityReadiness({repoPath,editor:async()=>({version:'6000.6'}),temp:tempRoot,
    deferred:true,manifest:{unityVerification:policy}});
  await assert.rejects(check({requireHistoricalFixture:true}),{code:'unity_fixture_missing'});
  await assert.rejects(check({requiresBuiltPlayerInEditor:true}),{code:'unity_stage_conflict'});
  await assert.rejects(check({},path.join(repoPath,'missing')),{faultOwner:'host'});
  assert.equal((await check({})).version,'6000.6');
});

test('full isolated Unity runner publishes and restores import assets without reusing a verdict',async t=>{
  const root=await temp(t);
  const repo=path.join(root,'project');
  await put(repo,'ProjectSettings/ProjectVersion.txt','m_EditorVersion: 6000.6.5f1');
  await put(repo,'Packages/packages-lock.json','{}');
  await put(repo,'scripts/run-unity-tests.mjs',[
    "import { mkdirSync,writeFileSync,existsSync } from 'node:fs';",
    "console.log('warm',existsSync('Library/DataStore/A'));",
    "mkdirSync('Library/DataStore',{recursive:true});",
    "for(const f of ['SourceAssetDB','ArtifactDB','DataStore/A'])writeFileSync('Library/'+f,'seed');",
    "for(const name of ['EditMode','PlayMode']) console.log('[unity-tests] '+name+' total=1 passed=1 failed=0 skipped=0');",
  ].join('\n'));
  const verify=()=>runRepoVerifyCommand(repo,'node scripts/run-unity-tests.mjs',{repoPath:repo,dataDir:root,
    skipFastUnityCompile:true,signal:new AbortController().signal});
  const first=await verify();
  assert.equal(first.ok,true,first.stderr);
  assert.equal(first.unityCache?.saved,true);
  const second=await verify();
  assert.equal(second.libraryCacheHit,true);
  assert.match(second.stdout,/warm true/u);
  assert.notEqual(first.executionId,second.executionId);
  await put(repo,'Packages/packages-lock.json','{"changed":true}');
  assert.equal((await verify()).libraryCacheHit,false);
});

test('a timed out attempt does not erase a verified review delta, different policy falls back',async t=>{
  const dir=await temp(t);
  const git=(...args)=>execFileSync('git',['-c','user.name=test','-c','user.email=test@localhost','-c','core.autocrlf=false',...args],{cwd:dir,encoding:'utf8',windowsHide:true}).trim();
  git('init','-q');
  const commit=async content=>{
    await put(dir,'Game.cs',content);
    git('add','Game.cs');
    git('commit','-qm','revision');
    return {sha:git('rev-parse','HEAD'),tree:git('rev-parse','HEAD^{tree}'),files:[{path:'Game.cs',content}]};
  };
  const base=await commit('class Game {}\n'),head=await commit('class Game { int x; }\n');
  const opts={baseCommit:base.sha,reviewIdentity:{runId:'run'},candidateCommit:head.sha,sourceHash:head.tree,attempt:3,
    completedReview:{attempt:1,commit:base.sha},reviewRevision:{repoPath:dir,commit:head.sha}};
  assert.equal(await saveReviewSnapshot(dir,{runId:'run',complete:true,candidateCommit:base.sha,sourceHash:base.tree,
    seats:[],files:base.files,policyHash:reviewPolicyHash(opts),attempt:1}),true);
  const prior=await loadReviewSnapshot(dir,opts.reviewIdentity);
  const scope=buildReviewScope({candidateFiles:head.files,previousFiles:prior.files,baseCommit:base.sha,candidateCommit:head.sha});
  assert.equal((await bindRevisionScope(scope,opts,prior,head.files)).mode,'incremental');
  assert.equal((await bindRevisionScope(scope,{...opts,requirements:'changed'},prior,head.files)).mode,'full');
  assert.equal((await bindRevisionScope(scope,{...opts,completedReview:null},prior,head.files)).mode,'full');
});

test('Windows retry checks every file, execution id and commit, copies no stale screenshot',async t=>{
  const parent=await temp(t),commit='b'.repeat(40),folder=commit.slice(0,12)+'-abc123';
  const root=path.join(parent,folder,'Windows'),dest=path.join(parent,'fresh');
  for(const f of ['Game.exe','UnityPlayer.dll','Game_Data/globalgamemanagers']) await put(root,f,'abc');
  await put(path.dirname(root),'first-frame.png','old');
  const resumeBuild={treeSha256:await windows.playerTreeHash(root),folder,commit,executionId:'id',
    exeSha256:'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'};
  const opts={parent,commit,executionId:'id',resumeBuild};
  assert.equal(await windows.restorePlayerBuild({...opts,executionId:'other'},dest),null);
  assert.equal(await windows.restorePlayerBuild({...opts,commit:'c'.repeat(40)},dest),null);
  assert.ok((await windows.restorePlayerBuild(opts,dest)).reusedBuild);
  await assert.rejects(readFile(path.join(dest,'first-frame.png')),{code:'ENOENT'});
  await put(root,'Game_Data/globalgamemanagers','new');
  assert.equal(await windows.restorePlayerBuild(opts,dest),null);
});

test('changing an approved external asset invalidates the import namespace, disabled cache stays disabled',async t=>{
  const {verificationCacheRoot}=await import('../lib/runtime/unity-probe-cache.mjs');
  const root=await temp(t);
  const mounts=[{mount:'Assets/Pool',source:path.join(root,'pool')}];
  await put(root,'pool/model','a');
  const first=await verificationCacheRoot(mounts,root);
  await put(root,'pool/model','updated asset');
  assert.notEqual(await verificationCacheRoot(mounts,root),first);
  const old=process.env.HANSER_UNITY_CACHE_ROOT;
  try {
    process.env.HANSER_UNITY_CACHE_ROOT='0';
    assert.equal(await verificationCacheRoot(mounts,root),null);
  } finally {
    if (old===undefined) delete process.env.HANSER_UNITY_CACHE_ROOT;
    else process.env.HANSER_UNITY_CACHE_ROOT=old;
  }
});

test('host fixture registered before a worktree exists follows repo identity only into an isolated copy',async t=>{
  const {registerVerificationFixtures,withVerificationFixtures}=await import('../lib/runtime/verification-fixtures.mjs');
  const repo=await temp(t),work=await temp(t),isolated=await temp(t);
  const pin='HISTORY_MANIFEST_SHA256',sha256='ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
  const dispose=registerVerificationFixtures(repo,{name:'history',pin,files:{'manifest.json':{bytes:Buffer.from('abc'),sha256}}});
  t.after(dispose);
  const check=async pins=>{
    assert.equal(pins[pin],sha256);
    assert.equal(await readFile(path.join(isolated,'TestData/history/manifest.json'),'utf8'),'abc');
    return {ok:true};
  };
  assert.equal((await withVerificationFixtures(work,isolated,check,repo)).fixtureManifestSha256,sha256);
  await assert.rejects(withVerificationFixtures(work,repo,check,repo),/isolated workspace/u);
  await assert.rejects(readFile(path.join(work,'TestData/history/manifest.json')),{code:'ENOENT'});
});
