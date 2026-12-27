import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { protectedPaths, protectedDrift, restoreProtectedPathsFromBase } from '../lib/agentic/workflow/baseline-guard.mjs';
import { enforceCodingVerification, precheckCoding, execApiTestNode } from '../lib/agentic/workflow/brownfield-nodes.mjs';
import { runRepoVerifyCommand } from '../lib/agentic/brownfield.mjs';
import { inspectWorktreeVerificationState } from '../lib/agentic/workflow/brownfield-verification.mjs';
import { completedAssertionFailure } from '../lib/runtime/unity-quick-check.mjs';
import { encodeRgbaPng } from '../lib/runtime/binary-assets.mjs';
import { collectVisualQaEvidence, evaluateApiTestVisualGate } from '../lib/agentic/workflow/visual-qa-loop.mjs';

async function fixture(t) {
  const cwd = await mkdtemp(path.join(os.tmpdir(),'tf-wave-'));
  t.after(()=>rm(cwd,{recursive:true,force:true,maxRetries:4}));
  const git = (...args)=>execFileSync('git',['-c','user.email=test@example.org','-c','user.name=Tester',...args],
    {cwd,windowsHide:true,encoding:'utf8'}).trim();
  git('init','-q');
  const commit = ()=>{
    git('add','.');
    git('commit','-qm','fixture');
    return git('rev-parse','HEAD');
  };
  return {cwd,commit};
}

test('cumulative drift restores binary bytes and removes only allowed additions',async t=>{
  const {cwd,commit} = await fixture(t);
  const bytes = Buffer.from([0,255,13,10,3]);
  await writeFile(path.join(cwd,'old.cs'),bytes);
  const baseCommitSha = commit();
  for (const file of ['old.cs','new.cs','work.cs']) await writeFile(path.join(cwd,file),'edit');
  commit();
  const paths = protectedPaths('禁止修改 old.cs，修改 work.cs',{noTouchPaths:['new.cs']});
  assert.deepEqual(paths,['new.cs','old.cs']);
  const options = {worktreePath:cwd,baseCommitSha,paths,allowedProtectedPaths:paths};
  assert.deepEqual(await protectedDrift(options),paths);
  for (const file of ['work.cs','../old.cs','.git/config']) {
    await assert.rejects(restoreProtectedPathsFromBase({...options,paths:[file]}));
  }
  const audit = await restoreProtectedPathsFromBase(options);
  assert.ok(audit.verified);
  assert.equal(audit.hashes['old.cs'].baseline,audit.hashes['old.cs'].after);
  assert.deepEqual(await readFile(path.join(cwd,'old.cs')),bytes);
  commit();
  assert.deepEqual(await protectedDrift(options),[]);
});

function context(bf) {
  const trace = [];
  return {trace,state:{brownfield:bf,repositoryProfile:{engine:'unity'}},run:{id:'run'},graph:{targetRepoPath:bf.worktreePath},
    ac:new AbortController(),tracer:{registerArtifact(){},finishNode(node,data){trace.push([node,data.status]);},log(){}}};
}

test('executed coding failure checkpoints the red candidate and never passes',async()=>{
  const bf = {headCommitSha:'a'.repeat(40),testResult:{actualExecuted:true,ok:false,stderr:'failed',exitCode:2}};
  const ctx = context(bf);
  let saved;
  ctx.saveCodingProgress = ()=>{saved=structuredClone(bf);};
  await assert.rejects(enforceCodingVerification(ctx,bf),{code:'coding_verification_failed',recoverable:true});
  assert.deepEqual(ctx.trace,[['coding','failed']]);
  assert.equal(saved.verificationFailure.commit,bf.headCommitSha);
  assert.equal(saved.testResult.stderr,'failed');
  bf.testResult.skipped=true;
  await enforceCodingVerification(ctx,bf);
});

test('full host proof reuses once, rejects synthetic/filtered/forced evidence and reports timings',async t=>{
  const {cwd,commit} = await fixture(t);
  const command = 'node scripts/run-unity-tests.mjs';
  await mkdir(path.join(cwd,'scripts'));
  await writeFile(path.join(cwd,'scripts/run-unity-tests.mjs'),
    "if(process.env.TASKFLOW_UNITY_TEST_FILTER || process.env.TASKFLOW_UNITY_TEST_PLATFORM) throw Error('filter');\n"+
    "for(const s of ['EditMode','PlayMode'])console.log('[unity-tests] '+s+' total=1 passed=1 failed=0 skipped=0');");
  const headCommitSha = commit();
  const live = await inspectWorktreeVerificationState({worktreePath:cwd,verifyCommandOverride:command,includeDiff:false});
  const result = await runRepoVerifyCommand(cwd,command,{runSource:'coding',skipFastUnityCompile:true});
  assert.ok(result.trustedFullUnityVerify,JSON.stringify(result));
  const env = process.env;
  t.after(()=>{process.env=env;});
  for (const mode of ['reuse','filtered','synthetic','forced','fresh','failed','screens','execution','tree','command']) {
    process.env={...env,TASKFLOW_FORCE_INDEPENDENT_UNITY_API_TEST:mode==='forced'?'1':'0'};
    const bf = {headCommitSha,worktreePath:cwd,testResult:mode==='synthetic'?structuredClone(result):{...result}};
    const ctx = context(bf);
    ctx.inspectWorktree=()=>live;
    await precheckCoding(ctx,bf);
    if (mode==='filtered') bf.testResult.fastFilteredPrecheck=true;
    if (mode==='failed') bf.testResult.ok=false;
    if (mode==='fresh') ctx.startFromNodeId='api_test';
    if (mode==='screens') bf.verificationBundle.capturedScreenshots.push({path:'missing.png'});
    if (mode==='execution') bf.testResult.executionId='different';
    if (mode==='tree') bf.testResult.treeSha='f'.repeat(40);
    if (mode==='command') bf.testResult.command='quick';
    await execApiTestNode(ctx);
    const data=bf.verificationTelemetry;
    assert.equal(data.verificationReused,mode==='reuse',mode+JSON.stringify(data));
    if (mode==='forced') assert.equal(data.reuseSkipReason,'unity_full_verification_forced');
    for (const key of ['workspacePrepMs','repoVerifyMs','cacheRestoreMs','cacheSaveMs','visualGateMs','totalApiTestMs','mcpUnityBootMs','mcpVerifyMs']) {
      assert.ok(data[key]>=0,key);
    }
    assert.equal(data.cacheSkipReason,'missing_seed_config');
  }
});

test('night frames beyond attachment cap block coding including middle band',async t=>{
  const {cwd} = await fixture(t);
  const dir = path.join(cwd,'visual-qa');
  await mkdir(dir);
  for (let n=0;n<22;n++) {
    const pixels=Buffer.alloc(4096,255);
    for(let i=0;i<1024;i++) {
      const middle = i>=224 && i<800;
      pixels.fill(n===21 ? (middle?6:58) : 90+i%40,i*4,i*4+3);
    }
    await writeFile(path.join(dir,n===21?'weather_night.png':n+'.png'),encodeRgbaPng(32,32,pixels));
  }
  const evidence=await collectVisualQaEvidence(cwd);
  assert.equal(evidence.scannedCount,22);
  assert.equal(evidence.screenshots.length,8);
  assert.equal(evidence.screenshots[0].midbandCrushedBlackRatio,1);
  const gate=(shots,config)=>evaluateApiTestVisualGate({screenshots:shots},{polishConfig:{enabled:true,...config}});
  for (const shot of [evidence.screenshots[0],{meanLuma:18.8,crushedBlackRatio:0.614}]) {
    assert.equal(gate([shot]).ok,false);
    for (const opts of [{allowDarkTheme:true},{forbidShadowCrush:false},{minMeanLuma:10},{maxCrushedBlackRatio:0.8}]) assert.ok(gate([shot],opts).ok);
  }
  const bf={worktreePath:cwd,testResult:{actualExecuted:true,ok:true,visualBaseline:{files:[]}}};
  const ctx=context(bf);
  ctx.state.onboarding={manifest:{visualPolish:{enabled:true}}};
  await assert.rejects(precheckCoding(ctx,bf),/weather_night/u);
  assert.equal(bf.visualGateStatus,'blocked');
});

test('NUnit child failure requires a complete run and clean Unity exit',()=>{
  const xml='<test-run result="Failed(Child)" total="1" failed="1"></test-run>';
  assert.ok(completedAssertionFailure(xml,2));
  assert.ok(!completedAssertionFailure(xml,1));
  assert.ok(!completedAssertionFailure(xml.slice(0,-1),2));
  assert.ok(!completedAssertionFailure(xml.replace('Failed(Child)','Inconclusive'),2));
});

test('standalone child failure sweeps both suites and publishes only clean cache',async t=>{
  const {cwd} = await fixture(t);
  for (const dir of ['ProjectSettings','Packages','scripts']) await mkdir(path.join(cwd,dir));
  await writeFile(path.join(cwd,'ProjectSettings/ProjectVersion.txt'),'m_EditorVersion: 6000.6.5f1');
  await writeFile(path.join(cwd,'Packages/packages-lock.json'),'{}');
  const template=new URL('../lib/runtime/templates/run-unity-tests.mjs',import.meta.url);
  await writeFile(path.join(cwd,'scripts/run-unity-tests.mjs'),`
    import child from 'node:child_process';
    import {syncBuiltinESMExports} from 'node:module';
    import {mkdirSync,writeFileSync} from 'node:fs';
    mkdirSync('Library/DataStore',{recursive:true});
    for(const name of ['ArtifactDB','SourceAssetDB','DataStore/blob']) writeFileSync('Library/'+name,'ok');
    child.spawnSync=(_,args)=>{
      writeFileSync(args[args.indexOf('-testResults')+1],'<test-run result="Failed(Child)" total="1" failed="1" passed="0"></test-run>');
      return {status:2};
    };
    syncBuiltinESMExports();
    await import(${JSON.stringify(template.href)});
  `);
  const env=process.env;
  const cache=await mkdtemp(path.join(os.tmpdir(),'tf-wave-cache-'));
  process.env={...env,UNITY_EDITOR_PATH:process.execPath,TASKFLOW_UNITY_CACHE_ROOT:cache};
  t.after(async()=>{process.env=env; await rm(cache,{recursive:true,force:true});});
  const result=await runRepoVerifyCommand(cwd,'node scripts/run-unity-tests.mjs',{runSource:'coding',skipFastUnityCompile:true});
  assert.equal(result.ok,false);
  assert.match(result.stdout,/EditMode[\s\S]+PlayMode/u);
  assert.equal(result.cleanTestFailure,true,result.stderr);
  assert.equal(result.unityCache.saved,true);
});

test('multiple protected paths stop at explicit exceptions',()=>{
  const a='Assets/Editor/RealisticAssetCatalogBaker.cs';
  const b='Assets/Tests/EditMode/BakedDistrictEditModeTests.cs';
  assert.deepEqual(protectedPaths('不改动 '+a+' 与 '+b+' 场景烘焙链'),[a,b]);
  assert.deepEqual(protectedPaths('禁止修改 a.cs、b.cs 和 c.cs，仅修改 work.cs'),['a.cs','b.cs','c.cs']);
  assert.deepEqual(protectedPaths('do not modify a.cs and b.cs except work.cs'),['a.cs','b.cs']);
});
