import test from 'node:test';
import assert from 'node:assert/strict';
import { planRepairCards } from '../lib/agentic/workflow/company-routing.mjs';

const head = 'a'.repeat(40);
const owned = 'tests/scores.test.js';
const feedback = `- [src/scores.js:8] Symbol() throws TypeError, add the case to ${owned}:20`;
const finding = {
  category: 'code_defect', severity: 'blocking', evidenceStatus: 'verified', title: 'wrong error type',
  detail: `Use a fixed message and add Symbol() to ${owned}:20.`, target: 'src/scores.js:8', evidence: { path: 'src/scores.js' },
};

function setup({ task = {}, review = {}, pending = {}, state = {}, run = {} } = {}) {
  const tasks = [{ id: 'TASK-001', owner: 'Dev', dependsOn: [], title: 'grade', writePaths: ['src/scores.js', owned], ownedTestPath: owned, ...task }];
  return {
    run: { id: 'run', tasks, taskStatuses: {}, ...run }, graph: { maxDevelopers: 1 }, ac: new AbortController(),
    tracer: { log() {}, registerArtifact() {} },
    state: {
      repositoryProfile: { engine: 'node' }, taskPlan: { tasks }, brownfield: { headCommitSha: head, worktreePath: process.cwd() },
      pendingRecovery: { node: 'review', target: 'coding', action: 'repair', head, ...pending },
      review: { verdict: 'fail', candidateCommit: head, blockingCodeDefects: [finding], ...review }, ...state,
    },
  };
}
const paths = async options => {
  const ctx = setup(options);
  return (await planRepairCards(ctx, ctx.state.taskPlan.tasks, feedback, head))[0].writePaths;
};

test('a repair card may extend the owned test that the blocking review finding names', async () => {
  assert.deepEqual(await paths(), ['src/scores.js', owned]);
});

test('tests stay read-only unless this review, this candidate and this card all grant them', async () => {
  const closed = {
    'failure came from the test run': { pending: { node: 'api_test' } },
    'review of an older candidate': { review: { candidateCommit: 'b'.repeat(40) } },
    'finding without verified evidence': { review: { blockingCodeDefects: [{ ...finding, evidenceStatus: 'unverified' }] } },
    'finding does not name the test': { review: { blockingCodeDefects: [{ ...finding, detail: 'Use a fixed message.' }] } },
    'card does not own the test': { task: { ownedTestPath: undefined } },
    'test is frozen': { state: { frozenTestPaths: [owned] } },
    'test is protected by the intake': { state: { onboarding: { manifest: { protectedPaths: [owned] } } } },
  };
  for (const [reason, options] of Object.entries(closed)) assert.deepEqual(await paths(options), ['src/scores.js'], reason);
});
