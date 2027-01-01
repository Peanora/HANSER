import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const TASK_LIFECYCLE_STATES = Object.freeze([
  'pending', 'ready', 'leased', 'running', 'verifying',
  'completed', 'failed', 'blocked', 'cancelled', 'timed_out', 'paused',
]);

export const RESOURCE_CLASS_LIMITS = Object.freeze({
  readonly_diag: 4,
  llm_call: 3,
  worktree_worker: 3,
  worktree_integration: 1,
  unity_exclusive: 1,
});

const TERMINAL_STATES = new Set(['completed', 'cancelled']);
const ACTIVE_LEASE_STATES = new Set(['leased', 'running', 'verifying']);

const ALLOWED_TRANSITIONS = Object.freeze({
  pending: new Set(['ready', 'blocked', 'cancelled', 'paused']),
  ready: new Set(['leased', 'blocked', 'cancelled', 'paused']),
  leased: new Set(['running', 'ready', 'timed_out', 'failed', 'cancelled']),
  running: new Set(['verifying', 'completed', 'failed', 'timed_out', 'cancelled', 'ready', 'paused']),
  verifying: new Set(['completed', 'failed', 'timed_out', 'cancelled', 'ready']),
  paused: new Set(['pending', 'ready', 'cancelled']),
  failed: new Set(['ready', 'cancelled']),
  timed_out: new Set(['ready', 'cancelled']),
  blocked: new Set(['pending', 'ready', 'cancelled']),
  completed: new Set(),
  cancelled: new Set(),
});

const RUNTIME_SCHEMA_SQL = `
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA busy_timeout = 5000;

CREATE TABLE IF NOT EXISTS runtime_tasks (
  run_id TEXT NOT NULL,
  task_id TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'planned',
  status TEXT NOT NULL DEFAULT 'pending',
  priority INTEGER NOT NULL DEFAULT 0,
  owner TEXT NOT NULL DEFAULT '',
  resource_class TEXT NOT NULL DEFAULT 'worktree_worker',
  depends_on_json TEXT NOT NULL DEFAULT '[]',
  write_paths_json TEXT NOT NULL DEFAULT '[]',
  payload_json TEXT NOT NULL DEFAULT '{}',
  result_json TEXT NOT NULL DEFAULT 'null',
  attempt INTEGER NOT NULL DEFAULT 0,
  -- -1 means unlimited. A positive value is an explicit task retry budget.
  max_attempts INTEGER NOT NULL DEFAULT -1,
  lease_owner TEXT NOT NULL DEFAULT '',
  lease_expires_at TEXT NOT NULL DEFAULT '',
  heartbeat_at TEXT NOT NULL DEFAULT '',
  fencing_token INTEGER NOT NULL DEFAULT 0,
  idempotency_key TEXT NOT NULL DEFAULT '',
  failure_class TEXT NOT NULL DEFAULT '',
  error_fingerprint TEXT NOT NULL DEFAULT '',
  error_message TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (run_id, task_id)
);

CREATE INDEX IF NOT EXISTS idx_runtime_tasks_run_status
  ON runtime_tasks(run_id, status, priority DESC, created_at ASC);

CREATE TABLE IF NOT EXISTS runtime_events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id TEXT NOT NULL,
  task_id TEXT NOT NULL DEFAULT '',
  event_type TEXT NOT NULL,
  fencing_token INTEGER NOT NULL DEFAULT 0,
  idempotency_key TEXT NOT NULL DEFAULT '',
  payload_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_runtime_events_run_seq
  ON runtime_events(run_id, seq ASC);

CREATE TABLE IF NOT EXISTS runtime_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id TEXT NOT NULL,
  last_event_seq INTEGER NOT NULL,
  state_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_runtime_snapshots_run
  ON runtime_snapshots(run_id, id DESC);

CREATE TABLE IF NOT EXISTS runtime_resource_locks (
  resource_class TEXT NOT NULL,
  slot_index INTEGER NOT NULL,
  run_id TEXT NOT NULL,
  task_id TEXT NOT NULL,
  lease_owner TEXT NOT NULL,
  fencing_token INTEGER NOT NULL,
  lease_expires_at TEXT NOT NULL,
  PRIMARY KEY (resource_class, slot_index)
);
`;

function safeParse(raw, fallback) {
  try {
    return JSON.parse(String(raw ?? ''));
  } catch {
    return fallback;
  }
}

function normPath(file) {
  return String(file || '').replaceAll('\\', '/').replace(/^\.\//u, '').replace(/\/+$/u, '').toLowerCase();
}

function pathsOverlap(listA, listB) {
  for (const a of listA) {
    const na = normPath(a);
    if (!na) continue;
    for (const b of listB) {
      const nb = normPath(b);
      if (nb && (na === nb || na.startsWith(`${nb}/`) || nb.startsWith(`${na}/`))) return true;
    }
  }
  return false;
}

export function assertValidTaskTransition(fromStatus, toStatus) {
  const allowed = ALLOWED_TRANSITIONS[fromStatus];
  if (!allowed || !allowed.has(toStatus)) {
    throw Object.assign(
      new Error(`非法任务状态迁移：${fromStatus} -> ${toStatus}`),
      { code: 'invalid_task_transition', fromStatus, toStatus },
    );
  }
}

export function resourceClassForTask(task = {}, state = {}) {
  if (task.resourceClass && Object.hasOwn(RESOURCE_CLASS_LIMITS, task.resourceClass)) return task.resourceClass;
  if (task.unityExclusive || state.repositoryProfile?.engine === 'unity') return 'unity_exclusive';
  if (task.integrationOnly) return 'worktree_integration';
  if (task.readonly) return 'readonly_diag';
  return 'worktree_worker';
}

function visitCycleNode(id, byId, visiting, visited) {
  if (visiting.has(id)) {
    throw Object.assign(new Error(`任务依赖图存在环：${id}`), { code: 'dag_cycle_detected', cycleNodeId: id });
  }
  if (visited.has(id)) return;
  visiting.add(id);
  const node = byId.get(id);
  for (const dep of node?.dependsOn || []) {
    if (!byId.has(dep)) {
      throw Object.assign(new Error(`任务 ${id} 引用了未知前置任务：${dep}`), { code: 'missing_dependency', taskId: id, missingDep: dep });
    }
    visitCycleNode(dep, byId, visiting, visited);
  }
  visiting.delete(id);
  visited.add(id);
}

/**
 * Validate that a task list forms a strict DAG with unique IDs and resolved dependencies.
 */
export function assertAcyclicTaskGraph(tasks) {
  const byId = new Map();
  for (const task of tasks) {
    const id = String(task?.taskId || task?.id || '').trim();
    if (!id || byId.has(id)) {
      throw Object.assign(new Error(`任务 ID 缺失或重复：${id || '(empty)'}`), { code: 'invalid_task_id' });
    }
    byId.set(id, { id, dependsOn: Array.isArray(task.dependsOn) ? task.dependsOn.map(String) : [] });
  }
  const visiting = new Set();
  const visited = new Set();
  for (const id of byId.keys()) visitCycleNode(id, byId, visiting, visited);
  return true;
}

function hydrateTask(row) {
  if (!row) return null;
  return {
    runId: row.run_id,
    taskId: row.task_id,
    kind: row.kind,
    status: row.status,
    priority: Number(row.priority || 0),
    owner: row.owner,
    resourceClass: row.resource_class,
    dependsOn: safeParse(row.depends_on_json, []),
    writePaths: safeParse(row.write_paths_json, []),
    payload: safeParse(row.payload_json, {}),
    result: safeParse(row.result_json, null),
    attempt: Number(row.attempt || 0),
    maxAttempts: Number(row.max_attempts) < 0 ? Infinity : Number(row.max_attempts),
    leaseOwner: row.lease_owner,
    leaseExpiresAt: row.lease_expires_at,
    heartbeatAt: row.heartbeat_at,
    fencingToken: Number(row.fencing_token || 0),
    idempotencyKey: row.idempotency_key,
    failureClass: row.failure_class || null,
    errorFingerprint: row.error_fingerprint || null,
    errorMessage: row.error_message || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function hydrateEvent(row) {
  return {
    seq: Number(row.seq),
    runId: row.run_id,
    taskId: row.task_id || null,
    eventType: row.event_type,
    fencingToken: Number(row.fencing_token || 0),
    idempotencyKey: row.idempotency_key || null,
    payload: safeParse(row.payload_json, {}),
    createdAt: row.created_at,
  };
}

function makeTxRunner(db) {
  return fn => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const value = fn(db);
      db.exec('COMMIT');
      return value;
    } catch (error) {
      try { db.exec('ROLLBACK'); } catch { void 0; }
      throw error;
    }
  };
}

function buildRuntimeHelpers(db, limits) {
  const listTasksRaw = runId => db.prepare(
    'SELECT * FROM runtime_tasks WHERE run_id = ? ORDER BY priority DESC, created_at ASC, task_id ASC',
  ).all(String(runId)).map(hydrateTask);

  const getTaskRaw = (runId, taskId) => hydrateTask(
    db.prepare('SELECT * FROM runtime_tasks WHERE run_id = ? AND task_id = ?').get(String(runId), String(taskId)),
  );

  const appendEventRaw = ({ runId, taskId = '', eventType, fencingToken = 0, idempotencyKey = '', payload = {}, nowIso }) => {
    const res = db.prepare(
      `INSERT INTO runtime_events (run_id, task_id, event_type, fencing_token, idempotency_key, payload_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(String(runId), String(taskId || ''), String(eventType), Number(fencingToken || 0), String(idempotencyKey || ''), JSON.stringify(payload ?? {}), nowIso);
    return Number(res.lastInsertRowid);
  };

  const hasIdempotentEvent = (runId, key, taskId = null) => {
    if (!key) return null;
    const row = taskId === null
      ? db.prepare('SELECT * FROM runtime_events WHERE run_id = ? AND idempotency_key = ? LIMIT 1').get(String(runId), String(key))
      : db.prepare('SELECT * FROM runtime_events WHERE run_id = ? AND task_id = ? AND idempotency_key = ? LIMIT 1').get(String(runId), String(taskId), String(key));
    return row ? hydrateEvent(row) : null;
  };

  const writeSnapshotRaw = (runId, nowIso) => {
    const seqRow = db.prepare('SELECT COALESCE(MAX(seq), 0) AS max_seq FROM runtime_events WHERE run_id = ?').get(String(runId));
    const lastEventSeq = Number(seqRow?.max_seq || 0);
    const tasks = listTasksRaw(runId);
    const locks = db.prepare('SELECT * FROM runtime_resource_locks WHERE run_id = ?').all(String(runId));
    const res = db.prepare(
      'INSERT INTO runtime_snapshots (run_id, last_event_seq, state_json, created_at) VALUES (?, ?, ?, ?)',
    ).run(String(runId), lastEventSeq, JSON.stringify({ tasks, locks }), nowIso);
    return { id: Number(res.lastInsertRowid), lastEventSeq, tasksCount: tasks.length };
  };

  const releaseLocksForTask = (runId, taskId) => {
    db.prepare('DELETE FROM runtime_resource_locks WHERE run_id = ? AND task_id = ?').run(String(runId), String(taskId));
  };

  const findFreeResourceSlot = resourceClass => {
    const limit = Math.max(1, Number(limits[resourceClass] ?? 1));
    const usedRows = db.prepare('SELECT slot_index FROM runtime_resource_locks WHERE resource_class = ?').all(String(resourceClass));
    const used = new Set(usedRows.map(r => Number(r.slot_index)));
    for (let slot = 0; slot < limit; slot += 1) {
      if (!used.has(slot)) return slot;
    }
    return -1;
  };

  return { listTasksRaw, getTaskRaw, appendEventRaw, hasIdempotentEvent, writeSnapshotRaw, releaseLocksForTask, findFreeResourceSlot };
}

function promoteReadyTasksInTx(db, helpers, runId, nowIso) {
  const tasks = helpers.listTasksRaw(runId);
  const completedIds = new Set(tasks.filter(t => t.status === 'completed').map(t => t.taskId));
  const promoted = [];
  for (const task of tasks) {
    if (task.status !== 'pending') continue;
    if (!task.dependsOn.every(dep => completedIds.has(dep))) continue;
    db.prepare('UPDATE runtime_tasks SET status = ?, updated_at = ? WHERE run_id = ? AND task_id = ?')
      .run('ready', nowIso, String(runId), task.taskId);
    helpers.appendEventRaw({ runId, taskId: task.taskId, eventType: 'task_ready', payload: {}, nowIso });
    promoted.push(task.taskId);
  }
  return promoted;
}

function blockTransitiveDependentsInTx(db, helpers, runId, failedTaskId, nowIso) {
  const tasks = helpers.listTasksRaw(runId);
  const blockedRoot = new Set([failedTaskId]);
  const newlyBlocked = [];
  let changed = true;
  while (changed) {
    changed = false;
    for (const task of tasks) {
      if (blockedRoot.has(task.taskId)) continue;
      if (!['pending', 'ready'].includes(task.status)) continue;
      if (!task.dependsOn.some(dep => blockedRoot.has(dep))) continue;
      blockedRoot.add(task.taskId);
      db.prepare('UPDATE runtime_tasks SET status = ?, error_message = ?, updated_at = ? WHERE run_id = ? AND task_id = ?')
        .run('blocked', `上游任务失败：${failedTaskId}`, nowIso, String(runId), task.taskId);
      helpers.appendEventRaw({ runId, taskId: task.taskId, eventType: 'task_blocked', payload: { upstreamTaskId: failedTaskId }, nowIso });
      newlyBlocked.push(task.taskId);
      changed = true;
    }
  }
  return newlyBlocked;
}

function reclaimExpiredInTx(db, helpers, { runId = null, nowIso, forceActive = false }) {
  const query = runId
    ? 'SELECT * FROM runtime_tasks WHERE run_id = ? AND status IN (\'leased\',\'running\',\'verifying\')'
    : 'SELECT * FROM runtime_tasks WHERE status IN (\'leased\',\'running\',\'verifying\')';
  const rows = (runId ? db.prepare(query).all(String(runId)) : db.prepare(query).all()).map(hydrateTask);
  const reclaimed = [];
  for (const task of rows) {
    const expired = Boolean(task.leaseExpiresAt && task.leaseExpiresAt <= nowIso);
    if (!forceActive && !expired) continue;
    const exhausted = Number.isFinite(task.maxAttempts) && task.attempt >= task.maxAttempts;
    const nextStatus = exhausted ? 'timed_out' : 'ready';
    helpers.releaseLocksForTask(task.runId, task.taskId);
    db.prepare(
      `UPDATE runtime_tasks
       SET status = ?, lease_owner = '', lease_expires_at = '', fencing_token = fencing_token + 1, error_message = ?, updated_at = ?
       WHERE run_id = ? AND task_id = ?`,
    ).run(nextStatus, exhausted ? '租约超时且已达最大重试次数' : '租约已过期并回收重排', nowIso, task.runId, task.taskId);
    helpers.appendEventRaw({
      runId: task.runId,
      taskId: task.taskId,
      eventType: exhausted ? 'task_timed_out' : 'lease_reclaimed',
      fencingToken: task.fencingToken,
      payload: { previousLeaseOwner: task.leaseOwner, attempt: task.attempt, maxAttempts: task.maxAttempts },
      nowIso,
    });
    if (exhausted) blockTransitiveDependentsInTx(db, helpers, task.runId, task.taskId, nowIso);
    reclaimed.push({ runId: task.runId, taskId: task.taskId, status: nextStatus });
  }
  return reclaimed;
}

function insertTaskRow(db, runId, task, nowIso) {
  const id = String(task.taskId || task.id);
  const resourceClass = task.resourceClass || 'worktree_worker';
  const deps = Array.isArray(task.dependsOn) ? task.dependsOn.map(String) : [];
  const writes = Array.isArray(task.writePaths) ? task.writePaths.map(String) : [];
  db.prepare(
    `INSERT INTO runtime_tasks (
      run_id, task_id, kind, status, priority, owner, resource_class,
      depends_on_json, write_paths_json, payload_json, max_attempts, idempotency_key, created_at, updated_at
    ) VALUES (?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    String(runId), id, String(task.kind || 'planned'), Number(task.priority || 0), String(task.owner || ''),
    resourceClass, JSON.stringify(deps), JSON.stringify(writes), JSON.stringify(task.payload ?? {}),
    Number.isFinite(task.maxAttempts) ? Math.max(1, Number(task.maxAttempts)) : -1,
    String(task.idempotencyKey || ''), nowIso, nowIso,
  );
}

function checkFencedTask(helpers, runId, taskId, fencingToken) {
  const task = helpers.getTaskRaw(runId, taskId);
  if (!task || !ACTIVE_LEASE_STATES.has(task.status) || task.fencingToken !== Number(fencingToken)) {
    throw Object.assign(
      new Error(`任务租约已失效（taskId=${taskId}, fencingToken=${fencingToken}）。`),
      { code: 'stale_fencing_token', taskId, fencingToken },
    );
  }
  return task;
}

function claimCandidateTask(db, helpers, { task, workerId, expiresIso, nowIso, slot }) {
  const nextToken = task.fencingToken + 1;
  db.prepare(
    `UPDATE runtime_tasks
     SET status = 'leased', attempt = attempt + 1, lease_owner = ?, lease_expires_at = ?,
         heartbeat_at = ?, fencing_token = ?, updated_at = ?
     WHERE run_id = ? AND task_id = ? AND fencing_token = ?`,
  ).run(String(workerId), expiresIso, nowIso, nextToken, nowIso, task.runId, task.taskId, task.fencingToken);
  db.prepare(
    `INSERT INTO runtime_resource_locks (resource_class, slot_index, run_id, task_id, lease_owner, fencing_token, lease_expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(task.resourceClass, slot, task.runId, task.taskId, String(workerId), nextToken, expiresIso);
  helpers.appendEventRaw({
    runId: task.runId,
    taskId: task.taskId,
    eventType: 'task_leased',
    fencingToken: nextToken,
    payload: { workerId, resourceClass: task.resourceClass, slot, leaseExpiresAt: expiresIso },
    nowIso,
  });
  return helpers.getTaskRaw(task.runId, task.taskId);
}

function selectClaimableTask(tasks, helpers, filter = null) {
  const resourceClass = typeof filter === 'string' ? filter : (filter?.resourceClass ?? null);
  const kinds = Array.isArray(filter?.kinds) && filter.kinds.length ? new Set(filter.kinds) : null;
  const activeWrites = tasks.filter(t => ACTIVE_LEASE_STATES.has(t.status)).map(t => t.writePaths);
  const readyTasks = tasks.filter(t => (
    t.status === 'ready'
    && (!resourceClass || t.resourceClass === resourceClass)
    && (!kinds || kinds.has(t.kind))
  ));
  for (const task of readyTasks) {
    if (activeWrites.some(writes => pathsOverlap(writes, task.writePaths))) continue;
    const slot = helpers.findFreeResourceSlot(task.resourceClass);
    if (slot >= 0) return { task, slot };
  }
  return null;
}

const BLOCKING_UPSTREAM_STATES = new Set(['failed', 'timed_out', 'blocked', 'cancelled']);

function unblockRecoverableDependentsInTx(db, helpers, runId, nowIso) {
  const unblocked = [];
  let changed = true;
  while (changed) {
    changed = false;
    const tasks = helpers.listTasksRaw(runId);
    const byId = new Map(tasks.map(t => [t.taskId, t]));
    for (const task of tasks) {
      if (task.status !== 'blocked') continue;
      const stillBlocked = task.dependsOn.some(dep => BLOCKING_UPSTREAM_STATES.has(byId.get(dep)?.status));
      if (stillBlocked) continue;
      db.prepare('UPDATE runtime_tasks SET status = \'pending\', error_message = \'\', updated_at = ? WHERE run_id = ? AND task_id = ?')
        .run(nowIso, String(runId), task.taskId);
      helpers.appendEventRaw({ runId, taskId: task.taskId, eventType: 'task_unblocked', payload: {}, nowIso });
      unblocked.push(task.taskId);
      changed = true;
    }
  }
  return unblocked;
}

const pickDefined = (...values) => values.find(v => v !== undefined && v !== null);
const pickText = (...values) => String(values.find(v => typeof v === 'string' && v.trim()) ?? '');
const pickList = (primary, fallback) => (Array.isArray(primary) ? primary.map(String) : (fallback || []));

function normalizeIncomingTaskSpec(task, fallback = null) {
  const src = task || {};
  const fb = fallback || {};
  return {
    taskId: pickText(src.taskId, src.id, fb.taskId).trim(),
    kind: pickText(src.kind, fb.kind, 'planned'),
    priority: Number(pickDefined(src.priority, fb.priority, 0)),
    owner: String(pickDefined(src.owner, fb.owner, '')),
    resourceClass: pickText(src.resourceClass, fb.resourceClass, 'worktree_worker'),
    dependsOn: pickList(src.dependsOn, fb.dependsOn),
    writePaths: pickList(src.writePaths, fb.writePaths),
    payload: pickDefined(src.payload, fb.payload, {}),
    maxAttempts: Number.isFinite(Number(pickDefined(src.maxAttempts, fb.maxAttempts)))
      ? Math.max(1, Number(pickDefined(src.maxAttempts, fb.maxAttempts))) : Infinity,
    idempotencyKey: String(pickDefined(src.idempotencyKey, fb.idempotencyKey, '')),
  };
}

function updateTaskMetadataRow(db, runId, spec, nowIso) {
  db.prepare(
    `UPDATE runtime_tasks
     SET kind = ?, priority = ?, owner = ?, resource_class = ?,
         depends_on_json = ?, write_paths_json = ?, payload_json = ?, max_attempts = ?, updated_at = ?
     WHERE run_id = ? AND task_id = ?`,
  ).run(
    spec.kind, spec.priority, spec.owner, spec.resourceClass,
    JSON.stringify(spec.dependsOn), JSON.stringify(spec.writePaths), JSON.stringify(spec.payload ?? {}),
    Number.isFinite(spec.maxAttempts) ? spec.maxAttempts : -1, nowIso, String(runId), spec.taskId,
  );
}

function buildProjectedGraph(existing, incomingSpecs) {
  const projected = new Map(existing.map(t => [t.taskId, { taskId: t.taskId, dependsOn: t.dependsOn }]));
  for (const spec of incomingSpecs) {
    projected.set(spec.taskId, { taskId: spec.taskId, dependsOn: spec.dependsOn });
  }
  return [...projected.values()];
}

function resetTaskToPendingInTx(db, helpers, { runId, task, bumpMaxAttempts, reason, nowIso }) {
  const nextMax = bumpMaxAttempts && Number.isFinite(task.maxAttempts) && task.attempt >= task.maxAttempts
    ? task.attempt + 1 : task.maxAttempts;
  helpers.releaseLocksForTask(runId, task.taskId);
  db.prepare(
    `UPDATE runtime_tasks
     SET status = 'pending', lease_owner = '', lease_expires_at = '', failure_class = '',
         error_fingerprint = '', error_message = '', max_attempts = ?, updated_at = ?
     WHERE run_id = ? AND task_id = ?`,
  ).run(Number.isFinite(nextMax) ? nextMax : -1, nowIso, String(runId), task.taskId);
  helpers.appendEventRaw({
    runId, taskId: task.taskId, eventType: 'task_requeued',
    payload: { previousStatus: task.status, reason: String(reason || '').slice(0, 400), maxAttempts: nextMax },
    nowIso,
  });
}

function syncSingleTaskInTx(db, helpers, { runId, spec, cur, completedSet, resetNonResumed, nowIso }) {
  if (!cur) {
    insertTaskRow(db, runId, spec, nowIso);
    if (completedSet.has(spec.taskId)) {
      db.prepare('UPDATE runtime_tasks SET status = \'completed\', updated_at = ? WHERE run_id = ? AND task_id = ?')
        .run(nowIso, String(runId), spec.taskId);
      helpers.appendEventRaw({ runId, taskId: spec.taskId, eventType: 'task_completed', payload: { source: 'synced_completed' }, nowIso });
    }
    return;
  }
  if (ACTIVE_LEASE_STATES.has(cur.status)) return;
  const resettable = ['completed', 'failed', 'cancelled', 'timed_out', 'blocked'].includes(cur.status);
  if (resetNonResumed && !completedSet.has(spec.taskId) && resettable) {
    updateTaskMetadataRow(db, runId, spec, nowIso);
    resetTaskToPendingInTx(db, helpers, { runId, task: cur, bumpMaxAttempts: true, reason: 'reset_non_resumed', nowIso });
    return;
  }
  if (['pending', 'ready', 'paused'].includes(cur.status)) {
    updateTaskMetadataRow(db, runId, spec, nowIso);
    if (completedSet.has(spec.taskId)) {
      db.prepare('UPDATE runtime_tasks SET status = \'completed\', error_message = \'\', updated_at = ? WHERE run_id = ? AND task_id = ?')
        .run(nowIso, String(runId), spec.taskId);
      helpers.appendEventRaw({ runId, taskId: spec.taskId, eventType: 'task_completed', payload: { source: 'synced_completed' }, nowIso });
    }
  }
}

function assertReconcileTargetsMutable(byId, upsertSpecs, requeueTaskIds, allowTerminalReset) {
  for (const spec of upsertSpecs) {
    const cur = byId.get(spec.taskId);
    if (cur && ACTIVE_LEASE_STATES.has(cur.status)) {
      throw Object.assign(new Error(`活跃租约任务 ${spec.taskId} 不可在运行中改写拓扑。`), { code: 'invalid_task_transition', taskId: spec.taskId, status: cur.status });
    }
  }
  for (const rawId of requeueTaskIds) {
    const cur = byId.get(String(rawId));
    if (!cur) throw Object.assign(new Error(`待重排任务不存在：${rawId}`), { code: 'missing_dependency', taskId: String(rawId) });
    if (ACTIVE_LEASE_STATES.has(cur.status)) {
      throw Object.assign(new Error(`活跃租约任务 ${cur.taskId} 不可直接重排。`), { code: 'invalid_task_transition', taskId: cur.taskId, status: cur.status });
    }
    if (!allowTerminalReset && TERMINAL_STATES.has(cur.status)) {
      throw Object.assign(new Error(`终态任务 ${cur.taskId}（${cur.status}）不可重排。`), { code: 'invalid_task_transition', taskId: cur.taskId, status: cur.status });
    }
  }
}

function createGraphSyncMethods(runTx, db, helpers) {
  const syncTasks = (runId, tasks = [], { completedTaskIds = [], resetNonResumed = false, idempotencyKey = '', now = Date.now() } = {}) => runTx(() => {
    const nowIso = new Date(now).toISOString();
    if (helpers.hasIdempotentEvent(runId, idempotencyKey)) return helpers.listTasksRaw(runId);
    const existing = helpers.listTasksRaw(runId);
    const byId = new Map(existing.map(t => [t.taskId, t]));
    const completedSet = new Set((completedTaskIds || []).map(String));
    const specs = tasks.map(t => normalizeIncomingTaskSpec(t, byId.get(String(t?.taskId || t?.id || ''))));
    assertAcyclicTaskGraph(buildProjectedGraph(existing, specs));
    for (const spec of specs) {
      syncSingleTaskInTx(db, helpers, { runId, spec, cur: byId.get(spec.taskId), completedSet, resetNonResumed, nowIso });
    }
    unblockRecoverableDependentsInTx(db, helpers, runId, nowIso);
    promoteReadyTasksInTx(db, helpers, runId, nowIso);
    helpers.appendEventRaw({ runId, eventType: 'tasks_synced', idempotencyKey, payload: { count: specs.length }, nowIso });
    helpers.writeSnapshotRaw(runId, nowIso);
    return helpers.listTasksRaw(runId);
  });

  const reconcileTaskGraph = (runId, {
    upsertTasks = [],
    requeueTaskIds = [],
    bumpMaxAttempts = false,
    allowTerminalReset = false,
    reason = '',
    idempotencyKey = '',
    now = Date.now(),
  } = {}) => runTx(() => {
    const nowIso = new Date(now).toISOString();
    if (helpers.hasIdempotentEvent(runId, idempotencyKey)) return helpers.listTasksRaw(runId);
    const existing = helpers.listTasksRaw(runId);
    const byId = new Map(existing.map(t => [t.taskId, t]));
    const specs = upsertTasks.map(t => normalizeIncomingTaskSpec(t, byId.get(String(t?.taskId || t?.id || ''))));
    assertReconcileTargetsMutable(byId, specs, requeueTaskIds, allowTerminalReset);
    assertAcyclicTaskGraph(buildProjectedGraph(existing, specs));
    for (const spec of specs) {
      if (byId.has(spec.taskId)) updateTaskMetadataRow(db, runId, spec, nowIso);
      else insertTaskRow(db, runId, spec, nowIso);
    }
    for (const rawId of requeueTaskIds) {
      const task = helpers.getTaskRaw(runId, String(rawId));
      if (task) resetTaskToPendingInTx(db, helpers, { runId, task, bumpMaxAttempts, reason, nowIso });
    }
    unblockRecoverableDependentsInTx(db, helpers, runId, nowIso);
    promoteReadyTasksInTx(db, helpers, runId, nowIso);
    helpers.appendEventRaw({
      runId, eventType: 'task_graph_reconciled', idempotencyKey,
      payload: { upserted: specs.map(s => s.taskId), requeued: requeueTaskIds.map(String), reason: String(reason || '').slice(0, 400) },
      nowIso,
    });
    helpers.writeSnapshotRaw(runId, nowIso);
    return helpers.listTasksRaw(runId);
  });

  const recordEvent = ({ runId, taskId = '', eventType, fencingToken = 0, idempotencyKey = '', payload = {}, now = Date.now() }) => runTx(() => (
    helpers.appendEventRaw({ runId, taskId, eventType, fencingToken, idempotencyKey, payload, nowIso: new Date(now).toISOString() })
  ));

  return { syncTasks, reconcileTaskGraph, recordEvent };
}

function validateRepairDependents(existing, dependents) {
  const byId = new Map(existing.map(t => [t.taskId, t]));
  const immutable = new Set(['leased', 'running', 'verifying', 'completed', 'cancelled']);
  for (const depTaskId of dependents) {
    const target = byId.get(String(depTaskId));
    if (!target) {
      throw Object.assign(new Error(`动态修复卡指定的下游任务不存在：${depTaskId}`), { code: 'missing_dependency', depTaskId });
    }
    if (immutable.has(target.status)) {
      throw Object.assign(new Error(`下游任务 ${depTaskId} 当前状态（${target.status}）不可附加新依赖。`), { code: 'invalid_task_transition', depTaskId, status: target.status });
    }
  }
}

function applyRepairCardDependents(db, runId, repairId, dependents, nowIso) {
  for (const depTaskId of dependents) {
    const target = db.prepare('SELECT status, depends_on_json FROM runtime_tasks WHERE run_id = ? AND task_id = ?').get(String(runId), String(depTaskId));
    if (!target) continue;
    const merged = [...new Set([...safeParse(target.depends_on_json, []), repairId])];
    const nextStatus = ['ready', 'blocked'].includes(target.status) ? 'pending' : target.status;
    db.prepare('UPDATE runtime_tasks SET status = ?, depends_on_json = ?, error_message = CASE WHEN ? = \'pending\' THEN \'\' ELSE error_message END, updated_at = ? WHERE run_id = ? AND task_id = ?')
      .run(nextStatus, JSON.stringify(merged), nextStatus, nowIso, String(runId), String(depTaskId));
  }
}

function buildGraphWithRepairCard(existing, card, repairId, dependents) {
  const updatedExisting = existing.map(t => (
    dependents.includes(t.taskId)
      ? { taskId: t.taskId, dependsOn: [...new Set([...t.dependsOn, repairId])] }
      : { taskId: t.taskId, dependsOn: t.dependsOn }
  ));
  return [...updatedExisting, { taskId: repairId, dependsOn: card.dependsOn || [] }];
}

function createTaskMutationMethods(runTx, db, helpers) {
  const enqueueTasks = (runId, tasks = [], { idempotencyKey = '', now = Date.now() } = {}) => runTx(() => {
    const nowIso = new Date(now).toISOString();
    if (helpers.hasIdempotentEvent(runId, idempotencyKey)) return helpers.listTasksRaw(runId);
    const existing = helpers.listTasksRaw(runId);
    assertAcyclicTaskGraph([...existing, ...tasks]);
    for (const task of tasks) insertTaskRow(db, runId, task, nowIso);
    helpers.appendEventRaw({ runId, eventType: 'tasks_enqueued', idempotencyKey, payload: { count: tasks.length }, nowIso });
    promoteReadyTasksInTx(db, helpers, runId, nowIso);
    helpers.writeSnapshotRaw(runId, nowIso);
    return helpers.listTasksRaw(runId);
  });

  const insertRepairCard = (runId, card, { dependents = [], idempotencyKey = '', now = Date.now() } = {}) => runTx(() => {
    const nowIso = new Date(now).toISOString();
    const repairId = String(card?.taskId || card?.id || '');
    if (helpers.hasIdempotentEvent(runId, idempotencyKey, repairId)) return helpers.getTaskRaw(runId, repairId);
    const existing = helpers.listTasksRaw(runId);
    validateRepairDependents(existing, dependents);
    assertAcyclicTaskGraph(buildGraphWithRepairCard(existing, card, repairId, dependents));
    insertTaskRow(db, runId, { ...card, taskId: repairId, kind: 'repair' }, nowIso);
    applyRepairCardDependents(db, runId, repairId, dependents, nowIso);
    helpers.appendEventRaw({ runId, taskId: repairId, eventType: 'repair_card_inserted', idempotencyKey, payload: { dependents }, nowIso });
    promoteReadyTasksInTx(db, helpers, runId, nowIso);
    helpers.writeSnapshotRaw(runId, nowIso);
    return helpers.getTaskRaw(runId, repairId);
  });

  const startTask = ({ runId, taskId, fencingToken, now = Date.now() }) => runTx(() => {
    const nowIso = new Date(now).toISOString();
    const task = checkFencedTask(helpers, runId, taskId, fencingToken);
    assertValidTaskTransition(task.status, 'running');
    db.prepare('UPDATE runtime_tasks SET status = \'running\', heartbeat_at = ?, updated_at = ? WHERE run_id = ? AND task_id = ?')
      .run(nowIso, nowIso, String(runId), String(taskId));
    helpers.appendEventRaw({ runId, taskId, eventType: 'task_started', fencingToken, payload: {}, nowIso });
    return helpers.getTaskRaw(runId, taskId);
  });

  const beginVerification = ({ runId, taskId, fencingToken, now = Date.now() }) => runTx(() => {
    const nowIso = new Date(now).toISOString();
    const task = checkFencedTask(helpers, runId, taskId, fencingToken);
    assertValidTaskTransition(task.status, 'verifying');
    db.prepare('UPDATE runtime_tasks SET status = \'verifying\', heartbeat_at = ?, updated_at = ? WHERE run_id = ? AND task_id = ?')
      .run(nowIso, nowIso, String(runId), String(taskId));
    helpers.appendEventRaw({ runId, taskId, eventType: 'task_verifying', fencingToken, payload: {}, nowIso });
    return helpers.getTaskRaw(runId, taskId);
  });

  const heartbeat = ({ runId, taskId, fencingToken, leaseMs = 30_000, now = Date.now() }) => runTx(() => {
    const nowIso = new Date(now).toISOString();
    const expiresIso = new Date(now + Math.max(100, Number(leaseMs) || 30_000)).toISOString();
    const task = checkFencedTask(helpers, runId, taskId, fencingToken);
    if (!ACTIVE_LEASE_STATES.has(task.status)) throw Object.assign(new Error('非活跃租约不可续期。'), { code: 'invalid_task_transition' });
    db.prepare('UPDATE runtime_tasks SET heartbeat_at = ?, lease_expires_at = ?, updated_at = ? WHERE run_id = ? AND task_id = ?')
      .run(nowIso, expiresIso, nowIso, String(runId), String(taskId));
    db.prepare('UPDATE runtime_resource_locks SET lease_expires_at = ? WHERE run_id = ? AND task_id = ? AND fencing_token = ?')
      .run(expiresIso, String(runId), String(taskId), Number(fencingToken));
    return helpers.getTaskRaw(runId, taskId);
  });

  return { enqueueTasks, insertRepairCard, startTask, beginVerification, heartbeat };
}

function createTaskOutcomeMethods(runTx, db, helpers) {
  const completeTask = ({ runId, taskId, fencingToken, result = null, idempotencyKey = '', now = Date.now() }) => runTx(() => {
    const nowIso = new Date(now).toISOString();
    if (helpers.hasIdempotentEvent(runId, idempotencyKey, taskId)) return helpers.getTaskRaw(runId, taskId);
    const task = checkFencedTask(helpers, runId, taskId, fencingToken);
    if (task.status === 'leased') assertValidTaskTransition('running', 'completed');
    else assertValidTaskTransition(task.status, 'completed');
    helpers.releaseLocksForTask(runId, taskId);
    db.prepare(
      `UPDATE runtime_tasks SET status = 'completed', result_json = ?, lease_owner = '', lease_expires_at = '', updated_at = ?
       WHERE run_id = ? AND task_id = ?`,
    ).run(JSON.stringify(result), nowIso, String(runId), String(taskId));
    helpers.appendEventRaw({ runId, taskId, eventType: 'task_completed', fencingToken, idempotencyKey, payload: { result }, nowIso });
    promoteReadyTasksInTx(db, helpers, runId, nowIso);
    helpers.writeSnapshotRaw(runId, nowIso);
    return helpers.getTaskRaw(runId, taskId);
  });

  const failTask = ({ runId, taskId, fencingToken, error = '', failureClass = '', errorFingerprint = '', idempotencyKey = '', now = Date.now() }) => runTx(() => {
    const nowIso = new Date(now).toISOString();
    if (helpers.hasIdempotentEvent(runId, idempotencyKey, taskId)) {
      return { task: helpers.getTaskRaw(runId, taskId), blockedDependents: [] };
    }
    const task = checkFencedTask(helpers, runId, taskId, fencingToken);
    assertValidTaskTransition(task.status, 'failed');
    helpers.releaseLocksForTask(runId, taskId);
    const message = String(error?.message || error || 'task failed').slice(0, 600);
    db.prepare(
      `UPDATE runtime_tasks
       SET status = 'failed', lease_owner = '', lease_expires_at = '', failure_class = ?, error_fingerprint = ?, error_message = ?, updated_at = ?
       WHERE run_id = ? AND task_id = ?`,
    ).run(String(failureClass || ''), String(errorFingerprint || ''), message, nowIso, String(runId), String(taskId));
    helpers.appendEventRaw({
      runId, taskId, eventType: 'task_failed', fencingToken, idempotencyKey,
      payload: { failureClass, errorFingerprint, message }, nowIso,
    });
    const blockedDependents = blockTransitiveDependentsInTx(db, helpers, runId, taskId, nowIso);
    helpers.writeSnapshotRaw(runId, nowIso);
    return { task: helpers.getTaskRaw(runId, taskId), blockedDependents };
  });

  // Shadow mode does not own a lease. It still needs a durable terminal
  // receipt after the real worker finishes, otherwise the mirrored queue
  // remains `ready` forever after an observed contention.
  const completeShadowTask = ({ runId, taskId, result = null, idempotencyKey = '', now = Date.now() }) => runTx(() => {
    const nowIso = new Date(now).toISOString();
    if (helpers.hasIdempotentEvent(runId, idempotencyKey, taskId)) return helpers.getTaskRaw(runId, taskId);
    const task = helpers.getTaskRaw(runId, taskId);
    if (!task || task.status !== 'ready') return task;
    db.prepare(
      `UPDATE runtime_tasks SET status = 'completed', result_json = ?, lease_owner = '', lease_expires_at = '', updated_at = ?
       WHERE run_id = ? AND task_id = ? AND status = 'ready'`,
    ).run(JSON.stringify(result), nowIso, String(runId), String(taskId));
    helpers.appendEventRaw({ runId, taskId, eventType: 'shadow_task_completed', fencingToken: 0, idempotencyKey, payload: { result }, nowIso });
    promoteReadyTasksInTx(db, helpers, runId, nowIso);
    helpers.writeSnapshotRaw(runId, nowIso);
    return helpers.getTaskRaw(runId, taskId);
  });

  const failShadowTask = ({ runId, taskId, error = '', failureClass = '', errorFingerprint = '', idempotencyKey = '', now = Date.now() }) => runTx(() => {
    const nowIso = new Date(now).toISOString();
    if (helpers.hasIdempotentEvent(runId, idempotencyKey, taskId)) {
      return { task: helpers.getTaskRaw(runId, taskId), blockedDependents: [] };
    }
    const task = helpers.getTaskRaw(runId, taskId);
    if (!task || task.status !== 'ready') return { task, blockedDependents: [] };
    const message = String(error?.message || error || 'task failed').slice(0, 600);
    db.prepare(
      `UPDATE runtime_tasks
       SET status = 'failed', lease_owner = '', lease_expires_at = '', failure_class = ?, error_fingerprint = ?, error_message = ?, updated_at = ?
       WHERE run_id = ? AND task_id = ? AND status = 'ready'`,
    ).run(String(failureClass || ''), String(errorFingerprint || ''), message, nowIso, String(runId), String(taskId));
    helpers.appendEventRaw({
      runId, taskId, eventType: 'shadow_task_failed', fencingToken: 0, idempotencyKey,
      payload: { failureClass, errorFingerprint, message }, nowIso,
    });
    const blockedDependents = blockTransitiveDependentsInTx(db, helpers, runId, taskId, nowIso);
    helpers.writeSnapshotRaw(runId, nowIso);
    return { task: helpers.getTaskRaw(runId, taskId), blockedDependents };
  });

  const cancelRun = ({ runId, reason = 'cancelled_by_controller', now = Date.now() }) => runTx(() => {
    const nowIso = new Date(now).toISOString();
    const tasks = helpers.listTasksRaw(runId);
    const cancelledIds = [];
    for (const task of tasks) {
      if (TERMINAL_STATES.has(task.status)) continue;
      helpers.releaseLocksForTask(runId, task.taskId);
      db.prepare(
        `UPDATE runtime_tasks SET status = 'cancelled', lease_owner = '', lease_expires_at = '', error_message = ?, updated_at = ?
         WHERE run_id = ? AND task_id = ?`,
      ).run(String(reason).slice(0, 400), nowIso, String(runId), task.taskId);
      cancelledIds.push(task.taskId);
    }
    helpers.appendEventRaw({ runId, eventType: 'run_cancelled', payload: { reason, cancelledIds }, nowIso });
    helpers.writeSnapshotRaw(runId, nowIso);
    return { cancelledIds, tasks: helpers.listTasksRaw(runId) };
  });

  const pauseRun = ({ runId, reason = 'paused_by_controller', now = Date.now() }) => runTx(() => {
    const nowIso = new Date(now).toISOString();
    const pausedIds = [];
    for (const task of helpers.listTasksRaw(runId)) {
      if (!['pending', 'ready'].includes(task.status)) continue;
      db.prepare('UPDATE runtime_tasks SET status = \'paused\', error_message = ?, updated_at = ? WHERE run_id = ? AND task_id = ?')
        .run(String(reason).slice(0, 400), nowIso, String(runId), task.taskId);
      pausedIds.push(task.taskId);
    }
    helpers.appendEventRaw({ runId, eventType: 'run_paused', payload: { reason, pausedIds }, nowIso });
    helpers.writeSnapshotRaw(runId, nowIso);
    return { pausedIds, tasks: helpers.listTasksRaw(runId) };
  });

  const resumeRun = ({ runId, now = Date.now() }) => runTx(() => {
    const nowIso = new Date(now).toISOString();
    const resumedIds = [];
    for (const task of helpers.listTasksRaw(runId)) {
      if (task.status !== 'paused') continue;
      db.prepare('UPDATE runtime_tasks SET status = \'pending\', error_message = \'\', updated_at = ? WHERE run_id = ? AND task_id = ?')
        .run(nowIso, String(runId), task.taskId);
      resumedIds.push(task.taskId);
    }
    helpers.appendEventRaw({ runId, eventType: 'run_resumed', payload: { resumedIds }, nowIso });
    promoteReadyTasksInTx(db, helpers, runId, nowIso);
    helpers.writeSnapshotRaw(runId, nowIso);
    return { resumedIds, tasks: helpers.listTasksRaw(runId) };
  });

  const pauseTask = ({ runId, taskId, fencingToken, reason = 'paused_by_controller', now = Date.now() }) => runTx(() => {
    const nowIso = new Date(now).toISOString();
    const task = checkFencedTask(helpers, runId, taskId, fencingToken);
    assertValidTaskTransition(task.status, 'paused');
    helpers.releaseLocksForTask(runId, taskId);
    db.prepare(
      `UPDATE runtime_tasks SET status = 'paused', lease_owner = '', lease_expires_at = '', error_message = ?, updated_at = ?
       WHERE run_id = ? AND task_id = ?`,
    ).run(String(reason).slice(0, 400), nowIso, String(runId), String(taskId));
    helpers.appendEventRaw({ runId, taskId, eventType: 'task_paused', fencingToken, payload: { reason }, nowIso });
    helpers.writeSnapshotRaw(runId, nowIso);
    return helpers.getTaskRaw(runId, taskId);
  });

  return { completeTask, failTask, completeShadowTask, failShadowTask, cancelRun, pauseRun, pauseTask, resumeRun };
}

/**
 * Minimal M2 SQLite-backed task state machine, append-only event log,
 * transactional snapshots, ready queue with lease/heartbeat/fencing tokens,
 * resource-class semaphores (including Unity exclusive zone), and local failure isolation.
 */
export function openTaskQueueRuntime(dbPath, { resourceLimits = {} } = {}) {
  const resolved = path.resolve(dbPath);
  mkdirSync(path.dirname(resolved), { recursive: true });
  const db = new DatabaseSync(resolved);
  db.exec(RUNTIME_SCHEMA_SQL);
  const limits = { ...RESOURCE_CLASS_LIMITS, ...resourceLimits };
  const runTx = makeTxRunner(db);
  const helpers = buildRuntimeHelpers(db, limits);

  const claimNextReady = ({ runId, workerId = 'worker-1', leaseMs = 30_000, resourceClass = null, kinds = null, now = Date.now() }) => runTx(() => {
    const nowIso = new Date(now).toISOString();
    const expiresIso = new Date(now + Math.max(100, Number(leaseMs) || 30_000)).toISOString();
    reclaimExpiredInTx(db, helpers, { runId: null, nowIso, forceActive: false });
    promoteReadyTasksInTx(db, helpers, runId, nowIso);
    const picked = selectClaimableTask(helpers.listTasksRaw(runId), helpers, { resourceClass, kinds });
    return picked ? claimCandidateTask(db, helpers, { task: picked.task, workerId, expiresIso, nowIso, slot: picked.slot }) : null;
  });

  const claimTask = ({ runId, taskId, workerId = 'worker-1', leaseMs = 30_000, now = Date.now() }) => runTx(() => {
    const nowIso = new Date(now).toISOString();
    const expiresIso = new Date(now + Math.max(100, Number(leaseMs) || 30_000)).toISOString();
    reclaimExpiredInTx(db, helpers, { runId: null, nowIso, forceActive: false });
    promoteReadyTasksInTx(db, helpers, runId, nowIso);
    const tasks = helpers.listTasksRaw(runId);
    const target = tasks.find(t => t.taskId === String(taskId));
    if (!target) return { ok: false, reason: 'not_found', status: null, resourceClass: null, task: null };
    if (target.status !== 'ready') return { ok: false, reason: 'not_ready', status: target.status, resourceClass: target.resourceClass, task: target };
    const activeWrites = tasks.filter(t => t.taskId !== target.taskId && ACTIVE_LEASE_STATES.has(t.status)).map(t => t.writePaths);
    if (activeWrites.some(writes => pathsOverlap(writes, target.writePaths))) {
      return { ok: false, reason: 'write_path_conflict', status: target.status, resourceClass: target.resourceClass, task: target };
    }
    const slot = helpers.findFreeResourceSlot(target.resourceClass);
    if (slot < 0) return { ok: false, reason: 'resource_busy', status: target.status, resourceClass: target.resourceClass, task: target };
    const leased = claimCandidateTask(db, helpers, { task: target, workerId, expiresIso, nowIso, slot });
    return { ok: true, reason: null, slot, task: leased };
  });

  const getRunSummary = runId => {
    const tasks = helpers.listTasksRaw(runId);
    const byStatus = {};
    for (const task of tasks) byStatus[task.status] = (byStatus[task.status] || 0) + 1;
    const activeLocks = db.prepare('SELECT resource_class, slot_index, task_id, lease_owner FROM runtime_resource_locks WHERE run_id = ?').all(String(runId));
    const seqRow = db.prepare('SELECT COALESCE(MAX(seq), 0) AS max_seq FROM runtime_events WHERE run_id = ?').get(String(runId));
    const snapRow = db.prepare('SELECT last_event_seq FROM runtime_snapshots WHERE run_id = ? ORDER BY id DESC LIMIT 1').get(String(runId));
    return {
      runId: String(runId),
      total: tasks.length,
      byStatus,
      activeLocks,
      lastEventSeq: Number(seqRow?.max_seq || 0),
      lastSnapshotSeq: Number(snapRow?.last_event_seq || 0),
    };
  };

  const reclaimExpiredLeases = ({ runId = null, now = Date.now() } = {}) => runTx(() => (
    reclaimExpiredInTx(db, helpers, { runId, nowIso: new Date(now).toISOString(), forceActive: false })
  ));

  const recoverAfterRestart = (runId, { reclaimActive = true, now = Date.now() } = {}) => runTx(() => {
    const nowIso = new Date(now).toISOString();
    const latestSnap = db.prepare('SELECT * FROM runtime_snapshots WHERE run_id = ? ORDER BY id DESC LIMIT 1').get(String(runId));
    const snapshotSeq = Number(latestSnap?.last_event_seq || 0);
    const tailEvents = db.prepare('SELECT * FROM runtime_events WHERE run_id = ? AND seq > ? ORDER BY seq ASC')
      .all(String(runId), snapshotSeq).map(hydrateEvent);
    const reclaimed = reclaimExpiredInTx(db, helpers, { runId, nowIso, forceActive: reclaimActive });
    db.prepare(
      `DELETE FROM runtime_resource_locks
       WHERE run_id = ? AND task_id NOT IN (
         SELECT task_id FROM runtime_tasks WHERE run_id = ? AND status IN ('leased','running','verifying')
       )`,
    ).run(String(runId), String(runId));
    promoteReadyTasksInTx(db, helpers, runId, nowIso);
    const snap = helpers.writeSnapshotRaw(runId, nowIso);
    return {
      snapshotSeq: snap.lastEventSeq,
      previousSnapshotSeq: snapshotSeq,
      replayedEvents: tailEvents.length,
      reclaimedTaskIds: reclaimed.map(r => r.taskId),
      tasks: helpers.listTasksRaw(runId),
    };
  });

  // Direct launches before unlimited defaults stored the stage and planned-task
  // defaults as 8 and 3. Callers opt in only after proving the run had no
  // explicit budget, so a user-authored finite value is never rewritten here.
  const migrateLegacyDefaultAttempts = (runId, { now = Date.now() } = {}) => runTx(() => {
    const nowIso = new Date(now).toISOString();
    const result = db.prepare(
      `UPDATE runtime_tasks SET max_attempts = -1, updated_at = ?
       WHERE run_id = ? AND max_attempts IN (3, 8)`,
    ).run(nowIso, String(runId));
    helpers.appendEventRaw({
      runId,
      eventType: 'legacy_default_attempts_migrated',
      payload: { changed: Number(result.changes || 0) },
      nowIso,
    });
    helpers.writeSnapshotRaw(runId, nowIso);
    return { changed: Number(result.changes || 0), tasks: helpers.listTasksRaw(runId) };
  });

  const getLatestSnapshot = runId => {
    const row = db.prepare('SELECT * FROM runtime_snapshots WHERE run_id = ? ORDER BY id DESC LIMIT 1').get(String(runId));
    if (!row) return null;
    return { id: Number(row.id), runId: row.run_id, lastEventSeq: Number(row.last_event_seq), state: safeParse(row.state_json, {}), createdAt: row.created_at };
  };

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    try { db.close(); } catch { void 0; }
  };

  return {
    ...createTaskMutationMethods(runTx, db, helpers),
    ...createTaskOutcomeMethods(runTx, db, helpers),
    ...createGraphSyncMethods(runTx, db, helpers),
    claimNextReady,
    claimTask,
    reclaimExpiredLeases,
    recoverAfterRestart,
    migrateLegacyDefaultAttempts,
    getLatestSnapshot,
    getRunSummary,
    createSnapshot: (runId, now = Date.now()) => runTx(() => helpers.writeSnapshotRaw(runId, new Date(now).toISOString())),
    listTasks: runId => helpers.listTasksRaw(runId),
    getTask: (runId, taskId) => helpers.getTaskRaw(runId, taskId),
    listEvents: (runId, { sinceSeq = 0 } = {}) => db.prepare(
      'SELECT * FROM runtime_events WHERE run_id = ? AND seq > ? ORDER BY seq ASC',
    ).all(String(runId), Number(sinceSeq || 0)).map(hydrateEvent),
    listActiveLocks: () => db.prepare('SELECT * FROM runtime_resource_locks ORDER BY resource_class, slot_index').all(),
    close,
  };
}
