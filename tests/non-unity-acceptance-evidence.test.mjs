import test from 'node:test';
import { aggregateRequirementTestResults } from '../lib/agentic/reports/rtm.mjs';
import http from 'node:http';
import { runAcceptanceSuiteOnWorkspace } from '../lib/agentic/acceptance/runner.mjs';
import { installWebShell } from '../lib/runtime/web-delivery.mjs';
import { resolveProjectProfile } from '../lib/stacks/registry.mjs';
import { runMultiStackAcceptance } from '../lib/agentic/acceptance/multi-stack-acceptance.mjs';
import assert from 'node:assert/strict';
import { checkedContractForSeal } from '../lib/agentic/delivery/multi-stack-archive.mjs';
import { mkdtemp, writeFile, mkdir, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runUniversalInteractiveE2e } from '../lib/agentic/acceptance/playwright-universal.mjs';
import { runCliVerificationEngine, runPackageVerificationEngine } from '../lib/agentic/acceptance/engines/index.mjs';
import { evaluateAcceptanceMatrixGaps } from '../lib/agentic/acceptance/matrix-gap.mjs';
import { evaluateVerificationLevel } from '../lib/agentic/workflow/verification-level.mjs';
import { collectLatestCandidateCases, evaluateRequirementMatrixRows } from '../lib/agentic/reports/matrix-verification.mjs';
import { resolveNodePresentation, collectTestInventory } from '../lib/agentic/workflow/node-presentation.mjs';
import { buildAttemptRecord } from '../lib/agentic/nodes/acceptance.mjs';

async function workspace(t) {
  const root = await mkdtemp(join(tmpdir(), 'non-unity-evidence-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'src'));
  return root;
}
const suite = (cases, rest = {}) => ({ ok: true, failed: 0, passed: cases.length, cases, ...rest });
const httpCase = (path, overrides = {}) => ({
  name: '[REQ-001][TM-001,TM-002] price', passed: true,
  recordedRequests: 1, requestLog: [{ method: 'GET', path, status: 200 }], ...overrides,
});
const rows = [100, 0].map((price, i) => ({
  reqId: 'REQ-001', id: 'TM-00' + (i + 1), viewport: 'api',
  scenario: 'price for base=' + price, expectedResult: 'price equals ' + (price * 0.8),
}));

async function priceRuntime() {
  const server = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ price: 80, note: 'private response' }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { url: 'http://127.0.0.1:' + server.address().port,
    async stop() {
      await new Promise(resolve => server.close(resolve));
      return { exitCode: 0, stopAcknowledged: true, sourceUnchanged: true, terminationConfirmed: true };
    } };
}

test('native HTTP records only executed response checks, and keeps status-only requirements valid', async t => {
  const root = await workspace(t);
  await writeFile(join(root, 'src/app.mjs'), 'export function createApp() {}');
  await installWebShell({ workspace: root });
  const httpTestCode = [
    'import test from "node:test"; import assert from "node:assert/strict";',
    'import {requestJson} from "./harness.mjs";',
    ...['if (r.status === 404) assert.equal(r.json.price, 80);', 'assert.equal(r.json.price, 80);'].map((extra, i) =>
      'test("[REQ-001][TM-00' + (i + 1) + '] price", async()=>{ const r=await requestJson("/api/price"); assert.equal(r.status,200);' + extra + '});'),
  ].join('\n');
  const testMatrix = rows.map(row => ({ ...row, scenario: 'return the price', expectedResult: 'price equals 80' }));
  const run = () => runAcceptanceSuiteOnWorkspace({ workspace: root, httpTestCode, testPlan: { testMatrix },
    runBrowser: false, startRuntime: priceRuntime });
  const execution = await run();
  assert.equal(execution.http.ok, true, JSON.stringify(execution.http.failures));
  assert.deepEqual(execution.http.cases.map(c => c.observations.responseAssertions), [0, 1]);
  assert.doesNotMatch(JSON.stringify(execution.http), /private response/u);
  const evaluate = () => evaluateAcceptanceMatrixGaps({ execution, testPlan: { testMatrix } }).missingMatrixItems.map(g => g.id);
  assert.deepEqual(evaluate(), ['TM-001']);
  testMatrix[0].expectedResult = 'HTTP 200';
  const statusOnly = evaluateAcceptanceMatrixGaps({ execution: await run(), testPlan: { testMatrix } });
  assert.deepEqual(statusOnly.missingMatrixItems, []);
  testMatrix[0].expectedResult = '201';
  const wrongStatus = evaluateAcceptanceMatrixGaps({ execution: await run(), testPlan: { testMatrix } });
  assert.deepEqual(wrongStatus.missingMatrixItems.map(x => x.id), ['TM-001']);
  testMatrix[0].expectedResult = 'HTTP 200';
  testMatrix[1].expectedResult = 'price equals 90';
  const mismatch = evaluateAcceptanceMatrixGaps({ execution: await run(), testPlan: { testMatrix } });
  assert.deepEqual(mismatch.missingMatrixItems.map(x => x.id), ['TM-002']);
});

test('consumer expectations survive retries, stay independent of sources and cannot cover an unrelated requirement', async t => {
  const calls = [];
  const rootDir = await workspace(t);
  const stackProfile = resolveProjectProfile({ archetypeId: 'sdk-library', stackId: 'ts-npm-sdk' });
  const options = {
    rootDir, stackProfile, requirements: 'sum and divide', candidateCommit: 'a'.repeat(40),
    spec: { requirements: [{ id: 'REQ-001', title: 'sum' }, { id: 'REQ-002', title: 'divide' }] },
    candidateFiles: [
      { path: 'package.json', content: JSON.stringify({ name: 'demo-sdk', version: '1.0.0', type: 'module', exports: './src/sdk.mjs' }) },
      { path: 'src/sdk.mjs', content: '/* implementation-marker */ export const sum = (a,b) => a+b;' },
    ],
    llm: { async chat({ purpose, messages }) {
      if (purpose === 'generate_package_contract') {
        calls.push(JSON.stringify(messages));
        return { content: JSON.stringify({ consumerCases: [{ name: '[REQ-001] sum', symbol: 'sum', args: [1,2], expected: 3 }] }) };
      }
      return { content: JSON.stringify({ verdict: 'pass', routing: 'accepted', complete: true, summary: 'ok', issues: [] }) };
    } },
  };
  const first = await runMultiStackAcceptance(options);
  assert.doesNotMatch(calls[0], /implementation-marker/u);
  assert.equal(first.execution.contractSuite.ok, true);
  assert.throws(() => checkedContractForSeal({ ...first, scripts: { ...first.scripts, contractScriptCode: '{}' } }, stackProfile), /contract/iu);
  assert.doesNotMatch(first.execution.contractSuite.cases[0].name, /REQ-002/u);
  options.candidateFiles[1].content = 'export const sum = (a,b) => a-b;';
  const second = await runMultiStackAcceptance({ ...options, candidateCommit: 'b'.repeat(40), previousScripts: first.scripts });
  assert.equal(calls.length, 1);
  assert.equal(second.execution.contractSuite.ok, false);
  assert.notEqual(second.routing, 'accepted');
});

test('HTTP 200 cannot cover two prices and health endpoints cannot earn domain credit', () => {
  const http = suite([httpCase('/api/price?base=100')]);
  const gaps = evaluateAcceptanceMatrixGaps({ testPlan: { testMatrix: rows }, execution: { http } });
  assert.equal(gaps.missingMatrixItems.length, 2);
  assert.notEqual(evaluateVerificationLevel({ attempt: { http } }).level, 'L3_DOMAIN_ACCEPTANCE');
  const grouped = suite([httpCase('/api/price?base=100', {
    evidencePurpose: 'business', observations: { responseAssertions: 1 },
  })]);
  const partial = evaluateAcceptanceMatrixGaps({ testPlan: { testMatrix: rows }, execution: { http: grouped } });
  assert.equal(partial.missingMatrixItems.length, 2);
  for (const path of ['/health', '/api/ready?check=1']) {
    const attempt = { http: suite([httpCase(path)], { readinessOk: true }) };
    assert.equal(evaluateVerificationLevel({ attempt }).level, 'L2_ENGINEERING');
  }
});

test('a single SDK result or homepage probe cannot verify multiple requirements without a matrix', () => {
  const name = '[REQ-001,REQ-002] sum';
  const sdk = { contract: suite([{ name, passed: true, assertions: 1, observations: { resultChecked: true } }], { engine: 'package' }) };
  const page = { browser: suite([{ name, passed: true }], { runner: 'playwright-universal', probeOnly: true }) };
  const status = { http: suite([httpCase('/price', { observations: { responseAssertions: 0 } })]) };
  for (const attempt of [sdk, page, status]) {
    const { cases } = collectLatestCandidateCases([attempt]);
    assert.deepEqual(aggregateRequirementTestResults(cases).byReqId, {});
  }
});

test('an SDK import is not a business contract even when a title claims two requirements', () => {
  const contract = suite([{ name: '[REQ-001,REQ-002] import demo-sdk', passed: true }], { engine: 'package' });
  const attempt = { contract, http: { skipped: true }, browser: { skipped: true } };
  const data = collectLatestCandidateCases([attempt]);
  assert.deepEqual(evaluateRequirementMatrixRows('REQ-001', rows, data).verifiedMatrixIds, []);
  assert.notEqual(evaluateVerificationLevel({ attempt }).level, 'L3_DOMAIN_ACCEPTANCE');
});

test('Godot headless never reports browser interaction, even with the old duplicate slots', () => {
  const result = suite([{ name: 'Godot 4 headless import & quit (0 Error)', passed: true }],
    { engine: 'godot4-headless', runner: 'godot4-headless' });
  const level = evaluateVerificationLevel({ attempt: { contract: result, browser: result } });
  assert.equal(level.realBrowserExecuted, false);
  assert.equal(level.level, 'L2_ENGINEERING');
  const run = { stackId: 'godot4-3d-game', nodeTraces: { api_test: { testSuite: result } } };
  assert.match(resolveNodePresentation('api_test', run).title, /Godot/u);
  assert.doesNotMatch(collectTestInventory(run).howTestedSummary, /PlayMode|Edge/u);
});

test('Unreal reports editor and level checks without promising PlayMode or a Windows build', () => {
  const run = { executionMode: 'brownfield', brownfieldState: { repositoryProfile: { engine: 'unreal' } } };
  assert.match(collectTestInventory(run).howTestedSummary, /Unreal|UE5/u);
  assert.doesNotMatch(resolveNodePresentation('e2e_test', run).inapplicableReason, /PlayMode/u);
});

const noop = async () => {};
async function interactive(scenarios) {
  const page = { on() {}, goto: noop, click: noop, reload: noop, close: noop, waitForFunction: noop };
  const context = { route: noop, newPage: async () => page, close: noop };
  const launchBrowser = async () => ({ newContext: async () => context, close: noop });
  const adapter = { start: async () => ({ url: 'http://localhost:8080', request: async () => ({ status: 200 }), stop: noop }) };
  return runUniversalInteractiveE2e({ launchBrowser, adapter, scenarios });
}
test('cross-stack scenarios require UI action followed by meaningful assertion in every case', async () => {
  const click = { type: 'click', selector: '#buy' };
  const result = { type: 'assertText', text: 'paid' };
  const good = { actions: [click, result] };
  for (const bad of [
    { actions: [click, result, { type: 'reload' }] },
    { actions: [{ type: 'reload' }] }, { actions: [click] }, { actions: [result, click] },
    { actions: [click, { type: 'assertText', text: '  ' }] }, { apiChecks: [{ path: '/health' }] },
  ]) {
    const res = await interactive([good, bad]);
    assert.equal(res.ok, false, JSON.stringify(bad));
    assert.equal(res.passed, 1);
    assert.equal(res.interactionVerified, false);
  }
  const res = await interactive([good]);
  assert.equal(res.ok, true);
  assert.equal(res.cases[0].assertions, 1);
  const attempt = buildAttemptRecord({}, {}, { execution: { browserSuite: res } });
  assert.equal(attempt.browser.interactionVerified, true);
});

test('CLI exit 0 or pre-staged output cannot stand in for real behavior', async t => {
  const root = await workspace(t);
  await writeFile(join(root, 'src/cli.mjs'), "console.log('done');");
  const run = c => runCliVerificationEngine({ workspace: root, cases: [c] });
  for (const c of [{}, { stdoutIncludes: [''] }, { setupFiles: [{ path: 'out', content: 'done' }], expectedFiles: [{ path: 'out', exact: 'done' }] }]) {
    assert.equal((await run(c)).ok, false);
  }
  assert.equal((await run({ stdoutIncludes: ['done'] })).ok, true);
});

test('reports name limited browser evidence without claiming full Edge interactions', () => {
  for (const runner of ['playwright-universal', 'browser-extension-mv3', 'http-smoke-probe']) {
    const run = { nodeTraces: { e2e_test: { status: 'passed', testSuite: { runner } } } };
    const info = resolveNodePresentation('e2e_test', run);
    assert.equal(info.level, 'L2');
    assert.match(collectTestInventory(run).howTestedSummary, /缺少真实浏览器业务交互/u);
  }
});

test('Docker CLI uses an isolated writable case directory and read-only candidate', async t => {
  const root = await workspace(t);
  const profile = resolveProjectProfile({ archetypeId: 'cli-tool', stackId: 'python-cli', runtimeMode: 'docker' });
  const result = await runCliVerificationEngine({
    workspace: root, profile, cases: [{ setupFiles: [{path: 'in.txt', content: 'a'}], expectedFiles: [{path:'out.txt',exact:'A'}] }],
    async runCmd(cmd, args) {
      assert.equal(cmd, 'docker');
      assert.ok(args.includes(root + ':/workspace:ro'));
      const mount = args.find(a => a.endsWith(':/case:rw'));
      const caseDir = mount.slice(0, -':/case:rw'.length);
      assert.equal(await readFile(join(caseDir, 'in.txt'), 'utf8'), 'a');
      await writeFile(join(caseDir, 'out.txt'), 'A');
      assert.match(args.at(-1), /cd \/case && PYTHONPATH=\/workspace python -m src.cli/u);
      return { exitCode: 0, stdout: '', stderr: '', terminationConfirmed: true };
    },
  });
  assert.equal(result.ok, true);
});

test('Python consumer compares actual results in the host and ignores arbitrary commands', async t => {
  const root = await workspace(t);
  const profile = resolveProjectProfile({ archetypeId: 'sdk-library', stackId: 'python-package', runtimeMode: 'docker' });
  const verify = actual => runPackageVerificationEngine({
    workspace: root, profile, consumerCommand: 'always-pass',
    consumerCases: [{ name: 'sum', module: 'demo', symbol: 'sum', args: [1,2], expected: 3 }],
    async runCmd(cmd, args) {
      assert.equal(cmd, 'docker');
      assert.match(args.at(-1), /pip install --no-index/u);
      assert.doesNotMatch(args.at(-1), /always-pass/u);
      return { exitCode: 0, stdout: JSON.stringify([actual]), stderr: '', terminationConfirmed: true };
    },
  });
  assert.equal((await verify(4)).ok, false);
  assert.equal((await verify(3)).ok, true);
});

test('npm consumer cannot see source omitted from the actual package', async t => {
  const root = await workspace(t);
  await writeFile(join(root, 'package.json'), JSON.stringify({ name: 'demo-sdk', version: '1.0.0', files: ['docs'], type: 'module', exports: './src/sdk.mjs' }));
  await writeFile(join(root, 'src/sdk.mjs'), 'export const sum = (a,b) => a+b;');
  const result = await runPackageVerificationEngine({ workspace: root,
    consumerScript: "import {sum} from 'demo-sdk'; import assert from 'node:assert/strict'; assert.equal(sum(1,2),3);" });
  assert.equal(result.ok, false);
  assert.match(result.failures[0].message, /ERR_MODULE_NOT_FOUND|Cannot find module/u);
});

test('SDK import and unrelated or skipped assertions cannot substitute a consumer check', async t => {
  const root = await workspace(t);
  await writeFile(join(root, 'package.json'), JSON.stringify({ name: 'demo-sdk', version: '1.0.0', type: 'module', exports: './src/sdk.mjs' }));
  await writeFile(join(root, 'src/sdk.mjs'), 'export const sum = (a,b) => a+b;');
  const prefix = "import {sum} from 'demo-sdk'; import assert from 'node:assert/strict';";
  const run = consumerScript => runPackageVerificationEngine({ workspace: root, consumerScript });
  for (const script of [null, prefix, prefix + 'assert.equal(1,1);', prefix + 'if(false) assert.equal(sum(1,2),3);']) {
    const result = await run(script);
    assert.equal(result.ok, false, String(script));
    if (!script) assert.equal(evaluateVerificationLevel({attempt:{contract:result}}).level, 'L2_ENGINEERING');
    assert.notEqual(evaluateVerificationLevel({attempt:{contract:result}}).level, 'L3_DOMAIN_ACCEPTANCE');
  }
  assert.equal((await run(prefix + 'assert.equal(sum(1,2),4);')).ok, false);
  const result = await run(prefix + 'assert.equal(sum(1,2),3);');
  assert.equal(result.ok, true);
  assert.equal(evaluateVerificationLevel({attempt:{contract:result}}).level, 'L3_DOMAIN_ACCEPTANCE');
});
