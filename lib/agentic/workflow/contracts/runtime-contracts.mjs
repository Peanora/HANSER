/* eslint-disable complexity */
import { createHash } from 'node:crypto';

/**
 * Versioned, JSON-safe contracts shared by the dynamic supervisor, workers and
 * verification stages. These helpers deliberately contain no I/O or model
 * calls. They normalize data at the boundary and fail closed on malformed
 * protocol messages.
 */
export const RUNTIME_CONTRACT_VERSION = 1;

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,119}$/u;
const COMMIT_RE = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/iu;
const TASK_STATUSES = new Set(['pending', 'running', 'passed', 'failed', 'blocked', 'held', 'skipped']);
const EVIDENCE_STATUSES = new Set(['observed', 'verified', 'unverified', 'invalidated', 'superseded']);
const CHECKPOINT_STATUSES = new Set(['pending', 'passed', 'failed', 'blocked', 'skipped']);
const DECISION_ACTIONS = new Set([
  'meeting', 'spec', 'planning', 'design_review', 'coding', 'api_test', 'e2e_test', 'review', 'release',
  'repair', 'diagnose', 'joint', 'replan', 'add_tasks', 'probe', 'browser', 'supplement', 'audit_qa',
  'recall', 'consult', 'inspect', 'advise', 'hold', 'ask_human', 'retry', 'reassign', 'split', 'assist', 'wait',
]);

function contractError(message, details = {}) {
  return Object.assign(new Error(message), {
    code: 'runtime_contract_violation',
    failureClass: 'contract_violation',
    ...details,
  });
}

function object(value, name) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw contractError(`${name} 必须为 JSON 对象。`, { field: name });
  }
  return value;
}

function text(value, field, { required = false, max = 240 } = {}) {
  if (value === undefined || value === null) {
    if (required) throw contractError(`${field} 不能为空。`, { field });
    return '';
  }
  if (typeof value !== 'string' || !value.trim()) {
    if (!required && value === '') return '';
    throw contractError(`${field} 必须为非空字符串。`, { field });
  }
  return value.trim().slice(0, max);
}

function id(value, field, { required = true } = {}) {
  const out = text(value, field, { required, max: 120 });
  if (!out) return '';
  if (!ID_RE.test(out)) throw contractError(`${field} 含有非法标识符。`, { field, value: out });
  return out;
}

function list(value, field, { required = false, maxItems = 32, maxLen = 160 } = {}) {
  if (value === undefined || value === null) {
    if (required) throw contractError(`${field} 必须为非空数组。`, { field });
    return [];
  }
  if (!Array.isArray(value) || (required && value.length === 0) || value.length > maxItems) {
    throw contractError(`${field} 必须为不超过 ${maxItems} 项的字符串数组。`, { field });
  }
  const out = [];
  for (const item of value) {
    if (typeof item !== 'string' || !item.trim()) {
      throw contractError(`${field} 不能包含空值。`, { field });
    }
    const valueText = item.trim().slice(0, maxLen);
    if (!out.includes(valueText)) out.push(valueText);
  }
  return out;
}

function commit(value, field = 'commit', required = false) {
  if (value === undefined || value === null || value === '') {
    if (required) throw contractError(`${field} 缺少版本绑定。`, { field });
    return null;
  }
  const out = text(value, field, { max: 64 });
  if (!COMMIT_RE.test(out)) throw contractError(`${field} 必须是 Git commit SHA。`, { field });
  return out.toLowerCase();
}

function now(value) {
  if (value === undefined || value === null) return new Date().toISOString();
  const out = text(value, 'createdAt', { max: 64 });
  if (Number.isNaN(Date.parse(out))) throw contractError('createdAt 必须是有效时间。', { field: 'createdAt' });
  return new Date(out).toISOString();
}

function hash(value) {
  return createHash('sha256').update(JSON.stringify(value), 'utf8').digest('hex');
}

function checkDag(nodes) {
  const ids = new Set(nodes.map(node => node.id));
  for (const node of nodes) {
    for (const dep of node.dependsOn) {
      if (!ids.has(dep)) throw contractError(`工作流节点 ${node.id} 依赖不存在的节点 ${dep}。`, { field: 'dependsOn' });
      if (dep === node.id) throw contractError(`工作流节点 ${node.id} 不能依赖自身。`, { field: 'dependsOn' });
    }
  }
  const visiting = new Set();
  const visited = new Set();
  const visit = nodeId => {
    if (visiting.has(nodeId)) throw contractError('WorkflowDefinition 依赖图存在环。', { field: 'nodes' });
    if (visited.has(nodeId)) return;
    visiting.add(nodeId);
    const node = nodes.find(row => row.id === nodeId);
    for (const dep of node.dependsOn) visit(dep);
    visiting.delete(nodeId);
    visited.add(nodeId);
  };
  nodes.forEach(node => visit(node.id));
}

export function validateWorkflowDefinition(raw, options = {}) {
  const input = object(raw, 'WorkflowDefinition');
  const workflowId = id(input.workflowId ?? input.id, 'workflowId');
  const nodesRaw = input.nodes ?? input.stages;
  if (!Array.isArray(nodesRaw) || nodesRaw.length === 0 || nodesRaw.length > 128) {
    throw contractError('WorkflowDefinition.nodes 必须包含 1 至 128 个节点。', { field: 'nodes' });
  }
  const seen = new Set();
  const nodes = nodesRaw.map((rawNode, index) => {
    const row = object(rawNode, `nodes[${index}]`);
    const nodeId = id(row.id ?? row.nodeId, `nodes[${index}].id`);
    if (seen.has(nodeId)) throw contractError(`WorkflowDefinition 节点重复：${nodeId}。`, { field: 'nodes' });
    seen.add(nodeId);
    return {
      id: nodeId,
      title: text(row.title ?? nodeId, `nodes[${index}].title`, { max: 180 }),
      dependsOn: list(row.dependsOn, `nodes[${index}].dependsOn`, { maxItems: 32, maxLen: 120 }),
      writePaths: list(row.writePaths, `nodes[${index}].writePaths`, { maxItems: 256, maxLen: 512 }),
      requirementIds: list(row.requirementIds, `nodes[${index}].requirementIds`, { maxItems: 64, maxLen: 120 }),
      enabled: row.enabled !== false,
    };
  });
  checkDag(nodes);
  const maxWorkers = Number(input.maxWorkers ?? 1);
  if (!Number.isInteger(maxWorkers) || maxWorkers < 1 || maxWorkers > 32) {
    throw contractError('WorkflowDefinition.maxWorkers 必须在 1 至 32 之间。', { field: 'maxWorkers' });
  }
  const out = {
    schemaVersion: RUNTIME_CONTRACT_VERSION,
    workflowId,
    title: text(input.title ?? workflowId, 'title', { max: 180 }),
    executionMode: text(input.executionMode ?? 'brownfield', 'executionMode', { max: 64 }),
    dispatchPolicy: text(input.dispatchPolicy ?? 'supervisor-v1', 'dispatchPolicy', { max: 64 }),
    maxWorkers,
    failFast: input.failFast === true,
    nodes,
    definitionHash: '',
  };
  out.definitionHash = hash({ ...out, definitionHash: undefined });
  if (options.returnFrozen === false) return out;
  return Object.freeze(out);
}

export function validateTaskContract(raw, options = {}) {
  const input = object(raw, 'TaskContract');
  const taskId = id(input.taskId ?? input.id, 'taskId');
  const out = {
    schemaVersion: RUNTIME_CONTRACT_VERSION,
    taskId,
    title: text(input.title, 'title', { required: true, max: 240 }),
    owner: text(input.owner, 'owner', { required: true, max: 120 }),
    writePaths: list(input.writePaths, 'writePaths', { required: true, maxItems: 256, maxLen: 512 }),
    readPaths: list(input.readPaths, 'readPaths', { maxItems: 256, maxLen: 512 }),
    dependsOn: list(input.dependsOn, 'dependsOn', { maxItems: 64, maxLen: 120 }),
    requirementIds: list(input.requirementIds, 'requirementIds', { maxItems: 64, maxLen: 120 }),
    acceptance: list(input.acceptance, 'acceptance', { required: true, maxItems: 32, maxLen: 400 }),
    baseCommit: commit(input.baseCommit ?? input.commit, 'baseCommit', options.requireCommit === true),
    status: input.status === undefined ? 'pending' : text(input.status, 'status', { max: 32 }),
  };
  if (!TASK_STATUSES.has(out.status)) throw contractError(`TaskContract.status 不受支持：${out.status}。`, { field: 'status' });
  return options.returnFrozen === false ? out : Object.freeze(out);
}

/**
 * Validate a whole task set and make file ownership explicit. A path may have
 * one primary writer. Additional writers require an explicit serial handoff
 * policy so the scheduler never has to guess which task owns the mutation.
 */
export function validateTaskContractSet(rawTasks, options = {}) {
  if (!Array.isArray(rawTasks) || rawTasks.length === 0 || rawTasks.length > 256) {
    throw contractError('TaskContractSet 必须包含 1 至 256 张任务卡。', { field: 'tasks' });
  }
  const tasks = rawTasks.map(task => validateTaskContract(task, options));
  const ids = new Set();
  const owners = new Map();
  for (const task of tasks) {
    if (ids.has(task.taskId)) throw contractError(`任务重复：${task.taskId}。`, { field: 'taskId' });
    ids.add(task.taskId);
    for (const path of task.writePaths) {
      const existing = owners.get(path) || [];
      existing.push({ taskId: task.taskId, owner: task.owner });
      owners.set(path, existing);
    }
  }
  const conflicts = [...owners.entries()]
    .filter(([, rows]) => rows.length > 1)
    .map(([path, rows]) => ({ path, writers: rows }));
  if (conflicts.length && options.sharedWritePolicy !== 'serial_handoff') {
    throw contractError(`任务写入范围存在多个主负责人：${conflicts.map(item => item.path).join('、')}。`, {
      field: 'writePaths',
      conflicts,
    });
  }
  const byId = new Map(tasks.map(task => [task.taskId, task]));
  for (const task of tasks) {
    for (const dependency of task.dependsOn) {
      if (!byId.has(dependency)) throw contractError(`任务 ${task.taskId} 依赖不存在：${dependency}。`, { field: 'dependsOn' });
    }
  }
  return Object.freeze({
    schemaVersion: RUNTIME_CONTRACT_VERSION,
    tasks,
    ownership: Object.fromEntries([...owners.entries()].map(([path, rows]) => [path, rows[0]])),
    conflicts,
    sharedWritePolicy: conflicts.length ? 'serial_handoff' : 'exclusive',
  });
}

export function validateHandoffContract(raw, options = {}) {
  const input = object(raw, 'HandoffContract');
  const out = {
    schemaVersion: RUNTIME_CONTRACT_VERSION,
    handoffId: id(input.handoffId ?? input.id ?? `handoff-${Date.now()}`, 'handoffId'),
    runId: text(input.runId, 'runId', { required: options.requireRunId === true, max: 160 }) || null,
    from: id(input.from ?? input.fromNode, 'from'),
    to: id(input.to ?? input.toNode, 'to'),
    commit: commit(input.commit ?? input.candidateCommit, 'commit', options.requireCommit === true),
    taskIds: list(input.taskIds, 'taskIds', { maxItems: 64, maxLen: 120 }),
    factIds: list(input.factIds ?? input.fact_ids, 'factIds', { maxItems: 64, maxLen: 160 }),
    evidenceIds: list(input.evidenceIds ?? input.evidence_ids, 'evidenceIds', { maxItems: 64, maxLen: 160 }),
    constraints: list(input.constraints, 'constraints', { maxItems: 32, maxLen: 400 }),
    acceptance: list(input.acceptance ?? input.successChecks, 'acceptance', { maxItems: 32, maxLen: 400 }),
    createdAt: now(input.createdAt),
  };
  if (!out.taskIds.length && !out.factIds.length && !out.evidenceIds.length) {
    throw contractError('HandoffContract 至少需要一个任务、事实或证据引用。', { field: 'taskIds' });
  }
  return options.returnFrozen === false ? out : Object.freeze(out);
}

export function validateEvidenceFrame(raw, options = {}) {
  const input = object(raw, 'EvidenceFrame');
  const status = input.status === undefined ? 'observed' : text(input.status, 'status', { max: 32 });
  if (!EVIDENCE_STATUSES.has(status)) throw contractError(`EvidenceFrame.status 不受支持：${status}。`, { field: 'status' });
  const out = {
    schemaVersion: RUNTIME_CONTRACT_VERSION,
    evidenceId: id(input.evidenceId ?? input.id, 'evidenceId'),
    kind: text(input.kind, 'kind', { required: true, max: 64 }),
    status,
    commit: commit(input.commit ?? input.gitCommit, 'commit', options.requireCommit === true),
    taskIds: list(input.taskIds ?? input.task_ids, 'taskIds', { maxItems: 64, maxLen: 120 }),
    requirementIds: list(input.requirementIds ?? input.requirement_ids, 'requirementIds', { maxItems: 64, maxLen: 120 }),
    summary: text(input.summary, 'summary', { required: true, max: 600 }),
    source: input.source && typeof input.source === 'object' && !Array.isArray(input.source) ? { ...input.source } : null,
    observedAt: now(input.observedAt ?? input.createdAt),
  };
  out.evidenceHash = text(input.evidenceHash, 'evidenceHash', { max: 128 }) || hash({ ...out, evidenceHash: undefined });
  return options.returnFrozen === false ? out : Object.freeze(out);
}

export function validateBehaviorCheckpoint(raw, options = {}) {
  const input = object(raw, 'BehaviorCheckpoint');
  const status = input.status === undefined ? 'pending' : text(input.status, 'status', { max: 32 });
  if (!CHECKPOINT_STATUSES.has(status)) throw contractError(`BehaviorCheckpoint.status 不受支持：${status}。`, { field: 'status' });
  const out = {
    schemaVersion: RUNTIME_CONTRACT_VERSION,
    checkpointId: id(input.checkpointId ?? input.id, 'checkpointId'),
    // Behavior identifiers often carry a namespace such as browser:home or
    // api.contract.v2. Keep them bounded and explicit while allowing the
    // punctuation used by existing test and probe registries.
    behaviorId: text(input.behaviorId ?? input.testId ?? input.caseId, 'behaviorId', { required: true, max: 160 }),
    commit: commit(input.commit ?? input.gitCommit, 'commit', options.requireCommit === true),
    status,
    actualExecuted: input.actualExecuted === true,
    evidenceIds: list(input.evidenceIds ?? input.evidence_ids, 'evidenceIds', { maxItems: 64, maxLen: 160 }),
    command: text(input.command, 'command', { max: 400 }) || null,
    summary: text(input.summary, 'summary', { max: 600 }) || null,
    capturedAt: now(input.capturedAt ?? input.createdAt),
  };
  if (out.status === 'passed' && !out.actualExecuted) {
    throw contractError('BehaviorCheckpoint 只有实际执行后才能标记 passed。', { field: 'actualExecuted' });
  }
  return options.returnFrozen === false ? out : Object.freeze(out);
}

export function validateSupervisorDecision(raw, options = {}) {
  const input = object(raw, 'SupervisorDecision');
  const action = text(input.action, 'action', { required: true, max: 64 });
  const allowed = options.allowedActions instanceof Set ? options.allowedActions : new Set(options.allowedActions || DECISION_ACTIONS);
  if (!allowed.has(action)) throw contractError(`SupervisorDecision.action 不受支持：${action}。`, { field: 'action' });
  const out = {
    schemaVersion: RUNTIME_CONTRACT_VERSION,
    decisionId: id(input.decisionId ?? input.id ?? `decision-${Date.now()}`, 'decisionId'),
    action,
    target: input.target && typeof input.target === 'object' && !Array.isArray(input.target)
      ? { ...input.target }
      : (typeof input.target === 'string' && input.target.trim() ? { ref: input.target.trim().slice(0, 160) } : null),
    factIds: list(input.factIds ?? input.fact_ids, 'factIds', { maxItems: 64, maxLen: 160 }),
    evidenceIds: list(input.evidenceIds ?? input.evidence_ids, 'evidenceIds', { maxItems: 64, maxLen: 160 }),
    preconditions: list(input.preconditions, 'preconditions', { maxItems: 16, maxLen: 400 }),
    successChecks: list(input.successChecks ?? input.success_checks, 'successChecks', { maxItems: 16, maxLen: 400 }),
    reason: text(input.reason, 'reason', { required: options.requireReason !== false, max: 800 }),
    createdAt: now(input.createdAt),
  };
  if (options.requireEvidence && !out.factIds.length && !out.evidenceIds.length) {
    throw contractError('SupervisorDecision 需要至少一个 factIds 或 evidenceIds。', { field: 'factIds' });
  }
  if (options.requireTarget && !out.target) throw contractError('SupervisorDecision 缺少 target。', { field: 'target' });
  return options.returnFrozen === false ? out : Object.freeze(out);
}

export const createWorkflowDefinition = validateWorkflowDefinition;
export const createTaskContract = validateTaskContract;
export const createHandoffContract = validateHandoffContract;
export const createEvidenceFrame = validateEvidenceFrame;
export const createBehaviorCheckpoint = validateBehaviorCheckpoint;
export const createSupervisorDecision = validateSupervisorDecision;

export { contractError };
