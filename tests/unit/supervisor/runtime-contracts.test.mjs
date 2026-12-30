import assert from 'node:assert/strict';
import test from 'node:test';
import {
  RUNTIME_CONTRACT_VERSION,
  validateBehaviorCheckpoint,
  validateEvidenceFrame,
  validateHandoffContract,
  validateSupervisorDecision,
  validateTaskContract,
  validateTaskContractSet,
  validateWorkflowDefinition,
} from '../../../lib/agentic/workflow/contracts/index.mjs';
import { attachPlatformPlanEnvelope } from '../../../lib/agentic/workflow/typed-plan.mjs';

const HEAD = 'a'.repeat(40);

test('WorkflowDefinition normalizes nodes and rejects a cyclic dependency graph', () => {
  const workflow = validateWorkflowDefinition({
    workflowId: 'wf-runtime-1',
    title: 'runtime contract smoke',
    maxWorkers: 2,
    nodes: [
      { id: 'intake', writePaths: ['docs/'], requirementIds: ['REQ-1'] },
      { id: 'verify', dependsOn: ['intake'], writePaths: [], requirementIds: ['REQ-1'] },
    ],
  });
  assert.equal(workflow.schemaVersion, RUNTIME_CONTRACT_VERSION);
  assert.equal(workflow.nodes[1].dependsOn[0], 'intake');
  assert.match(workflow.definitionHash, /^[a-f0-9]{64}$/u);
  assert.throws(() => validateWorkflowDefinition({
    id: 'wf-cycle',
    nodes: [{ id: 'a', dependsOn: ['b'] }, { id: 'b', dependsOn: ['a'] }],
  }), /存在环/iu);
});

test('TaskContract binds ownership, write scope and acceptance criteria', () => {
  const task = validateTaskContract({
    id: 'TASK-001',
    title: 'implement protocol boundary',
    owner: 'coding-agent',
    writePaths: ['lib/agentic/workflow/'],
    requirementIds: ['REQ-1'],
    acceptance: ['unit test passes'],
    baseCommit: HEAD,
  });
  assert.equal(task.baseCommit, HEAD);
  assert.equal(task.status, 'pending');
  assert.throws(() => validateTaskContract({
    id: 'TASK-002', title: 'missing acceptance', owner: 'coding-agent', writePaths: ['src/'], acceptance: [],
  }), /acceptance/iu);
});

test('TaskContractSet rejects ambiguous shared writers unless serial handoff is explicit', () => {
  const tasks = [
    { id: 'TASK-A', title: 'A', owner: 'alice', writePaths: ['src/shared.mjs'], acceptance: ['A passes'] },
    { id: 'TASK-B', title: 'B', owner: 'bob', writePaths: ['src/shared.mjs'], acceptance: ['B passes'] },
  ];
  assert.throws(() => validateTaskContractSet(tasks), /多个主负责人/iu);
  const serial = validateTaskContractSet(tasks, { sharedWritePolicy: 'serial_handoff' });
  assert.equal(serial.ownership['src/shared.mjs'].owner, 'alice');
  assert.equal(serial.conflicts.length, 1);
});

test('HandoffContract requires a traceable task, fact or evidence reference', () => {
  const handoff = validateHandoffContract({
    id: 'handoff-1', runId: 'run-1', from: 'planning', to: 'coding', commit: HEAD,
    taskIds: ['TASK-001'], acceptance: ['tests pass'], createdAt: '2026-01-01T00:00:00Z',
  });
  assert.equal(handoff.createdAt, '2026-01-01T00:00:00.000Z');
  assert.deepEqual(handoff.taskIds, ['TASK-001']);
  assert.throws(() => validateHandoffContract({ from: 'planning', to: 'coding' }), /至少需要一个/iu);
});

test('EvidenceFrame and BehaviorCheckpoint preserve execution truth', () => {
  const evidence = validateEvidenceFrame({
    id: 'evidence-1', kind: 'unit_test', status: 'verified', commit: HEAD,
    taskIds: ['TASK-001'], summary: 'unit suite passed', observedAt: '2026-01-01T00:00:00Z',
  });
  assert.match(evidence.evidenceHash, /^[a-f0-9]{64}$/u);
  const checkpoint = validateBehaviorCheckpoint({
    id: 'checkpoint-1', behaviorId: 'browser:home', status: 'passed', actualExecuted: true,
    commit: HEAD, evidenceIds: [evidence.evidenceId], summary: 'browser assertion passed',
  });
  assert.equal(checkpoint.actualExecuted, true);
  assert.throws(() => validateBehaviorCheckpoint({
    id: 'checkpoint-2', behaviorId: 'browser:home', status: 'passed', actualExecuted: false,
  }), /实际执行后/iu);
});

test('SupervisorDecision rejects unknown actions and typed plan calls use the shared contract', () => {
  assert.throws(() => validateSupervisorDecision({ action: 'invented', reason: 'x' }), /不受支持/iu);
  const plan = attachPlatformPlanEnvelope({
    typedPlan: {
      action: 'review', target: { nodeId: 'review' }, fact_ids: ['FACT-1'],
      preconditions: ['candidate exists'], success_checks: ['review receipt exists'], reason: 'verify evidence',
    },
  }, { strict: true, knownFactIds: ['FACT-1'], commit: HEAD, repoPath: 'E:/repo' });
  assert.equal(plan.contractType, 'SupervisorDecision');
  assert.equal(plan.contractVersion, RUNTIME_CONTRACT_VERSION);
  assert.deepEqual(plan.fact_ids, ['FACT-1']);
});
