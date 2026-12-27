import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { appendNfrRowsToRtm, runDesignReviewGate } from '../lib/agentic/design-review.mjs';
import { buildDiagnosticItems, buildDeliverySummary } from '../lib/agentic/reports/summary.mjs';
import { findHttpRelaxation } from '../lib/agentic/acceptance/http-semantic-freeze.mjs';
import { buildRtmMatrix } from '../lib/agentic/reports/rtm.mjs';
import { evaluateItemEvidenceSupport } from '../lib/agentic/evidence-grounding.mjs';
import { validateTaskExecutionContracts } from '../lib/agentic/planning.mjs';
import { runAgenticDelivery } from '../lib/agentic/delivery.mjs';
import { assertResumeWorkflowBinding } from '../lib/agentic/delivery/approval-guard.mjs';
import { runCodingStageLoop } from '../lib/agentic/coder/stage-loop.mjs';
import { runMultiStackBusinessCases } from '../lib/agentic/acceptance/http-business-runner.mjs';
import { runAcceptanceSuiteOnWorkspace } from '../lib/agentic/acceptance/runner.mjs';
import { resolveProjectProfile } from '../lib/stacks/registry.mjs';
import { installWebShell } from '../lib/runtime/web-delivery.mjs';
import { applyProjectFiles } from '../lib/runtime/project-files.mjs';

async function scratch(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'stress-evidence-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

function evaluateNfr(category, testableClause, viewport, options = {}) {
  const row = { id: 'TM-043', reqId: 'NFR-007', viewport, scenario: testableClause, inputType: 'positive' };
  const c = { name: '[TM-043] 场景', passed: true, ...(viewport === 'desktop' ? { project: 'desktop' } :
    { recordedRequests: 1, requestDurationsMs: [250] }), ...options };
  const suite = { ok: true, cases: [c] };
  const attempt = viewport === 'desktop' ? { browser: suite } : { http: suite };
  return appendNfrRowsToRtm({ rows: [], summary: {} }, {
    spec: { nonFunctionalRequirements: [{ id: row.reqId, category, requirement: testableClause, testableClause }] },
    testPlan: { testMatrix: [row] }, attempts: [attempt],
  });
}

test('P1 counts bulk export integrity without inventing a latency threshold', () => {
  const clause = '正式导出接口获取 CSV，确认至少 5000 条流水完整导出，无分页截断、遗漏或重复。';
  const run = (suffix = '', sample) => evaluateNfr('performance', clause + suffix, 'api', sample).nfrRows[0].status;
  assert.equal(run(), 'verified');
  assert.equal(run('P95 < 100ms'), 'failed');
  assert.equal(run('响应时间不超过 2 秒'), 'untested');
  assert.equal(run('', { skipped: true }), 'untested');
  assert.equal(run('', { passed: false }), 'failed');
});

test('P6 moving a Gantt bar on desktop does not imply mobile coverage', () => {
  const run = text => evaluateNfr('usability', text, 'desktop');
  const report = run('在 1280×800 浏览器视口中完成甘特条移动及两侧缩放、数据交换。');
  assert.equal(report.nfrRows[0].status, 'verified');
  assert.equal(report.summary.verifiedMatrixCount, 1);
  assert.deepEqual(buildDiagnosticItems({ rtm: report }), []);
  for (const text of ['移动端可操作', '移动设备', '手机', '390×844 窄屏', '响应式布局']) {
    assert.equal(run(text).nfrRows[0].status, 'untested', text);
  }
});

test('a non-blocking coverage limitation stays visible without a contradictory P0 failure', () => {
  const rtm = evaluateNfr('usability', '手机窄屏切换', 'desktop');
  const summary = buildDeliverySummary({ rtm, status: 'completed',
    integrationReport: { overallPassed: true, exitCriteria: { p0_verified: true } } });
  assert.equal(summary.requirements.missingMatrixIds.includes('TM-043'), true);
  assert.match(summary.gates.find(g => g.id === 'p0_verified').detail, /TM-043.*其他尺寸尚未验证/);
  assert.ok(!summary.diagnostics.some(d => d.severity === 'blocking'));
  const missing = evaluateNfr('usability', '手机窄屏切换', 'desktop', { skipped: true });
  assert.ok(buildDiagnosticItems({ rtm: missing }).some(d => d.severity === 'blocking'));
});

test('P1 rejects mixed run IDs on resume before any calls, retaining same-run checkpoints', async t => {
  const rootDir = await scratch(t);
  const priorNodeTraces = { intake: { status: 'passed', evidence: { runId: 'old' } } };
  const resumeFrom = { mode: 'resume_greenfield_gate', priorNodeTraces, greenfieldSnapshot: {} };
  assert.doesNotThrow(() => assertResumeWorkflowBinding({ runId: 'old', resumeFrom }));
  let calls = 0;
  const rejectMixed = async runId => {
    const result = await runAgenticDelivery({ runId, rootDir, requirements: 'check', resumeFrom,
      llmForRole: () => ({ async chat() { calls++; throw new Error('unexpected call'); } }) });
    assert.equal(result.status, 'failed');
    assert.match(result.error, /运行编号/);
    assert.equal(calls, 0);
  };
  await rejectMixed('new');
  priorNodeTraces.spec = { status: 'passed', evidence: { runId: 'new' } };
  await rejectMixed('old');
  assert.equal(priorNodeTraces.intake.evidence.runId, 'old');
});

test('P3 verifies the exact source paragraph and follows the mapping through RTM', () => {
  const clause = '4. 取消规则边界：距离开始时间 >= 120 分钟可无损取消；< 120 分钟且 > 0 分钟取消时仍允许释放时段，但须标记为“临期取消”并记 1 次违约分；已开始的预订普通成员不可取消（返回 409），仅管理员可强制终止并填写原因。';
  const item = { id: 'PRD-005', title: clause.slice(0, 48), requirement: clause, sourceBasis: clause };
  item.evidenceVerified = evaluateItemEvidenceSupport({ item, citedSegments: [{ id: 'SRC-01', text: clause }] }).verified;
  const map = sourceQuote => buildRtmMatrix({ prd: { inScope: [item] }, meetingMode: 'source',
    spec: { requirements: [{ id: 'REQ-007', prdId: item.id, sourceQuote }] } }).summary.unmappedPrdIds;
  assert.deepEqual(map(clause), []);
  assert.deepEqual(map(clause.slice(0, 40)), [item.id]);
});

test('P3/P4 native incremental failures retain the actionable cause across handoff', async t => {
  const workspace = await scratch(t);
  await installWebShell({ workspace });
  const failures = [];
  const ctx = {
    workspace, combinedSignal: new AbortController().signal, rawLlm: { nativeAgent: true },
    turns: 0, maxTurns: 5, toolLog: [], onProgress() {}, requirements: 'demo', attempt: 1,
    stageHooks: { async saveDraft() {}, reportFailure(error) { failures.push(error.message); } },
    async wrappedChat() {
      return { changes: [{ path: 'src/app.mjs', content: 'export const n = ' + this.turns + ';' }], toolCalls: [], content: 'try' };
    },
    async executeIncrementalLayerCheck() {
      return { ok: false, sourceHash: 'rev' + this.turns, tests: { failures: [
        { name: 'cancel race', message: 'expected 409 got 200' }] } };
    },
  };
  const layerContext = { task: { id: 'TASK-008', title: 'withdraw', writePaths: ['src/app.mjs'] }, strictWriteScope: true };
  const result = await runCodingStageLoop(ctx, { stageMaxTurns: 5, requireFullSelfCheck: false, layerContext });
  assert.equal(result.stall, 'repeated_check_failure');
  assert.equal(ctx.turns, 3);
  assert.match(result.error, /cancel race.*expected 409/);
  assert.match(failures[0], /cancel race/);
});

test('P9 resolves imports relative to the named source without guessing ambiguous bare names', () => {
  const old = 'src/database.mjs', next = 'src/infra/database.mjs';
  const check = (acceptance, paths, dependsOn = []) => validateTaskExecutionContracts({
    existingPaths: [old], tasks: [
      { id: 'A', writePaths: [next], dependsOn: [] },
      { id: 'B', writePaths: paths, dependsOn, acceptance },
    ],
  });
  const imports = ['`src/infra/auth.mjs` 导入 `./database.mjs`', '`src/domain/money.mjs` 导入 `../infra/database.mjs`'];
  const paths = ['src/infra/auth.mjs', 'src/domain/money.mjs'];
  assert.deepEqual(check(imports, paths, ['A']).adjustments, []);
  assert.throws(() => check(imports, paths), /missing prerequisite writer/);
  assert.throws(() => check(['database.mjs'], paths, ['A']), /ambiguous path/);
  const move = { id: 'move', writePaths: [old, next, 'tests/app.test.mjs'], dependsOn: [],
    acceptance: ['tests/app.test.mjs 仅更新 database.mjs 导入路径，保留断言'] };
  assert.deepEqual(validateTaskExecutionContracts({ tasks: [move], existingPaths: [old] }).tasks, [move]);
  assert.throws(() => validateTaskExecutionContracts({ tasks: [move], existingPaths: [old, 'other/database.mjs'] }), /ambiguous path/);
  assert.throws(() => validateTaskExecutionContracts({ tasks: [move, { id: 'other', writePaths: [next], dependsOn: [] }],
    existingPaths: [old] }), /parallel writers/);
  assert.throws(() => check(['`src/domain/money.mjs` 导入 `../infra/missing.mjs`'], paths), /missing prerequisite writer/);
  assert.throws(() => check(['`src/infra/auth.mjs` 导入 `../../../outside.mjs`'], paths), /invalid relative import/);
});

test('P8 missing captures fail at the producer and never send unresolved requests', async () => {
  const calls = [];
  const runtime = { async request(req) { calls.push(req); return { status: 200, body: { status: 'ok' } }; } };
  const result = await runMultiStackBusinessCases({ runtime, businessCases: [
    { id: 'BIZ-003', path: '/create', method: 'POST', capture: { ticketA: 'ticketId' }, expectedStatus: 200 },
    { id: 'BIZ-004', path: '/query', method: 'POST', body: { id: '{{ticketA}}' }, expectedStatus: 200 },
  ] });
  assert.equal(result.failed, 2);
  assert.equal(calls.length, 1);
  assert.match(result.failures[0].message, /ticketA/);
  const previous = { id: 'BIZ-002', path: '/first', method: 'POST', capture: { ticketA: 'status' }, expectedStatus: 200 };
  const stale = await runMultiStackBusinessCases({ runtime, businessCases: [
    previous, { ...previous, id: 'BIZ-003', capture: { ticketA: 'missing' } },
    { id: 'BIZ-004', path: '/query/{{ticketA}}', method: 'GET', expectedStatus: 200 },
  ] });
  assert.equal(stale.passed, 1);
  assert.equal(stale.failed, 2);
  assert.equal(calls.length, 3);
});

test('P8 repairs only invalid HTTP cases with the original matrix still enforced', async () => {
  const spec = { title: 'Tools', requirements: [{ id: 'REQ-001', title: '工具列表', description: '工具列表' }],
    apiRoutes: ['GET /tools'], nonFunctionalRequirements: [], persistenceRequired: false };
  const row = { id: 'TM-001', reqId: 'REQ-001', dimension: 'api', inputType: 'positive', viewport: 'api',
    scenario: 'GET /tools', expectedResult: '200' };
  const good = { id: 'BIZ-003', name: 'tools', path: '/tools', method: 'GET', expectedStatus: 200,
    expectContains: 'ready', expectNotContains: 'broken', reqIds: [row.reqId], matrixIds: [row.id] };
  const source = { ...good, name: 'capture tool', id: 'BIZ-001', capture: { toolName: '$.name' } };
  const patch = { id: good.id, expectContains: '{{toolName}}' };
  const plan = { verdict: 'pass', testPlan: { testMatrix: [row], businessCases: [source, { ...good, expectContains: '{{ticketA}}' }] } };
  const run = async (patches, failFast = false) => {
    const calls = [];
    const report = await runDesignReviewGate({ spec, adaptive: true, failFast, requirements: '工具列表',
      stackProfile: resolveProjectProfile({ archetypeId: 'bot-mcp', stackId: 'node-mcp-bot' }),
      taskPlan: { tasks: [{ id: 'TASK-001', title: 'service', requirementIds: [row.reqId], writePaths: ['src/server.mjs'] }] },
      llm: { async chat({ purpose }) {
        calls.push(purpose);
        const reply = purpose === 'design_review_test_plan_audit' ? { verdict: 'pass', findings: [] }
          : calls.length === 1 ? plan : { patches };
        return { content: JSON.stringify(reply), receipt: { purpose } };
      } },
    });
    return { report, calls };
  };
  const { report, calls } = await run([patch]);
  assert.deepEqual(calls, ['design_review_gate', 'design_review_http_business_repair', 'design_review_test_plan_audit']);
  assert.equal(report.verdict, 'pass', JSON.stringify(report.checklist.filter(r => r.status === 'fail')));
  assert.equal(report.testPlan.testMatrix[0].id, row.id);
  assert.equal(report.testPlan.businessCases[1].expectContains, patch.expectContains);
  assert.equal(report.testPlan.businessCases[1].expectNotContains, good.expectNotContains);
  assert.equal((await run([{ ...patch, expectContains: 'ready' }])).report.verdict, 'revise');
  assert.equal((await run([{ ...patch, matrixIds: ['TM-999'] }])).report.verdict, 'revise');
  assert.deepEqual(report.receipts.map(r => r.purpose), calls);
  assert.equal((await run([])).report.verdict, 'revise');
  assert.equal((await run([{ ...patch, expectedStatus: 204 }])).report.verdict, 'revise');
  assert.equal((await run([{ ...patch, expectContains: undefined }])).report.verdict, 'revise');
  assert.equal((await run([{ ...patch, expectNotContains: 'something else' }])).report.verdict, 'revise');
  assert.equal((await run([{ ...patch, id: 'BIZ-raw' }])).report.verdict, 'revise');
  assert.equal((await run([patch], true)).calls.length, 1);
});

test('P8 a server-assigned ID can be queried immediately after creation without losing the original readback', async () => {
  const row = { id: 'TM-005', reqId: 'REQ-005', dimension: 'api', inputType: 'positive', viewport: 'api',
    scenario: 'POST /tools/call 创建并查询工单', expectedResult: '200' };
  const common = { method: 'POST', path: '/tools/call', expectedStatus: 200 };
  const links = { reqIds: [row.reqId], matrixIds: [row.id] };
  const create = { ...common, ...links, id: 'BIZ-003', name: 'create', body: { name: 'create', params: { content: 'marker' } },
    capture: { ticketA: '$.ticketId' }, expectContains: 'created' };
  const read = { ...common, body: { name: 'query', ticketId: '{{ticketA}}' }, expectContains: 'marker' };
  const next = { ...read, ...links, id: 'BIZ-004', name: 'read', readOnly: true };
  const plan = { verdict: 'pass', testPlan: { testMatrix: [row], businessCases: [{ ...create, readback: read }] } };
  const run = (businessCases = plan.testPlan.businessCases) => runDesignReviewGate({
    spec: { requirements: [{ id: row.reqId, title: '创建并查询工单' }], apiRoutes: ['POST /tools/call'] },
    requirements: '创建并查询工单', adaptive: true,
    stackProfile: resolveProjectProfile({ archetypeId: 'bot-mcp', stackId: 'node-mcp-bot' }),
    taskPlan: { tasks: [{ id: 'TASK-001', title: 'service', requirementIds: [row.reqId], writePaths: ['src/server.mjs'] }] },
    llm: { async chat({ purpose }) {
      const data = purpose === 'design_review_gate' ? { ...plan, testPlan: { ...plan.testPlan, businessCases } }
        : { verdict: 'pass', findings: [] };
      return { content: JSON.stringify(data) };
    } },
  });
  // The gate splits self-dependent readbacks before requesting any model patch.
  const report = await run();
  assert.deepEqual(report.testPlan.businessCases.map(c => c.id), [create.id, create.id + '-READ']);
  assert.deepEqual(report.testPlan.businessCases[1].body, read.body);
  assert.equal(report.testPlan.businessCases[1].expectContains, read.expectContains);
  assert.equal((await run([create, next])).verdict, 'pass');
  assert.equal(report.verdict, 'pass', JSON.stringify(report.blockingFindings));
  for (const invalid of [[create], [create, { ...next, expectContains: 'other' }], [next, create]]) {
    assert.equal((await run(invalid)).verdict, 'revise');
  }
  const runtime = { async request({ body }) {
    if (body.name === 'create') return { status: 200, body: { ticketId: 'id42', result: 'created' } };
    assert.equal(body.ticketId, 'id42');
    return { status: 200, body: { content: 'marker' } };
  } };
  const result = await runMultiStackBusinessCases({ runtime, businessCases: report.testPlan.businessCases });
  assert.equal(result.passed, 2);
});

test('P2 a repair cannot silently drop or change the deadline clock on a verified request', () => {
  const script = arg => `import test from 'node:test';
    import assert from 'node:assert/strict';
    import {restartApp,requestJson} from './harness.mjs';
    test('expired', async () => {
      await restartApp(${arg});
      const r = await requestJson('/submit', {method:'POST', body:{id:1}});
      assert.equal(r.status,409);
    });`;
  const original = script('{clockMs: 2100000001000}');
  assert.match(findHttpRelaxation(original, script('')), /clockMs/);
  assert.match(findHttpRelaxation(original, script('{clockMs:2100000000000}')), /clockMs/);
  assert.equal(findHttpRelaxation(original, script('{ clockMs:2100000001000 }')), null);
  const named = ms => 'const opts = {clockMs:' + ms + '};\n' + script('opts');
  assert.match(findHttpRelaxation(named(2100000001000), named(2100000000000)), /clockMs/);
});

test('P2 independent HTTP checks can hit exact server deadline seconds, then restore real time', {
  timeout: 60000, skip: !process.env.EXECUTION_SANDBOX_EXE && process.platform !== 'darwin',
}, async t => {
  const workspace = await scratch(t);
  await installWebShell({ workspace });
  await applyProjectFiles({ workspace, files: [{ path: 'src/app.mjs', content: `
    export function createApp() {
      return { handle() {
        const at = Math.floor(Date.now() / 1000);
        return { status: at > 2100000000 ? 409 : 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ at }) };
      } };
    }` }] });
  const httpTestCode = `
    import test from 'node:test';
    import assert from 'node:assert/strict';
    import { resetApp, restartApp, requestJson } from './harness.mjs';
    test('[TM-018] deadline', async () => {
      await resetApp();
      for (const second of [2099999999, 2100000000, 2100000001]) {
        await restartApp({ clockMs: second * 1000 });
        const result = await requestJson('/api/submit', { method: 'POST', body: {} });
        assert.equal(result.status, second > 2100000000 ? 409 : 200);
        assert.equal(result.json.at, second);
      }
      await resetApp();
      const live = await requestJson('/api/submit', { method: 'POST', body: { clockMs: 2100000001000 } });
      assert.ok(Math.abs(live.json.at * 1000 - Date.now()) < 10000);
    });`;
  const result = await runAcceptanceSuiteOnWorkspace({ workspace, httpTestCode, runBrowser: false, timeoutMs: 45000 });
  assert.equal(result.http.ok, true, JSON.stringify(result.http.failures));
  assert.equal(result.sourceUnchanged, true);
  assert.equal(result.terminationConfirmed, true);
  assert.deepEqual(result.http.cases[0].observations.clockMs, [2099999999000, 2100000000000, 2100000001000]);
  assert.deepEqual(result.http.cases[0].requestLog.map(r => r.clockMs), [2099999999000, 2100000000000, 2100000001000, undefined]);
});
