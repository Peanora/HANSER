import test from 'node:test';
import assert from 'node:assert/strict';
import { createAgenticRouter } from '../../lib/server/routes-agentic.mjs';

function responseCapture() {
  return {
    status: null,
    headers: null,
    body: null,
    writeHead(status, headers) {
      this.status = status;
      this.headers = headers;
    },
    end(body) {
      this.body = body;
    },
  };
}

async function readHistory(run, query = '') {
  const response = responseCapture();
  const router = createAgenticRouter({
    store: {
      getRun() { return { project: { id: 'project-1' }, run }; },
    },
  });
  await router.handle({
    method: 'GET',
    segments: ['api', 'projects', 'project-1', 'runs', 'run-1', 'history'],
    request: { headers: {} },
    response,
    url: new URL(`http://localhost/api/projects/project-1/runs/run-1/history${query}`),
  });
  return { response, payload: JSON.parse(response.body.toString('utf8')) };
}

test('history route returns chained workflow events with cursor pagination', async () => {
  const { appendWorkflowTransition } = await import('../../lib/agentic/workflow/workflow-event-log.mjs');
  const run = { state: { phase: 'start' } };
  appendWorkflowTransition(run, { phase: 'start' }, { eventAt: '2026-12-29T00:00:00.000Z' });
  run.state.phase = 'next';
  appendWorkflowTransition(run, { phase: 'start' }, { eventAt: '2026-12-29T00:01:00.000Z' });

  const first = await readHistory(run, '?limit=1');
  assert.equal(first.response.status, 200);
  assert.equal(first.payload.events.length, 1);
  assert.equal(first.payload.total, 2);
  assert.equal(first.payload.chain.ok, true);
  assert.equal(first.payload.legacy, false);

  const second = await readHistory(run, '?since=1&limit=1');
  assert.equal(second.payload.events.length, 1);
  assert.equal(second.payload.events[0].sequence, 2);
});

test('history route falls back to legacy activity events without claiming a chain', async () => {
  const { payload } = await readHistory({ events: [{ sequence: 4, type: 'legacy' }] });
  assert.deepEqual(payload.events, [{ sequence: 4, type: 'legacy' }]);
  assert.equal(payload.legacy, true);
  assert.equal(payload.chain.legacy, true);
});
