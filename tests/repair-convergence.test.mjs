import test from 'node:test';
import assert from 'node:assert/strict';
import {recoveryDecision, failureKey} from '../lib/agentic/workflow/supervisor-recovery.mjs';
import {convergenceFeedback} from '../lib/agentic/workflow/rework-convergence.mjs';
import * as runner from '../lib/agentic/workflow/brownfield-runner.mjs';

function simulate(groups, maxRounds=8) {
  const state={recoveryLog:[],brownfield:{}}, results=[];
  for (const [i,names] of groups.entries()) {
    const head=String(i+1).repeat(40);
    const stderr=names.map(t=>'- FAIL City.'+t+': measured '+i+'m').join('\n');
    state.brownfield={headCommitSha:head,testResult:{commitSha:head,actualExecuted:true,ok:false,stderr}};
    const error=Object.assign(Error('M5 验收阻塞，保留候选提交 '+head),{code:'milestone_blocked'});
    const node=i%2===0?'coding':'api_test';
    const row=recoveryDecision({state},node,error,{targetNodeId:'coding',maxRounds});
    state.recoveryLog.push(row);
    convergenceFeedback({state},node,error);
    results.push([row.occurrence,state.reworkConvergence.current.repeatCount,row.action]);
  }
  return results;
}

test('one defect survives changing co-failures, stages, measurements and candidate commits',()=>{
  const runs=simulate([['Drive'],['Drive','Camera'],['Camera','Drive','Walk'],['Drive','Camera'],['Drive']]);
  assert.deepEqual(runs.map(([n,r])=>[n,r]),[[1,0],[2,1],[3,2],[4,3],[5,4]]);
  assert.equal(runs[1][2],'diagnose');
  assert.equal(simulate([['Drive'],['Other'],['Drive','Camera'],['Drive','Walk']],2).at(-1)[2],'hold');
});

test('a changing SHA is not a new milestone fault, independent scenarios stay distinct',()=>{
  const state={brownfield:{}};
  const fault=(n,id='M5')=>failureKey(state,'coding',id+' 验收阻塞，保留候选提交 '+n.repeat(40)+'，请从编码阶段恢复。');
  assert.equal(fault('a'),fault('b'));
  assert.notEqual(fault('a'),fault('a','M4'));
  assert.deepEqual(simulate([['Drive(1)'],['Drive(2)'],['Drive(1)']]).map(a=>a[0]),[1,1,2]);
});

test('explicit run-wide repair ceiling survives a manually reset session',async()=>{
  const ctx={run:{dispatchPolicy:'supervisor-v1',autoReworkCount:4,maxAutoReworkRounds:4},
    ac:new AbortController(),graph:{maxReworkRounds:5,nodes:[]},state:{directorRoundOffset:4,brownfield:{headCommitSha:'a',worktreePath:'repo'}}};
  const plan=await runner.resolveAutoReworkPlan(ctx,'api_test',[['coding','api_test']],Error('assertion failed'),
    {postCoding:0},{preCoding:2,postCoding:4});
  assert.equal(plan,null);
});

test('the final budget slot can open a wave, and restored histories cannot recycle a retired id',()=>{
  const card={owner:'A',writePaths:['a.mjs'],acceptance:['fix sum'],title:'Sum',description:'Fix sum'};
  const state={taskPlan:{tasks:[{...card,id:'TASK-001'}]},brownfield:{worktreePath:process.cwd(),headCommitSha:'base'},
    taskLedger:[{id:'W1-T1'}],retiredTaskIds:['W1-T1'],recoveryLog:[]};
  const ctx={state,run:{dispatchPolicy:'supervisor-v1',repairLimits:{maxRepairRounds:1}},
    graph:{},reworkFeedbackByNode:{},tracer:{log(){}}};
  const plan={phase:'post_coding',targetNodeId:'coding',maxRounds:4,retryChecked:true,
    followUp:{reason:'review blockers',followUpTasks:[card]}};
  runner.advanceAutoReworkRound(ctx,plan,'review',Error('sum invalid'),{preCoding:0,postCoding:0},{});
  assert.equal(state.followUpWaves[0].id,'W2');
  assert.equal(state.followUpWaves[0].tasks[0].id,'W2-T1');
  assert.equal(state.repairCharges.length,1);
  assert.throws(()=>runner.chargeRepair(ctx,'worker'),{code:'repair_budget_exhausted'});
});

test('separate milestone and defect limits cover worker, supervisor and milestone decisions after resume',async()=>{
  const {parseRepairLimits,chargeRepair,reserveModelCall}=await import('../lib/agentic/workflow/repair-budget.mjs');
  for (const invalid of [{maxModelCalls:-1},{maxElapsedMs:0.5},{maxPerTask:99},[]]) {
    assert.throws(()=>parseRepairLimits(invalid),/repairLimits/u);
  }
  const run={repairLimits:parseRepairLimits({maxPerMilestone:2,maxPerDefect:1,maxModelCalls:2})};
  const state={receipts:[{}]};
  chargeRepair({state,run},'worker',{milestone:'M1',faultKeys:['A','B']});
  const resumed=structuredClone({state,run});
  const charge=(milestone,fault)=>chargeRepair(resumed,'supervisor',{milestone,faultKeys:[fault]});
  assert.throws(()=>charge('M2','B'),{code:'repair_budget_exhausted'});
  charge('M1','C');
  assert.throws(()=>charge('M1','D'),{code:'repair_budget_exhausted'});
  chargeRepair(resumed,'milestone',{milestone:'M2',faultKeys:['D']});
  assert.equal(resumed.state.repairCharges.length,3);
  reserveModelCall(run,resumed.state);
  assert.throws(()=>reserveModelCall(run,resumed.state),{code:'repair_budget_exhausted'});
});

test('wall time includes pauses, aborts an in-flight wait and disarms cleanly',async()=>{
  const {armElapsedLimit}=await import('../lib/agentic/workflow/repair-budget.mjs');
  const run={createdAt:new Date(Date.now()-2000).toISOString(),repairLimits:{maxElapsedMs:1000}};
  const past=new AbortController();
  armElapsedLimit(run,past)();
  assert.equal(past.signal.reason.code,'repair_budget_exhausted');
  const active=new AbortController(),cancelled=new AbortController();
  run.repairLimits.maxElapsedMs=80;
  run.createdAt=new Date().toISOString();
  armElapsedLimit(run,cancelled)();
  const clear=armElapsedLimit(run,active);
  await new Promise(resolve=>setTimeout(resolve,120));
  clear();
  assert.equal(cancelled.signal.aborted,false);
  assert.equal(active.signal.reason.code,'repair_budget_exhausted');
});
