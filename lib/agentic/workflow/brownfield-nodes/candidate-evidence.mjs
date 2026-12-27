import { protectedDrift, protectedPaths } from '../baseline-guard.mjs';
import { inspectWorktreeVerificationState, runtimeEvidence } from '../brownfield-verification.mjs';
import { browserProofMatches } from '../browser-supplement.mjs';
import { buildOneShotRuntimeProofFeedback, resolveRuntimeProofPolicy } from '../runtime-proof.mjs';
import { deliveryStrategyFor } from '../windows-delivery.mjs';

export function frozenPaths(ctx) {
  const { state, run } = ctx;
  const authorized = new Set(run.authorizedProtectedPaths || []);
  return protectedPaths(
    run.requirements,
    ctx.requirements,
    state.onboarding,
    state.spec,
    state.reviewScope,
    run.reviewScope,
  ).filter(file => !authorized.has(file));
}

export async function assertProtectedBaseline(ctx, bf, worktreePath) {
  const paths = frozenPaths(ctx);
  if (!paths.length) return;
  const drift = await protectedDrift({ worktreePath, baseCommitSha: ctx.run.baseCommitSha || bf.baseCommitSha, paths });
  if (drift.length) throw Error('Protected baseline drift ' + drift.join(', '));
}

export async function inspectCtxWorktree(ctx, includeDiff) {
  const bf = ctx.state.brownfield || {};
  const worktreePath = ctx.run.worktreePath || bf.worktreePath || null;
  if (!worktreePath) return null;
  const inspectFn = ctx.inspectWorktree || inspectWorktreeVerificationState;
  return inspectFn({
    worktreePath,
    baseCommitSha: ctx.run.baseCommitSha || bf.baseCommitSha || null,
    verifyCommandOverride: bf.verifyCommandOverride || null,
    includeDiff,
  });
}

export function validateRecheck(pending, liveSnapshot) {
  if (pending?.action !== 'recheck') return false;
  if (liveSnapshot?.dirty !== false || pending.head !== liveSnapshot.headCommitSha) {
    throw Object.assign(Error('复验时工作区或版本已变化，保留现场。'), { code: 'worker_supervision_blocked' });
  }
  return true;
}

export function bindRuntimePolicy(state, run, bf) {
  const manifest = state.onboarding?.manifest || run.projectManifest;
  state.runtimeProofPolicy ??= bf.runtimeProofPolicy || resolveRuntimeProofPolicy({ manifest, spec: state.spec });
  bf.runtimeProofPolicy = state.runtimeProofPolicy;
}

export function configureWindowsProof(ctx, bf) {
  bf.deliveryStrategy = deliveryStrategyFor(ctx);
  bf.requiresWindowsProof = Boolean(bf.runtimeProofPolicy?.required && bf.deliveryStrategy === 'unity_platform_windows');
  delete bf.windowsReceipt;
}

export function runtimeProofFailureError(reason, runtimeProof) {
  const faultOwner = runtimeProof?.failureSource || 'candidate';
  return Object.assign(Error(reason), {
    code: faultOwner === 'candidate' ? 'runtime_proof_failed' : 'runtime_proof_evidence_error',
    faultOwner,
  });
}

export function checkProof(ctx, bf, candidate, stageNodeId = null) {
  bf.runtimeProof = runtimeEvidence(ctx.run, bf, null, bf.testResult, candidate);
  bf.runtimeProofStatus = bf.runtimeProof.ok ? 'passed' : 'blocked';
  if (bf.runtimeProof.ok) return;
  const err = runtimeProofFailureError(
    buildOneShotRuntimeProofFeedback(bf.runtimeProof, bf.runtimeProofPolicy),
    bf.runtimeProof,
  );
  if (err.faultOwner === 'candidate') bf.ok = false;
  const nodeId = stageNodeId || (candidate ? 'coding' : 'api_test');
  ctx.tracer.registerArtifact({
    nodeId,
    name: 'runtime-proof-audit.json',
    title: '运行态证明审计',
    kind: 'json',
    content: JSON.stringify(bf.runtimeProof, null, 2),
  });
  throw err;
}

export function matchesCaptured(bundle, shots) {
  if (!bundle) return true;
  const keys = items => items.map(s => JSON.stringify([s.path, s.modifiedAt, s.sha256])).sort();
  return JSON.stringify(keys(shots)) === JSON.stringify(keys(bundle.capturedScreenshots));
}

export function currentBrowserEvidence(state) {
  if (browserProofMatches(state)) return state.browserProof;
  const probe = state.browserE2e;
  return probe?.commit && probe.commit === state.brownfield?.headCommitSha ? probe : null;
}
