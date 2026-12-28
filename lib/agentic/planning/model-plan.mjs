import { analyzeParallelPlan } from '../coder/parallel-plan.mjs';
import { extractJsonObject } from '../llm.mjs';
import { SINGLE_DEV_MAX_WRITE_PATHS } from '../spec/scope-profile.mjs';
import { runWidebandDelphi, applyDelphiToTasks } from './delphi.mjs';
import { checkUnityWrites } from './execution-contracts.mjs';
import { hash, pickNonEmptyText, normalizePlanningMetadata } from './fields.mjs';
import { sanitizePlannedFilePath, sanitizeRepositoryPath, stackFilePolicy } from './paths.mjs';
import { stackArchitecture } from './stack-fallback.mjs';
import {
  MAX_TASK_WRITE_PATHS,
  REPOSITORY_LAYERED_MAX_WRITE_PATHS,
  normalizeTaskDag,
  validateTaskDagStructure,
  attachCpmSchedule,
} from './task-dag.mjs';
import { buildFallbackTaskPlan } from './web-fallback.mjs';

function normalizeModelArchitecture(rawArch, fallbackArch, sanitize = sanitizePlannedFilePath) {
  const arch = rawArch && typeof rawArch === 'object' ? rawArch : {};
  const layers = Array.isArray(arch.layers) && arch.layers.length
    ? arch.layers.map(layer => ({
      name: String(layer?.name || '模块').trim(),
      responsibility: String(layer?.responsibility || '').trim(),
      files: Array.isArray(layer?.files)
        ? [...new Set(layer.files.map(f => sanitize(String(f))).filter(Boolean))]
        : [],
    }))
    : fallbackArch.layers;
  return {
    overview: pickNonEmptyText(arch.overview, fallbackArch.overview),
    layers,
    dataFlow: pickNonEmptyText(arch.dataFlow, fallbackArch.dataFlow),
    persistence: pickNonEmptyText(arch.persistence, fallbackArch.persistence),
    verificationStrategy: pickNonEmptyText(arch.verificationStrategy, fallbackArch.verificationStrategy),
  };
}

function modelPlanArchitecture(parsed, spec, repository, stackProfile, tasks) {
  if (!repository && stackFilePolicy(stackProfile)) {
    const base = stackArchitecture(spec, stackProfile, [...new Set(tasks.flatMap(t => t.writePaths))]);
    return normalizeModelArchitecture(parsed.architecture, base, p => sanitizePlannedFilePath(p, stackProfile.filePolicy));
  }
  const base = repository ? {
    overview: spec.summary || spec.title, layers: [], dataFlow: '沿用现有项目的调用方式。',
    persistence: '遵循现有项目与需求规格。', verificationStrategy: repository.testCommands?.join(' / ') || '运行项目测试。',
  } : buildFallbackTaskPlan(spec, 'model').architecture;
  const sanitize = repository ? sanitizeRepositoryPath : p => sanitizePlannedFilePath(p, stackFilePolicy(stackProfile));
  return normalizeModelArchitecture(parsed.architecture, base, sanitize);
}

export async function buildModelTaskPlanResult({ repository, parsed, tasks, structure, executionMode = 'layered', scopeProfile = null, stackProfile = null, spec, llm, tracer, signal, receipt, estimateCalibration = null }) {
  const metadata = normalizePlanningMetadata(parsed);
  const architecture = modelPlanArchitecture(parsed, spec, repository, stackProfile, tasks);
  const delphi = await runWidebandDelphi({
    tasks,
    spec,
    llm,
    tracer,
    signal,
    providedSeats: parsed?.delphi?.seats,
    allowSeatCalls: false,
  });
  applyDelphiToTasks(tasks, delphi);
  const schedule = attachCpmSchedule(tasks);
  const parallelPlan = analyzeParallelPlan({ tasks, layers: schedule.layers, stackProfile, executionMode });
  for (const task of tasks) {
    if (!task.taskRole && parallelPlan.taskRolesById[task.id]) {
      task.taskRole = parallelPlan.taskRolesById[task.id];
    }
  }
  return {
    source: 'model',
    ...metadata,
    executionMode,
    ...(scopeProfile ? { scopeProfile } : {}),
    architecture,
    tasks,
    schedule,
    delphi,
    structure,
    parallelPlan,
    calibration: estimateCalibration ?? null,
    planRevision: hash(JSON.stringify({ executionMode, architecture, tasks, delphi, structure, ...metadata })),
    receipt,
  };
}

function resolveCandidateMaxWritePaths({ declaredSingleDev, taskCount, repository, autoMilestone, stackProfile = null }) {
  const stackId = stackProfile?.stackId || stackProfile?.stack?.id;
  if (stackId === 'godot4-3d-game') return 16;
  if (declaredSingleDev && taskCount === 1) return SINGLE_DEV_MAX_WRITE_PATHS;
  if (!repository) return MAX_TASK_WRITE_PATHS;
  if (!autoMilestone?.maxWritePathsPerTask) return REPOSITORY_LAYERED_MAX_WRITE_PATHS;
  return Math.max(REPOSITORY_LAYERED_MAX_WRITE_PATHS, Number(autoMilestone.maxWritePathsPerTask || 8));
}

export function parseModelPlanCandidate(content, spec, repository, stackProfile, autoMilestone = null) {
  try {
    const parsed = extractJsonObject(content);
    checkUnityWrites(parsed?.tasks || [],repository?.existingPaths,repository);
    const tasks = normalizeTaskDag(parsed?.tasks, spec, { repository, stackProfile });
    const declaredSingleDev = parsed?.executionMode === 'single_dev' || (repository && tasks.length === 1);
    const executionMode = declaredSingleDev ? 'single_dev' : 'layered';
    const maxWritePathsPerTask = resolveCandidateMaxWritePaths({
      declaredSingleDev,
      taskCount: tasks.length,
      repository,
      autoMilestone,
      stackProfile,
    });
    const structure = validateTaskDagStructure({ rawTasks: parsed?.tasks, tasks, spec, maxWritePathsPerTask });
    const minTasks = declaredSingleDev ? 1 : 2;
    return tasks.length >= minTasks ? { parsed, tasks, structure, executionMode } : null;
  } catch (error) {
    if (error.code==='planning_contract_error') throw error;
    return null;
  }
}
