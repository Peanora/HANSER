import { collectVisualQaEvidence, evaluateVisualPolishGate, formatVisualQaReviewBlock } from '../visual-qa-loop.mjs';
import { matchesCaptured } from './candidate-evidence.mjs';

export async function prepareVisualQaReviewEvidence(ctx, bf) {
  const visualEvidence = await collectVisualQaEvidence(bf.worktreePath, {
    baseline: ctx.state.visualBaseline?.files,
  }).catch(() => null);
  if (!visualEvidence?.screenshots?.length) {
    delete ctx.state.visualQa;
    return { visualEvidence: null, block: '' };
  }
  const prior = ctx.state.visualBaseline;
  const fresh = prior?.head === bf.headCommitSha && matchesCaptured(bf.verificationBundle, visualEvidence.allScreenshots);
  visualEvidence.manifest.candidateCommit = fresh ? bf.headCommitSha : null;
  ctx.state.visualQa = visualEvidence.manifest;
  ctx.tracer?.registerArtifact({
    nodeId: 'review',
    stageId: 'visual_qa',
    name: 'visual-qa-manifest.json',
    title: '实机渲染截图视觉验收清单',
    kind: 'json',
    content: JSON.stringify(visualEvidence.manifest, null, 2),
  });
  return {
    visualEvidence,
    block: formatVisualQaReviewBlock(visualEvidence, ctx.state.repositoryProfile, ctx.state.spec?.presentationSpec),
  };
}

function enforceDeterministicVisualQaGate(reviewOut, visualEvidence) {
  if (!visualEvidence?.blockingIssues?.length) return;
  reviewOut.blockingCodeDefects = Array.isArray(reviewOut.blockingCodeDefects) ? reviewOut.blockingCodeDefects : [];
  for (const detail of visualEvidence.blockingIssues) {
    reviewOut.blockingCodeDefects.push({
      severity: 'blocking',
      category: 'visual_qa',
      title: '实机渲染截图预检失败',
      detail,
    });
  }
  reviewOut.verdict = 'fail';
  reviewOut.routing = 'rework_code';
  reviewOut.openBlockingIssues = (reviewOut.openBlockingIssues || 0) + visualEvidence.blockingIssues.length;
}

export function assertVisualReadiness(ctx, visualEvidence, bf) {
  if (!visualEvidence?.blockingIssues?.length) return;
  const review = { complete: false, openBlockingIssues: 0, candidateCommit: bf.headCommitSha, precheck: true };
  enforceDeterministicVisualQaGate(review, visualEvidence);
  ctx.state.review = review;
  const summary = '审查前视觉检查未通过，先修复 ' + visualEvidence.blockingIssues.join('；');
  ctx.tracer.finishNode('review', { status: 'failed', summary });
  throw Error(summary);
}

function evaluateCandidatePolish(state, polishConfig, evidence, candidateCommit, reviewVerdict) {
  const previous = state.visualPolishState;
  const repeated = candidateCommit && previous?.lastCandidateCommit === candidateCommit;
  const completedPasses = Math.max(0, (previous?.completedPasses || 0) - (repeated ? 1 : 0));
  const gate = evaluateVisualPolishGate(evidence, { polishConfig, completedPasses, reviewVerdict, presentationSpec: state.spec?.presentationSpec });
  if (reviewVerdict === 'pass' && !gate.blockingDefects.length && candidateCommit) {
    state.visualPolishState = {
      completedPasses: Math.min(completedPasses + 1,
        Number.isFinite(polishConfig.maxPasses) ? polishConfig.maxPasses : Infinity),
      lastCandidateCommit: candidateCommit,
    };
  }
  return gate;
}

function addPolishAdvice(ctx, state, gate, details) {
  if (ctx.run?.dispatchPolicy === 'supervisor-v1') state.polishAdvice = gate.polishFeedback || '';
  else if (gate.requestPolishPass && ctx.polishReworkAvailable !== false) details.push(gate.polishFeedback);
}

export function applyVisualPolishReview(ctx, reviewOut, evidence, candidateCommit) {
  const { state } = ctx;
  const polishConfig = state.onboarding?.manifest?.visualPolish;
  if (!polishConfig?.enabled || !evidence?.screenshots?.length) return;
  const gate = evaluateCandidatePolish(state, polishConfig, evidence, candidateCommit, reviewOut.verdict);
  const details = gate.blockingDefects;
  addPolishAdvice(ctx, state, gate, details);
  if (!details.length) return;
  reviewOut.verdict = 'fail';
  reviewOut.routing = 'rework_code';
  reviewOut.openBlockingIssues = (reviewOut.openBlockingIssues || 0) + details.length;
  reviewOut.blockingCodeDefects ??= [];
  for (const detail of details) {
    reviewOut.blockingCodeDefects.push({ severity: 'blocking', category: 'visual_polish', title: '视觉打磨', detail });
  }
  reviewOut.polishSummary = details.join('；');
  reviewOut.reportMarkdown =
    '## 视觉打磨未通过，返回编码\n' + details.join('\n\n') + '\n\n' + (reviewOut.reportMarkdown || '');
}
