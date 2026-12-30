import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { estimateMessagesTokens } from '../context-budget.mjs';

// Limits are cumulative within a run, including failed calls and earlier revisions.
// A call means one HANSER chat invocation, not a provider billing unit.
// Concurrency controls dispatch. Cumulative caps are opt-in and omitted when unset.
export const defaultReviewLimits = Object.freeze({maxReviewConcurrency:2});
export const reviewLimitKeys = [
  'maxReviewCalls', 'maxReviewInputTokens', 'maxReviewOutputTokens',
  'maxReviewConcurrency', 'maxReviewToolRounds',
];

function limitsOf(overrides) {
  const limits = {...defaultReviewLimits};
  for (const key of reviewLimitKeys) if (overrides?.[key] != null) limits[key] = overrides[key];
  return limits;
}

const count = value => Number.isSafeInteger(value) && value >= 0;
const usageFields = ['calls','inputTokens','outputTokens','unknownUsageCalls'];
function historicUsage(receipts) {
  const used = {calls:0,inputTokens:0,outputTokens:0,unknownUsageCalls:0};
  for (const receipt of receipts || []) {
    if (!/^(?:review_seat_|independent_review|failure_triage_review|review_verify_)/u.test(receipt.purpose || '')) continue;
    used.calls++;
    if (count(receipt.inputTokens)) used.inputTokens += receipt.inputTokens;
    if (count(receipt.outputTokens)) used.outputTokens += receipt.outputTokens;
    if (!count(receipt.inputTokens) || !count(receipt.outputTokens)) used.unknownUsageCalls++;
  }
  return used;
}

// Commit a tiny reservation before entering the provider. A crash between
// reservation and settlement leaves a conservative charge, never a fresh cap.
async function usageStore(dir,runId) {
  if (!dir || !runId) return {save:async()=>{}};
  const root = path.join(dir,'review-usage');
  await mkdir(root,{recursive:true,mode:0o700});
  if (!(await lstat(root)).isDirectory()) throw Error('审查用量目录无效');
  const file = path.join(root,createHash('sha256').update(runId).digest('hex')+'.json');
  let prior;
  try {
    const stat = await lstat(file);
    if (!stat.isFile() || stat.size > 4096) throw Error('审查用量记录无效');
    prior = JSON.parse(await readFile(file,'utf8'));
    if (prior.runId !== runId || !usageFields.every(k=>count(prior[k]))) throw Error('审查用量记录与当前运行不符');
  } catch (err) { if (err.code !== 'ENOENT') throw err; }
  let tail = Promise.resolve();
  return {prior,save(usage) {
    const content = JSON.stringify({...usage,runId});
    tail = tail.then(async()=>{
      const tmp = file+'.'+randomUUID()+'.tmp';
      await writeFile(tmp,content,{flag:'wx',mode:0o600});
      await rename(tmp,file);
    });
    return tail;
  }};
}

function exhausted(ledger,key) {
  ledger.blockedBy = key;
  return Object.assign(Error('独立审查预算不足（'+key+'）。已保留候选和完整分片，未覆盖部分不能放行。'), {
    code:'review_budget_exhausted',failureClass:'budget_or_loop_exhausted',reviewBudgetLedger:ledger,
  });
}

function checkRoom(ledger,calls,input,output) {
  const {limits,used} = ledger;
  if (limits.maxReviewCalls != null && used.calls+calls>limits.maxReviewCalls) throw exhausted(ledger,'maxReviewCalls');
  if (limits.maxReviewInputTokens != null && used.inputTokens+input>limits.maxReviewInputTokens) throw exhausted(ledger,'maxReviewInputTokens');
  if (limits.maxReviewOutputTokens != null && used.outputTokens+output>limits.maxReviewOutputTokens) throw exhausted(ledger,'maxReviewOutputTokens');
}

function settle(used,reserved,receipt) {
  const knownIn=count(receipt?.inputTokens);
  const knownOut=count(receipt?.outputTokens);
  if (knownIn) used.inputTokens+=receipt.inputTokens-reserved.input;
  if (knownOut) used.outputTokens+=receipt.outputTokens-reserved.output;
  if (knownIn && knownOut) used.unknownUsageCalls--;
}

function chargeChat(ledger,store,base) {
  const {used} = ledger;
  let stop;
  async function invoke(opts,reserved) {
    used.calls++;
    used.unknownUsageCalls++;
    used.inputTokens+=reserved.input;
    used.outputTokens+=reserved.output;
    await store.save(used);
    let receipt;
    try {
      opts.signal?.throwIfAborted();
      const response=await base.chat(opts);
      receipt=response.receipt;
      return response;
    } catch (err) {
      receipt=err.receipt;
      stop ??= err;
      throw err;
    } finally {
      settle(used,reserved,receipt);
      await store.save(used);
    }
  }
  return async opts=>{
    if (stop) throw stop;
    const input=estimateMessagesTokens(opts.messages,opts.tools);
    const output=opts.maxOutputTokens ?? 8192;
    try {
      opts.signal?.throwIfAborted();
      checkRoom(ledger,1,input,output);
      return await invoke(opts,{input,output});
    } catch (err) {
      stop ??= err;
      throw err;
    }
  };
}

export async function createReviewBudget({limits,receipts,previous,runId,dir,commit}) {
  const store=await usageStore(dir,runId);
  const used=historicUsage(receipts);
  for (const source of [previous?.used,store.prior]) {
    for (const key of usageFields) if (count(source?.[key])) used[key]=Math.max(used[key],source[key]);
  }
  const ledger={commit,limits:limitsOf(limits),used,atStart:{...used},seats:[],shards:[]};
  return {
    ledger,limits:ledger.limits,
    wrap:base=>({...base,chat:chargeChat(ledger,store,base)}),
    planSeat(plan) {ledger.seats.push(plan);},
    recordShard(shard) {ledger.shards.push(shard);},
    preflight(tracer,routing) {
      ledger.routing=routing;
      const calls=ledger.seats.reduce((n,seat)=>n+seat.planned-seat.restored,0);
      const input=ledger.seats.reduce((n,seat)=>n+seat.plannedInputTokens,0);
      ledger.estimate={initialCalls:calls,initialInputTokens:input};
      tracer?.log?.('review','info','review_budget_plan',JSON.stringify({limits:ledger.limits,used,estimate:ledger.estimate}));
      if (calls) checkRoom(ledger,calls,input,0);
    },
  };
}

// Wait for calls already admitted to settle and save their completed shards.
// No later seat may start once any active reviewer fails.
export async function runSeatQueue(prepared,limit) {
  let next=0, failure;
  const results=[];
  async function worker() {
    while (!failure && next<prepared.length) {
      const i=next++;
      try { results[i]=await prepared[i].run(); }
      catch (error) { failure ??= error; }
    }
  }
  await Promise.all(Array.from({length:Math.min(limit,prepared.length)},worker));
  if (failure) throw failure;
  return results;
}
