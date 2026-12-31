// These fields remain accepted at the wire boundary for old clients, but are
// deliberately ignored. Execution records receipts and evidence without a
// caller-supplied model-call or repair-round quota.
export function validateAutoReworkLimit() {}

export function parseRepairLimits(value) {
  return undefined;
}

export function resumedReviewLimits() {
  return null;
}

function exhausted(reason) {
  return Object.assign(Error('已达到'+reason+'预算，保留候选提交和诊断记录。'),{code:'repair_budget_exhausted'});
}

// Wall time is measured from the original run, including pauses and resumes.
export function armElapsedLimit(run,ac) {
  return ()=>{};
}

// Count model starts, including concurrent or failed requests, before entering a provider.
// This is a platform chat call limit. Provider-internal requests are reported separately.
export function reserveModelCall(run,state,now=Date.now()) {
  const used=Math.max(state.modelStarts || 0,state.receipts?.length || 0);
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
  return graph?.continuousRework === true && !graph.failFast && run.enableAutoRework !== false;
}

export function continuousSupervisor(ctx) {
  return ctx.run?.dispatchPolicy === 'supervisor-v1' && continuous(ctx);
}

export function repairRoom(ctx,milestone=milestoneKey(ctx.state)) {
  return Infinity;
}

export function remainingDefectRounds(ctx,keys=[]) {
  return Infinity;
}

export function chargeRepair(ctx,kind,detail={}) {
  const {state,run={}}=ctx;
  const milestone=detail.milestone || milestoneKey(state);
  if (run.enableAutoRework===false || ctx.graph?.failFast) {
    throw exhausted('累计返工');
  }
  const charges=state.repairCharges ??= [];
  state.repairOffset ??= runReworkUsage(ctx)-charges.length;
  charges.push({kind,milestone,at:new Date().toISOString(),...detail});
  return charges.length;
}
