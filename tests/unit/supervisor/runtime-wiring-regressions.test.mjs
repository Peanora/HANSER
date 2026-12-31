import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { buildHandoffContract } from '../../../lib/agentic/context.mjs';
import { compactRunForWire } from '../../../lib/core/run-projection.mjs';
import { validateWorkflowGraph } from '../../../lib/agentic/workflow-validator.mjs';
import { makeEvidenceScope, recordNodeEvidence, fingerprint } from '../../../lib/agentic/workflow/node-evidence.mjs';
import { evaluatePreReviewGate } from '../../../lib/agentic/workflow/review-gate.mjs';
import { buildSupervisorContextBundle } from '../../../lib/agentic/workflow/supervisor-context.mjs';
import { createTeamTaskQueueAdapter } from '../../../lib/agentic/workflow/task-queue-adapter.mjs';
import { openTaskQueueRuntime } from '../../../lib/agentic/workflow/task-queue-runtime.mjs';
import { appendWorkflowEvent, verifyWorkflowEventChain } from '../../../lib/agentic/workflow/workflow-event-log.mjs';
import { handleBrownfieldRunError } from '../../../lib/agentic/workflow/brownfield-runner/state.mjs';

const HEAD = 'a'.repeat(40);
const OTHER_HEAD = 'b'.repeat(40);

test('WorkflowDefinition is enforced at the real graph validation boundary', () => {
  const result = validateWorkflowGraph({
    executionMode: 'brownfield',
    targetRepoPath: 'E:/repo',
    maxReworkRounds: 3,
    nodes: [{ id: 'bad node id', title: 'bad', dependsOn: [], writePaths: [] }],
  });
  assert.equal(result.valid, false);
  assert.ok(result.issues.some(issue => /WorkflowDefinition.*非法标识符/iu.test(issue.message)));
});

test('handoff receipts carry the versioned contract while preserving legacy fields', () => {
  const handoff = buildHandoffContract({
    fromNode: 'planning',
    toNode: 'coding',
    summary: '交接任务计划',
    artifactHashes: { 'tasks.json': HEAD },
    keyDecisions: ['TASK-001 write scope locked'],
    constraints: ['只读候选版本'],
  });
  assert.equal(handoff.schemaVersion, 1);
  assert.deepEqual(handoff.taskIds, ['planning']);
  assert.deepEqual(handoff.evidenceIds, []);
  assert.equal(handoff.fromNode, 'planning');
  assert.equal(handoff.toNode, 'coding');
});

test('node evidence emits a validated EvidenceFrame bound to the node receipt', () => {
  const requirementsHash = fingerprint('requirements');
  const scope = makeEvidenceScope({
    runId: 'run-evidence', mode: 'greenfield', requirements: 'requirements', requirementsHash,
    graph: { nodes: [{ id: 'intake' }] },
  }, [{ id: 'intake' }]);
  const sha = requirementsHash;
  const trace = {
    nodeId: 'intake', title: '需求录入', status: 'passed', attempt: 1,
    summary: '已锁定需求', artifacts: [{ name: 'requirements.md', sha256: sha }],
  };
  const artifacts = new Map([['requirements.md', {
    name: 'requirements.md', sha256: sha, nodeId: 'intake', bytes: 14, content: 'requirements',
  }]]);
  const evidence = recordNodeEvidence(scope, trace, artifacts, {});
  assert.equal(evidence.status, 'passed');
  assert.equal(evidence.evidenceFrame.status, 'verified');
  assert.equal(evidence.evidenceFrame.taskIds[0], 'intake');
});

test('ContextBundle keeps the selector-relevant fact when the budget allows one item', () => {
  const ctx = {
    projectId: 'proj-rank', runId: 'run-rank', graph: { sourceCommit: HEAD },
    state: { brownfield: { headCommitSha: HEAD }, supervisorFacts: [
      { kind: 'defect', factId: 'BUG-TARGET', runId: 'run-rank', taskId: 'TASK-TARGET', gitCommit: HEAD, status: 'active', payload: { title: '目标面板空白', path: 'src/target.mjs' } },
      { kind: 'design', factId: 'DESIGN-BROAD', runId: 'run-rank', gitCommit: HEAD, status: 'active', payload: { title: '普通面板设计说明', path: 'src/other.mjs' } },
    ] },
  };
  const bundle = buildSupervisorContextBundle(ctx, {
    taskId: 'TASK-TARGET', files: ['src/target.mjs'], maxFacts: 1, maxChars: 5000,
  });
  assert.deepEqual(bundle.fact_ids, ['BUG-TARGET']);
  assert.ok(bundle.facts[0].relevance_score > 0);
});

function gateContext(independentTest) {
  return {
    projectId: 'proj-gate', runId: 'run-gate', graph: { sourceCommit: HEAD }, run: { baseCommitSha: HEAD },
    state: {
      repositoryProfile: { engine: 'node' },
      brownfield: {
        headCommitSha: HEAD, baseCommitSha: HEAD, diff: { changedFiles: ['calc.mjs'], patch: 'diff' },
        inspection: { existingPaths: ['calc.mjs'], techStack: 'node' },
        testResult: { ok: true, actualExecuted: true, exitCode: 0, commitSha: HEAD, treeSha: HEAD, command: 'node --test', executedAt: '2026-01-01T00:00:00.000Z' },
        ...(independentTest ? { independentTest } : {}),
      },
      supervisorFacts: [],
    },
  };
}

test('stale independent-test evidence cannot change the current review gate fingerprint', () => {
  const base = evaluatePreReviewGate(gateContext(null));
  const stale = evaluatePreReviewGate(gateContext({ ok: true, head: OTHER_HEAD, digest: 'stale' }));
  const current = evaluatePreReviewGate(gateContext({ ok: true, head: HEAD, digest: 'current' }));
  assert.equal(stale.gateReportHash, base.gateReportHash);
  assert.notEqual(current.gateReportHash, base.gateReportHash);
});

test('shadow queue contention settles the mirrored task instead of leaving it ready forever', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'hanser-shadow-wiring-'));
  const runtime = openTaskQueueRuntime(path.join(dir, 'queue.sqlite'));
  t.after(async () => {
    runtime.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 4 });
  });
  const adapter = createTeamTaskQueueAdapter({ runtime, runId: 'run-shadow', mode: 'shadow' });
  const tasks = [
    { id: 'A', owner: 'Ada', writePaths: ['src/shared.mjs'] },
    { id: 'B', owner: 'Bob', writePaths: ['src/shared.mjs'] },
  ];
  adapter.initialize(tasks);
  const first = adapter.claimForDispatch(tasks[0]);
  const second = adapter.claimForDispatch(tasks[1]);
  assert.equal(first.allowed, true);
  assert.equal(second.allowed, true);
  assert.equal(second.lease.shadow, true);
  const completed = adapter.complete(tasks[1], second.lease, { ok: true });
  assert.equal(completed.status, 'completed');
  assert.equal(runtime.getTask('run-shadow', 'B').status, 'completed');
});

test('team queue sweeps an expired lease while the controller is still alive', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'hanser-lease-sweep-'));
  const runtime = openTaskQueueRuntime(path.join(dir, 'queue.sqlite'));
  t.after(async () => {
    runtime.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 4 });
  });
  const adapter = createTeamTaskQueueAdapter({ runtime, runId: 'run-sweep', mode: 'enforced', leaseMs: 100 });
  const task = { id: 'stale', owner: 'worker', writePaths: ['src/stale.mjs'] };
  adapter.initialize([task]);
  const claimed = runtime.claimTask({ runId: 'run-sweep', taskId: 'stale', workerId: 'dead-worker', leaseMs: 100 });
  assert.equal(claimed.ok, true);
  await delay(350);
  assert.equal(runtime.getTask('run-sweep', 'stale').status, 'ready');
  adapter.stopAllHeartbeats();
});

test('recoverable 429 errors persist a paused run instead of converting it to failed', async () => {
  const stored = {
    id: 'run-quota', projectId: 'proj-quota', status: 'running', currentNodeId: 'coding',
    brownfieldState: {}, nodeTraces: {}, artifacts: [], automaticDelivery: {},
  };
  const events = [];
  const engine = {
    store: {
      listNodeAttempts: () => [],
      getRun: () => ({ run: stored }),
    },
    persistRun: async (_projectId, _runId, mutate) => mutate(stored),
    emitSse: event => events.push(event),
  };
  const tracer = { snapshot: () => ({}), listArtifacts: () => [], registerArtifact() {} };
  const error = Object.assign(new Error('429 retry later'), {
    code: 'quota_rate_limit', failureClass: 'quota_rate_limit', retryAfterMs: 120,
  });
  const run = await handleBrownfieldRunError(engine, 'proj-quota', 'run-quota', tracer, error);
  assert.equal(run.status, 'paused');
  assert.equal(run.automaticDelivery.status, 'paused');
  assert.equal(run.pauseReason, 'quota_rate_limit');
  assert.ok(run.brownfieldState.rateLimitBackoff.blockedUntilMs > Date.now() - 1000);
  assert.equal(events.at(-1).data.status, 'paused');
});

test('workflow event state summary is tamper-evident and wire projection omits raw histories', async () => {
  const run = {
    id: 'run-events', status: 'running', currentNodeId: 'coding',
    taskStatuses: Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`T-${i}`, { status: 'ready', detail: 'omit' }])),
  };
  appendWorkflowEvent(run, { at: '2026-01-01T00:00:00.000Z' });
  assert.equal(Object.keys(run.workflowEvents[0].stateSummary.taskStatuses).length, 64);
  run.workflowEvents[0].stateSummary.status = 'tampered';
  assert.equal(verifyWorkflowEventChain(run).reason, 'workflow_event_state_tampered');
  const compact = await compactRunForWire({ ...run, supervisorSpans: [{ span_id: 's1' }] });
  assert.equal(compact.workflowEvents, undefined);
  assert.equal(compact.supervisorSpans, undefined);
  assert.equal(compact.workflowHistory.total, 1);
  assert.equal(compact.telemetrySummary.total, 1);
});
