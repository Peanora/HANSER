import { createHash } from 'node:crypto';
import path from 'node:path';
import { HttpError } from '../core/documents.mjs';

export const digest = value => createHash('sha256').update(value).digest('hex');
export const list = value => Array.isArray(value) ? value.filter(item => item != null) : [];
export const amount = value => Number.isFinite(value) && value >= 0 ? value : null;
export const clean = (value, limit = 240) => typeof value === 'string' ? value.trim().slice(0, limit) : '';
export const compact = values => [...new Set(values.filter(Boolean))];

export function requireInput(valid, message = '请检查输入后重试。', code = 400) {
  if (!valid) throw new HttpError(code, message);
}

export function checkedText(value, limit, required = false) {
  requireInput(typeof value === 'string' && value.length <= limit && !value.includes('\0')
    && (!required || value.trim()), '文本为空、含无效字符或超过 ' + limit + ' 字。');
  return value.trim();
}

export function safeRelative(name) {
  return typeof name === 'string' && name.length > 0 && name.length < 512 &&
    !/[:\\\0-\x1F]/u.test(name) && name.split('/').every(part => part && part !== '.' && part !== '..');
}

// Group only unambiguous repository histories. Never send the original path to the catalog.
export function suggestedGroup(project) {
  const repositories = compact(project.runs.map(r => {
    if (!r.targetRepoPath || !path.isAbsolute(r.targetRepoPath)) return '';
    const repo = path.resolve(r.targetRepoPath);
    return process.platform === 'win32' ? repo.toLowerCase() : repo;
  }));
  if (repositories.length === 1 && project.runs.every(r => r.targetRepoPath)) return 'repo-' + digest(repositories[0]);
  return 'project-' + project.id;
}

export const liveStates = new Set(['queued', 'running', 'stop_requested', 'starting', 'verifying']);
export const decisionStates = new Set(['awaiting_review', 'awaiting_human', 'awaiting_prd_approval', 'awaiting_spec']);
export const runStatus = run => run.automaticDelivery?.status ?? run.status ?? 'unknown';

function candidateFacts(run) {
  return compact([run.brownfieldDiff?.headCommitSha, run.brownfieldState?.brownfield?.headCommitSha,
    run.automaticDelivery?.delivery?.candidateCommit, run.automaticDelivery?.releaseVerification?.candidateCommit]);
}

export function candidate(run) {
  return clean(candidateFacts(run)[0] || run.releaseReceipt?.candidateCommit, 64);
}

function versionMatch(run, receipt) {
  const ad = run.automaticDelivery ?? {};
  const commits = candidateFacts(run);
  const fields = [
    [receipt.candidateCommit, ...commits],
    [receipt.sourceHash, ad.delivery?.sourceHash, ad.releaseVerification?.sourceHash],
    [receipt.archiveSha256, ad.delivery?.sha256, ad.delivery?.archiveSha256],
  ];
  if (fields.some(items => compact(items).length > 1)) return false;
  if (run.executionMode === 'brownfield') {
    return Boolean(commits.length && receipt.candidateCommit && /^[a-f\d]{40,64}$/iu.test(receipt.candidateCommit)) || null;
  }
  return fields.some(([expected, ...recorded]) => expected && recorded.includes(expected)) || null;
}

export function receiptMatches(run) {
  const r = run.releaseReceipt;
  if (!r) return null;
  if (r.projectId !== run.projectId || r.runId !== run.id) return false;
  if (r.executionMode && run.executionMode && r.executionMode !== run.executionMode) return false;
  return versionMatch(run, r);
}

function eligibleReceipt(run) {
  const r = run.releaseReceipt;
  if (!r) return run.automaticDelivery?.downloadReady === true && !!run.automaticDelivery?.delivery?.sha256;
  if (r.status !== 'completed' || r.overallPassed !== true || r.verdict !== 'passed') return false;
  if (r.coldStartPassed === false || r.coldStartStatus === 'skipped' || (r.releaseVerificationStatus && r.releaseVerificationStatus !== 'checks_passed')) return false;
  return receiptMatches(run) === true;
}

export function isDelivered(run) {
  if (runStatus(run) !== 'completed' || run.sourceSuperseded || run.superseded || run.releaseEligible === false) return false;
  if (run.deliverySummary?.verdict === 'failed' || run.automaticDelivery?.deliverySummary?.verdict === 'failed') return false;
  return !failedVerification(run) && eligibleReceipt(run);
}

function failedVerification(run) {
  const verification = run.automaticDelivery?.releaseVerification;
  if (verification?.status && verification.status !== 'checks_passed') return true;
  return verification?.coldStart?.passed === false || verification?.coldStart?.skipped === true || run.integrationReport?.overallPassed === false;
}

export function usageOf(run) {
  const usage = run.automaticDelivery?.usage ?? run.usage ?? {};
  const telemetry = run.contextTelemetry ?? run.brownfieldState?.tokenBudgetLedger ?? {};
  return {
    calls: amount(usage.calls ?? telemetry.callCount), requests: amount(usage.modelRequests),
    input: amount(usage.inputTokens ?? telemetry.totalActualInputTokens), output: amount(usage.outputTokens),
    cached: amount(usage.cachedInputTokens ?? telemetry.totalCachedInputTokens),
    peak: amount(usage.peakContextTokens ?? telemetry.peakCallTokens),
    unknown: amount(usage.unknownUsageCalls ?? telemetry.unknownUsageCalls),
    cost: amount(usage.costUsd), duration: amount(usage.totalDurationMs),
    compacted: amount(telemetry.compactedCount), estimated: amount(telemetry.totalEstimatedInputTokens),
    effective: amount(telemetry.totalEffectiveInputTokens), sharded: amount(telemetry.shardedCalls),
    truncated: list(telemetry.truncatedSections).map(v => clean(v?.name ?? v, 90)).filter(Boolean).slice(0, 30),
  };
}

function testBindings(run) {
  const state = run.brownfieldState ?? {};
  const repo = state.brownfield ?? {};
  const ad = run.automaticDelivery ?? {};
  const traces = run.nodeTraces ?? ad.nodeTraces ?? {};
  return [
    repo.testResult, repo.runtimeProof, run.mcpVerification ?? state.mcpVerification,
    state.experienceEvidence ?? run.experienceEvaluation ?? ad.experienceEvaluation,
    run.spec ?? state.spec, run.rtm ?? ad.rtm, run.deliverySummary, run.integrationReport?.overallPassed,
    ad.releaseVerification, list(state.visualQa?.screenshots).map(s => [s.path, s.sha256, s.valid]),
    Object.entries(traces).map(([key, t]) => [key, t?.testSuiteCurrent, t?.testSuite]),
  ];
}

export function fingerprint(run) {
  const artifacts = list(run.artifacts).map(a => {
    const actual = typeof a.content === 'string' ? digest(a.content) : a.blobRef;
    return [a.name, compact([a.sha256, actual])];
  });
  return digest(JSON.stringify([run.id, run.projectId, candidateFacts(run), run.sourceRevision, run.updatedAt,
    runStatus(run), run.releaseReceipt, run.nodeEvidenceVersion, run.automaticDelivery?.delivery?.sourceHash,
    run.automaticDelivery?.delivery?.sha256, run.sourceSuperseded, run.superseded, run.releaseEligible, testBindings(run), artifacts]));
}
