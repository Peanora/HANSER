import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertBaselineReproduces,
  assertCandidateMatches,
  behaviorCaseDigest,
  bindBehaviorCheckpoint,
  createBehaviorCheckpoint,
  recordBehaviorBaseline,
  recordBehaviorCandidate,
  validateExecutableBehaviorCheckpoint,
} from '../lib/agentic/workflow/behavior-checkpoint.mjs';

const cases = [{ file: 'calc.mjs', name: 'triple', args: [1], expected: 3 }];
const digest = behaviorCaseDigest(cases);

function baselineCheckpoint() {
  return createBehaviorCheckpoint({
    runId: 'run-1', projectId: 'project-1', baseCommit: 'base-1', cases, digest,
  });
}

test('BehaviorCheckpoint rejects a missing baseline before candidate comparison', () => {
  const checkpoint = baselineCheckpoint();
  assert.throws(
    () => bindBehaviorCheckpoint(checkpoint, { baseCommit: 'base-1', cases, digest }),
    error => error.code === 'behavior_baseline_missing',
  );
});

test('executable checkpoint validation stays distinct from the generic runtime frame', () => {
  const checkpoint = recordBehaviorBaseline(baselineCheckpoint(), [{ passed: false }], cases);
  const validated = validateExecutableBehaviorCheckpoint(checkpoint, { baseCommit: 'base-1', cases, digest });
  assert.equal(validated.caseDigest, digest);
  assert.equal(validated.baseline[0].passed, false);
});

test('BehaviorCheckpoint distinguishes a baseline that did not reproduce the defect', () => {
  const checkpoint = recordBehaviorBaseline(baselineCheckpoint(), [{ passed: true }], cases);
  assert.throws(
    () => assertBaselineReproduces(checkpoint, cases),
    error => error.code === 'behavior_baseline_not_reproduced',
  );
});

test('BehaviorCheckpoint rejects a candidate result that differs from the required outcome', () => {
  const checkpoint = recordBehaviorBaseline(baselineCheckpoint(), [{ passed: false }], cases);
  const candidate = recordBehaviorCandidate(checkpoint, [{ passed: false }], 'candidate-1', cases);
  assert.throws(
    () => assertCandidateMatches(candidate, cases, 'candidate-1'),
    error => error.code === 'behavior_candidate_mismatch',
  );
});

test('brownfield behavior verification retries a failed baseline probe from a fresh checkpoint', async () => {
  const { runIndependentTest } = await import('../lib/agentic/workflow/independent-test.mjs');
  const base = 'base-1';
  const state = {
    behaviorPlan: { cases, digest, key: behaviorCaseDigest(['project-1', 'run-1', base, 'triple', undefined]) },
    brownfield: { baseCommitSha: base, headCommitSha: 'candidate-1', diff: { changedFiles: ['calc.mjs'] } },
  };
  const ctx = {
    state, run: { id: 'run-1', projectId: 'project-1' }, requirements: 'triple',
    ac: new AbortController(), receipts: [], tracer: { registerArtifact() {} }, saveBehaviorCheckpoint() {},
  };
  let baselineCalls = 0;
  const probe = async ({ commit }) => {
    if (commit === base) {
      baselineCalls += 1;
      if (baselineCalls === 1) throw new Error('baseline process interrupted');
      return [{ passed: false }];
    }
    return [{ passed: true }];
  };

  await assert.rejects(runIndependentTest(ctx, probe), error => error.code === 'behavior_baseline_failed');
  assert.equal(state.brownfield.behaviorCheckpoint.phase, 'baseline');
  const evidence = await runIndependentTest(ctx, probe);
  assert.equal(evidence.ok, true);
  assert.equal(baselineCalls, 2);
});

test('brownfield behavior verification resumes from a saved baseline after candidate interruption', async () => {
  const { runIndependentTest } = await import('../lib/agentic/workflow/independent-test.mjs');
  const run = { id: 'run-1', projectId: 'project-1' };
  const requirements = 'triple';
  const base = 'base-1';
  const plan = { cases, digest, key: behaviorCaseDigest([run.projectId, run.id, base, requirements, undefined]) };
  const state = {
    behaviorPlan: plan,
    brownfield: { baseCommitSha: base, headCommitSha: 'candidate-1', diff: { changedFiles: ['calc.mjs'] } },
  };
  const ctx = {
    state, run, requirements, ac: new AbortController(), receipts: [],
    tracer: { registerArtifact() {} },
    saveBehaviorCheckpoint() {},
  };
  let baselineCalls = 0;
  let candidateCalls = 0;
  let interrupted = true;
  const probe = async ({ commit }) => {
    if (commit === base) {
      baselineCalls += 1;
      return [{ passed: false }];
    }
    candidateCalls += 1;
    if (interrupted) {
      interrupted = false;
      throw new Error('candidate process interrupted');
    }
    return [{ passed: true }];
  };

  await assert.rejects(runIndependentTest(ctx, probe), error => error.code === 'behavior_candidate_failed');
  assert.equal(baselineCalls, 1);
  assert.equal(candidateCalls, 1);
  assert.equal(state.brownfield.behaviorCheckpoint.phase, 'candidate');

  const evidence = await runIndependentTest(ctx, probe);
  assert.equal(evidence.ok, true);
  assert.equal(baselineCalls, 1, '恢复应复用同一基线，不重复执行基线探针');
  assert.equal(candidateCalls, 2);
  assert.equal(state.brownfield.behaviorCheckpoint.phase, 'complete');
});
