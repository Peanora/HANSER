import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { classifyFailure, normalizeErrorFingerprint } from './failure-policy.mjs';
import { recordSpan } from './supervisor-telemetry.mjs';
import { openTaskQueueRuntime, resourceClassForTask } from './task-queue-runtime.mjs';

export const TASK_QUEUE_MODES = Object.freeze(['off', 'shadow', 'enforced']);
export const DEFAULT_TASK_LEASE_MS = 30_000;
export const DEFAULT_RESOURCE_POLL_MS = 40;
export const DEFAULT_MAX_RESOURCE_WAIT_MS = Math.max(
  60_000,
  Number(process.env.HANSER_MAX_RESOURCE_WAIT_MS) || 15 * 60_000,
);

const STAGE_TASK_PREFIX = 'stage:';
const STAGE_UNITY_NODES = new Set(['api_test', 'release']);
const STAGE_LLM_NODES = new Set(['meeting', 'spec', 'planning', 'design_review', 'review']);

export function normalizeTaskQueueMode(raw, { strict = false } = {}) {
  if (raw === undefined || raw === null || raw === '') return null;
  const val = String(raw).trim().toLowerCase();
  if (TASK_QUEUE_MODES.includes(val)) return val;
  if (strict) throw Object.assign(new Error(`非法 taskQueueMode：${raw}（允许：off | shadow | enforced）。`), { status: 422, code: 'invalid_task_queue_mode' });
  return null;
}

export function resolveTaskQueueMode({ explicitMode = null, run = null, engine = null, hasRuntime = false } = {}) {
  const picked = normalizeTaskQueueMode(explicitMode)
    ?? normalizeTaskQueueMode(run?.taskQueueMode)
    ?? normalizeTaskQueueMode(engine?.taskQueueMode)
    ?? normalizeTaskQueueMode(process.env.HANSER_TASK_QUEUE_MODE);
  if (picked) return picked;
  return hasRuntime ? 'shadow' : 'off';
}

export function taskQueueDbPathForStore(store) {
  return store?.directory ? path.join(store.directory, 'task-queue.sqlite') : null;
}

export function stageTaskId(nodeId) {
  return `${STAGE_TASK_PREFIX}${String(nodeId || '').trim()}`;
}

function isUnityState(state = {}, repositoryProfile = null) {
  const profile = repositoryProfile || state?.repositoryProfile;
  if (profile?.engine === 'unity' || state?.unityBootstrap === true) return true;
  if (/unity/iu.test(state?.brownfield?.inspection?.techStack || '')) return true;
  return false;
}

export function stageResourceClass(nodeId, state = {}) {
  if (STAGE_UNITY_NODES.has(nodeId)) {
    return isUnityState(state) ? 'unity_exclusive' : 'worktree_integration';
  }
  if (STAGE_LLM_NODES.has(nodeId)) return 'llm_call';
  return 'readonly_diag';
}

function taskWritePathsList(task) {
  if (Array.isArray(task.repairPaths) && task.repairPaths.length) return task.repairPaths.map(String);
  return Array.isArray(task.writePaths) ? task.writePaths.map(String) : [];
}

function withDefaults(defaults, raw) {
  const out = { ...defaults };
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw)) {
    if (v !== undefined) out[k] = v;
  }
  return out;
}

function buildQueueTaskPayload(task, taskId) {
  return {
    title: String(task.title ?? taskId).slice(0, 180),
    parentId: task.parentId ?? null,
    repairBatch: task.repairBatch ?? null,
  };
}

function toQueueTaskSpec(task, options) {
  const { state, repositoryProfile, workerRounds } = withDefaults(
    { state: {}, repositoryProfile: null, workerRounds: undefined },
    options,
  );
  const resourceState = repositoryProfile ? { ...state, repositoryProfile } : state;
  const taskId = String(task.id ?? task.taskId ?? '');
  return {
    taskId,
    kind: task.repairCard || task.parentId ? 'repair' : 'planned',
    owner: String(task.owner ?? ''),
    resourceClass: resourceClassForTask(task, resourceState),
    dependsOn: Array.isArray(task.dependsOn) ? task.dependsOn.map(String) : [],
    writePaths: taskWritePathsList(task),
    maxAttempts: Number.isSafeInteger(task.maxAttempts) && task.maxAttempts > 0
      ? task.maxAttempts
      : (Number.isSafeInteger(workerRounds) && workerRounds > 0
        ? Math.max(1, workerRounds, Number(task.attempts || 0) + 2)
        : Infinity),
    payload: buildQueueTaskPayload(task, taskId),
  };
}

function createLeaseHeartbeatController(runtime, leaseMs, heartbeatIntervalMs) {
  const timers = new Map();
  const interval = Math.max(50, Number(heartbeatIntervalMs) || Math.max(250, Math.floor(leaseMs / 3)));
  const sweepInterval = Math.max(250, Math.min(5_000, Math.floor((Number(leaseMs) || DEFAULT_TASK_LEASE_MS) / 2)));
  const sweep = setInterval(() => {
    try { runtime.reclaimExpiredLeases(); } catch { /* controller shutdown or closed runtime */ }
  }, sweepInterval);
  sweep.unref?.();

  function stop(taskId) {
    const timer = timers.get(String(taskId));
    if (!timer) return;
    clearInterval(timer);
    timers.delete(String(taskId));
  }

  function start(runId, taskId, fencingToken) {
    stop(taskId);
    const timer = setInterval(() => {
      try {
        runtime.heartbeat({ runId, taskId, fencingToken, leaseMs });
      } catch {
        stop(taskId);
      }
    }, interval);
    timer.unref?.();
    timers.set(String(taskId), timer);
  }

  function stopAll() {
    for (const key of [...timers.keys()]) stop(key);
    clearInterval(sweep);
  }

  return { start, stop, stopAll };
}

function emitQueueSpan(telemetryCtx, payload) {
  if (!telemetryCtx?.state) return;
  recordSpan(telemetryCtx, payload);
}

function buildTeamFailureMeta(task, error, failureClass, errorFingerprint) {
  const cls = failureClass || classifyFailure({ error, nodeId: 'coding' }).failureClass;
  const fp = errorFingerprint || normalizeErrorFingerprint({ scope: String(task?.id || 'coding'), error }).fingerprint;
  return { failureClass: cls, errorFingerprint: fp };
}

function claimTeamTaskInMode({ runtime, runId, mode, task, workerId, leaseMs, heartbeats, telemetryCtx, contention }) {
  const res = runtime.claimTask({ runId, taskId: task.id, workerId, leaseMs });
  if (res.ok) {
    const started = runtime.startTask({ runId, taskId: task.id, fencingToken: res.task.fencingToken });
    heartbeats.start(runId, task.id, started.fencingToken);
    emitQueueSpan(telemetryCtx, {
      phase: 'task_dispatch',
      task_id: task.id,
      step_id: 'operate_team',
      status: 'running',
      resource_class: started.resourceClass,
    });
    return { allowed: true, lease: { taskId: task.id, fencingToken: started.fencingToken, resourceClass: started.resourceClass, attempt: started.attempt }, reason: null };
  }
  const info = { taskId: task.id, reason: res.reason, status: res.status, resourceClass: res.resourceClass };
  if (mode === 'enforced') {
    if (res.reason === 'resource_busy') contention.externalWaits.push(info);
    runtime.recordEvent({ runId, taskId: task.id, eventType: 'dispatch_deferred', payload: info });
    return { allowed: false, lease: null, reason: res.reason, info };
  }
  if (!['resource_busy', 'write_path_conflict'].includes(res.reason)) {
    return { allowed: false, lease: null, reason: res.reason, info };
  }
  runtime.recordEvent({ runId, taskId: task.id, eventType: 'shadow_lock_contention', payload: info });
  return {
    allowed: true,
    lease: {
      taskId: task.id,
      fencingToken: null,
      resourceClass: res.resourceClass || task.resourceClass,
      attempt: task.attempt,
      shadow: true,
    },
    reason: res.reason,
    info,
  };
}

function selectReconcileTargets(tasks, task, advice) {
  const upsert = [task];
  const requeueIds = [task.id];
  if (advice.action === 'split') {
    const part = tasks.find(t => t.id === `${task.id}.part1`);
    if (part) upsert.push(part);
  }
  if (advice.action === 'assist') {
    const selected = advice.taskIds ?? [advice.taskId];
    for (const id of selected) {
      const helper = tasks.find(t => t.id === id);
      if (helper) {
        upsert.push(helper);
        requeueIds.push(helper.id);
      }
    }
  }
  return { upsert, requeueIds: [...new Set(requeueIds)] };
}

const RESUMABLE_TERMINAL_STATES = new Set(['failed', 'cancelled', 'timed_out', 'blocked']);

function requeueResumedIncompleteTasks(runtime, runId, specs, synced, completedTaskIds) {
  const doneSet = new Set(completedTaskIds.map(String));
  const byId = new Map(synced.map(t => [t.taskId, t]));
  const requeueIds = specs
    .map(s => s.taskId)
    .filter(id => !doneSet.has(id) && RESUMABLE_TERMINAL_STATES.has(byId.get(id)?.status));
  if (!requeueIds.length) return synced;
  return runtime.reconcileTaskGraph(runId, {
    requeueTaskIds: requeueIds,
    bumpMaxAttempts: true,
    allowTerminalReset: true,
    reason: 'resume_incomplete_tasks',
  });
}

const TEAM_ADAPTER_DEFAULTS = Object.freeze({
  mode: 'shadow',
  state: {},
  repositoryProfile: null,
  workerRounds: undefined,
  leaseMs: DEFAULT_TASK_LEASE_MS,
  heartbeatIntervalMs: null,
  resourcePollMs: DEFAULT_RESOURCE_POLL_MS,
  maxResourceWaitMs: DEFAULT_MAX_RESOURCE_WAIT_MS,
  telemetryCtx: null,
});

/**
 * Team-level adapter wired into `operateTeam` (`company-supervisor.mjs`).
 * Supports explicit `shadow` (dual-write + lease/heartbeat/contention log) and
 * `enforced` (runtime-gated dispatch + resource-class mutual exclusion) modes.
 */
export function createTeamTaskQueueAdapter(rawOptions = {}) {
  const {
    runtime, runId, mode, state, repositoryProfile, workerRounds,
    leaseMs, heartbeatIntervalMs, resourcePollMs, maxResourceWaitMs, telemetryCtx,
  } = withDefaults(TEAM_ADAPTER_DEFAULTS, rawOptions);
  const resolvedMode = normalizeTaskQueueMode(mode) || 'shadow';
  if (!runtime || !runId || resolvedMode === 'off') return null;
  const heartbeats = createLeaseHeartbeatController(runtime, leaseMs, heartbeatIntervalMs);
  const contention = { externalWaits: [], waitStartedAt: 0 };
  const toSpec = task => toQueueTaskSpec(task, { state, repositoryProfile, workerRounds });

  function initialize(tasks, { completedTaskIds = [], resumed = false } = {}) {
    let recovery = null;
    if (resumed) {
      recovery = runtime.recoverAfterRestart(runId, { reclaimActive: true });
      runtime.resumeRun({ runId });
    }
    const specs = tasks.map(toSpec);
    const synced = runtime.syncTasks(runId, specs, {
      completedTaskIds,
      resetNonResumed: !resumed,
    });
    const finalTasks = resumed
      ? requeueResumedIncompleteTasks(runtime, runId, specs, synced, completedTaskIds)
      : synced;
    return { recovery, tasks: finalTasks };
  }

  function claimForDispatch(task, { workerId = `worker-${task.owner || task.id}` } = {}) {
    return claimTeamTaskInMode({ runtime, runId, mode: resolvedMode, task, workerId, leaseMs, heartbeats, telemetryCtx, contention });
  }

  function beginVerification(task, lease) {
    if (!lease) return null;
    try {
      return runtime.beginVerification({ runId, taskId: task.id, fencingToken: lease.fencingToken });
    } catch {
      return null;
    }
  }

  function complete(task, lease, result = {}) {
    heartbeats.stop(task.id);
    if (!lease) return null;
    try {
      if (lease.shadow) {
        const done = runtime.completeShadowTask?.({
          runId, taskId: task.id, result,
          idempotencyKey: `shadow-complete:${runId}:${task.id}`,
        });
        emitQueueSpan(telemetryCtx, { phase: 'task_execution', task_id: task.id, step_id: 'operate_team', status: 'passed', resource_class: lease.resourceClass });
        return done;
      }
      const done = runtime.completeTask({
        runId, taskId: task.id, fencingToken: lease.fencingToken, result,
        idempotencyKey: `complete:${runId}:${task.id}:${lease.fencingToken}`,
      });
      emitQueueSpan(telemetryCtx, { phase: 'task_execution', task_id: task.id, step_id: 'operate_team', status: 'passed', resource_class: lease.resourceClass });
      return done;
    } catch {
      return null;
    }
  }

  function fail(task, lease, { error = 'task failed', failureClass = null, errorFingerprint = null } = {}) {
    heartbeats.stop(task.id);
    if (!lease) return null;
    const meta = buildTeamFailureMeta(task, error, failureClass, errorFingerprint);
    try {
      if (lease.shadow) {
        const failed = runtime.failShadowTask?.({
          runId, taskId: task.id, error,
          failureClass: meta.failureClass, errorFingerprint: meta.errorFingerprint,
          idempotencyKey: `shadow-fail:${runId}:${task.id}`,
        });
        emitQueueSpan(telemetryCtx, {
          phase: 'task_execution', task_id: task.id, step_id: 'operate_team', status: 'failed',
          resource_class: lease.resourceClass, failure_class: meta.failureClass, error_fingerprint: meta.errorFingerprint,
        });
        return failed;
      }
      const out = runtime.failTask({
        runId, taskId: task.id, fencingToken: lease.fencingToken, error,
        failureClass: meta.failureClass, errorFingerprint: meta.errorFingerprint,
        idempotencyKey: `fail:${runId}:${task.id}:${lease.fencingToken}`,
      });
      emitQueueSpan(telemetryCtx, {
        phase: 'task_execution', task_id: task.id, step_id: 'operate_team', status: 'failed',
        resource_class: lease.resourceClass, failure_class: meta.failureClass, error_fingerprint: meta.errorFingerprint,
      });
      return out;
    } catch {
      return null;
    }
  }

  function reconcileAfterDecision(tasks, task, advice) {
    if (advice.action === 'hold') {
      runtime.recordEvent({ runId, taskId: task.id, eventType: 'supervisor_hold', payload: { reason: String(advice.reason || '').slice(0, 400) } });
      return runtime.listTasks(runId);
    }
    const { upsert, requeueIds } = selectReconcileTargets(tasks, task, advice);
    return runtime.reconcileTaskGraph(runId, {
      upsertTasks: upsert.map(toSpec),
      requeueTaskIds: requeueIds,
      bumpMaxAttempts: true,
      allowTerminalReset: advice.action === 'assist',
      reason: `${advice.action}:${String(advice.reason || '').slice(0, 240)}`,
    });
  }

  function clearDispatchContention() {
    contention.externalWaits = [];
  }

  function hasExternalResourceWait() {
    return resolvedMode === 'enforced' && contention.externalWaits.length > 0;
  }

  async function waitForResourceRetry(signal) {
    if (!contention.waitStartedAt) contention.waitStartedAt = Date.now();
    if (Date.now() - contention.waitStartedAt > maxResourceWaitMs) {
      const blocked = contention.externalWaits.map(c => `${c.taskId}(${c.resourceClass})`).join('、');
      throw Object.assign(new Error(`等待互斥资源超时：${blocked}`), { code: 'resource_lock_timeout', failureClass: 'infra_or_runtime_fault' });
    }
    runtime.reclaimExpiredLeases();
    await delay(Math.max(10, Number(resourcePollMs) || DEFAULT_RESOURCE_POLL_MS), undefined, { signal });
  }

  function resetWaitClock() {
    contention.waitStartedAt = 0;
  }

  return {
    mode: resolvedMode,
    runId,
    runtime,
    initialize,
    claimForDispatch,
    beginVerification,
    complete,
    fail,
    reconcileAfterDecision,
    clearDispatchContention,
    hasExternalResourceWait,
    waitForResourceRetry,
    resetWaitClock,
    pause: reason => runtime.pauseRun({ runId, reason }),
    cancel: reason => { heartbeats.stopAll(); return runtime.cancelRun({ runId, reason }); },
    snapshot: () => runtime.createSnapshot(runId),
    stopAllHeartbeats: () => heartbeats.stopAll(),
    summary: () => runtime.getRunSummary(runId),
  };
}

export function resolveTeamTaskQueue(io) {
  if (io?.taskQueue && typeof io.taskQueue.claimForDispatch === 'function') return io.taskQueue;
  if (!io?.taskQueueRuntime || !io?.runId) return null;
  const mode = resolveTaskQueueMode({ explicitMode: io.taskQueueMode, hasRuntime: true });
  if (mode === 'off') return null;
  const opts = withDefaults(TEAM_ADAPTER_DEFAULTS, io);
  return createTeamTaskQueueAdapter({
    ...opts,
    runtime: io.taskQueueRuntime,
    runId: io.runId,
    mode,
    repositoryProfile: io.repositoryProfile ?? opts.state?.repositoryProfile ?? null,
  });
}

function resolveRunRuntimeHandle(engine, run, explicitMode = null) {
  const shared = engine?.taskQueueRuntime || null;
  const dbPath = shared ? null : taskQueueDbPathForStore(engine?.store);
  const mode = resolveTaskQueueMode({ explicitMode, run, engine, hasRuntime: Boolean(shared || dbPath) });
  if (mode === 'off' || (!shared && !dbPath)) return { runtime: null, owned: false, mode: 'off' };
  if (shared) return { runtime: shared, owned: false, mode };
  return { runtime: openTaskQueueRuntime(dbPath), owned: true, mode };
}

function ensureStageTaskReady(runtime, runId, nodeId, resourceClass) {
  const id = stageTaskId(nodeId);
  const existing = runtime.getTask(runId, id);
  const spec = { taskId: id, kind: 'stage', owner: 'controller', resourceClass, dependsOn: [], writePaths: [], maxAttempts: Infinity, payload: { nodeId } };
  if (!existing) {
    runtime.syncTasks(runId, [spec]);
    return id;
  }
  if (existing.status === 'ready') {
    if (existing.resourceClass !== resourceClass) runtime.syncTasks(runId, [spec]);
    return id;
  }
  if (['leased', 'running', 'verifying'].includes(existing.status)) return id;
  runtime.reconcileTaskGraph(runId, {
    upsertTasks: [spec],
    requeueTaskIds: [id],
    bumpMaxAttempts: true,
    allowTerminalReset: true,
    reason: `stage_enter:${nodeId}`,
  });
  return id;
}

async function claimStageWithWait({ runtime, runId, id, mode, leaseMs, signal, pollMs, maxWaitMs, resourceClass }) {
  const started = Date.now();
  for (;;) {
    signal?.throwIfAborted?.();
    const res = runtime.claimTask({ runId, taskId: id, workerId: `stage-${id}`, leaseMs });
    if (res.ok) return res;
    if (mode !== 'enforced' || res.reason !== 'resource_busy') return res;
    if (Date.now() - started > maxWaitMs) {
      throw Object.assign(new Error(`等待阶段互斥资源超时：${id}（${resourceClass}）`), { code: 'resource_lock_timeout', failureClass: 'infra_or_runtime_fault' });
    }
    runtime.recordEvent({ runId, taskId: id, eventType: 'stage_wait_resource', payload: { resourceClass } });
    await delay(pollMs, undefined, { signal });
  }
}

function createStageQueueHandlers({ runtime, runId, mode, state, heartbeats, leaseMs, resourcePollMs, maxResourceWaitMs, pauseRun }) {
  async function claimStage(nodeId, { signal = null } = {}) {
    const resourceClass = stageResourceClass(nodeId, state);
    const id = ensureStageTaskReady(runtime, runId, nodeId, resourceClass);
    const res = await claimStageWithWait({
      runtime, runId, id, mode, leaseMs, signal,
      pollMs: Math.max(10, Number(resourcePollMs) || DEFAULT_RESOURCE_POLL_MS),
      maxWaitMs: maxResourceWaitMs, resourceClass,
    });
    if (!res.ok) {
      runtime.recordEvent({ runId, taskId: id, eventType: 'shadow_lock_contention', payload: { nodeId, reason: res.reason, resourceClass } });
      if (mode === 'shadow' && ['resource_busy', 'write_path_conflict'].includes(res.reason)) {
        return { taskId: id, fencingToken: null, resourceClass, shadow: true };
      }
      return null;
    }
    const started = runtime.startTask({ runId, taskId: id, fencingToken: res.task.fencingToken });
    heartbeats.start(runId, id, started.fencingToken);
    state.taskQueueSummary = { mode, ...runtime.getRunSummary(runId) };
    return { taskId: id, fencingToken: started.fencingToken, resourceClass: started.resourceClass };
  }

  function completeStage(nodeId, lease, result = {}) {
    const id = lease?.taskId || stageTaskId(nodeId);
    heartbeats.stop(id);
    if (!lease) return null;
    try {
      if (lease.shadow) {
        const done = runtime.completeShadowTask?.({
          runId, taskId: id, result,
          idempotencyKey: `shadow-stage-done:${runId}:${id}`,
        });
        state.taskQueueSummary = { mode, ...runtime.getRunSummary(runId) };
        return done;
      }
      const done = runtime.completeTask({ runId, taskId: id, fencingToken: lease.fencingToken, result, idempotencyKey: `stage-done:${runId}:${id}:${lease.fencingToken}` });
      state.taskQueueSummary = { mode, ...runtime.getRunSummary(runId) };
      return done;
    } catch {
      return null;
    }
  }

  function failStage(nodeId, lease, { error = 'stage failed' } = {}) {
    const id = lease?.taskId || stageTaskId(nodeId);
    heartbeats.stop(id);
    if (!lease) return null;
    const meta = buildTeamFailureMeta({ id }, error, error?.failureClass, error?.errorFingerprint);
    try {
      if (lease.shadow) {
        const failed = runtime.failShadowTask?.({
          runId, taskId: id, error,
          failureClass: meta.failureClass, errorFingerprint: meta.errorFingerprint,
          idempotencyKey: `shadow-stage-fail:${runId}:${id}`,
        });
        state.taskQueueSummary = { mode, ...runtime.getRunSummary(runId) };
        return failed;
      }
      const out = runtime.failTask({ runId, taskId: id, fencingToken: lease.fencingToken, error, failureClass: meta.failureClass, errorFingerprint: meta.errorFingerprint });
      state.taskQueueSummary = { mode, ...runtime.getRunSummary(runId) };
      return out;
    } catch {
      return null;
    }
  }

  function pauseStage(nodeId, lease, reason = 'team_paused') {
    const id = lease?.taskId || stageTaskId(nodeId);
    heartbeats.stop(id);
    if (!lease) return pauseRun(reason);
    try {
      runtime.pauseTask({ runId, taskId: id, fencingToken: lease.fencingToken, reason });
    } catch {
      void 0;
    }
    return pauseRun(reason);
  }

  return { claimStage, completeStage, failStage, pauseStage };
}

function isShutdownAbort(signal) {
  return Boolean(signal?.aborted && signal.reason?.message === 'server_shutdown');
}

async function claimSerialTaskWithWait(team, task, signal) {
  const workerId = `serial-${task.owner || task.id}`;
  let claim = team.claimForDispatch(task, { workerId });
  while (!claim.allowed && claim.reason === 'resource_busy') {
    await team.waitForResourceRetry(signal);
    team.clearDispatchContention();
    claim = team.claimForDispatch(task, { workerId });
  }
  if (!claim.allowed) {
    throw Object.assign(new Error(`任务 ${task.id} 当前状态不可派发：${claim.reason}`), { code: 'task_not_claimable' });
  }
  return claim;
}

/**
 * Run-level adapter wired into `brownfield-runner.mjs`, `attempts.mjs`,
 * `state.mjs`, `company-routing.mjs`, and `serial-coding.mjs`.
 */
export function createRunTaskQueueAdapter({
  engine,
  run,
  state,
  graph = null,
  explicitMode = null,
  leaseMs = DEFAULT_TASK_LEASE_MS,
  heartbeatIntervalMs = null,
  resourcePollMs = DEFAULT_RESOURCE_POLL_MS,
  maxResourceWaitMs = DEFAULT_MAX_RESOURCE_WAIT_MS,
}) {
  const { runtime, owned, mode } = resolveRunRuntimeHandle(engine, run, explicitMode);
  if (!runtime || mode === 'off') return null;
  const runId = run.id;
  const heartbeats = createLeaseHeartbeatController(runtime, leaseMs, heartbeatIntervalMs);
  const telemetryCtx = { runId, projectId: run.projectId, state, store: engine?.store };

  function pauseRun(reason = 'paused_by_controller') {
    const out = runtime.pauseRun({ runId, reason });
    state.taskQueueSummary = { mode, ...runtime.getRunSummary(runId) };
    return out;
  }

  const stageHandlers = createStageQueueHandlers({
    runtime, runId, mode, state, heartbeats, leaseMs, resourcePollMs, maxResourceWaitMs, pauseRun,
  });

  function onRunStart({ resuming = false } = {}) {
    let recovery = null;
    if (resuming || runtime.listTasks(runId).length > 0) {
      recovery = runtime.recoverAfterRestart(runId, { reclaimActive: true });
      runtime.resumeRun({ runId });
      state.taskQueueRecovery = {
        reclaimedTaskIds: recovery.reclaimedTaskIds,
        replayedEvents: recovery.replayedEvents,
        snapshotSeq: recovery.snapshotSeq,
        at: new Date().toISOString(),
      };
    }
    const stageNodes = (graph?.nodes || []).filter(n => n.enabled !== false).map(n => ({
      taskId: stageTaskId(n.id),
      kind: 'stage',
      owner: 'controller',
      resourceClass: stageResourceClass(n.id, state),
      dependsOn: [],
      writePaths: [],
      maxAttempts: Infinity,
      payload: { nodeId: n.id },
    }));
    if (stageNodes.length) runtime.syncTasks(runId, stageNodes);
    state.taskQueueSummary = { mode, ...runtime.getRunSummary(runId) };
    return recovery;
  }

  function forTeam({ repositoryProfile = null, workerRounds = undefined } = {}) {
    return createTeamTaskQueueAdapter({
      runtime, runId, mode, state,
      repositoryProfile: repositoryProfile || state.repositoryProfile || null,
      workerRounds, leaseMs, heartbeatIntervalMs, resourcePollMs, maxResourceWaitMs, telemetryCtx,
    });
  }

  async function runSerialTask(task, fn, { signal = null } = {}) {
    if (!task?.id) return fn();
    const team = forTeam({ repositoryProfile: state.repositoryProfile });
    team.initialize([task], { completedTaskIds: [], resumed: false });
    const claim = await claimSerialTaskWithWait(team, task, signal);
    try {
      const result = await fn();
      team.beginVerification(task, claim.lease);
      team.complete(task, claim.lease, { commitSha: result?.headCommitSha || null, ok: Boolean(result?.ok) });
      state.taskQueueSummary = { mode, ...runtime.getRunSummary(runId) };
      return result;
    } catch (error) {
      if (isShutdownAbort(signal)) team.stopAllHeartbeats();
      else team.fail(task, claim.lease, { error });
      state.taskQueueSummary = { mode, ...runtime.getRunSummary(runId) };
      throw error;
    }
  }

  function cancelRun(reason = 'cancelled_by_controller') {
    heartbeats.stopAll();
    const out = runtime.cancelRun({ runId, reason });
    state.taskQueueSummary = { mode, ...runtime.getRunSummary(runId) };
    return out;
  }

  function close() {
    heartbeats.stopAll();
    if (owned) {
      try { runtime.close(); } catch { void 0; }
    }
  }

  return {
    mode,
    runId,
    runtime,
    onRunStart,
    ...stageHandlers,
    runSerialTask,
    forTeam,
    pauseRun,
    cancelRun,
    stopStageHeartbeat: nodeId => heartbeats.stop(stageTaskId(nodeId)),
    snapshot: () => runtime.createSnapshot(runId),
    summary: () => ({ mode, ...runtime.getRunSummary(runId) }),
    close,
  };
}

function runWithEngineTaskQueue(engine, run, fn) {
  const { runtime, owned, mode } = resolveRunRuntimeHandle(engine, run);
  if (!runtime || mode === 'off') return null;
  try {
    const value = fn(runtime, mode);
    if (run?.brownfieldState) run.brownfieldState.taskQueueSummary = { mode, ...runtime.getRunSummary(run.id) };
    return value;
  } finally {
    if (owned) {
      try { runtime.close(); } catch { void 0; }
    }
  }
}

export function syncControlTaskQueuePause(engine, run, reason = 'user_pause') {
  return runWithEngineTaskQueue(engine, run, runtime => runtime.pauseRun({ runId: run.id, reason }));
}

export function syncControlTaskQueueResume(engine, run) {
  return runWithEngineTaskQueue(engine, run, runtime => {
    const recovery = runtime.recoverAfterRestart(run.id, { reclaimActive: true });
    const resumed = runtime.resumeRun({ runId: run.id });
    if (run?.brownfieldState) {
      run.brownfieldState.taskQueueRecovery = {
        reclaimedTaskIds: recovery.reclaimedTaskIds,
        replayedEvents: recovery.replayedEvents,
        snapshotSeq: recovery.snapshotSeq,
        at: new Date().toISOString(),
      };
    }
    return { recovery, resumed };
  });
}

export function syncControlTaskQueueCancel(engine, run, reason = 'user_stop') {
  return runWithEngineTaskQueue(engine, run, runtime => runtime.cancelRun({ runId: run.id, reason }));
}

export function syncControlTaskQueueResetNodes(engine, run, nodeIds = [], reason = 'retry_node') {
  return runWithEngineTaskQueue(engine, run, runtime => {
    runtime.recoverAfterRestart(run.id, { reclaimActive: true });
    const existingIds = new Set(runtime.listTasks(run.id).map(t => t.taskId));
    const targets = nodeIds.map(stageTaskId).filter(id => existingIds.has(id));
    if (!targets.length) return null;
    return runtime.reconcileTaskGraph(run.id, {
      requeueTaskIds: targets,
      bumpMaxAttempts: true,
      allowTerminalReset: true,
      reason,
    });
  });
}
