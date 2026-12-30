import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { runLayeredBrownfieldCoding } from '../lib/agentic/parallel-coder.mjs';
import { runRepoVerifyCommand } from '../lib/agentic/brownfield/verification.mjs';
import { unityDiagnostics } from '../lib/agentic/workflow/unity-diagnostics.mjs';
import { unityLines } from '../lib/agentic/workflow/unity-failure-context.mjs';
import { provisionWorktree } from '../lib/runtime/git-worktree.mjs';
import { recoverSealedIntegration } from '../lib/agentic/workflow/auto-milestone.mjs';
import { sealIntegrated } from '../lib/agentic/workflow/task-ledger.mjs';
import { checkDependency } from '../lib/agentic/workflow/layer-checks.mjs';

const command = 'node scripts/run-unity-tests.mjs';
const required = 'City.DriveTests.Turn';
const priorFailureText = '[unity-tests] PlayMode total=2 failed=1\n- FAIL '+required+': missed';
const ok = {ok:true,total:1,passed:1,passedCases:[required]};
const red = {ok:false,cleanTestFailure:true,total:1,failed:1,failures:['- FAIL '+required+': still broken']};

async function project(t) {
  const root = await mkdtemp(path.join(os.tmpdir(),'h-local-'));
  const repoPath = path.join(root,'project');
  const old=process.env;
  process.env={...old,UNITY_EDITOR_PATH:path.join(root,'absent-editor'),HANSER_UNITY_CACHE_ROOT:'0'};
  t.after(async()=>{process.env=old; await rm(root,{recursive:true,force:true,maxRetries:4});});
  for (const dir of ['Assets','scripts','ProjectSettings','Packages']) await mkdir(path.join(repoPath,dir),{recursive:true});
  const marker=path.join(root,'sweeps');
  await writeFile(path.join(repoPath,'ProjectSettings/ProjectVersion.txt'),'m_EditorVersion: 6000.99.99f1');
  await writeFile(path.join(repoPath,'Packages/packages-lock.json'),'{}');
  for (const file of ['Drive','Math','Ui']) await writeFile(path.join(repoPath,'Assets/'+file+'.cs'),'// base');
  await writeFile(path.join(repoPath,'scripts/run-unity-tests.mjs'),[
    "import fs from 'node:fs';",
    "if (process.env.HANSER_UNITY_TEST_FILTER || process.env.HANSER_UNITY_TEST_PLATFORM) throw Error('leaked filter');",
    "fs.appendFileSync("+JSON.stringify(marker)+",'full\\n');",
    "fs.mkdirSync('Logs/hanser-verify',{recursive:true});",
    "for(const suite of ['EditMode','PlayMode']) {",
    "  const name=suite==='PlayMode'?'City.DriveTests.Turn':'Math.Add';",
    "  fs.writeFileSync('Logs/hanser-verify/'+suite.toLowerCase()+'-results-'+Date.now()+'-'+process.pid+'.xml',",
    "    '<test-run result=\"Passed\" total=\"1\" passed=\"1\" failed=\"0\"><test-case fullname=\"'+name+'\" result=\"Passed\"/></test-run>');",
    "  console.log('[unity-tests] '+suite+' total=1 passed=1 failed=0 skipped=0');",
    "}",
  ].join('\n'));
  const git=(...args)=>execFileSync('git',args,{cwd:repoPath,encoding:'utf8',windowsHide:true}).trim();
  git('init','-q');
  git('add','.');
  git('-c','user.name=Test','-c','user.email=test@example.invalid','commit','-qm','base');
  const calls=[];
  const options={
    tasks:[{id:'R1-T1',owner:'dev',writePaths:['Assets/Drive.cs'],caseNames:[required],repairCard:true,acceptance:['Check Turn']}],
    repoPath, worktreesRoot:path.join(root,'workers'),runId:'fix', isRepairPass:true,verifyCommand:command,priorFailureText,
    llmForRole:(_,task)=>({nativeAgent:true,chat:async()=>{
      calls.push('worker '+task.owner);
      return {content:'ok',changes:[{path:task.writePaths[0],content:'// fix '+calls.length}]};
    }}),
    onRetry:({action})=>calls.push(action),
    supervise:async info=>{throw Error('unnecessary supervisor decision '+info.error);},
  };
  return {repoPath,options,calls,sweeps:()=>readFile(marker,'utf8').catch(()=> '')};
}

test('a still-red integrated repair goes back to its owner once before one unfiltered sweep',async t=>{
  const {options,calls,sweeps}=await project(t);
  const result=await runLayeredBrownfieldCoding({...options,runFilteredTest:async({platform,testFilter})=>{
    calls.push(platform+' '+testFilter);
    return calls.length===2 ? red : ok;
  }});
  assert.deepEqual(calls,['worker dev','PlayMode '+required,'retry','worker dev','PlayMode '+required]);
  assert.equal(result.ok,true,result.summary);
  assert.equal(result.testResult.fullUnity,true);
  assert.ok(result.testResult.trustedFullUnityVerify);
  assert.equal(result.testResult.commitSha,result.headCommitSha);
  assert.equal(await sweeps(),'full\n');
});

test('a second failed repair leaves the actual failed check to the host and no full pass',async t=>{
  const {options,calls,sweeps}=await project(t);
  const result=await runLayeredBrownfieldCoding({...options,runFilteredTest:async()=>red});
  assert.deepEqual(calls,['worker dev','retry','worker dev']);
  assert.equal(result.ok,false);
  assert.equal(result.testResult.fastFilteredPrecheck,true);
  assert.equal(result.testResult.commitSha,result.headCommitSha);
  assert.equal(await sweeps(),'');
});

test('three cards merge before probing and a failure on the first card never goes to the last owner',async t=>{
  const {options,calls,sweeps}=await project(t);
  const first=options.tasks[0];
  const batch=[first,...['Math','Ui'].map((name,i)=>({...first,id:'R1-T'+(i+2),owner:name,
    writePaths:['Assets/'+name+'.cs'],caseNames:['Math.Add']}))];
  const seen=[];
  const failure=await runLayeredBrownfieldCoding({...options,maxWorkers:1,tasks:batch,
    priorFailureText:'- FAIL '+required+': [unity-case PlayMode] broken\n- FAIL Math.Add: [unity-case EditMode] broken',
    runFilteredTest:async({platform,testFilter})=>{
      seen.push([platform,testFilter,calls.length]);
      return red;
    },
  });
  assert.deepEqual(calls,['worker dev','worker Math','worker Ui']);
  assert.deepEqual(seen,[['PlayMode',required,3]]);
  assert.equal(failure.ok,false);
  assert.equal(failure.testResult.fastFilteredPrecheck,true);
  assert.equal(failure.testResult.diagnosticOnly,true);
  assert.equal(failure.testResult.commitSha,failure.headCommitSha);
  assert.equal(failure.testResult.fullUnity,undefined);
  assert.equal(await sweeps(),'');
  const fixed=await runLayeredBrownfieldCoding({...options,runId:'fix-next',
    existingIntegrationWt:{worktreePath:failure.worktreePath,baseCommitSha:failure.baseCommitSha,branchName:failure.branchName},
    startPoint:failure.headCommitSha,tasks:[{...first,id:'R2-T1'}],
    priorFailureText:failure.testResult.stderr,
    runFilteredTest:async({platform,testFilter})=>{seen.push([platform,testFilter,calls.length]);return ok;},
  });
  assert.deepEqual(calls,['worker dev','worker Math','worker Ui','worker dev']);
  assert.deepEqual(seen[1],['PlayMode',required,4]);
  assert.equal(fixed.ok,true,fixed.summary);
  assert.equal(fixed.testResult.fullUnity,true);
  assert.deepEqual(fixed.testResult.unityPassedCases.sort(),[required,'Math.Add'].sort());
  assert.equal(await sweeps(),'full\n');
});

test('prerequisite filtering recognizes legacy names, preserves full fallback for unknown coverage',async()=>{
  const events=[];
  const testPath='Assets/Tests/PoliceEditModeTests.cs';
  const ctx={resolvedVerify:command,inspection:{existingPaths:['ProjectSettings/ProjectVersion.txt',testPath]},
    integrationWt:{worktreePath:'fixture'},tracer:{log:(_,__,category,msg)=>events.push([category,msg])}};
  const calls=[];
  const task={writePaths:[testPath]};
  const run=outcome=>checkDependency(ctx,task,{filesModified:[testPath]},'head',{},{
    compile:async()=>({ok:true}),full:async()=>{calls.push('full');return {ok:false};},
    filter:async({platform,testFilter})=>{calls.push(platform+' '+testFilter);return outcome;},
  });
  assert.equal((await run({...ok,passedCases:['City.PoliceEditModeTests.Halt']})).partialVerification,'affected_tests');
  await run(ok);
  assert.deepEqual(calls,['EditMode PoliceEditModeTests','EditMode PoliceEditModeTests','full']);
  assert.ok(events.some(([kind,msg])=>kind==='unity_layer_fallback' && msg.includes('unconfirmed_coverage')));
});

test('fresh XML retains the case-to-suite association across sorted failure summaries and layer checks',async t=>{
  const {repoPath}=await project(t);
  const start=Date.now(), dir=path.join(repoPath,'Logs/hanser-verify');
  await mkdir(dir,{recursive:true});
  for(const [platform,name] of [['editmode','Town.Fee.Price'],['playmode',required]]) {
    await writeFile(path.join(dir,platform+'-results-'+start+'-'+process.pid+'.xml'),
      '<test-run><test-case result="Failed" fullname="'+name+'"><failure><message>oops</message></failure></test-case></test-run>');
  }
  const xml=await unityDiagnostics(process.pid,start,path.join(repoPath,'none'),undefined,repoPath);
  const text=unityLines('[unity-tests] EditMode failed=1\n[unity-tests] PlayMode failed=1\n- FAIL Town.Fee.Price: bad\n- FAIL '+required+': bad\n'+xml);
  const calls=[];
  const result=await runRepoVerifyCommand(repoPath,command,{runSource:'coding',priorFailureText:text,
    runFilteredTest:async({platform,testFilter})=>{calls.push(platform+' '+testFilter);return ok;}});
  assert.equal(result.fullUnity,true);
  assert.deepEqual(calls.sort(),['EditMode Town.Fee.Price','PlayMode '+required]);
  const ctx={resolvedVerify:command,inspection:{existingPaths:['ProjectSettings/ProjectVersion.txt']},
    integrationWt:{worktreePath:repoPath},priorFailureText:text};
  const check=await checkDependency(ctx,{repairCard:true,caseNames:[required]},{filesModified:['Assets/Drive.cs']},'h',{},{
    compile:async()=>({ok:true}),full:async()=>{throw Error('unexpected sweep');},
    filter:async({platform,testFilter})=>{calls.push(platform+' '+testFilter);return ok;},
  });
  assert.equal(check.partialVerification,'affected_tests');
  assert.equal(check.diagnosticOnly,true);
  assert.equal(calls.at(-1),'PlayMode DriveTests');
});

test('detached Unity milestone repair recovers only the checkpoint sealed by the final repair worker',async t=>{
  const {options,repoPath}=await project(t);
  const {worktreesRoot}=options;
  const runId='sample';
  const wt=await provisionWorktree({repoPath,worktreesRoot,runId:runId+'-integrated'});
  const git=(...args)=>execFileSync('git',['-c','user.name=QA','-c','user.email=qa@example.invalid',...args],
    {cwd:wt.worktreePath,windowsHide:true,encoding:'utf8'}).trim();
  git('commit','--allow-empty','-qm','prior milestone');
  const startPoint=git('rev-parse','HEAD');
  const state={blockedMilestone:'M2',taskLedger:[]};
  const result=await runLayeredBrownfieldCoding({...options,existingIntegrationWt:wt,startPoint,
    tasks:[{...options.tasks[0],baseCommit:startPoint}],runId:runId+'-M2-fix',
    onLayerProgress:progress=>sealIntegrated(state,progress,progress.statuses),
    runFilteredTest:async()=>ok,
  });
  assert.equal(result.ok,true);
  const inspection={techStack:'unity',repoPath,sourceCommit:wt.baseCommitSha};
  const recover=()=>recoverSealedIntegration({runId,worktreesRoot,state,run:{}},inspection);
  assert.equal((await recover()).recoveredAheadHead,result.headCommitSha);
  assert.equal(git('log','-1','--format=%s'),'feat(parallel): integrated 1 worktree workers for sample-M2-fix');
  const [card]=state.taskLedger;
  for (const invalid of [{id:'R2-T1'},{workerCommit:startPoint},{integrationCommit:startPoint},
    {baseCommit:result.headCommitSha},{kind:'planned'},{unchanged:true}]) {
    state.taskLedger=[{...card,...invalid}];
    await assert.rejects(recover(),/断点/u);
  }
  state.taskLedger=[card];
  git('commit','--allow-empty','-qm','feat(parallel): integrated 1 worktree workers for sample-M2-fix');
  await assert.rejects(recover(),/断点/u);
});
