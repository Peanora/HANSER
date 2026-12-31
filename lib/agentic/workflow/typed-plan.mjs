import { resolveFailurePolicy } from './failure-policy.mjs';
import { RUNTIME_CONTRACT_VERSION, validateSupervisorDecision } from './contracts/runtime-contracts.mjs';

export const SUPERVISOR_PLAN_ACTIONS = Object.freeze([
  'meeting', 'spec', 'planning', 'design_review', 'coding', 'api_test', 'e2e_test', 'review', 'release',
  'repair', 'diagnose', 'joint', 'replan', 'add_tasks', 'probe', 'browser', 'supplement', 'audit_qa',
  'recall', 'consult', 'inspect', 'advise', 'hold', 'ask_human', 'retry', 'reassign', 'split', 'assist', 'wait',
]);

// Model responses must NEVER override platform budget, retry policy, workspace scope,
// gate bypasses, uncalibrated confidence scores, or executable rollback scripts.
export const FORBIDDEN_MODEL_PLAN_FIELDS = Object.freeze([
  'budget', 'maxBudget', 'maxTotalInputTokens', 'maxModelCalls', 'maxElapsedMs',
  'maxRepairRounds', 'maxPerDefect', 'maxPerMilestone', 'repairLimits', 'tokenBudget', 'costLimit',
  'retryPolicy', 'retry_policy', 'maxRetries', 'maxAttempts', 'maxAutoReworkRounds', 'failFast', 'continuousRework',
  'workspaceScope', 'workspace_scope', 'allowedWritePaths', 'protectedPaths', 'frozenTestPaths',
  'bypassGate', 'skipGate', 'skipReview', 'skipVerification', 'policyOverride', 'policy_override', 'autoApprove', 'dispatchPolicy',
  'confidence', 'confidenceScore', 'confidence_score', 'selfConfidence',
  'rollbackScript', 'rollback_script', 'rollbackCommands', 'rollback_commands', 'revertScript', 'revert_script', 'shellScript',
]);

const FORBIDDEN_SET = new Set(FORBIDDEN_MODEL_PLAN_FIELDS);
const canonicalForbiddenKey = key => String(key || '').replaceAll('_', '').toLowerCase();
const FORBIDDEN_CANONICAL_SET = new Set(FORBIDDEN_MODEL_PLAN_FIELDS.map(canonicalForbiddenKey));

function contractError(message, details = {}) {
  return Object.assign(new Error(message), {
    code: 'contract_violation',
    failureClass: 'contract_violation',
    ...details,
  });
}

function collectForbiddenKeys(obj, prefix = '') {
  const hits = [];
  if (!obj || typeof obj !== 'object') return hits;
  if (Array.isArray(obj)) {
    for (let i = 0; i < obj.length; i += 1) {
      hits.push(...collectForbiddenKeys(obj[i], `${prefix}[${i}]`));
    }
    return hits;
  }
  for (const [key, value] of Object.entries(obj)) {
    const full = prefix ? `${prefix}.${key}` : key;
    if (FORBIDDEN_SET.has(key) || FORBIDDEN_CANONICAL_SET.has(canonicalForbiddenKey(key))) hits.push(full);
    else if (value && typeof value === 'object') hits.push(...collectForbiddenKeys(value, full));
  }
  return hits;
}

/**
 * Hard-reject any model output that attempts to overwrite platform budgets,
 * retry limits, workspace scope, gate policies, uncalibrated confidence, or
 * rollback scripts.
 */
export function assertNoModelPolicyOverrides(rawDecision) {
  if (!rawDecision || typeof rawDecision !== 'object') return;
  const forbidden = collectForbiddenKeys(rawDecision);
  if (forbidden.length) {
    throw contractError(
      `模型计划包含禁止覆写的平台控制或非法字段：${forbidden.join('、')}`,
      { forbiddenFields: forbidden },
    );
  }
}

function normalizeStringArray(value, fieldName, { required = false, maxItems = 12, maxLen = 240 } = {}) {
  if (value === undefined || value === null) {
    if (required) throw contractError(`TypedPlan 缺少必填数组字段 ${fieldName}。`, { field: fieldName });
    return [];
  }
  if (!Array.isArray(value)) {
    throw contractError(`TypedPlan 字段 ${fieldName} 必须为字符串数组。`, { field: fieldName });
  }
  if (required && value.length === 0) {
    throw contractError(`TypedPlan 字段 ${fieldName} 不能为空数组。`, { field: fieldName });
  }
  if (value.length > maxItems) {
    throw contractError(`TypedPlan 字段 ${fieldName} 超过数量上限（${maxItems}）。`, { field: fieldName });
  }
  const clean = [];
  for (const entry of value) {
    if (typeof entry !== 'string' || !entry.trim()) {
      throw contractError(`TypedPlan 字段 ${fieldName} 包含空值或非字符串元素。`, { field: fieldName });
    }
    clean.push(entry.trim().slice(0, maxLen));
  }
  return [...new Set(clean)];
}

function normalizeTarget(rawTarget, action, strict) {
  if (rawTarget === undefined || rawTarget === null) {
    if (strict) throw contractError('TypedPlan 缺少必填字段 target。', { field: 'target' });
    return { kind: 'action', id: action };
  }
  if (typeof rawTarget === 'string' && rawTarget.trim()) {
    return { kind: 'ref', id: rawTarget.trim().slice(0, 160) };
  }
  if (typeof rawTarget === 'object' && !Array.isArray(rawTarget)) {
    const out = {};
    if (typeof rawTarget.nodeId === 'string' && rawTarget.nodeId.trim()) out.nodeId = rawTarget.nodeId.trim().slice(0, 64);
    if (Array.isArray(rawTarget.taskIds)) out.taskIds = normalizeStringArray(rawTarget.taskIds, 'target.taskIds', { maxItems: 16, maxLen: 64 });
    if (Array.isArray(rawTarget.files)) out.files = normalizeStringArray(rawTarget.files, 'target.files', { maxItems: 16, maxLen: 240 });
    if (typeof rawTarget.verificationType === 'string' && rawTarget.verificationType.trim()) {
      out.verificationType = rawTarget.verificationType.trim().slice(0, 64);
    }
    if (!Object.keys(out).length) throw contractError('TypedPlan target 对象不能为空。', { field: 'target' });
    return out;
  }
  throw contractError('TypedPlan target 必须为非空字符串或结构化对象。', { field: 'target' });
}

function validateKnownFactIds(factIds, knownFactIds) {
  if (!knownFactIds || !factIds.length) return;
  const known = knownFactIds instanceof Set ? knownFactIds : new Set(knownFactIds);
  const unknown = factIds.filter(id => !known.has(id));
  if (unknown.length) {
    throw contractError(`TypedPlan 引用了当前上下文不存在的 fact_ids：${unknown.join('、')}`, { unknownFactIds: unknown });
  }
}

function buildPlatformControlledEnvelope(platformContext = {}) {
  const failureClass = platformContext.failureClass || 'code_or_asset_defect';
  const policy = resolveFailurePolicy(failureClass);
  return Object.freeze({
    scope: Object.freeze({
      owner: 'platform',
      commit: platformContext.commit ?? null,
      repoPath: platformContext.repoPath ? '[bound]' : null,
      maxWorkers: Number.isInteger(platformContext.maxWorkers) ? platformContext.maxWorkers : 1,
      allowedTaskIds: Array.isArray(platformContext.allowedTaskIds) ? [...platformContext.allowedTaskIds] : [],
    }),
    budget: Object.freeze({
      owner: 'platform',
      repairLimits: platformContext.repairLimits ? { ...platformContext.repairLimits } : null,
      maxInputTokens: Number(platformContext.maxInputTokens || 0) || null,
      remainingRepairRoom: Number.isFinite(platformContext.remainingRepairRoom) ? platformContext.remainingRepairRoom : null,
    }),
    retry_policy: Object.freeze({
      owner: 'platform_failure_policy',
      failureClass: policy.failureClass,
      autoAction: policy.autoAction,
      allowCodeEdit: policy.allowCodeEdit,
      maxAutoAttempts: policy.maxAutoAttempts,
    }),
    rollback_policy: Object.freeze({
      owner: 'platform_git_store',
      modelScriptsForbidden: true,
    }),
  });
}

function normalizeOptionalReference(value, fieldName, max = 160) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !value.trim()) {
    throw contractError(`TypedPlan 字段 ${fieldName} 必须为非空字符串。`, { field: fieldName });
  }
  return value.trim().slice(0, max);
}

function validatePlanAction(rawPlan, platformContext) {
  const action = typeof rawPlan.action === 'string' ? rawPlan.action.trim() : '';
  const allowedActions = Array.isArray(platformContext.allowedActions) && platformContext.allowedActions.length
    ? platformContext.allowedActions
    : SUPERVISOR_PLAN_ACTIONS;
  if (!action || !allowedActions.includes(action)) {
    throw contractError(`TypedPlan action 非法或超出允许集合：${action || '(empty)'}`, { action, allowedActions });
  }
  return action;
}

/**
 * Strongly validate a Supervisor TypedPlan against platform schema and
 * attach immutable platform-owned scope, budget, retry_policy, and rollback_policy.
 */
export function validateTypedPlan(rawPlan, platformContext = {}) {
  if (!rawPlan || typeof rawPlan !== 'object' || Array.isArray(rawPlan)) {
    throw contractError('TypedPlan 必须为 JSON 对象。');
  }
  assertNoModelPolicyOverrides(rawPlan);
  const strict = platformContext.strict === true;
  const action = validatePlanAction(rawPlan, platformContext);
  const target = normalizeTarget(rawPlan.target, action, strict);
  const factIds = normalizeStringArray(rawPlan.fact_ids ?? rawPlan.factIds, 'fact_ids', { required: strict, maxItems: 32, maxLen: 120 });
  const evidenceIds = normalizeStringArray(rawPlan.evidence_ids ?? rawPlan.evidenceIds, 'evidence_ids', { maxItems: 32, maxLen: 160 });
  validateKnownFactIds(factIds, platformContext.knownFactIds);
  const preconditions = normalizeStringArray(rawPlan.preconditions, 'preconditions', { required: strict, maxItems: 12, maxLen: 240 });
  const successChecks = normalizeStringArray(rawPlan.success_checks ?? rawPlan.successChecks, 'success_checks', { required: strict, maxItems: 12, maxLen: 240 });
  const reason = typeof rawPlan.reason === 'string' ? rawPlan.reason.trim().slice(0, 600) : '';
  if (strict && !reason) throw contractError('TypedPlan 缺少非空 reason。', { field: 'reason' });
  return {
    schemaVersion: 1,
    action,
    target,
    fact_ids: factIds,
    evidence_ids: evidenceIds,
    ...(normalizeOptionalReference(rawPlan.baseline_ref ?? rawPlan.baselineRef, 'baseline_ref') ? {
      baseline_ref: normalizeOptionalReference(rawPlan.baseline_ref ?? rawPlan.baselineRef, 'baseline_ref'),
    } : {}),
    preconditions,
    success_checks: successChecks,
    reason,
    ...buildPlatformControlledEnvelope(platformContext),
  };
}

/**
 * Validate a supervisor decision for forbidden overrides and derive its
 * platform-owned TypedPlan envelope without breaking minimal legacy replies.
 */
// eslint-disable-next-line complexity
export function attachPlatformPlanEnvelope(decision, platformContext = {}) {
  assertNoModelPolicyOverrides(decision);
  const nested = decision?.typedPlan && typeof decision.typedPlan === 'object' ? decision.typedPlan : null;
  const raw = nested ? { action: decision.action, reason: decision.reason, ...nested } : {
    action: decision.action,
    reason: decision.reason,
    target: decision.target ?? (decision.taskIds?.length ? { taskIds: decision.taskIds } : { nodeId: decision.action }),
    fact_ids: decision.fact_ids ?? decision.factIds ?? platformContext.defaultFactIds ?? [],
    evidence_ids: decision.evidence_ids ?? decision.evidenceIds ?? platformContext.defaultEvidenceIds ?? [],
    ...(decision.baseline_ref || decision.baselineRef ? { baseline_ref: decision.baseline_ref ?? decision.baselineRef } : {}),
    preconditions: decision.preconditions ?? [],
    success_checks: decision.success_checks ?? decision.successChecks ?? [],
  };
  const typedPlan = validateTypedPlan(raw, { ...platformContext, strict: Boolean(nested) });
  // Keep the legacy TypedPlan shape while making every supervisor return pass
  // through the shared, versioned SupervisorDecision boundary. The platform
  // envelope remains authoritative and is still attached by validateTypedPlan.
  validateSupervisorDecision({
    action: typedPlan.action,
    target: typedPlan.target,
    fact_ids: typedPlan.fact_ids,
    evidence_ids: typedPlan.evidence_ids,
    preconditions: typedPlan.preconditions,
    success_checks: typedPlan.success_checks,
    reason: typedPlan.reason,
  }, {
    allowedActions: Array.isArray(platformContext.allowedActions) && platformContext.allowedActions.length
      ? platformContext.allowedActions
      : undefined,
    requireReason: Boolean(nested),
    requireTarget: Boolean(nested),
    requireEvidence: platformContext.requireDecisionEvidence === true && !['hold', 'ask_human'].includes(typedPlan.action),
    returnFrozen: false,
  });
  return {
    ...typedPlan,
    contractType: 'SupervisorDecision',
    contractVersion: RUNTIME_CONTRACT_VERSION,
  };
}
