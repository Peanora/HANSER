import { existsSync } from 'node:fs';
import { createCheckpoint, diffSinceCommit } from '../../../runtime/git-worktree.mjs';
import { prepareUnityMetadata } from '../../brownfield/unity-metadata.mjs';
import { runRepoVerifyCommand } from '../../brownfield/verification.mjs';
import { prepareArtAssetsWorktree, runAutoMilestoneTeam } from '../auto-milestone.mjs';
import { guardIntegration } from '../baseline-guard.mjs';
import { teamOptions } from '../company-routing.mjs';
import { activeFollowUpWave } from '../follow-up-waves.mjs';
import { allTasksSealed } from '../task-ledger.mjs';
import { assertProtectedBaseline, inspectCtxWorktree, validateRecheck } from './candidate-evidence.mjs';
import { appendCodingMemoryContext, buildCodingCommonOptions, resolveCodingReworkFeedback } from './coding-context.mjs';
import {
  canSkipCompletedMilestones,
  resolveMilestoneInitialHead,
  resolvePendingMilestone,
  shouldRunMilestoneTeam,
} from './milestones.mjs';
import { appendFeedbackBlock } from './requirements-context.mjs';
import { serialStrategy } from './serial-coding.mjs';
import { runTeam, runWaveWithMilestoneGuard } from './team-coding.mjs';

function shouldUseIncrementalRework(codingFeedback, existingWorktree, tracer) {
  const active = Boolean(codingFeedback && existingWorktree && existsSync(existingWorktree.worktreePath));
  if (active) {
    tracer.log(
      'coding',
      'info',
      'incremental_rework_reuse',
      `复用已有集成工作区 ${existingWorktree.branchName} 执行定点增量返工，跳过全量并行重编。`,
    );
  }
  return active;
}

function isTeamCodingEligible(state, allTasks) {
  const delegated = Boolean(state.directorCards?.length || state.followUpWaves?.length);
  return (
    state.taskPlan?.source === 'model' &&
    (allTasks.length > 1 ||
      ((delegated || state.taskDifficulty?.difficulty !== 'simple') && allTasks[0]?.writePaths?.length > 1)) &&
    allTasks.every(t => t.writePaths?.length)
  );
}

function waveFeedback(ctx, wave) {
  if (!existingWorktreeRef(ctx.state.brownfield) || !existsSync(ctx.state.brownfield.worktreePath))
    throw Error('增量工作树丢失');
  return [...new Set([wave.reason, ctx.reworkFeedbackByNode?.coding].filter(Boolean))].join('\n');
}

function isCodingRecheck(pending) {
  return pending?.target === 'coding' && pending.originNode === 'coding' && pending.action === 'recheck';
}

async function restoreRepeatedDrift(ctx, worktree, common) {
  const current = ctx.state.reworkConvergence?.current;
  const bf = ctx.state.brownfield;
  if (!current?.drift || !current.repeatCount || current.head !== bf.headCommitSha) return null;
  if (!current.targets.length || !current.targets.every(file => common.protectedPaths.includes(file))) return null;
  const live = await inspectCtxWorktree(ctx, true);
  if (live.dirty !== false || live.headCommitSha !== current.head || !live.expectedCommand) return null;
  const audit = await guardIntegration(worktree, common.protectedPaths, ctx.tracer);
  if (!audit?.restoredPaths.length) return null;
  const checkpoint = await createCheckpoint({
    ...worktree,
    runId: ctx.runId,
    paths: audit.restoredPaths,
    message: 'restore_from_base',
  });
  const diff = await diffSinceCommit(worktree);
  const testResult = await runRepoVerifyCommand(worktree.worktreePath, live.expectedCommand, {
    runSource: 'coding',
    signal: ctx.ac.signal,
    tracer: ctx.tracer,
    baseCommitSha: worktree.baseCommitSha,
    repoPath: ctx.graph.targetRepoPath,
  });
  return {
    ...bf,
    checkpoint,
    diff,
    headCommitSha: diff.headCommitSha,
    filesModified: audit.restoredPaths,
    ok: testResult.ok,
    testResult,
    runtimeProof: null,
    verificationFailure: null,
    restoreAudit: audit,
  };
}

function isUnityMetaOnlyFeedback(ctx, bf, feedback) {
  if (ctx.state.repositoryProfile?.engine !== 'unity' || !bf?.headCommitSha) return false;
  const text = String(feedback || '');
  return /Unity 资源缺少配套 \.meta 文件/u.test(text) && !/受限 Unity 目录|改动超出授权写范围|error CS\d+/iu.test(text);
}

async function backfillMissingUnityMetadata(ctx, worktree, common, feedback) {
  const bf = ctx.state.brownfield;
  if (!isUnityMetaOnlyFeedback(ctx, bf, feedback)) return null;
  const live = await inspectCtxWorktree(ctx, true);
  if (live.dirty !== false || live.headCommitSha !== bf.headCommitSha || !live.expectedCommand) return null;
  const changed = bf.diff?.changedFiles || [];
  const writePaths = [...new Set([...(bf.enforcedWritePaths || []), ...changed])];
  const prepared = await prepareUnityMetadata({
    ...worktree,
    headCommitSha: bf.headCommitSha,
    changedFiles: changed,
    repoPath: ctx.graph.targetRepoPath,
    runId: ctx.runId,
    signal: ctx.ac.signal,
    tracer: ctx.tracer,
    skipFinalVerify: false,
    verifyCommand: live.expectedCommand,
    protectedPaths: common.protectedPaths,
    writePaths,
  });
  if (!prepared?.checkpoint) return null;
  const testResult = await runRepoVerifyCommand(worktree.worktreePath, live.expectedCommand, {
    runSource: 'coding',
    signal: ctx.ac.signal,
    tracer: ctx.tracer,
    baseCommitSha: worktree.baseCommitSha,
    repoPath: ctx.graph.targetRepoPath,
  });
  return {
    ...bf,
    checkpoint: { ...prepared.checkpoint, unityMetadata: prepared.metadata },
    diff: prepared.diff,
    headCommitSha: prepared.diff.headCommitSha,
    filesModified: prepared.metadata.paths,
    ok: testResult.ok,
    testResult,
    runtimeProof: null,
    verificationFailure: null,
  };
}

async function recoverIntegration(ctx, worktree, common, feedback, wave) {
  if (!worktree || !feedback) return null;
  const metaBackfilled = !ctx.state.blockedMilestone && (await backfillMissingUnityMetadata(ctx, worktree, common, feedback));
  if (metaBackfilled) return metaBackfilled;
  const restored = !wave && !ctx.state.blockedMilestone && (await restoreRepeatedDrift(ctx, worktree, common));
  if (restored) return restored;
  await guardIntegration(worktree, common.protectedPaths, ctx.tracer);
  return null;
}

function codingWorktree(state) {
  return state.milestoneAssignment?.integrationWt || existingWorktreeRef(state.brownfield);
}

function existingWorktreeRef(bf) {
  if (!bf?.worktreePath) return null;
  return { worktreePath: bf.worktreePath, branchName: bf.branchName, baseCommitSha: bf.baseCommitSha };
}

function settlePassedRecheckMilestones(state, bf, headCommitSha) {
  const blockedId = state.blockedMilestone || bf.blockedMilestone || null;
  delete state.blockedMilestone;
  const updateRows = rows => Array.isArray(rows)
    ? rows.map(row => (row && (!blockedId || row.milestoneId === blockedId || row.milestoneGateStatus === 'blocked')
      ? {
          ...row,
          headCommitSha: headCommitSha || row.headCommitSha,
          ok: true,
          milestoneGateStatus: 'passed',
          repositoryTestStatus: 'passed',
          blockingIssues: undefined,
        }
      : row))
    : rows;
  if (Array.isArray(state.milestones)) state.milestones = updateRows(state.milestones);
  const next = {
    ...bf,
    milestoneGateStatus: 'passed',
    repositoryTestStatus: 'passed',
    ...(Array.isArray(bf.milestoneSummaries) ? { milestoneSummaries: updateRows(bf.milestoneSummaries) } : {}),
  };
  delete next.blockedMilestone;
  delete next.milestoneBlockingIssues;
  return next;
}

async function recheckCoding(ctx, pending) {
  const { state, tracer } = ctx;
  const bf = state.brownfield;
  const live = await inspectCtxWorktree(ctx, true);
  validateRecheck(pending, live);
  await assertProtectedBaseline(ctx, bf, bf.worktreePath);
  const testResult = await runRepoVerifyCommand(bf.worktreePath, live.expectedCommand, {
    runSource: 'coding',
    signal: ctx.ac.signal,
    tracer,
    baseCommitSha: bf.baseCommitSha,
    repoPath: ctx.graph.targetRepoPath,
  });
  const base = testResult.ok ? settlePassedRecheckMilestones(state, bf, bf.headCommitSha) : bf;
  return { ...base, ok: testResult.ok, testResult, runtimeProof: null, verificationFailure: null, receipts: [] };
}

function shouldRecheck(state, allTasks, wave, feedback) {
  if (wave || feedback || !state.brownfield?.headCommitSha) return false;
  if (allTasksSealed(state, allTasks)) return true;
  return Boolean(
    state.blockedMilestone
    && !state.milestoneAssignment
    && !state.teamAssignment
    && (!state.brownfield.testResult || state.brownfield.testResult.ok === true)
    && allTasksSealed({ ...state, blockedMilestone: null }, allTasks),
  );
}

export async function runBrownfieldCodingStrategy(ctx, allTasks) {
  const { state, tracer } = ctx;
  const existingWorktree = codingWorktree(state);
  const pending = state.pendingRecovery;
  if (isCodingRecheck(pending)) return recheckCoding(ctx, pending);
  const wave = activeFollowUpWave(state);
  const codingFeedback = wave ? waveFeedback(ctx, wave) : resolveCodingReworkFeedback(ctx, existingWorktree);
  if (shouldRecheck(state, allTasks, wave, codingFeedback)) {
    tracer.log('coding', 'info', 'sealed_recheck', '全部任务已封存，未发现新问题，仅复验当前提交。');
    return recheckCoding(ctx, { action: 'recheck', head: state.brownfield.headCommitSha });
  }
  const common = buildCodingCommonOptions(ctx, codingFeedback);
  const restored = await recoverIntegration(ctx, existingWorktree, common, codingFeedback, wave);
  if (restored) return restored;
  const pendingMilestone = resolvePendingMilestone(state);
  const incrementalRework = !pendingMilestone && shouldUseIncrementalRework(codingFeedback, existingWorktree, tracer);
  const skipCompletedMilestones = canSkipCompletedMilestones(pendingMilestone, state, existingWorktree);
  const artPrep =
    incrementalRework || skipCompletedMilestones || state.milestoneAssignment
      ? { worktree: existingWorktree, startPoint: null, assetPromptBlock: '' }
      : await prepareArtAssetsWorktree(ctx, common, existingWorktree);
  if (artPrep.assetPromptBlock)
    common.requirements = appendFeedbackBlock(common.requirements, '美术方向与资产状态', artPrep.assetPromptBlock);
  const worktreeForRun = artPrep.worktree || existingWorktree;
  if (wave) return runWaveWithMilestoneGuard(ctx, common, allTasks, codingFeedback, existingWorktree, pendingMilestone);
  if (isTeamCodingEligible(state, allTasks)) {
    if (shouldRunMilestoneTeam({ state, allTasks, incrementalRework, skipCompletedMilestones })) {
      return runAutoMilestoneTeam({
        ctx,
        common,
        allTasks,
        repairFeedback: codingFeedback,
        initialWorktree: worktreeForRun,
        initialHead: resolveMilestoneInitialHead(state, pendingMilestone, existingWorktree, artPrep.startPoint),
        teamOptions,
        appendCodingMemoryContext,
      });
    }
    return runTeam(ctx, common, allTasks, incrementalRework ? codingFeedback : null, worktreeForRun, artPrep.startPoint);
  }
  return serialStrategy(ctx, { incrementalRework, allTasks, codingFeedback, common, worktreeForRun });
}
