import { hostVerificationFailure } from '../../../runtime/unity-readiness.mjs';
import { buildFailedRepoTestResult, validateBrownfieldTestEvidence } from '../brownfield-verification.mjs';
import { assertBaselineTests, assertMaterialChange } from '../change-evidence.mjs';
import { syncIndependentTestRequirement } from '../independent-test.mjs';
import { blockPendingRepairs, verifyRepairCards } from '../repair-proof.mjs';
import { buildOneShotRuntimeProofFeedback } from '../runtime-proof.mjs';
import { recordUnityExperience } from '../unity-experience-evidence.mjs';
import { prepareDelivery, shouldDeferWindowsDelivery } from '../windows-delivery.mjs';
import {
  assertProtectedBaseline,
  bindRuntimePolicy,
  checkProof,
  configureWindowsProof,
  inspectCtxWorktree,
  runtimeProofFailureError,
  validateRecheck,
} from './candidate-evidence.mjs';
import { verifyMcpAndVisuals } from './engine-verification.mjs';
import { assertCompleteCandidate } from './milestones.mjs';
import { runOrReuseBrownfieldApiTest, verificationRunner } from './repository-test.mjs';
import { verifyExtras } from './supplemental-checks.mjs';
import { registerBrownfieldTestLog } from './test-report.mjs';

function failApiTestNode(tracer, bf, result, message) {
  if (bf) {
    bf.testResult = result;
    bf.ok = false;
  }
  registerBrownfieldTestLog(tracer, result);
  tracer.finishNode('api_test', { status: 'failed', summary: message });
  throw new Error(message);
}

function ensureApiTestWorktreeReady(ctx, bf, worktreePath) {
  if (bf && worktreePath) return;
  const missing = buildFailedRepoTestResult({
    command: '',
    stderr: '未执行编码阶段或缺少隔离工作区路径，无法执行目标仓库测试。',
    errorCode: 'missing_worktree',
    actualExecuted: false,
    worktreePath,
    runSource: 'api_test',
  });
  failApiTestNode(ctx.tracer, bf, missing, '目标仓库测试失败：未执行编码阶段或缺少隔离工作区路径。');
}

function ensureLiveWorktreeSnapshot(ctx, bf, worktreePath, liveSnapshot) {
  if (liveSnapshot?.exists && liveSnapshot.isGitRepo) return;
  const missing = buildFailedRepoTestResult({
    command: liveSnapshot?.expectedCommand || bf.verifyCommand || '',
    stderr: liveSnapshot?.error || `隔离工作区不可用：${worktreePath}`,
    errorCode: liveSnapshot?.errorCode || 'missing_worktree',
    actualExecuted: false,
    worktreePath,
    rollbackId: ctx.run.lastRollback?.id || null,
    runSource: 'api_test',
  });
  failApiTestNode(ctx.tracer, bf, missing, missing.stderr);
}

function verificationFailure(testResult, evidence, bf) {
  if (testResult.ok && evidence.runtimeProof?.status === 'failed')
    return '运行态证明失败 ' + buildOneShotRuntimeProofFeedback(evidence.runtimeProof, bf.runtimeProofPolicy);
  return resolveApiTestFailureReason(testResult, evidence);
}

function buildApiVerificationError(testResult, evidence, bf) {
  const reason = verificationFailure(testResult, evidence, bf);
  if (testResult.ok && evidence.runtimeProof?.status === 'failed') {
    return runtimeProofFailureError(reason, evidence.runtimeProof);
  }
  return new Error(reason);
}

function resolveApiTestFailureReason(testResult, evidence) {
  if (testResult.errorCode === 'missing_verify_command' || testResult.errorCode === 'unsupported_verify_command') {
    return testResult.stderr || evidence.blockers[0];
  }
  return evidence.blockers[0] || `目标仓库测试命令失败（exit ${testResult.exitCode ?? 1}）`;
}

function resetUnityEvidence(state, run) {
  if (state.repositoryProfile?.engine !== 'unity') return;
  delete state.experienceEvidence;
  delete state.evidenceManifest;
  state.mcpVerification = run.mcpVerification = null;
}

function apiWorkspace(run, bf) {
  return run.worktreePath || bf?.worktreePath;
}

function forceVerification(ctx, independent, rechecking) {
  return (
    rechecking || ctx.forceFreshRun || ctx.run.forceFreshRun || (independent && !ctx.state.brownfield.verificationBundle)
  );
}

function logVerification(ctx, bf, result) {
  bf.verificationTelemetry.libraryCacheHit = result.libraryCacheHit ?? null;
  ctx.tracer.log?.('api_test', 'info', 'verification_reuse', JSON.stringify(bf.verificationTelemetry));
}

function recordGateStatuses(bf, testResult, evidence) {
  bf.repositoryTestStatus = testResult.ok ? 'passed' : 'blocked';
  bf.runtimeProofStatus = evidence.runtimeProof.ok ? 'passed' : 'blocked';
}

function recordTestedCandidate(ctx, bf, testResult) {
  const { run, tracer } = ctx;
  run.lastTestedCandidate = {
    commitSha: bf.headCommitSha,
    treeSha: testResult.treeSha,
    command: testResult.command,
    executedAt: testResult.executedAt,
    branch: bf.branchName,
    repoPath: ctx.graph.targetRepoPath,
  };
  tracer.registerArtifact({
    nodeId: 'api_test',
    name: 'tested-candidate.md',
    title: '最近通过仓库测试的候选版本',
    stageId: 'export',
    kind: 'markdown',
    content: [
      '# 最近通过仓库测试的候选版本',
      '',
      '此记录仅证明仓库测试通过。独立审查、宿主验收与发布状态请查看对应节点。',
      '',
      '提交 ' + bf.headCommitSha,
      '代码树 ' + testResult.treeSha,
      '',
      '在目标仓库目录执行下列命令，可在相邻的独立目录查看该版本，已有目录不会被覆盖。',
      '',
      '    git worktree add --detach ../preview-' + bf.headCommitSha.slice(0, 12) + ' ' + bf.headCommitSha,
    ].join('\n'),
  });
}

async function executeApiTest(ctx) {
  assertCompleteCandidate(ctx);
  const { tracer, state, run, startFromNodeId, runRepoVerify } = ctx;
  const bf = state.brownfield;
  const worktreePath = apiWorkspace(run, bf);
  ensureApiTestWorktreeReady(ctx, bf, worktreePath);
  await assertProtectedBaseline(ctx, bf, worktreePath);
  bindRuntimePolicy(state, run, bf);

  const liveSnapshot = await inspectCtxWorktree(ctx, true);
  ensureLiveWorktreeSnapshot(ctx, bf, worktreePath, liveSnapshot);
  resetUnityEvidence(state, run);
  configureWindowsProof(ctx, bf);
  const rechecking = validateRecheck(ctx.state.pendingRecovery, liveSnapshot);

  if (liveSnapshot.headCommitSha) bf.headCommitSha = liveSnapshot.headCommitSha;
  if (liveSnapshot.diff) {
    bf.diff = liveSnapshot.diff;
    run.brownfieldDiff = liveSnapshot.diff;
  }

  const forcedIndependent = syncIndependentTestRequirement(run, state, true);
  if (forcedIndependent) {
    bf.ok = false;
    bf.independentTest = null;
    assertMaterialChange(bf.diff);
    await assertBaselineTests(bf, ctx.ac.signal);
  }
  const verifyFn = verificationRunner(ctx, runRepoVerify);
  const testResult = await runOrReuseBrownfieldApiTest({
    state,
    run,
    bf,
    liveSnapshot,
    worktreePath,
    startFromNodeId: forceVerification(ctx, forcedIndependent, rechecking) ? 'api_test' : startFromNodeId,
    verifyFn,
    signal: ctx.ac.signal,
  });
  Object.assign(
    bf.verificationTelemetry,
    { mcpUnityBootMs: 0, mcpVerifyMs: 0, visualGateMs: 0 },
    testResult.verificationTelemetry,
  );
  logVerification(ctx, bf, testResult);
  const evidence = validateBrownfieldTestEvidence(testResult, { run, bf, liveSnapshot, candidateStage: true });
  bf.runtimeProof = evidence.runtimeProof;
  if (bf.runtimeProof?.status === 'failed') {
    tracer.registerArtifact({
      nodeId: 'api_test',
      name: 'runtime-proof-audit.json',
      title: '运行态证明审计',
      kind: 'json',
      content: JSON.stringify(bf.runtimeProof, null, 2),
    });
  }
  recordGateStatuses(bf, testResult, evidence);
  bf.ok = evidence.ok;
  registerBrownfieldTestLog(tracer, testResult);

  if (!evidence.ok) {
    await recordUnityExperience(ctx);
    const err = buildApiVerificationError(testResult, evidence, bf);
    if (hostVerificationFailure(testResult)) err.faultOwner='host';
    tracer.finishNode('api_test', { status: 'failed', summary: err.message });
    throw err;
  }

  let { independent, extra } = await verifyExtras(ctx, state, bf, forcedIndependent);
  recordTestedCandidate(ctx, bf, testResult);
  try {
    extra += await verifyMcpAndVisuals(ctx, bf, worktreePath);
    await verifyRepairCards(ctx, testResult);
    if (shouldDeferWindowsDelivery(ctx)) {
      extra += ' Windows x64 独立构建与冷启动将在 review 全部通过后于 release 阶段统一执行。';
    } else {
      extra += await prepareDelivery(ctx, ctx.buildWindowsPlayer);
      if (bf.requiresWindowsProof) checkProof(ctx, bf, false);
    }
  } catch (error) {
    bf.ok = false;
    throw error;
  } finally {
    await recordUnityExperience(ctx);
  }
  tracer.finishNode('api_test', {
    summary:
      `目标仓库自带测试（${testResult.command}）全部通过（${testResult.durationMs || 0}ms · ${String(testResult.commitSha || '').slice(0, 10)}）。` +
      extra,
    testCommitSha: testResult.commitSha,
    testCommand: testResult.command,
    proof: { candidateCommit: bf.headCommitSha, checked: testResult.ok, independent, ...bf.verificationTelemetry },
  });
}

export async function execApiTestNode(ctx) {
  const start = Date.now();
  const bf = ctx.state.brownfield;
  if (bf) bf.verificationTelemetry = {};
  try {
    return await executeApiTest(ctx);
  } catch (error) {
    if (error.code !== 'repair_evidence_incomplete' && !['host','harness','platform'].includes(error.faultOwner)) blockPendingRepairs(ctx, 'api_test', error.message);
    throw error;
  } finally {
    if (bf) {
      bf.verificationTelemetry.totalApiTestMs = Date.now() - start;
      ctx.tracer?.log?.('api_test', 'info', 'verification_phases', JSON.stringify(bf.verificationTelemetry));
    }
  }
}
