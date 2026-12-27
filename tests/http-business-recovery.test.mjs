import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveProjectProfile } from '../lib/stacks/registry.mjs';
import { freezeBusinessContract, validateBusinessContract } from '../lib/agentic/acceptance/http-business-contract.mjs';
import { runMultiStackBusinessCases } from '../lib/agentic/acceptance/http-business-runner.mjs';
import { runDesignReviewGate } from '../lib/agentic/design-review.mjs';
import { designReviewNode } from '../lib/agentic/nodes/design-review.mjs';

const stackProfile = resolveProjectProfile({ archetypeId: 'bot-mcp', stackId: 'node-mcp-bot' });
const row = { id: 'TM-001', reqId: 'REQ-001', dimension: 'api', inputType: 'positive', viewport: 'api',
  scenario: '管理工单', expectedResult: '200' };
const spec = { title: 'Tools', requirements: [{ id: row.reqId, title: '管理工单', description: '管理工单' }],
  apiRoutes: ['GET /tools', 'POST /tools/confirmations', 'POST /tools/call'], nonFunctionalRequirements: [] };
const taskPlan = { tasks: [{ id: 'TASK-001', title: 'service', requirementIds: [row.reqId], writePaths: ['src/server.mjs'] }] };
const base = { method: 'POST', path: '/tools/call', expectedStatus: 200, reqIds: [row.reqId], matrixIds: [row.id] };
const mint = { ...base, id: 'BIZ-006', path: '/tools/confirmations', body: { name: 'issue.create', arguments: { title: 'unique' } },
  capture: { createToken: '$.confirmationToken' } };
const create = { ...base, id: 'BIZ-007', body: { ...mint.body, confirmationToken: '{{createToken}}' },
  expectContains: 'unique', capture: { ticket: 'issueId' } };
const read = { ...base, id: 'BIZ-008', readOnly: true, body: { name: 'issue.get', issueId: '{{ticket}}' }, expectContains: 'unique' };
const get = { ...base, id: 'BIZ-001', method: 'GET', path: '/tools' };
const another = { ...get, id: 'BIZ-002' };
const contract = businessCases => freezeBusinessContract({ spec: { ...spec, persistenceRequired: true },
  testPlan: { testMatrix: [row] }, businessCases });
const problem = (...cases) => validateBusinessContract(contract(cases));

test('HTTP-01 dynamic confirmation survives restart, is consumed, then the assigned ID is read back', async () => {
  const sequence = [mint, { ...get, restartBefore: true, expectContains: 'issue.get' }, create, read];
  assert.equal(problem(...sequence), null);
  const calls = [];
  const runtime = { async request(req) {
    calls.push(req);
    const body = [{ confirmationToken: 'temporary' }, ['issue.get'], { issueId: 42, title: 'unique' }, { title: 'unique' }];
    return { status: 200, body: body[calls.length - 1] };
  } };
  const result = await runMultiStackBusinessCases({ runtime, restartRuntime: async () => runtime, businessCases: contract(sequence).businessCases });
  assert.equal(result.passed, 4);
  assert.equal(calls[2].body.confirmationToken, 'temporary');
  assert.equal(calls[3].body.issueId, '42');
  assert.equal(result.cases[1].observations.restartReads, 1);
  assert.doesNotMatch(JSON.stringify(result), /temporary/u);
});

test('HTTP-02 neither a capture nor a redaction assertion proves a write or an unused confirmation', () => {
  assert.match(problem({ ...mint, expectNotContainsEnv: ['WEBHOOK_SECRET'] }), /BIZ-006.*confirmationToken/u);
  assert.match(problem(mint, { ...create, body: { other: '{{createToken}}' } }), /BIZ-006/u);
  assert.match(problem(mint, { ...mint, id: 'BIZ-00B' }, create, read), /BIZ-006/u);
  assert.match(problem({ ...mint, path: '/tools/call' }, create, read), /BIZ-006/u);
  assert.match(problem(mint, create), /BIZ-007.*回读/u);
  assert.match(problem(mint, { ...create, capture: { ticket: 'status' } }, read), /BIZ-007/u);
  assert.match(problem(mint, { ...create, bodySizeBytes: 800 }, read), /BIZ-006/u);
  for (const query of [{ ...read, expectContains: 'unrelated' }, { ...read, body: { id: 'constant' } },
    { ...read, readOnly: false }, { ...read, expectedStatus: 404 }]) {
    assert.match(problem(mint, create, query), /BIZ-007/u);
  }
  assert.match(problem(mint, create, { ...create, id: 'BIZ-009' }, read), /BIZ-007/u);
  assert.match(problem({ ...get, method: 'DELETE', expectContains: 'ok' }), /删除/u);
  assert.match(problem({ ...base, id: 'BIZ-101', readOnly: true }), /查询/u);
  assert.match(problem({ ...base, id: 'BIZ-102', noSideEffect: true }), /无副作用/u);
});

test('HTTP-03 failed, malformed and stale captures never reach a consumer', async () => {
  for (const bad of [{}, { confirmationToken: ' ' }, { confirmationToken: 42 }, 'bad JSON', { confirmationToken: {} }, { confirmationToken: '{{old}}' }]) {
    let sent = 0;
    const runtime = { async request() { return { status: 200, body: ++sent === 1 ? { confirmationToken: 'stale' } : bad }; } };
    const result = await runMultiStackBusinessCases({ runtime, businessCases: [mint, { ...mint, id: 'BIZ-00B' }, create] });
    assert.equal(sent, 2);
    assert.equal(result.failed, 2);
    assert.match(result.failures[1].message, /createToken/u);
  }
});

const repair = 'design_review_http_business_repair';
const audit = 'design_review_test_plan_audit';
const options = { spec, taskPlan, stackProfile, adaptive: true, requirements: '管理工单' };
function fixture(cases, replies = [], extra = {}) {
  const calls = [];
  const primary = { verdict: 'pass', summary: '复审通过', testPlan: { testMatrix: [row], businessCases: cases }, ...extra };
  const llm = { async chat({ purpose, messages }) {
    calls.push({ purpose, messages });
    const reply = purpose === 'design_review_gate' ? primary : purpose === audit ? { verdict: 'pass', findings: [] } : replies.shift();
    return { content: JSON.stringify(reply ?? {}), receipt: { purpose } };
  } };
  return { calls, llm, run: config => runDesignReviewGate({ ...options, llm, ...config }) };
}
const first = { id: get.id, expectContains: 'ready' };
const second = { id: another.id, expectContains: 'issue.get' };

test('HTTP-04 report all issues, apply only strictly shrinking QA patches, then audit the fixed plan', async () => {
  const mock = fixture([get, another, { ...get, id: 'BIZ-003', expectContains: 'frozen' }],
    [{ patches: [first] }, { patches: [second] }]);
  const report = await mock.run();
  const purposes = ['design_review_gate', repair, repair, audit];
  assert.deepEqual(mock.calls.map(c => c.purpose), purposes);
  assert.deepEqual(report.receipts.map(r => r.purpose), purposes);
  const issues = index => JSON.parse(mock.calls[index].messages.at(-1).content).issues;
  assert.deepEqual(issues(1).map(i => i.caseId), [get.id, another.id]);
  assert.ok(issues(1).every(i => i.field && i.message && i.code));
  assert.deepEqual(issues(2).map(i => i.caseId), [another.id]);
  assert.equal(report.verdict, 'pass');
  assert.deepEqual(report.testPlan.businessCases.map(c => c.expectContains), ['ready', 'issue.get', 'frozen']);
});

test('HTTP-05 reject changes to unrelated cases, status, assertions or new unresolved variables atomically', async () => {
  const stable = { ...another, expectContains: 'fixed' };
  for (const patches of [[], [first, second], [{ ...first, expectedStatus: 204 }], [{ ...first, readOnly: true }],
    [{ ...first, expectContains: '{{missing}}' }], [{ ...first, expectNotContains: 'changed' }]]) {
    const mock = fixture([{ ...get, expectNotContains: 'keep', expectContains: '{{unknown}}' }, stable], [{ patches }]);
    const report = await mock.run();
    assert.equal(report.verdict, 'revise');
    assert.equal(report.testPlan.businessCases[0].expectContains, '{{unknown}}');
    assert.equal(mock.calls.length, 2);
    assert.doesNotMatch(report.summary, /复审通过/u);
    assert.match(report.summary, /BIZ-001/u);
  }
});

test('HTTP-06 split only a self-referencing readback, retaining its exact assertions, links and order', async () => {
  const { method, path, body, expectContains, expectedStatus } = read;
  const readback = { method, path, body, expectContains, expectedStatus, expectNotContains: 'archived' };
  const mock = fixture([mint, { ...create, readback }]);
  const report = await mock.run();
  assert.equal(report.verdict, 'pass', JSON.stringify(report.blockingFindings));
  assert.deepEqual(mock.calls.map(c => c.purpose), ['design_review_gate', audit]);
  const [, action, query] = report.testPlan.businessCases;
  assert.equal(action.readback, undefined);
  assert.deepEqual(query.matrixIds, action.matrixIds);
  assert.equal(query.readOnly, true);
  for (const [key, value] of Object.entries(readback)) assert.deepEqual(query[key], value);
});

test('HTTP-07 stop on fail-fast, structural findings or cancellation and leave other stacks alone', async () => {
  const fast = fixture([get]);
  assert.equal((await fast.run({ failFast: true })).verdict, 'revise');
  assert.equal(fast.calls.length, 1);
  const mixed = fixture([get], [], { verdict: 'revise', blockingFindings: [{ id: 'DR-01', title: 'scope', detail: 'plan incomplete' }] });
  assert.equal((await mixed.run()).verdict, 'revise');
  assert.equal(mixed.calls.length, 1);
  const cli = fixture([get]);
  await cli.run({ stackProfile: resolveProjectProfile({ stackId: 'node-ts-cli' }) });
  assert.ok(!cli.calls.some(c => c.purpose === repair));
  const controller = new AbortController();
  const interrupted = fixture([get]);
  const chat = interrupted.llm.chat;
  interrupted.llm.chat = async args => { const value = await chat(args); controller.abort(); return value; };
  await assert.rejects(interrupted.run({ signal: controller.signal }), { name: 'AbortError' });
  assert.equal(interrupted.calls.length, 1);
});

test('HTTP-08 exhausted QA keeps the task plan and never invokes PM', async () => {
  const mock = fixture([get]);
  const ctx = { ...options, specResult: { spec }, preparationMode: 'efficient', onProgress() {},
    tracer: { log() {}, startNode() {}, registerArtifact() {}, recordPrompt() {} },
    guardedLlm(role) { assert.equal(role, 'review'); return mock.llm; } };
  await assert.rejects(designReviewNode.run(ctx), /保留开发分工.*BIZ-001/u);
  assert.equal(ctx.taskPlan, taskPlan);
  assert.deepEqual(mock.calls.map(c => c.purpose), ['design_review_gate', repair]);
});

test('HTTP-09 only uncovered rows may receive new cases and invalid input remains redacted', async () => {
  const add = { ...get, expectContains: 'ready' };
  const success = fixture([], [{ additions: [add] }]);
  assert.equal((await success.run()).verdict, 'pass');
  const bad = fixture([{ ...get, headers: { Cookie: 'private-value' } }], [{ additions: [add] }]);
  const report = await bad.run();
  assert.equal(report.verdict, 'revise');
  assert.doesNotMatch(JSON.stringify([report.blockingFindings, bad.calls]), /private-value/u);
  assert.equal(bad.calls.length, 1);
});

test('HTTP-10 a repaired plan still needs an explicit QA vote on the revised cases', async () => {
  for (const reply of ['bad JSON', '{"verdict":"revise"}', '{"verdict":"pass","findings":[{"missingTypes":["negative"]}]}']) {
    const mock = fixture([get], [{ patches: [first] }]);
    const chat = mock.llm.chat;
    mock.llm.chat = async args => {
      const result = await chat(args);
      if (args.purpose === audit) {
        const plan = JSON.parse(args.messages.at(-1).content).testPlan;
        assert.equal(plan.businessCases[0].expectContains, 'ready');
        return { ...result, content: reply };
      }
      return result;
    };
    const report = await mock.run();
    assert.equal(report.verdict, 'revise');
    assert.match(report.summary, /复核/u);
    assert.equal(report.testPlanReview.verdict, 'revise');
    assert.deepEqual(mock.calls.map(c => c.purpose), ['design_review_gate', repair, audit]);
  }
});

test('HTTP-11 one patch may fix multiple cases, but fewer issues cannot hide a fresh defect', async () => {
  const batch = fixture([get, another], [{ patches: [first, second] }]);
  assert.equal((await batch.run()).verdict, 'pass');
  assert.deepEqual(batch.calls.map(c => c.purpose), ['design_review_gate', repair, audit]);
  const swap = fixture([get, another], [{ patches: [first, { ...second, expectContains: '{{unknown}}' }] }]);
  const report = await swap.run();
  assert.equal(report.verdict, 'revise');
  assert.equal(report.blockingFindings[0].issues.length, 2);
  assert.ok(report.testPlan.businessCases.every(c => !c.expectContains));
  assert.equal(swap.calls.length, 2);
});

test('HTTP-12 fill a missing matrix row before repairing its HTTP coverage without replanning', async () => {
  const mock = fixture([], [{ additions: [row] }, { additions: [{ ...get, expectContains: 'ready' }] }],
    { testPlan: { testMatrix: [], businessCases: [] } });
  const report = await mock.run({ workflowTemplate: 'fast' });
  assert.deepEqual(mock.calls.map(c => c.purpose), ['design_review_gate', 'design_review_test_plan_repair', repair, audit]);
  assert.equal(report.verdict, 'pass', JSON.stringify(report.blockingFindings));
  assert.equal(report.testPlan.testMatrix[0].id, row.id);
});

test('HTTP-13 only broken template references can change, keeping signing, replay and concurrency settings', async () => {
  const producer = { ...get, expectContains: 'ready', capture: { tool: 'toolId' } };
  const query = { ...read, body: { name: 'issue.get', issueId: '{{typo}}' }, restartBefore: true, concurrency: 2,
    sign: { algorithm: 'hmac-sha256', secretEnv: 'WEBHOOK_SECRET', signatureHeader: 'x-webhook-signature', payloadFormat: '{rawBody}' } };
  const patch = { id: query.id, body: { ...query.body, issueId: '{{tool}}' } };
  const mock = fixture([producer, query], [{ patches: [patch] }]);
  const report = await mock.run();
  assert.equal(report.verdict, 'pass');
  const fixed = report.testPlan.businessCases[1];
  assert.deepEqual(fixed.body, patch.body);
  assert.equal(fixed.restartBefore, true);
  assert.equal(fixed.concurrency, 2);
  assert.equal(fixed.sign.secretEnv, query.sign.secretEnv);
  for (const extra of [{ restartBefore: false }, { concurrency: 3 }, { sign: null }, { body: { ...patch.body, name: 'issue.delete' } }]) {
    const attack = fixture([producer, query], [{ patches: [{ ...patch, ...extra }] }]);
    assert.equal((await attack.run()).verdict, 'revise');
  }
});

test('HTTP-14 bad signing metadata is diagnosed for every case without exposing rejected data', async () => {
  const invalid = Array.from({ length: 10 }, (_, i) => ({ ...get, id: 'BIZ-' + (i + 1), sign: { secretEnv: 'invalid-secret' } }));
  const mock = fixture([...invalid, another]);
  const report = await mock.run();
  const issues = report.blockingFindings[0].issues;
  assert.equal(issues.filter(i => i.code === 'invalid').length, 10);
  assert.ok(issues.some(i => i.caseId === 'BIZ-10' && i.message.includes('sign')));
  assert.ok(issues.some(i => i.caseId === another.id && i.code === 'assertion'));
  assert.doesNotMatch(JSON.stringify(report), /invalid-secret/u);
  assert.equal(mock.calls.length, 1);
});
