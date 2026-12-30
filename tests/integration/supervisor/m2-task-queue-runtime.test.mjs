import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  assertAcyclicTaskGraph,
  assertValidTaskTransition,
  openTaskQueueRuntime,
  resourceClassForTask,
} from '../../../lib/agentic/workflow/task-queue-runtime.mjs';

async function createTempDb(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'hanser-m2-queue-'));
  const handles = new Set();
  t.after(async () => {
    for (const rt of handles) {
      try { rt.close(); } catch { /* already closed */ }
    }
    await rm(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 });
  });
  const dbPath = path.join(dir, 'runtime-queue.sqlite');
  return {
    dbPath,
    open(options) {
      const rt = openTaskQueueRuntime(dbPath, options);
      handles.add(rt);
      return rt;
    },
  };
}

test('M2 SQLite runtime supports restart recovery, idempotency, transactional snapshots, and tail events', async t => {
  const env = await createTempDb(t);
  let rt = env.open();
  const t0 = 1_700_000_000_000;

  rt.enqueueTasks('run-1', [
    { taskId: 'T1', owner: 'Ada', writePaths: ['src/a.mjs'], priority: 10 },
    { taskId: 'T2', owner: 'Bob', writePaths: ['src/b.mjs'], dependsOn: ['T1'], priority: 5 },
    { taskId: 'T3', owner: 'Chen', writePaths: ['src/c.mjs'], priority: 8 },
  ], { idempotencyKey: 'enq-1', now: t0 });

  // Re-submitting with the same idempotencyKey is a no-op.
  const dedup = rt.enqueueTasks('run-1', [{ taskId: 'T99', owner: 'X', writePaths: ['x.mjs'] }], { idempotencyKey: 'enq-1', now: t0 + 10 });
  assert.equal(dedup.length, 3);

  const lease1 = rt.claimNextReady({ runId: 'run-1', workerId: 'w-1', leaseMs: 5000, now: t0 + 20 });
  assert.equal(lease1.taskId, 'T1');
  assert.equal(lease1.fencingToken, 1);
  rt.startTask({ runId: 'run-1', taskId: 'T1', fencingToken: lease1.fencingToken, now: t0 + 30 });
  rt.completeTask({ runId: 'run-1', taskId: 'T1', fencingToken: lease1.fencingToken, result: { ok: true }, idempotencyKey: 'done-T1', now: t0 + 40 });
  // Idempotent duplicate completion returns completed task cleanly.
  const dupDone = rt.completeTask({ runId: 'run-1', taskId: 'T1', fencingToken: lease1.fencingToken, result: { ok: true }, idempotencyKey: 'done-T1', now: t0 + 50 });
  assert.equal(dupDone.status, 'completed');

  // Claim T3 and simulate hard controller crash mid-execution (before completion).
  const lease3 = rt.claimNextReady({ runId: 'run-1', workerId: 'w-3', leaseMs: 10_000, now: t0 + 60 });
  assert.equal(lease3.taskId, 'T3');
  rt.startTask({ runId: 'run-1', taskId: 'T3', fencingToken: lease3.fencingToken, now: t0 + 70 });
  rt.close();

  // Reopen SQLite after simulated controller restart.
  rt = env.open();
  const recovered = rt.recoverAfterRestart('run-1', { reclaimActive: true, now: t0 + 80 });
  assert.deepEqual(recovered.reclaimedTaskIds, ['T3']);
  assert.equal(rt.getTask('run-1', 'T1').status, 'completed');
  assert.equal(rt.getTask('run-1', 'T2').status, 'ready');
  assert.equal(rt.getTask('run-1', 'T3').status, 'ready');
  assert.equal(rt.listActiveLocks().length, 0);
  assert.ok(rt.listEvents('run-1').length >= 6);

  // Stale worker with old fencingToken from before crash must be rejected.
  assert.throws(
    () => rt.completeTask({ runId: 'run-1', taskId: 'T3', fencingToken: lease3.fencingToken, now: t0 + 90 }),
    err => err.code === 'stale_fencing_token',
  );
});

test('M2 lease heartbeat, expiry reclamation, timeout exhaustion, and cancellation work atomically', async t => {
  const env = await createTempDb(t);
  const rt = env.open();
  const t0 = 1_700_000_100_000;

  rt.enqueueTasks('run-lease', [
    { taskId: 'A', owner: 'Dev', writePaths: ['a.mjs'], maxAttempts: 2 },
    { taskId: 'B', owner: 'Dev', writePaths: ['b.mjs'], maxAttempts: 2 },
  ], { now: t0 });

  const claim1 = rt.claimNextReady({ runId: 'run-lease', workerId: 'w-a', leaseMs: 1000, now: t0 });
  assert.equal(claim1.taskId, 'A');
  assert.equal(claim1.attempt, 1);

  // Heartbeat extends lease before expiry.
  const renewed = rt.heartbeat({ runId: 'run-lease', taskId: 'A', fencingToken: claim1.fencingToken, leaseMs: 2000, now: t0 + 800 });
  assert.equal(Date.parse(renewed.leaseExpiresAt), t0 + 2800);
  assert.deepEqual(rt.reclaimExpiredLeases({ runId: 'run-lease', now: t0 + 1500 }), []);

  // After extended lease expires, reclaim returns A to ready (attempt 1 < maxAttempts 2).
  const reclaimed1 = rt.reclaimExpiredLeases({ runId: 'run-lease', now: t0 + 3000 });
  assert.equal(reclaimed1.length, 1);
  assert.equal(reclaimed1[0].status, 'ready');

  // Reclaim second lease -> hits maxAttempts=2 -> transitions to timed_out.
  const claim2 = rt.claimNextReady({ runId: 'run-lease', workerId: 'w-a2', leaseMs: 500, now: t0 + 3100 });
  assert.equal(claim2.taskId, 'A');
  assert.equal(claim2.attempt, 2);
  assert.ok(claim2.fencingToken > claim1.fencingToken);
  const reclaimed2 = rt.reclaimExpiredLeases({ runId: 'run-lease', now: t0 + 4000 });
  assert.equal(reclaimed2[0].status, 'timed_out');
  assert.equal(rt.getTask('run-lease', 'A').status, 'timed_out');

  // Cancel remaining tasks cleanly and release all locks.
  const claimB = rt.claimNextReady({ runId: 'run-lease', workerId: 'w-b', leaseMs: 5000, now: t0 + 4100 });
  assert.equal(claimB.taskId, 'B');
  const cancelled = rt.cancelRun({ runId: 'run-lease', reason: 'user_stop', now: t0 + 4200 });
  assert.ok(cancelled.cancelledIds.includes('B'));
  assert.equal(rt.getTask('run-lease', 'B').status, 'cancelled');
  assert.equal(rt.listActiveLocks().length, 0);
  assert.throws(() => assertValidTaskTransition('completed', 'running'), err => err.code === 'invalid_task_transition');
});

test('M2 enforces dynamic repair card DAG acyclicity, local failure isolation, and Unity exclusive resource zone', async t => {
  const env = await createTempDb(t);
  const rt = env.open();
  const t0 = 1_700_000_200_000;

  assert.equal(resourceClassForTask({}, { repositoryProfile: { engine: 'unity' } }), 'unity_exclusive');
  assert.throws(
    () => assertAcyclicTaskGraph([{ taskId: 'X', dependsOn: ['Y'] }, { taskId: 'Y', dependsOn: ['X'] }]),
    err => err.code === 'dag_cycle_detected',
  );

  // Local failure isolation: A -> A_child fails, while independent B continues & completes.
  rt.enqueueTasks('run-iso', [
    { taskId: 'A', owner: 'Dev1', writePaths: ['a.mjs'], priority: 10 },
    { taskId: 'A_child', owner: 'Dev1', writePaths: ['a2.mjs'], dependsOn: ['A'] },
    { taskId: 'B', owner: 'Dev2', writePaths: ['b.mjs'], priority: 5 },
  ], { now: t0 });

  const leaseA = rt.claimNextReady({ runId: 'run-iso', workerId: 'w1', now: t0 });
  const failOut = rt.failTask({
    runId: 'run-iso',
    taskId: 'A',
    fencingToken: leaseA.fencingToken,
    error: 'unit failure',
    failureClass: 'code_or_asset_defect',
    now: t0 + 10,
  });
  assert.deepEqual(failOut.blockedDependents, ['A_child']);
  assert.equal(rt.getTask('run-iso', 'A_child').status, 'blocked');
  assert.equal(rt.getTask('run-iso', 'B').status, 'ready');

  const leaseB = rt.claimNextReady({ runId: 'run-iso', workerId: 'w2', now: t0 + 20 });
  assert.equal(leaseB.taskId, 'B');
  rt.completeTask({ runId: 'run-iso', taskId: 'B', fencingToken: leaseB.fencingToken, now: t0 + 30 });
  assert.equal(rt.getTask('run-iso', 'B').status, 'completed');

  // Dynamic repair card acyclicity: inserting R1 depending on A_child while A_child depends on R1 is rejected!
  assert.throws(
    () => rt.insertRepairCard('run-iso', { taskId: 'R1', dependsOn: ['A_child'], writePaths: ['a.mjs'] }, { dependents: ['A_child'], now: t0 + 40 }),
    err => err.code === 'dag_cycle_detected',
  );
  // Valid acyclic repair card succeeds!
  const repairCard = rt.insertRepairCard('run-iso', { taskId: 'R1', dependsOn: ['B'], writePaths: ['a.mjs'] }, { dependents: ['A_child'], now: t0 + 50 });
  assert.equal(repairCard.kind, 'repair');
  assert.equal(repairCard.status, 'ready');
  assert.equal(rt.getTask('run-iso', 'A_child').status, 'pending', 'dependent previously blocked must move to pending until repair card completes');

  // Unity exclusive integration zone: only 1 unity_exclusive task may hold the slot across the whole DB!
  rt.enqueueTasks('run-unity', [
    { taskId: 'U1', owner: 'Unity1', writePaths: ['Assets/A.cs'], resourceClass: 'unity_exclusive', priority: 10 },
    { taskId: 'U2', owner: 'Unity2', writePaths: ['Assets/B.cs'], resourceClass: 'unity_exclusive', priority: 5 },
  ], { now: t0 + 60 });

  const u1 = rt.claimNextReady({ runId: 'run-unity', workerId: 'unity-w1', leaseMs: 5000, now: t0 + 70 });
  assert.equal(u1.taskId, 'U1');
  const blockedU2 = rt.claimNextReady({ runId: 'run-unity', workerId: 'unity-w2', leaseMs: 5000, now: t0 + 80 });
  assert.equal(blockedU2, null, 'unity_exclusive resource class must allow at most 1 active lease');

  rt.completeTask({ runId: 'run-unity', taskId: 'U1', fencingToken: u1.fencingToken, now: t0 + 90 });
  const u2 = rt.claimNextReady({ runId: 'run-unity', workerId: 'unity-w2', leaseMs: 5000, now: t0 + 100 });
  assert.equal(u2.taskId, 'U2');
});

test('M2 handles verifying/pause/resume lifecycle, writePaths overlap isolation, and repair-card ready demotion', async t => {
  const env = await createTempDb(t);
  const rt = env.open();
  const t0 = 1_700_000_300_000;

  rt.enqueueTasks('run-life', [
    { taskId: 'W1', owner: 'Dev1', writePaths: ['src/shared.mjs'], priority: 10 },
    { taskId: 'W2', owner: 'Dev2', writePaths: ['src/shared.mjs'], priority: 9 },
    { taskId: 'W3', owner: 'Dev3', writePaths: ['src/other.mjs'], priority: 5 },
  ], { now: t0 });

  // Overlapping writePaths: W1 leased -> W2 must NOT be claimed concurrently, W3 CAN be claimed.
  const c1 = rt.claimNextReady({ runId: 'run-life', workerId: 'w1', now: t0 + 10 });
  assert.equal(c1.taskId, 'W1');
  const c3 = rt.claimNextReady({ runId: 'run-life', workerId: 'w2', now: t0 + 20 });
  assert.equal(c3.taskId, 'W3');
  assert.equal(rt.claimNextReady({ runId: 'run-life', workerId: 'w3', now: t0 + 30 }), null);

  // Inserting a repair card with ready dependent W2 demotes W2 to pending so it cannot run before R_PRE!
  const rPre = rt.insertRepairCard('run-life', { taskId: 'R_PRE', writePaths: ['src/pre.mjs'] }, { dependents: ['W2'], now: t0 + 40 });
  assert.equal(rPre.status, 'ready');
  assert.equal(rt.getTask('run-life', 'W2').status, 'pending');
  assert.throws(
    () => rt.insertRepairCard('run-life', { taskId: 'R_BAD', writePaths: ['src/x.mjs'] }, { dependents: ['W1'], now: t0 + 45 }),
    err => err.code === 'invalid_task_transition',
  );
  assert.throws(
    () => rt.insertRepairCard('run-life', { taskId: 'R_MISS', writePaths: ['src/x.mjs'] }, { dependents: ['NON_EXISTENT'], now: t0 + 46 }),
    err => err.code === 'missing_dependency',
  );

  // Transition W1: leased -> running -> verifying -> completed.
  rt.startTask({ runId: 'run-life', taskId: 'W1', fencingToken: c1.fencingToken, now: t0 + 50 });
  const verifying = rt.beginVerification({ runId: 'run-life', taskId: 'W1', fencingToken: c1.fencingToken, now: t0 + 60 });
  assert.equal(verifying.status, 'verifying');
  rt.completeTask({ runId: 'run-life', taskId: 'W1', fencingToken: c1.fencingToken, idempotencyKey: 'shared-key', now: t0 + 70 });

  // Same idempotencyKey on a DIFFERENT task (W3) must not be swallowed!
  rt.startTask({ runId: 'run-life', taskId: 'W3', fencingToken: c3.fencingToken, now: t0 + 75 });
  const done3 = rt.completeTask({ runId: 'run-life', taskId: 'W3', fencingToken: c3.fencingToken, idempotencyKey: 'shared-key', now: t0 + 80 });
  assert.equal(done3.status, 'completed');

  // Pause & resume remaining queued tasks.
  const paused = rt.pauseRun({ runId: 'run-life', reason: 'operator_pause', now: t0 + 90 });
  assert.ok(paused.pausedIds.includes('R_PRE'));
  assert.equal(rt.claimNextReady({ runId: 'run-life', workerId: 'w4', now: t0 + 95 }), null);
  const resumed = rt.resumeRun({ runId: 'run-life', now: t0 + 100 });
  assert.ok(resumed.resumedIds.includes('R_PRE'));
  assert.equal(rt.getTask('run-life', 'R_PRE').status, 'ready');
  assert.equal(rt.getTask('run-life', 'W2').status, 'pending');

  const snap = rt.getLatestSnapshot('run-life');
  assert.ok(snap && snap.lastEventSeq > 0);
});
