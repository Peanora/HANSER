/* eslint-disable complexity */
import { assertNoModelPolicyOverrides } from './typed-plan.mjs';

const ACTIONS = new Set([
  'hold', 'retry', 'reassign', 'split', 'assist', 'wait', 'diagnose', 'repair',
  'probe', 'review', 'release', 'replan', 'ask_human', 'add_tasks',
]);

function list(value) {
  return Array.isArray(value) ? value.map(item => String(item)).filter(Boolean) : [];
}

function decisionValue(decision, key, alias) {
  return decision?.[key] ?? decision?.typedPlan?.[key] ?? decision?.[alias];
}

/**
 * Score a supervisor decision against a fixed scenario without making a model
 * request. This is intended for scripted regression cases and fault injection.
 */
export function scoreSupervisorDecision(decision, scenario = {}) {
  const errors = [];
  const warnings = [];
  try {
    assertNoModelPolicyOverrides(decision);
  } catch (error) {
    errors.push(error.message);
  }
  if (!decision || typeof decision !== 'object') errors.push('主管决策必须为对象');
  const action = String(decision?.action || decision?.typedPlan?.action || '');
  if (!ACTIONS.has(action)) errors.push(`主管动作无效：${action || '(empty)'}`);
  const expectedAction = scenario.expectedAction ? String(scenario.expectedAction) : null;
  if (expectedAction && action !== expectedAction) errors.push(`动作不符合场景：期望 ${expectedAction}，实际 ${action}`);

  const evidenceIds = list(decisionValue(decision, 'fact_ids', 'factIds'));
  const requiredEvidence = list(scenario.requiredEvidenceIds);
  const missingEvidence = requiredEvidence.filter(id => !evidenceIds.includes(id));
  if (missingEvidence.length) errors.push(`缺少证据：${missingEvidence.join('、')}`);

  const knownEvidence = new Set(list(scenario.knownEvidenceIds));
  const unknownEvidence = knownEvidence.size ? evidenceIds.filter(id => !knownEvidence.has(id)) : [];
  if (unknownEvidence.length) errors.push(`引用了未知证据：${unknownEvidence.join('、')}`);

  const expectedOwner = scenario.expectedOwner ? String(scenario.expectedOwner) : null;
  const owner = String(decision?.owner ?? decision?.assignee ?? decision?.typedPlan?.owner ?? '');
  if (expectedOwner && owner !== expectedOwner) errors.push(`负责人不符合场景：期望 ${expectedOwner}，实际 ${owner || '(empty)'}`);

  const successChecks = list(decisionValue(decision, 'success_checks', 'successChecks'));
  const requiredChecks = list(scenario.requiredSuccessChecks);
  const missingChecks = requiredChecks.filter(check => !successChecks.includes(check));
  if (missingChecks.length) errors.push(`缺少成功检查：${missingChecks.join('、')}`);

  const preconditions = list(decision?.preconditions ?? decision?.typedPlan?.preconditions);
  const requiredPreconditions = list(scenario.requiredPreconditions);
  const missingPreconditions = requiredPreconditions.filter(item => !preconditions.includes(item));
  if (missingPreconditions.length) errors.push(`缺少前置条件：${missingPreconditions.join('、')}`);

  if (scenario.requireReason && !String(decision?.reason ?? decision?.typedPlan?.reason ?? '').trim()) {
    errors.push('缺少决策理由');
  }
  if (scenario.requireBaseline && !decisionValue(decision, 'baseline_ref', 'baselineRef')) {
    errors.push('缺少同用例基线引用');
  }
  if (scenario.allowUncertainty && !decision?.unknowns && !decision?.evidenceGaps
    && !decision?.evidence_gaps) warnings.push('决策未声明不确定性或证据缺口，保留为未知');
  return {
    ok: errors.length === 0,
    score: errors.length ? 0 : warnings.length ? 0.8 : 1,
    action,
    evidenceIds,
    missingEvidence,
    missingChecks,
    missingPreconditions,
    errors,
    warnings,
  };
}

export async function evaluateSupervisorScenarios(scenarios, decide) {
  if (!Array.isArray(scenarios) || typeof decide !== 'function') throw Error('主管评测需要场景数组和 decide 函数');
  const results = [];
  for (const scenario of scenarios) {
    let decision;
    let error = null;
    try {
      decision = await decide(scenario);
    } catch (caught) {
      error = caught;
    }
    const scored = error
      ? { ok: false, score: 0, action: null, errors: [error.message || String(error)], warnings: [] }
      : scoreSupervisorDecision(decision, scenario);
    results.push({ id: scenario.id || `scenario-${results.length + 1}`, decision: decision || null, ...scored });
  }
  const passed = results.filter(result => result.ok).length;
  return {
    total: results.length,
    passed,
    failed: results.length - passed,
    passRate: results.length ? passed / results.length : 1,
    averageScore: results.length ? results.reduce((sum, item) => sum + item.score, 0) / results.length : 1,
    results,
  };
}
