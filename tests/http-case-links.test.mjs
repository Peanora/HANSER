import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveProjectProfile } from '../lib/stacks/registry.mjs';
import { collectBusinessContractIssues, freezeBusinessContract, validateBusinessContract } from '../lib/agentic/acceptance/http-business-contract.mjs';
import { runDesignReviewGate, reviewDeferredHttpCases } from '../lib/agentic/design-review.mjs';

const stackProfile = resolveProjectProfile({ stackId: 'node-mcp-bot' });
const spec = { title: '仓库目录', requirements: [{ id: 'REQ-001', title: '库存与订单' }, { id: 'REQ-002', title: '发运' }],
  apiRoutes: ['GET /stock', 'POST /rpc', 'GET /orders/:id', 'GET /dispatch', 'POST /other'] };
const taskPlan = { tasks: [{ id: 'TASK-001', title: '服务', requirementIds: ['REQ-001', 'REQ-002'], writePaths: ['src/server.mjs'] }] };
const row = (id, scenario, reqId = 'REQ-001', inputType = 'positive') => ({
  id: 'TM-00' + id, scenario, reqId, inputType, viewport: 'api', expectedResult: '核对目录中的库存条目', dimension: '接口',
});
const catalog = row(1, 'GET /stock 返回库存目录，再通过 inventory.lookup 查询库存');
const order = row(2, 'GET /orders/:id 查询订单');
const dispatch = row(3, 'GET /dispatch 查询发运记录', 'REQ-002');
const matrix = [catalog, order, dispatch];
const item = (n, path, matrixIds, reqIds = ['REQ-001']) => ({
  id: 'BIZ-00' + n, name: '检查' + n, reqIds, matrixIds, method: 'GET', path, expectedStatus: 200, expectContains: 'stock-23',
});
const list = item(1, '/stock', [catalog.id]);
const query = { ...item(2, '/rpc', [catalog.id]), method: 'POST', readOnly: true, body: { method: 'inventory.lookup', params: { sku: 23 } } };
const detail = item(3, '/orders/33?view=full', [order.id]);
const shipping = item(4, '/dispatch', [dispatch.id], ['REQ-002']);
const clean = [list, query, detail, shipping];
const freeze = (businessCases, testMatrix = matrix) => freezeBusinessContract({ spec, testPlan: { testMatrix }, businessCases });
const repair = 'design_review_http_business_repair';
const audit = 'design_review_test_plan_audit';
const approved = { verdict: 'pass', findings: [] };
function setup(businessCases, testMatrix = matrix, patch = {}, vote = approved) {
  const calls = [], logs = [];
  const llm = { async chat({ purpose, messages }) {
    calls.push({ purpose, payload: purpose === 'design_review_gate' ? null : JSON.parse(messages.at(-1).content) });
    const result = purpose === 'design_review_gate' ? { verdict: 'pass', testPlan: { testMatrix, businessCases } } : purpose === audit ? vote : patch;
    return { content: JSON.stringify(result), receipt: { purpose } };
  } };
  const options = { spec, stackProfile, taskPlan, requirements: '仓储服务', llm, adaptive: true,
    tracer: { recordPrompt() {}, log(...args) { logs.push(args); } } };
  return { calls, logs, options, run: overrides => runDesignReviewGate({ ...options, ...overrides }) };
}

test('HTTP-33 a compound criterion requires both its HTTP request and its named direct operation, including frozen replay', () => {
  const frozen = JSON.parse(JSON.stringify(freeze(clean)));
  assert.equal(validateBusinessContract(frozen), null);
  for (const removed of [list, query]) {
    const next = { ...frozen, businessCases: frozen.businessCases.filter(c => c.id !== removed.id) };
    assert.match(validateBusinessContract(next), /TM-001/u);
  }
  const other = { ...query, body: JSON.stringify({ operation: 'inventory.lookup' }) };
  assert.equal(validateBusinessContract(freeze([list, other, detail, shipping])), null);
});

test('HTTP-34 unrelated calls, nested names, partial matches, unlisted routes or readbacks cannot satisfy a named operation', () => {
  for (const changes of [
    { readOnly: false }, { path: '/unknown' }, { body: { method: 'inventory.look' } },
    { body: { method: 'INVENTORY.LOOKUP' } }, { body: { params: { name: 'inventory.lookup' } } },
    { body: { label: 'inventory.lookup' } }, { method: 'GET', path: '/dispatch', readback: query },
  ]) assert.ok(validateBusinessContract(freeze([list, { ...query, ...changes }, detail, shipping])));
});

test('HTTP-35 repair redundant wrong links without dropping the read operation, request data or valid links', async () => {
  const bad = { ...detail, matrixIds: [catalog.id, order.id, 'TM-099'] };
  const f = setup([list, query, bad, shipping]);
  const review = await f.run();
  assert.equal(review.verdict, 'pass', review.summary);
  assert.deepEqual(f.calls.map(c => c.purpose), ['design_review_gate', audit]);
  assert.deepEqual(review.testPlan.businessCases, freeze(clean).businessCases);
  assert.deepEqual(review.testPlan.testMatrix, matrix);
  assert.deepEqual(bad.matrixIds, [catalog.id, order.id, 'TM-099']);
  assert.ok(f.logs.some(log => log[2] === 'http_links_repaired'));
  assert.equal(f.calls.at(-1).payload.linkChanges[0].id, detail.id);
});

test('HTTP-36 repair swapped links as a batch, respecting dynamic paths, request methods and requirement ownership', async () => {
  const wrong = [{ ...list, matrixIds: [order.id] }, query, { ...detail, matrixIds: [catalog.id] }, shipping];
  const review = await setup(wrong).run();
  assert.equal(review.verdict, 'pass', review.summary);
  assert.deepEqual(review.testPlan.businessCases, freeze(clean).businessCases);
  const missing = await setup([list, query, detail, { ...shipping, matrixIds: [] }]).run();
  assert.equal(missing.verdict, 'pass', missing.summary);
  assert.deepEqual(missing.testPlan.businessCases[3].matrixIds, [dispatch.id]);
});

test('HTTP-37 a wrong link cannot orphan a row or invent a requirement, and unsafe cases stay blocked', async () => {
  for (const bad of [
    [{ ...detail, matrixIds: [order.id, catalog.id] }, shipping],
    [list, query, detail, { ...shipping, reqIds: ['REQ-001'] }],
    [list, query, detail, { ...shipping, path: '/unknown' }],
    [list, query, { ...detail, headers: { Cookie: 'secret-value' } }, shipping],
  ]) {
    const f = setup(bad);
    const report = await f.run();
    assert.equal(report.verdict, 'revise');
    assert.ok(!f.calls.some(c => c.purpose === audit));
    assert.doesNotMatch(JSON.stringify(f.calls), /secret-value/u);
  }
});

test('HTTP-38 ask QA to disambiguate only compatible targets, never accept unrelated IDs or payload edits', async () => {
  const another = row(4, 'GET /orders/:id 核对预计送达日');
  const rows = [...matrix, another];
  const extra = item(5, '/orders/44', ['TM-099']);
  const inputs = [...clean, { ...detail, id: 'BIZ-006', name: '核对送达日', matrixIds: [another.id] }, extra];
  for (const change of [
    { matrixIds: [order.id] }, { matrixIds: [dispatch.id] }, { matrixIds: [order.id], path: '/stock' },
    { matrixIds: [order.id], expectedStatus: 204 }, { matrixIds: [] }, { matrixIds: [order.id, another.id] },
  ]) {
    const f = setup(inputs, rows, { patches: [{ id: extra.id, ...change }] });
    const report = await f.run();
    const allowed = f.calls.find(c => c.purpose === repair)?.payload.linkOptions;
    assert.deepEqual(allowed[0].choices, [order.id, another.id]);
    assert.equal(report.verdict, Object.keys(change).length === 1 && change.matrixIds.length === 1 && change.matrixIds[0] === order.id ? 'pass' : 'revise');
  }
});

test('HTTP-39 a declined independent audit, fail-fast or cancellation cannot authorize repaired links', async () => {
  const wrong = [list, query, { ...detail, matrixIds: [order.id, catalog.id] }, shipping];
  const f = setup(wrong, matrix, {}, { verdict: 'revise', findings: [] });
  assert.equal((await f.run()).verdict, 'revise');
  assert.ok(f.calls.some(c => c.purpose === audit));
  const fast = setup(wrong);
  assert.equal((await fast.run({ failFast: true })).verdict, 'revise');
  assert.equal(fast.calls.length, 1);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(setup(wrong).run({ signal: controller.signal }), { name: 'AbortError' });
});

test('HTTP-40 a saved plan resolved by a newer validator still needs a fresh independent vote', async () => {
  const rows = [...matrix];
  const cases = [...clean];
  for (const [route, req] of [['/stock', 'REQ-001'], ['/dispatch', 'REQ-002']]) {
    for (const type of ['negative', 'boundary']) {
      const extra = row(rows.length + 1, 'GET ' + route + ' 检查' + type, req, type);
      rows.push(extra);
      cases.push({ ...item(cases.length + 1, route, [extra.id], [req]), expectedStatus: type === 'negative' ? 400 : 200 });
    }
  }
  const f = setup(cases, rows);
  const previous = await f.run();
  assert.equal(previous.testPlanReview.verdict, 'pass');
  const saved = { ...previous, httpVerification: { status: 'blocked', issues: [{ code: 'row_route', caseId: query.id, rowId: catalog.id }] } };
  const result = await reviewDeferredHttpCases(saved, f.options);
  assert.equal(result.httpVerification.status, 'ready');
  assert.equal(f.calls.at(-1).purpose, audit);
  const no = setup(cases, rows, {}, { verdict: 'revise', findings: [] });
  assert.equal((await reviewDeferredHttpCases(saved, no.options)).httpVerification.status, 'blocked');
});

test('HTTP-41 multiple declared endpoints, obsolete links, and uncovered evidence are not interchangeable', async () => {
  const plain = row(1, 'GET /stock 返回库存');
  const inputs = [list, { ...detail, matrixIds: [order.id, dispatch.id] }, shipping];
  const result = await setup(inputs, [plain, order, dispatch]).run();
  assert.equal(result.verdict, 'pass', result.summary);
  assert.deepEqual(result.testPlan.businessCases[1].matrixIds, [order.id]);
  assert.equal(collectBusinessContractIssues(freeze(result.testPlan.businessCases, [plain, order, dispatch])).length, 0);
});

test('HTTP-42 HTTP rejections keep their negative proof and cannot be reassigned to positive steps', async () => {
  const rejected = row(4, 'GET /dispatch 拒绝无效发运号', 'REQ-002', 'negative');
  const bad = { ...item(5, '/dispatch', [dispatch.id, rejected.id], ['REQ-002']), expectedStatus: 404, expectContains: 'unknown' };
  const f = setup([...clean, bad], [...matrix, rejected]);
  const report = await f.run();
  assert.equal(report.verdict, 'pass');
  assert.deepEqual(report.testPlan.businessCases.at(-1).matrixIds, [rejected.id]);
  assert.equal(report.testPlan.businessCases.at(-1).expectedStatus, 404);
  assert.deepEqual(f.calls.at(-1).payload.linkChanges, [{ id: bad.id, before: bad.matrixIds, after: [rejected.id] }]);
});

test('HTTP-43 recover an orphan with new evidence, never let a wrong route count as coverage', async () => {
  const plain = row(1, 'GET /stock 返回库存');
  const wrong = { ...detail, matrixIds: [catalog.id, order.id] };
  const f = setup([wrong, shipping], [plain, order, dispatch], { additions: [list] });
  const report = await f.run();
  assert.equal(report.verdict, 'pass', report.summary);
  assert.deepEqual(report.testPlan.businessCases, freeze([detail, shipping, list], [plain, order, dispatch]).businessCases);
  assert.deepEqual(f.calls.map(c => c.purpose), ['design_review_gate', repair, audit]);
});

test('HTTP-44 ambiguous RPC transports and selectors cannot authorize a second route', () => {
  const extra = { ...query, id: 'BIZ-008', name: '另一入口', path: '/other' };
  assert.match(validateBusinessContract(freeze([...clean, extra])), /TM-001/u);
  const multiple = { ...query, body: { name: 'search.find', method: 'inventory.lookup' } };
  assert.match(validateBusinessContract(freeze([list, multiple, detail, shipping])), /TM-001/u);
});
