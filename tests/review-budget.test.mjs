import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import {mkdtemp,rm} from 'node:fs/promises';
import {parseRepairLimits,resumedReviewLimits} from '../lib/agentic/workflow/repair-budget.mjs';
import {runReviewToolLoop} from '../lib/agentic/review/reader-tools.mjs';
import {createReviewBudget,runSeatQueue} from '../lib/agentic/review/budget.mjs';
import {buildReviewReportMarkdown} from '../lib/agentic/acceptance/review.mjs';

const req={messages:[{role:'user',content:'look'}],maxOutputTokens:100};
const code='review_budget_exhausted';
const reply={receipt:{inputTokens:70,outputTokens:13}};
const prior={...reply.receipt,purpose:'review_seat_security_architecture'};

test('unlimited review records usage beyond historical defaults and preserves it on restart',async t=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'review-usage-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const opts={dir,runId:'uncapped'};
  const used={calls:100,inputTokens:4_000_000,outputTokens:600_000,unknownUsageCalls:1};
  const budget=await createReviewBudget({...opts,previous:{used,limits:{maxReviewCalls:100}}});
  budget.planSeat({planned:1,restored:0,plannedInputTokens:50});
  budget.preflight();
  await budget.wrap({chat:async()=>reply}).chat(req);
  assert.deepEqual(budget.limits,{maxReviewConcurrency:2});
  const resumed=await createReviewBudget(opts);
  assert.deepEqual(resumed.ledger.atStart,{calls:101,inputTokens:4_000_070,outputTokens:600_013,unknownUsageCalls:1});
  const capped=await createReviewBudget({...opts,limits:parseRepairLimits({maxReviewCalls:101})});
  assert.deepEqual(capped.limits,{maxReviewConcurrency:2,maxReviewCalls:101});
  await assert.rejects(capped.wrap({chat:async()=>assert.fail('explicit cap ignored')}).chat(req),{code});
});

test('the review report distinguishes unset limits from explicit zero and finite limits',async()=>{
  const limits=parseRepairLimits({maxReviewCalls:0,maxReviewOutputTokens:300,maxReviewConcurrency:1});
  const budget=await createReviewBudget({limits});
  budget.preflight();
  const reviewBudget=JSON.parse(JSON.stringify(budget.ledger));
  assert.deepEqual(reviewBudget.limits,limits);
  const report=buildReviewReportMarkdown({reviewResult:{reviewBudget,verdict:'pass',routing:'accepted',
    openBlockingIssues:0,blockingCodeDefects:[],blockingVerificationGaps:[],advisories:[]}});
  assert.match(report,/累计 0\/0 次/u);
  assert.match(report,/输入 0 tokens（未设上限）/u);
  assert.match(report,/输出 0\/300 tokens/u);
  assert.doesNotMatch(report,/undefined|Infinity|null/u);
});

test('review caps reject invalid values and a resume cannot change unrelated run budgets',()=>{
  for (const limits of [{maxReviewCalls:-1},{maxReviewConcurrency:0},{maxReviewConcurrency:5},
    {maxReviewInputTokens:1.5},{maxReviewOutputTokens:'500'}]) {
    assert.throws(()=>parseRepairLimits(limits),/repairLimits/u);
  }
  assert.equal(parseRepairLimits({maxReviewToolRounds:3}).maxReviewToolRounds,3);
  const run={pauseReason:code,executionMode:'brownfield',repairLimits:{maxModelCalls:30}};
  assert.throws(()=>resumedReviewLimits(run,{maxModelCalls:200}));
  assert.deepEqual(resumedReviewLimits(run,{maxReviewCalls:11}),{maxModelCalls:30,maxReviewCalls:11});
});

test('a concurrent sibling cannot spend a reserved call and restarts charge historical usage only once',async t=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'review-usage-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const opts={dir,runId:'same-run',limits:{maxReviewCalls:2},receipts:[prior,{purpose:'design_review'}]};
  const budget=await createReviewBudget(opts);
  let called=0;
  const llm=budget.wrap({async chat(){called++;return reply;}});
  const results=await Promise.allSettled([llm.chat(req),llm.chat(req)]);
  assert.equal(called,1);
  assert.equal(results.filter(x=>x.reason?.code===code).length,1);
  const resumed=await createReviewBudget({...opts,receipts:[prior,prior]});
  await assert.rejects(resumed.wrap(llm).chat(req),{code});
  assert.deepEqual(resumed.ledger.used,{calls:2,inputTokens:140,outputTokens:26,unknownUsageCalls:0});
  const newRun=await createReviewBudget({...opts,runId:'unrelated',receipts:[]});
  assert.equal(newRun.ledger.used.calls,0);
});

test('input and output ceilings block at dispatch, failures and missing usage remain charged',async()=>{
  let calls=0;
  for(const limits of [{maxReviewInputTokens:0},{maxReviewOutputTokens:99}]){
    const b=await createReviewBudget({limits});
    await assert.rejects(b.wrap({chat:async()=>calls++}).chat(req),{code});
  }
  assert.equal(calls,0);
  const b=await createReviewBudget({limits:{maxReviewCalls:2}});
  const llm=b.wrap({async chat(){if (++calls===2) throw Error('timeout');return {};}});
  await llm.chat(req);
  await assert.rejects(llm.chat(req),/timeout/u);
  assert.equal(b.ledger.used.unknownUsageCalls,2);
  assert.equal(b.ledger.used.outputTokens,200);
  assert.equal(b.ledger.used.calls,2);
  assert.ok(b.ledger.used.inputTokens>0);
});

test('preflight counts only missing shards and a failed worker stops the seat queue',async()=>{
  const b=await createReviewBudget({limits:{maxReviewCalls:1}});
  b.planSeat({planned:10,restored:9,plannedInputTokens:20});
  b.preflight();
  assert.equal(b.ledger.estimate.initialCalls,1);
  b.planSeat({planned:1,restored:0,plannedInputTokens:10});
  assert.throws(()=>b.preflight(),{code});
  const seen=[];
  const plans=[0,1,2,3].map(id=>({async run(){
    seen.push(id);
    if(id===0) throw Error('exhausted');
    await new Promise(resolve=>setImmediate(resolve));
    seen.push('settled');
  }}));
  await assert.rejects(runSeatQueue(plans,2),/exhausted/u);
  assert.deepEqual(seen,[0,1,'settled']);
});

test('routed reviews can batch missing evidence but cannot open an unbounded tool loop',async()=>{
  for(const [maxRounds,expected] of [[undefined,2],[0,1],[2,3]]){
    let calls=0;
    await runReviewToolLoop({riskRouted:true,maxRounds,reviewRevision:{commit:'different'},candidateCommit:'a',
      chat:async()=>({content:JSON.stringify({tools:[{name:'list',prefix:String(calls++)}]})}),messages:[]});
    assert.equal(calls,expected);
  }
});
