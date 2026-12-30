/* eslint-disable complexity */
import { createHash, randomUUID } from 'node:crypto';

const MAX_EVENTS = 2_000;

function digest(value) {
  return createHash('sha256').update(JSON.stringify(value ?? null)).digest('hex');
}

function summarizeTaskStatuses(value) {
  if (Array.isArray(value)) {
    return value.slice(-64).map(row => ({
      taskId: row?.taskId ?? row?.id ?? null,
      status: row?.status ?? null,
      failureClass: row?.failureClass ?? row?.failure_class ?? null,
    }));
  }
  if (!value || typeof value !== 'object') return null;
  return Object.fromEntries(Object.entries(value).slice(-64).map(([taskId, row]) => [taskId, {
    status: row?.status ?? null,
    failureClass: row?.failureClass ?? row?.failure_class ?? null,
  }]));
}

function stateSummary(state) {
  const source = state && typeof state === 'object' ? state : {};
  const brownfield = source.brownfieldState || source.brownfield || {};
  const testResult = brownfield.testResult || {};
  return {
    status: source.status ?? null,
    phase: source.phase ?? null,
    stage: source.stage ?? null,
    currentNodeId: source.currentNodeId ?? null,
    taskStatuses: summarizeTaskStatuses(source.taskStatuses),
    brownfield: {
      headCommitSha: brownfield.headCommitSha ?? null,
      baseCommitSha: brownfield.baseCommitSha ?? null,
      status: brownfield.status ?? null,
      testResult: {
        ok: testResult.ok ?? null,
        exitCode: testResult.exitCode ?? null,
        commitSha: testResult.commitSha ?? null,
        executionId: testResult.executionId ?? null,
      },
      independentTest: {
        ok: brownfield.independentTest?.ok ?? null,
        head: brownfield.independentTest?.head ?? null,
        digest: brownfield.independentTest?.digest ?? null,
      },
    },
  };
}

function cleanPayload(payload) {
  if (!payload || typeof payload !== 'object') return {};
  const out = {};
  for (const [key, value] of Object.entries(payload)) {
    if (value === undefined) continue;
    if (typeof value === 'string') out[key] = value.slice(0, 800);
    else if (Array.isArray(value)) out[key] = value.slice(0, 32);
    else if (value && typeof value === 'object') out[key] = { ...value };
    else out[key] = value;
  }
  return out;
}

export function appendWorkflowEvent(run, {
  type = 'workflow.state_persisted',
  actor = 'workflow-engine',
  status = run?.status ?? null,
  nodeId = run?.currentNodeId ?? null,
  payload = {},
  state = null,
  at = new Date().toISOString(),
} = {}) {
  if (!run || typeof run !== 'object') return null;
  const events = Array.isArray(run.workflowEvents) ? run.workflowEvents : [];
  const previous = events.length ? events[events.length - 1] : null;
  const summary = stateSummary(state ?? run);
  const event = {
    eventId: randomUUID(),
    sequence: Number(previous?.sequence || 0) + 1,
    type: String(type),
    actor: String(actor),
    at,
    runId: run.id ?? null,
    status,
    nodeId,
    previousStateHash: previous?.stateHash ?? null,
    stateHash: digest(summary),
    stateSummary: summary,
    payload: cleanPayload(payload),
  };
  run.workflowEvents = [...events, event].slice(-MAX_EVENTS);
  run.lastWorkflowEvent = {
    eventId: event.eventId,
    sequence: event.sequence,
    type: event.type,
    at: event.at,
    stateHash: event.stateHash,
  };
  return event;
}

export function appendWorkflowTransition(run, before, options = {}) {
  const actor = options?.actor || 'workflow-engine';
  const payload = options?.payload && typeof options.payload === 'object' ? options.payload : {};
  const eventAt = options?.eventAt ?? options?.at;
  const fromStatus = before?.status ?? null;
  const toStatus = run?.status ?? null;
  const fromNode = before?.currentNodeId ?? null;
  const toNode = run?.currentNodeId ?? null;
  const statusChanged = fromStatus !== toStatus;
  const nodeChanged = fromNode !== toNode;
  const type = statusChanged || nodeChanged ? 'workflow.transition' : 'workflow.state_persisted';
  return appendWorkflowEvent(run, {
    type,
    actor,
    status: toStatus,
    nodeId: toNode,
    payload: {
      ...payload,
      ...(statusChanged ? { fromStatus, toStatus } : {}),
      ...(nodeChanged ? { fromNode, toNode } : {}),
    },
    state: run,
    at: eventAt,
  });
}

export function verifyWorkflowEventChain(run) {
  const events = Array.isArray(run?.workflowEvents) ? run.workflowEvents : [];
  // Runs created before the dynamic supervisor runtime have no workflow event
  // chain yet. Their legacy UI activity stream remains in run.events.
  if (!events.length) return { ok: true, legacy: true, count: 0, stateHash: null };
  const first = events[0];
  const firstSequence = Number(first?.sequence || 1);
  const truncated = firstSequence > 1;
  if (!truncated && first?.previousStateHash) {
    return { ok: false, reason: 'workflow_event_chain_invalid', eventId: first?.eventId ?? null };
  }
  let previousHash = truncated ? first.previousStateHash : null;
  let expectedSequence = firstSequence;
  for (const event of events) {
    if (!event || event.previousStateHash !== previousHash || Number(event.sequence) !== expectedSequence) {
      return { ok: false, reason: 'workflow_event_chain_invalid', eventId: event?.eventId ?? null };
    }
    if (event.stateSummary && digest(event.stateSummary) !== event.stateHash) {
      return { ok: false, reason: 'workflow_event_state_tampered', eventId: event?.eventId ?? null };
    }
    previousHash = event.stateHash;
    expectedSequence += 1;
  }
  return { ok: true, count: events.length, stateHash: previousHash, truncated };
}

export function replayWorkflowEvents(events = []) {
  const valid = verifyWorkflowEventChain({ workflowEvents: events });
  if (!valid.ok) throw Error(`工作流事件链无效：${valid.reason}`);
  return events.reduce((state, event) => ({
    ...state,
    status: event.status ?? state.status ?? null,
    currentNodeId: event.nodeId ?? state.currentNodeId ?? null,
    lastEventId: event.eventId,
    stateHash: event.stateHash,
  }), {});
}

export const WORKFLOW_EVENT_LIMIT = MAX_EVENTS;
