import {failureUnits, failureGroup, recurringFault} from './rework-convergence.mjs';
import { planDigest } from './company-supervisor.mjs';
import {
  classifyFailure,
  detectNoProgressLoop,
  normalizeErrorFingerprint,
  recordRateLimitHit,
} from './failure-policy.mjs';
import {
  classifyDomainFailure,
  isDomainImportantLogLine,
  isDomainTransientLock,
} from './domain-packs/registry.mjs';
import { SKIPPED_UNITY_TESTS_RE } from './domain-packs/unity.mjs';
import { hostVerificationFailure } from '../../runtime/unity-readiness.mjs';
import { currentProgress } from './recovery-progress.mjs';

export const skippedUnityTests = SKIPPED_UNITY_TESTS_RE;

// Compare the implementation contract, not estimates or timestamps. A new
// candidate, changed assignment or different blocker permits a new attempt.
import { remainingDefectRounds } from './repair-budget.mjs';

export function designEvidenceKey(state, commit, target) {
  const review = state.designReview;
  if (!review?.blockingFindings?.length || !state.taskPlan?.tasks?.length) return null;
  const tasks = state.taskPlan.tasks.map(t => [t.id,t.writePaths,t.dependsOn,t.requirementIds,t.acceptance]);
  const findings = review.blockingFindings.map(f => {
    const clean = value => String(value || '').replaceAll('\\','/').replace(/^\.\//u,'').replace(/TM-\d+/giu,'TM');
    return JSON.stringify([f.code || (/^DR-[PUX]/u.test(f.id) ? f.id : 'design'), clean(f.target),
      clean(f.path || f.file || f.evidence?.path)]);
  });
  return planDigest([commit,target,tasks,[...new Set(findings)].sort()]);
}

export { continuous } from './repair-budget.mjs';

function verificationText(result) {
  return [result?.diagnostics, result?.stderr, result?.stdout].filter(Boolean).join('\n');
}

const failurePattern = /^\s*✖\s+|(?:^|\s)(?:FAIL\s+|not ok \d+\s*-\s*|error CS\d+|[A-Za-z]*Error:)/iu;

export function testOutput(result = {}) {
  const { stdout, stderr, diagnostics } = result || {};
  return [diagnostics, stderr, stdout].filter(Boolean).map(value => {
    const text = String(value);
    if (text.length <= 3200) return text;
    const middle = text.slice(1200, -2000).split(/\r?\n/u)
      .filter(line => failurePattern.test(line) || isDomainImportantLogLine(line)).slice(0, 6).join('\n').slice(0, 900);
    return [text.slice(0, 1200), middle, text.slice(-2000)].filter(Boolean).join('\n…\n');
  }).join('\n');
}

export {collectUniqueReviewBlockers} from './rework-convergence.mjs';

export function failureKey(state,node,message) {
  return failureGroup(failureUnits(state,node,message));
}

const genericTransient = /(?:缓存|cache).*(?:锁超时|lock timeout)|EBUSY|ETIMEDOUT/iu;
const unsafe = /权限|授权|license|denied|未绑定|host_unavailable|unauthorized|ENOSPC|token budget|预算/iu;
const hostInfraInTestOutput = /\b(?:EACCES|EPERM|ENOSPC|host_unavailable|LicenseClient)\b|No valid Unity Editor license|license denied|token budget/iu;
const executedCandidateTestFailureRe = /(?:^\s*-?\s*FAIL\s+|\[unity-tests\][^\r\n]*\bfailed=[1-9]\d*|AssertionError|\berror\s+CS\d+|^\s*not ok \d+|^\s*✖\s+|(?:EditMode|PlayMode)\s+未全部通过)/imu;
const genericNeedsDiagnosis = /Expected:\s*(?:True|False)\b|证据不足|实际执行用例数为 0/iu;

function hasExecutedCandidateTestFailure(result) {
  if (!result || result.ok !== false || result.actualExecuted === false || hostVerificationFailure(result)) return false;
  return executedCandidateTestFailureRe.test(verificationText(result));
}

function invalidEvidence(state, result) {
  if (result.worktreeDirty || result.errorCode === 'worktree_head_changed_during_test' ||
      (result.commitSha && result.commitSha !== state.brownfield?.headCommitSha)) return true;
  return result.actualExecuted === false;
}

export function mcpCompileErrors(state) {
  const rows = state.mcpVerification?.results || [];
  return rows.filter(r => !r.ok && r.tool === 'script.recompile_status' && Array.isArray(r.payload?.errors))
    .flatMap(r => r.payload.errors.slice(0, 6)).map(item => String(item?.message || item).slice(0, 500))
    .filter(msg => /error CS\d+/iu.test(msg)).join('\n');
}

const EXECUTED_TEST_HANG_RE = /(?:^\s*[✔✖▶]\s+|\b(?:node --test|pytest|dotnet\s+(?:test|run)|go test)\b|\[unity-tests\]|-runTests|EnumerableTestMethodCommand)/imu;

function isExecutedTestHang(result, text, state) {
  const timedOut = result.timedOut === true || /\bETIMEDOUT\b/u.test(text);
  if (!timedOut || result.actualExecuted === false) return false;
  const combined = `${String(result.stdout || '')}\n${text}`;
  if (!EXECUTED_TEST_HANG_RE.test(combined)) return false;
  return !/(?:缓存|cache).*(?:锁超时|lock timeout)|EBUSY/iu.test(text) && !isDomainTransientLock(text, { state });
}

function runnerAction(result, text, domainVerdict, state) {
  if (/AssertionError|^\s*-?\s*FAIL\s+/imu.test(text)) return null;
  if (isExecutedTestHang(result, text, state)) return null;
  if (genericTransient.test(text) || domainVerdict?.kind === 'recheck') return 'recheck';
  if (/^\s*(?:not ok \d+|✖\s+)/imu.test(text)) return null;
  return result.timedOut || domainVerdict?.kind === 'shutdown_noise' ? 'recheck' : null;
}

// The Unity wrapper may exit with code 1 after its own child timed out, even
// before EditMode printed a summary. A cache lock is still infrastructure.
function unityTestHang(state, text) {
  const result = state.brownfield?.testResult;
  if (result?.actualExecuted !== true || result.ok) return false;
  if (!result.timedOut && !/\bETIMEDOUT\b/u.test(text)) return false;
  if (!/\[unity-tests\]|EnumerableTestMethodCommand|-runTests\b|spawnSync [^\r\n]*Unity\.exe ETIMEDOUT/iu.test(text)) return false;
  return !/(?:缓存|cache).*(?:锁超时|lock timeout)|EBUSY/iu.test(text) && !isDomainTransientLock(text, { state });
}

function isUnsafeInfraText(result, text) {
  return hasExecutedCandidateTestFailure(result) ? hostInfraInTestOutput.test(text) : unsafe.test(text);
}

function mcpInfrastructureAction(domainVerdict, text) {
  return (domainVerdict?.kind === 'recheck' || genericTransient.test(text)) ? 'recheck' : 'hold';
}

export function infrastructureAction(state, message) {
  const result = state.brownfield?.testResult || {};
  const text = [message, result.ok ? mcpCompileErrors(state) : verificationText(result)].join('\n');
  if (invalidEvidence(state, result) || hostVerificationFailure(result) || isUnsafeInfraText(result, text)) return 'hold';
  const domainVerdict = classifyDomainFailure({ state, text, result });
  if (domainVerdict?.kind === 'source_error') return null;
  if (result.ok && state.mcpVerification?.ok === false) return mcpInfrastructureAction(domainVerdict, text);
  return unityTestHang(state, text) ? null : runnerAction(result, text, domainVerdict, state);
}

function sameCandidateRetry(node, target, infra) {
  return infra === 'recheck' || (node === 'review' && target === 'review');
}

// Keep attempts for the same defect across intervening failures, including A/B/A cycles.
function recoveryKey(plan, node, head, sameVersion, state, error) {
  if (plan.probe) return planDigest([node, head, plan.verificationType || 'probe']);
  return sameVersion ? planDigest([node, head, 'recheck']) : failureKey(state, node, error.message);
}

function candidateDecision(entry, state, node, repeated) {
  const result = state.brownfield?.testResult || {};
  const evidence = verificationText(result);
  if (node === 'api_test' && unityTestHang(state, evidence)) {
    return { ...entry, action: 'diagnose', reason: 'Unity 测试执行超时，先根据最后的用例、帧等待和编辑器日志定位卡点' };
  }
  if (node === 'api_test' && (result.timedOut || /\bETIMEDOUT\b/u.test(evidence))) {
    return { ...entry, action: 'diagnose', reason: '测试执行超时，检查死循环、WaitForFixedUpdate/timeScale=0 死锁或未释放句柄' };
  }
  const domainVerdict = classifyDomainFailure({ state, text: evidence, result });
  if (repeated || genericNeedsDiagnosis.test(evidence) || domainVerdict?.needsDiagnosis) {
    return { ...entry, action: 'diagnose', reason: '读取受测版本的实现和失败用例，验证根因并补充反例' };
  }
  return { ...entry, action: 'repair', reason: '根据失败证据安排定点返工' };
}

function recoveryGate(node,error,state) {
  return node === 'coding' && error.code === 'coding_verification_failed' && !state.brownfield?.testResult?.ok ? 'api_test' : node;
}

function recoveryFingerprintHistory(state) {
  return (state.recoveryLog || [])
    .filter(row => row && row.errorFingerprint && row.action !== 'hold')
    .map(row => ({
      fingerprint: row.errorFingerprint,
      failedCheckCount: row.failedCheckCount ?? 1,
      head: row.head || null,
    }));
}

function isCandidateApiTestFailure(node, state, error, infra) {
  if (node !== 'api_test' || infra !== null) return false;
  if ((error?.code && error.code !== 'coding_verification_failed') || error?.httpStatus) return false;
  const tr = state.brownfield?.testResult;
  return Boolean(tr && (tr.timedOut === true || tr.ok === false));
}

function resolveNonCodeRecoveryAction(classified, entry, state, error, { infra, plan, node }) {
  if (classified.failureClass === 'quota_rate_limit') {
    recordRateLimitHit(state, error);
    if (classified.quotaExhausted) {
      return { ...entry, action: 'hold', reason: '模型配额已耗尽，保留现场并等待人工接管，禁止自动改代码' };
    }
    return {
      ...entry,
      action: 'backoff',
      retryAfterMs: classified.retryAfterMs,
      reason: '模型限流（429），走全局退避，不修改代码',
    };
  }
  const blockedByPolicy = ['env_or_policy_block', 'design_conflict', 'budget_or_loop_exhausted'].includes(classified.failureClass);
  if (blockedByPolicy && infra !== 'recheck' && !plan?.probe && !plan?.evidenceOnly) {
    return { ...entry, action: 'hold', reason: classified.policy.summary };
  }
  if (entry.target === 'coding' && ['missing_proof', 'contract_violation'].includes(classified.failureClass)) {
    return { ...entry, action: 'hold', reason: classified.policy.summary };
  }
  if (entry.target === 'coding' && classified.failureClass === 'infra_or_runtime_fault' && infra !== 'recheck' && !isCandidateApiTestFailure(node, state, error, infra)) {
    return { ...entry, action: 'hold', reason: classified.policy.summary };
  }
  return null;
}

function recoveryExceededLimit(ctx, entry, plan, { sameVersion, repeated }) {
  const perDefect = ctx.run?.repairLimits?.maxPerDefect ?? Infinity;
  return remainingDefectRounds(ctx, entry.faultKeys) <= 0 || entry.occurrence > perDefect ||
    (entry.occurrence > plan.maxRounds && !entry.progress) || (repeated && (sameVersion || plan.probe));
}

function checkConsecutiveFingerprintBreak(state, entry, fp, plan, { sameVersion }) {
  if (sameVersion || plan.probe || entry.target !== 'coding' || entry.progress) return null;
  const history = recoveryFingerprintHistory(state);
  const previous = history.at(-1);
  const sameHead = Boolean(entry.head && previous?.head && entry.head === previous.head);
  const maxConsecutive = sameHead ? 2 : 6;
  const loopCheck = detectNoProgressLoop(history, fp, { maxConsecutive });
  if (!loopCheck.circuitBreak) return null;
  return { ...entry, action: 'hold', failureClass: 'budget_or_loop_exhausted', circuitBroken: true, reason: loopCheck.reason };
}

function buildRecoveryEntry({ node, originNode, key, head, target, occurrence, units, classified, fp }) {
  return {
    node,
    ...(originNode !== node && { originNode }),
    key,
    head,
    target,
    occurrence,
    faultKeys: units.map(u => u.key),
    failureClass: classified.failureClass,
    errorFingerprint: fp.fingerprint,
    failedCheckCount: fp.failedCheckCount,
    at: new Date().toISOString(),
  };
}

function attachRepairEvidence(state, entry, plan, sameVersion) {
  if (plan.reviewTestRepair) entry.reviewTestRepair = plan.reviewTestRepair;
  if (entry.target !== 'coding' || sameVersion || plan.probe) return;
  const progress = currentProgress(state, entry);
  if (progress) entry.progress = progress;
}

export function recoveryDecision(ctx, node, error, plan) {
  const { state } = ctx;
  const head = state.brownfield?.headCommitSha;
  const originNode = node;
  node = recoveryGate(node, error, state);
  const infra = node === 'api_test' ? infrastructureAction(state, error.message) : null;
  const classified = classifyFailure({ error, nodeId: node, testResult: state.brownfield?.testResult, review: state.review });
  const fp = normalizeErrorFingerprint({ scope: node, error, testResult: state.brownfield?.testResult });
  const sameVersion = sameCandidateRetry(node, plan.targetNodeId, infra);
  const key = recoveryKey(plan, node, head, sameVersion, state, error);
  const units = plan.probe || sameVersion ? [{ key }] : failureUnits(state, node, error.message);
  const { occurrence } = recurringFault(units, state.recoveryLog);
  const target = infra === 'recheck' ? originNode : plan.targetNodeId;
  const entry = buildRecoveryEntry({ node, originNode, key, head, target, occurrence, units, classified, fp });
  attachRepairEvidence(state, entry, plan, sameVersion);
  const repeated = occurrence > 1;
  if (infra === 'hold') return { ...entry, action: 'hold', failureClass: 'env_or_policy_block', reason: '宿主、权限或执行前提不满足，保留原候选，禁止派给开发绕过验收' };
  const nonCode = resolveNonCodeRecoveryAction(classified, entry, state, error, { infra, plan, node });
  if (nonCode) return nonCode;
  if (recoveryExceededLimit(ctx, entry, plan, { sameVersion, repeated })) {
    return { ...entry, action: 'hold', failureClass: 'budget_or_loop_exhausted', reason: '同一故障反复出现，保留诊断和最后提交，停止无进展的重试' };
  }
  const fpBreak = checkConsecutiveFingerprintBreak(state, entry, fp, plan, { sameVersion });
  if (fpBreak) return fpBreak;
  if (infra === 'recheck') return { ...entry, action: 'recheck', failureClass: 'infra_or_runtime_fault', reason: '临时宿主故障，原提交重新执行验收，不改代码' };
  if (target === 'review') return { ...entry, action: 'review', reason: '审查证据不足，原提交复审' };
  return candidateDecision(entry, state, node, repeated);
}

export function recordRecovery(ctx, entry) {
  const history = ctx.state.recoveryLog ||= [];
  history.push(entry);
  ctx.tracer.log(entry.node, entry.action === 'hold' ? 'error' : 'warn', 'supervisor_recovery',
    entry.reason + ' · ' + entry.key.slice(0, 10) + ' · 第 ' + entry.occurrence + ' 次');
  publishRecovery(ctx, entry.node);
}

export function publishRecovery(ctx, nodeId) {
  const history = ctx.state.recoveryLog;
  ctx.tracer.registerArtifact?.({
    nodeId,
    stageId: 'diagnosis',
    name: 'supervisor-recovery.json',
    title: '主管诊断与续跑记录',
    kind: 'json',
    content: JSON.stringify(history, null, 2),
  });
}

export function recordWaveRecovery(ctx,entry,wave){
  entry.action='add_tasks';
  entry.assignments=wave.tasks;
  entry.waveId=wave.id;
  entry.reason=wave.reason;
  publishRecovery(ctx,entry.node);
}

/** @param {{errorMessage?:string,failureKey?:string,blockers?:any[],protectedPaths?:string[],sameFailureCount?:number}} input */
export function classifyFailureAttribution({errorMessage='',failureKey='',blockers=[],protectedPaths=[]}) {
  const text = [errorMessage,failureKey,JSON.stringify(blockers)].join(' ').replaceAll('\\','/');
  const hardHarness = /-nographics|no graphics device|null graphics device|HANSER_(?:EXECUTION_ID|CANDIDATE_COMMIT)|circular.*build|build.before.delivery|missing launch\.json|缺少.*launch\.json/iu;
  if (hardHarness.test(text)) return 'platform_harness_gap';
  const candidateSignal = /\berror CS\d+\b|(?:^|\s)-\s*FAIL\s+|\[unity-tests\]\s+(?:EditMode|PlayMode)\b[^\r\n]*\bfailed=[1-9]/iu;
  if (candidateSignal.test(text)) return 'candidate_code_defect';
  const protectedHarness = protectedPaths.some(file => /verify|test|harness/iu.test(file) && text.includes(file));
  return /scripts\/run-unity-tests\.mjs/iu.test(text) || protectedHarness ? 'platform_harness_gap' : 'candidate_code_defect';
}
