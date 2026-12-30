import { HttpError } from '../../core/documents.mjs';
import { reviewLimitKeys } from '../review/budget.mjs';

const allowed = new Set(['maxElapsedMs','maxModelCalls','maxRepairRounds','maxPerMilestone','maxPerDefect',...reviewLimitKeys]);

export function validateAutoReworkLimit(value) {
  if (value != null && (!Number.isSafeInteger(value) || value < 0)) {
    throw new HttpError(422, 'maxAutoReworkRounds 必须是非负安全整数。');
  }
}

export function parseRepairLimits(value) {
  if (value == null) return undefined;
  if (Array.isArray(value) || typeof value !== 'object' ||
      Object.entries(value).some(([k,v])=>!allowed.has(k) || !Number.isSafeInteger(v) || v<0)) {
    throw new HttpError(422,'repairLimits 仅接受非负整数上限，支持 '+[...allowed].join('、'));
  }
  if (value.maxReviewConcurrency === 0 || value.maxReviewConcurrency > 4 || value.maxReviewToolRounds > 2) {
    throw new HttpError(422,'repairLimits 的审查并发为 1 至 4，补读轮数为 0 至 2。');
  }
  return {...value};
}

export function resumedReviewLimits(run, overrides) {
  if (overrides == null) return null;
  const parsed = parseRepairLimits(overrides);
  if (run.pauseReason !== 'review_budget_exhausted' || run.executionMode !== 'brownfield' ||
      Object.keys(parsed).some(key=>!reviewLimitKeys.includes(key))) {
    throw new HttpError(422,'仅在审查预算暂停时可以调整审查上限。');
  }
  return {...run.repairLimits,...parsed};
}

function exhausted(reason) {
  return Object.assign(Error('已达到'+reason+'预算，保留候选提交和诊断记录。'),{code:'repair_budget_exhausted'});
}

// Wall time is measured from the original run, including pauses and resumes.
export function armElapsedLimit(run,ac) {
  const limit=run.repairLimits?.maxElapsedMs;
  if (limit==null) return ()=>{};
  const started=Date.parse(run.createdAt);
  let timer;
  function check() {
    const remaining=limit-(Date.now()-started);
    if (!(remaining>0)) {
      ac.abort(exhausted('运行时间'));
      return;
    }
    timer=setTimeout(check,Math.min(remaining,2147483647));
    timer.unref();
  }
  check();
  return ()=>clearTimeout(timer);
}

// Count model starts, including concurrent or failed requests, before entering a provider.
// This is a platform chat call limit. Provider-internal requests are reported separately.
export function reserveModelCall(run,state,now=Date.now()) {
  const limits=run.repairLimits || {};
  const used=Math.max(state.modelStarts || 0,state.receipts?.length || 0);
  if (used >= limits.maxModelCalls) throw exhausted('运行模型调用');
  if (now-Date.parse(run.createdAt) >= limits.maxElapsedMs) throw exhausted('运行时间');
  state.modelStarts=used+1;
}

function milestoneKey(state) {
  return state.blockedMilestone || state.brownfield?.blockedMilestone || 'integration';
}

export function runReworkUsage({state,run}) {
  const charges=state.repairCharges || [];
  const oldOuter=Math.max(run?.autoReworkCount || 0,
    (state.directorRoundOffset || 0)+(state.directorRounds?.postCoding || 0));
  const observed=charges.filter(c=>c.kind==='supervisor').length;
  return charges.length+Math.max(state.repairOffset || 0,oldOuter-observed);
}

export function continuous({ graph, run }) {
  return graph?.continuousRework === true && !graph.failFast && graph.maxReworkRounds > 1
    && run.enableAutoRework !== false && !Number.isInteger(run.maxAutoReworkRounds);
}

export function continuousSupervisor(ctx) {
  return ctx.run?.dispatchPolicy === 'supervisor-v1' && continuous(ctx);
}

export function repairRoom(ctx,milestone=milestoneKey(ctx.state)) {
  const {state,run={}}=ctx;
  const limits=run.repairLimits || {};
  if (run.dispatchPolicy === 'supervisor-v1' && ctx.graph?.maxReworkRounds === 1) return 0;
  const total=Math.min(limits.maxRepairRounds ?? Infinity,run.maxAutoReworkRounds ?? Infinity);
  const local=(state.repairCharges || []).filter(c=>c.milestone===milestone).length;
  return Math.min(total-runReworkUsage(ctx),(limits.maxPerMilestone ?? Infinity)-local);
}

export function remainingDefectRounds(ctx,keys=[]) {
  const max=ctx.run?.repairLimits?.maxPerDefect;
  if (max==null) return Infinity;
  const charges=ctx.state.repairCharges || [];
  return max-Math.max(0,...keys.map(key=>charges.filter(c=>c.faultKeys?.includes(key)).length));
}

export function chargeRepair(ctx,kind,detail={}) {
  const {state,run={}}=ctx;
  const milestone=detail.milestone || milestoneKey(state);
  if (run.enableAutoRework===false || ctx.graph?.failFast || repairRoom(ctx,milestone)<=0) {
    throw exhausted('累计返工');
  }
  if (remainingDefectRounds(ctx,detail.faultKeys)<=0) throw exhausted('同一缺陷返工');
  const charges=state.repairCharges ??= [];
  state.repairOffset ??= runReworkUsage(ctx)-charges.length;
  charges.push({kind,milestone,at:new Date().toISOString(),...detail});
  return charges.length;
}
