import test from 'node:test';
import assert from 'node:assert/strict';
import { runMultiStackBusinessCases } from '../lib/agentic/acceptance/http-business-runner.mjs';
import { missingBehavior } from '../lib/agentic/reports/behavior-evidence.mjs';

const row = { scenario: '同库重启后重复提交订单', expectedResult: '返回 409，原订单只有一条。' };
const read = { method: 'POST', path: '/lookup', body: { id: 17 }, expectedStatus: 200, expectContains: 'order-17' };
const write = { id: 'create', method: 'POST', path: '/orders', body: { name: 'order-17' }, expectedStatus: 201, readback: read };
const restart = { id: 'catalog', method: 'GET', path: '/catalog', expectedStatus: 200, expectContains: 'catalog', restartBefore: true };
const conflict = { id: 'duplicate', method: 'POST', path: '/orders', expectedStatus: 409 };
const after = { ...read, id: 'persisted', readOnly: true };
async function run(items, fail = false) {
  let present = false;
  const runtime = { async request(req) {
    if (req.path === '/catalog') return { status: 200, body: ['catalog'] };
    if (req.path === '/orders') {
      if (present) return { status: 409 };
      present = true;
      return { status: 201 };
    }
    return { status: 200, body: present ? ['order-17', 'order-18'] : [] };
  } };
  return runMultiStackBusinessCases({ runtime, businessCases: items, restartRuntime: async () => {
    if (fail) throw Error('restart failed');
    return { ...runtime };
  } });
}

test('HTTP-51 a later direct query independently proves the same entity after a real restart boundary', async () => {
  const { ok, cases } = await run([write, restart, conflict, after]);
  assert.ok(ok);
  assert.deepEqual(missingBehavior(row, 'http', cases.slice(2)), []);
  assert.equal(cases[3].observations.restartReads, 1);
  assert.equal(cases[3].observations.restartCaseId, restart.id);
  assert.equal(cases[3].observations.baselineCaseId, write.id);
  assert.ok(!cases[2].observations.restartReads);
});

test('HTTP-52 no inherited restart proof without a successful boundary and the same asserted query', async () => {
  for (const other of [{ ...after, body: { id: 18 } }, { ...after, expectContains: 'order-18' },
    { ...after, readOnly: false }, { ...after, path: '/different' }]) {
    const { cases } = await run([write, restart, conflict, other]);
    assert.ok(!cases.at(-1).observations.restartReads);
    assert.ok(missingBehavior(row, 'http', cases.slice(2)).length);
  }
  for (const items of [[write, after], [write, restart, after], [write, restart, { ...after, expectContains: 'absent' }]]) {
    const { cases } = await run(items, items.at(-1) === after);
    assert.ok(!cases.at(-1).observations.restartReads);
  }
});

test('HTTP-53 do not treat an intermediate new record or an unasserted status as a restart read', async () => {
  const { cases } = await run([restart, write, after, { ...after, expectContains: undefined }]);
  assert.ok(cases.every(c => c.id === restart.id || !c.observations.restartReads));
});

test('HTTP-56 a successful explicit restart probe keeps its own rejection evidence without transferring it', async () => {
  const probe = { ...conflict, id: 'restart-replay', restartBefore: true, body: write.body };
  const { cases } = await run([write, probe, conflict]);
  assert.equal(cases[1].observations.restartReads, 1);
  assert.equal(cases[1].observations.statuses[409], 1);
  assert.ok(!cases[2].observations.restartReads);
  const failed = await run([write, probe], true);
  assert.equal(failed.cases[1].passed, false);
  assert.ok(!failed.cases[1].observations.restartReads);
});
