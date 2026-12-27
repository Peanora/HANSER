import { distillAndRecordRunLessons } from '../../memory/self-improving-loop.mjs';
import { captureRunTiming } from '../../reports/run-timing.mjs';
import { assertReleasePrerequisites } from '../node-registry.mjs';
import { requireRepairProof } from '../repair-proof.mjs';
import { recordUnityExperience, releaseExperience } from '../unity-experience-evidence.mjs';
import { evaluateVerificationLevel } from '../verification-level.mjs';
import { prepareDelivery, shouldDeferWindowsDelivery, verifyDelivery } from '../windows-delivery.mjs';
import { checkProof, currentBrowserEvidence, inspectCtxWorktree } from './candidate-evidence.mjs';
import { assertCompleteCandidate } from './milestones.mjs';
import { buildBrownfieldPsp, buildBrownfieldRtm, writeReleaseDeliverySummary } from './release-report.mjs';

function buildReleaseVerificationRecord(bf, warnings) {
  const tr = bf?.testResult || {};
  return {
    commitSha: bf?.headCommitSha || null,
    treeSha: tr.treeSha || null,
    command: tr.command || null,
    environment: tr.environment || null,
    verifiedAt: new Date().toISOString(),
    warnings,
  };
}

function finalizeBrownfieldLevelAndMemory(ctx, state, run, bf) {
  run.verificationLevel = evaluateVerificationLevel({
    brownfieldState: state,
    attempt: { browser: currentBrowserEvidence(state) },
    projectManifest: state.onboarding ? state.onboarding.manifest : null,
  });
  if (!ctx.memoryStore || !bf.headCommitSha) return;
  const files = bf.diff && bf.diff.changedFiles ? bf.diff.changedFiles.join(', ') : '';
  ctx.memoryStore.remember({
    projectId: ctx.projectId,
    role: 'shared',
    category: 'adr',
    modulePath: '*',
    title: `存量仓库完成改造 (${String(bf.headCommitSha).slice(0, 8)})`,
    content: `修改文件：${files}；验收等级：${run.verificationLevel.level}`,
    sourceRunId: ctx.runId,
  });
}

function releaseCategory(error) {
  if (error.code === 'milestone_blocked') return error.code;
  if (/Windows\.zip/iu.test(error.message) || error.code === 'archive_failed') return 'archive_failed';
  if (error.code === 'candidate_commit_mismatch') return error.code;
  if (error.code === 'receipt_binding_mismatch') return 'delivery_receipt_missing';
  if (/不一致|不匹配|commit mismatch/iu.test(error.message)) return 'candidate_commit_mismatch';
  if (/审查|评审|review/iu.test(error.message)) return 'review_missing';
  return error.code || 'release_prerequisite_failed';
}

function releaseOwner(category, deferredWindows = false) {
  if (category === 'review_missing') return 'review';
  if (category === 'archive_failed' || category === 'delivery_receipt_missing')
    return deferredWindows ? 'release' : 'api_test';
  if (category === 'milestone_blocked' || category === 'parallel_merge_conflict') return 'coding';
  return 'release';
}

async function ensureReleaseWindowsDelivery(ctx, bf) {
  if (!shouldDeferWindowsDelivery(ctx)) {
    await verifyDelivery(ctx);
    return;
  }
  try {
    await prepareDelivery(ctx, ctx.buildWindowsPlayer, { nodeId: 'release' });
    if (bf.requiresWindowsProof) checkProof(ctx, bf, false, 'release');
  } catch (error) {
    if (error?.faultOwner === 'candidate') bf.ok = false;
    throw error;
  } finally {
    await recordUnityExperience(ctx);
  }
}

async function releaseCandidate(ctx) {
  delete ctx.state.releaseFailure;
  delete ctx.run.releaseFailure;
  assertCompleteCandidate(ctx);
  requireRepairProof(ctx);
  await ctx.unityHotRunner?.dispose();
  const { state, run, tracer, receipts } = ctx;
  const bf = state.brownfield || {};
  await ensureReleaseWindowsDelivery(ctx, bf);
  const liveSnapshot = await inspectCtxWorktree(ctx, false);
  const runSnapshot = { ...run, nodeTraces: tracer.snapshot(), artifacts: tracer.listArtifacts(), brownfieldState: state };
  const prereq = assertReleasePrerequisites(runSnapshot, { liveSnapshot });
  const warnings = Array.isArray(prereq.warnings) ? prereq.warnings : [];
  const testOk = Boolean(bf.testResult?.ok);
  const rtm = buildBrownfieldRtm(state, testOk);
  run.runTiming = captureRunTiming(ctx);
  tracer.registerArtifact({
    nodeId: 'release',
    name: 'run-timing.json',
    title: '累计耗时与返工统计',
    stageId: 'export',
    kind: 'json',
    content: JSON.stringify(run.runTiming, null, 2),
  });
  const psp = buildBrownfieldPsp(state, run, tracer, receipts, testOk);
  run.rtm = rtm;
  run.psp = psp;
  run.verificationWarnings = warnings;
  state.releaseVerification = buildReleaseVerificationRecord(bf, warnings);
  finalizeBrownfieldLevelAndMemory(ctx, state, run, bf);
  if (ctx.memoryStore) {
    try {
      distillAndRecordRunLessons({
        memoryStore: ctx.memoryStore,
        projectId: ctx.projectId,
        runId: ctx.runId,
        pspReport: psp,
        bugTracker: state.bugTracker ?? [],
        releasePassed: testOk,
        failureReason: testOk ? '' : warnings.join(' '),
      });
    } catch {
      // Best-effort self-improving memory writeback.
    }
  }
  tracer.registerArtifact({
    nodeId: 'release',
    name: 'rtm-matrix.md',
    title: '端到端 RTM 需求追踪矩阵',
    stageId: 'export',
    kind: 'markdown',
    content: rtm.markdown,
  });
  tracer.registerArtifact({
    nodeId: 'release',
    name: 'psp-postmortem.md',
    title: 'PSP 过程度量与复盘报告',
    stageId: 'export',
    kind: 'markdown',
    content: psp.markdown,
  });
  const experienceSuffix = releaseExperience(state, tracer);
  const warningSuffix = warnings.length ? `（未验证提示：${warnings.join(' ')}）` : '';
  tracer.finishNode('release', {
    summary: `存量仓库增量改造完成，候选分支 ${run.gitBranch || ''} 已就绪${warningSuffix}。${experienceSuffix}`,
    releasedCommitSha: bf.headCommitSha || null,
    proof: { checked: testOk },
    warnings,
  });
  writeReleaseDeliverySummary(ctx, { rtm, psp, warnings });
}

export async function execReleaseNode(ctx) {
  try {
    return await releaseCandidate(ctx);
  } catch (error) {
    const category = releaseCategory(error);
    const diagnostic = {
      category,
      stage: 'release',
      responsibleStage: releaseOwner(category, shouldDeferWindowsDelivery(ctx)),
      message: error.message,
    };
    ctx.state.releaseFailure = ctx.run.releaseFailure = diagnostic;
    ctx.tracer?.finishNode?.('release', { status: 'failed', summary: error.message, proof: diagnostic });
    throw Object.assign(error, {
      category,
      code: error.code || category,
      ...(error.faultOwner ? { faultOwner: error.faultOwner } : {}),
    });
  }
}
