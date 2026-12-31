import { queueFollowUpWave } from '../follow-up-waves.mjs';
import { classifyFailure, detectNoProgressLoop, normalizeErrorFingerprint } from '../failure-policy.mjs';
import { chargeRepair } from '../repair-budget.mjs';
import { assessProgress } from '../recovery-progress.mjs';
import { computeFailureSignature, convergenceFeedback, failureGroup, failureUnits, recurringFault } from '../rework-convergence.mjs';
import { classifyFailureAttribution, continuous, recordRecovery, recordWaveRecovery, recoveryDecision, testOutput } from '../supervisor-recovery.mjs';
import { recordSpan } from '../supervisor-telemetry.mjs';
import { evaluateReworkCircuitBreaker, recomputeRuntimeTopology } from '../topology-router.mjs';
import { buildAutoReworkFeedback } from './feedback.mjs';

export function evaluateReworkTopology(ctx, metrics, signature, previousSignature) {
  const counts = typeof metrics === 'number'
    ? { sameFailureCount: signature === previousSignature ? 2 : 1, verificationFailures: metrics + 1 }
    : metrics;
  const decision = decideRework(ctx, counts);
  const stop = decision.circuitBroken || ['circuit_break_pause', 'escalate_roundtable'].includes(decision.action);
  return { stop, decision };
}

function inputBudget(ctx) {
  return Number(ctx.maxInputTokens || ctx.graph?.maxTotalInputTokens || ctx.run?.maxTotalInputTokens || ctx.engine?.maxBrownfieldInputTokens || 0);
}

function decideRework(ctx, { sameFailureCount, verificationFailures, remainingReworks }) {
  const mode = (ctx.state.topologyDecision && ctx.state.topologyDecision.mode) || 'single_agent';
  const snap = ctx.contextTelemetry ? ctx.contextTelemetry.snapshot() : null;
  const usedTokens = snap ? (snap.totalActualInputTokens || 0) : 0;
  const maxTokens = inputBudget(ctx);
  const remainingRatio = maxTokens > 0 ? Math.max(0, (maxTokens - usedTokens) / maxTokens) : 1;
  const decision = recomputeRuntimeTopology({
    currentMode: mode,
    metrics: { sameFailureCount, verificationFailures },
    budget: { remainingRatio, remainingCalls: remainingReworks },
    maxDevelopers: Number(ctx.graph?.maxDevelopers || 2),
  });
  ctx.state.topologyDecision = decision;
  ctx.run.topologyDecision = decision;
  ctx.state.topologyHistory = [...(ctx.state.topologyHistory || []), {
    ...decision,
    sameFailureCount,
    verificationFailures,
    remainingRatio: Math.round(remainingRatio * 1000) / 1000,
    at: new Date().toISOString(),
  }];
  ctx.run.topologyHistory = ctx.state.topologyHistory;
  return decision;
}

function reworkCause(plan, error, topologyDecision) {
  if (plan.rootCause) return plan.rootCause;
  if (plan.phase === 'post_coding') return topologyDecision?.rootCause || 'code_defect';
  return error?.code || (plan.targetNodeId === 'design_review' ? 'review_evidence' : 'design_revision');
}

function buildReworkHistoryEntry(plan, failedNodeId, error, round, topologyDecision) {
  return {
    phase: plan.phase, bucket:plan.bucket,
    round,
    failedNodeId,
    targetNodeId: plan.targetNodeId,
    reason: String(error?.message || '').slice(0, 400),
    topologyMode: topologyDecision?.mode || null,
    topologyAction: topologyDecision?.action || 'continue',
    rootCause: reworkCause(plan, error, topologyDecision),
    ...(plan.evidenceKey ? { evidenceKey: plan.evidenceKey } : {}),
    ...(plan.requestedSources ? { requestedSources: plan.requestedSources, snapshotCommit: plan.snapshotCommit, evidenceHash:plan.evidenceHash } : {}),
    at: new Date().toISOString(),
  };
}

function diagnosisNote(decision) {
  return decision?.action==='add_readonly_diagnostician'
    ? '\n【主管诊断指令】同一错误已连续复现，请先定位根因再修改代码，不要重复上一轮相同改动。' : '';
}

function recordAutoReworkTransition(ctx, plan, failedNodeId, error, round, topologyDecision = null) {
  const diagNote = diagnosisNote(topologyDecision);
  const convergence = convergenceFeedback(ctx,failedNodeId,error,plan.targetNodeId);
  const feedback = `${buildAutoReworkFeedback(ctx, failedNodeId, plan.targetNodeId, error, round)}${diagNote}\n${plan.instruction || ''}${convergence}`.trimEnd();
  ctx.state.reworkHistory = [...(ctx.state.reworkHistory || []), buildReworkHistoryEntry(plan, failedNodeId, error, round, topologyDecision)];
  if (plan.phase === 'pre_coding') {
    ctx.run.designReworkCount = ctx.reworkCounts.preCoding;
    const {specRework=0,planningRework=0,qaRepair=0,snapshotExpansion=0}=ctx.reworkCounts;
    ctx.state.preCodingRounds={specRework,planningRework,qaRepair,snapshotExpansion};
  }
  else ctx.run.autoReworkCount = (ctx.state.directorRoundOffset || 0) + round;
  ctx.reworkFeedbackByNode = { ...(ctx.reworkFeedbackByNode || {}), [plan.targetNodeId]: feedback };
  ctx.startFromNodeId = plan.targetNodeId;
  ctx.tracer.log(
    plan.targetNodeId,
    'warn',
    'brownfield_auto_rework',
    `节点 ${failedNodeId} 未通过，自动退回 ${plan.targetNodeId} 执行第 ${round} 轮定点返工（拓扑动作：${topologyDecision?.action || 'continue'}）。`,
  );
}

function failureSignature(ctx, node, error) {
  const {brownfield,visualQa,review} = ctx.state;
  return computeFailureSignature({failedNodeId:node,error,testResult:brownfield?.testResult,visualQa,review});
}

function prepareRecovery(ctx, plan, node, error) {
  if (plan.phase !== 'post_coding' || (!continuous(ctx) && ctx.run.dispatchPolicy!=='supervisor-v1')) return null;
  const entry = recoveryDecision(ctx, node, error, plan);
  if (plan.diagnose && entry.action==='repair') entry.action='diagnose';
  if (plan.joint && entry.action==='diagnose') {
    entry.joint=true;
    entry.reason='由独立诊断席对照上轮修复提出新假设，主管核对后派工';
  }
  if (plan.probe && entry.action!=='hold') {
    entry.action='recheck';
    entry.reason='主管要求独立测试员补证，冻结用例并对照基线和原提交。';
  }
  recordRecovery(ctx, entry);
  if (entry.action === 'backoff') {
    recordSpan(ctx, {
      phase: 'wait',
      step_id: node,
      status: 'backoff',
      wait_ms: entry.retryAfterMs || 0,
      resource_class: 'llm',
      failure_class: 'quota_rate_limit',
      error_fingerprint: entry.errorFingerprint || null,
    });
    throw Object.assign(Error(entry.reason + '。' + error.message), {
      code: 'quota_rate_limit',
      failureClass: 'quota_rate_limit',
      retryAfterMs: entry.retryAfterMs || 0,
    });
  }
  if (entry.action === 'hold') throw Error(entry.reason + '。' + error.message);
  plan.targetNodeId = entry.target;
  return entry;
}

function roundMetrics(recovery,tracker,limit,used) {
  return {
    sameFailureCount: recovery?.occurrence ?? tracker.same,
    verificationFailures: recovery?.occurrence ?? tracker.total,
    remainingReworks: Math.max(recovery?.progress ? 1 : 0,limit-(recovery ? recovery.occurrence-1 : used)),
  };
}

export function resolveSupervisorConvergence({ dispatchPolicy, directorDecided, topologyDecision, recovery }) {
  if (topologyDecision?.circuitBroken || topologyDecision?.action === 'circuit_break_pause') {
    return { stop: true, authority: 'platform_budget_guardrail' };
  }
  if (dispatchPolicy === 'supervisor-v1' && directorDecided) {
    return { stop: false, authority: 'director_supervisor' };
  }
  if (topologyDecision?.action === 'escalate_roundtable') {
    const allowed = recovery?.action === 'diagnose' && recovery?.target === 'coding';
    return { stop: !allowed, authority: 'topology_router' };
  }
  return { stop: false, authority: 'topology_router' };
}

function mustStopRework(decision, recovery, ctx = null, plan = null) {
  return resolveSupervisorConvergence({
    dispatchPolicy: ctx?.run?.dispatchPolicy,
    directorDecided: Boolean(plan?.directorDecided),
    topologyDecision: decision,
    recovery,
  }).stop;
}

function repeatedOwner(state,prev,wave){
  const prior=prev.assignments || state.team?.tasks || state.directorCards || state.taskPlan.tasks;
  const owners=new Set(prior.map(t=>t.owner));
  return wave.tasks.some(t=>owners.has(t.owner));
}

function assignWave(ctx,plan,recovery){
  const {key}=recovery;
  let wave;
  try {
    wave=queueFollowUpWave(ctx,{...plan.followUp,failureKey:key},'repair');
  } catch (waveError) {
    ctx.tracer?.log?.(plan.targetNodeId || 'coding', 'warn', 'followup_wave_fallback',
      `增量返工波次校验未通过（${waveError?.message || waveError}），自动降级为定向修复 coding 节点。`);
    delete plan.followUp;
    return;
  }
  const prev=ctx.state.recoveryLog.filter(r=>r!==recovery && r.key===key).at(-1);
  if(prev && repeatedOwner(ctx.state,prev,wave)) {
    ctx.tracer?.log?.(plan.targetNodeId || 'coding', 'warn', 'followup_wave_same_owner',
      '增量返工波次包含重复负责人，按主管当前诊断放行继续推进。');
  }
  recordWaveRecovery(ctx,recovery,wave);
}

function usedRounds(counts,plan) { return counts[plan.bucket || (plan.phase==='pre_coding' ? 'preCoding' : 'postCoding')] || 0; }

function chargeSupervisor(ctx,node,recovery) {
  chargeRepair(ctx,'supervisor',{node,faultKeys:recovery?.faultKeys,head:ctx.state.brownfield?.headCommitSha});
}

function emitReworkTelemetry(ctx, plan, failedNodeId, error, recovery) {
  const failureClass = recovery?.failureClass || classifyFailure({ error, nodeId: failedNodeId }).failureClass;
  const errorFingerprint = recovery?.errorFingerprint || normalizeErrorFingerprint({ scope: failedNodeId, error }).fingerprint;
  recordSpan(ctx, {
    phase: 'rework',
    step_id: failedNodeId || plan.targetNodeId,
    status: 'requeued',
    resource_class: 'platform',
    failure_class: failureClass,
    error_fingerprint: errorFingerprint,
  });
}

function applyReworkRoundCounters(ctx, plan, counts, nextRound) {
  if (plan.bucket) counts[plan.bucket] = nextRound;
  ctx.reworkCounts = counts;
  if (plan.phase === 'pre_coding') counts.preCoding += 1;
  else counts.postCoding = nextRound;
}

export function advanceAutoReworkRound(ctx, plan, failedNodeId, error, counts, failureTrack) {
  if (plan.phase === 'post_coding' && !plan.retryChecked) guardRetry(ctx,failedNodeId,error);
  const recovery = prepareRecovery(ctx, plan, failedNodeId, error);
  const tracker = failureTrack[plan.bucket || plan.phase] ??= {total:0,same:0};
  tracker.total += 1;
  const sig = failureSignature(ctx, failedNodeId, error);
  tracker.same = sig === tracker.lastSig ? tracker.same + 1 : 1;
  const used = usedRounds(counts,plan);
  const { decision } = evaluateReworkTopology(ctx, roundMetrics(recovery,tracker,plan.maxRounds,used));
  if (mustStopRework(decision,recovery,ctx,plan)) {
    ctx.tracer.log(failedNodeId || plan.targetNodeId, 'error', 'topology_circuit_break', `动态主管终止自动返工：${decision.reason}`);
    throw new Error(`${decision.reason}（原错误：${String(error?.message || error).slice(0, 300)}）`);
  }
  // Validate a requested wave before consuming its final remaining slot.
  if (plan.followUp) assignWave(ctx,plan,recovery);
  if (plan.phase==='post_coding') chargeSupervisor(ctx,failedNodeId,recovery);
  const nextRound = used + 1;
  applyReworkRoundCounters(ctx, plan, counts, nextRound);
  tracker.lastSig = sig;
  recordAutoReworkTransition(ctx, plan, failedNodeId, error, nextRound, decision);
  emitReworkTelemetry(ctx, plan, failedNodeId, error, recovery);
  if (recovery) ctx.state.pendingRecovery = { ...recovery, feedback: ctx.reworkFeedbackByNode[plan.targetNodeId] };
}

function guardFailureUnits(state, node, bf, blockers, errorMessage) {
  if (blockers.length && bf?.testResult?.ok !== false) {
    return failureUnits(state, 'runtime-proof', [...blockers].sort().join('|'));
  }
  return failureUnits(state, node, errorMessage);
}

const BLOCKED_REWORK_CLASSES = new Set([
  'quota_rate_limit', 'env_or_policy_block', 'contract_violation',
  'design_conflict', 'budget_or_loop_exhausted',
]);

function resolveNoProgressLimit(_state, head, fpHistory) {
  const prevHead = fpHistory.at(-1)?.head || null;
  if (head && prevHead && prevHead === head) return 2;
  return 6;
}

function consecutiveNoProgressFaultCount(faultKey, history) {
  let count = 1;
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const row = history[i];
    if (row?.progress) break;
    const matches = row?.faultKeys?.includes(faultKey) || row?.key === faultKey;
    if (!matches) break;
    count += 1;
  }
  return count;
}

function enforceFailurePolicyAndFingerprint(ctx, node, error, errorMessage, blockers, progress) {
  const { state } = ctx;
  const bf = state.brownfield;
  const classified = classifyFailure({ error, nodeId: node, testResult: bf?.testResult, review: state.review });
  const fp = normalizeErrorFingerprint({ scope: node, error, testResult: bf?.testResult, failedChecks: blockers.length ? blockers : undefined });
  if (BLOCKED_REWORK_CLASSES.has(classified.failureClass)) {
    recordSpan(ctx, { phase: 'rework_guard', step_id: node, status: 'blocked', resource_class: 'platform', failure_class: classified.failureClass, error_fingerprint: fp.fingerprint });
    ctx.tracer.log(node, 'error', classified.failureClass, `${classified.policy.summary} ${errorMessage.slice(0, 300)}`);
    throw Object.assign(Error(`${classified.policy.summary} ${errorMessage}`), {
      code: error?.code || classified.failureClass, failureClass: classified.failureClass, autoAction: classified.autoAction, errorFingerprint: fp.fingerprint,
    });
  }
  const fpHistory = (state.fingerprintHistory ??= []);
  const loopCheck = detectNoProgressLoop(fpHistory, fp, { maxConsecutive: resolveNoProgressLimit(state, bf?.headCommitSha || null, fpHistory) });
  fpHistory.push({ node, head: bf?.headCommitSha || null, fingerprint: fp.fingerprint, failedCheckCount: fp.failedCheckCount, at: new Date().toISOString() });
  if (loopCheck.circuitBreak && !progress) {
    recordSpan(ctx, { phase: 'rework_circuit_break', step_id: node, status: 'circuit_broken', resource_class: 'platform', failure_class: 'budget_or_loop_exhausted', error_fingerprint: fp.fingerprint });
    ctx.tracer.log(node, 'error', 'fingerprint_loop_circuit_break', loopCheck.reason);
    throw Object.assign(Error(`${loopCheck.reason} ${errorMessage}`), {
      code: 'fingerprint_loop_circuit_break', failureClass: 'budget_or_loop_exhausted', errorFingerprint: fp.fingerprint,
    });
  }
  return fp;
}

function retryAttribution(state,node,error,errorMessage,blockers) {
  return error?.faultOwner === 'candidate'
    ? 'candidate_code_defect'
    : classifyFailureAttribution({
      errorMessage: node === 'release' ? errorMessage : errorMessage + '\n' + testOutput(state.brownfield?.testResult),
      blockers,
      protectedPaths: state.onboarding?.manifest?.protectedPaths,
    });
}

export function guardRetry(ctx,node,error) {
  const {state} = ctx;
  const bf = state.brownfield;
  const blockers = bf?.runtimeProof?.blockers || [];
  const errorMessage = String(error.message).split('\n报告路径 ')[0];
  const attribution = retryAttribution(state,node,error,errorMessage,blockers);
  const units = guardFailureUnits(state, node, bf, blockers, errorMessage);
  const key = failureGroup(units);
  const history = state.reworkFailures ??= [];
  const fault = recurringFault(units,history);
  const evidence = attribution === 'candidate_code_defect'
    ? assessProgress(ctx,node,{...fault,group:key},units,history) : {};
  const fp = enforceFailurePolicyAndFingerprint(ctx, node, error, errorMessage, blockers, evidence.progress);
  const previous = history.filter(row=>row.faultKeys?.includes(fault.key) || row.key===fault.key);
  const head = bf?.headCommitSha;
  const sameFailureCount = evidence.progress ? 1 : consecutiveNoProgressFaultCount(fault.key, history);
  const decision = evidence.progress
    ? {shouldBreak:false,action:'diagnose_progress',attribution}
    : evaluateReworkCircuitBreaker({sameFailureCount,attribution,
      candidateCommitUnchanged:Boolean(head && previous.at(-1)?.head === head)});
  history.push({node,key,head,sameFailureCount,faultKeys:units.map(u=>u.key),primaryDefect:fault.label,errorFingerprint:fp.fingerprint,failedCheckCount:fp.failedCheckCount,...evidence,...decision});
  if (evidence.progress) ctx.tracer.log(node,'info','supervisor_progress',JSON.stringify(evidence.progress));
  if (!decision.shouldBreak) return;
  ctx.tracer.log(node,'error',decision.action,decision.reason);
  throw Object.assign(Error(decision.reason + '。' + errorMessage),{code:decision.action,attribution});
}
