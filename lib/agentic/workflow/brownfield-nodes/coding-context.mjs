import { hostVerificationFailure } from '../../../runtime/unity-readiness.mjs';
import { canRecheckFixtureGap } from '../../../runtime/verification-fixtures.mjs';
import { existsSync } from 'node:fs';
import { repositoryReference } from '../../../project-space/continuity.mjs';
import { formatMemoryPromptContext } from '../../memory/project-memory-store.mjs';
import { buildSelfImprovingPromptFeedback } from '../../memory/self-improving-loop.mjs';
import { formatRuntimeProofContract } from '../runtime-proof.mjs';
import { clippedFailure, failureDetails, unityLines } from '../unity-failure-context.mjs';
import { deliveryStrategyFor } from '../windows-delivery.mjs';
import { withAssetCatalog } from './asset-catalog.mjs';
import { frozenPaths } from './candidate-evidence.mjs';
import { gatherEnforcedPaths } from './supervision.mjs';
import { unityProtectedPaths } from '../unity-repair-scope.mjs';
import { appendFeedbackBlock, withEngineContext } from './requirements-context.mjs';

export function appendCodingMemoryContext(requirements, memoryStore, projectId, paths = []) {
  if (!memoryStore || !projectId) return requirements;
  const entries = memoryStore.recall({ projectId, role: 'coding', paths, limit: 10 });
  const block = formatMemoryPromptContext(entries);
  const { block: selfLoopBlock } = buildSelfImprovingPromptFeedback({ memoryStore, projectId, role: 'coding' });
  return [requirements, block, selfLoopBlock].filter(Boolean).join('\n\n');
}

export function buildCodingCommonOptions(ctx, codingFeedback) {
  const { requirements, state, graph, worktreesRoot, runId, tracer, ac } = ctx;
  const priorFailureText = codingFeedback && unityLines(failureDetails(state.brownfield));
  const baseline = appendFeedbackBlock(requirements, '历史交接与回归参考', repositoryReference(ctx));
  const assigned = appendFeedbackBlock(
    withAssetCatalog(ctx, withEngineContext(ctx, baseline)),
    '主管派工意见',
    state.directorInstructions?.coding,
  );
  const baseReqs = appendFeedbackBlock(
    assigned,
    '运行态证明契约',
    formatRuntimeProofContract(state.runtimeProofPolicy, { deliveryStrategy: deliveryStrategyFor(ctx) }),
  );
  return {
    repoPath: graph.targetRepoPath,
    sourceCommit: graph.sourceCommit || null,
    protectedPaths: frozenPaths(ctx),
    metadataPolicy:{
      protectedPaths:unityProtectedPaths(ctx),
      writePaths:[...(state.brownfield?.enforcedWritePaths || []),...gatherEnforcedPaths(state,state.brownfield || {})],
      savedCheckpoint:state.unityMetadataCheckpoint,
      async saveCheckpoint(checkpoint) {
        state.unityMetadataCheckpoint=checkpoint;
        await ctx.saveCodingProgress?.();
      },
    },
    priorFailureText: priorFailureText || codingFeedback,
    requirements: appendFeedbackBlock(
      baseReqs,
      ctx.state.pendingRecovery ? '主管自动返工' : '人工补充指令',
      priorFailureText ? [codingFeedback, priorFailureText].join('\n') : codingFeedback,
    ),
    spec: state.spec || null,
    minimalPrototype: state.repositoryProfile?.minimalPrototype === true,
    worktreesRoot,
    runId,
    tracer,
    signal: ac.signal,
  };
}

function collectReviewBlockingIssues(review) {
  const aggregated = [...(review.blockingCodeDefects || []), ...(review.blockingVerificationGaps || [])];
  if (aggregated.length) return aggregated;
  return (review.seats || []).flatMap(seat =>
    (seat?.issues || []).filter(i => i?.severity === 'blocking' || i?.severity === 'critical'),
  );
}

function formatReviewReworkSummary(review) {
  if (!review || review.verdict === 'pass') return null;
  const issues = collectReviewBlockingIssues(review);
  if (!issues.length && !review.openBlockingIssues) return null;
  const lines = issues.slice(0, 16).map(i => {
    const loc = i.evidence?.path || i.file || i.target || 'review';
    const detail = String(i.detail || i.description || i.symptom || '').slice(0, 260);
    return `- [${loc}] ${i.title || '阻塞问题'}：${detail}`;
  });
  return `复用已有完成编码的隔离工作区，定点修复独立审查发现的以下阻塞项并保持原有全部测试通过：\n${lines.join('\n') || review.summary || '请按审查意见修复阻塞项。'}`;
}

export function deriveCodingRetryFeedback(state) {
  if (hostVerificationFailure(state?.brownfield?.testResult) || canRecheckFixtureGap(state?.brownfield)) return null;
  const failedTest = state?.brownfield?.testResult;
  if (failedTest?.ok === false) {
    const detail = clippedFailure(failureDetails(state.brownfield), 2000);
    return `复用已有完成编码的隔离工作区，定点修复以下未通过测试并确认全部变绿：\n${detail || '请运行仓库测试命令并修复所有失败用例。'}`;
  }
  return formatReviewReworkSummary(state?.review);
}

export function resolveCodingReworkFeedback(ctx, existingWorktree) {
  const explicit = ctx.reworkFeedbackByNode?.coding || ctx.humanFeedback || null;
  if (explicit) return explicit;
  if (!existingWorktree || !existsSync(existingWorktree.worktreePath)) return null;
  return deriveCodingRetryFeedback(ctx.state);
}
