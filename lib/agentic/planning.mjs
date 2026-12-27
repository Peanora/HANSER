import { extractJsonObject } from './llm.mjs';
import { buildModelTaskPlanResult, parseModelPlanCandidate } from './planning/model-plan.mjs';
import { sanitizeRepositoryPath } from './planning/paths.mjs';
import { buildScopedFallbackPlan } from './planning/stack-fallback.mjs';
import { normalizeWorkflowTemplate } from './planning/stages.mjs';
import { buildPlanReview } from './planning/task-dag.mjs';
import { buildPmPlanMessages } from './prompts/planning.mjs';
import { SINGLE_DEV_MAX_WRITE_PATHS, assessScopeProfile } from './spec/scope-profile.mjs';
import { explicitMilestoneGroups } from './workflow/auto-milestone.mjs';
import { applyRepair, planScopeNote, repairMessages } from './workflow/unity-plan-context.mjs';
import { isUnityProfile } from './workflow/unity-write-scope.mjs';

// Keep existing consumers on the same public API while internal callers use the narrower modules.
export { analyzeParallelPlan } from './coder/parallel-plan.mjs';
export { WIDEBAND_SPREAD_THRESHOLD, median, computeSpread, runWidebandDelphi } from './planning/delphi.mjs';
export { classifyContractArtifact, validateTaskExecutionContracts } from './planning/execution-contracts.mjs';
export { normalizePlanningMetadata } from './planning/fields.mjs';
export { renderSpecMarkdown, renderArchitectureMarkdown, renderTasksMarkdown } from './planning/markdown.mjs';
export { sanitizePlannedFilePath, sanitizeRepositoryPath } from './planning/paths.mjs';
export { normalizeSpec } from './planning/spec.mjs';
export {
  AGENTIC_WORKFLOW_TEMPLATES,
  normalizeWorkflowTemplate,
  createStandardStages,
  updateStageStatus,
} from './planning/stages.mjs';
export {
  MAX_TASK_WRITE_PATHS,
  REPOSITORY_LAYERED_MAX_WRITE_PATHS,
  normalizeTaskDag,
  analyzeTaskDag,
  validateRequirementCoverage,
  validateTaskDagStructure,
  attachCpmSchedule,
  buildPlanReview,
} from './planning/task-dag.mjs';
export { buildAdaptivePlan, buildFallbackTaskPlan } from './planning/web-fallback.mjs';
export { PLATFORM_RUNTIME_CONTRACT_SUMMARY } from './prompts/contract.mjs';
export { computeCpmSchedule, renderSchedulePlanMarkdown } from './schedule.mjs';

function recordPmPlanPrompt(tracer, purpose, messages, res) {
  tracer?.recordPrompt('planning', {
    role: 'engineering',
    purpose,
    model: res.receipt?.model,
    messages,
    responsePreview: res.content,
    durationMs: res.receipt?.durationMs,
    inputTokens: res.receipt?.inputTokens,
    outputTokens: res.receipt?.outputTokens,
  });
}

async function requestPlan({ taskDifficulty, llm, signal, tracer, spec, messages, purpose }) {
  const maxOutputTokens = Math.min(16_384, Math.max(10_240, 4_096 + (spec.requirements?.length ?? 0) * 1_024));
  const send = async (name, input, capacity) => {
    const res = await llm.chat({ signal, role: 'engineering', purpose: name, jsonMode: true, maxOutputTokens: capacity, messages: input });
    recordPmPlanPrompt(tracer, name, input, res);
    return res;
  };
  const first = await send(purpose, messages, taskDifficulty?.difficulty === 'simple' ? 4096 : maxOutputTokens);
  if ((first.finishReason ?? first.receipt?.finishReason) !== 'length') return first;
  tracer?.log?.('planning', 'warn', 'plan_truncated', '模型返回的任务清单被截断。将保留原始规格，重新生成精简的完整计划。');
  return send(purpose + '_recover', [...messages, {
    role: 'user',
    content: 'The prior plan was truncated. Return the complete JSON object from scratch. Keep all requirement IDs, module dependencies, write paths, estimates, AND preserve every auth/cookie, role-permission, transaction/atomicity, and seed-account commitment from the previous plan and blocking findings. Keep each sentence concise without commentary.',
  }], Math.min(16_384, Math.max(12_288, maxOutputTokens * 2)));
}

function normalizePlanOptions(options) {
  const { llm, requirements, spec, signal } = options;
  return {
    llm,
    requirements,
    spec,
    signal,
    stackProfile: options.stackProfile ?? null,
    template: normalizeWorkflowTemplate(options.workflowTemplate ?? 'standard'),
    repositoryProfile: options.repositoryProfile,
    repository: options.repository ?? null,
    taskDifficulty: options.taskDifficulty,
    autoMilestone: options.autoMilestone ?? null,
    preparationMode: options.preparationMode ?? null,
    compact: options.compact === true,
    designReviewFindings: options.designReviewFindings ?? null,
    previousTaskPlan: options.previousTaskPlan ?? null,
    estimateCalibration: options.estimateCalibration ?? null,
    tracer: options.tracer ?? null,
    scopeProfile: options.scopeProfile ?? assessScopeProfile({ requirements, spec }),
  };
}

async function fallbackRepositoryPlan(opts, receipt) {
  opts.tracer?.log?.('planning', 'warn', 'plan_fallback', '缺少模型任务清单，按已有仓库和规格组织一个增量任务。');
  const raw = { executionMode: 'single_dev', tasks: [{ id: 'TASK-001', title: opts.spec.title,
    description: opts.requirements, requirementIds: opts.spec.requirements.map(r => r.id),
    writePaths: opts.repository.existingPaths
      .filter(file => sanitizeRepositoryPath(file) && opts.requirements.includes(file)).slice(0, SINGLE_DEV_MAX_WRITE_PATHS),
  }] };
  const fallback = parseModelPlanCandidate(JSON.stringify(raw), opts.spec, opts.repository, opts.stackProfile);
  if (!fallback?.tasks?.[0]?.writePaths?.length) throw new Error('请在需求中明确需要修改的仓库文件后重新规划。');
  const plan = await buildModelTaskPlanResult({ ...fallback, ...opts, receipt });
  return { ...plan, source: 'fallback' };
}

function fallbackTemplatePlan(opts) {
  const isFast = opts.template === 'fast';
  return buildScopedFallbackPlan({
    spec: opts.spec,
    source: isFast ? 'fast_template' : 'deterministic',
    executionMode: isFast ? 'single_dev' : 'layered',
    scopeProfile: opts.scopeProfile,
    estimateCalibration: opts.estimateCalibration,
    stackProfile: opts.stackProfile,
  });
}

function scopedCandidate(content,opts) {
  const candidate = parseModelPlanCandidate(content,opts.spec,opts.repository,opts.stackProfile,opts.autoMilestone);
  if (candidate && opts.taskDifficulty?.difficulty === 'simple' && candidate.tasks.length <= 1) candidate.executionMode = 'single_dev';
  if (opts.taskDifficulty?.difficulty === 'complex' && opts.repository) {
    const groups = candidate && explicitMilestoneGroups(candidate.tasks);
    if (!groups || groups[0].id !== 'M1' || candidate.parsed.planningStrategy === 'module_parallel') {
      throw Object.assign(Error('复杂项目需规划 M1 和后续里程碑，请补齐任务与写入范围。'),{code:'planning_contract_error'});
    }
    candidate.executionMode = 'layered';
    candidate.parsed.planningStrategy = 'vertical_first';
  }
  return candidate;
}

function planningMessages(opts,repair) {
  const messages = repair ? repairMessages(repair,opts.repository.existingPaths) : buildPmPlanMessages(opts);
  if (!repair && opts.repository && isUnityProfile(opts.repositoryProfile))
    messages.push({role:'user',content:planScopeNote(opts.repository.existingPaths)});
  return messages;
}

function validatedCandidate(res,opts,repair,onScopeConflict) {
  const content = repair ? JSON.stringify(applyRepair(repair,extractJsonObject(res.content))) : res.content;
  try {
    return scopedCandidate(content,opts);
  } catch (error) {
    if (error.code==='planning_contract_error' && error.reason==='Unity write scope' && !repair) onScopeConflict?.(extractJsonObject(content),error);
    throw error;
  }
}

export async function generatePmTaskPlan(options) {
  const opts = normalizePlanOptions(options);
  if ((opts.template === 'fast' && !opts.repository) || !opts.llm) return fallbackTemplatePlan(opts);
  const repair = options.unityRepair;
  const messages = planningMessages(opts,repair);
  const purpose = opts.designReviewFindings?.length ? 'pm_task_plan_revise' : 'pm_task_plan';
  const res = await requestPlan({ ...opts, messages, purpose });

  const candidate = validatedCandidate(res,opts,repair,options.onScopeConflict);
  if (opts.repository && candidate?.tasks?.some(task => !task.writePaths.length)) {
    const ids = candidate.tasks.filter(task => !task.writePaths.length).map(task => task.id);
    throw Object.assign(new Error('已有仓库的任务缺少有效写入路径，请重新规划。' + ids.join(', ') +
      ' 必须明确列出可写文件，纯核对工作放入验收条件。'), { code: 'empty_repository_write_scope' });
  }
  if (opts.repository && !candidate) return fallbackRepositoryPlan(opts, res.receipt);
  if (candidate) {
    return await buildModelTaskPlanResult({ ...candidate, ...opts, receipt: res.receipt });
  }

  opts.tracer?.log?.('planning', 'warn', 'plan_fallback', '本轮模型未返回可用的任务清单，已使用规则生成的备用计划，仍须通过依赖和需求覆盖检查。');
  return buildScopedFallbackPlan({
    spec: opts.spec,
    source: 'fallback',
    executionMode: 'layered',
    scopeProfile: opts.scopeProfile,
    stackProfile: opts.stackProfile,
    estimateCalibration: opts.estimateCalibration,
    receipt: res.receipt,
  });
}

// Check what the PM actually returned. Normalization makes it safe to render
// a graph, but can remove cycles or attach missing requirements to a task.
export async function generateCheckedTaskPlan(options) {
  let plan = await generatePmTaskPlan(options);
  if (plan.structure.ok) return plan;
  const { spec, tracer } = options;
  const review = buildPlanReview(spec, plan.tasks, plan.structure);
  tracer?.log?.('planning', 'warn', 'plan_structure', review.summary, JSON.stringify(plan.structure));
  if (!options.llm || (options.workflowTemplate === 'fast' && !options.repository)) throw new Error(review.summary);
  const tasks = plan.tasks.map(({ id, title, writePaths, requirementIds, dependsOn }) =>
    ({ id, title, writePaths, requirementIds, dependsOn }));
  plan = await generatePmTaskPlan({
    ...options,
    previousTaskPlan: plan,
    designReviewFindings: [...(options.designReviewFindings ?? []), {
      id: 'PLAN-STRUCTURE', title: review.summary, target: 'planning',
      detail: 'Return a complete valid plan. Split oversized tasks into separate increments, keep every path and requirement, and update dependencies. Prior task index: ' + JSON.stringify(tasks),
    }],
  });
  if (!plan.structure.ok) {
    const failed = buildPlanReview(spec, plan.tasks, plan.structure);
    tracer?.log?.('planning', 'error', 'plan_structure', failed.summary, JSON.stringify(plan.structure));
    throw new Error('修订后的任务结构未通过校验。' + failed.summary);
  }
  return plan;
}
