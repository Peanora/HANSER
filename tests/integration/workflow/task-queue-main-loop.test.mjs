import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { ProjectStore } from '../../../lib/core/store.mjs';
import { createWorkflowEngine } from '../../../lib/agentic/workflow-engine.mjs';
import { operateTeam } from '../../../lib/agentic/workflow/company-supervisor.mjs';
import { openTaskQueueRuntime } from '../../../lib/agentic/workflow/task-queue-runtime.mjs';
import { runSupervisorAgent } from '../../../lib/agentic/workflow/supervisor-agent.mjs';
import { diagnose } from '../../../lib/agentic/workflow/supervisor-diagnosis.mjs';
import { checkDuplicateReview } from '../../../lib/agentic/workflow/review-gate.mjs';
import { execReviewNode } from '../../../lib/agentic/workflow/brownfield-nodes/review.mjs';
import { normalizeSpanUsage } from '../../../lib/agentic/workflow/supervisor-telemetry.mjs';
import { assertNoModelPolicyOverrides } from '../../../lib/agentic/workflow/typed-plan.mjs';

const card = (id, owner, dependsOn = [], extra = {}) => ({
  id,
  owner,
  title: id,
  writePaths: [`${id}.mjs`],
  dependsOn,
  ...extra,
});

async function createTempDir(t, prefix) {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  return dir;
}

async function createSampleGitRepo(root) {
  const repoDir = path.join(root, 'repo');
  await mkdir(repoDir, { recursive: true });
  const git = (...args) => execFileSync('git', args, { cwd: repoDir, encoding: 'utf8', windowsHide: true }).trim();
  git('init', '-b', 'main');
  git('config', 'user.name', 'Test User');
  git('config', 'user.email', 'test@local.invalid');
  await writeFile(path.join(repoDir, 'package.json'), JSON.stringify({
    name: 'tq-main-loop',
    version: '1.0.0',
    type: 'module',
    scripts: { test: 'node --test app.test.mjs' },
  }, null, 2));
  await writeFile(path.join(repoDir, 'app.mjs'), 'export const add = (a, b) => a + b;\n');
  await writeFile(
    path.join(repoDir, 'app.test.mjs'),
    'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { add } from "./app.mjs";\ntest("add", () => assert.equal(add(1, 2), 3));\n',
  );
  git('add', '-A');
  git('commit', '-m', 'chore: baseline');
  return { repoDir, head: git('rev-parse', 'HEAD') };
}

function makeBaseTeamIo({ tasks, runtime, runId, mode = 'enforced', width = 2, run, extra = {} }) {
  const state = { workers: [], receipts: [], fallbackIds: [], completedTaskIds: new Set() };
  return {
    tasks,
    state,
    width,
    runId,
    taskQueueRuntime: runtime,
    taskQueueMode: mode,
    leaseMs: 400,
    heartbeatIntervalMs: 60,
    resourcePollMs: 15,
    select: xs => xs.slice(0, width),
    conflict: () => false,
    dispatch() {},
    save() {},
    cleanup() {},
    summary: w => w,
    merge: async () => [],
    head: async () => 'head-sha',
    run,
    ...extra,
  };
}

test('operateTeam mirrors task creation, dispatch, lease/heartbeat, verification, and completion to SQLite runtime', async t => {
  const root = await createTempDir(t, 'tq-dispatch-');
  const runtime = openTaskQueueRuntime(path.join(root, 'task-queue.sqlite'));
  t.after(() => runtime.close());
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }));

  const runId = 'run-dispatch-1';
  const tasks = [card('A', 'dev1'), card('B', 'dev2'), card('C', 'dev1', ['A'])];
  let bHeartbeatsObserved = false;

  const io = makeBaseTeamIo({
    tasks,
    runtime,
    runId,
    mode: 'enforced',
    width: 2,
    run: async task => {
      if (task.id === 'B') {
        const before = runtime.getTask(runId, 'B');
        assert.equal(before.status, 'running');
        assert.ok(before.fencingToken >= 1);
        await delay(150);
        const after = runtime.getTask(runId, 'B');
        bHeartbeatsObserved = after.heartbeatAt > before.heartbeatAt;
      }
      return { taskId: task.id, status: 'passed', commitSha: `sha-${task.id}`, filesModified: task.writePaths, receipts: [] };
    },
  });

  const failure = await operateTeam(io);
  assert.equal(failure, null);
  assert.equal(bHeartbeatsObserved, true, 'heartbeat timer should renew SQLite lease during active work');
  const persisted = runtime.listTasks(runId);
  assert.deepEqual(persisted.map(row => [row.taskId, row.status]).sort(), [['A', 'completed'], ['B', 'completed'], ['C', 'completed']]);
  assert.deepEqual(runtime.listActiveLocks(), []);
  const eventTypes = new Set(runtime.listEvents(runId).map(e => e.eventType));
  for (const expected of ['tasks_synced', 'task_leased', 'task_started', 'task_verifying', 'task_completed']) {
    assert.ok(eventTypes.has(expected), `missing runtime event ${expected}`);
  }
  assert.ok(runtime.getLatestSnapshot(runId)?.lastEventSeq > 0);
});

test('operateTeam isolates local failures in SQLite and supports dynamic split recovery with unblocking', async t => {
  const root = await createTempDir(t, 'tq-isolation-');
  const runtime = openTaskQueueRuntime(path.join(root, 'task-queue.sqlite'));
  t.after(() => runtime.close());
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }));

  // 1) Local failure isolation: A fails (held) -> C blocked; independent B -> D both complete.
  const runIso = 'run-isolation';
  const executed = [];
  const isoRes = await operateTeam(makeBaseTeamIo({
    tasks: [card('A', 'dev1'), card('C', 'dev1', ['A']), card('B', 'dev2'), card('D', 'dev2', ['B'])],
    runtime,
    runId: runIso,
    mode: 'enforced',
    width: 2,
    run: async task => {
      executed.push(task.id);
      if (task.id === 'A') return { taskId: 'A', status: 'failed', error: 'AssertionError: A broken', receipts: [] };
      return { taskId: task.id, status: 'passed', commitSha: `sha-${task.id}`, filesModified: task.writePaths, receipts: [] };
    },
    extra: { supervise: async () => ({ action: 'hold', reason: 'isolated failure in A' }) },
  }));
  assert.deepEqual(isoRes.failed, ['A']);
  assert.equal(executed.includes('C'), false, 'dependent C must never be dispatched after A fails');
  assert.equal(runtime.getTask(runIso, 'A').status, 'failed');
  assert.equal(runtime.getTask(runIso, 'C').status, 'blocked');
  assert.equal(runtime.getTask(runIso, 'B').status, 'completed');
  assert.equal(runtime.getTask(runIso, 'D').status, 'completed');
  assert.deepEqual(runtime.listActiveLocks(), []);

  // 2) Dynamic split recovery unblocks C once A.part1 and A succeed.
  const runSplit = 'run-split';
  const splitOrder = [];
  let aAttempts = 0;
  const splitRes = await operateTeam(makeBaseTeamIo({
    tasks: [card('A', 'dev1', [], { writePaths: ['a.mjs', 'helper.mjs'] }), card('C', 'qa', ['A'])],
    runtime,
    runId: runSplit,
    mode: 'enforced',
    width: 2,
    run: async task => {
      splitOrder.push(task.id);
      if (task.id === 'A' && ++aAttempts === 1) {
        return { taskId: 'A', status: 'failed', error: 'split required', receipts: [] };
      }
      return { taskId: task.id, status: 'passed', commitSha: `sha-${task.id}`, filesModified: task.writePaths, receipts: [] };
    },
    extra: { supervise: async () => ({ action: 'split', path: 'helper.mjs', owner: 'qa', title: 'helper', reason: 'extract helper' }) },
  }));
  assert.equal(splitRes, null);
  assert.deepEqual(splitOrder, ['A', 'A.part1', 'A', 'C']);
  assert.equal(runtime.getTask(runSplit, 'A.part1').status, 'completed');
  assert.equal(runtime.getTask(runSplit, 'A').status, 'completed');
  assert.equal(runtime.getTask(runSplit, 'C').status, 'completed');
  const splitEvents = runtime.listEvents(runSplit).map(e => e.eventType);
  assert.ok(splitEvents.includes('task_graph_reconciled'));
  assert.ok(splitEvents.includes('task_unblocked'));
  assert.deepEqual(runtime.listActiveLocks(), []);
});

test('unity_exclusive resource class enforces mutual exclusion intra-run and cross-run in enforced mode, and logs contention in shadow mode', async t => {
  const root = await createTempDir(t, 'tq-unity-');
  const runtime = openTaskQueueRuntime(path.join(root, 'task-queue.sqlite'));
  t.after(() => runtime.close());
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }));

  // 1) Intra-run Unity mutual exclusion (width=2, enforced)
  let inFlight = 0;
  let maxInFlight = 0;
  const seenLocks = [];
  const intraRunId = 'run-unity-intra';
  const intraFail = await operateTeam(makeBaseTeamIo({
    tasks: [
      card('U1', 'unity1', [], { writePaths: ['Assets/Scripts/A.cs'] }),
      card('U2', 'unity2', [], { writePaths: ['Assets/Scripts/B.cs'] }),
    ],
    runtime,
    runId: intraRunId,
    mode: 'enforced',
    width: 2,
    run: async task => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      seenLocks.push(...runtime.listActiveLocks());
      await delay(50);
      inFlight -= 1;
      return { taskId: task.id, status: 'passed', commitSha: `sha-${task.id}`, filesModified: task.writePaths, receipts: [] };
    },
    extra: { repositoryProfile: { engine: 'unity' } },
  }));
  assert.equal(intraFail, null);
  assert.equal(maxInFlight, 1, 'unity_exclusive must cap concurrent active Unity tasks at 1');
  assert.ok(seenLocks.some(l => l.resource_class === 'unity_exclusive' && l.slot_index === 0));
  assert.ok(runtime.listEvents(intraRunId).some(e => e.eventType === 'dispatch_deferred' && e.payload.resourceClass === 'unity_exclusive'));
  assert.deepEqual(runtime.listActiveLocks(), []);

  // 2) Cross-run Unity mutual exclusion sharing the same SQLite DB
  let crossInFlight = 0;
  let crossMax = 0;
  const makeCrossRun = (runId, id) => operateTeam(makeBaseTeamIo({
    tasks: [card(id, 'unity', [], { writePaths: [`Assets/Scripts/${id}.cs`], unityExclusive: true })],
    runtime,
    runId,
    mode: 'enforced',
    width: 1,
    run: async task => {
      crossInFlight += 1;
      crossMax = Math.max(crossMax, crossInFlight);
      await delay(60);
      crossInFlight -= 1;
      return { taskId: task.id, status: 'passed', commitSha: `sha-${task.id}`, filesModified: task.writePaths, receipts: [] };
    },
  }));
  const [r1, r2] = await Promise.all([makeCrossRun('run-unity-x1', 'X1'), makeCrossRun('run-unity-x2', 'X2')]);
  assert.equal(r1, null);
  assert.equal(r2, null);
  assert.equal(crossMax, 1, 'unity_exclusive lock must serialize concurrent runs sharing SQLite runtime');
  assert.deepEqual(runtime.listActiveLocks(), []);

  // 3) Shadow mode preserves legacy concurrency without crashing and records contention
  let shadowInFlight = 0;
  let shadowMax = 0;
  const shadowRunId = 'run-unity-shadow';
  const shadowFail = await operateTeam(makeBaseTeamIo({
    tasks: [
      card('S1', 'unity1', [], { writePaths: ['Assets/Scripts/S1.cs'] }),
      card('S2', 'unity2', [], { writePaths: ['Assets/Scripts/S2.cs'] }),
    ],
    runtime,
    runId: shadowRunId,
    mode: 'shadow',
    width: 2,
    run: async task => {
      shadowInFlight += 1;
      shadowMax = Math.max(shadowMax, shadowInFlight);
      await delay(50);
      shadowInFlight -= 1;
      return { taskId: task.id, status: 'passed', commitSha: `sha-${task.id}`, filesModified: task.writePaths, receipts: [] };
    },
    extra: { repositoryProfile: { engine: 'unity' } },
  }));
  assert.equal(shadowFail, null);
  assert.equal(shadowMax, 2, 'shadow mode must not alter legacy parallel scheduling behavior');
  assert.ok(runtime.listEvents(shadowRunId).some(e => e.eventType === 'shadow_lock_contention'));
  assert.deepEqual(runtime.listActiveLocks(), []);
});

function buildMinimalBrownfieldGraph(projectId, repoDir, head) {
  return {
    executionMode: 'brownfield',
    projectId,
    targetRepoPath: repoDir,
    sourceCommit: head,
    maxReworkRounds: 1,
    nodes: [
      { id: 'intake', kind: 'stage', title: '需求锁定', enabled: true, dependsOn: [] },
      { id: 'meeting', kind: 'stage', title: '会议', enabled: false, dependsOn: ['intake'] },
      { id: 'spec', kind: 'stage', title: '规格', enabled: false, dependsOn: ['intake'] },
      { id: 'planning', kind: 'stage', title: '规划', enabled: true, dependsOn: ['intake'] },
      { id: 'design_review', kind: 'stage', title: '设计评审', enabled: false, dependsOn: ['planning'] },
      { id: 'coding', kind: 'stage', title: '编码', enabled: true, dependsOn: ['planning'] },
      { id: 'api_test', kind: 'stage', title: '测试', enabled: true, dependsOn: ['coding'] },
      { id: 'e2e_test', kind: 'stage', title: 'E2E', enabled: false, dependsOn: ['api_test'] },
      { id: 'review', kind: 'stage', title: '审查', enabled: true, dependsOn: ['api_test'] },
      { id: 'release', kind: 'stage', title: '发布', enabled: true, dependsOn: ['review'] },
    ],
  };
}

function makeStubBrownfieldLlm({ onPlanning, onCoding }) {
  return () => ({
    async chat({ purpose, signal }) {
      const receipt = { role: 'engineering', purpose, model: 'stub-tq', inputTokens: 20, outputTokens: 15, usageKnown: true, durationMs: 2 };
      if (purpose.startsWith('pm_')) {
        if (onPlanning) await onPlanning(signal);
        return {
          content: JSON.stringify({
            architecture: { summary: 'minimal' },
            tasks: [{ id: 'TASK-01', title: 'update app', dependsOn: [], requirementIds: ['REQ-001'], writePaths: ['app.mjs'], acceptance: ['pass tests'] }],
          }),
          receipt,
        };
      }
      if (onCoding) await onCoding(signal);
      throw Object.assign(new Error('stop_at_coding_stub'), { code: 'model_configuration' });
    },
  });
}

test('brownfield main loop integrates SQLite runtime for pause/resume, cancel (stopRun), and restart recovery', async t => {
  const root = await createTempDir(t, 'tq-bf-loop-');
  const dataDir = path.join(root, 'data');
  const worktreesRoot = path.join(root, 'worktrees');
  const dbPath = path.join(dataDir, 'task-queue.sqlite');
  const { repoDir, head } = await createSampleGitRepo(root);

  const store = await new ProjectStore(dataDir).init();
  const runtime = openTaskQueueRuntime(dbPath);
  const project = await store.create({ name: 'tq-loop', source: { filename: 'req.md', content: 'Update app.mjs add function.' } });
  const graph = buildMinimalBrownfieldGraph(project.id, repoDir, head);
  store.saveWorkflowDraft(project.id, graph);

  // 1) Pause and Resume
  const planningEntered = Promise.withResolvers();
  const allowPlanningExit = Promise.withResolvers();
  let codingEnteredCount = 0;
  const engine1 = createWorkflowEngine({
    store,
    worktreesRoot,
    taskQueueRuntime: runtime,
    taskQueueMode: 'enforced',
    resolveLlm: makeStubBrownfieldLlm({
      onPlanning: async () => { planningEntered.resolve(); await allowPlanningExit.promise; },
      onCoding: async () => { codingEnteredCount += 1; },
    }),
  });
  t.after(async () => {
    await engine1.shutdown();
    runtime.close();
    store.close();
  });

  const runPause = await engine1.startBrownfieldRun(project.id, { targetRepoPath: repoDir, sourceCommit: head, taskQueueMode: 'enforced' });
  await planningEntered.promise;
  await engine1.pauseRun(project.id, runPause.id);
  allowPlanningExit.resolve();
  for (let i = 0; i < 60; i += 1) {
    const snap = store.getRun(project.id, runPause.id).run;
    if (snap.status === 'paused' && !engine1.canStopRun(runPause.id)) break;
    await delay(25);
  }
  assert.equal(store.getRun(project.id, runPause.id).run.status, 'paused');
  assert.equal(codingEnteredCount, 0);
  assert.ok(runtime.listEvents(runPause.id).some(e => e.eventType === 'run_paused'));
  assert.equal(runtime.getTask(runPause.id, 'stage:coding').status, 'paused');
  assert.deepEqual(runtime.listActiveLocks(), []);

  await engine1.resumeRun(project.id, runPause.id, { awaitCompletion: true });
  assert.equal(codingEnteredCount, 1, 'resumed run should proceed into coding stage');
  assert.ok(runtime.listEvents(runPause.id).some(e => e.eventType === 'run_resumed'));

  // 2) Explicit cancel via stopRun
  const stopEntered = Promise.withResolvers();
  const engineStop = createWorkflowEngine({
    store,
    worktreesRoot,
    taskQueueRuntime: runtime,
    taskQueueMode: 'enforced',
    resolveLlm: makeStubBrownfieldLlm({
      onPlanning: async signal => {
        stopEntered.resolve();
        await delay(5000, undefined, { signal });
      },
    }),
  });
  t.after(() => engineStop.shutdown());
  const runStop = await engineStop.startBrownfieldRun(project.id, { targetRepoPath: repoDir, sourceCommit: head, taskQueueMode: 'enforced' });
  await stopEntered.promise;
  await engineStop.stopRun(project.id, runStop.id);
  await engineStop.shutdown();
  assert.equal(store.getRun(project.id, runStop.id).run.status, 'stopped');
  assert.ok(runtime.listEvents(runStop.id).some(e => e.eventType === 'run_cancelled'));
  assert.equal(runtime.getTask(runStop.id, 'stage:planning').status, 'cancelled');
  assert.deepEqual(runtime.listActiveLocks(), []);

  // 3) Crash / server_shutdown and controller restart recovery across reopened SQLite DB
  const crashEntered = Promise.withResolvers();
  const engineCrash = createWorkflowEngine({
    store,
    worktreesRoot,
    taskQueueRuntime: runtime,
    taskQueueMode: 'enforced',
    resolveLlm: makeStubBrownfieldLlm({
      onPlanning: async signal => {
        crashEntered.resolve();
        await delay(5000, undefined, { signal });
      },
    }),
  });
  t.after(() => engineCrash.shutdown());
  const runCrash = await engineCrash.startBrownfieldRun(project.id, { targetRepoPath: repoDir, sourceCommit: head, taskQueueMode: 'enforced' });
  await crashEntered.promise;
  await engineCrash.shutdown();
  assert.equal(store.getRun(project.id, runCrash.id).run.status, 'interrupted_recoverable');
  assert.equal(runtime.getTask(runCrash.id, 'stage:planning').status, 'running', 'server_shutdown must preserve active lease for restart recovery');

  // Reopen fresh store + SQLite task-queue runtime to verify real restart recovery
  await store.flush();
  runtime.close();
  store.close();
  const store2 = await new ProjectStore(dataDir).init();
  const runtime2 = openTaskQueueRuntime(dbPath);
  t.after(() => {
    runtime2.close();
    store2.close();
  });
  let recoveredCodingRuns = 0;
  const engineRestarted = createWorkflowEngine({
    store: store2,
    worktreesRoot,
    taskQueueRuntime: runtime2,
    taskQueueMode: 'enforced',
    resolveLlm: makeStubBrownfieldLlm({
      onCoding: async () => { recoveredCodingRuns += 1; },
    }),
  });
  t.after(() => engineRestarted.shutdown());
  await engineRestarted.resumeRun(project.id, runCrash.id, { awaitCompletion: true });
  assert.equal(recoveredCodingRuns, 1);
  assert.ok(runtime2.listEvents(runCrash.id).some(e => e.eventType === 'lease_reclaimed' && e.taskId === 'stage:planning'));
  assert.deepEqual(runtime2.listActiveLocks(), []);
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }));
});

test('M0/M1 audit: closes snake_case forbidden overrides, TypedPlan fact_ids validation, pre-review gate telemetry, and unknown usage', async () => {
  // 1) Snake_case and array-wrapped forbidden fields are rejected
  for (const payload of [
    { action: 'repair', reason: 'override', max_retries: 99 },
    { action: 'repair', reason: 'override', skip_review: true },
    { action: 'repair', reason: 'override', bypass_gate: true },
    { action: 'repair', reason: 'override', allowed_write_paths: ['*'] },
    { action: 'repair', reason: 'override', nested: [{ rollback_script: 'git reset --hard' }] },
    [{ confidence_score: 0.99 }],
  ]) {
    assert.throws(() => assertNoModelPolicyOverrides(payload), err => err.code === 'contract_violation');
  }

  // 2) runSupervisorAgent validates explicit TypedPlan & fact_ids against grounded ContextBundle + query_facts
  const commit = 'a'.repeat(40);
  const baseCtx = () => ({
    runId: 'run-audit-1',
    projectId: 'proj-audit-1',
    state: {
      brownfield: { headCommitSha: commit },
      supervisorFacts: [{ kind: 'defect', factId: 'DEF-001', runId: 'run-audit-1', gitCommit: commit, status: 'active', payload: { summary: 'real defect' } }],
    },
    ac: new AbortController(),
    tracer: { log() {} },
  });

  await assert.rejects(
    runSupervisorAgent(baseCtx(), {
      llm: { chat: async () => ({ content: JSON.stringify({ action: 'repair', reason: 'hallucinated', fact_ids: ['FAKE-999'] }) }) },
      revision: { commit },
    }),
    err => err.code === 'contract_violation',
  );

  let qTurn = 0;
  const ctxWithQuery = baseCtx();
  ctxWithQuery.state.supervisorFacts.push({
    kind: 'gate', factId: 'GATE-EXTRA', runId: 'run-audit-1', gitCommit: commit, status: 'active', payload: { summary: 'extra gate' },
  });
  const okPlan = await runSupervisorAgent(ctxWithQuery, {
    llm: {
      chat: async () => {
        qTurn += 1;
        if (qTurn === 1) return { content: JSON.stringify({ tools: [{ name: 'query_facts', ids: ['GATE-EXTRA'] }] }) };
        return {
          content: JSON.stringify({
            action: 'repair',
            reason: 'grounded in fact',
            typedPlan: {
              action: 'repair',
              target: { nodeId: 'coding' },
              fact_ids: ['GATE-EXTRA'],
              preconditions: ['defect confirmed'],
              success_checks: ['tests pass'],
              reason: 'grounded in fact',
            },
          }),
        };
      },
    },
    revision: { commit },
  });
  assert.equal(okPlan.typedPlan.action, 'repair');
  assert.deepEqual(okPlan.typedPlan.fact_ids, ['GATE-EXTRA']);
  assert.equal(okPlan.typedPlan.budget.owner, 'platform');

  // 3) supervisor-diagnosis rejects forbidden overrides even on intermediate inspect / consult / advise
  const diagCtx = { state: { brownfield: { headCommitSha: commit } }, ac: new AbortController(), tracer: { log() {} } };
  await assert.rejects(
    diagnose(diagCtx, [{ id: 'T1', owner: 'dev', writePaths: ['a.mjs'] }], 'failed', async () => ({ action: 'inspect', paths: ['a.mjs'], max_retries: 99 })),
    err => err.code === 'contract_violation',
  );

  // 4) Pre-review gate prerequisite failures record telemetry + gate fact and skip LLM review; duplicate review fallback checks state.review
  let reviewLlmCalls = 0;
  const revCtx = {
    runId: 'run-rev-1',
    projectId: 'proj-rev-1',
    run: { executionMode: 'brownfield' },
    graph: { nodes: [{ id: 'api_test', enabled: true }, { id: 'review', enabled: true }] },
    requirements: 'req',
    state: { brownfield: { headCommitSha: commit, blockedMilestone: 'M1', diff: { changedFiles: ['a.mjs'] } } },
    ac: new AbortController(),
    receipts: [],
    tracer: { snapshot: () => ({}), log() {}, finishNode() {}, registerArtifact() {} },
    resolveLlm: () => ({ chat: async () => { reviewLlmCalls += 1; return { content: '{}' }; } }),
  };
  await assert.rejects(execReviewNode(revCtx), /M1/);
  assert.equal(reviewLlmCalls, 0);
  assert.ok(revCtx.state.supervisorSpans.some(s => s.phase === 'review_gate' && s.status === 'failed'));
  assert.ok(revCtx.state.supervisorFacts.some(f => f.kind === 'gate' && f.factId.startsWith('GATE-REVIEW-PRE-')));

  const dup = checkDuplicateReview(
    { review: { complete: true, candidateCommit: commit, gateReportHash: 'h123', verdict: 'pass' } },
    { headCommit: commit, gateReportHash: 'h123' },
  );
  assert.equal(dup.duplicate, true);

  // 5) Telemetry never turns unknown usage (including cached_tokens: 0) into 0
  const unknownUsage = normalizeSpanUsage({ inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, usageKnown: false }, { isModelSpan: true });
  assert.equal(unknownUsage.input_tokens, null);
  assert.equal(unknownUsage.output_tokens, null);
  assert.equal(unknownUsage.cached_tokens, null);
  assert.equal(unknownUsage.unknown_reason, 'provider_omitted_usage');
});
