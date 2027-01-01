import { createHash } from 'node:crypto';
import { hostVerificationFailure } from '../../runtime/unity-readiness.mjs';
import { isQuotaExhaustedError } from '../model-quota.mjs';
export { isQuotaExhaustedError };

export const FAILURE_CLASSES = Object.freeze([
  'quota_rate_limit',
  'env_or_policy_block',
  'missing_proof',
  'contract_violation',
  'code_or_asset_defect',
  'design_conflict',
  'infra_or_runtime_fault',
  'budget_or_loop_exhausted',
]);

export const FAILURE_POLICY_TABLE = Object.freeze({
  quota_rate_limit: Object.freeze({
    failureClass: 'quota_rate_limit',
    autoAction: 'global_backoff',
    allowCodeEdit: false,
    allowAutoRework: false,
    allowFormatCorrection: false,
    maxAutoAttempts: 3,
    requiresHumanTakeover: false,
    backoffPolicy: Object.freeze({ baseMs: 2000, maxMs: 30_000, multiplier: 2, respectRetryAfter: true }),
    summary: '模型限流或配额受限，执行全局退避或暂停，禁止自动修改代码。',
  }),
  env_or_policy_block: Object.freeze({
    failureClass: 'env_or_policy_block',
    autoAction: 'pause_for_human',
    allowCodeEdit: false,
    allowAutoRework: false,
    allowFormatCorrection: false,
    maxAutoAttempts: 0,
    requiresHumanTakeover: true,
    backoffPolicy: null,
    summary: '环境、权限、凭据或平台策略阻断，必须暂停交由人工接管，禁止自动改代码。',
  }),
  missing_proof: Object.freeze({
    failureClass: 'missing_proof',
    autoAction: 'collect_proof',
    allowCodeEdit: false,
    allowAutoRework: false,
    allowFormatCorrection: false,
    maxAutoAttempts: 1,
    requiresHumanTakeover: false,
    backoffPolicy: null,
    summary: '缺少编译、测试、运行态或资源/meta 证明，跳过昂贵审查并先补齐证据。',
  }),
  contract_violation: Object.freeze({
    failureClass: 'contract_violation',
    autoAction: 'limited_format_correction',
    allowCodeEdit: false,
    allowAutoRework: false,
    allowFormatCorrection: true,
    maxAutoAttempts: 1,
    requiresHumanTakeover: false,
    backoffPolicy: null,
    summary: '模型输出或计划契约违规，仅允许有限格式修正，禁止扩权或改写预算策略。',
  }),
  code_or_asset_defect: Object.freeze({
    failureClass: 'code_or_asset_defect',
    autoAction: 'bounded_rework',
    allowCodeEdit: true,
    allowAutoRework: true,
    allowFormatCorrection: false,
    maxAutoAttempts: 3,
    requiresHumanTakeover: false,
    backoffPolicy: null,
    summary: '已核实的代码或资源缺陷，允许在平台预算和指纹熔断约束下进入有界返工。',
  }),
  design_conflict: Object.freeze({
    failureClass: 'design_conflict',
    autoAction: 'pause_for_human',
    allowCodeEdit: false,
    allowAutoRework: false,
    allowFormatCorrection: false,
    maxAutoAttempts: 0,
    requiresHumanTakeover: true,
    backoffPolicy: null,
    summary: '需求、规格或架构设计冲突，暂停并交由人工裁决，禁止静默改代码绕过。',
  }),
  infra_or_runtime_fault: Object.freeze({
    failureClass: 'infra_or_runtime_fault',
    autoAction: 'recheck_same_version',
    allowCodeEdit: false,
    allowAutoRework: false,
    allowFormatCorrection: false,
    maxAutoAttempts: 1,
    requiresHumanTakeover: false,
    backoffPolicy: Object.freeze({ baseMs: 1000, maxMs: 10_000, multiplier: 2, respectRetryAfter: false }),
    summary: '基础设施或临时运行时故障，仅允许在同版本上有限复验，禁止自动修改代码。',
  }),
  budget_or_loop_exhausted: Object.freeze({
    failureClass: 'budget_or_loop_exhausted',
    autoAction: 'pause_for_human',
    allowCodeEdit: false,
    allowAutoRework: false,
    allowFormatCorrection: false,
    maxAutoAttempts: 0,
    requiresHumanTakeover: true,
    backoffPolicy: null,
    summary: '预算耗尽或连续相同错误指纹无进展，熔断修复链并交由人工接管。',
  }),
});

const CODE_TO_FAILURE_CLASS = Object.freeze({
  quota_rate_limit: 'quota_rate_limit',
  rate_limit: 'quota_rate_limit',
  insufficient_quota: 'quota_rate_limit',
  quota_exhausted: 'quota_rate_limit',
  repair_budget_exhausted: 'budget_or_loop_exhausted',
  review_budget_exhausted: 'budget_or_loop_exhausted',
  token_budget_exceeded: 'budget_or_loop_exhausted',
  budget_exceeded: 'budget_or_loop_exhausted',
  pre_coding_budget_exceeded: 'budget_or_loop_exhausted',
  circuit_break_repeated_failure: 'budget_or_loop_exhausted',
  fingerprint_loop_circuit_break: 'budget_or_loop_exhausted',
  duplicate_review_blocked: 'budget_or_loop_exhausted',
  contract_violation: 'contract_violation',
  typed_plan_invalid: 'contract_violation',
  supervisor_handoff_invalid: 'contract_violation',
  planning_contract_error: 'contract_violation',
  invalid_model_response: 'contract_violation',
  cli_tool_json: 'contract_violation',
  cli_tool_schema: 'contract_violation',
  design_conflict: 'design_conflict',
  spec_decision_required: 'design_conflict',
  requirement_conflict: 'design_conflict',
  missing_proof: 'missing_proof',
  pre_review_gate_failed: 'missing_proof',
  missing_node_evidence: 'missing_proof',
  repair_evidence_incomplete: 'missing_proof',
  platform_evidence_gap: 'missing_proof',
  runtime_proof_evidence_error: 'missing_proof',
  review_candidate_changed: 'missing_proof',
  worker_supervision_blocked: 'env_or_policy_block',
  mcp_host_unavailable: 'env_or_policy_block',
  missing_verify_command: 'env_or_policy_block',
  unsupported_verify_command: 'env_or_policy_block',
  credential_input: 'env_or_policy_block',
  credential_response: 'env_or_policy_block',
  model_configuration: 'env_or_policy_block',
  escalate_harness_gap: 'env_or_policy_block',
  unity_host_unavailable: 'env_or_policy_block',
  model_timeout: 'infra_or_runtime_fault',
  UND_ERR_SOCKET: 'infra_or_runtime_fault',
  UND_ERR_CONNECT_TIMEOUT: 'infra_or_runtime_fault',
  UND_ERR_HEADERS_TIMEOUT: 'infra_or_runtime_fault',
  UND_ERR_BODY_TIMEOUT: 'infra_or_runtime_fault',
  ECONNRESET: 'infra_or_runtime_fault',
  ETIMEDOUT: 'infra_or_runtime_fault',
  EPIPE: 'infra_or_runtime_fault',
  ECONNABORTED: 'infra_or_runtime_fault',
  EAI_AGAIN: 'infra_or_runtime_fault',
  EBUSY: 'infra_or_runtime_fault',
  coding_verification_failed: 'code_or_asset_defect',
  runtime_proof_failed: 'code_or_asset_defect',
  milestone_blocked: 'code_or_asset_defect',
  team_blocked: 'code_or_asset_defect',
  parallel_merge_conflict: 'code_or_asset_defect',
});

const TEXT_RULES = Object.freeze([
  ['quota_rate_limit', /\b429\b|rate[ _-]?limit|too many requests|tokens per min|requests per min|retry-after/iu],
  ['budget_or_loop_exhausted', /预算|token budget|input budget|repair_budget_exhausted|circuit_break|熔断|已达上限|重复出现.*停止/iu],
  ['env_or_policy_block', /权限|授权|license|access denied|permission denied|unauthorized|forbidden|EACCES|EPERM|ENOSPC|api key|Protected baseline drift|受保护|监督器拦截|host_unavailable|missing_worktree|worktreeDirty|未绑定|不支持的仓库测试命令|未指定目标仓库测试命令/iu],
  ['design_conflict', /规格已冻结|需求冲突|设计冲突|design_conflict|spec_decision_required|contradict|mutually exclusive|架构冲突/iu],
  ['contract_violation', /contract_violation|不是有效的 JSON|\bschema\b|json[_ ]?schema|schema(?:error|validation|mismatch)|typed[_ ]?plan|不可覆写|禁止模型|unknown tool|未知工具|缺少责任任务|非法字段/iu],
  ['missing_proof', /缺少.*证明|缺少.*证据|未实际执行|skipped\/synthetic|实际执行用例数为\s*0|missing_proof|orphan.*\.meta|没有可供独立复审的新增证据|缺少当前提交/iu],
  ['code_or_asset_defect', /\berror\s+(?:CS|C|LNK)\d+\b|SyntaxError:|TypeError:|ReferenceError:|AssertionError|\bFAIL\b|not ok \d+|✖\s+|code_defect|asset_defect|missing.*\.meta/iu],
  ['infra_or_runtime_fault', /ECONNRESET|ETIMEDOUT|EPIPE|EBUSY|EAI_AGAIN|fetch failed|HTTP\s*50[234]\b|lock timeout|锁超时|abort_threads|model_timeout/iu],
]);

const HOST_OWNERS = new Set(['host', 'platform', 'harness']);
const TRANSIENT_HTTP_SET = new Set([502, 503, 504]);

export function resolveFailurePolicy(failureClass) {
  return FAILURE_POLICY_TABLE[failureClass] ?? FAILURE_POLICY_TABLE.env_or_policy_block;
}

export function isCodeReworkAllowed(failureClass) {
  return resolveFailurePolicy(failureClass).allowCodeEdit === true;
}

export function parseRetryAfterMs(retryAfter, fallbackMs = 2000, maxMs = 30_000) {
  if (retryAfter == null || retryAfter === '') return fallbackMs;
  const numeric = Number(retryAfter);
  if (Number.isFinite(numeric) && numeric >= 0) {
    return Math.min(maxMs, Math.max(200, Math.ceil(numeric * 1000)));
  }
  const timestamp = Date.parse(String(retryAfter));
  return Number.isFinite(timestamp) ? Math.min(maxMs, Math.max(200, timestamp - Date.now())) : fallbackMs;
}

function classifyByExplicitSignals(error, code, httpStatus, text) {
  if (error?.failureClass && Object.hasOwn(FAILURE_POLICY_TABLE, error.failureClass)) return error.failureClass;
  if (httpStatus === 429 || isQuotaExhaustedError(error, text)) return 'quota_rate_limit';
  if (Object.hasOwn(CODE_TO_FAILURE_CLASS, code)) return CODE_TO_FAILURE_CLASS[code];
  if (TRANSIENT_HTTP_SET.has(httpStatus)) return 'infra_or_runtime_fault';
  return null;
}

function matchTextRule(text) {
  for (const [cls, pattern] of TEXT_RULES) {
    if (pattern.test(text)) return cls;
  }
  return null;
}

function isMissingProofTestResult(testResult) {
  return Boolean(testResult && (testResult.actualExecuted === false || testResult.skipped === true));
}

function defaultContextFailureClass(review, testResult, nodeId) {
  if (review?.routing === 'rework_code' || testResult?.ok === false) return 'code_or_asset_defect';
  return nodeId === 'design_review' ? 'design_conflict' : 'code_or_asset_defect';
}

const CANDIDATE_TEST_HANG_RE = /\[unity-tests\]|-runTests|EnumerableTestMethodCommand|\b(?:node --test|pytest|dotnet\s+(?:test|run)|go test)\b/iu;
const HOST_LOCK_NOISE_RE = /(?:缓存|cache).*(?:锁超时|lock timeout)|\bEBUSY\b|UnityLockfile|LicenseClient/iu;
const EXECUTED_CANDIDATE_FAILURE_RE = /(?:^\s*-?\s*FAIL\s+|\[unity-tests\][^\r\n]*\bfailed=[1-9]\d*|AssertionError|\berror\s+CS\d+|^\s*not ok \d+|^\s*✖\s+|(?:EditMode|PlayMode)\s+未全部通过)/imu;
const HOST_INFRA_IN_TEST_OUTPUT_RE = /\b(?:EACCES|EPERM|ENOSPC|host_unavailable|LicenseClient)\b|No valid Unity Editor license|license denied|token budget/iu;

function isCandidateTestTimeout(text, testResult) {
  if (!testResult || testResult.ok !== false || testResult.actualExecuted === false) return false;
  if (testResult.timedOut !== true && !/\bETIMEDOUT\b/u.test(text)) return false;
  const combined = `${String(testResult.stdout || '')}\n${String(testResult.stderr || '')}\n${text}`;
  return !HOST_LOCK_NOISE_RE.test(combined) && CANDIDATE_TEST_HANG_RE.test(combined);
}

function isExecutedCandidateTestDefect(text, testResult) {
  if (!testResult || testResult.ok !== false || testResult.actualExecuted === false || hostVerificationFailure(testResult)) return false;
  const output = [testResult.diagnostics, testResult.stderr, testResult.stdout].filter(Boolean).join('\n');
  return EXECUTED_CANDIDATE_FAILURE_RE.test(output) && !HOST_INFRA_IN_TEST_OUTPUT_RE.test(text);
}

function classifyByContextAndText(text, { error, testResult, review, nodeId }) {
  if (error?.faultOwner && HOST_OWNERS.has(error.faultOwner)) return 'env_or_policy_block';
  if (review?.routing === 'hold_contract') return 'design_conflict';
  if (isMissingProofTestResult(testResult)) return 'missing_proof';
  if (isCandidateTestTimeout(text, testResult)) return 'code_or_asset_defect';
  if (isExecutedCandidateTestDefect(text, testResult)) return 'code_or_asset_defect';
  return matchTextRule(text) ?? defaultContextFailureClass(review, testResult, nodeId);
}

const pickDefined = (...values) => values.find(v => v !== undefined && v !== null);

function normalizeObjectFailureInput(src, error) {
  const causeCode = error?.cause?.code;
  return {
    error,
    message: String(pickDefined(src.message, error?.message, '')),
    code: String(pickDefined(src.code, error?.code, causeCode, '')),
    httpStatus: Number(pickDefined(src.httpStatus, error?.httpStatus, 0)),
    testResult: src.testResult ?? null,
    review: src.review ?? null,
    nodeId: src.nodeId ?? null,
    retryAfter: pickDefined(error?.retryAfter, src.retryAfter) ?? null,
  };
}

function normalizeFailureInput(input) {
  if (typeof input === 'string') {
    return { error: null, message: input, code: '', httpStatus: 0, testResult: null, review: null, nodeId: null, retryAfter: null };
  }
  const error = input instanceof Error ? input : (input?.error ?? null);
  const src = input && typeof input === 'object' ? input : {};
  return normalizeObjectFailureInput(src, error);
}

function buildClassificationText({ message, testResult, review }) {
  const parts = [message];
  if (testResult && testResult.ok !== true) parts.push(testResult.errorCode, testResult.stderr, testResult.stdout, testResult.diagnostics);
  // Structured review outcomes take precedence over prose from unrelated seats
  // (for example, a positive note on migrating save data to Schema v3).
  if (review && !review.routing) parts.push(review.summary);
  return parts.filter(Boolean).join('\n');
}

/**
 * Classify any platform, model, verification, or review failure into a strict
 * governance category paired with its platform-owned automatic policy.
 */
export function classifyFailure(input = {}) {
  const ctx = normalizeFailureInput(input);
  const extraText = buildClassificationText(ctx);
  const failureClass = classifyByExplicitSignals(ctx.error, ctx.code, ctx.httpStatus, ctx.message)
    ?? classifyByContextAndText(extraText, ctx);
  const policy = resolveFailurePolicy(failureClass);
  const quotaExhausted = failureClass === 'quota_rate_limit' && isQuotaExhaustedError(ctx.error, [ctx.code,ctx.message].join('\n'));
  const retryAfterMs = failureClass === 'quota_rate_limit' && !quotaExhausted
    ? parseRetryAfterMs(ctx.retryAfter, policy.backoffPolicy.baseMs, policy.backoffPolicy.maxMs)
    : 0;
  return {
    failureClass,
    policy,
    autoAction: quotaExhausted ? 'pause_for_human' : policy.autoAction,
    allowCodeEdit: policy.allowCodeEdit,
    allowAutoRework: policy.allowAutoRework,
    requiresHumanTakeover: quotaExhausted || policy.requiresHumanTakeover,
    quotaExhausted,
    retryAfterMs,
    code: ctx.code || null,
  };
}

function stripVolatileTokens(raw) {
  return String(raw || '')
    .replaceAll('\\', '/')
    .replace(/\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?/gu, '<ts>')
    .replace(/\b[0-9a-f]{7,64}\b/giu, '<sha>')
    .replace(/\b\d+(?:\.\d+)?\s*(?:ms|s|sec|seconds)\b/giu, '<dur>')
    .replace(/\bpid\s*[=:]?\s*\d+\b/giu, 'pid=<pid>')
    .replace(/(?:[A-Za-z]:\/|\/(?:tmp|var|private|Users|home)\/)[^\s:'")]+/gu, '<path>')
    .replace(/:\d+:\d+\b/gu, ':<loc>')
    .replace(/\s+/gu, ' ')
    .trim()
    .toLowerCase();
}

function labelFromCheckItem(item) {
  if (typeof item === 'string') return item;
  if (!item || typeof item !== 'object') return '';
  return item.id || item.title || item.label || item.detail || '';
}

function collectPatternMatches(text, list) {
  for (const match of text.matchAll(/(?:^|[ \t])-[ \t]+FAIL[ \t]+([^:\r\n]+)/gmu)) list.push(stripVolatileTokens(match[1]));
  for (const match of text.matchAll(/^\s*(?:not ok \d+\s*-\s*|✖\s+)([^\r\n(]+)/gmu)) list.push(stripVolatileTokens(match[1]));
  for (const match of text.matchAll(/([\w./-]+\.(?:cs|cpp|mjs|js|ts|py))[^\r\n]*?\berror\s+((?:CS|C|LNK)\d+)\b/giu)) {
    list.push(stripVolatileTokens(`${match[1]} ${match[2]}`));
  }
}

function extractFailedCheckItems(input, text) {
  const list = [];
  if (Array.isArray(input?.failedChecks)) {
    for (const item of input.failedChecks) {
      const label = labelFromCheckItem(item);
      if (label) list.push(stripVolatileTokens(label));
    }
  }
  collectPatternMatches(text, list);
  return [...new Set(list.filter(Boolean))].sort();
}

function combinedFailureText(input) {
  const tr = input?.testResult;
  return [input?.message, input?.error?.message, tr?.stderr, tr?.stdout].filter(Boolean).join('\n');
}

function resolveFailedCheckCount(input, failedChecks, hasSignal) {
  if (Number.isInteger(input?.failedCheckCount) && input.failedCheckCount >= 0) return input.failedCheckCount;
  if (failedChecks.length) return failedChecks.length;
  return hasSignal ? 1 : 0;
}

/**
 * Normalize an error/failure payload into a deterministic fingerprint and
 * countable failed check list so volatile timestamps/PIDs/paths never defeat
 * repeated-error loop detection.
 */
export function normalizeErrorFingerprint(input = {}) {
  const src = input && typeof input === 'object' ? input : {};
  const scope = String(src.scope ?? src.nodeId ?? 'runtime');
  const code = String(src.code ?? src.error?.code ?? '');
  const text = combinedFailureText(src);
  const failedChecks = extractFailedCheckItems(src, text);
  const firstRaw = text.split(/\r?\n/u).find(line => line.trim()) || '';
  const firstLine = stripVolatileTokens(firstRaw).slice(0, 280);
  const body = failedChecks.length ? failedChecks.join('|') : firstLine;
  const normalized = `${scope}|${code}|${body}`;
  const fingerprint = createHash('sha256').update(normalized, 'utf8').digest('hex').slice(0, 24);
  const failedCheckCount = resolveFailedCheckCount(src, failedChecks, Boolean(firstLine || code));
  return { fingerprint, normalized, failedChecks, failedCheckCount };
}

function countTrailingMatches(rows, fingerprint) {
  let consecutiveCount = 1;
  let previousFailedChecks = null;
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const row = rows[i];
    if (!row || row.fingerprint !== fingerprint) break;
    if (previousFailedChecks === null && Number.isFinite(row.failedCheckCount)) {
      previousFailedChecks = Number(row.failedCheckCount);
    }
    consecutiveCount += 1;
  }
  return { consecutiveCount, previousFailedChecks };
}

function buildNoProgressOutcome(circuitBreak, { consecutiveCount, fingerprint, previousFailedChecks, currentFailed }) {
  const prevLabel = previousFailedChecks ?? currentFailed;
  return {
    circuitBreak,
    consecutiveCount,
    fingerprint,
    previousFailedChecks,
    currentFailedChecks: currentFailed,
    failureClass: circuitBreak ? 'budget_or_loop_exhausted' : null,
    autoAction: circuitBreak ? 'pause_for_human' : 'continue',
    reason: circuitBreak
      ? `连续 ${consecutiveCount} 次出现相同错误指纹（${fingerprint}）且未减少失败检查项（${prevLabel} → ${currentFailed}），熔断当前修复链。`
      : null,
  };
}

/**
 * Circuit-break when the exact same error_fingerprint repeats consecutively
 * (>= maxConsecutive, default 2) without reducing the count of failed checks.
 */
export function detectNoProgressLoop(history = [], current = {}, { maxConsecutive = 2 } = {}) {
  const fingerprint = String(current?.fingerprint || '');
  const currentFailed = Number.isFinite(current?.failedCheckCount) ? Number(current.failedCheckCount) : 1;
  if (!fingerprint) {
    return { circuitBreak: false, consecutiveCount: 0, fingerprint: '', previousFailedChecks: null, currentFailedChecks: currentFailed };
  }
  const rows = Array.isArray(history) ? history : [];
  const { consecutiveCount, previousFailedChecks } = countTrailingMatches(rows, fingerprint);
  const reduced = previousFailedChecks !== null && currentFailed < previousFailedChecks;
  const circuitBreak = consecutiveCount >= maxConsecutive && !reduced;
  return buildNoProgressOutcome(circuitBreak, { consecutiveCount, fingerprint, previousFailedChecks, currentFailed });
}

export function createRateLimitBackoff() {
  return { consecutiveHits: 0, blockedUntilMs: 0, lastHitAt: null, lastDelayMs: 0, quotaExhausted: false };
}

export function recordRateLimitHit(state, error, now = Date.now()) {
  if (!state || typeof state !== 'object') return null;
  const tracker = (state.rateLimitBackoff ??= createRateLimitBackoff());
  const classification = classifyFailure({ error });
  const policy = FAILURE_POLICY_TABLE.quota_rate_limit.backoffPolicy;
  tracker.consecutiveHits += 1;
  tracker.lastHitAt = new Date(now).toISOString();
  if (classification.quotaExhausted || tracker.quotaExhausted) {
    tracker.quotaExhausted = true;
    tracker.lastDelayMs = 0;
    tracker.blockedUntilMs = now;
    return { ...tracker, shouldPause: true, waitMs: 0, failureClass: 'quota_rate_limit' };
  }
  const expMs = Math.min(policy.maxMs, policy.baseMs * (policy.multiplier ** Math.max(0, tracker.consecutiveHits - 1)));
  const waitMs = Math.max(expMs, classification.retryAfterMs || 0);
  tracker.lastDelayMs = waitMs;
  tracker.blockedUntilMs = Math.max(tracker.blockedUntilMs || 0, now + waitMs);
  return { ...tracker, shouldPause: false, waitMs, failureClass: 'quota_rate_limit' };
}

export function getRateLimitBackoffState(state, now = Date.now()) {
  const tracker = state?.rateLimitBackoff;
  if (!tracker) return { active: false, remainingMs: 0, quotaExhausted: false, consecutiveHits: 0 };
  const remainingMs = Math.max(0, Number(tracker.blockedUntilMs || 0) - now);
  return {
    active: remainingMs > 0 || Boolean(tracker.quotaExhausted),
    remainingMs,
    quotaExhausted: Boolean(tracker.quotaExhausted),
    consecutiveHits: Number(tracker.consecutiveHits || 0),
  };
}

export function clearRateLimitBackoff(state) {
  if (state?.rateLimitBackoff && !state.rateLimitBackoff.quotaExhausted) {
    state.rateLimitBackoff.consecutiveHits = 0;
    state.rateLimitBackoff.blockedUntilMs = 0;
    state.rateLimitBackoff.lastDelayMs = 0;
  }
}
