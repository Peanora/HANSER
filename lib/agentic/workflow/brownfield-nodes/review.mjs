import path from 'node:path';
import { reviewCandidateAndTests } from '../../acceptance/review.mjs';
import { createReviewBudget } from '../../review/budget.mjs';
import { validateBrownfieldTestEvidence } from '../brownfield-verification.mjs';
import { isNodeEnabledInGraph } from '../node-registry.mjs';
import { repairReviewContext, requireRepairProof } from '../repair-proof.mjs';
import { checkDuplicateReview, evaluatePreReviewGate, recordReviewGateExecution } from '../review-gate.mjs';
import { collectUniqueReviewBlockers } from '../rework-convergence.mjs';
import { formatRuntimeProofBlock } from '../runtime-proof.mjs';
import { continuous } from '../supervisor-recovery.mjs';
import { upsertSupervisorFact } from '../supervisor-context.mjs';
import { recordSpan } from '../supervisor-telemetry.mjs';
import { supplementTestMatches } from '../supplement-test.mjs';
import { unityReviewRisks } from '../unity-diagnostics.mjs';
import { currentExperience } from '../unity-experience-evidence.mjs';
import { isCurrentWindowsPlayer, shouldDeferWindowsDelivery, verifyDelivery } from '../windows-delivery.mjs';
import { withAssetCatalog } from './asset-catalog.mjs';
import { assertProtectedBaseline, bindRuntimePolicy, inspectCtxWorktree } from './candidate-evidence.mjs';
import { assertCompleteCandidate } from './milestones.mjs';
import { appendFeedbackBlock } from './requirements-context.mjs';
import {
  brownfieldReviewAudit,
  browserReviewEvidence,
  buildBrownfieldReviewExecution,
  buildReviewHttpSummary,
  loadBrownfieldReviewFiles,
  reviewTestSources,
} from './review-evidence.mjs';
import { applyUnityArtDirectorReview, applyVisualPolishReview, assertVisualReadiness, prepareVisualQaReviewEvidence } from './visual-review.mjs';

function hasCurrentWindowsDelivery(ctx, bf) {
  return isCurrentWindowsPlayer(ctx.state, bf?.headCommitSha, { requireReceipt: true });
}

async function ensureReviewBinding(ctx, bf, testResult) {
  bindRuntimePolicy(ctx.state, ctx.run, bf);
  if ((ctx.state.supplementPlan || ctx.state.supplementRequest) && !supplementTestMatches(ctx.state))
    throw Error('当前提交缺少匹配的独立补充测试结果，请重新验证。');
  if (
    ctx.state.runtimeProofPolicy.required ||
    (ctx.reworkFeedbackByNode?.review && testResult) ||
    (ctx.run?.dispatchPolicy === 'supervisor-v1' && isNodeEnabledInGraph(ctx.graph, 'api_test'))
  ) {
    const liveSnapshot = await inspectCtxWorktree(ctx, false);
    const deferredWindows = shouldDeferWindowsDelivery(ctx) && !hasCurrentWindowsDelivery(ctx, bf);
    const binding = validateBrownfieldTestEvidence(testResult, {
      run: ctx.run,
      bf,
      liveSnapshot,
      candidateStage: deferredWindows,
    });
    bf.runtimeProof = binding.runtimeProof;
    if (!binding.ok) throw Object.assign(new Error(binding.blockers.join('；')), { code: 'review_candidate_changed' });
  }
}

function reviewRisks(ctx, files) {
  return [continuous(ctx) ? unityReviewRisks(files) : '', ctx.state.directorInstructions?.review]
    .filter(Boolean)
    .join('\n');
}

function changedLines(diff) {
  if ([diff.insertions, diff.deletions].every(n => Number.isInteger(n) && n >= 0)) return diff.insertions + diff.deletions;
  if (typeof diff.patch !== 'string' || !diff.patch.trim()) return Infinity;
  return diff.patch.split('\n').filter(line => /^[+-]/u.test(line) && !/^(?:\+\+\+|---)/u.test(line)).length;
}

function riskyReviewPath(file) {
  if (typeof file !== 'string' || !file.trim()) return true;
  const p = file.replaceAll('\\', '/');
  return (
    /\.(?:html?|css|tsx|jsx|vue|svelte|cs|sql)$/iu.test(p) ||
    /(?:^|\/)(?:package(?:-lock)?\.json|migrations\/|\.github\/|public\/|frontend\/|auth|security|crypto|permission|session|token|middleware|server\.)/iu.test(
      p,
    )
  );
}

export function shouldUseParallelReviewSeats({ run, graph, diff, state }) {
  if (graph?.workflowPreset === 'single_dev_mvp') return false;
  if (run?.dispatchPolicy !== 'supervisor-v1') return true;
  const files = diff?.changedFiles;
  if (!Array.isArray(files) || files.length < 1 || files.length > 2 || files.some(riskyReviewPath)) return true;
  return changedLines(diff) > 120 || reviewNeedsTeam(state);
}

function reviewNeedsTeam(state) {
  const tasks = state?.team?.tasks || state?.taskPlan?.tasks || [];
  return (
    tasks.length > 1 ||
    Boolean(state?.unityBootstrap || state?.mcpVerification || state?.review?.blockingCodeDefects?.length)
  );
}

function reviewRevision(repoPath, commit) {
  return repoPath && commit ? { repoPath, commit } : null;
}

function reviewExperienceContext(state) {
  return {
    repositoryProfile: state.repositoryProfile,
    experienceContract: state.spec?.experienceContract,
    experienceEvidence: currentExperience(state),
    presentationSpec: state.spec?.presentationSpec,
    evidenceManifest: state.evidenceManifest,
    experienceEvaluation: state.experienceEvaluation,
    impactAnalysis: state.impactAnalysis,
  };
}

async function resolveReviewDeliveryEvidence(ctx, candidateCommit) {
  const bf = ctx.state.brownfield || { headCommitSha: candidateCommit };
  if (shouldDeferWindowsDelivery(ctx) && !hasCurrentWindowsDelivery(ctx, bf)) {
    return 'Windows x64 独立构建与冷启动验收将在 review 全部通过后于 release 阶段同版本执行，当前无需因尚未打包 .exe 阻断审查。';
  }
  return verifyDelivery(ctx);
}

function reviewInputs(ctx) {
  const { state, run } = ctx;
  const previousIssues = state.reviewCheckpoint?.issues || [];
  const reviewPolicy = {
    requirements: run.requirements || ctx.requirements,
    spec: state.spec,
    scope: run.reviewScope,
    decisions: state.decisions,
    engine: state.repositoryProfile?.engine,
    rollback: run.lastRollback?.id,
    reviewer: run.modelSelection,
  };
  const previous=state.reviewCheckpoint;
  // A cancelled attempt never supersedes the last completed review. Only use
  // its verified delta, not an inherited seat, across a gap in attempt numbers.
  const completedReview=previous?.complete && !run.lastRollback ? {
    attempt:previous.reviewAttempt,commit:previous.candidateCommit,
  } : null;
  return { reviewPolicy, previousIssues, completedReview };
}

function recordReviewCheckpoint(state, review) {
  const issues = collectUniqueReviewBlockers(review);
  const { reviewAttempt, candidateCommit, reviewScope, complete, verdict } = review;
  const entry = { reviewAttempt, candidateCommit, complete, verdict, reviewScope, blockers: issues.length };
  (state.reviewHistory ??= []).push(entry);
  // Incomplete reviews still carry blockers, but cannot supply inherited seats.
  state.reviewCheckpoint = { ...entry, issues: structuredClone(issues) };
}

function finishBrownfieldReviewTrace(tracer, reviewOut) {
  const { complete, verdict, routing, openBlockingIssues, seats, metrics, bugTracker } = reviewOut;
  const passed = complete && verdict === 'pass' && routing === 'accepted' && openBlockingIssues === 0;
  const summary =
    `变更审查 ${verdict}，阻塞 ${openBlockingIssues} 项，${passed ? '允许提交候选分支' : '停止交付，请检查审查报告'}。` +
    (reviewOut.polishSummary || '');
  tracer.finishNode('review', {
    status: passed ? 'passed' : 'failed',
    summary,
    proof: { candidateCommit: reviewOut.candidateCommit },
    reviewSeats: {
      mode: reviewOut.reviewMode,
      complete,
      seats,
      metrics,
      bugTracker,
      routing,
      verdict,
      openBlockingIssues,
      reportArtifact: 'review-report-r1.md',
    },
  });
  if (!passed) throw new Error(summary);
}

async function enforcePreReviewDeterministicGate(ctx, bf, diff, testResult) {
  const liveSnapshot = bf.worktreePath ? await inspectCtxWorktree(ctx, false) : null;
  const gate = evaluatePreReviewGate(ctx, { bf, diff, testResult, liveSnapshot });
  ctx.tracer.registerArtifact?.({
    nodeId: 'review',
    name: 'pre-review-gate.json',
    title: '评审前确定性门禁报告',
    stageId: 'export',
    kind: 'json',
    content: JSON.stringify(gate, null, 2),
  });
  recordSpan(ctx, {
    phase: 'review_gate',
    step_id: 'review',
    status: gate.ok ? 'passed' : 'failed',
    resource_class: 'platform',
    failure_class: gate.failureClass,
    fact_ids: gate.factId ? [gate.factId] : [],
  });
  if (!gate.ok) {
    recordReviewGateExecution(ctx.state, gate, null);
    const summary = `评审前确定性门禁未通过（${gate.failureClass}），已跳过昂贵 LLM 审查：${gate.failedChecks.map(c => c.detail).join('；')}`;
    ctx.tracer.finishNode('review', { status: 'failed', summary, proof: { candidateCommit: gate.headCommit, gateReportHash: gate.gateReportHash } });
    throw Object.assign(new Error(summary), { code: 'pre_review_gate_failed', failureClass: gate.failureClass, gate });
  }
  const dup = checkDuplicateReview(ctx.state, gate);
  if (dup.duplicate) {
    const summary = `已阻止重复 Review：相同提交（${String(gate.headCommit).slice(0, 10)}）与门禁报告摘要（${gate.gateReportHash.slice(0, 12)}）已完成审查。`;
    recordSpan(ctx, {
      phase: 'review_gate',
      step_id: 'review',
      status: 'blocked',
      resource_class: 'platform',
      failure_class: 'budget_or_loop_exhausted',
      fact_ids: gate.factId ? [gate.factId] : [],
    });
    ctx.tracer.finishNode('review', { status: 'failed', summary, proof: { candidateCommit: gate.headCommit, gateReportHash: gate.gateReportHash } });
    throw Object.assign(new Error(summary), { code: 'duplicate_review_blocked', failureClass: 'budget_or_loop_exhausted', gate });
  }
  return gate;
}

function recordPreReviewPrerequisiteFailure(ctx, candidateCommit, error) {
  const message = error?.message;
  const failureClass = /Protected baseline drift/iu.test(String(message || '')) ? 'env_or_policy_block' : 'missing_proof';
  const commit = candidateCommit || null;
  const summary = String(message || error).slice(0, 240);
  const factId = `GATE-REVIEW-PRE-${(commit || 'unbound').slice(0, 8)}`;
  upsertSupervisorFact(ctx, {
    kind: 'gate',
    factId,
    gitCommit: commit,
    status: 'active',
    source: { kind: 'deterministic_gate', name: 'pre_review_prerequisite', commit },
    unresolvedChecks: [summary],
    payload: { ok: false, headCommit: commit, failureClass, summary },
  });
  recordSpan(ctx, {
    phase: 'review_gate',
    step_id: 'review',
    status: 'failed',
    resource_class: 'platform',
    failure_class: failureClass,
    error,
    fact_ids: [factId],
  });
  if (error && typeof error === 'object' && !error.failureClass) error.failureClass = failureClass;
}

async function runPreReviewPrerequisites(ctx, bf, candidateCommit) {
  try {
    assertCompleteCandidate(ctx);
    await assertProtectedBaseline(ctx, bf, bf.worktreePath);
    requireRepairProof(ctx);
  } catch (error) {
    recordPreReviewPrerequisiteFailure(ctx, candidateCommit, error);
    throw error;
  }
}

async function runBoundedReview(ctx, options) {
  const {state,run,tracer} = ctx;
  const budget = await createReviewBudget({
    runId:ctx.runId,commit:options.candidateCommit,dir:options.reviewDataDir,limits:run.repairLimits,
    receipts:ctx.receipts,previous:state.reviewBudgetLedger,
  });
  state.reviewBudgetLedger = budget.ledger;
  try {
    return await reviewCandidateAndTests({
      ...options,reviewBudget:budget,llm:budget.wrap(options.llm),
      reviewModelSelection:run.modelSelection,
      forceFreshReview:Boolean(ctx.forceFreshRun || run.forceFreshRun || run.lastRollback),
    });
  } finally {
    tracer.registerArtifact?.({
      nodeId:'review',stageId:'export',name:'review-budget.json',title:'独立审查范围与用量',kind:'json',
      content:JSON.stringify(budget.ledger,null,2),
    });
  }
}

export async function execReviewNode(ctx) {
  const { resolveLlm, requirements, state, tracer, ac, receipts } = ctx;
  const bf = state.brownfield || {};
  const diff = bf.diff || { changedFiles: [], statSummary: '', patch: '' };
  const testResult = bf.testResult || null;
  const reviewAttempt = Math.max(1, Number(tracer.snapshot().review?.attempt || 1));
  const candidateCommit = bf.headCommitSha || '';
  await runPreReviewPrerequisites(ctx, bf, candidateCommit);
  bindRuntimePolicy(ctx.state, ctx.run, bf);
  const preReviewGate = await enforcePreReviewDeterministicGate(ctx, bf, diff, testResult);
  await ensureReviewBinding(ctx, bf, testResult);
  const candidateFiles = await loadBrownfieldReviewFiles(bf.worktreePath, diff);
  const sources = await reviewTestSources(bf, candidateFiles, ac.signal, state.supervisorMemory, requirements);
  candidateFiles.push(...sources);
  state.reviewEvidencePaths = candidateFiles.map(file => file.path);
  const risks = reviewRisks(ctx, candidateFiles);
  const { visualEvidence, block: visualQaBlock } = await prepareVisualQaReviewEvidence(ctx, bf);
  assertVisualReadiness(ctx, visualEvidence, bf);
  const reviewContext = appendFeedbackBlock(
    withAssetCatalog(ctx, requirements),
    '主管复核线索，按实际需求查证，不直接判作缺陷',
    risks,
  );
  const deliveryEvidence = await resolveReviewDeliveryEvidence(ctx, candidateCommit);
  const reviewOut = await runBoundedReview(ctx,{
    ...reviewExperienceContext(state),
    ...reviewInputs(ctx),
    changedFiles:diff.changedFiles,
    reviewRevision: reviewRevision(bf.worktreePath, candidateCommit),
    llm: resolveLlm(
      'review',
      candidateFiles.map(file => file.path),
    ),
    requirements: appendFeedbackBlock(
      reviewContext,
      '同版复审需核查的证据',
      [
        ctx.reworkFeedbackByNode?.review,
        repairReviewContext(state),
        deliveryEvidence,
        formatRuntimeProofBlock(bf.runtimeProof),
        visualQaBlock,
      ]
        .filter(Boolean)
        .join('\n\n'),
    ),
    sourceHash: testResult?.treeSha || '',
    baseCommit: bf.baseCommitSha,
    reviewIdentity: { runId: ctx.runId, reviewId: [ctx.runId, candidateCommit, reviewAttempt].join('/') },
    reviewDataDir: ctx.worktreesRoot ? path.join(ctx.worktreesRoot, '_reviews', ctx.projectId) : null,
    candidateFiles,
    staticAudit: brownfieldReviewAudit(candidateFiles, diff.changedFiles),
    httpTestCode: buildReviewHttpSummary(testResult, bf, state.behaviorPlan),
    browserTestCode: browserReviewEvidence(state),
    executionResult: buildBrownfieldReviewExecution(testResult, state),
    attempt: reviewAttempt,
    round: reviewAttempt,
    candidateCommit,
    parallelSeats: shouldUseParallelReviewSeats({ run: ctx.run, graph: ctx.graph, diff, state }),
    tracer,
    signal: ac.signal,
  });
  await applyUnityArtDirectorReview(ctx, reviewOut, visualEvidence, bf, candidateCommit);
  applyVisualPolishReview(ctx, reviewOut, visualEvidence, candidateCommit);
  reviewOut.collectedAt = new Date().toISOString();
  reviewOut.reviewAttempt = reviewAttempt;
  reviewOut.candidateCommit = candidateCommit;
  reviewOut.testCommitSha = testResult?.commitSha || '';
  reviewOut.gateReportHash = preReviewGate.gateReportHash;
  recordReviewGateExecution(state, preReviewGate, reviewOut);
  recordReviewCheckpoint(state, reviewOut);
  state.review = reviewOut;
  if (reviewOut.receipts) receipts.push(...reviewOut.receipts);
  tracer.registerArtifact({
    nodeId: 'review',
    name: 'review-report-r1.md',
    title: '变更审查报告',
    stageId: 'export',
    kind: 'markdown',
    content: reviewOut.reportMarkdown,
  });
  finishBrownfieldReviewTrace(tracer, reviewOut);
}
