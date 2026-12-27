import { amount, clean, compact, list } from './common.mjs';
import { tracesOf } from './evidence.mjs';

const callsOf = run => list(run.brownfieldState?.receipts ?? run.automaticDelivery?.receipts);

// A display name, an assignment owner and a billing role can be different
// identities. Collapse the display name only for a uniquely linked stage.
export function stageRoles(run) {
  const byNode = new Map();
  for (const call of callsOf(run)) {
    if (!call.nodeId || !call.role) continue;
    const roles = byNode.get(call.nodeId) ?? new Set();
    roles.add(clean(call.role, 100));
    byNode.set(call.nodeId, roles);
  }
  const roles = new Map();
  for (const [node, t] of Object.entries(tracesOf(run))) {
    const linked = byNode.get(node);
    roles.set(node, linked?.size === 1 ? [...linked][0] : clean(t?.agentRole, 100) || node);
  }
  return roles;
}

function receiptRow(record, index) {
  return {
    index: index + 1, node: clean(record.nodeId, 80), role: clean(record.role, 90) || clean(record.nodeId, 80),
    purpose: clean(record.purpose, 120), model: clean(record.model, 100), backend: clean(record.executor, 64),
    elapsed: amount(record.durationMs), input: amount(record.inputTokens), output: amount(record.outputTokens),
    peak: amount(record.peakContextTokens), cached: amount(record.cachedInputTokens),
    requests: amount(record.modelRequests), measured: record.usageKnown === true,
    commands: amount(record.commands), failed: amount(record.failedCommands),
    error: Boolean(record.error), finish: clean(record.finishReason, 50),
  };
}

function stageRow(item) {
  return {
    node: clean(item.stage ?? item.nodeId, 80), title: clean(item.label, 90), calls: amount(item.calls),
    input: amount(item.inputTokens), output: amount(item.outputTokens), peak: amount(item.peakContextTokens),
    requests: amount(item.modelRequests), cached: amount(item.cachedInputTokens), elapsed: amount(item.durationMs),
    failed: amount(item.failedCommands), commands: amount(item.commands), unknown: amount(item.unknownUsageCalls),
  };
}

export function telemetryOf(run) {
  const receipts = callsOf(run);
  const perStage = list(run.automaticDelivery?.usage?.byStage);
  const last = Math.max(0, receipts.length - 1500);
  const stages = perStage.map(stageRow);
  const calls = receipts.slice(last).map((item, i) => receiptRow(item, i + last));
  return { stages, calls, omitted: last, models: compact(calls.map(r => r.model)) };
}

export function remapEvents(run, roles, agents, entries) {
  const traces = tracesOf(run);
  for (const entry of entries) {
    const linked = roles.get(entry.node);
    if (linked && entry.role === traces[entry.node]?.agentRole) entry.role = linked;
  }
  for (const call of callsOf(run)) {
    const match = agents.find(a => a.role === call.role);
    if (match && call.nodeId && !match.stages.includes(call.nodeId)) match.stages.push(clean(call.nodeId, 80));
  }
}
