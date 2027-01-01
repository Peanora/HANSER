import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTeamTaskQueueAdapter } from '../../../lib/agentic/workflow/task-queue-adapter.mjs';
import { openTaskQueueRuntime } from '../../../lib/agentic/workflow/task-queue-runtime.mjs';

test('resumed team task queue requeues incomplete failed tasks while keeping completed tasks intact', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'hanser-tq-resume-'));
  const runtime = openTaskQueueRuntime(path.join(dir, 'task-queue.sqlite'));
  t.after(async () => {
    runtime.close();
    await rm(dir, { recursive: true, force: true });
  });

  const runId = 'run-resume-1';
  const tasks = [
    { id: 'W1-T1', title: 'fix catalog', owner: 'asset', writePaths: ['Assets/A.cs'], dependsOn: [] },
    { id: 'W1-T2', title: 'fix player', owner: 'player', writePaths: ['Assets/B.cs'], dependsOn: [] },
  ];
  const first = createTeamTaskQueueAdapter({ runtime, runId, mode: 'enforced' });
  first.initialize(tasks, { completedTaskIds: [], resumed: false });

  const l2 = first.claimForDispatch(tasks[1]);
  assert.equal(l2.allowed, true);
  first.beginVerification(tasks[1], l2.lease);
  first.complete(tasks[1], l2.lease, { commitSha: 'abc' });

  const l1 = first.claimForDispatch(tasks[0]);
  assert.equal(l1.allowed, true);
  first.fail(tasks[0], l1.lease, { error: 'checkpoint interrupted' });
  first.stopAllHeartbeats();

  const resumed = createTeamTaskQueueAdapter({ runtime, runId, mode: 'enforced' });
  resumed.initialize(tasks, { completedTaskIds: ['W1-T2'], resumed: true });
  const retryClaim = resumed.claimForDispatch(tasks[0]);
  assert.equal(retryClaim.allowed, true, 'incomplete failed task W1-T1 must be claimable on resume');
  assert.equal(runtime.getTask(runId, 'W1-T2').status, 'completed');
  resumed.stopAllHeartbeats();
});
