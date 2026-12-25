import test from 'node:test';
import assert from 'node:assert/strict';
import { resolvePresentationProfile } from '../lib/agentic/spec/presentation-spec.mjs';
import { presentationFindings } from '../lib/agentic/spec/presentation-guards.mjs';
import { compileStagePlan } from '../lib/agentic/workflow/stage-plan.mjs';
import { resolveProjectProfile } from '../lib/stacks/registry.mjs';
import { buildRealDesignChecklist, runDesignReviewGate, appendNfrRowsToRtm } from '../lib/agentic/design-review.mjs';
import { buildRtmMatrix, buildIntegrationTestReport } from '../lib/agentic/reports/rtm.mjs';
import { decodeWebResponse, filterWebRequestHeaders, MAX_WEB_RESPONSE_BODY } from '../lib/runtime/web-protocol.mjs';
import { buildDesignReviewMessages } from '../lib/agentic/prompts/design-review.mjs';
import { executeMultiStackSelfCheck } from '../lib/agentic/coder/multi-stack-self-check.mjs';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

test('resolvePresentationProfile returns none for headless Chinese wording and non-UI stack profiles', () => {
  const p5Prompt = '开发一个命令行账单清洗、核销与对账 CLI 工具（无需 Web 界面或 HTTP 服务），使用 Node.js/TypeScript 实现。';
  assert.equal(resolvePresentationProfile({ requirements: p5Prompt }), 'none');
  const cliProfile = resolveProjectProfile({ archetypeId: 'cli-tool', stackId: 'node-ts-cli' });
  assert.equal(resolvePresentationProfile({ requirements: '处理订单并输出网页报告摘要', stackProfile: cliProfile }), 'none');
  const sdkProfile = resolveProjectProfile({ archetypeId: 'sdk-library', stackId: 'ts-npm-sdk' });
  assert.equal(resolvePresentationProfile({ requirements: '促销规则引擎 SDK', stackProfile: sdkProfile }), 'none');
});

test('compileStagePlan preserves scenarioIds, experienceIds, and milestone for presentationGuards DR-P08', () => {
  const spec = {
    title: 'Dual Blind Journal',
    summary: 'Academic workflow',
    persistenceRequired: true,
    requirements: [{ id: 'REQ-001', title: 'Submit paper', description: 'Author submits manuscript' }],
    presentationSpec: {
      version: 1,
      profile: 'standard',
      surfaces: [{ id: 'main', kind: 'page', purpose: 'portal', experienceIds: ['EXP-01'] }],
      stateToViewBindings: [{ stateRef: 'papers', surfaceId: 'main', observableResult: 'list', experienceIds: ['EXP-01'] }],
      scenarios: [{
        id: 'SCN-001',
        milestone: 'M1',
        experienceIds: ['EXP-01'],
        preconditions: ['signed in'],
        actions: ['submit'],
        expectedObservations: ['receipt shown'],
        requiredEvidence: ['screenshot'],
      }],
    },
  };
  const compiled = compileStagePlan({
    spec,
    policy: { enabled: true, maxDevelopers: 2, startWhen: 'quick', stages: [] },
    parsed: {
      stages: [{ goal: 'MVP', contract: 'POST /api/papers returns receiptId' }],
      tasks: [{
        id: 'TASK-001',
        stageIndex: 0,
        title: 'Build submission MVP',
        owner: '开发01',
        requirementIds: ['REQ-001'],
        scenarioIds: ['SCN-001'],
        experienceIds: ['EXP-01'],
        milestone: 'M1',
        writePaths: ['src/app.mjs', 'public/index.html', 'tests/app.test.mjs'],
        acceptance: ['EXP-01 submitting paper shows receiptId in portal'],
      }],
    },
  });
  assert.deepEqual(compiled.tasks[0].scenarioIds, ['SCN-001']);
  assert.deepEqual(compiled.tasks[0].experienceIds, ['EXP-01']);
  assert.equal(compiled.tasks[0].milestone, 'M1');
  const findings = presentationFindings({ spec, taskPlan: compiled }, null);
  assert.equal(findings.filter(f => f.id === 'DR-P08').length, 0);
});

test('compileStagePlan supports non-legacy CLI stackProfile without requiring public/index.html', () => {
  const cliProfile = resolveProjectProfile({ archetypeId: 'cli-tool', stackId: 'node-ts-cli' });
  const spec = {
    title: 'Billing CLI',
    summary: 'CSV reconciliation tool',
    persistenceRequired: false,
    requirements: [{ id: 'REQ-001', title: 'Parse CSV', description: 'Parse dirty CSV' }],
  };
  const compiled = compileStagePlan({
    spec,
    stackProfile: cliProfile,
    policy: { enabled: true, maxDevelopers: 2, startWhen: 'quick', stages: [] },
    parsed: {
      stages: [{ goal: 'CLI MVP', contract: 'node src/cli.mjs --orders a.csv' }],
      tasks: [{
        id: 'TASK-001',
        stageIndex: 0,
        title: 'CLI core',
        owner: '开发01',
        requirementIds: ['REQ-001'],
        writePaths: ['src/cli.mjs', 'tests/cli.test.mjs'],
        acceptance: ['node src/cli.mjs exits 0 on valid input'],
      }],
    },
  });
  assert.equal(compiled.tasks.length, 1);
  assert.deepEqual(compiled.tasks[0].writePaths, ['src/cli.mjs', 'tests/cli.test.mjs']);
});

test('non-web CLI and SDK stacks get stack contract in design review and defer DR-03/DR-04', () => {
  const cliProfile = resolveProjectProfile({ archetypeId: 'cli-tool', stackId: 'node-ts-cli' });
  const sdkProfile = resolveProjectProfile({ archetypeId: 'sdk-library', stackId: 'ts-npm-sdk' });
  const spec = {
    title: 'Billing CLI',
    summary: 'CLI tool',
    persistenceRequired: false,
    requirements: [{ id: 'REQ-001', title: 'Parse', description: 'Parse CSV' }],
    apiRoutes: [],
    uiFlows: [],
  };
  const taskPlan = {
    tasks: [{
      id: 'TASK-001',
      title: 'CLI core',
      requirementIds: ['REQ-001'],
      writePaths: ['package.json', 'src/cli.mjs', 'tests/cli.test.mjs'],
    }],
  };
  const checks = buildRealDesignChecklist({ spec, taskPlan, stackProfile: cliProfile });
  assert.equal(checks.find(c => c.id === 'DR-03')?.status, 'deferred');
  assert.equal(checks.find(c => c.id === 'DR-04')?.status, 'deferred');
  assert.equal(checks.find(c => c.id === 'DR-05')?.status, 'pass');

  const msgs = buildDesignReviewMessages({
    requirements: '开发 SDK',
    spec,
    taskPlan,
    stackProfile: sdkProfile,
    preparationMode: 'efficient',
  });
  assert.match(msgs[0].content, /package\.json is permitted/u);
  assert.doesNotMatch(msgs[0].content, /public\/index\.html/u);
});

test('adaptive design review skips redundant QA audit and repair calls when a structural blocker already exists', async () => {
  const cliProfile = resolveProjectProfile({ archetypeId: 'cli-tool', stackId: 'node-ts-cli' });
  const spec = {
    title: 'Billing CLI',
    summary: 'CLI tool',
    persistenceRequired: false,
    requirements: [{ id: 'REQ-001', title: 'Parse', description: 'Parse CSV' }],
    nonFunctionalRequirements: [],
    apiRoutes: [],
    uiFlows: [],
  };
  const taskPlan = {
    tasks: [{
      id: 'TASK-001',
      title: 'CLI core',
      requirementIds: ['REQ-001'],
      writePaths: ['src/cli.mjs', 'tests/cli.test.mjs'],
    }],
  };
  const purposes = [];
  const llm = {
    async chat({ purpose }) {
      purposes.push(purpose);
      return {
        content: JSON.stringify({
          verdict: 'revise',
          summary: 'Structural issue requires replan',
          checklist: [{ id: 'DR-01', item: 'Coverage', status: 'pass', evidence: 'ok' }],
          blockingFindings: [{ id: 'DRF-01', title: 'Missing entrypoint', detail: 'Add CLI entry', target: 'planning' }],
          testPlan: {
            testStrategy: { unit: 'node --test', api: 'N/A', e2e: 'N/A' },
            testMatrix: [{ id: 'TM-001', reqId: 'REQ-001', dimension: 'cli', scenario: 'run', inputType: 'positive', viewport: 'api', expectedResult: 'exit 0' }],
            exitCriteria: [{ key: 'unit_passed', criterion: 'pass' }],
          },
          risks: [],
        }),
        receipt: { inputTokens: 100, outputTokens: 50, durationMs: 10 },
      };
    },
  };
  const report = await runDesignReviewGate({
    llm,
    adaptive: true,
    preparationMode: 'efficient',
    stackProfile: cliProfile,
    requirements: 'CLI tool',
    spec,
    taskPlan,
  });
  assert.equal(report.verdict, 'revise');
  assert.deepEqual(purposes, ['design_review_gate']);
});

test('executeMultiStackSelfCheck allows intermediate non-test layers when incremental=true while keeping final check strict', async () => {
  const cliProfile = resolveProjectProfile({ archetypeId: 'cli-tool', stackId: 'node-ts-cli' });
  const ws = await mkdtemp(path.join(os.tmpdir(), 'tf-multistack-inc-'));
  try {
    await mkdir(path.join(ws, 'src'), { recursive: true });
    await writeFile(path.join(ws, 'src', 'errors.mjs'), 'export class CliError extends Error {}\n', 'utf8');
    const ctx = {
      workspace: ws,
      filePolicy: cliProfile.filePolicy,
      stackProfile: cliProfile,
      requireUnitTests: true,
      selfCheckHistory: [],
    };
    const inc = await executeMultiStackSelfCheck(ctx, { incremental: true });
    assert.equal(inc.ok, true);
    assert.equal(inc.syntax.ok, true);
    assert.equal(inc.tests.skipped, true);

    const finalCheck = await executeMultiStackSelfCheck(ctx, { incremental: false });
    assert.equal(finalCheck.ok, false);
    assert.match(finalCheck.error, /runnable unit tests/iu);
  } finally {
    await rm(ws, { recursive: true, force: true });
  }
});

test('CLI/SDK contract-only acceptance satisfies RTM, NFR rows, and release quality gate without HTTP/browser suites', () => {
  const cliProfile = resolveProjectProfile({ archetypeId: 'cli-tool', stackId: 'node-ts-cli' });
  const spec = {
    title: 'Billing CLI',
    summary: 'CSV reconciliation tool',
    persistenceRequired: false,
    requirements: [
      { id: 'REQ-001', title: 'Parse dirty CSV', description: 'Handle BOM/CRLF/quotes', priority: 'P0' },
      { id: 'REQ-002', title: 'Exit codes', description: '0/1/2 exit contract', priority: 'P0' },
    ],
    nonFunctionalRequirements: [
      { id: 'NFR-001', category: 'performance', requirement: 'Handle 100k rows streaming', metric: 'streaming', testableClause: 'Handle 100k rows streaming' },
      { id: 'NFR-002', category: 'usability', requirement: 'Clear CLI stderr/stdout', metric: 'exit codes', testableClause: 'Clear CLI stderr/stdout' },
    ],
  };
  const testPlan = {
    testMatrix: [
      { id: 'TM-001', reqId: 'REQ-001', dimension: 'parse', scenario: 'BOM + CRLF', inputType: 'positive', viewport: 'api', expectedResult: 'exit 0' },
      { id: 'TM-002', reqId: 'REQ-001', dimension: 'parse', scenario: 'Bad CSV', inputType: 'negative', viewport: 'api', expectedResult: 'exit 1' },
      { id: 'TM-003', reqId: 'REQ-002', dimension: 'exit', scenario: 'Dirty rows exit 2', inputType: 'boundary', viewport: 'api', expectedResult: 'exit 2' },
      { id: 'TM-004', reqId: 'NFR-001', dimension: 'perf', scenario: '100k rows', inputType: 'boundary', viewport: 'api', expectedResult: 'completes' },
      { id: 'TM-005', reqId: 'NFR-002', dimension: 'cli', scenario: 'stderr output', inputType: 'positive', viewport: 'api', expectedResult: 'clear error' },
    ],
    exitCriteria: [{ key: 'p0_verified', criterion: 'P0 verified' }, { key: 'contract_passed', criterion: 'CLI contract passed' }],
  };
  const attempts = [{
    attempt: 1,
    candidateCommit: 'abc123',
    sourceHash: 'hash123',
    selfCheck: { ok: true, testsPassed: 10, testsFailed: 0, testsSkipped: false, smokeOk: true },
    http: { ok: true, skipped: true, passed: 0, failed: 0, cases: [] },
    browser: { ok: true, skipped: true, passed: 0, failed: 0, cases: [] },
    contract: {
      engine: 'cli',
      ok: true,
      passed: 3,
      failed: 0,
      skipped: 0,
      candidateCommit: 'abc123',
      sourceHash: 'hash123',
      cases: [
        { id: 'CLI-001', name: '[REQ-001][NFR-002] Parse BOM/CRLF CSV', passed: true, skipped: false },
        { id: 'CLI-002', name: '[REQ-002] Dirty rows return exit 2', passed: true, skipped: false },
        { id: 'CLI-003', name: '[REQ-001][NFR-001] 100k streaming CSV', passed: true, skipped: false },
      ],
    },
    review: { verdict: 'pass', issues: [], blockingCodeDefects: [], blockingVerificationGaps: [] },
  }];
  const tasks = [{ id: 'TASK-001', requirementIds: ['REQ-001', 'REQ-002'], writePaths: ['src/cli.mjs', 'tests/cli.test.mjs'] }];
  const baseRtm = buildRtmMatrix({
    spec,
    tasks,
    candidateFiles: [{ path: 'src/cli.mjs', content: '' }, { path: 'tests/cli.test.mjs', content: '' }],
    testPlan,
    attempts,
    candidateCommit: 'abc123',
    sourceHash: 'hash123',
    review: attempts[0].review,
  });
  const rtm = appendNfrRowsToRtm(baseRtm, {
    spec,
    testPlan,
    stackProfile: cliProfile,
    attempts,
    candidateCommit: 'abc123',
    sourceHash: 'hash123',
  });
  assert.deepEqual(rtm.summary.missingMatrixIds, []);
  assert.deepEqual(rtm.summary.untestedReqIds, []);
  const report = buildIntegrationTestReport({
    spec,
    appProfile: cliProfile,
    attempts,
    testPlan,
    rtm,
    candidateCommit: 'abc123',
    sourceHash: 'hash123',
    releaseVerification: {
      status: 'checks_passed',
      candidateCommit: 'abc123',
      sourceHash: 'hash123',
      sourceUnchanged: true,
      terminationConfirmed: true,
      coldStart: { passed: true, skipped: false, terminationConfirmed: true },
      contractSuite: attempts[0].contract,
      http: attempts[0].http,
      browserSuite: attempts[0].browser,
    },
  });
  assert.equal(report.exitCriteria.p0_verified, true);
  assert.equal(report.overallPassed, true);
});

test('web-protocol forwards Idempotency-Key while stripping credentials and supports 5000-row CSV responses up to 2 MiB', () => {
  const headers = filterWebRequestHeaders({
    'Content-Type': 'application/json',
    'Idempotency-Key': 'ledger-key-001',
    'X-Request-Id': 'req-42',
    Authorization: 'Bearer secret',
    Cookie: 'platform=secret; app_session=ok',
  });
  assert.deepEqual(headers, {
    'content-type': 'application/json',
    'idempotency-key': 'ledger-key-001',
    'x-request-id': 'req-42',
    cookie: 'app_session=ok',
  });
  const csvBody = Buffer.from('id,sku,amount\n' + '1,SKU-1,100\n'.repeat(50_000), 'utf8');
  assert.ok(csvBody.length > 256 * 1024 && csvBody.length < MAX_WEB_RESPONSE_BODY);
  const decoded = decodeWebResponse({
    status: 200,
    headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="ledger.csv"' },
    bodyBase64: csvBody.toString('base64'),
  });
  assert.equal(decoded.body.length, csvBody.length);
  assert.equal(decoded.headers['content-disposition'], 'attachment; filename="ledger.csv"');
});
