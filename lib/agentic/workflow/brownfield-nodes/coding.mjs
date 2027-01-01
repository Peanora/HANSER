import { preflightUnity } from '../../../runtime/unity-readiness.mjs';
import { shouldDeferWindowsDelivery } from '../windows-delivery.mjs';
import { SSE_EVENT_TYPES } from '../../../core/contracts.mjs';
import { attachBrownfieldTestMetadata } from '../brownfield-verification.mjs';
import { assertMaterialChange } from '../change-evidence.mjs';
import { activeFollowUpWave, completeFollowUpWave } from '../follow-up-waves.mjs';
import { syncIndependentTestRequirement } from '../independent-test.mjs';
import { isNodeEnabledInGraph } from '../node-registry.mjs';
import { verifyRepairCards } from '../repair-proof.mjs';
import { prepareAssetCatalog } from './asset-catalog.mjs';
import { assertProtectedBaseline } from './candidate-evidence.mjs';
import { runBrownfieldCodingStrategy } from './coding-strategy.mjs';
import { enforceCodingVerification, precheckCoding } from './coding-verification.mjs';
import { assertCompleteCandidate, enforceMilestoneCompletion } from './milestones.mjs';
import { ensureBrownfieldOnboardingAndTopology } from './project-context.mjs';
import { gatherEnforcedPaths, recordCodingSupervision } from './supervision.mjs';

function activeAssignments(state) {
  return activeFollowUpWave(state)?.tasks || state.directorCards || state.taskPlan?.tasks || [];
}

function recordCodingCheckpoint(ctx, bf) {
  if (!bf.checkpoint) return;
  const { store, runId, projectId, emitSse } = ctx;
  const label = bf.parallelSummary
    ? `主管集成提交（${bf.parallelSummary.workerCount} 路 / ${bf.diff.changedFiles.length} 文件）`
    : `Worktree 编码提交 (${bf.diff.changedFiles.length} 文件)`;
  const cp = store.recordCheckpoint?.(runId, {
    nodeId: 'coding',
    label,
    gitCommitSha: bf.checkpoint.commitSha,
    gitTag: bf.checkpoint.gitTag,
  });
  emitSse({
    projectId,
    runId,
    nodeId: 'coding',
    eventType: SSE_EVENT_TYPES.CHECKPOINT_CREATED,
    data: { checkpointId: cp?.id, gitTag: bf.checkpoint.gitTag, gitCommitSha: bf.checkpoint.commitSha },
  });
}

function formatCodingSummary(bf) {
  const testStatus = bf.ok ? '通过' : '失败';
  if (bf.parallelSummary) {
    return `动态集成（${bf.parallelSummary.workerCount} 项任务 → ${bf.branchName}）修改 ${bf.diff.changedFiles.length} 文件，集成测试${testStatus}。`;
  }
  return `隔离 Worktree（${bf.branchName}）修改 ${bf.diff.changedFiles.length} 文件，测试${testStatus}。`;
}

// The integration diff is cumulative. Individual worker permissions remain
// scoped to their own current assignment, including temporary repair cards. A
// serial repair reports only its own card, so the plan's grants must be added.
export function candidateWritePaths(state, previous, bf) {
  if (!previous?.enforcedWritePaths && !bf.enforcedWritePaths && !state.followUpWaves?.length && !bf.parallelSummary) return undefined;
  return [
    ...new Set([
      ...(previous?.enforcedWritePaths || []),
      ...(bf.enforcedWritePaths || []),
      ...gatherEnforcedPaths(state, bf),
      ...(bf.checkpoint?.unityMetadata?.paths || []),
    ]),
  ];
}

// Coding may stay on the same commit. Rollback and micro-iteration create a new
// revision and clear downstream trace data separately in candidate-revision.mjs.
function invalidateCandidate(state, previous, bf) {
  const writePaths = candidateWritePaths(state, previous, bf);
  if (writePaths) bf.enforcedWritePaths = writePaths;
  if (previous?.headCommitSha !== bf.headCommitSha) {
    delete state.review;
    delete state.visualQa;
    delete state.browserProof;
    delete state.polishAdvice;
    delete state.goalRelease;
  }
}

export async function execCodingNode(ctx) {
  const { state, run, tracer, receipts } = ctx;
  const allTasks = activeAssignments(state);
  await ensureBrownfieldOnboardingAndTopology(ctx, allTasks);
  await preflightUnity(ctx, shouldDeferWindowsDelivery);
  await prepareAssetCatalog(ctx, state.brownfield?.worktreePath);
  const previous = state.brownfield;
  const bf = await runBrownfieldCodingStrategy(ctx, allTasks);
  invalidateCandidate(state, previous, bf);
  await prepareAssetCatalog(ctx, bf.worktreePath);
  if (bf.testResult && run.lastRollback?.id) {
    bf.testResult = attachBrownfieldTestMetadata(bf.testResult, {
      worktreePath: bf.worktreePath,
      baseCommitSha: bf.baseCommitSha,
      rollbackId: run.lastRollback.id,
      runSource: 'coding',
    });
  }
  delete state.experienceEvidence;
  state.mcpVerification = run.mcpVerification = null;
  state.brownfield = bf;
  bf.runtimeProofPolicy = state.runtimeProofPolicy;
  delete state.brownfieldLayerProgress;
  for (const receipt of bf.receipts || []) if (!receipts.includes(receipt)) receipts.push(receipt);
  run.worktreePath = bf.worktreePath;
  run.gitBranch = bf.branchName;
  run.baseCommitSha = bf.baseCommitSha;
  run.brownfieldDiff = bf.diff;
  run.brownfieldTechStack = bf.inspection?.techStack || null;
  run.parallelIntegration = bf.parallelSummary || null;
  recordCodingSupervision(ctx, bf);
  recordCodingCheckpoint(ctx, bf);
  if (bf.checkpoint && bf.headCommitSha !== activeFollowUpWave(state)?.baseCommit) completeFollowUpWave(state, bf);
  await enforceCodingVerification(ctx, bf);
  await assertProtectedBaseline(ctx, bf, bf.worktreePath);
  enforceMilestoneCompletion(ctx, bf);
  assertCompleteCandidate(ctx);
  assertMaterialChange(bf.diff);
  syncIndependentTestRequirement(run, state, isNodeEnabledInGraph(ctx.graph, 'api_test'));
  await precheckCoding(ctx, bf);
  if (!isNodeEnabledInGraph(ctx.graph, 'api_test')) await verifyRepairCards(ctx, bf.testResult, 'coding');
  tracer.finishNode('coding', {
    summary: formatCodingSummary(bf),
    proof: {
      candidateCommit: bf.headCommitSha,
      files: bf.diff.changedFiles.length,
      milestoneGateStatus: bf.milestoneGateStatus,
      checked: true,
    },
  });
}
