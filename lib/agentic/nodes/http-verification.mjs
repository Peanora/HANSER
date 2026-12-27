import { reviewDeferredHttpCases } from '../design-review.mjs';
import { digestText } from '../context.mjs';
import { nodeRequirements } from '../requirements-context.mjs';

function unresolved(ctx) {
  const state = ctx.designReview?.httpVerification;
  return state && state.status !== 'ready';
}

async function prepare(ctx, signal) {
  const prior = ctx.designReview;
  const qa = ctx.guardedLlm('review', undefined, { nodeId: 'design_review' });
  const llm = { chat: opts => qa.chat({ ...opts, purpose: opts.purpose.replace(/^design_review_(?:http_)?/u, 'http_qa_') }) };
  ctx.tracer.log('design_review', 'info', 'http_qa_start', 'QA 独立核对 HTTP 用例，仅使用冻结规格、分工和验收矩阵。');
  return reviewDeferredHttpCases(prior, {
    llm, signal, tracer: ctx.tracer, spec: ctx.specResult.spec, taskPlan: ctx.taskPlan,
    stackProfile: ctx.stackProfile, requirements: nodeRequirements(ctx, 'design_review'),
    prd: ctx.meetingResult?.prd ?? null, schedule: ctx.planSchedule, preparationMode: ctx.preparationMode,
  });
}

function publish(ctx, reviewed) {
  ctx.designReview = reviewed;
  const { status, detail } = reviewed.httpVerification;
  const ready = status === 'ready';
  // The original report and test-plan.md are already content-addressed
  // inputs to coding. Bind the audited requests to downstream nodes only.
  if (ready) ctx.tracer.registerArtifact({
    nodeId: 'design_review', name: 'http-qa-plan.md', kind: 'markdown', stageId: 'review',
    title: 'HTTP 用例独立复核记录',
    content: reviewed.testPlanMarkdown + '\n\nHTTP 验收计划 SHA-256 `' + reviewed.httpVerification.planHash + '`\n',
  });
  ctx.tracer.log('design_review', ready ? 'info' : 'warn', 'http_qa_' + status,
    ready ? reviewed.summary : 'HTTP 用例核验未通过，保留候选代码。' + detail);
}

// Own the promise only for this attempt. Persist the plan and its status,
// never a live promise. Do not mutate the plan while the coder uses it.
export async function codeWithHttpQa(ctx, code) {
  if (!unresolved(ctx)) return code();
  const controller = new AbortController();
  const signal = AbortSignal.any([ctx.combinedSignal, controller.signal]);
  const coding = code();
  const qa = prepare(ctx, signal).then(review => ({ review }), error => ({ error }));
  try {
    const result = await coding;
    if (result.status !== 'completed') return result;
    const { review, error } = await qa;
    ctx.combinedSignal.throwIfAborted();
    if (error) {
      const state = ctx.designReview.httpVerification;
      publish(ctx, { ...ctx.designReview, httpVerification: { ...state, status: 'blocked',
        detail: 'QA 调用未完成。' + state.detail } });
    } else publish(ctx, review);
    return result;
  } finally {
    controller.abort();
    await qa;
  }
}

export function requireHttpQa(ctx) {
  const state = ctx.designReview?.httpVerification;
  if (!state) return;
  if (state.status === 'ready' && state.planHash === digestText(JSON.stringify(ctx.designReview.testPlan))) return;
  const detail = state.detail || 'HTTP 验收计划与 QA 确认版本不一致。';
  throw Object.assign(Error('HTTP 用例未通过核验，已保留编码成果，禁止交付。' + detail),
    { nodeId: 'api_test', code: 'http_plan_unresolved' });
}

// A saved candidate can be restored without running the coding node again.
// Retry the outstanding QA job once on resume, never on a release shortcut.
export async function verifyHttpBeforeAcceptance(ctx) {
  if (!unresolved(ctx)) return requireHttpQa(ctx);
  ctx.tracer.startNode('api_test', { attempt: ctx.attemptNumber, summary: '核对 HTTP 验收用例。' });
  const restored = ctx.gfResume?.execution?.candidate?.candidateCommit;
  if (restored && restored === ctx.lastCoding.candidateCommit && !ctx.httpQaRetried) {
    ctx.httpQaRetried = true;
    publish(ctx, await prepare(ctx, ctx.combinedSignal));
  }
  requireHttpQa(ctx);
}
