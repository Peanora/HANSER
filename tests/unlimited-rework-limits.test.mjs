import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeWorkflowGraphDraft } from '../lib/agentic/workflow-validator.mjs';
import {
  continuous,
  parseRepairLimits,
  repairRoom,
  remainingDefectRounds,
  reserveModelCall,
} from '../lib/agentic/workflow/repair-budget.mjs';
import { createReviewBudget } from '../lib/agentic/review/budget.mjs';

test('explicit rework fields are ignored and execution remains unlimited', async () => {
  const graph = normalizeWorkflowGraphDraft({
    projectId: 'unlimited',
    executionMode: 'brownfield',
    continuousRework: true,
    maxReworkRounds: 1,
  });
  assert.equal('maxReworkRounds' in graph, false);
  assert.equal(parseRepairLimits({ maxRepairRounds: 0, maxPerDefect: 0 }), undefined);
  assert.equal(continuous({ graph, run: { maxAutoReworkRounds: 0 } }), true);
  assert.equal(repairRoom({ graph, run: { repairLimits: { maxRepairRounds: 0 } }, state: {} }), Infinity);
  assert.equal(remainingDefectRounds({ run: { repairLimits: { maxPerDefect: 0 } }, state: {} }), Infinity);

  const state = { modelStarts: 0, receipts: [] };
  reserveModelCall({ repairLimits: { maxModelCalls: 0, maxElapsedMs: 0 } }, state);
  reserveModelCall({ repairLimits: { maxModelCalls: 0, maxElapsedMs: 0 } }, state);
  assert.equal(state.modelStarts, 2);

  const budget = await createReviewBudget({
    limits: { maxReviewCalls: 0, maxReviewInputTokens: 0, maxReviewOutputTokens: 0, maxReviewConcurrency: 1 },
    receipts: [], previous: null, runId: 'unlimited-review', dir: null, commit: 'HEAD',
  });
  assert.deepEqual(budget.limits, {});
  budget.planSeat({ id: 'seat', planned: 100, restored: 0, plannedInputTokens: 100000 });
  budget.preflight(null, { seats: [] });
});
