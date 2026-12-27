import { amount, clean, compact, list, safeRelative } from './common.mjs';
import { remapEvents, stageRoles, telemetryOf } from './telemetry.mjs';
import { tracesOf } from './evidence.mjs';

function taskRow(task, status, stage = '') {
  return {
    id: clean(task.id, 100), title: clean(task.title ?? task.description, 160),
    role: clean(status.owner || task.owner || task.taskRole, 80), status: clean(status.status ?? task.status) || 'pending',
    stage: clean(stage || task.phase || 'coding'), reason: clean(status.reason || task.description, 500),
    files: compact([...list(status.writtenFiles), ...list(status.touchedPaths), ...list(task.touchedPaths)].filter(safeRelative)),
    scope: compact([...list(task.writePaths), ...list(task.suggestedFiles), ...list(task.allowedPaths)].filter(safeRelative)),
    requirements: list(task.requirementIds).map(i => clean(i, 90)), depends: list(task.dependsOn).map(i => clean(i, 90)),
    commit: clean(status.commitSha, 64), attempts: amount(status.codingRounds ?? task.attempts),
  };
}

export function tasksOf(run) {
  const statuses = run.taskStatuses ?? run.automaticDelivery?.taskStatuses ?? {};
  const map = new Map();
  for (const t of list(run.tasks)) map.set(t.id, taskRow(t, statuses[t.id] ?? {}));
  for (const [id, state] of Object.entries(statuses)) {
    if (!map.has(id) && state) map.set(id, taskRow({ id }, state));
  }
  for (const s of list(run.coordination?.stages)) {
    for (const t of list([...list(s.tasks), s.repair])) {
      const row = taskRow(t, t, s.title || s.id);
      map.set(t.id, { ...row, control: { lease: t.lease ?? null, attempt: t.attempts, revision: t.controlRevision ?? 0 } });
    }
  }
  return [...map.values()];
}

function summarizeCoordination(run) {
  const view = run.coordination;
  if (!run.stagePolicy || !view) return null;
  return {
    sessionId: view.sessionId, planRevision: view.planRevision, revision: view.scheduleRevision, status: view.status,
    questions: list(view.questions).filter(q => !q.answer).map(q => ({ id: q.id, text: clean(q.text, 800), owner: clean(q.owner) })),
    issues: list(view.issues).filter(i => i.status !== 'resolved').map(i => ({ id: i.id, text: clean(i.title || i.reason || i.message, 500) })),
    commands: list(run.stageCommands).slice(-20).map(c => ({
      id: c.id, kind: c.kind, taskId: c.taskId, note: clean(c.note, 240), at: c.submittedAt,
      received: c.receivedAt ?? null, error: clean(c.error),
    })),
  };
}

function agentsOf(run, tasks, roles) {
  const map = new Map();
  const agent = name => {
    const role = clean(name, 100) || 'controller';
    if (!map.has(role)) map.set(role, {
      role, stages: [], tasks: [], calls: null, input: null, output: null, cached: null, duration: null,
      commands: null, failed: null, models: [], peak: null, state: 'unknown',
    });
    return map.get(role);
  };
  for (const [id, trace] of Object.entries(tracesOf(run))) {
    if (!trace) continue;
    const a = agent(roles.get(id) || id);
    a.stages.push(id);
    if (a.state !== 'running') a.state = trace.status;
  }
  for (const task of tasks) {
    const a = agent(task.role);
    a.tasks.push(task.id);
    if (a.state !== 'running') a.state = task.status;
  }
  collectReceipts(run, agent);
  return [...map.values()];
}

function collectReceipts(run, agent) {
  const receipts = list(run.brownfieldState?.receipts ?? run.automaticDelivery?.receipts);
  for (const r of receipts) {
    const a = agent(r.role || r.nodeId);
    a.models = compact([...a.models, clean(r.model, 80)]);
    a.calls = (a.calls ?? 0) + 1;
    for (const [k, field] of Object.entries(tally)) {
      if (amount(r[field]) != null) a[k] = (a[k] ?? 0) + r[field];
    }
    if (amount(r.peakContextTokens) != null) a.peak = Math.max(a.peak ?? 0, r.peakContextTokens);
  }
  supplementUsage(run, agent);
}

function supplementUsage(run, agent) {
  const byRole = run.automaticDelivery?.usage?.byRole ?? {};
  for (const [role, usage] of Object.entries(byRole)) {
    const a = agent(role);
    for (const [k, field] of Object.entries({ ...tally, calls: 'calls', peak: 'peakContextTokens' })) {
      a[k] = amount(usage?.[field]) ?? a[k];
    }
  }
}

const tally = { commands: 'commands', failed: 'failedCommands', input: 'inputTokens', output: 'outputTokens',
  duration: 'durationMs', cached: 'cachedInputTokens' };

function traceEvents(run, emit) {
  for (const [node, trace] of Object.entries(tracesOf(run))) {
    if (!trace) continue;
    const role = trace.agentRole || node;
    if (trace.startedAt) emit(trace.startedAt, role, node, 'start', trace.title || node);
    for (const l of list(trace.logs)) emit(l.time, role, node, l.category || 'log', l.message, l.level);
    if (trace.finishedAt) emit(trace.finishedAt, role, node, 'finish', trace.summary || trace.title || node, trace.status);
    if (trace.handoffToNext) emit(trace.finishedAt, role, node, 'handoff', trace.handoffToNext.summary ?? trace.handoffToNext);
  }
}

function decisionEvents(run, emit) {
  const state = run.brownfieldState;
  for (const d of list(state?.directorLog)) emit(d.at, 'supervisor', d.node, 'decision', d.reason || d.action);
  for (const d of list(state?.reworkHistory)) emit(d.at, 'supervisor', d.targetNodeId, 'rework', d.reason || d.rootCause, 'warn');
  for (const d of list(state?.recoveryLog)) emit(d.at, 'supervisor', d.node, 'recovery', d.reason || d.action);
  communicationEvents(run, emit);
}

function communicationEvents(run, emit) {
  for (const q of list(run.coordination?.questions)) {
    emit(q.at || q.createdAt, q.owner, q.nodeId, 'question', q.text);
    if (q.answer) emit(q.answeredAt, 'user', q.nodeId, 'answer', q.answer);
  }
  for (const c of list(run.stageCommands)) emit(c.submittedAt, 'user', c.taskId, c.kind, c.note || c.title || c.kind);
}

function emitRow(run, row, data, emit) {
  const node = row.node_id;
  const role = data.role || tracesOf(run)[node]?.agentRole || row.actor;
  emit(row.created_at, role, node, data.kind || row.event_type, data.message || data.text || data.status, data.level);
}

function persistedEvents(store, run, emit) {
  // The normal SSE replay starts from the beginning. For long sessions read
  // the indexed tail so a fresh observer sees the latest work immediately.
  const rows = store.ledger.db.prepare('SELECT created_at,node_id,event_type,actor,payload_json,seq FROM audit_events ' +
    'WHERE project_id=? AND run_id=? ORDER BY seq DESC LIMIT 250').all(run.projectId, run.id);
  for (const row of rows.reverse()) {
    let data;
    try { data = JSON.parse(row.payload_json); } catch { continue; }
    emitRow(run, row, data || {}, emit);
  }
  return rows.at(-1)?.seq ?? 0;
}

export function activityOf(store, run) {
  const tasks = tasksOf(run);
  const roles = stageRoles(run);
  const agents = agentsOf(run, tasks, roles);
  const index = new Map();
  const emit = (time, role, node, kind, text, level = '') => {
    const message = clean(text, 900);
    if (!message) return;
    const at = clean(time || run.updatedAt || run.createdAt, 40);
    const key = [at, node, message].join('\n');
    if (!index.has(key)) index.set(key, { at, role: clean(role, 100) || 'controller', node: clean(node, 100),
      kind: clean(kind, 64), message, level: clean(level, 30) });
  };
  traceEvents(run, emit);
  decisionEvents(run, emit);
  for (const x of list(run.events)) emit(x.time ?? x.at, x.actor || x.role, x.stageId ?? x.nodeId, x.kind || 'event', x.message, x.level);
  const lastSeq = persistedEvents(store, run, emit);
  const events = [...index.values()].sort((a, b) => a.at.localeCompare(b.at));
  remapEvents(run, roles, agents, events);
  for (const e of events) {
    if (!agents.some(a => a.role === e.role)) agents.push({ role: e.role, stages: [], tasks: [], models: [], state: 'unknown' });
  }
  const stages = Object.entries(tracesOf(run)).filter(([, trace]) => trace).map(([id, trace]) => ({
    id, name: clean(trace.title) || id, role: roles.get(id) || id, status: clean(trace.status),
    started: trace.startedAt ?? null, finished: trace.finishedAt ?? null, duration: amount(trace.durationMs), attempt: amount(trace.attempt),
    summary: clean(trace.summary, 900), prompts: amount(trace.promptCount ?? trace.promptsSent?.length),
  }));
  return { tasks, agents, stages, telemetry: telemetryOf(run), events: events.slice(-1200), omitted: Math.max(0, events.length - 1200),
    lastSeq, coordination: summarizeCoordination(run) };
}
