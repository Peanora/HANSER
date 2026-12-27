import { runLayeredBrownfieldCoding } from '../../parallel-coder.mjs';
import { runAutoMilestoneTeam } from '../auto-milestone.mjs';
import { planRepairCards, repairFeedback, teamOptions } from '../company-routing.mjs';
import { activeFollowUpWave, completeFollowUpWave } from '../follow-up-waves.mjs';
import { waveCards } from '../task-ledger.mjs';
import { appendCodingMemoryContext } from './coding-context.mjs';
import { appendFeedbackBlock } from './requirements-context.mjs';

function waveAssignment(state, wave, existingWorktree) {
  if (!existingWorktree || state.brownfield.headCommitSha !== wave.baseCommit) throw Error('增量批次基线变化');
  if (state.teamAssignment) {
    if (state.teamAssignment.waveId !== wave.id || state.teamAssignment.repair.startPoint !== wave.baseCommit)
      throw Error('增量派工断点不匹配');
    return { assignment: state.teamAssignment, reused: true };
  }
  wave.status = 'running';
  const assignment = {
    waveId: wave.id,
    tasks: waveCards(state, wave),
    feedback: wave.reason,
    repair: { existingIntegrationWt: existingWorktree, startPoint: wave.baseCommit },
  };
  state.teamAssignment = assignment;
  return { assignment, reused: false };
}

export function reuseTeamAssignment(state, feedback) {
  const saved = state.teamAssignment;
  const progress = state.brownfieldLayerProgress;
  if (!saved || !feedback || feedback === saved.feedback) return saved;
  if (!progress) {
    delete state.teamAssignment;
    return null;
  }
  if (!saved.repair) return saved;
  const failed = [...Object.values(progress.workers || {}), ...Object.values(progress.statuses || {})].some(
    row => row?.status === 'failed',
  );
  if (!failed) return saved;
  if (!state.brownfield) return saved;
  state.brownfield.headCommitSha = progress.headCommitSha || state.brownfield.headCommitSha;
  delete state.teamAssignment;
  delete state.brownfieldLayerProgress;
  return null;
}

async function resolveTeamAssignment(ctx, allTasks, feedback, existingWorktree, artStartPoint) {
  const { state } = ctx;
  const wave = activeFollowUpWave(state);
  if (wave) return waveAssignment(state, wave, existingWorktree);
  const saved = reuseTeamAssignment(state, repairFeedback(feedback));
  if (saved) return { assignment: saved, reused: true };
  const startPoint = existingWorktree && state.brownfield?.headCommitSha ? state.brownfield.headCommitSha : artStartPoint;
  const repair = existingWorktree && startPoint ? { existingIntegrationWt: existingWorktree, startPoint } : null;
  const tasks = feedback && repair ? await planRepairCards(ctx, allTasks, feedback, startPoint) : allTasks;
  const assignment = { tasks, repair, feedback: repairFeedback(feedback) };
  state.teamAssignment = assignment;
  return { assignment, reused: false };
}

function recordLayerEvidence(state, run, result) {
  state.layerCheckpoints = run.layerCheckpoints = result.layerCheckpoints;
  if (result.topologyDecision) state.topologyDecision = run.topologyDecision = result.topologyDecision;
  if (result.topologyTransitions?.length) {
    const history = [...(state.topologyHistory || [])];
    const recorded = new Set(history.map(event => JSON.stringify(event)));
    for (const event of result.topologyTransitions) {
      if (!recorded.has(JSON.stringify(event))) history.push(event);
    }
    state.topologyHistory = run.topologyHistory = history;
  }
}

export async function runTeam(ctx, common, allTasks, feedback, existingWorktree, artStartPoint = null) {
  const { state, run } = ctx;
  const { assignment, reused } = await resolveTeamAssignment(ctx, allTasks, feedback, existingWorktree, artStartPoint);
  const saved = reused ? assignment : null;
  const { repair, tasks } = assignment;
  const priorFailureText = [common.priorFailureText, assignment.feedback, repairFeedback(feedback)]
    .filter(Boolean)
    .join('\n');
  const result = await runLayeredBrownfieldCoding({
    ...common,
    ...repair,
    ...teamOptions(ctx, tasks, repair),
    isRepairPass: Boolean(feedback && repair && !assignment.waveId),
    ...(priorFailureText ? { priorFailureText } : {}),
    ...(assignment.waveId ? { runId: common.runId + '-' + assignment.waveId } : {}),
    requirements: appendFeedbackBlock(
      common.requirements,
      '主管交接',
      saved?.feedback && !common.requirements.includes(saved.feedback) ? saved.feedback : null,
    ),
    memoryForTask: task => appendCodingMemoryContext('', ctx.memoryStore, ctx.projectId, task.writePaths),
    llmForRole: ctx.resolveLlm,
  });
  recordLayerEvidence(state, run, result);
  if (!result.checkpoint) {
    run.worktreePath = result.worktreePath;
    run.parallelIntegration = result.parallelSummary;
    const blocked = Object.entries(state.team?.statuses || {}).filter(([, row]) => row.status === 'failed');
    throw Object.assign(Error(result.summary + blocked.map(([id, row]) => id + ' ' + row.reason).join('；')), {
      code: 'team_blocked',
    });
  }
  delete state.teamAssignment;
  ctx.tracer.registerArtifact({
    nodeId: 'coding',
    stageId: 'tasks',
    name: 'company-dispatch.json',
    title: '主管派工与集成记录',
    kind: 'json',
    content: JSON.stringify(state.team, null, 2),
  });
  return result;
}

export async function runWaveWithMilestoneGuard(ctx, common, allTasks, codingFeedback, existingWorktree, pendingMilestone) {
  const waveRes = await runTeam(ctx, common, allTasks, codingFeedback, existingWorktree);
  if (!pendingMilestone) return waveRes;
  if (!waveRes.ok) {
    return {
      ...waveRes,
      blockedMilestone: pendingMilestone,
      milestoneBlockingIssues: [waveRes.summary || `${pendingMilestone} 专项修复波未通过验证`],
    };
  }
  completeFollowUpWave(ctx.state, waveRes);
  ctx.state.blockedMilestone = pendingMilestone;
  const milestoneTasks = ctx.state.taskPlan?.tasks || allTasks;
  return runAutoMilestoneTeam({
    ctx,
    common,
    allTasks: milestoneTasks,
    repairFeedback: null,
    initialWorktree: existingWorktree,
    initialHead: waveRes.headCommitSha,
    verifiedMilestoneResult: waveRes,
    teamOptions,
    appendCodingMemoryContext,
  });
}
