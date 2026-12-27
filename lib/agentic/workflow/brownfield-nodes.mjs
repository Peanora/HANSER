import { createCheckpoint } from '../../runtime/git-worktree.mjs';
import { execApiTestNode } from './brownfield-nodes/api-test.mjs';
import { execCodingNode } from './brownfield-nodes/coding.mjs';
import { execDesignReviewNode } from './brownfield-nodes/design-review.mjs';
import { execBrownfieldE2eNode } from './brownfield-nodes/e2e-test.mjs';
import { execIntakeNode } from './brownfield-nodes/intake.mjs';
import { execMeetingNode } from './brownfield-nodes/meeting.mjs';
import { execPlanningNode } from './brownfield-nodes/planning.mjs';
import { execReleaseNode } from './brownfield-nodes/release.mjs';
import { execReviewNode } from './brownfield-nodes/review.mjs';
import { execSpecNode } from './brownfield-nodes/spec.mjs';

// Existing clients import these stage operations and evidence checks directly.
export { execApiTestNode };
export { deriveCodingRetryFeedback } from './brownfield-nodes/coding-context.mjs';
export { enforceCodingVerification, precheckCoding } from './brownfield-nodes/coding-verification.mjs';
export { designSnapshot } from './brownfield-nodes/design-review.mjs';
export { classifyUnityCandidateError, mcpTimings } from './brownfield-nodes/engine-verification.mjs';
export {
  enforceMilestoneCompletion,
  hasCompletedAllMilestones,
  nextUnfinishedMilestone,
  resolveMilestoneInitialHead,
  resolvePendingMilestone,
  shouldRunMilestoneTeam,
} from './brownfield-nodes/milestones.mjs';
export {
  brownfieldReviewAudit,
  buildBrownfieldReviewExecution,
  reviewTestSources,
} from './brownfield-nodes/review-evidence.mjs';
export { shouldUseParallelReviewSeats } from './brownfield-nodes/review.mjs';
export { mergeClauseRepair } from './brownfield-nodes/spec.mjs';
export { gatherEnforcedPaths, supervisedPaths } from './brownfield-nodes/supervision.mjs';
export { reuseTeamAssignment } from './brownfield-nodes/team-coding.mjs';
export { applyVisualPolishReview, prepareVisualQaReviewEvidence } from './brownfield-nodes/visual-review.mjs';
export { requireRepairProof, verifyRepairCards } from './repair-proof.mjs';

async function execCustomNode(nodeId, cfg, ctx) {
  const { tracer, run, store, runId } = ctx;
  if (cfg.kind === 'checkpoint') {
    if (!run.worktreePath) {
      const msg = `检查点节点「${cfg.title}」缺少已创建的隔离 Worktree，无法创建真实检查点。`;
      tracer.finishNode(nodeId, { status: 'failed', summary: msg });
      throw new Error(msg);
    }
    const cpRes = await createCheckpoint({
      worktreePath: run.worktreePath,
      runId,
      nodeId,
      message: `chore(${runId}): custom checkpoint ${nodeId}`,
    });
    store.recordCheckpoint?.(runId, { nodeId, label: cfg.title, gitCommitSha: cpRes.commitSha, gitTag: cpRes.gitTag });
    tracer.finishNode(nodeId, {
      proof: { tag: cpRes.gitTag, candidateCommit: cpRes.commitSha },
      summary: `已创建真实工作区检查点 ${cpRes.gitTag}（${cpRes.commitSha.slice(0, 8)}）。`,
    });
    return;
  }
  if (cfg.kind === 'human_gate') {
    tracer.finishNode(nodeId, { summary: `人工门禁节点「${cfg.title}」已到达，等待人工审批决策。` });
    return;
  }
  const msg = `自定义节点「${cfg.title || nodeId}」（kind=${cfg.kind || 'unknown'}）尚未绑定执行处理器，禁止伪造通过。`;
  tracer.finishNode(nodeId, { status: 'failed', summary: msg });
  throw new Error(msg);
}

const BROWNFIELD_NODE_HANDLERS = {
  intake: execIntakeNode,
  meeting: execMeetingNode,
  spec: execSpecNode,
  planning: execPlanningNode,
  design_review: execDesignReviewNode,
  coding: execCodingNode,
  api_test: execApiTestNode,
  e2e_test: execBrownfieldE2eNode,
  review: execReviewNode,
  release: execReleaseNode,
};

/**
 * Dispatch execution of a single brownfield workflow node.
 * @param {string} nodeId
 * @param {Object} cfg
 * @param {Object} ctx
 */
export async function executeBrownfieldNode(nodeId, cfg, ctx) {
  const handler = BROWNFIELD_NODE_HANDLERS[nodeId];
  if (handler) {
    return handler(ctx);
  }
  return execCustomNode(nodeId, cfg, ctx);
}
