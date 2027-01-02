import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createApp} from '../server.mjs';

const json=data=>({content:JSON.stringify(data)});
const files=['a.mjs','b.mjs','c.mjs'];
function choose({choices,failure,tasks},serial) {
  if (choices.includes('planning')) return {action:'planning',observeAfter:['planning','review'],
    directTask:{owner:'A',title:'Sum',description:'Fix sum',acceptance:['sum(1,2) equals 3'],writePaths:serial?['a.mjs']:files}};
  if (failure && choices.includes('repair')) {
    const file=failure.node==='review'?'b.mjs':'a.mjs';
    return {action:'repair',workers:1,taskId:tasks.find(t=>t.writePaths?.includes(file))?.id,instruction:'Fix '+file};
  }
  if (choices.includes('coding') && serial) return {action:'coding',workers:1};
  if (choices.includes('coding')) return {action:'coding',workers:3,specialists:['B','C'],
    delegate:['B','C'].map(owner=>({owner,taskId:'TASK-001',goal:'Implement '+owner,paths:[owner.toLowerCase()+'.mjs']}))};
  if (choices.includes('release')) return {action:'release'};
  throw Error('unexpected decision '+JSON.stringify({choices,failure}));
}

function verdict(block) {
  if (block) return json({verdict:'fail',summary:'Missing conversion',checklist:[{item:'numeric',status:'fail',note:'b.mjs'}],
    issues:[{severity:'blocking',category:'code_defect',title:'Missing conversion',detail:'b.mjs sum must convert to a number',
      target:'b.mjs',evidence:{path:'b.mjs',startLine:1,endLine:1,quote:'export const sum=(a,b)=>a+b;'}}]});
  return json({verdict:'pass',summary:'sum correct',issues:[],checklist:[{item:'sum',status:'pass',note:'checked'}]});
}

async function fixture(t,repairLimits,serial=false) {
  const root=await mkdtemp(path.join(os.tmpdir(),'repairs-')),repo=path.join(root,'repo');
  const git=(...args)=>execFileSync('git',args,{cwd:repo,encoding:'utf8',windowsHide:true}).trim();
  await mkdir(repo);
  let app;
  t.after(async()=>{
    await app?.close();
    await rm(root,{recursive:true,force:true,maxRetries:4});
  });
  git('init','-q');
  await writeFile(path.join(repo,'package.json'),JSON.stringify({name:'math',scripts:{test:'node --test'}}));
  for(const file of files) await writeFile(path.join(repo,file),'export const sum=(a,b)=>a-b;');
  await writeFile(path.join(repo,'sum.test.mjs'),"import {sum} from './a.mjs'; if(sum(1,2)!==3) throw Error('a.mjs sum failed');");
  git('add','.');
  git('-c','user.name=QA','-c','user.email=test@example.invalid','commit','-qm','base');
  const seen=[],calls=[];
  async function chat({purpose,messages,nativeTask}) {
    calls.push(purpose);
    if (nativeTask) {
      const {taskId:id,writePaths}=nativeTask;
      const [file]=writePaths;
      seen.push({id,paths:writePaths});
      const expr=seen.length>(serial?1:3)?'Number(a)+Number(b)':file==='a.mjs'?'a*b':'a+b';
      return {content:'ok',changes:[{path:file,content:'export const sum=(a,b)=>'+expr+';'}]};
    }
    if (purpose==='independent_behavior_cases') return json({cases:[{file:'a.mjs',name:'sum',argsJson:'[2,3]',expectedJson:'5',error:''}]});
    if (purpose==='director_next') return json({reason:'Verify sum',...choose(JSON.parse(messages.at(-1).content),serial)});
    if (purpose.includes('review')) return verdict(seen.length===4 && purpose.includes('business_consistency'));
    throw Error('unexpected '+purpose);
  }
  app=await createApp({dataDir:path.join(root,'data'),loadEnv:false,teamEnabled:false,desktopToken:'test',
    desktopWorkflowModels:()=>({resolve:role=>({nativeAgent:role==='coding',model:'stub',chat})})});
  const project=await app.store.create({name:'sum',source:{content:serial?'修复 a.mjs 中的 sum(a,b) 加法函数。':'修复 a.mjs、b.mjs、c.mjs 中的 sum(a,b) 加法函数，输入统一转为数字。'}});
  const run=await app.workflowEngine.startBrownfieldRun(project.id,{targetRepoPath:repo,repairLimits,sourceCommit:git('rev-parse','HEAD'),
    modelSelection:{executor:'native',model:'stub',targetId:'codex-local'},requirePrdApproval:false,awaitCompletion:true});
  const retry=feedback=>app.workflowEngine.retryNode(project.id,run.id,{nodeId:'coding',awaitCompletion:true,modelUsageConfirmed:true,feedback});
  const resume=reviewLimits=>app.workflowEngine.resumeRun(project.id,run.id,{awaitCompletion:true,reviewLimits});
  return {seen,calls,run,retry,resume};
}

test('a zero review allowance stops before any seat, then an explicit increase resumes the same candidate',async t=>{
  const {calls,run,resume}=await fixture(t,{maxReviewCalls:0},true);
  const count=()=>calls.filter(p=>p.startsWith('review_seat_') || p==='independent_review').length;
  assert.equal(run.status,'paused',run.automaticDelivery?.error);
  assert.equal(run.pauseReason,'review_budget_exhausted');
  assert.equal(run.currentNodeId,'review');
  assert.equal(run.brownfieldState.reviewBudgetLedger.blockedBy,'maxReviewCalls');
  assert.ok(run.brownfieldState.reviewBudgetLedger.estimate.initialCalls>0);
  assert.equal(count(),0);
  assert.ok(run.artifacts.some(a=>a.name==='review-budget.json'));
  const commit=run.brownfieldState.brownfield.headCommitSha;
  const resumed=await resume({maxReviewCalls:12});
  assert.equal(resumed.status,'completed',resumed.automaticDelivery?.error);
  assert.equal(resumed.brownfieldState.brownfield.headCommitSha,commit);
  assert.ok(count()>0);
  assert.equal(resumed.brownfieldState.reviewBudgetLedger.used.calls,count());
});

test('test failure then review failure create distinct targeted repairs through the live controller',async t=>{
  const {seen,calls,run}=await fixture(t);
  const state=run.brownfieldState;
  const info=()=>JSON.stringify([run.automaticDelivery.error,calls,seen,state.directorLog?.at(-1),state.reviewHistory,run.runTiming]);
  assert.equal(run.status,'completed',info());
  assert.deepEqual(seen.slice(0,3).map(t=>t.paths[0]).sort(),files);
  assert.deepEqual(seen.slice(3),[{id:'R1-T1',paths:['a.mjs']},{id:'R2-T1',paths:['b.mjs']}],info());
  assert.equal(new Set(seen.map(r=>r.id)).size,5);
  assert.equal(state.taskLedger.length,5);
  for (const {id,paths} of seen.slice(3)) {
    const card=state.taskLedger.find(t=>t.id===id);
    assert.ok(card.sourceTaskIds.includes(seen.find(t=>t.paths[0]===paths[0]).id));
    assert.equal(run.taskStatuses[id].verificationStatus,'passed');
    assert.equal(state.repairChecks.findLast(t=>t.id===id).head,run.brownfieldState.brownfield.headCommitSha);
  }
  assert.deepEqual(state.reviewHistory.map(r=>r.reviewScope.mode),['full','incremental'],info());
  assert.deepEqual(state.reviewHistory[1].reviewScope.inheritedSeats,['security_architecture'],info());
  assert.equal(calls.filter(c=>c.includes('review_seat_')).length,7);
  assert.equal(run.runTiming.modelStarts,calls.length);
  assert.equal(run.runTiming.repairCards,2);
  assert.equal(run.runTiming.reviews.full,1);
  assert.equal(run.runTiming.reviews.incremental,1);
  assert.ok(run.runTiming.elapsedMs>0);
  assert.ok(run.deliverySummary.governance.durationMs>0);
  assert.ok(run.psp);
});

test('explicit zero time and model budgets stop cleanly without calling providers',async t=>{
  for (const limits of [{maxElapsedMs:0},{maxModelCalls:0}]) {
    const {run,calls}=await fixture(t,limits);
    assert.equal(run.status,'failed');
    assert.match(run.automaticDelivery.error,/预算/u);
    assert.deepEqual(calls,[]);
    assert.ok(run.runTiming);
  }
});

test('a serial controller retry without a new finding rechecks the sealed commit without a worker',async t=>{
  const {seen,calls,run,retry}=await fixture(t,undefined,true);
  const detail=r=>JSON.stringify([r.automaticDelivery.error,seen,calls]);
  assert.equal(run.status,'completed',detail(run));
  assert.deepEqual(seen.map(t=>t.id),['TASK-001','R1-T1'],detail(run));
  const before=structuredClone(run.brownfieldState.taskLedger);
  const current=await retry('');
  assert.equal(current.status,'completed',detail(current));
  assert.equal(current.brownfieldState.brownfield.headCommitSha,run.brownfieldState.brownfield.headCommitSha);
  assert.deepEqual(current.brownfieldState.taskLedger,before);
  assert.equal(seen.length,2);
  assert.equal(current.taskStatuses['R1-T1'].verificationStatus,'passed');
});
