import test from 'node:test';
import assert from 'node:assert/strict';
import * as psp from '../lib/agentic/reports/psp.mjs';
import * as runner from '../lib/agentic/workflow/brownfield-runner.mjs';

const time=n=>new Date(1700000000000+n).toISOString();
const row=(nodeId,attemptNo,start,end,status='passed',payload={})=>({id:nodeId+'-'+attemptNo,nodeId,attemptNo,
  startedAt:time(start),finishedAt:end==null?null:time(end),durationMs:end==null?null:end-start,status,payload});

test('the release timestamp and every attempt determine wall time, active time and non-overlapping gaps',()=>{
  const attempts=[row('coding',1,10,100,'failed'),row('coding',2,120,220),
    row('api_test',1,180,240,'passed',{verification:{mcpUnityBootMs:12,repoVerifyMs:28}}),
    row('coding',3,260,null,'running'),row('review',1,310,350),row('release',1,350,null,'running')];
  const run={createdAt:time(0),updatedAt:time(5000),nodeTraces:{release:{finishedAt:time(400)}}};
  const state={waits:[{startedAt:time(240),finishedAt:time(260),status:'paused'}],
    modelWindows:[[Date.parse(time(20)),Date.parse(time(80))],[Date.parse(time(45)),Date.parse(time(90))]],
    repairCharges:[{kind:'milestone'},{kind:'worker'}],reviewHistory:[{reviewScope:{mode:'full',freshSeats:['a','b']}}]};
  const result=psp.summarizeRunTiming({run,state,attempts,currentAttemptId:'release-1',receipts:[{durationMs:60},{durationMs:45}]});
  assert.equal(result.elapsedMs,400);
  assert.equal(result.nodeMs,340);
  assert.equal(result.activeMs,300);
  assert.equal(result.overlapMs,40);
  assert.equal(result.unattributedMs,80);
  assert.equal(result.waitMs,20);
  assert.equal(result.unfinishedAttempts,1);
  assert.equal(result.modelServiceMs,105);
  assert.equal(result.modelWallMs,70);
  assert.equal(result.nodes.coding.durationMs,190);
  assert.equal(result.nodes.coding.retryMs,100);
  assert.equal(result.phases.mcpUnityBootMs,12);
  assert.equal(result.repairRounds,2);
  assert.equal(result.reviews.full,1);
  const report=psp.buildPspPostmortemReport({timing:result,nodeTraces:{coding:{durationMs:100}}});
  assert.equal(report.effort.codingMs,190);
  assert.equal(report.effort.totalDurationMs,400);
  assert.equal(report.quality.reworkRounds,2);
  assert.match(report.markdown,/未归因/u);
});
test('missing receipt durations stay unknown and overlapping stages never extend elapsed release time',()=>{
  const attempts=[row('coding',1,0,300),row('api_test',1,0,300)];
  const result=psp.summarizeRunTiming({run:{createdAt:time(0)},state:{},attempts,endedAt:time(300),receipts:[{}]});
  assert.equal(result.modelWallMs,null);
  assert.equal(result.modelServiceMs,null);
  assert.equal(result.activeMs,300);
  assert.equal(result.nodeMs,600);
  assert.equal(psp.buildPspPostmortemReport({timing:result}).effort.totalDurationMs,300);
});
test('global, milestone and defect budgets count nested work together across restarts',()=>{
  const ctx={state:{},run:{autoReworkCount:2,maxAutoReworkRounds:6,repairLimits:{maxPerDefect:1,maxPerMilestone:2}}};
  const spend=(milestone,fault,kind='worker')=>runner.chargeRepair(ctx,kind,{milestone,faultKeys:[fault]});
  spend('M1','A','milestone');
  assert.throws(()=>spend('M2','A'),{code:'repair_budget_exhausted'});
  spend('M1','B');
  assert.throws(()=>spend('M1','C'),{code:'repair_budget_exhausted'});
  ctx.state=structuredClone(ctx.state);
  spend('M2','C','supervisor');
  spend('M2','D');
  assert.throws(()=>spend('M3','E'),{code:'repair_budget_exhausted'});
  assert.equal(ctx.state.repairCharges.length,4);
});
test('model budget includes failed or concurrently reserved calls and rejects elapsed runs',()=>{
  const state={receipts:[{}]},run={createdAt:time(0),repairLimits:{maxElapsedMs:40,maxModelCalls:2}};
  runner.reserveModelCall(run,state,Date.parse(time(5)));
  assert.throws(()=>runner.reserveModelCall(run,state,Date.parse(time(10))),{code:'repair_budget_exhausted'});
  assert.throws(()=>runner.reserveModelCall(run,{},Date.parse(time(41))),{code:'repair_budget_exhausted'});
});
