import { existsSync } from 'node:fs';
import { partitionTasksIntoMilestones } from '../auto-milestone.mjs';
import { candidateIntegrationIssue } from '../node-registry.mjs';

export function nextUnfinishedMilestone(state) {
  const planTasks = state?.taskPlan?.tasks || [];
  if (!state?.autoMilestone?.enabled || !planTasks.length) return null;
  const groups = partitionTasksIntoMilestones(planTasks, state.autoMilestone);
  if (groups.length < 2) return null;
  const allowDeferred = state.autoMilestone?.blockOnMilestoneFailure === false;
  const done = new Set(
    (state.milestones || [])
      .filter(m => m?.milestoneGateStatus === 'passed' || (allowDeferred && m?.milestoneGateStatus === 'deferred'))
      .map(m => m.milestoneId),
  );
  return groups.find(g => !done.has(g.id))?.id || null;
}

export function resolveMilestoneInitialHead(state, pendingMilestone, existingWorktree, fallback) {
  return ((pendingMilestone || existingWorktree) && state?.brownfield?.headCommitSha) || fallback;
}

export function hasCompletedAllMilestones(state) {
  return Boolean(
    state?.autoMilestone?.enabled &&
    Array.isArray(state?.milestones) &&
    partitionTasksIntoMilestones(state.taskPlan?.tasks ?? [], state.autoMilestone).length >= 2 &&
    state.milestones.length > 0 &&
    nextUnfinishedMilestone(state) === null,
  );
}

export function resolvePendingMilestone(state) {
  if (!state?.blockedMilestone && !state?.brownfield?.headCommitSha && !state?.milestones?.length) return null;
  const pending = state.blockedMilestone || nextUnfinishedMilestone(state);
  if (pending) state.blockedMilestone = pending;
  return pending;
}

export function shouldRunMilestoneTeam({ state, allTasks, incrementalRework, skipCompletedMilestones }) {
  return (
    !incrementalRework &&
    !skipCompletedMilestones &&
    Boolean(state.autoMilestone?.enabled) &&
    partitionTasksIntoMilestones(allTasks, state.autoMilestone).length >= 2
  );
}

export function canSkipCompletedMilestones(pendingMilestone, state, existingWorktree) {
  return Boolean(
    !pendingMilestone &&
    hasCompletedAllMilestones(state) &&
    existingWorktree &&
    existsSync(existingWorktree.worktreePath) &&
    state.brownfield?.headCommitSha,
  );
}

export function enforceMilestoneCompletion({ state, run }, bf) {
  if (!bf?.blockedMilestone) {
    const unfinished = nextUnfinishedMilestone(state);
    if (unfinished) {
      bf.blockedMilestone = unfinished;
      bf.milestoneBlockingIssues = bf.milestoneBlockingIssues?.length
        ? bf.milestoneBlockingIssues
        : [`仍有未完成的自动里程碑 ${unfinished}，禁止跳过后续里程碑提前放行。`];
    } else {
      delete state.blockedMilestone;
      delete run.blockedMilestone;
      return;
    }
  }
  state.blockedMilestone = run.blockedMilestone = bf.blockedMilestone;
  state.brownfield = bf;
  const detail = bf.milestoneBlockingIssues?.length ? ' 阻塞原因：' + bf.milestoneBlockingIssues.join('；') : '';
  throw Object.assign(
    Error(bf.blockedMilestone + ' 验收阻塞，保留候选提交 ' + bf.headCommitSha + '，请从编码阶段恢复。' + detail),
    { code: 'milestone_blocked', recoverable: true },
  );
}

export function assertCompleteCandidate(ctx) {
  const bf = ctx.state.brownfield;
  const issue = candidateIntegrationIssue(bf);
  if (!issue) return;
  bf.ok = false;
  if (!issue.milestoneId) throw Object.assign(Error(issue.message), issue);
  bf.blockedMilestone = issue.milestoneId;
  enforceMilestoneCompletion(ctx, bf);
}
