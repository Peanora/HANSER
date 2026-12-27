import { TASK_ROLES, analyzeParallelPlan } from '../coder/parallel-plan.mjs';
import { computeCpmSchedule, normalizeTaskEstimate } from '../schedule.mjs';
import { taskEntityNames } from '../shared-state.mjs';
import { normalizeCapability } from '../workflow/delegation.mjs';
import { normalizeStringList } from './fields.mjs';
import { sanitizePlannedFilePath, sanitizeRepositoryPath, stackFilePolicy } from './paths.mjs';

export const MAX_TASK_WRITE_PATHS = 3;
export const REPOSITORY_LAYERED_MAX_WRITE_PATHS = 6;

export function breaksCycle(tasksById, fromId, toId) {
  // Check whether `fromId` is reachable from `toId` via existing dependsOn links.
  const visited = new Set();
  const stack = [toId];
  while (stack.length) {
    const cur = stack.pop();
    if (cur === fromId) return true;
    if (visited.has(cur)) continue;
    visited.add(cur);
    const node = tasksById.get(cur);
    for (const dep of node?.dependsOn ?? []) stack.push(dep);
  }
  return false;
}

function resolveTaskWritePaths(item, repository, filePolicy) {
  const candidates = Array.isArray(item.writePaths)
    ? item.writePaths
    : (Array.isArray(item.suggestedFiles) ? item.suggestedFiles : []);
  if (repository) return [...new Set(candidates.map(sanitizeRepositoryPath).filter(Boolean))];
  const writePaths = [...new Set(candidates.map(p => sanitizePlannedFilePath(String(p), filePolicy)).filter(Boolean))];
  return writePaths.length || filePolicy ? writePaths : ['src/app.mjs'];
}

function normalizeOptionalTaskMeta(item, repository, filePolicy) {
  const rawRole = typeof item.taskRole === 'string' ? item.taskRole.trim().toLowerCase() : '';
  const taskRole = TASK_ROLES.includes(rawRole) ? rawRole : null;
  const sanitize = repository ? sanitizeRepositoryPath : p => sanitizePlannedFilePath(p, filePolicy);
  const ownedTestPath = sanitize(item.ownedTestPath);
  const sharedEntities = taskEntityNames(item);
  const milestone = typeof item.milestone === 'string' && item.milestone.trim() ? item.milestone.trim() : null;
  return {
    ...(item.scenarioIds ? {scenarioIds: normalizeStringList(item.scenarioIds)} : {}),
    ...(taskRole ? { taskRole } : {}),
    ...(milestone ? { milestone } : {}),
    ...(sharedEntities.length || Array.isArray(item.sharedEntities) ? { sharedEntities } : {}),
    ...(ownedTestPath ? { ownedTestPath } : {}),
  };
}

function buildRequirementSources(item, reqRefs) {
  const rawSources = item.requirementSources && typeof item.requirementSources === 'object' ? item.requirementSources : {};
  return Object.fromEntries(reqRefs.map(id => [id, rawSources[id] || 'explicit_plan']));
}

function attachInferredRequirements(cleaned, reqIds) {
  const covered = new Set(cleaned.flatMap(t => t.requirementIds));
  const missingReqs = reqIds.filter(id => !covered.has(id));
  if (!missingReqs.length) return;
  const target = cleaned.length > 1 ? cleaned[Math.min(1, cleaned.length - 1)] : cleaned[0];
  target.requirementIds = [...new Set([...target.requirementIds, ...missingReqs])];
  target.inferredRequirementIds = [...new Set([...(target.inferredRequirementIds ?? []), ...missingReqs])];
  target.requirementSources = { ...(target.requirementSources ?? {}) };
  for (const id of missingReqs) target.requirementSources[id] = 'system_inferred';
}

function taskCapability(item){return item.capability ? {capability:normalizeCapability(item.capability)} : {};}

function normalizeRawTaskItem(item, nextNum, usedIds, validReqSet, repository, filePolicy) {
  const fallbackId = `TASK-${String(nextNum).padStart(3, '0')}`;
  const rawId = typeof item.id === 'string' && /^TASK-\d+$/u.test(item.id.trim()) ? item.id.trim() : fallbackId;
  const id = usedIds.has(rawId) ? fallbackId : rawId;
  usedIds.add(id);

  const title = String(item.title || item.name || `开发任务 ${nextNum}`).trim();
  const phase = String(item.phase || item.group || '核心功能实现').trim();
  const owner = String(item.owner || item.role || '全栈工程师').trim();
  const description = String(item.description || title).trim();
  const reqRefs = normalizeStringList(item.requirementIds).filter(r => validReqSet.has(r));
  const acceptance = normalizeStringList(item.acceptance);
  const resolvedWritePaths = resolveTaskWritePaths(item, repository, filePolicy);
  const inputs = normalizeStringList(item.inputs);
  const outputs = normalizeStringList(item.outputs);

  const requirementSources = buildRequirementSources(item, reqRefs);

  return {
    id,
    title,
    description,
    phase,
    owner,
    ...normalizeOptionalTaskMeta(item, repository, filePolicy),
    dependsOn: [],
    _rawDependsOn: normalizeStringList(item.dependsOn),
    verification:item.verification,
    ...(item.experienceIds ? { experienceIds: normalizeStringList(item.experienceIds) } : {}),
    requirementIds: reqRefs,
    requirementSources,
    acceptance: acceptance.length ? acceptance : [`完成「${title}」并通过开发自测`],
    ...taskCapability(item),
    writePaths: resolvedWritePaths,
    suggestedFiles: resolvedWritePaths,
    inputs: inputs.length ? inputs : ['已确认的设计规格 spec.md'],
    outputs: outputs.length ? outputs : [`${title}对应源码与自测用例`],
    estimate: normalizeTaskEstimate(item.estimate, { writePaths: resolvedWritePaths, requirementIds: reqRefs }),
    workflowModule: { name: title, group: phase },
  };
}

function resolveAcyclicDependencies(cleaned) {
  const byId = new Map(cleaned.map(t => [t.id, t]));
  for (const task of cleaned) {
    const deps = [];
    for (const depId of new Set(task._rawDependsOn)) {
      if (depId === task.id || !byId.has(depId) || breaksCycle(byId, task.id, depId)) continue;
      deps.push(depId);
    }
    task.dependsOn = deps;
    delete task._rawDependsOn;
  }
}

export function normalizeTaskDag(rawTasks, spec, { repository = null, stackProfile = null } = {}) {
  const reqIds = (spec?.requirements ?? []).map(r => r.id);
  const validReqSet = new Set(reqIds);
  const cleaned = [];
  const usedIds = new Set();

  for (const item of (Array.isArray(rawTasks) ? rawTasks : [])) {
    if (!item || typeof item !== 'object') continue;
    cleaned.push(normalizeRawTaskItem(item, cleaned.length + 1, usedIds, validReqSet, repository, stackFilePolicy(stackProfile)));
  }
  if (!cleaned.length) return [];

  resolveAcyclicDependencies(cleaned);

  // Guarantee every requirement ID is covered in the DAG, while tagging fallback
  // links as `system_inferred` so RTM never treats inferred links alone as proof.
  attachInferredRequirements(cleaned, reqIds);
  return cleaned;
}

export function analyzeTaskDag(tasks = []) {
  const list = (Array.isArray(tasks) ? tasks : []).filter(task => task && String(task.id || '').trim());
  const ids = list.map(task => String(task.id).trim());
  const known = new Set(ids);
  const remaining = new Map(ids.map(id => [id, new Set()]));

  for (const task of list) {
    const id = String(task.id).trim();
    const deps = (Array.isArray(task.dependsOn) ? task.dependsOn : [])
      .map(dep => String(dep).trim())
      // 自环也是环，不能被过滤掉；只排除空值和指向未知任务的依赖。
      .filter(dep => dep && known.has(dep));
    remaining.set(id, new Set(deps));
  }

  const layers = [];
  const placed = new Set();
  while (remaining.size) {
    const ready = [...remaining.keys()].filter(id => [...remaining.get(id)].every(dep => placed.has(dep)));
    if (!ready.length) break;
    layers.push(ready);
    for (const id of ready) {
      remaining.delete(id);
      placed.add(id);
    }
  }

  const cyclicTaskIds = [...remaining.keys()];
  return {
    layers,
    depth: layers.length,
    width: layers.reduce((max, layer) => Math.max(max, layer.length), 0),
    acyclic: cyclicTaskIds.length === 0,
    cyclicTaskIds,
  };
}

export function validateRequirementCoverage(rawTasks = [], spec = {}) {
  const required = (spec?.requirements ?? [])
    .map(req => String(req?.id || '').trim())
    .filter(Boolean);
  const requiredSet = new Set(required);
  const covered = new Set();
  for (const task of (Array.isArray(rawTasks) ? rawTasks : [])) {
    for (const ref of (Array.isArray(task?.requirementIds) ? task.requirementIds : [])) {
      const id = String(ref).trim();
      if (requiredSet.has(id)) covered.add(id);
    }
  }
  return {
    required,
    covered: required.filter(id => covered.has(id)),
    uncovered: required.filter(id => !covered.has(id)),
  };
}

export function validateTaskDagStructure({ rawTasks = [], tasks = [], spec = {}, maxWritePathsPerTask = MAX_TASK_WRITE_PATHS } = {}) {
  const analysis = analyzeTaskDag(tasks);
  // 环检测必须看模型原始输出：normalizeTaskDag 会静默修掉依赖，
  // 用清洗后的 tasks 检测会把真环报成通过。
  const cycleAnalysis = analyzeTaskDag(rawTasks);
  const coverage = validateRequirementCoverage(rawTasks, spec);
  const limit = maxWritePathsPerTask === Infinity || (Number.isInteger(maxWritePathsPerTask) && maxWritePathsPerTask > 0)
    ? maxWritePathsPerTask
    : MAX_TASK_WRITE_PATHS;
  const oversizedTaskIds = (Array.isArray(tasks) ? tasks : [])
    .filter(task => (Array.isArray(task?.writePaths) ? task.writePaths.length : 0) > limit)
    .map(task => String(task.id).trim());
  const acyclic = cycleAnalysis.acyclic;
  const violations = [];
  if (!acyclic) violations.push('cyclic_dependencies');
  if (coverage.uncovered.length) violations.push('uncovered_requirements');
  if (oversizedTaskIds.length) violations.push('oversized_tasks');
  const ok = violations.length === 0;

  return {
    ok,
    status: ok ? 'ok' : 'invalid',
    violations,
    maxWritePathsPerTask: limit,
    depth: analysis.depth,
    width: analysis.width,
    layers: analysis.layers,
    acyclic,
    cyclicTaskIds: cycleAnalysis.cyclicTaskIds,
    requiredRequirementIds: coverage.required,
    uncoveredRequirementIds: coverage.uncovered,
    oversizedTaskIds,
  };
}

export function attachCpmSchedule(tasks) {
  const schedule = computeCpmSchedule(tasks);
  const schedById = new Map(schedule.tasks.map(t => [t.id, t]));
  for (const t of tasks) {
    const cpm = schedById.get(t.id);
    if (cpm) {
      t.cpm = {
        expectedHours: cpm.expectedHours,
        stdDevHours: cpm.stdDevHours,
        es: cpm.es,
        ef: cpm.ef,
        ls: cpm.ls,
        lf: cpm.lf,
        totalFloat: cpm.totalFloat,
        freeFloat: cpm.freeFloat,
        isCritical: cpm.isCritical,
        layer: cpm.layer,
      };
    }
  }
  return schedule;
}

export function buildPlanReview(spec, tasks, structure, parallelPlan = null) {
  const reqIds = (spec?.requirements ?? []).map(r => r.id);
  const checks = structure ?? validateTaskDagStructure({ rawTasks: tasks, tasks, spec });
  const uncovered = checks.uncoveredRequirementIds;
  const issues = [];
  if (!tasks.length) issues.push('任务计划为空');
  if (!checks.acyclic) issues.push('循环依赖涉及 ' + checks.cyclicTaskIds.join('、'));
  if (checks.oversizedTaskIds.length) issues.push('单项任务超过 ' + (checks.maxWritePathsPerTask ?? MAX_TASK_WRITE_PATHS) + ' 个写入文件 ' + checks.oversizedTaskIds.join('、'));
  if (uncovered.length) issues.push('未覆盖需求 ' + uncovered.join('、'));
  const passed = checks.ok && tasks.length > 0;
  const resolvedParallelPlan = parallelPlan ?? analyzeParallelPlan({ tasks, layers: checks.layers });
  return {
    passed,
    checkedAt: new Date().toISOString(),
    taskCount: tasks.length,
    requirementCount: reqIds.length,
    coveredRequirementCount: reqIds.length - uncovered.length,
    uncoveredRequirements: uncovered,
    oversizedTaskIds: checks.oversizedTaskIds,
    hasCycles: !checks.acyclic,
    parallelPlan: resolvedParallelPlan,
    summary: passed
      ? `计划核对通过：${tasks.length} 项任务构成有效无环 DAG，覆盖全部 ${reqIds.length} 条设计规格需求。`
      : issues.join('。'),
  };
}
