import { hostVerificationFailure } from '../../../runtime/unity-readiness.mjs';
import { digestText } from '../../context.mjs';
import { createVerificationEvidenceBundle, runtimeEvidence } from '../brownfield-verification.mjs';
import { blockPendingRepairs } from '../repair-proof.mjs';
import { collectVisualQaEvidence, evaluateApiTestVisualGate } from '../visual-qa-loop.mjs';
import { bindRuntimePolicy, checkProof, configureWindowsProof } from './candidate-evidence.mjs';
import { assertCompleteCandidate, enforceMilestoneCompletion } from './milestones.mjs';
import { extractFailureExcerpt, registerBrownfieldTestLog } from './test-report.mjs';

async function failCoding(ctx, bf, summary) {
  bf.ok = false;
  const host=hostVerificationFailure(bf.testResult);
  if (!host) blockPendingRepairs(ctx, 'coding', summary);
  bf.verificationFailure = { summary, commit: bf.headCommitSha };
  if (bf.checkpoint) bf.checkpoint.verificationFailure = bf.verificationFailure;
  registerBrownfieldTestLog(ctx.tracer, bf.testResult, 'coding');
  ctx.tracer.finishNode('coding', { status: 'failed', summary });
  await ctx.saveCodingProgress?.();
  throw Object.assign(new Error(summary), { code: 'coding_verification_failed', recoverable: true, ...(host && {faultOwner:'host'}) });
}

export async function enforceCodingVerification(ctx, bf) {
  const result = bf.testResult;
  if (!result?.actualExecuted || result.skipped || (result.ok !== false && bf.ok !== false)) return;
  delete bf.verificationBundle;
  bindRuntimePolicy(ctx.state, ctx.run, bf);
  bf.runtimeProof ??= runtimeEvidence(ctx.run, bf, null, result, true);
  await failCoding(ctx, bf, '集成测试失败 ' + extractFailureExcerpt(result.stderr, result.stdout, result.exitCode));
}

function codingPolishConfig(state) {
  return state.onboarding?.manifest?.visualPolish;
}

async function bundleCodingEvidence(ctx, bf, result) {
  const polishConfig = codingPolishConfig(ctx.state);
  const start = Date.now();
  const evidence = await collectVisualQaEvidence(bf.worktreePath, { baseline: result.visualBaseline?.files, polishConfig });
  const screenshots = evidence.allScreenshots;
  if (polishConfig?.enabled && screenshots.length) {
    const gate = evaluateApiTestVisualGate(evidence, { polishConfig });
    bf.visualGateStatus = gate.ok ? 'passed' : 'blocked';
    bf.verificationTelemetry = { ...result.verificationTelemetry, visualGateMs: Date.now() - start };
    ctx.tracer?.log?.('coding', 'info', 'verification_phases', JSON.stringify(bf.verificationTelemetry));
    if (!gate.ok) {
      ctx.state.visualQa = { ...evidence.manifest, blockingIssues: gate.blockingIssues, candidateCommit: bf.headCommitSha };
      await failCoding(ctx, bf, '视觉验收失败 ' + gate.blockingIssues.join('；'));
    }
  }
  if (!result.visualBaseline || !result.executionId || evidence.blockingIssues.length) return;
  bf.verificationBundle = createVerificationEvidenceBundle({
    candidateCommit: result.commitSha,
    sourceHash: result.treeSha,
    commandFingerprint: digestText(result.command),
    executionId: result.executionId,
    passed: true,
    runtimeProof: bf.runtimeProof || { ok: true, status: 'not_required' },
    visualBaseline: result.visualBaseline,
    capturedScreenshots: screenshots,
    testResult: result,
  });
}

export async function precheckCoding(ctx, bf) {
  if (bf.blockedMilestone) enforceMilestoneCompletion(ctx, bf);
  assertCompleteCandidate(ctx);
  delete bf.verificationBundle;
  const result = bf.testResult;
  if (!result?.actualExecuted || result.skipped) return;
  bindRuntimePolicy(ctx.state, ctx.run, bf);
  configureWindowsProof(ctx, bf);
  if (bf.runtimeProofPolicy.required) {
    if (result.ok) checkProof(ctx, bf, true);
    else bf.runtimeProof = runtimeEvidence(ctx.run, bf, null, result, true);
  }
  if (result.ok) await bundleCodingEvidence(ctx, bf, result);
}
