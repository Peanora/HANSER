import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { resolveProjectProfile } from '../lib/stacks/registry.mjs';
import { runDesignReviewGate } from '../lib/agentic/design-review.mjs';
import { runMultiStackBusinessCases } from '../lib/agentic/acceptance/http-business-runner.mjs';
import { freezeBusinessContract, validateBusinessContract } from '../lib/agentic/acceptance/http-business-contract.mjs';
import { acceptanceNode } from '../lib/agentic/nodes/acceptance.mjs';
import { releaseNode } from '../lib/agentic/nodes/release.mjs';

const stackProfile = resolveProjectProfile({ archetypeId: 'bot-mcp', stackId: 'node-mcp-bot' });
const spec = { title: '本地工单', requirements: [{ id: 'REQ-001', title: '工单服务', description: '工单服务' }],
  apiRoutes: ['GET /tools', 'POST /events'], nonFunctionalRequirements: [] };
const taskPlan = { tasks: [{ id: 'TASK-001', title: 'service', requirementIds: ['REQ-001'], writePaths: ['src/server.mjs'] }] };
const testMatrix = ['positive', 'negative', 'boundary'].map((inputType, index) => ({
  id: 'TM-00' + (index + 1), reqId: 'REQ-001', dimension: '工具目录', inputType, viewport: 'api',
  scenario: '查询工单工具', expectedResult: '提供工具名称',
}));
const request = { id: 'BIZ-001', method: 'GET', path: '/tools', reqIds: ['REQ-001'],
  matrixIds: testMatrix.map(row => row.id), expectedStatus: 200 };
const cases = [request];
const primary = { verdict: 'pass', testPlan: { testMatrix, businessCases: cases } };
const repair = { patches: [{ id: request.id, expectContains: 'issue.get' }] };
const audit = { verdict: 'pass', findings: [] };
const options = { spec, taskPlan, stackProfile, requirements: '工单服务', adaptive: true, deferHttpCases: true };
function fixture(replies) {
  const calls = [];
  const llm = { async chat(opts) {
    calls.push(opts.purpose);
    const response = replies.shift();
    if (typeof response === 'function') return response(opts);
    return { content: JSON.stringify(response), receipt: { purpose: opts.purpose } };
  } };
  return { llm, calls, review: overrides => runDesignReviewGate({ ...options, llm, ...overrides }) };
}

test('HTTP-23 a complete standard design hands off incomplete executable requests without running QA before coding', async () => {
  const f = fixture([primary, repair, audit]);
  const review = await f.review();
  assert.deepEqual(f.calls, ['design_review_gate']);
  assert.equal(review.verdict, 'pass');
  assert.equal(review.httpVerification.status, 'pending');
  assert.equal(review.httpVerification.issues[0].caseId, request.id);
  assert.equal(review.testPlan.businessCases[0].expectContains, undefined);
  assert.match(review.designReviewMarkdown, /BIZ-001/u);
});

test('HTTP-24 missing coverage, an explicit veto, fail-fast or a structural finding still block development', async () => {
  for (const [reply, overrides] of [
    [{ ...primary, verdict: 'revise' }, {}],
    [{ ...primary, testPlan: { ...primary.testPlan, testMatrix: testMatrix.slice(0, 1) } }, {}],
    [{ ...primary, blockingFindings: [{ id: 'DRF-01', title: '缺少架构设计', detail: '缺少存储协议' }] }, {}],
    [primary, { failFast: true }],
  ]) {
    const review = await fixture([reply, {}]).review(overrides);
    assert.notEqual(review.verdict, 'pass');
    assert.equal(review.httpVerification, undefined);
  }
});

test('HTTP-25 unresolved test plans cannot run candidate acceptance or seal even with a cached positive review', async () => {
  for (const status of ['pending', 'blocked']) {
    const ctx = { designReview: { httpVerification: { status, detail: 'BIZ-001' } }, stackProfile,
      lastCoding: { status: 'completed' }, lastAcceptance: { status: 'passed', routing: 'accepted' },
      tracer: { startNode() {}, log() {} }, onProgress() {} };
    for (const node of [acceptanceNode, releaseNode])
      await assert.rejects(node.run(ctx), { code: 'http_plan_unresolved' });
  }
});

const limit = 1024 * 1024;
const body = { deliveryId: 'event-123', comment: '保留字段 🍀' };
const sign = { secretEnv: 'WEBHOOK_SECRET', signatureHeader: 'x-hub-signature-256', payloadFormat: '{rawBody}' };
const marker = '已收到投递 event-123\n<!-- taskflow-bot -->';
const write = { ...request, method: 'POST', path: '/events', body, bodySizeBytes: limit, sign,
  expectContains: 'processed', readback: { method: 'GET', path: '/tools', expectedStatus: 200, expectContains: marker } };
const contract = businessCases => freezeBusinessContract({ spec, testPlan: { testMatrix }, businessCases });

test('HTTP-26 exact 1 MiB JSON preserves UTF-8 fields, signs final bytes and verifies the complete reply', async () => {
  const frozen = contract([write]);
  assert.equal(validateBusinessContract(frozen), null);
  const secret = 'only-for-this-test';
  const requests = [];
  const runtime = { async request(req) {
    requests.push(req);
    const values = [[], ['processed'], [marker]];
    return { status: 200, body: values[requests.length - 1] };
  } };
  const result = await runMultiStackBusinessCases({ runtime, businessCases: frozen.businessCases, syntheticTestEnv: { WEBHOOK_SECRET: secret } });
  assert.equal(result.passed, 1, JSON.stringify(result.failures));
  const action = requests[1];
  assert.equal(Buffer.byteLength(action.body), limit);
  assert.deepEqual(JSON.parse(action.body), body);
  assert.equal(action.headers[sign.signatureHeader], createHmac('sha256', secret).update(action.body).digest('hex'));
  assert.match(validateBusinessContract(contract([{ ...write, readback: { ...write.readback, expectContains: 'unrelated' } }])), /BIZ-001/u);
});

test('HTTP-27 size applied after interpolation, never truncate the real body, preserve bodyless oversize probes', async () => {
  const received = [];
  const runtime = { async request(req) {
    if (req.path === '/tools') return { status: 200, body: { id: '已分配工单' } };
    received.push(req.body);
    return { status: 413, body: {} };
  } };
  const probe = { ...request, method: 'POST', path: '/events', bodySizeBytes: limit + 1, expectedStatus: 413 };
  const payload = '{"issue":"{{issue}}"}';
  const result = await runMultiStackBusinessCases({ runtime, businessCases: [
    { ...request, capture: { issue: 'id' } }, { ...probe, body: payload }, probe, { ...probe, body: payload, bodySizeBytes: 12 },
  ] });
  assert.equal(result.failed, 1);
  assert.match(result.failures[0].message, /bodySizeBytes/u);
  assert.equal(received.length, 2);
  assert.ok(received.every(req => Buffer.byteLength(req) === limit + 1));
  assert.deepEqual(JSON.parse(received[0]), { issue: '已分配工单' });
});

// A model stub that cannot finish until the other branch has also started.
async function job(replies) {
  const f = fixture([primary, ...replies]);
  const chat = f.llm.chat;
  f.llm.chat = opts => {
    assert.equal(opts.purpose, 'design_review_gate', 'QA was called before the coding node owned the job');
    return chat(opts);
  };
  const designReview = await f.review();
  f.llm.chat = chat;
  const trace = [], artifacts = [];
  const ctx = { ...options, specResult: { spec }, designReview, combinedSignal: new AbortController().signal,
    effectiveRequirements: options.requirements,
    guardedLlm(role, tier, scope) {
      assert.equal(role, 'review');
      assert.deepEqual(scope, { nodeId: 'design_review' });
      return f.llm;
    },
    tracer: { log(...args) { trace.push(args); }, registerArtifact(data) { artifacts.push(data); },
      startNode() {}, recordPrompt() {} },
  };
  const helpers = await import('../lib/agentic/nodes/http-verification.mjs');
  return { ...f, ...helpers, ctx, trace, artifacts };
}

test('HTTP-28 coder and QA overlap, the matrix stays frozen and only audited requests replace the draft', { timeout: 5000 }, async () => {
  const start = Promise.withResolvers(), resume = Promise.withResolvers();
  const { ctx, calls, codeWithHttpQa, requireHttpQa, artifacts } = await job([
    async () => { start.resolve(); await resume.promise; return { content: JSON.stringify(repair) }; }, audit,
  ]);
  const previous = structuredClone(ctx.designReview);
  const coding = { status: 'completed', candidateCommit: 'candidate' };
  const actual = await codeWithHttpQa(ctx, async () => {
    await start.promise;
    assert.deepEqual(ctx.designReview, previous);
    resume.resolve();
    return coding;
  });
  assert.equal(actual, coding);
  assert.equal(ctx.designReview.httpVerification.status, 'ready', ctx.designReview.httpVerification.detail);
  assert.deepEqual(ctx.designReview.testPlan.testMatrix, previous.testPlan.testMatrix);
  assert.equal(ctx.designReview.testPlan.businessCases[0].expectContains, 'issue.get');
  assert.equal(ctx.designReview.baseline.parentBaselineId, previous.baseline.baselineId);
  assert.deepEqual(artifacts.map(a => a.name), ['http-qa-plan.md']);
  assert.ok(artifacts[0].content.startsWith(ctx.designReview.testPlanMarkdown));
  assert.ok(artifacts[0].content.includes(ctx.designReview.httpVerification.planHash));
  assert.equal(calls.length, 3);
  assert.ok(calls.slice(1).every(p => p.startsWith('http_qa_')));
  requireHttpQa(ctx);
  await codeWithHttpQa(ctx, async () => coding);
  assert.equal(calls.length, 3);
  ctx.designReview.testPlan.businessCases[0].expectContains = 'tampered';
  assert.throws(() => requireHttpQa(ctx), { code: 'http_plan_unresolved' });
});

test('HTTP-29 a rejected QA vote, no progress or a failed call keeps the original draft and candidate unsealed', async () => {
  for (const replies of [[repair, { verdict: 'revise', findings: [] }], [{}], [async () => { throw Error('transport'); }]]) {
    const { ctx, codeWithHttpQa, requireHttpQa, artifacts } = await job(replies);
    const coding = { status: 'completed', candidateCommit: 'candidate' };
    assert.equal(await codeWithHttpQa(ctx, async () => coding), coding);
    assert.equal(ctx.designReview.httpVerification.status, 'blocked');
    assert.equal(ctx.designReview.testPlan.businessCases[0].expectContains, undefined);
    assert.equal(artifacts.length, 0);
    assert.throws(() => requireHttpQa(ctx), { code: 'http_plan_unresolved' });
  }
});

test('HTTP-30 a saved candidate resumes only the pending QA work before acceptance', async () => {
  const { ctx, calls, codeWithHttpQa, verifyHttpBeforeAcceptance } = await job([{}, repair, audit]);
  ctx.lastCoding = await codeWithHttpQa(ctx, async () => ({ status: 'completed', candidateCommit: 'c1' }));
  await assert.rejects(verifyHttpBeforeAcceptance(ctx), { code: 'http_plan_unresolved' });
  assert.equal(calls.length, 2);
  ctx.gfResume = { execution: { candidate: { candidateCommit: 'c1' } } };
  await verifyHttpBeforeAcceptance(ctx);
  assert.equal(ctx.designReview.httpVerification.status, 'ready');
  assert.equal(calls.length, 4);
});

test('HTTP-31 stopping the coder aborts outstanding QA and leaves the saved draft pending', { timeout: 5000 }, async () => {
  let aborted = false;
  const { ctx, codeWithHttpQa } = await job([async ({ signal }) => {
    await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
    aborted = true;
    signal.throwIfAborted();
  }]);
  const result = await codeWithHttpQa(ctx, async () => ({ status: 'paused' }));
  assert.equal(result.status, 'paused');
  assert.equal(aborted, true);
  assert.equal(ctx.designReview.httpVerification.status, 'pending');
});
