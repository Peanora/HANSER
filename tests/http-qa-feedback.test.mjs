import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveProjectProfile } from '../lib/stacks/registry.mjs';
import { runDesignReviewGate } from '../lib/agentic/design-review.mjs';
import { freezeBusinessContract, validateBusinessContract } from '../lib/agentic/acceptance/http-business-contract.mjs';
import { runMultiStackBusinessCases } from '../lib/agentic/acceptance/http-business-runner.mjs';

const stackProfile = resolveProjectProfile({ stackId: 'node-mcp-bot' });
const spec = { title: '库存检索', requirements: [{ id: 'REQ-001', title: '检索' }], apiRoutes: ['GET /search', 'GET /category'] };
const taskPlan = { tasks: [{ id: 'TASK-001', title: '库存分类', requirementIds: ['REQ-001'],
  writePaths: ['src/server.mjs'], ownedTestPath: 'tests/search.test.mjs', acceptance: ['检查离线索引大小'] }] };
const rows = ['search', 'category'].map((name, i) => ({ id: 'TM-00' + (i + 1), reqId: 'REQ-001',
  dimension: 'api', viewport: 'api', inputType: 'positive', scenario: 'GET /' + name, expectedResult: '返回一条有效结果以及目录状态' }));
const cases = rows.map((row, i) => ({ id: 'BIZ-00' + (i + 1), name: '库存' + i, reqIds: ['REQ-001'],
  method: 'GET', path: row.scenario.split(' ')[1], matrixIds: [row.id], expectedStatus: 200, expectContains: 'book' }));
const finding = n => ({ reqId: 'REQ-001', matrixIds: ['TM-00' + n], missingTypes: ['positive'], recommendation: '检查目录状态和条数' });
const no = (...ids) => ({ verdict: 'revise', findings: ids.map(finding), summary: '缺少响应断言' });
const yes = { verdict: 'pass', findings: [] };
const checks = [{ path: 'state', equals: 'ready' }, { path: 'items', length: 1 }, { value: 'book', count: 1 }];
const fix = (id, extra = {}) => ({ patches: [{ id: 'BIZ-00' + id, expectJson: checks, ...extra }] });
const repair = 'design_review_http_evidence_repair';
const audit = 'design_review_test_plan_audit';

async function review(sequence, input = cases, opts = {}) {
  const calls = [];
  const llm = { async chat({ purpose, messages }) {
    const initial = { verdict: 'pass', testPlan: { testMatrix: rows,
      businessCases: input.map((item, i) => i ? item : { ...item, matrixIds: ['TM-001', 'TM-002'] }) } };
    const response = purpose === 'design_review_gate' ? initial : sequence.shift();
    if (purpose !== 'design_review_gate') calls.push({ purpose, payload: JSON.parse(messages.at(-1).content) });
    return { content: JSON.stringify(response ?? {}), receipt: { purpose } };
  } };
  const report = await runDesignReviewGate({ spec, stackProfile, llm, taskPlan, requirements: '库存检索',
    tracer: { log() {}, recordPrompt() {} }, adaptive: true, ...opts });
  return { report, calls };
}

test('HTTP-45 scoped audit feedback adds executable evidence then asks an independent reviewer again', async () => {
  const { report, calls } = await review([no(1), fix(1), yes]);
  assert.equal(report.verdict, 'pass', report.summary);
  assert.deepEqual(calls.map(c => c.purpose), [audit, repair, audit]);
  assert.equal(calls[0].payload.taskVerification[0].ownedTestPath, 'tests/search.test.mjs');
  assert.deepEqual(calls[1].payload.allowedRows, ['TM-001']);
  assert.deepEqual(calls[2].payload.testPlan.businessCases[0].expectJson, checks);
  assert.equal(calls[2].payload.testPlan.businessCases[0].expectContains, 'book');
  assert.deepEqual(report.testPlan.testMatrix, rows);
  assert.equal(report.receipts.length, 4);
});

test('HTTP-46 no replacement of assertions, unrelated edits, unverified fields or out-of-scope additions', async () => {
  for (const patch of [fix(2), fix(1, { expectedStatus: 201 }), fix(1, { expectContains: 'ready' }),
    fix(1, { arbitrary: 'unused' }), fix(1, { expectJson: [{ path: 'state', equals: 'Bearer private' }] }),
    { additions: [{ ...cases[1], id: 'BIZ-008', name: 'other' }] },
    { additions: [{ ...cases[0], id: 'BIZ-009', name: 'other [TM-002]', path: '/search?q=2' }] },
    { additions: [{ ...cases[0], id: 'BIZ-009', name: 'other', capture: { x: 'id' } }] },
    { additions: [{ ...cases[0], id: 'BIZ-009', name: 'other', headers: { Cookie: 'secret-value' } }] },
    { patches: [] }]) {
    const { report, calls } = await review([no(1), patch, yes]);
    assert.equal(report.verdict, 'revise');
    assert.deepEqual(calls.map(c => c.purpose), [audit, repair]);
    assert.equal(report.testPlan.businessCases[0].expectJson, undefined);
    assert.doesNotMatch(JSON.stringify(calls), /secret-value/u);
  }
});

test('HTTP-47 only strictly shrinking audit scopes can continue, no automatic approval on a repeated veto', async () => {
  for (const second of [no(1), no(2), no(1, 2)]) {
    const { report, calls } = await review([no(1), fix(1), second, fix(2), yes]);
    assert.equal(report.verdict, 'revise');
    assert.equal(calls.length, 3);
  }
  const next = await review([no(1, 2), fix(1), no(2), fix(2), yes]);
  assert.equal(next.report.verdict, 'pass');
  assert.equal(next.calls.length, 5);
  for (const invalid of [no(), no(9), { verdict: 'pass', findings: [finding(1)] },
    { verdict: 'revise', findings: [{ ...finding(1), reqId: 'REQ-777' }] }]) {
    const { report, calls } = await review([invalid, fix(1), yes]);
    assert.equal(report.verdict, 'revise');
    assert.equal(calls.length, 1);
  }
});

test('HTTP-48 typed JSON assertions actually execute and distinguish a missing path, null, wrong type and duplicate values', async () => {
  const item = { ...cases[0], expectJson: [...checks, { path: 'before', equals: null }] };
  const freeze = c => freezeBusinessContract({ spec, testPlan: { testMatrix: [rows[0]] }, businessCases: [c] });
  const contract = freeze(item);
  assert.equal(validateBusinessContract(contract), null);
  for (const changes of [{}, { before: undefined }, { state: 'failed' }, { items: ['book', 'book'] }, { items: 'b', extra: 'book' }, { other: 'book' }]) {
    const body = { state: 'ready', items: ['book'], before: null, ...changes };
    const result = await runMultiStackBusinessCases({ runtime: { async request() { return { status: 200, body }; } }, businessCases: contract.businessCases });
    assert.equal(result.ok, Object.keys(changes).length === 0, JSON.stringify(changes));
  }
  for (const expectJson of [[], [{ path: 'items', length: -1 }], [{ path: 'state', equals: {} }], [{ value: 'book', count: -1 }], [{ path: 'missing', equals: null, ignore: true }]])
    assert.ok(validateBusinessContract(freeze({ ...item, expectJson })));
});

test('HTTP-49 insert a baseline at its declared position without changing earlier requests or frozen assertions', async () => {
  const extra = { ...cases[0], id: 'BIZ-009', name: '空结果', path: '/search?missing=1', beforeId: cases[0].id,
    expectJson: [{ path: 'result', equals: null }] };
  delete extra.expectContains;
  const { report } = await review([no(1), { additions: [extra] }, yes]);
  assert.equal(report.verdict, 'pass', report.summary);
  assert.deepEqual(report.testPlan.businessCases.map(c => c.id), ['BIZ-009', 'BIZ-001', 'BIZ-002']);
  assert.equal(report.testPlan.businessCases[0].beforeId, undefined);
  assert.equal(report.testPlan.businessCases[1].expectContains, 'book');
});

test('HTTP-50 audit may strengthen an existing concurrency probe, never lower its load or change the expected outcome', async () => {
  const concurrent = [{ ...cases[0], concurrency: 5 }, cases[1]];
  for (const concurrency of [4, 5, 12, 33]) {
    const { report } = await review([no(1), { patches: [{ id: cases[0].id, concurrency }] }, yes], concurrent);
    assert.equal(report.verdict, concurrency === 12 ? 'pass' : 'revise');
  }
});
