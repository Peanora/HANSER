import { createHash } from 'node:crypto';
import { isWithinTaskRepairScope } from './supervisor-diagnosis.mjs';
import { effectiveTaskWritePaths } from './scope-amendment.mjs';
import { assertNoModelPolicyOverrides, attachPlatformPlanEnvelope } from './typed-plan.mjs';
import { resolveTeamTaskQueue } from './task-queue-adapter.mjs';
import { validateTaskContractSet } from './contracts/runtime-contracts.mjs';

const key = value => String(value || '').trim().normalize('NFC').toLowerCase();
const paths = task => task.writePaths || [];
const intersects = (a, b) => (a || []).some(x => b?.includes(x));
export const planDigest = tasks => createHash('sha256').update(JSON.stringify(tasks)).digest('hex');

const asContractList = (value, fallback = []) => Array.isArray(value) && value.length
  ? [...value].map(item => String(item).trim()).filter(Boolean).slice(0, 32)
  : fallback;

function legacyTaskContract(task) {
  const taskId = String(task?.id || '').trim();
  const owner = String(task.owner || taskId).trim() || taskId;
  return {
    schemaVersion: 1,
    taskId,
    owner,
    writePaths: [...new Set(effectiveTaskWritePaths(task).map(path => String(path || '').trim()).filter(Boolean))],
    dependsOn: [...new Set((task.dependsOn || []).map(id => String(id).trim()).filter(Boolean))],
    acceptance: asContractList(task.acceptance, ['worker completion and verification']),
  };
}

function registerOwnedPath(files, contract, rawPath) {
  const normalized = key(rawPath);
  const entry = files[normalized] ||= {
    path: rawPath, primaryTaskId: contract.taskId, primaryOwner: contract.owner,
    taskIds: [], owners: [], handoffRequired: false,
  };
  if (!entry.taskIds.includes(contract.taskId)) entry.taskIds.push(contract.taskId);
  if (!entry.owners.includes(contract.owner)) entry.owners.push(contract.owner);
  entry.handoffRequired ||= entry.taskIds.length > 1;
}

function sharedConflict(entry) {
  return {
    code: 'shared_write_path', path: entry.path,
    primaryTaskId: entry.primaryTaskId, primaryOwner: entry.primaryOwner,
    contenderTaskIds: entry.taskIds.slice(1),
    contenderOwners: entry.owners.filter(owner => owner !== entry.primaryOwner),
    resolution: 'serial_handoff',
    reason: `共享文件 ${entry.path} 由 ${entry.primaryTaskId}（${entry.primaryOwner}）先写入，后续任务必须串行交接。`,
  };
}

function validateLegacyContractSet(taskContracts, total) {
  if (taskContracts.length !== total || taskContracts.some(task => !task.writePaths.length)) return null;
  try {
    return validateTaskContractSet(taskContracts, { sharedWritePolicy: 'serial_handoff' });
  } catch {
    return null;
  }
}

/**
 * Derive deterministic write ownership from legacy cards. The first card is
 * primary and later cards sharing a path receive a serial handoff marker.
 */
export function buildTaskContractSet(tasks) {
  const files = Object.create(null);
  const taskContracts = [];
  for (const task of Array.isArray(tasks) ? tasks : []) {
    const contract = legacyTaskContract(task);
    if (!contract.taskId) continue;
    taskContracts.push(contract);
    for (const path of contract.writePaths) registerOwnedPath(files, contract, path);
  }
  const conflicts = Object.values(files).filter(entry => entry.handoffRequired).map(sharedConflict);
  const ownership = Object.fromEntries(Object.entries(files).map(([path, entry]) => [path, {
    taskId: entry.primaryTaskId, owner: entry.primaryOwner,
    taskIds: [...entry.taskIds], owners: [...entry.owners],
  }]));
  return {
    schemaVersion: 1, tasks: taskContracts, files, ownership, conflicts,
    hasConflicts: conflicts.length > 0,
    protocolValidation: validateLegacyContractSet(taskContracts, Array.isArray(tasks) ? tasks.length : 0),
  };
}

function taskWriteConflict(state, a, b) {
  if (!a || !b || a.id === b.id) return false;
  const ownership = state?.writeOwnership?.files;
  const aPaths = effectiveTaskWritePaths(a);
  const bPaths = new Set(effectiveTaskWritePaths(b).map(path => key(path)));
  return aPaths.some(path => {
    const normalized = key(path);
    if (!bPaths.has(normalized)) return false;
    const entry = ownership?.[normalized];
    return !entry || entry.taskIds?.includes(a.id) && entry.taskIds?.includes(b.id);
  });
}

function tasksConflict(io, a, b) {
  return Boolean(io.conflict?.(a, b)) || taskWriteConflict(io.state, a, b);
}

function attachTaskContractState(tasks, state) {
  const contractSet = buildTaskContractSet(tasks);
  state.taskContractSet = contractSet;
  state.writeOwnership = contractSet;
  state.sharedWriteConflicts = contractSet.conflicts;
  const byId = new Map(contractSet.tasks.map(contract => [contract.taskId, contract]));
  for (const task of tasks) {
    const contract = byId.get(task.id);
    task.writeOwnership = contract?.writePaths.map(path => {
      const entry = contractSet.files[key(path)];
      return {
        path,
        role: entry?.primaryTaskId === task.id ? 'primary' : 'serial_handoff',
        primaryTaskId: entry?.primaryTaskId || task.id,
        primaryOwner: entry?.primaryOwner || task.owner,
      };
    }) || [];
  }
  return contractSet;
}

function validateGraph(tasks) {
  const pending = new Set(tasks.map(t => t.id));
  if (pending.size !== tasks.length || tasks.some(t => !t.id)) throw Error('任务编号缺失或重复');
  const done = new Set();
  while (pending.size) {
    const ready = tasks.filter(t => pending.has(t.id) && (t.dependsOn || []).every(d => done.has(d)));
    if (!ready.length) throw Error('任务依赖有环或缺少前置任务：' + [...pending].join(', '));
    for (const t of ready) { done.add(t.id); pending.delete(t.id); }
  }
}

function replacement(task, team, busy) {
  const affinity = other => Number(intersects(task.requirementIds, other.requirementIds)) * 4
    + Number(intersects(task.sharedEntities, other.sharedEntities)) * 2
    + Number(Boolean(task.taskRole && task.taskRole === other.taskRole));
  const candidates = team.filter(t => t.owner && key(t.owner) !== key(task.owner) && !busy.has(key(t.owner)));
  candidates.sort((a,b) => affinity(b) - affinity(a));
  return candidates[0]?.owner || task.owner;
}

function insertPart(team, task, advice, owner) {
  const id = task.id + '.part1';
  if (task.parentId || (task.repairPaths && (task.repairPaths.length < 2 || !task.repairPaths.includes(advice.path))) || team.some(t => t.id === id) || new Set(paths(task)).size < 2 ||
      !paths(task).includes(advice.path)) throw Error('主管拆分必须保留原任务，且只能移交原卡内的一项写入范围');
  const part = { ...task, id, parentId:task.id, owner, attempts:0, reason:advice.reason, workflowModule:undefined, title:String(advice.title || task.title).slice(0,180),
    writePaths:[advice.path], dependsOn:[...(task.dependsOn || [])], description:String(advice.reason || task.description || '') };
  if (task.repairPaths) {
    part.repairPaths = [advice.path];
    task.repairPaths = task.repairPaths.filter(p=>p!==advice.path);
  }
  task.writePaths = paths(task).filter(p => p !== advice.path);
  task.dependsOn = [...(task.dependsOn || []), id];
  team.push(part);
  return part;
}

function resolveOwner(advice,task,roster,owner,specialists=[]) {
  const assignee = advice.action === 'retry' ? task.owner : advice.owner || owner;
  if (task.fixedOwner && assignee !== task.owner && advice.action !== 'retry') throw Error('不能调整指定负责人');
  if (!specialists.includes(assignee) && !roster.some(t => t.owner === assignee) && assignee !== task.owner) throw Error('主管指定了团队外的负责人');
  return assignee;
}

// A repair may need a previously accepted card that was outside the first
// diagnosis. Bring that card back with its original scope, never lend paths.
function canAssist(tasks, helper, repair) {
  if (!helper?.writePaths?.length) return false;
  const queued = tasks.find(t=>t.id===helper.id);
  return !queued || Boolean(repair && !queued.attempts && !queued.parentId);
}

function enlist(tasks, blocked, roster, advice, repair) {
  const selected = advice.taskIds ?? [advice.taskId];
  if (!Array.isArray(selected) || !selected.length || new Set(selected).size !== selected.length)
    throw Error('协作任务缺失或重复。');
  const reason = String(advice.reason || '').slice(0,600);
  if (!reason) throw Error('协作任务缺少故障依据。');
  const ids = new Set([...tasks.map(t=>t.id),...selected]);
  const helpers = selected.map(id=>{
    const helper = roster.find(t=>t.id===id);
    if (id===blocked.id || !canAssist(tasks,helper,repair)) throw Error('协作任务必须是可调度的原任务。');
    // A repair starts from an integrated commit. Only the direct edge to
    // the blocked card may be reversed. Validate everything before mutation.
    const dependsOn=(helper.dependsOn || []).filter(dep=>ids.has(dep) && !(repair && dep===blocked.id));
    return {...structuredClone(helper),attempts:0,recovered:false,reason,dependsOn};
  });
  const needs=[...new Set([...blocked.dependsOn,...selected])];
  validateGraph([...tasks.filter(t=>!selected.includes(t.id)).map(t=>t===blocked?{...t,dependsOn:needs}:t),...helpers]);
  blocked.dependsOn=needs;
  for(const helper of helpers){
    const queued=tasks.find(t=>t.id===helper.id);
    if(queued) Object.assign(queued,helper);
    else tasks.push(helper);
  }
}

function exhaustedAttempts(worker, task, io) {
  if (io.workerRounds) return task.attempts >= io.workerRounds;
  return task.recovered && !worker.layerRetry;
}

function safeToRetry(worker,task,io) {
  if (worker.retryBlocked || io.failFast || io.pausing?.()) return false;
  if (exhaustedAttempts(worker, task, io)) return false;
  if (worker.uncertain || /unauthorized|access denied|EACCES|EPERM|token budget|预算|ENOSPC|未确认|AbortError|LicenseClient/iu.test(worker.error || '')) return false;
  // A no-write handoff can describe its own limited write permission. It
  // still cannot grant access, change the roster or retry an OS denial.
  const reason = worker.error || '';
  const scope = worker.splitRequest ? reason.replace(/(?:本卡|当前任务|本任务|当前卡)(?:的)?写入权限/gu,'本卡范围') : reason;
  if (scope.includes('权限')) return false;
  return worker.splitRequest === true || !/越界|超出.*范围/iu.test(scope);
}

function waitReason(task, tasks, done, active) {
  const deps = task.dependsOn.filter(id=>!done.has(id));
  if (deps.length) return '等待 ' + deps.join('、');
  const occupied = tasks.find(t=>active.has(t.id) && key(t.owner) === key(task.owner));
  if (occupied) return '负责人正在处理 ' + occupied.id;
  return '等待空闲席位或写入范围释放';
}

function selectDispatchBatch(io, available, done, limit) {
  const batch = [];
  for (const candidate of io.select(available, done, limit)) {
    if (batch.length >= limit) break;
    if (batch.some(other => tasksConflict(io, other, candidate))) continue;
    batch.push(candidate);
  }
  return batch;
}

function lendExperiencedSeat(io, ready, batch, reserved, experienced, limit) {
  for (const task of ready) {
    if (batch.length >= limit) break;
    const eligible = !task.fixedOwner && !task.assignedOwner && !batch.includes(task)
      && reserved.some(row => key(row.owner) === key(task.owner));
    if (!eligible) continue;
    const peer = experienced.find(row => row.owner
      && !reserved.some(item => key(item.owner) === key(row.owner))
      && (intersects(row.sharedEntities, task.sharedEntities)
        || intersects(row.requirementIds, task.requirementIds)
        || (row.taskRole && row.taskRole === task.taskRole))
      && !reserved.some(item => tasksConflict(io, item, { ...task, owner: row.owner })));
    if (!peer) continue;
    task.reason = [task.reason, task.owner + ' 忙碌，由已完成相关工作的 ' + peer.owner + ' 接手']
      .filter(Boolean).join(' · ');
    task.owner = peer.owner;
    reserved.push(task);
    batch.push(task);
  }
}

// Only lend an idle developer with matching experience. Explicit owners remain pinned.
function planBatch(io, tasks, done, occupied, failed, limit) {
  const pending = tasks.filter(t=>!done.has(t.id) && !failed.has(t.id) && !occupied.includes(t));
  const children = new Map(pending.map(t=>[t.id,[]]));
  for (const t of pending) for (const dep of t.dependsOn) children.get(dep)?.push(t);
  const depths = new Map();
  function depth(t) {
    if (!depths.has(t)) depths.set(t,1 + Math.max(0,...children.get(t.id).map(depth)));
    return depths.get(t);
  }
  const ready = pending.filter(t=>t.dependsOn.every(dep=>done.has(dep)))
    .sort((a,b)=>depth(b)-depth(a) || children.get(b.id).length-children.get(a.id).length);
  const available = ready.filter(t=>!occupied.some(other=>tasksConflict(io, other, t)));
  const batch = selectDispatchBatch(io, available, done, limit);
  if (io.failFast || batch.length >= limit) return batch;
  const reserved = [...occupied,...batch];
  const experienced = [...tasks.filter(t=>done.has(t.id)),...(io.repair ? io.roster || [] : [])];
  lendExperiencedSeat(io, ready, batch, reserved, experienced, limit);
  return batch;
}

function assignment(task) {
  const snapshot = structuredClone(task);
  const basePaths = effectiveTaskWritePaths(task);
  if (snapshot.repairPaths) {
    if (!snapshot.repairPaths.length || snapshot.repairPaths.some(file => !isWithinTaskRepairScope(basePaths, file)))
      throw Error('返工写入范围必须来自原卡。');
    const movedBasenames = new Set(snapshot.repairPaths.map(p => String(p).split('/').pop()));
    const relocatedOriginals = basePaths.filter(p => movedBasenames.has(String(p).split('/').pop()));
    snapshot.writePaths = [...new Set([...snapshot.repairPaths, ...relocatedOriginals])];
  } else if (snapshot.approvedAmendmentPaths?.length) {
    snapshot.writePaths = basePaths;
  }
  return snapshot;
}

function waitForDependencies(tasks, task, advice, team) {
  const ids = advice.taskIds ?? [advice.taskId];
  if (!Array.isArray(ids) || !ids.length || !String(advice.reason || '').trim() ||
      ids.some(id=>!team.some(row=>row.id===id && row.canWait)))
    throw Error('等待必须指定可等待的任务和原因');
  const dependsOn = [...new Set([...task.dependsOn,...ids])];
  validateGraph(tasks.map(t=>t===task?{...task,dependsOn}:t));
  task.dependsOn = dependsOn;
}

function teamRows(tasks, done, active, failed, workers) {
  return Object.fromEntries(tasks.map(t => {
    const evidence = workers.find(w => w.taskId === t.id && ['passed','unchanged_ok'].includes(w.status));
    const status = done.has(t.id) ? evidence?.status || 'passed' : active.has(t.id) ? 'running' : failed.has(t.id) ? 'failed' : 'pending';
    return [t.id,{ status, skipped:evidence?.skipped, owner:t.owner, layer:t.turn ?? 0, commitSha:evidence?.commitSha,
      writtenFiles:evidence?.filesModified, reason:status === 'pending' ? waitReason(t,tasks,done,active) : t.reason || '', codingRounds:t.attempts || 0 }];
  }));
}

function prepareTeam(input, state = {}) {
  const tasks = structuredClone(input);
  validateGraph(tasks);
  for (const task of tasks) {
    task.dependsOn ||= [];
    task.owner ||= task.id;
  }
  attachTaskContractState(tasks, state);
  return tasks;
}

const TEAM_SUPERVISOR_ACTIONS = Object.freeze(['hold', 'split', 'reassign', 'retry', 'assist', 'wait']);

function applySupervisorAdvice(tasks, task, decision, { io, failed, state }) {
  const { advice, roster, owner } = decision;
  assertNoModelPolicyOverrides(advice);
  if (!TEAM_SUPERVISOR_ACTIONS.includes(advice?.action)) throw Error('主管返回了未知的派工动作');
  attachPlatformPlanEnvelope(advice, {
    allowedActions: TEAM_SUPERVISOR_ACTIONS,
    commit: state.currentHead ?? null,
    maxWorkers: io.width,
    allowedTaskIds: tasks.map(t => t.id),
  });
  if (advice.action === 'hold') {
    task.reason = String(advice.reason || task.reason).slice(0, 600);
    return advice;
  }
  io.onRetry?.({ taskId: task.id, round: task.attempts, head: state.currentHead, action: advice.action, failure: task.reason });
  if (advice.action === 'wait') waitForDependencies(tasks, task, advice, decision.team);
  if (advice.action === 'assist') enlist(tasks, task, roster, advice, io.repair);
  const assignee = ['wait', 'assist'].includes(advice.action) ? task.owner : resolveOwner(advice, task, roster, owner, io.specialists);
  const prior = task.owner;
  if (advice.action === 'split') insertPart(tasks, task, advice, assignee).assignedOwner = Boolean(advice.owner);
  if (['retry', 'reassign'].includes(advice.action)) task.assignedOwner = true;
  if (advice.action === 'reassign') task.owner = assignee;
  task.recovered = true;
  task.reason = [prior, advice.action, advice.reason || task.reason].join(' · ').slice(0, 600);
  failed.delete(task.id);
  state.fallbackIds.push(task.id);
  return advice;
}

function claimDispatchBatch(queue, candidates) {
  if (!queue) return candidates.map(task => ({ task, lease: null }));
  queue.clearDispatchContention();
  const claimed = [];
  for (const task of candidates) {
    const res = queue.claimForDispatch(task, { workerId: `worker-${task.owner || task.id}` });
    if (res.allowed) claimed.push({ task, lease: res.lease });
  }
  if (claimed.length) queue.resetWaitClock();
  return claimed;
}

function settleQueueOnExit(queue, signal, active) {
  if (!queue) return;
  queue.stopAllHeartbeats();
  if (signal?.aborted) {
    if (signal.reason?.message === 'server_shutdown') queue.snapshot();
    else queue.cancel(signal.reason?.message || 'aborted');
    return;
  }
  for (const job of active.values()) {
    if (job.lease) queue.fail(job.task, job.lease, { error: 'aborted_by_team_exit' });
  }
}

function buildConsultRoster(tasks, io, running, done, active, failed, task) {
  const busy = new Set(running.map(t => key(t.owner)));
  const roster = [...new Map([...(io.roster || []), ...tasks].map(t => [t.id, t])).values()];
  const owner = task.fixedOwner ? task.owner : replacement(task, roster, busy);
  const team = roster.map(t => {
    const status = done.has(t.id) ? 'passed' : active.has(t.id) ? 'running' : failed.has(t.id) ? 'failed' : tasks.includes(t) ? 'pending' : 'outside';
    return {
      id: t.id, owner: t.owner, available: !busy.has(key(t.owner)), status, dependsOn: t.dependsOn,
      canWait: status === 'running' || status === 'pending', writePaths: t.writePaths, canAssist: canAssist(tasks, t, io.repair),
    };
  });
  return { roster, owner, team };
}

function isShutdownAbort(signal) {
  return Boolean(signal?.aborted && signal.reason?.message === 'server_shutdown');
}

function failTaskLeaseUnlessShutdown(queue, signal, task, lease, error) {
  if (!isShutdownAbort(signal)) queue?.fail(task, lease, { error });
}

async function mergePassedWorker(io, task, worker, conflicts) {
  const files = await io.merge(worker);
  if (!files.length) return;
  io.layers?.conflict(worker, files);
  worker.error = '合并冲突 ' + files.join(', ');
  if (task.recovered) conflicts.push(...files);
}

function completeIntegratedTask(queue, task, worker, lease, head) {
  queue?.complete(task, lease, {
    commitSha: worker.commitSha || head,
    status: worker.status,
    filesModified: worker.filesModified || [],
  });
}

function settleTeamPause(io, queue, done, tasks) {
  if (!io.pausing?.() || done.size >= tasks.length) return null;
  queue?.pause('team_paused');
  return io.pause();
}

async function cleanupActiveJobs(active, io) {
  for (const job of active.values()) {
    const out = job.promise ? await job.promise : null;
    if (out?.worker) await io.cleanup(out.worker);
  }
}

// One writer owns the queue. Workers operate only on snapshots of their assignment.
export async function operateTeam(io) {
  const { state, width, signal } = io;
  const done = state.completedTaskIds;
  const tasks = prepareTeam(io.tasks, state);
  const queue = resolveTeamTaskQueue(io);
  if (queue) queue.initialize(tasks, { completedTaskIds: [...done], resumed: Boolean(io.resumed) });
  const active = new Map(), failed = new Set(), reviews = new Map();
  let supervisorReady = Promise.resolve();
  const abort = new AbortController();
  const token = signal ? AbortSignal.any([signal, abort.signal]) : abort.signal;
  let sequence = Math.max(0, ...tasks.map(t => t.turn || 0));
  const conflicts = [];
  const running = () => [...active.values()].map(job => job.task);
  const publish = reason => io.save(structuredClone(tasks), teamRows(tasks, done, active, failed, state.workers), reason);

  async function dispatch() {
    if (active.size >= width || io.pausing?.()) return;
    const candidates = planBatch(io, tasks, done, running(), failed, width - active.size);
    if (!candidates.length) return;
    const claimed = claimDispatchBatch(queue, candidates);
    if (!claimed.length) return;
    const turn = ++sequence;
    for (const { task: t, lease } of claimed) {
      t.turn = turn;
      t.attempts = (t.attempts || 0) + 1;
      t.reason ||= '依赖已满足，文件与负责人可用';
      active.set(t.id, { task: t, lease });
    }
    io.dispatch({ completed: done.size, taskIds: claimed.map(c => c.task.id), width, active: running().map(t => t.id) });
    await publish('派发 ' + claimed.map(({ task: t }) => t.id + ' → ' + t.owner).join('、'));
    token.throwIfAborted();
    for (const { task: t } of claimed) {
      const job = active.get(t.id);
      job.promise = Promise.resolve().then(() => io.run(assignment(t), state.currentHead, token))
        .then(worker => ({ task: t, worker }), error => ({ task: t, error }));
    }
  }

  async function consult(task, worker) {
    token.throwIfAborted();
    if (io.pausing?.()) return { advice: { action: 'hold', reason: worker.error } };
    const { roster, owner, team } = buildConsultRoster(tasks, io, running(), done, active, failed, task);
    const advice = await io.supervise?.({
      task: assignment(task), error: worker.error, team: structuredClone(team),
      specialists: [...(io.specialists || [])], head: state.currentHead,
      writeOwnership: structuredClone(state.writeOwnership || null),
      sharedWriteConflicts: structuredClone(state.sharedWriteConflicts || []),
    }) || { action: 'reassign', owner };
    return { advice, roster, owner, team };
  }

  async function decide({ task, decision, error }) {
    reviews.delete(task.id);
    token.throwIfAborted();
    if (error) throw error;
    const advice = applySupervisorAdvice(tasks, task, decision, { io, failed, state });
    attachTaskContractState(tasks, state);
    queue?.reconcileAfterDecision(tasks, task, advice);
    await publish(task.id + ' · ' + task.reason);
  }

  async function integrate(task, worker, lease) {
    const isOk = () => worker.status === 'passed' || worker.status === 'unchanged_ok';
    if (isOk()) queue?.beginVerification(task, lease);
    if (worker.status === 'passed') await mergePassedWorker(io, task, worker, conflicts);
    if (isOk()) await io.layers?.check(task, worker, tasks);
    if (!isOk()) {
      failed.add(task.id);
      task.reason = worker.error || '合并冲突';
      queue?.fail(task, lease, { error: task.reason });
      if (safeToRetry(worker, task, io)) {
        const review = supervisorReady.then(() => consult(task, worker))
          .then(decision => ({ task, decision, review: true }), error => ({ task, error, review: true }));
        supervisorReady = review.then(() => undefined);
        reviews.set(task.id, review);
      }
      return;
    }
    done.add(task.id);
    state.currentHead = await io.head();
    completeIntegratedTask(queue, task, worker, lease, state.currentHead);
  }

  async function finish({ task, worker, error }) {
    const lease = active.get(task.id)?.lease || null;
    active.delete(task.id);
    if (error) {
      failTaskLeaseUnlessShutdown(queue, signal, task, lease, error);
      throw error;
    }
    state.receipts.push(...worker.receipts);
    try {
      token.throwIfAborted();
      await integrate(task, worker, lease);
      token.throwIfAborted();
      state.workers.push(io.summary(worker));
      await publish(task.id + ' · ' + (done.has(task.id) ? '已集成' : task.reason));
    } catch (err) {
      failTaskLeaseUnlessShutdown(queue, signal, task, lease, err);
      throw err;
    } finally {
      await io.cleanup(worker);
    }
    if (worker.uncertain) throw Error('原生任务未确认完成，禁止自动重发，请核对用量和变更。');
    if (failed.size && io.failFast) throw Error(task.id + ' 已停止：' + task.reason);
  }

  try {
    for (;;) {
      token.throwIfAborted();
      await dispatch();
      if (!active.size && !reviews.size) {
        if (queue?.hasExternalResourceWait()) {
          await queue.waitForResourceRetry(token);
          continue;
        }
        break;
      }
      const jobs = [...active.values()].map(job => job.promise);
      const result = await Promise.race([...reviews.values(), ...(io.orderedMerge ? jobs.slice(0, 1) : jobs)]);
      if (result.review) await decide(result);
      else await finish(result);
    }
    await settleTeamPause(io, queue, done, tasks);
    if (failed.size || done.size !== tasks.length) return { failed: [...failed], conflicts };
    return null;
  } finally {
    abort.abort();
    await supervisorReady;
    await cleanupActiveJobs(active, io);
    settleQueueOnExit(queue, signal, active);
  }
}
