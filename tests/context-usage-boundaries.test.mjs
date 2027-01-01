import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createContextTelemetry, estimateTokens} from '../lib/agentic/context-budget.mjs';
import {buildDeliverySummary} from '../lib/agentic/reports/summary.mjs';
import {createAgenticLlm} from '../lib/agentic/llm.mjs';
import {createCliConfig} from '../desktop/cli/model.mjs';
import {buildContextSnapshot} from '../desktop/supervisor.mjs';

test('partial, inconsistent or opaque cache counts remain unknown without affecting the spend ledger',()=>{
  const first={actualInputTokens:100,cachedInputTokens:25,estimatedInputTokens:60};
  for (const second of [
    {actualInputTokens:100}, {actualInputTokens:100,cachedInputTokens:115},
    {targetId:'cli-agy',actualInputTokens:80,cachedInputTokens:60},
    {transport:'antigravity-cli',actualInputTokens:90,cachedInputTokens:0},
    {estimatedInputTokens:64,cachedInputTokens:12},
    {actualInputTokens:90,cachedInputTokens:60,cacheAccounting:'unknown'},
  ]) {
    const telemetry=createContextTelemetry();
    telemetry.record(first);
    telemetry.record(second);
    const snap=telemetry.snapshot();
    assert.equal(snap.cacheHitRatio,null,JSON.stringify(second));
    assert.equal(snap.totalCachedInputTokens,25+(second.cachedInputTokens??0));
    assert.equal(snap.totalEffectiveInputTokens,100+(second.actualInputTokens??64));
    assert.throws(()=>telemetry.reserveInputBudget(1,snap.totalEffectiveInputTokens),{code:'token_budget_exceeded'});
    const summary=buildDeliverySummary({status:'completed',spec:{title:'Test'},contextTelemetry:snap});
    assert.equal(summary.governance.cacheHitRatio,null);
  }
  const legacy=buildDeliverySummary({status:'completed',spec:{title:'Test'},contextTelemetry:{
    cacheHitRatio:1,totalActualInputTokens:80,totalCachedInputTokens:160
  }});
  assert.equal(legacy.governance.cacheHitRatio,null);
  assert.doesNotMatch(legacy.markdown,/100%.*Output/);
  const opaque=buildDeliverySummary({status:'completed',spec:{title:'Test'},
    usage:{calls:1,inputTokens:100,cachedInputTokens:60,byRoute:[{targetId:'cli-agy',executor:'managed'}]},
    contextTelemetry:{cacheHitRatio:0.6,totalActualInputTokens:100,totalCachedInputTokens:60}});
  assert.equal(opaque.governance.cacheHitRatio,null);
  const valid=createContextTelemetry();
  valid.record({...first,targetId:'cli-codex'});
  valid.record({actualInputTokens:100,cachedInputTokens:0});
  assert.equal(valid.snapshot().cacheHitRatio,0.125);
});

test('checkpoint preserves context diagnostics and does not double-count receipts or expose unmeasured estimates',()=>{
  const tel=createContextTelemetry();
  const first={purpose:'review_seat_code_shard_2',estimatedInputTokens:30,actualInputTokens:70,
    sharded:true,compacted:true,truncated:['logs'],systemPrefixHash:'42a0',systemPrefixTokens:5,
    cachedInputTokens:45,cliPromptBytes:128,cliPromptEstimatedTokens:33};
  const next={...first,purpose:'review_seat_code_shard_3',actualInputTokens:80,cachedInputTokens:55};
  tel.record(first);
  const checkpoint=JSON.parse(JSON.stringify(tel.exportLedgerState()));
  const before=tel.snapshot();
  const restored=createContextTelemetry();
  restored.seedFromReceipts([{purpose:first.purpose,inputTokens:70,cachedInputTokens:45}],checkpoint);
  assert.deepEqual(restored.snapshot(),before);
  restored.record(next);
  tel.record(next);
  assert.deepEqual(restored.snapshot(),tel.snapshot());
  const snap=restored.snapshot();
  assert.equal(snap.shardedCalls,2);
  assert.equal(snap.compactedCount,2);
  assert.equal(snap.cacheHitRatio,0.667);
  assert.ok(snap.duplicatePrefixRatio>0);
  assert.deepEqual(snap.truncatedSections,['logs']);
  const pair=snap.byPurpose.review_seat_code;
  assert.equal(pair.comparedCalls,2);
  assert.equal(pair.estimatedInputTokens,60);
  assert.equal(pair.actualInputTokens,150);
  assert.equal(pair.cliPromptBytes,256);
  assert.equal(pair.cliPromptEstimatedTokens,66);
  assert.equal(pair.reportedToEstimate,2.5);
  assert.equal(before.byPurpose.review_seat_code.calls,1);
});

test('legacy ledgers preserve spent budget while reconstructing only observable receipt diagnostics',()=>{
  const tel=createContextTelemetry();
  const legacy={receiptCount:1,callCount:1,totalActualInputTokens:20,totalEstimatedInputTokens:16,
    totalEffectiveInputTokens:20,totalCachedInputTokens:12,cachedCount:1,actualCount:1};
  tel.seedFromReceipts([{purpose:'review_seat_code_shard_2',targetId:'cli-agy',inputTokens:20,cachedInputTokens:12},
    {purpose:'diagnose',executor:'native',inputTokens:70,cachedInputTokens:16}],legacy);
  const snap=tel.snapshot();
  assert.equal(snap.totalEffectiveInputTokens,90);
  assert.equal(snap.shardedCalls,1);
  assert.equal(snap.cacheHitRatio,null);
  assert.equal(snap.duplicatePrefixRatio,null);
  assert.equal(snap.diagnosticsPartial,true);
  assert.equal(snap.missingNativePeaks,1);
  assert.equal(snap.byPurpose.review_seat_code.reportedToEstimate,null);
  assert.equal(snap.byPurpose.diagnose.reportedToEstimate,null);
});

test('managed Antigravity measures the serialized CLI prompt and never assumes a cache denominator',async()=>{
  const item={key:'agy',command:'mock',prefix:[],model:'gemini-test',name:'Antigravity'};
  let prompt;
  const config=createCliConfig(item,async (_command,_args,{input})=>{
    prompt=JSON.parse(input).message.content;
    return {exitCode:0,terminationConfirmed:true,stdout:JSON.stringify({event:'result',result:{
      status:'SUCCESS',response:'done',usage:{input_tokens:2000,output_tokens:1,cache_read_tokens:50}
    }})};
  });
  const llm=createAgenticLlm({config,fetchImpl:()=>assert.fail('must not send HTTP')});
  const {receipt}=await llm.chat({role:'review',purpose:'review_seat_code',messages:[{role:'user',content:'新需求 SECRET_SENTINEL'}]});
  assert.equal(receipt.cliPromptBytes,Buffer.byteLength(prompt));
  assert.equal(receipt.cliPromptEstimatedTokens,estimateTokens(prompt));
  assert.equal(receipt.cacheAccounting,'unknown');
  assert.doesNotMatch(JSON.stringify(receipt),/SECRET_SENTINEL/);
});

test('desktop snapshot will not invent a cache hit percentage when receipts are incomplete or incompatible',()=>{
  const one={role:'assistant',text:'A',usage:{inputTokens:100,outputTokens:10,cacheReadTokens:55}};
  for (const second of [{...one,usage:{inputTokens:80}}, {...one,providerName:'Antigravity'},
    {...one,usage:{inputTokens:100,cacheReadTokens:101}}]){
    const result=buildContextSnapshot({project:{name:'snapshot'},run:null,history:[one,second],modelId:'model'});
    assert.equal(result.sessionTotals.cacheHitRate,null);
  }
});
