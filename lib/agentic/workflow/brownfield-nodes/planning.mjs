import { inspectLocalGitRepo } from '../../../runtime/git-worktree.mjs';
import { digestText } from '../../context.mjs';
import {
  analyzeParallelPlan,
  attachCpmSchedule,
  computeCpmSchedule,
  generatePmTaskPlan,
  renderArchitectureMarkdown,
  renderSchedulePlanMarkdown,
  renderTasksMarkdown,
  sanitizeRepositoryPath,
  validateTaskDagStructure,
  validateTaskExecutionContracts,
} from '../../planning.mjs';
import { validateDirectTask } from '../director.mjs';
import { verificationEvidencePaths } from '../referenced-evidence.mjs';
import { buildRepositoryProfile } from '../repository-profile.mjs';
import { supervisorPlanner } from '../supervisor-agent.mjs';
import { planningRepo, rememberInvalidCard, takeRepair, unityInventory } from '../unity-plan-context.mjs';
import { prepareAssetCatalog, withAssetCatalog } from './asset-catalog.mjs';
import { ensureBrownfieldOnboardingAndTopology, ensureDifficulty } from './project-context.mjs';
import {
  appendFeedbackBlock,
  resolveDesignReviewFindings,
  resolveNodeFeedback,
  withEngineContext,
} from './requirements-context.mjs';

function consumeDirectPlan(ctx, findings) {
  const { state, run } = ctx;
  const raw = state.directorDirectTask;
  delete state.directorDirectTask;
  delete state.directorFastPlan;
  if (state.taskDifficulty?.difficulty === 'complex' || state.preparationPolicy?.requiredStages.length) return null;
  if (run.dispatchPolicy !== 'supervisor-v1' || findings.length || resolveNodeFeedback(ctx, 'planning')) return null;
  const card = validateDirectTask(raw, raw?.skipDesignReview);
  if (!card) return null;
  const { skipDesignReview, ...task } = card;
  const tasks = [{ ...task, id: 'TASK-001', phase: 'coding', dependsOn: [], requirementIds: ['REQ-001'] }];
  const architecture = {
    overview: task.description,
    layers: [{ name: task.title, responsibility: task.description, files: task.writePaths }],
    dataFlow: task.description,
    persistence: '沿用仓库约定',
    verificationStrategy: task.acceptance.join('\n'),
  };
  const instruction = [...new Set([state.directorInstructions?.planning, task.description].filter(Boolean))].join('\n');
  state.directorFastPlan = { skipDesignReview, reason: task.title, instruction };
  return { source: 'model', executionMode: 'single_dev', tasks, architecture, schedule: computeCpmSchedule(tasks) };
}

function recordPlanningInventory(state, repo, requirements, run) {
  state.verificationPaths = verificationEvidencePaths(repo, state.onboarding?.manifest || run.projectManifest);
  state.repositoryProfile ??= buildRepositoryProfile({ ...repo, requirements, unityBootstrap: state.unityBootstrap });
  state.existingAssemblies = repo.existingPaths.filter(file => /\.asmdef$/iu.test(file));
}

function planningFallbackSpec(ctx) {
  const { state, project, requirements, run } = ctx;
  if (state.spec) return state.spec;
  return {
    title: project.name,
    summary: requirements,
    requirements: run.dispatchPolicy
      ? [{ id: 'REQ-001', title: project.name, description: requirements, sourceQuote: requirements }]
      : [],
  };
}

function enforcePlanningContracts(taskPlan, repo, state) {
  const checked = validateTaskExecutionContracts({
    ...taskPlan,
    existingPaths: repo.existingPaths,
    repositoryProfile: state.repositoryProfile,
    verificationContract: state.verificationContract,
  });
  if (!checked.adjustments.length) return;
  const structure = validateTaskDagStructure({
    tasks: checked.tasks,
    rawTasks: checked.tasks,
    spec: state.spec || {},
    maxWritePathsPerTask: taskPlan.structure?.maxWritePathsPerTask || state.autoMilestone?.maxWritePathsPerTask || 8,
  });
  if (!structure.ok)
    throw Object.assign(Error('调整后写入范围或依赖不符合任务约束 ' + JSON.stringify(structure)), {
      code: 'planning_contract_error',
      structure,
    });
  const tasks = checked.tasks;
  const schedule = attachCpmSchedule(tasks);
  const parallelPlan = analyzeParallelPlan({ tasks, layers: schedule.layers, executionMode: taskPlan.executionMode });
  const planRevision = digestText(JSON.stringify([taskPlan.planRevision, tasks, structure]));
  Object.assign(taskPlan, {
    structure,
    tasks,
    contractAdjustments: checked.adjustments,
    schedule,
    parallelPlan,
    planRevision,
  });
}

function planningFiles(repo, unity) {
  const paths = unity ? unityInventory(repo.existingPaths) : repo.existingPaths;
  return paths.filter(sanitizeRepositoryPath).slice(0, 200);
}

export async function execPlanningNode(ctx) {
  await prepareAssetCatalog(ctx);
  const { resolveLlm, requirements, project, state, run, tracer, ac, receipts } = ctx;
  const repo = await planningRepo(ctx, inspectLocalGitRepo);
  recordPlanningInventory(state, repo, requirements, run);
  state.unityAssetPaths = repo.existingPaths.filter(
    p => p.startsWith('Assets/') && !p.startsWith('Assets/ExternalAssets/'),
  );
  await ensureDifficulty(ctx, 'planning');
  const designReviewFindings = resolveDesignReviewFindings(state.designReview);
  const directive = state.directorInstructions?.planning;
  const planningReqs = appendFeedbackBlock(
    appendFeedbackBlock(withAssetCatalog(ctx, withEngineContext(ctx, requirements)), '主管任务目标', directive),
    '规划修订与返工指令',
    resolveNodeFeedback(ctx, 'planning'),
  );
  const unity = state.repositoryProfile?.engine === 'unity';
  const taskPlan =
    consumeDirectPlan(ctx, designReviewFindings) ??
    (await generatePmTaskPlan({
      unityRepair: unity ? takeRepair(state, ctx.graph.sourceCommit, designReviewFindings) : null,
      onScopeConflict: (raw, error) => rememberInvalidCard(state, ctx.graph.sourceCommit, raw, error),
      compact: run.dispatchPolicy === 'supervisor-v1',
      repositoryProfile: state.repositoryProfile,
      autoMilestone: state.autoMilestone,
      taskDifficulty: state.taskDifficulty,
      repository: {
        isUnity: unity,
        techStack: repo.techStack,
        existingPaths: planningFiles(repo, unity),
        entryPoints: repo.entryPoints.filter(sanitizeRepositoryPath).slice(0, 30),
        testCommands: repo.testCommands.map(cmd => cmd.command),
      },
      designReviewFindings,
      previousTaskPlan: designReviewFindings.length && state.taskPlan?.tasks?.length ? state.taskPlan : null,
      llm: supervisorPlanner(ctx, resolveLlm('planning')),
      requirements: appendFeedbackBlock(planningReqs, '主管可调配的专业人员', state.directorSpecialists?.join('、')),
      spec: planningFallbackSpec(ctx),
      // Repository planning needs real write scopes and vertical M1 even with fast intake.
      workflowTemplate: run.workflowTemplate || 'standard',
      tracer,
      signal: ac.signal,
    }));
  if (taskPlan.receipt) receipts.push(taskPlan.receipt);
  enforcePlanningContracts(taskPlan, repo, state);
  const schedule = taskPlan.schedule || computeCpmSchedule(taskPlan.tasks);
  delete state.topologyDecision;
  await ensureBrownfieldOnboardingAndTopology(ctx, taskPlan.tasks);
  state.taskPlan = taskPlan;
  delete state.team;
  delete state.directorCards;
  delete state.teamAssignment;
  run.taskStatuses = {};
  delete state.brownfieldLayerProgress;
  state.schedule = schedule;
  run.tasks = taskPlan.tasks;
  run.schedule = schedule;
  tracer.registerArtifact({
    nodeId: 'planning',
    name: 'architecture.md',
    title: '增量架构设计',
    stageId: 'architecture',
    kind: 'markdown',
    content: renderArchitectureMarkdown(taskPlan.architecture, state.spec || { title: project.name }),
  });
  tracer.registerArtifact({
    nodeId: 'planning',
    name: 'tasks.md',
    title: '增量任务拆解',
    stageId: 'tasks',
    kind: 'markdown',
    content: renderTasksMarkdown(taskPlan.tasks, state.spec || { title: project.name }),
  });
  tracer.registerArtifact({
    nodeId: 'planning',
    name: 'schedule-plan.md',
    title: 'PERT/CPM 进度计划',
    stageId: 'tasks',
    kind: 'markdown',
    content: renderSchedulePlanMarkdown(schedule),
  });
  tracer.finishNode('planning', {
    proof: { count: taskPlan.tasks.length },
    summary: `拆解 ${taskPlan.tasks.length} 项增量任务，关键路径工期 ${schedule.totalExpectedHours}h。`,
  });
}
