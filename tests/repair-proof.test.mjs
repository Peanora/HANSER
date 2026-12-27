import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import * as nodes from '../lib/agentic/workflow/brownfield-nodes.mjs';
import { runBrownfieldDeliveryStep } from '../lib/agentic/brownfield.mjs';
import { teamOptions } from '../lib/agentic/workflow/company-routing.mjs';

async function checkout(t) {
  const root=await mkdtemp(path.join(os.tmpdir(),'card-proof-'));
  t.after(()=>rm(root,{recursive:true,force:true,maxRetries:4}));
  const git=(...args)=>execFileSync('git',args,{cwd:root,windowsHide:true,encoding:'utf8'}).trim();
  git('init','-q');
  async function commit(file) {
    await writeFile(path.join(root,file),'module '+file);
    git('add',file);
    git('-c','user.name=test','-c','user.email=test@example.invalid','commit','-qm',file);
    return git('rev-parse','HEAD');
  }
  const base=await commit('base.cs'),one=await commit('A.cs'),two=await commit('B.cs');
  const entry=(id,commit,file,name)=>({kind:'repair',id,baseCommit:base,integrationCommit:commit,
    batch:'W1',workerCommit:commit,writtenFiles:[file],writePaths:[file],caseNames:[name],acceptance:['verify '+name]});
  const taskLedger=[entry('W1-T1',one,'A.cs','City.A(1)'),entry('W1-T2',two,'B.cs','City.B')];
  const testResult={ok:true,exitCode:0,actualExecuted:true,executionId:'host-execution',treeSha:git('rev-parse','HEAD^{tree}'),commitSha:two,
    fullUnity:true,command:'node scripts/run-unity-tests.mjs',unityPassedCases:['City.A(1)','City.B']};
  const statuses=Object.fromEntries(taskLedger.map(x=>[x.id,{status:'passed',verificationStatus:'pending'}]));
  const state={taskLedger,team:{statuses},brownfield:{worktreePath:root,headCommitSha:two,testResult},
    followUpWaves:[{id:'W1',status:'completed',resultCommit:two,verificationStatus:'pending'}]};
  return {state,run:{taskStatuses:statuses},tracer:{registerArtifact(){}}};
}

test('same-version evidence is evaluated per card, including parameterized regression cases',async t=>{
  const ctx=await checkout(t);
  const {state}=ctx, result=state.brownfield.testResult;
  const verify=()=>nodes.verifyRepairCards(ctx,result);
  result.unityPassedCases=['City.A(2)','City.B'];
  await assert.rejects(verify,{code:'repair_evidence_incomplete'});
  assert.equal(ctx.run.taskStatuses['W1-T1'].verificationStatus,'blocked');
  assert.equal(ctx.run.taskStatuses['W1-T2'].verificationStatus,'passed');
  assert.equal(state.followUpWaves[0].verificationStatus,'blocked');
  assert.throws(()=>nodes.requireRepairProof(ctx),{code:'repair_evidence_incomplete'});
  result.unityPassedCases.push('City.A(1)');
  await verify();
  assert.equal(state.followUpWaves[0].verificationStatus,'passed');
  nodes.requireRepairProof(ctx);
  state.brownfield.headCommitSha='c'.repeat(40);
  assert.throws(()=>nodes.requireRepairProof(ctx),{code:'repair_evidence_incomplete'});
  await assert.rejects(verify,{code:'repair_evidence_incomplete'});
});
test('skipped or unrelated worker proof cannot clear a repair gate',async t=>{
  const ctx=await checkout(t);
  const {state}=ctx, result=state.brownfield.testResult;
  const verify=()=>nodes.verifyRepairCards(ctx,result);
  result.skipped=true;
  await assert.rejects(verify,{code:'repair_evidence_incomplete'});
  result.skipped=false;
  state.taskLedger[0].workerCommit='a'.repeat(40);
  await assert.rejects(verify,{code:'repair_evidence_incomplete'});
  assert.equal(state.team.statuses['W1-T1'].verificationStatus,'blocked');
});
test('later failure blocks release but leaves the accepted card and wave sealed',async t=>{
  const ctx=await checkout(t);
  const {state}=ctx, result=state.brownfield.testResult;
  await nodes.verifyRepairCards(ctx,result);
  const accepted=structuredClone(state.team.statuses);
  result.unityPassedCases=['City.B'];
  await assert.rejects(nodes.verifyRepairCards(ctx,result),{code:'repair_evidence_incomplete'});
  assert.deepEqual(state.team.statuses,accepted);
  assert.equal(state.followUpWaves[0].verificationStatus,'passed');
  assert.throws(()=>nodes.requireRepairProof(ctx),{code:'repair_evidence_incomplete'});
  assert.equal(state.repairChecks.findLast(r=>r.id==='W1-T1').status,'blocked');
});

test('restoring a later checkpoint reinstates its proof obligation without reusing an old task id',async t=>{
  const {retiredAfterRollback}=await import('../lib/agentic/workflow/repair-proof.mjs');
  const ctx=await checkout(t);
  const {state}=ctx, {worktreePath,headCommitSha}=state.brownfield;
  const [one,two]=state.taskLedger;
  state.retiredTaskIds=await retiredAfterRollback(state,worktreePath,one.integrationCommit);
  assert.deepEqual(state.retiredTaskIds,[two.id]);
  state.retiredTaskIds=await retiredAfterRollback(state,worktreePath,headCommitSha);
  assert.deepEqual(state.retiredTaskIds,[]);
  assert.throws(()=>nodes.requireRepairProof(ctx),{code:'repair_evidence_incomplete'});
  await nodes.verifyRepairCards(ctx,state.brownfield.testResult);
  assert.equal(state.repairChecks.length,2);
});

test('a matching hash shape, a no-op worker, and stale independent tests are not proof',async t=>{
  for (const change of ['tree','no-op','file','independent']) {
    const ctx=await checkout(t);
    const {state}=ctx, result=state.brownfield.testResult;
    if (change==='tree') result.treeSha='d'.repeat(40);
    if (change==='file') state.taskLedger[0].writtenFiles=['B.cs'];
    if (change==='no-op') state.taskLedger[0].workerCommit=state.taskLedger[0].baseCommit;
    if (change==='independent') Object.assign(state.brownfield,{independentTestRequired:true,independentTest:{ok:true,head:'stale'}});
    await assert.rejects(nodes.verifyRepairCards(ctx,result),{code:'repair_evidence_incomplete'},change);
  }
});
test('diagnosis of a single failure cannot limit the next independent milestone',()=>{
  const tasks=['a','b','c'].map(id=>({id,writePaths:[id+'.js']}));
  const ctx={state:{taskPlan:{tasks},directorWidth:1,repairWidth:{head:'old',workers:1,diagnosis:true}},graph:{maxDevelopers:3},run:{}};
  assert.equal(teamOptions(ctx,tasks,{startPoint:'next'}).maxWorkers,3);
  ctx.graph.workflowPreset='single_dev_mvp';
  assert.equal(teamOptions(ctx,tasks,{startPoint:'next'}).maxWorkers,1);
});

test('structured repair text is checked as one exact scope and empty commits are refused',async t=>{
  const {state}=await checkout(t);
  const {worktreePath:root,headCommitSha:head}=state.brownfield;
  const allowedWritePaths=['A.cs'];
  const run=changes=>runBrownfieldDeliveryStep({repoPath:root,sourceCommit:head,runId:'scoped',requirements:'repair A.cs',
    allowedWritePaths,existingWorktree:{worktreePath:root,baseCommitSha:head,branchName:'fixture'},
    taskPlan:{tasks:[{id:'R1-T1',writePaths:allowedWritePaths,repairCard:true,acceptance:['fix A.cs']}]},
    llm:{chat:async()=>({content:JSON.stringify({changes})})}});
  const change={path:'A.cs',content:'new'};
  for (const other of [{path:'B.cs',content:'unassigned'},{...change,deleted:true},change]) {
    await assert.rejects(run([change,other]),/未获授权/u);
    assert.equal(await readFile(path.join(root,'A.cs'),'utf8'),'module A.cs');
  }
  await assert.rejects(run([{...change,content:'module A.cs'}]),/未产生任何文件变更/u);
  assert.equal(execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8',windowsHide:true}).trim(),head);
});
