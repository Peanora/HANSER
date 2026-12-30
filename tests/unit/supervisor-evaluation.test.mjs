import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateSupervisorScenarios, scoreSupervisorDecision } from '../../lib/agentic/workflow/supervisor-evaluation.mjs';

test('supervisor evaluation accepts an evidence-backed repair handoff', () => {
  const result = scoreSupervisorDecision({
    action: 'repair',
    owner: 'worker-03',
    reason: 'HUD assertion failed on candidate only',
    fact_ids: ['EV-104', 'EV-109'],
    baseline_ref: 'HUD-AIM-01@V2.2',
    preconditions: ['baseline_passed'],
    success_checks: ['DisplayedAttackFeedback'],
  }, {
    expectedAction: 'repair',
    expectedOwner: 'worker-03',
    requiredEvidenceIds: ['EV-104', 'EV-109'],
    knownEvidenceIds: ['EV-104', 'EV-109', 'EV-110'],
    requiredPreconditions: ['baseline_passed'],
    requiredSuccessChecks: ['DisplayedAttackFeedback'],
    requireReason: true,
    requireBaseline: true,
  });
  assert.equal(result.ok, true);
});

test('supervisor evaluation rejects a repair without evidence and baseline', () => {
  const result = scoreSupervisorDecision({ action: 'repair', owner: 'worker-03' }, {
    expectedAction: 'repair',
    expectedOwner: 'worker-03',
    requiredEvidenceIds: ['EV-104'],
    requiredSuccessChecks: ['DisplayedAttackFeedback'],
    requireReason: true,
    requireBaseline: true,
  });
  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /缺少证据/);
  assert.match(result.errors.join('\n'), /基线/);
});

test('supervisor evaluation aggregates scripted scenarios', async () => {
  const summary = await evaluateSupervisorScenarios([
    { id: 'pass', expectedAction: 'hold' },
    { id: 'fail', expectedAction: 'repair', requiredEvidenceIds: ['EV-1'] },
  ], async scenario => scenario.id === 'pass' ? { action: 'hold' } : { action: 'repair' });
  assert.equal(summary.total, 2);
  assert.equal(summary.passed, 1);
  assert.equal(summary.failed, 1);
});
