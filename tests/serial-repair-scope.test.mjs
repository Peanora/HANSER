import test from 'node:test';
import assert from 'node:assert/strict';
import { candidateWritePaths } from '../lib/agentic/workflow/brownfield-nodes/coding.mjs';
import { evaluatePreReviewGate } from '../lib/agentic/workflow/review-gate.mjs';

const plan = { source: 'model', tasks: [{ id: 'TASK-001', writePaths: ['src/scores.js', 'tests/scores.test.js'] }] };
const scopeCheck = (state, bf, changedFiles) => {
  const brownfield = { ...bf, enforcedWritePaths: candidateWritePaths(state, {}, bf), diff: { changedFiles } };
  const gate = evaluatePreReviewGate({ state: { ...state, brownfield }, run: {} });
  return gate.checks.find(check => check.id === 'policy_and_scope');
};

test('the first serial repair keeps the files the original plan already allowed', () => {
  const result = scopeCheck({ taskPlan: plan }, { enforcedWritePaths: ['src/scores.js'] }, ['src/scores.js', 'tests/scores.test.js']);
  assert.equal(result.status, 'passed', JSON.stringify(result));
});

test('a repair still cannot carry a file that no assignment granted', () => {
  const result = scopeCheck({ taskPlan: plan }, { enforcedWritePaths: ['src/scores.js'] }, ['src/scores.js', 'src/other.js']);
  assert.equal(result.status, 'failed');
  assert.match(JSON.stringify(result), /src\/other\.js/u);
});

test('a plain first serial run stays without an enforced list', () => {
  assert.equal(candidateWritePaths({ taskPlan: plan }, undefined, {}), undefined);
});
