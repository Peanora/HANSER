import assert from 'node:assert/strict';
import test from 'node:test';
import {
  appendWorkflowEvent,
  appendWorkflowTransition,
  replayWorkflowEvents,
  verifyWorkflowEventChain,
} from '../../lib/agentic/workflow/workflow-event-log.mjs';

test('workflow event log records a chained transition and can replay it', () => {
  const run = { id: 'run-1', status: 'running', currentNodeId: 'intake', brownfieldState: {} };
  appendWorkflowEvent(run, { type: 'workflow.started', at: '2026-01-01T00:00:00.000Z' });
  const before = structuredClone(run);
  run.status = 'paused';
  run.currentNodeId = 'coding';
  appendWorkflowTransition(run, before, { at: '2026-01-01T00:01:00.000Z', payload: { reason: 'human_gate' } });
  assert.equal(verifyWorkflowEventChain(run).ok, true);
  const replayed = replayWorkflowEvents(run.workflowEvents);
  assert.equal(replayed.status, 'paused');
  assert.equal(replayed.currentNodeId, 'coding');
  assert.equal(run.workflowEvents.length, 2);
});

test('workflow event chain detects tampering', () => {
  const run = { id: 'run-2', status: 'running', currentNodeId: 'intake' };
  appendWorkflowEvent(run, { at: '2026-01-01T00:00:00.000Z' });
  appendWorkflowEvent(run, { at: '2026-01-01T00:01:00.000Z' });
  run.workflowEvents[1].previousStateHash = 'tampered';
  assert.equal(verifyWorkflowEventChain(run).ok, false);
});

test('legacy activity events remain resumable and migrate on the first new event', () => {
  const run = {
    id: 'legacy-run',
    status: 'running',
    currentNodeId: 'coding',
    events: [{ sequence: 1, time: '2026-01-01T00:00:00.000Z', stageId: 'coding', message: 'legacy' }],
  };
  assert.equal(verifyWorkflowEventChain(run).legacy, true);
  appendWorkflowEvent(run, { type: 'workflow.transition', at: '2026-01-01T00:01:00.000Z' });
  assert.equal(run.events.length, 1);
  assert.equal(run.workflowEvents.length, 1);
  assert.equal(verifyWorkflowEventChain(run).ok, true);
});

test('a bounded event window keeps its truncation anchor valid', () => {
  const run = { id: 'long-run', status: 'running', currentNodeId: 'coding' };
  for (let i = 0; i < 2_005; i += 1) appendWorkflowEvent(run, { at: `2026-01-01T00:00:${String(i % 60).padStart(2, '0')}.000Z` });
  const chain = verifyWorkflowEventChain(run);
  assert.equal(run.workflowEvents.length, 2_000);
  assert.equal(chain.ok, true);
  assert.equal(chain.truncated, true);
});
