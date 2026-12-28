import { fixtureDigest } from '../../../runtime/verification-fixtures.mjs';
import { unitySetting } from '../../../runtime/project-compat.mjs';
import { isTrustedFullUnityEvidence, runRepoVerifyCommand } from '../../brownfield/verification.mjs';
import { digestText } from '../../context.mjs';
import {
  attachBrownfieldTestMetadata,
  buildFailedRepoTestResult,
  canForwardTestFailure,
  isReusableCodingTestResult,
  verificationBundleMismatch,
} from '../brownfield-verification.mjs';
import { hasRepairCases } from '../repair-proof.mjs';
import { collectVisualQaEvidence, visualFingerprints } from '../visual-qa-loop.mjs';
import { matchesCaptured } from './candidate-evidence.mjs';

export function verificationRunner(ctx, custom) {
  const runner = ctx.unityHotRunner;
  if (custom) return (root, command, options) => custom(root, command, { ...options, unityHotRunner: runner });
  if (ctx.state.repositoryProfile?.engine !== 'unity') return runRepoVerifyCommand;
  return async (root, command, options) => {
    const warm = await runner?.ensureWarm?.();
    if (warm) ctx.tracer.log?.('api_test', 'info', 'unity_hot_runner', JSON.stringify(warm));
    return runRepoVerifyCommand(root, command, { ...options, repoPath: ctx.graph.targetRepoPath, tracer: ctx.tracer });
  };
}

async function visualBaseline(state, liveSnapshot, worktreePath) {
  const files = await visualFingerprints(worktreePath).catch(() => null);
  state.visualBaseline = files ? { head: liveSnapshot.headCommitSha, files } : null;
}

function allowsUnityReuse(context, state) {
  const { bf, liveSnapshot } = context;
  const result = bf.testResult;
  if (
    state.repositoryProfile?.engine === 'unity' ||
    /(?:^|[\s\\/])run-unity-tests\.mjs(?:\s|$)/iu.test(liveSnapshot.expectedCommand)
  ) {
    if (unitySetting('FORCE_INDEPENDENT_UNITY_API_TEST') === '1') {
      context.reason = 'unity_full_verification_forced';
      return false;
    }
    if ((result?.fixtureManifestSha256 ?? null)!==fixtureDigest(bf.worktreePath,context.repoPath)) {
      context.reason='unity_fixture_changed';
      return false;
    }
    context.reason = 'unity_full_verification';
    if (!isTrustedFullUnityEvidence(result, bf.verificationBundle, liveSnapshot)) return false;
  }
  return true;
}

async function reuseCodingEvidence(context, state) {
  const { bf, liveSnapshot } = context;
  const result = bf.testResult;
  if (!allowsUnityReuse(context, state)) return false;
  if (!hasRepairCases(state, result)) {
    context.reason = 'missing_repair_cases';
    return false;
  }
  if (canForwardTestFailure(result, context)) {
    state.visualBaseline = result.visualBaseline || null;
    return true;
  }
  if (!isReusableCodingTestResult(result, context)) return false;
  const bundle = bf.verificationBundle;
  if (!bundle) {
    state.visualBaseline = result.visualBaseline || null;
    return !result.executionId && !bf.requiresWindowsProof;
  }
  context.reason = verificationBundleMismatch(bundle, {
    candidateCommit: liveSnapshot.headCommitSha,
    sourceHash: liveSnapshot.treeSha,
    commandFingerprint: digestText(liveSnapshot.expectedCommand || ''),
    executionId: result.executionId,
  });
  if (context.reason) return false;
  if (bundle.visualBaseline.head !== liveSnapshot.headCommitSha || bundle.executionId !== result.executionId) return false;
  const evidence = await collectVisualQaEvidence(bf.worktreePath, { baseline: bundle.visualBaseline.files });
  if (!evidence.ok || !matchesCaptured(bundle, evidence.allScreenshots)) {
    context.reason = 'screenshots_changed';
    return false;
  }
  state.visualBaseline = structuredClone(bundle.visualBaseline);
  return true;
}

function reuseReason(start, reused, context) {
  if (reused) return null;
  if (start === 'api_test') return 'fresh_requested';
  return context.reason || (context.bf.verificationBundle ? 'test_not_reusable' : 'bundle_missing');
}

export async function runOrReuseBrownfieldApiTest({
  state,
  run,
  bf,
  liveSnapshot,
  worktreePath,
  startFromNodeId,
  verifyFn,
  signal,
}) {
  const existing = bf.testResult;
  const context = { run, bf, liveSnapshot, repoPath:run.workflowGraph?.targetRepoPath || bf.inspection?.repoPath };
  const reused = startFromNodeId !== 'api_test' && (await reuseCodingEvidence(context, state));
  bf.verificationTelemetry = { verificationReused: reused, reuseSkipReason: reuseReason(startFromNodeId, reused, context) };
  if (reused) return existing;
  delete bf.verificationBundle;
  await visualBaseline(state, liveSnapshot, worktreePath);

  const command = liveSnapshot.expectedCommand || '';
  const baseCommitSha = run.baseCommitSha || bf.baseCommitSha || null;
  const rollbackId = run.lastRollback?.id || null;
  if (!command) {
    const failed = buildFailedRepoTestResult({
      command: '',
      stderr: '目标仓库当前版本未检测到可执行测试命令，拒绝伪造通过。',
      errorCode: 'missing_verify_command',
      actualExecuted: false,
      worktreePath,
      snapshot: liveSnapshot,
      baseCommitSha,
      rollbackId,
      runSource: 'api_test',
    });
    bf.testResult = failed;
    bf.verifyCommand = null;
    return failed;
  }

  const rawResult = await verifyFn(worktreePath, command, {
    signal,
    snapshot: liveSnapshot,
    baseCommitSha,
    rollbackId,
    runSource: 'api_test',
  });
  const testResult = attachBrownfieldTestMetadata(rawResult, {
    snapshot: liveSnapshot,
    worktreePath,
    baseCommitSha,
    rollbackId,
    runSource: 'api_test',
  });
  bf.testResult = testResult;
  bf.verifyCommand = testResult.command || command;
  return testResult;
}
