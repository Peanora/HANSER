/* eslint-disable complexity */
import { createHash } from 'node:crypto';
import { validateBehaviorCheckpoint as validateBehaviorCheckpointFrame } from './contracts/runtime-contracts.mjs';

export const BEHAVIOR_CHECKPOINT_VERSION = 1;

const compactJson = value => JSON.stringify(value ?? null);

export function behaviorCaseDigest(cases) {
  return createHash('sha256').update(compactJson(cases), 'utf8').digest('hex');
}

function checkpointError(code, message, details = {}) {
  return Object.assign(new Error(message), { code, details });
}

function assertCases(cases, digest = null) {
  if (!Array.isArray(cases) || cases.length < 1) {
    throw checkpointError('behavior_cases_missing', '独立行为检查缺少冻结用例。');
  }
  const actual = behaviorCaseDigest(cases);
  if (digest && digest !== actual) {
    throw checkpointError('behavior_cases_changed', '独立行为检查用例摘要已变化，拒绝复用。', {
      expected: digest,
      actual,
    });
  }
  return actual;
}

function assertResultRows(rows, count, label) {
  if (!Array.isArray(rows) || rows.length !== count) {
    throw checkpointError(`${label}_missing`, `${label === 'baseline' ? '基线' : '候选'}行为检查未返回完整结果。`, {
      expectedCount: count,
      actualCount: Array.isArray(rows) ? rows.length : null,
    });
  }
  if (rows.some(row => !row || typeof row.passed !== 'boolean')) {
    throw checkpointError(`${label}_invalid`, `${label === 'baseline' ? '基线' : '候选'}行为检查结果格式无效。`);
  }
  return rows.map(row => ({ ...row }));
}

export function createBehaviorCheckpoint({
  runId = null,
  projectId = null,
  baseCommit,
  candidateCommit = null,
  cases,
  digest = null,
  baseline = null,
  candidate = null,
  phase = 'baseline',
} = {}) {
  const caseDigest = assertCases(cases, digest);
  if (!baseCommit) throw checkpointError('behavior_base_missing', '独立行为检查缺少基线提交。');
  const checkpoint = {
    version: BEHAVIOR_CHECKPOINT_VERSION,
    runId,
    projectId,
    baseCommit: String(baseCommit),
    candidateCommit: candidateCommit == null ? null : String(candidateCommit),
    caseDigest,
    caseCount: cases.length,
    baseline: baseline == null ? null : assertResultRows(baseline, cases.length, 'baseline'),
    candidate: candidate == null ? null : assertResultRows(candidate, cases.length, 'candidate'),
    phase,
    updatedAt: new Date().toISOString(),
  };
  if (checkpoint.baseline && checkpoint.phase === 'baseline') checkpoint.phase = 'candidate';
  if (checkpoint.candidate) checkpoint.phase = 'complete';
  return checkpoint;
}

export function bindBehaviorCheckpoint(checkpoint, { baseCommit, cases, digest = null } = {}) {
  if (!checkpoint || typeof checkpoint !== 'object') {
    throw checkpointError('behavior_baseline_missing', '缺少可恢复的行为基线检查点。');
  }
  const caseDigest = assertCases(cases, digest);
  if (checkpoint.version !== BEHAVIOR_CHECKPOINT_VERSION
    || String(checkpoint.baseCommit || '') !== String(baseCommit || '')
    || checkpoint.caseDigest !== caseDigest
    || checkpoint.caseCount !== cases.length) {
    throw checkpointError('behavior_checkpoint_mismatch', '行为检查点与当前基线或用例不一致，拒绝复用。', {
      checkpointBaseCommit: checkpoint.baseCommit,
      currentBaseCommit: baseCommit,
      checkpointDigest: checkpoint.caseDigest,
      currentDigest: caseDigest,
    });
  }
  if (!checkpoint.baseline) {
    throw checkpointError('behavior_baseline_missing', '行为检查点存在，但缺少基线结果。');
  }
  const baseline = assertResultRows(checkpoint.baseline, cases.length, 'baseline');
  return { ...checkpoint, baseline, caseDigest, caseCount: cases.length };
}

export function recordBehaviorBaseline(checkpoint, baseline, cases) {
  const caseDigest = assertCases(cases, checkpoint?.caseDigest);
  if (!checkpoint || checkpoint.version !== BEHAVIOR_CHECKPOINT_VERSION || checkpoint.caseCount !== cases.length) {
    throw checkpointError('behavior_checkpoint_mismatch', '行为基线检查点与当前用例不一致，拒绝写入。');
  }
  return {
    ...checkpoint,
    caseDigest,
    baseline: assertResultRows(baseline, cases.length, 'baseline'),
    candidate: null,
    candidateCommit: null,
    phase: 'candidate',
    updatedAt: new Date().toISOString(),
  };
}

export function recordBehaviorCandidate(checkpoint, candidate, candidateCommit, cases) {
  const bound = bindBehaviorCheckpoint(checkpoint, {
    baseCommit: checkpoint?.baseCommit,
    cases,
    digest: checkpoint?.caseDigest,
  });
  const rows = assertResultRows(candidate, cases.length, 'candidate');
  return {
    ...bound,
    candidateCommit: candidateCommit == null ? null : String(candidateCommit),
    candidate: rows,
    phase: rows.every(row => row.passed) ? 'complete' : 'candidate_failed',
    updatedAt: new Date().toISOString(),
  };
}

export function assertBaselineReproduces(checkpoint, cases) {
  const bound = bindBehaviorCheckpoint(checkpoint, {
    baseCommit: checkpoint?.baseCommit,
    cases,
    digest: checkpoint?.caseDigest,
  });
  const failed = bound.baseline.reduce((count, row) => count + (row.passed ? 0 : 1), 0);
  if (!failed) {
    throw checkpointError('behavior_baseline_not_reproduced', '基线未复现待修复行为，不能证明候选版本完成修复。', {
      failed: 0,
      total: bound.baseline.length,
    });
  }
  return { checkpoint: bound, reproduced: failed };
}

export function assertCandidateMatches(checkpoint, cases, candidateCommit = null) {
  const bound = bindBehaviorCheckpoint(checkpoint, {
    baseCommit: checkpoint?.baseCommit,
    cases,
    digest: checkpoint?.caseDigest,
  });
  if (!bound.candidate) {
    throw checkpointError('behavior_candidate_missing', '缺少候选版本行为检查结果。');
  }
  if (candidateCommit != null && String(bound.candidateCommit || '') !== String(candidateCommit)) {
    throw checkpointError('behavior_candidate_mismatch', '候选行为结果绑定了其他提交，拒绝复用。', {
      checkpointCandidateCommit: bound.candidateCommit,
      currentCandidateCommit: candidateCommit,
    });
  }
  const failed = bound.candidate
    .map((row, index) => row.passed ? null : index)
    .filter(index => index != null);
  if (failed.length) {
    throw checkpointError('behavior_candidate_mismatch', `候选版本独立测试仍有 ${failed.length}/${bound.candidate.length} 项失败。`, {
      failedIndexes: failed,
    });
  }
  return { checkpoint: bound, passed: bound.candidate.length };
}

export function checkpointCanResume(checkpoint, { baseCommit, cases, digest = null } = {}) {
  try {
    const bound = bindBehaviorCheckpoint(checkpoint, { baseCommit, cases, digest });
    return { ok: true, checkpoint: bound };
  } catch (error) {
    return { ok: false, code: error.code, reason: error.message, error };
  }
}

/**
 * Validate the executable, case-bound checkpoint used by brownfield probes.
 * This is intentionally distinct from the lightweight EvidenceFrame contract
 * because it carries frozen baseline/candidate rows and a case digest.
 */
export function validateExecutableBehaviorCheckpoint(checkpoint, { baseCommit, cases, digest = null } = {}) {
  return bindBehaviorCheckpoint(checkpoint, { baseCommit, cases, digest });
}

/**
 * Backward-compatible boundary for callers that used the old alias. Rich
 * probe checkpoints use the executable validator above, while a plain runtime
 * frame continues to use the versioned generic contract.
 */
export function validateBehaviorCheckpointContract(input, options = {}) {
  if (input && (input.caseDigest || input.baseline || input.baseCommit)) {
    return validateExecutableBehaviorCheckpoint(input, options);
  }
  return validateBehaviorCheckpointFrame(input, options);
}
