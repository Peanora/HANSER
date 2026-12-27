import assert from 'node:assert/strict';
import test from 'node:test';
import { collectBusinessContractIssues, freezeBusinessContract, validateBusinessContract } from '../lib/agentic/acceptance/http-business-contract.mjs';
import { runMultiStackBusinessCases } from '../lib/agentic/acceptance/http-business-runner.mjs';
import { runDesignReviewGate } from '../lib/agentic/design-review.mjs';
import { resolveProjectProfile } from '../lib/stacks/registry.mjs';

const spec = { title: 'Issues', requirements: [{ id: 'REQ-003', title: '普通评论' }],
  apiRoutes: ['POST /webhook/events', 'POST /tools/call'] };
const row = { id: 'TM-007', reqId: 'REQ-003', scenario: '写入工单回复', dimension: 'api',
  inputType: 'positive', viewport: 'api', expectedResult: '查询本次投递的完整回复' };
const marker = 'Received delivery demo-42\n<!-- taskflow-bot -->';
const read = { method: 'POST', path: '/tools/call', expectedStatus: 200,
  body: { name: 'get_issue', arguments: { issueId: 12 } }, expectContains: marker, expectNotContains: 'deleted' };
const event = { id: 'BIZ-016', method: 'POST', path: '/webhook/events', expectedStatus: 200,
  reqIds: [row.reqId], matrixIds: [row.id], expectContains: 'processed',
  body: { deliveryId: 'demo-42', issueId: 12, type: 'issue_comment', comment: 'hello-world' }, readback: read };
const close = { ...event, id: 'BIZ-039', path: '/tools/call', body: { name: 'close_issue', arguments: { issueId: 12 } },
  expectContains: 'closed', readback: { ...read, expectContains: 'closed', transition: { path: 'result.status', from: 'open' } } };
function freeze(...businessCases) {
  return freezeBusinessContract({ spec, businessCases, testPlan: { testMatrix: [row] } });
}
const invalid = { ...event, readback: { ...read, expectContains: 'unrelated' } };
async function execute(action, before, after) {
  const calls = [];
  const runtime = { async request(req) {
    calls.push(req);
    return { status: 200, body: [before, { status: action.expectContains }, after][calls.length - 1] };
  } };
  const result = await runMultiStackBusinessCases({ runtime, restartRuntime: async () => runtime,
    businessCases: freeze(action).businessCases });
  return { ...result, calls };
}

test('HTTP-15 derived replies bind a complete delivery ID or nested content even in raw JSON', () => {
  for (const body of [event.body, JSON.stringify(event.body, null, 2)]) {
    const frozen = freeze({ ...event, body });
    assert.equal(validateBusinessContract(frozen), null);
    assert.equal(validateBusinessContract(JSON.parse(JSON.stringify(frozen))), null);
    assert.deepEqual(frozen.businessCases[0].body, body);
  }
  const reply = { ...event, path: read.path, body: { name: 'reply_comment', arguments: { issueId: 12, body: 'hello-world' } },
    readback: { ...read, expectContains: 'hello-world\n<!-- taskflow-bot -->' } };
  assert.equal(validateBusinessContract(freeze(reply)), null);
  for (const expectContains of ['Received delivery demo-420', 'prefix-demo-42-x', 'reply 12', 'reply issue_comment',
    'Received delivery demo-4', 'Received delivery demo-43', 'reply {{ticket}}', '<!-- taskflow-bot -->']) {
    assert.match(validateBusinessContract(freeze({ ...event, readback: { ...read, expectContains } })), /回读/u);
  }
});

test('HTTP-16 keep full JSON leaf matching and check stale values even on a first write after a restart', async () => {
  const good = await execute(event, [], [{ body: marker }]);
  assert.equal(good.passed, 1);
  assert.equal(good.calls.length, 3);
  for (const value of ['demo-42', marker + ' extra', 'unrelated', null]) {
    assert.equal((await execute(event, [], [{ body: value }])).failed, 1);
  }
  assert.equal((await execute(event, [], marker + ' extra')).failed, 1);
  const stale = await execute({ ...event, restartBefore: true }, [{ body: marker }], [{ body: marker }]);
  assert.equal(stale.cases[0].reasonCode, 'ambiguous_write_baseline');
  assert.equal(stale.calls.length, 1);
});

test('HTTP-17 state change proof checks the same entity, same response path and both exact states', async () => {
  const c = freeze(close);
  assert.equal(validateBusinessContract(c), null);
  assert.deepEqual(c.businessCases[0].readback.transition, close.readback.transition);
  const open = { result: { status: 'open' } }, closed = { result: { status: 'closed' } };
  assert.equal((await execute(close, open, closed)).passed, 1);
  assert.equal((await execute(close, { result: { status: 'pending' } }, closed)).calls.length, 1);
  assert.equal((await execute(close, {}, closed)).calls.length, 1);
  assert.equal((await execute(close, open, { ...open, detail: 'closed' })).failed, 1);
  for (const extra of [{ body: { arguments: { issueId: 13 } } }, { transition: { path: 'result.status', from: 'closed' } },
    { transition: { path: 'result.*', from: 'open' } }, { transition: undefined }])
    assert.ok(validateBusinessContract(freeze({ ...close, readback: { ...close.readback, ...extra } })));
});

async function review(cases, patches) {
  const calls = [];
  const report = await runDesignReviewGate({
    spec, requirements: '写入工单回复', adaptive: true, stackProfile: resolveProjectProfile({ stackId: 'node-mcp-bot' }),
    taskPlan: { tasks: [{ id: 'TASK-001', title: 'service', requirementIds: [row.reqId], writePaths: ['src/server.mjs'],
      acceptance: ['普通评论回复由投递标识和机器人标记组成'] }] },
    llm: { async chat({ purpose, messages }) {
      calls.push({ purpose, messages });
      const answer = purpose === 'design_review_gate' ? { verdict: 'pass', testPlan: { testMatrix: [row], businessCases: cases } }
        : purpose === 'design_review_test_plan_audit' ? { verdict: 'pass', findings: [] } : { patches };
      return { content: JSON.stringify(answer), receipt: { purpose } };
    } },
  });
  return { report, calls };
}

test('HTTP-18 repair existing readback fields as a batch and audit the exact corrected plan', async () => {
  const noMarker = { ...event, id: 'BIZ-021', readback: { ...read, expectContains: undefined } };
  const noTransition = { ...close, readback: { ...close.readback, transition: undefined } };
  const { report, calls } = await review([invalid, noMarker, noTransition], [
    { id: invalid.id, readback: { expectContains: marker } },
    { id: noMarker.id, readback: { expectContains: 'hello-world' } },
    { id: close.id, readback: { transition: close.readback.transition } },
  ]);
  assert.equal(report.verdict, 'pass', JSON.stringify(report.blockingFindings));
  assert.deepEqual(calls.map(c => c.purpose), ['design_review_gate', 'design_review_http_business_repair', 'design_review_test_plan_audit']);
  const input = JSON.parse(calls[1].messages.at(-1).content);
  assert.match(JSON.stringify(input), /普通评论回复由投递标识/u);
  assert.equal(input.issues.length, 3);
  assert.equal(input.issues[0].field, 'readback.expectContains');
  assert.deepEqual(report.testPlan.businessCases[0].readback, read);
  assert.equal(report.testPlan.businessCases[1].readback.expectNotContains, 'deleted');
  assert.deepEqual(report.testPlan.businessCases[2].readback, close.readback);
  assert.deepEqual(JSON.parse(calls.at(-1).messages.at(-1).content).testPlan.businessCases, report.testPlan.businessCases);
});

test('HTTP-19 reject changes to the request, query, status, sibling assertions and irrelevant constants', async () => {
  assert.equal(collectBusinessContractIssues(freeze(invalid))[0].field, 'readback.expectContains');
  for (const change of [{ method: 'GET' }, { path: event.path }, { expectedStatus: 204 }, { body: {} },
    { expectNotContains: 'another' }, { expectContains: 'issue_comment' }, { expectContains: '12' },
    { expectContains: 'ok' }, { expectContains: null }]) {
    const { report, calls } = await review([invalid], [{ id: invalid.id, readback: { expectContains: marker, ...change } }]);
    assert.equal(calls.length, 2);
    assert.equal(report.verdict, 'revise');
    assert.deepEqual(report.testPlan.businessCases[0].readback, invalid.readback);
  }
  const valid = { ...event, id: 'BIZ-020' };
  const { report } = await review([invalid, valid], [invalid, valid].map(c => ({ id: c.id, readback: { expectContains: 'hello-world' } })));
  assert.equal(report.verdict, 'revise');
  assert.deepEqual(report.testPlan.businessCases[1].readback, read);
});

test('HTTP-20 whitespace belongs to exact response values, including QA corrections and archive rechecks', async () => {
  const body = '  example-731\nsecond line ';
  const expected = body + '\n<!-- taskflow-bot -->';
  const tool = { ...event, path: read.path, body: { name: 'reply_comment', arguments: { issueId: 12, body } },
    readback: { ...read, expectContains: expected, expectNotContains: '  removed ' } };
  const contract = freeze(tool);
  assert.equal(validateBusinessContract(contract), null);
  assert.equal(contract.businessCases[0].readback.expectContains, expected);
  assert.equal(contract.businessCases[0].readback.expectNotContains, '  removed ');
  assert.equal((await execute(tool, [], [{ body: expected }])).passed, 1);
  assert.equal((await execute(tool, [], [{ body: expected.trim() }])).failed, 1);
  const partial = { ...tool, readback: { ...tool.readback, expectContains: expected.trim() } };
  const { report, calls } = await review([partial], [{ id: tool.id, readback: { expectContains: expected } }]);
  assert.equal(report.verdict, 'pass');
  assert.equal(calls.length, 3);
  assert.equal(report.testPlan.businessCases[0].readback.expectContains, expected);
  assert.equal(validateBusinessContract(freeze(...report.testPlan.businessCases)), null);
});

test('HTTP-21 startup environment dimensions count, unrelated dimensions and explicit routes stay protected', () => {
  const startup = { id: 'BIZ-015', startupFailOmitEnv: ['WEBHOOK_SECRET'], reqIds: [row.reqId], matrixIds: [row.id] };
  const check = (dimension, scenario = '对比省略密钥与提供运行时密钥的生产子进程') =>
    validateBusinessContract(freezeBusinessContract({ spec, businessCases: [startup],
      testPlan: { testMatrix: [{ ...row, dimension, scenario, inputType: 'security', expectedResult: '缺失时非零退出' }] } }));
  assert.equal(check('环境变量启动约束'), null);
  assert.equal(check('startup environment'), null);
  assert.match(check('普通 HTTP 查询'), /startupFailOmitEnv/u);
  assert.match(check('环境变量启动约束', 'POST /tools/call'), /startupFailOmitEnv/u);
});

test('HTTP-22 duplicate deliveries are tied to earlier proof and must keep exactly one saved reply across restart', async () => {
  const replay = { ...event, id: 'BIZ-035', restartBefore: true, noSideEffect: true, expectContains: 'duplicate' };
  assert.equal(validateBusinessContract(freeze(event, replay)), null);
  assert.ok(validateBusinessContract(freeze(replay)));
  assert.ok(validateBusinessContract(freeze(event, { ...replay, body: { ...event.body, deliveryId: 'demo-43' } })));
  assert.ok(validateBusinessContract(freeze(event, { ...replay, readback: { ...read, body: { issueId: 45 } } })));
  const one = [{ body: marker }];
  assert.equal((await execute(replay, one, one)).passed, 1);
  assert.equal((await execute(replay, [], one)).calls.length, 1);
  assert.equal((await execute(replay, one, [...one, ...one])).failed, 1);
  assert.equal((await execute(replay, one, [])).failed, 1);
  assert.equal((await execute(replay, [...one, ...one], one)).calls.length, 1);
});
