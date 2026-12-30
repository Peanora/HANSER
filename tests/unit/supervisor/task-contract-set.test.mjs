import assert from 'node:assert/strict';
import test from 'node:test';
import { buildTaskContractSet, operateTeam } from '../../../lib/agentic/workflow/company-supervisor.mjs';

test('TaskContractSet records a primary owner and serial handoff for a shared file', () => {
  const contractSet = buildTaskContractSet([
    { id: 'TASK-A', owner: 'Ada', writePaths: ['src/shared.mjs'] },
    { id: 'TASK-B', owner: 'Bob', writePaths: ['SRC/SHARED.MJS'] },
  ]);
  assert.equal(contractSet.files['src/shared.mjs'].primaryTaskId, 'TASK-A');
  assert.equal(contractSet.files['src/shared.mjs'].primaryOwner, 'Ada');
  assert.equal(contractSet.files['src/shared.mjs'].handoffRequired, true);
  assert.deepEqual(contractSet.conflicts[0], {
    code: 'shared_write_path',
    path: 'src/shared.mjs',
    primaryTaskId: 'TASK-A',
    primaryOwner: 'Ada',
    contenderTaskIds: ['TASK-B'],
    contenderOwners: ['Bob'],
    resolution: 'serial_handoff',
    reason: '共享文件 src/shared.mjs 由 TASK-A（Ada）先写入，后续任务必须串行交接。',
  });
});

test('operateTeam serializes shared-file cards and publishes the conflict to state', async () => {
  const state = { workers: [], receipts: [], fallbackIds: [], completedTaskIds: new Set() };
  let inFlight = 0;
  let maxInFlight = 0;
  const starts = [];
  let recalledConflicts = null;
  const tasks = [
    { id: 'TASK-A', owner: 'Ada', writePaths: ['src/shared.mjs'], dependsOn: [] },
    { id: 'TASK-B', owner: 'Bob', writePaths: ['src/shared.mjs'], dependsOn: [] },
  ];
  const result = await operateTeam({
    state, tasks, width: 2,
    select: rows => rows,
    conflict: () => false,
    dispatch() {}, save() {}, cleanup() {}, summary: worker => worker,
    merge: async () => [], head: async () => 'candidate',
    run: async task => {
      starts.push(task.id);
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise(resolve => setTimeout(resolve, 10));
      inFlight -= 1;
      return {
        taskId: task.id,
        status: task.id === 'TASK-A' ? 'failed' : 'passed',
        commitSha: 'candidate', filesModified: task.writePaths, receipts: [],
        ...(task.id === 'TASK-A' ? { error: 'shared writer probe' } : {}),
      };
    },
    supervise: async input => {
      recalledConflicts = input.sharedWriteConflicts;
      return { action: 'hold', reason: 'shared write path requires serial handoff' };
    },
  });
  assert.deepEqual(result.failed, ['TASK-A']);
  assert.deepEqual(starts, ['TASK-A', 'TASK-B']);
  assert.equal(maxInFlight, 1, 'shared file cards must use a serial handoff');
  assert.equal(state.writeOwnership.files['src/shared.mjs'].primaryOwner, 'Ada');
  assert.equal(state.sharedWriteConflicts[0].resolution, 'serial_handoff');
  assert.equal(state.taskContractSet.tasks[1].taskId, 'TASK-B');
  assert.deepEqual(recalledConflicts, state.sharedWriteConflicts);
});
