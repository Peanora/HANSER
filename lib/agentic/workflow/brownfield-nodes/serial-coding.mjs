import { runBrownfieldDeliveryStep } from '../../brownfield.mjs';
import { planRepairCards } from '../company-routing.mjs';
import { assertDispatchable, sealIntegrated, useIntegratedRepairTests } from '../task-ledger.mjs';
import { appendCodingMemoryContext } from './coding-context.mjs';
import { appendFeedbackBlock } from './requirements-context.mjs';

function serialWritePaths(taskPlan, llm) {
  if (!llm.nativeAgent) return null;
  const paths = taskPlan?.tasks?.flatMap(t => t.writePaths ?? []) || [];
  if (taskPlan && !paths.length) throw new Error('没有可用的编码写入范围，请从任务规划节点返工。');
  return paths.length ? [...new Set(paths)] : null;
}

async function serialRepair(ctx, tasks, feedback, common) {
  const evidence = [feedback, common.priorFailureText].join('\n');
  if (!tasks.length || !tasks.every(t => t.writePaths?.length)) return null;
  const cards = await planRepairCards(ctx, tasks, evidence, ctx.state.brownfield.headCommitSha);
  if (useIntegratedRepairTests(ctx.state, cards)) {
    common.skipFailedFirstCheck = true;
    ctx.tracer.log(
      'coding',
      'info',
      'unity_repair_full_suite',
      '修复卡已登记原失败用例，将在完整测试报告中逐项验证，省去单独的筛选预检。',
    );
  }
  const note = cards.map(card => card.owner + ' · ' + card.reason).join('\n');
  common.requirements = appendFeedbackBlock(common.requirements, '主管诊断', note);
  return cards;
}

function recordSerialIntegration({ state, run }, cards, result) {
  const [task] = cards;
  const row = {
    status: 'passed',
    commitSha: result.headCommitSha,
    owner: task.owner,
    writtenFiles: result.checkpoint.changedFiles ?? result.filesModified,
  };
  const statuses = { ...run.taskStatuses, [task.id]: row };
  const kept = (run.tasks || []).filter(t => t.id !== task.id);
  const progress = {
    cards,
    completedTaskIds: [task.id],
    headCommitSha: result.headCommitSha,
    updatedAt: new Date().toISOString(),
    baseCommitSha: result.baseCommitSha,
  };
  sealIntegrated(state, progress, statuses);
  run.taskStatuses = statuses;
  run.tasks = [...kept, ...cards];
  state.team = { ...state.team, tasks: run.tasks, statuses };
}

export async function serialStrategy(ctx, { incrementalRework, allTasks, codingFeedback, common, worktreeForRun }) {
  const { state, resolveLlm } = ctx;
  const repair = incrementalRework ? await serialRepair(ctx, allTasks, codingFeedback, common) : null;
  const tasks = repair || allTasks;
  assertDispatchable(
    state,
    tasks.map(t => t.id),
  );
  const llm = resolveLlm('coding', tasks.length === 1 ? tasks[0] : undefined);
  common.requirements = appendCodingMemoryContext(common.requirements, ctx.memoryStore, ctx.projectId);
  const allowedWritePaths = repair
    ? repair.flatMap(t => t.repairPaths || t.writePaths)
    : serialWritePaths(state.taskPlan, llm, state.taskDifficulty);
  const executeStep = () => runBrownfieldDeliveryStep({
    ...common,
    llm,
    existingWorktree: worktreeForRun,
    taskPlan: repair ? { ...state.taskPlan, tasks } : state.taskPlan || null,
    allowedWritePaths,
  });
  const result = tasks.length === 1 && ctx.taskQueue?.runSerialTask
    ? await ctx.taskQueue.runSerialTask(tasks[0], executeStep, { signal: ctx.ac?.signal })
    : await executeStep();
  if (tasks.length === 1 && result.checkpoint && tasks[0].writePaths?.length) recordSerialIntegration(ctx, tasks, result);
  return repair ? { ...result, enforcedWritePaths: allowedWritePaths } : result;
}
