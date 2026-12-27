import test from 'node:test';
import assert from 'node:assert/strict';
import { resolvePresentationProfile } from '../lib/agentic/spec/presentation-spec.mjs';
import { presentationFindings } from '../lib/agentic/spec/presentation-guards.mjs';
import { compileStagePlan } from '../lib/agentic/workflow/stage-plan.mjs';
import { resolveProjectProfile } from '../lib/stacks/registry.mjs';
import { buildRealDesignChecklist, runDesignReviewGate, appendNfrRowsToRtm } from '../lib/agentic/design-review.mjs';
import { buildRtmMatrix, buildIntegrationTestReport } from '../lib/agentic/reports/rtm.mjs';
import { decodeWebResponse, filterWebRequestHeaders, MAX_WEB_RESPONSE_BODY, WEB_CSP } from '../lib/runtime/web-protocol.mjs';
import { DEFAULT_QUEUE_LIMIT, MAX_QUEUE_LIMIT, startWebRuntime } from '../lib/runtime/web-runtime.mjs';
import { freezeBusinessContract, validateBusinessContract } from '../lib/agentic/acceptance/http-business-contract.mjs';
import { runHttpProcessVerification } from '../lib/agentic/acceptance/http-process.mjs';
import { startNativeHttpRuntime } from '../lib/runtime/native-http-runtime.mjs';
import { buildDesignReviewMessages } from '../lib/agentic/prompts/design-review.mjs';
import { executeMultiStackSelfCheck } from '../lib/agentic/coder/multi-stack-self-check.mjs';
import { runCodingStageLoop } from '../lib/agentic/coder/stage-loop.mjs';
import { installWebShell, validateWebDeliverySources } from '../lib/runtime/web-delivery.mjs';
import { readProjectFiles } from '../lib/runtime/project-files.mjs';
import { computeSourceHash } from '../lib/agentic/coder/workspace.mjs';
import { testInventory } from '../lib/agentic/test-inventory.mjs';
import { stageQuestionSources, groundedAnswer } from '../lib/agentic/review/stage-question.mjs';
import { reviewStageDiff } from '../lib/agentic/review/stage-diff-review.mjs';
import { validateHttpTestSemantics } from '../lib/agentic/acceptance/http-ast-guard.mjs';
import { runPostMergeContractCheck } from '../lib/agentic/coder/contract-check.mjs';
import { fixtureSource } from '../lib/agentic/acceptance/playwright-native.mjs';
import { suiteWindow } from '../lib/agentic/acceptance/lifecycle.mjs';
import { rewindCheckpoint } from '../lib/agentic/delivery/checkpoint.mjs';
import { ACCEPTANCE_POLICY_HASH } from '../lib/agentic/acceptance/validation.mjs';
import { STAGE_LIMITS } from '../lib/core/stage-policy.mjs';
import { AGENTIC_BUDGET } from '../lib/agentic/nodes/context.mjs';
import { TEST_RUNNER_SOURCE } from '../lib/agentic/acceptance/harness-source.mjs';
import { runProcess } from '../lib/runtime/managed-process.mjs';
import { buildAcceptanceTestSystemPrompt } from '../lib/agentic/prompts/acceptance.mjs';
import { evaluateItemEvidenceSupport } from '../lib/agentic/evidence-grounding.mjs';
import { browserModule } from '../lib/agentic/acceptance/playwright-source.mjs';
import { buildReviewSystemPrompt } from '../lib/agentic/prompts/review.mjs';
import { validateTaskDagStructure } from '../lib/agentic/planning.mjs';
import { runRepoVerifyCommand } from '../lib/agentic/brownfield.mjs';
import { cacheName, includeSource } from '../lib/runtime/git-snapshot.mjs';
import { validateSupplementScript } from '../lib/agentic/workflow/supplement-test.mjs';
import { createHash } from 'node:crypto';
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

test('web-runtime defaults queueLimit to unlimited and still rejects invalid non-positive queueLimit', async () => {
  assert.equal(DEFAULT_QUEUE_LIMIT, Infinity);
  assert.equal(MAX_QUEUE_LIMIT, Infinity);
  const absWs = path.resolve(os.tmpdir(), 'tf-queue-limit-check');
  await assert.rejects(
    startWebRuntime({ workspace: absWs, executable: process.execPath, queueLimit: 0 }),
    { code: 'invalid_budget' },
  );
  await assert.rejects(
    startWebRuntime({ workspace: absWs, executable: process.execPath, queueLimit: -1 }),
    { code: 'invalid_budget' },
  );
});

const MOCK_MCP_BOT_SERVER = [
  "import http from 'node:http';",
  "import { createHmac, timingSafeEqual } from 'node:crypto';",
  "import { readFileSync, writeFileSync, existsSync } from 'node:fs';",
  'const secret = (process.env.WEBHOOK_SECRET || "").trim();',
  'if (!secret) { console.error("WEBHOOK_SECRET required"); process.exit(1); }',
  'const port = Number(process.env.PORT || 3000);',
  'const dbFile = "state.json";',
  'const load = () => existsSync(dbFile) ? JSON.parse(readFileSync(dbFile, "utf8")) : { tickets: [], tokens: {}, deliveries: [] };',
  'const save = d => writeFileSync(dbFile, JSON.stringify(d));',
  'const send = (res, s, o) => { res.writeHead(s, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };',
  'const server = http.createServer((req, res) => {',
  '  if (req.method === "GET" && req.url === "/healthz") return send(res, 200, { ok: true });',
  '  if (req.method === "GET" && req.url === "/tools") return send(res, 200, { tools: [{ name: "list_tickets" }] });',
  '  const chunks = []; let total = 0; let tooBig = false;',
  '  req.on("data", c => { total += c.length; if (total > 1048576) { tooBig = true; req.resume(); } else chunks.push(c); });',
  '  req.on("end", () => {',
  '    if (tooBig) return send(res, 413, { error: "too_large" });',
  '    const raw = Buffer.concat(chunks);',
  '    if (req.method === "POST" && req.url === "/webhook/events") {',
  '      const ts = Number(req.headers["x-webhook-timestamp"]);',
  '      const sig = String(req.headers["x-webhook-signature"] || "");',
  '      if (!Number.isFinite(ts) || Math.abs(Math.floor(Date.now() / 1000) - ts) > 300) return send(res, 401, { error: "expired" });',
  '      const expected = "sha256=" + createHmac("sha256", secret).update(Buffer.concat([Buffer.from(ts + "."), raw])).digest("hex");',
  '      if (sig.length !== expected.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return send(res, 401, { error: "bad_sig" });',
  '      const body = JSON.parse(raw.toString("utf8"));',
  '      const db = load();',
  '      if (!db.deliveries.includes(body.deliveryId)) { db.deliveries.push(body.deliveryId); db.tickets.push({ title: body.title }); save(db); }',
  '      return send(res, 200, { ok: true, deliveryId: body.deliveryId });',
  '    }',
  '    let body; try { body = JSON.parse(raw.toString("utf8")); } catch { return send(res, 400, { error: "bad_json" }); }',
  '    const db = load();',
  '    if (req.method === "POST" && req.url === "/tools/confirmations") {',
  '      const tok = "tok_" + Object.keys(db.tokens).length + "_" + Date.now();',
  '      db.tokens[tok] = { used: false }; save(db);',
  '      return send(res, 200, { confirmationToken: tok, status: "minted" });',
  '    }',
  '    if (req.method === "POST" && req.url === "/tools/call") {',
  '      if (body.tool === "list_tickets") return send(res, 200, { status: "ok", tickets: db.tickets });',
  '      if (body.tool === "create_ticket") {',
  '        const entry = db.tokens[body.confirmationToken];',
  '        if (!entry) return send(res, 403, { error: "invalid_token" });',
  '        if (entry.used) return send(res, 409, { error: "already_used" });',
  '        entry.used = true; db.tickets.push({ title: body.title }); save(db);',
  '        return send(res, 200, { status: "created", title: body.title });',
  '      }',
  '    }',
  '    return send(res, 404, { error: "not_found" });',
  '  });',
  '});',
  'server.listen(port, "127.0.0.1");',
].join('\n');

test('http-process contract and runner support fail-closed ephemeral env, live raw-body HMAC, capture, POST readback, concurrency, 413 size, and real restart', async () => {
  const ws = await mkdtemp(path.join(os.tmpdir(), 'tf-mcp-bot-'));
  try {
    await mkdir(path.join(ws, 'src'), { recursive: true });
    await writeFile(path.join(ws, 'src', 'server.mjs'), MOCK_MCP_BOT_SERVER, 'utf8');

    // Verify fail-closed: starting without syntheticTestEnv or with non-ephemeral secret must fail!
    await assert.rejects(
      startNativeHttpRuntime({ workspace: ws, startCommand: 'node src/server.mjs', healthcheckPath: '/healthz', extraEnv: { WEBHOOK_SECRET: 'leaked-host-secret' }, timeoutMs: 3000 }),
      /提前退出/u,
    );
    await assert.rejects(
      startNativeHttpRuntime({ workspace: ws, startCommand: 'node src/server.mjs', healthcheckPath: '/healthz', syntheticTestEnv: { WEBHOOK_SECRET: 'not-ephemeral' }, timeoutMs: 3000 }),
      /提前退出/u,
    );

    const profile = resolveProjectProfile({ archetypeId: 'bot-mcp', stackId: 'node-mcp-bot', runtimeMode: 'native' });
    const spec = {
      title: 'MCP Bot',
      persistenceRequired: true,
      requirements: [
        { id: 'REQ-001', title: 'Tools & Webhook' },
        { id: 'REQ-002', title: 'Confirm & Restart' },
      ],
      apiRoutes: ['GET /healthz', 'GET /tools', 'POST /tools/confirmations', 'POST /tools/call', 'POST /webhook/events'],
    };
    const testPlan = {
      runtimeEnvKeys: ['WEBHOOK_SECRET'],
      testMatrix: [
        { id: 'TM-001', reqId: 'REQ-001', scenario: 'GET /tools list', inputType: 'positive', viewport: 'api', expectedResult: '200' },
        { id: 'TM-002', reqId: 'REQ-001', scenario: 'POST /webhook/events raw HMAC', inputType: 'positive', viewport: 'api', expectedResult: '200' },
        { id: 'TM-003', reqId: 'REQ-001', scenario: 'POST /webhook/events expired & tampered', inputType: 'security', viewport: 'api', expectedResult: '401' },
        { id: 'TM-004', reqId: 'REQ-001', scenario: 'POST /webhook/events >1 MiB', inputType: 'boundary', viewport: 'api', expectedResult: '413' },
        { id: 'TM-005', reqId: 'REQ-002', scenario: 'POST /tools/confirmations then POST /tools/call concurrent consume', inputType: 'positive', viewport: 'api', expectedResult: '200 and 409' },
        { id: 'TM-006', reqId: 'REQ-002', scenario: 'Restart and replay consumed token', inputType: 'persistence', viewport: 'api', expectedResult: '409 after restart' },
        { id: 'TM-007', reqId: 'REQ-001', scenario: 'Missing WEBHOOK_SECRET fail-closed startup', inputType: 'security', viewport: 'api', expectedResult: 'non-zero exit' },
      ],
    };
    const businessCases = [
      { id: 'BIZ-001', name: 'Discover tools', reqIds: ['REQ-001'], matrixIds: ['TM-001'], method: 'GET', path: '/tools', expectedStatus: 200, expectContains: 'list_tickets', expectNotContainsEnv: ['WEBHOOK_SECRET'] },
      { id: 'BIZ-009', name: 'Fail-closed startup without WEBHOOK_SECRET', reqIds: ['REQ-001'], matrixIds: ['TM-007'], startupFailOmitEnv: ['WEBHOOK_SECRET'] },
      {
        id: 'BIZ-002', name: 'Signed raw-byte webhook', reqIds: ['REQ-001'], matrixIds: ['TM-002'],
        method: 'POST', path: '/webhook/events',
        body: '{\n  "deliveryId":  "del-raw-1",\n  "title":  "webhook-alpha"\n}',
        sign: { algorithm: 'hmac-sha256', secretEnv: 'WEBHOOK_SECRET', signatureHeader: 'X-Webhook-Signature', signaturePrefix: 'sha256=', timestampHeader: 'X-Webhook-Timestamp', timestampFormat: 'unix_seconds', payloadFormat: '{timestamp}.{rawBody}' },
        expectedStatus: 200,
        readback: { method: 'POST', path: '/tools/call', body: { tool: 'list_tickets' }, expectedStatus: 200, expectContains: 'webhook-alpha' },
      },
      {
        id: 'BIZ-003', name: 'Tampered raw body rejected', reqIds: ['REQ-001'], matrixIds: ['TM-003'],
        method: 'POST', path: '/webhook/events', body: '{"deliveryId":"del-tamp","title":"bad"}',
        sign: { algorithm: 'hmac-sha256', secretEnv: 'WEBHOOK_SECRET', signatureHeader: 'X-Webhook-Signature', signaturePrefix: 'sha256=', timestampHeader: 'X-Webhook-Timestamp', timestampFormat: 'unix_seconds', payloadFormat: '{timestamp}.{rawBody}', tamperBody: true },
        expectedStatus: 401,
      },
      {
        id: 'BIZ-004', name: 'Expired timestamp rejected', reqIds: ['REQ-001'], matrixIds: ['TM-003'],
        method: 'POST', path: '/webhook/events', body: '{"deliveryId":"del-old","title":"old"}',
        sign: { algorithm: 'hmac-sha256', secretEnv: 'WEBHOOK_SECRET', signatureHeader: 'X-Webhook-Signature', signaturePrefix: 'sha256=', timestampHeader: 'X-Webhook-Timestamp', timestampFormat: 'unix_seconds', timestampOffsetSec: -350, payloadFormat: '{timestamp}.{rawBody}' },
        expectedStatus: 401,
      },
      {
        id: 'BIZ-005', name: 'Oversized body 413', reqIds: ['REQ-001'], matrixIds: ['TM-004'],
        method: 'POST', path: '/webhook/events', bodySizeBytes: 1048577, expectedStatus: 413,
      },
      {
        id: 'BIZ-006', name: 'Mint confirmation token', reqIds: ['REQ-002'], matrixIds: ['TM-005'],
        method: 'POST', path: '/tools/confirmations', body: { op: 'create_ticket' },
        expectedStatus: 200, expectContains: 'minted', capture: { confirmToken: 'confirmationToken' },
      },
      {
        id: 'BIZ-007', name: 'Concurrent write consume', reqIds: ['REQ-002'], matrixIds: ['TM-005'],
        method: 'POST', path: '/tools/call', body: { tool: 'create_ticket', confirmationToken: '{{confirmToken}}', title: 'confirmed-beta' },
        concurrency: 4, conflictStatus: 409, expectedStatus: 200,
        readback: { method: 'POST', path: '/tools/call', body: { tool: 'list_tickets' }, expectedStatus: 200, expectContains: 'confirmed-beta' },
      },
      {
        id: 'BIZ-008', name: 'Replay consumed token after restart', reqIds: ['REQ-002'], matrixIds: ['TM-006'],
        restartBefore: true, method: 'POST', path: '/tools/call',
        body: { tool: 'create_ticket', confirmationToken: '{{confirmToken}}', title: 'confirmed-beta' },
        expectedStatus: 409,
      },
    ];
    const contract = freezeBusinessContract({ spec, testPlan, businessCases, healthPath: '/healthz' });
    assert.equal(validateBusinessContract(contract), null);
    assert.deepEqual(contract.runtimeEnvKeys, ['WEBHOOK_SECRET']);
    const result = await runHttpProcessVerification({ workspace: ws, stackProfile: profile, contract });
    assert.equal(result.ok, true, JSON.stringify(result.failures));
    assert.equal(result.businessVerified, 9);
    assert.equal(result.terminationConfirmed, true);
    const failStartup = result.cases.find(c => c.id === 'BIZ-009');
    assert.equal(failStartup.observations.startupFailExitCode, 1);
    const concurrentCase = result.cases.find(c => c.id === 'BIZ-007');
    assert.equal(concurrentCase.observations.concurrentWrites, 4);
    const actionSteps = concurrentCase.requestLog.filter(s => s.phase === 'action');
    assert.equal(actionSteps.filter(s => s.status === 200).length, 1);
    assert.equal(actionSteps.filter(s => s.status === 409).length, 3);
    const restartCase = result.cases.find(c => c.id === 'BIZ-008');
    assert.equal(restartCase.observations.restartReads, 1);
  } finally {
    await rm(ws, { recursive: true, force: true });
  }
});

test('http-business-contract allows concurrency up to 32, rejects un-captured template vars, and diagnoses invalid cases without leaking secrets', () => {
  const spec = {
    title: 'Bot', persistenceRequired: false,
    requirements: [{ id: 'REQ-001', title: 'Tool' }],
    apiRoutes: ['GET /tools', 'POST /tools/call'],
  };
  const badVarContract = freezeBusinessContract({
    spec, testPlan: { testMatrix: [{ id: 'TM-001', reqId: 'REQ-001', scenario: 'POST /tools/call', inputType: 'positive', viewport: 'api', expectedResult: '200' }] },
    businessCases: [{ id: 'BIZ-1', name: 'Uncaptured ref', reqIds: ['REQ-001'], matrixIds: ['TM-001'], method: 'POST', path: '/tools/call', readOnly: true, body: { confirmationToken: '{{missingVar}}' }, expectedStatus: 200, expectContains: 'ok', concurrency: 20 }],
  });
  assert.match(validateBusinessContract(badVarContract), /\{\{missingVar\}\}/u);
  const badHeaderContract = freezeBusinessContract({
    spec, testPlan: { testMatrix: [{ id: 'TM-001', reqId: 'REQ-001', scenario: 'GET /tools', inputType: 'positive', viewport: 'api', expectedResult: '200' }] },
    businessCases: [{ id: 'BIZ-99', name: 'Bad header', reqIds: ['REQ-001'], matrixIds: ['TM-001'], method: 'GET', path: '/tools', headers: { Cookie: 'super-secret-cookie' }, expectedStatus: 200, expectContains: 'ok' }],
  });
  const badMsg = validateBusinessContract(badHeaderContract);
  assert.match(badMsg, /BIZ-99/u);
  assert.doesNotMatch(badMsg, /super-secret-cookie/u);
  const jsonPathCapture = freezeBusinessContract({
    spec, testPlan: { testMatrix: [{ id: 'TM-001', reqId: 'REQ-001', scenario: 'POST /tools/call', inputType: 'positive', viewport: 'api', expectedResult: '200' }] },
    businessCases: [{ id: 'BIZ-1', name: 'JSONPath capture', reqIds: ['REQ-001'], matrixIds: ['TM-001'], method: 'POST', path: '/tools/call', body: { op: 'mint' }, expectedStatus: 200, expectContains: 'ok', capture: { tok: '$.data.confirmationToken' } }],
  });
  assert.equal(validateBusinessContract(jsonPathCapture), null);
  assert.equal(jsonPathCapture.businessCases[0].capture.tok, 'data.confirmationToken');
});

test('native coding retries cleanly when delivery content safety rejects a hardcoded host path instead of crashing', async t => {
  const ws = await mkdtemp(path.join(os.tmpdir(), 'tf-native-safe-'));
  t.after(() => rm(ws, { recursive: true, force: true }));
  await installWebShell({ workspace: ws });
  const goodApp = { path: 'src/app.mjs', content: 'export async function createApp(){return {async handle(){return {status:200,body:"ok"}}}}\n' };
  const badTest = { path: 'tests/db.test.mjs', content: '// fixture path /tmp/demo.sqlite\nexport const ok = true;\n' };
  const goodTest = { path: 'tests/db.test.mjs', content: 'import os from "node:os";\nexport const ok = Boolean(os.tmpdir());\n' };
  const ctx = {
    workspace: ws, combinedSignal: new AbortController().signal, rawLlm: { nativeAgent: true },
    turns: 0, maxTurns: 3, toolLog: [], onProgress() {}, requirements: 'demo', attempt: 1,
    async wrappedChat(opts) {
      if (this.turns === 1) return { changes: [goodApp, badTest], toolCalls: [], content: 'first try' };
      const feedback = opts.messages.at(-1).content;
      assert.match(feedback, /tests\/db\.test\.mjs/u);
      assert.doesNotMatch(feedback, /\/tmp\/demo\.sqlite/u);
      return { changes: [goodApp, goodTest], toolCalls: [], content: 'fixed' };
    },
    async executeSelfCheck() {
      const files = await readProjectFiles(ws);
      this.lastSelfCheckHash = computeSourceHash(files);
      this.lastSelfCheckPassed = true;
      return { ok: true };
    },
  };
  const outcome = await runCodingStageLoop(ctx, { stageMaxTurns: 3, requireFullSelfCheck: true });
  assert.equal(outcome.ok, true, outcome.error);
  assert.equal(ctx.turns, 2);
});

test('testInventory dynamic template test names produce null entries safely handled by stage verification and acceptance tag collection', async () => {
  const code = [
    "import test from 'node:test';",
    "import assert from 'node:assert/strict';",
    'const suffix = "A";',
    'test(`[REQ-001][TM-001] dynamic ${suffix}`, () => { assert.ok(true); });',
    'test("[REQ-002][TM-002] static", () => { assert.ok(true); });',
  ].join('\n');
  const inv = testInventory(code);
  assert.ok(inv.names.includes(null));
  assert.ok(inv.names.includes('[REQ-002][TM-002] static'));
  assert.deepEqual(inv.tags, ['[REQ-002]', '[TM-002]']);
});

test('validateWebDeliverySources allows standard JS sanitization regexes while still rejecting real Windows UNC, drive, and POSIX host paths', () => {
  const safeApp = {
    path: 'src/app.mjs',
    content: [
      'export async function createApp() {',
      '  const badPath = /[\\\\/\\0]/;',
      '  const badHeader = /[\\\\\\r\\n]/;',
      '  const badEsc = /\\\\|\\//;',
      '  return { async handle(req) { return { status: badPath.test(req.path) || badHeader.test("") || badEsc.test("") ? 400 : 200, headers: {}, body: "ok" }; } };',
      '}',
    ].join('\n'),
  };
  assert.equal(validateWebDeliverySources([safeApp]).length, 1);
  for (const bad of [
    String.raw`\\a\share`, String.raw`\\server\共享`,
    'const p = "C:\\\\Users\\\\alice\\\\db.sqlite";',
    'const u = "\\\\\\\\fileserver\\\\share\\\\secret.txt";',
    'const x = "/Users/alice/app.sqlite";',
    'const y = "/tmp/leaked.db";',
  ]) {
    assert.throws(
      () => validateWebDeliverySources([{ path: 'src/app.mjs', content: `${safeApp.content}\n${bad}\n` }]),
      /疑似宿主路径/u,
    );
  }
});

test('stageQuestionSources exposes downstream integration task ownership so supervisor answers wiring questions without pausing for user', () => {
  const plan = {
    stages: [
      { index: 0, id: 'V0', contract: 'base' },
      { index: 1, id: 'V1', contract: 'purchases and transfers' },
    ],
    tasks: [
      { id: 'TASK-001', title: 'Base', stageIndex: 0, dependsOn: [], writePaths: ['src/app.mjs'], acceptance: ['base ok'], owner: '开发01' },
      { id: 'TASK-002', title: 'Purchases', stageIndex: 1, dependsOn: ['TASK-001'], writePaths: ['src/purchases.mjs'], acceptance: ['purchases ok'], owner: '开发01' },
      { id: 'TASK-004', title: 'V1 Integration', stageIndex: 1, dependsOn: ['TASK-001', 'TASK-002'], writePaths: ['src/app.mjs', 'public/app.js'], acceptance: ['wires routes'], owner: '开发02' },
    ],
  };
  const sources = stageQuestionSources(plan, plan.tasks[1]);
  const scopeSource = sources.find(s => s.id === 'TASK-004-scope');
  assert.ok(scopeSource, 'Expected downstream TASK-004-scope source');
  assert.match(scopeSource.text, /src\/app\.mjs/u);
  const grounded = groundedAnswer(sources, { needsUser: false, sourceId: 'TASK-004-scope' });
  assert.equal(grounded.sourceId, 'TASK-004-scope');
});

test('reviewStageDiff switches to recheck mode and downgrades moving-goalpost new nitpicks to advisories on intermediate stage retry', async () => {
  const ctx = {
    spec: { requirements: [{ id: 'R1', title: 'Double blind' }] },
    taskPlan: {
      stages: [{ id: 'V1', index: 1, goal: 'Blinding', contract: 'blind', acceptance: ['no leak'], requirementIds: ['R1'], taskIds: ['T1'] }],
      tasks: [{ id: 'T1', writePaths: ['src/access.mjs'] }],
    },
  };
  const job1 = {
    stage: ctx.taskPlan.stages[0], previousFiles: [],
    base: { commit: '1'.repeat(40), digest: 'a'.repeat(64), files: [{ path: 'src/access.mjs', content: 'export const blind = s => s;\n' }] },
    signal: AbortSignal.timeout(5000),
  };
  const res1 = await reviewStageDiff(ctx, job1, {
    reviewer: () => ({ async chat() { return { content: JSON.stringify({ verdict: 'fail', summary: 'D1', blockingDefects: [{ key: 'BLIND_NFKC', title: 'missing NFKC', detail: 'fix nfkc', paths: ['src/access.mjs'], requirementIds: ['R1'] }], advisories: [] }) }; } }),
  });
  assert.equal(res1.ok, false);

  // On V1.1 (new commit), original BLIND_NFKC is fixed, reviewer invents a brand-new edge nitpick -> downgraded to advisory so stage promotes!
  const job2 = { ...job1, base: { commit: '2'.repeat(40), digest: 'b'.repeat(64), files: [{ path: 'src/access.mjs', content: 'export const blind = s => s.normalize("NFKC");\n' }] } };
  let sawRecheckPrompt = false;
  const res2 = await reviewStageDiff(ctx, job2, {
    reviewer: () => ({
      async chat({ messages }) {
        sawRecheckPrompt = /复查模式/u.test(messages[0].content) && /BLIND_NFKC/u.test(messages[1].content);
        return { content: JSON.stringify({ verdict: 'fail', summary: 'new nitpick', blockingDefects: [{ key: 'BLIND_FREE_TEXT_SPACES', title: 'unlisted path with spaces', detail: 'rare prose case', paths: ['src/access.mjs'], requirementIds: ['R1'] }], advisories: [] }) };
      },
    }),
  });
  assert.equal(sawRecheckPrompt, true);
  assert.equal(res2.ok, true);
  assert.equal(res2.diffReview.advisories.length, 1);
  assert.match(res2.diffReview.advisories[0].title, /转交终审/u);
});

test('http-ast-guard allows defensive helper parameter guards without treating them as valid assertions or forbidding the script', () => {
  const validWithHelperGuard = [
    "import test from 'node:test';",
    "import assert from 'node:assert/strict';",
    "import { requestJson } from './harness.mjs';",
    'async function apiWrite(method, path, body) {',
    '  assert.notEqual(method, "GET");',
    '  assert.notEqual(method, "HEAD");',
    '  const res = await requestJson(path, { method, body });',
    '  assert.equal(res.status, 201);',
    '  return res;',
    '}',
    'test("[REQ-001] create item", async () => { await apiWrite("POST", "/api/items", { name: "A" }); });',
  ].join('\n');
  assert.deepEqual(validateHttpTestSemantics(validWithHelperGuard), { ok: true, errors: [] });

  // Cheat attempt: helper only guards param and never asserts response -> STILL rejected!
  const cheatHelperOnly = [
    "import test from 'node:test';",
    "import assert from 'node:assert/strict';",
    "import { requestJson } from './harness.mjs';",
    'async function cheat(method) { assert.notEqual(method, "GET"); await requestJson("/api/items"); }',
    'test("[REQ-001] fake", async () => { await cheat("POST"); });',
  ].join('\n');
  assert.equal(validateHttpTestSemantics(cheatHelperOnly).ok, false);

  // Direct constant assertion inside test body -> STILL rejected!
  const directConstant = [
    "import test from 'node:test';",
    "import assert from 'node:assert/strict';",
    "import { requestJson } from './harness.mjs';",
    'test("[REQ-001] const", async () => { await requestJson("/api/items"); assert.equal(1, 1); });',
  ].join('\n');
  assert.equal(validateHttpTestSemantics(directConstant).ok, false);
});

test('runPostMergeContractCheck recognizes serviceWorker.register, Web Workers, and importScripts while still flagging unwired scripts', () => {
  const wired = runPostMergeContractCheck({
    files: [
      { path: 'public/index.html', content: '<!doctype html><script type="module" src="/app.js"></script>' },
      { path: 'public/app.js', content: 'import { initOffline } from "./persistence.js"; initOffline(); new Worker("/calc-worker.js");' },
      { path: 'public/persistence.js', content: 'export function initOffline() { navigator.serviceWorker?.register("/sw.js"); }' },
      { path: 'public/sw.js', content: 'importScripts("/sw-helper.js"); self.addEventListener("fetch", () => {});' },
      { path: 'public/sw-helper.js', content: 'self.__helperReady = true;' },
      { path: 'public/calc-worker.js', content: 'self.onmessage = () => {};' },
    ],
  });
  assert.equal(wired.ok, true, JSON.stringify(wired.issues));

  const unwired = runPostMergeContractCheck({
    files: [
      { path: 'public/index.html', content: '<!doctype html><script type="module" src="/app.js"></script>' },
      { path: 'public/app.js', content: 'console.log("ok");' },
      { path: 'public/orphan.js', content: 'export const unused = 1;' },
    ],
  });
  assert.equal(unwired.ok, false);
  assert.ok(unwired.issues.some(i => i.code === 'unwired_frontend_asset' && i.file === 'public/orphan.js'));
});

test('WEB_CSP allows same-origin blob: in connect-src for client-side JSON/CSV exports while keeping strict script/object/origin controls', () => {
  assert.match(WEB_CSP, /connect-src 'self' blob:/u);
  assert.match(WEB_CSP, /script-src 'self'/u);
  assert.match(WEB_CSP, /object-src 'none'/u);
  assert.doesNotMatch(WEB_CSP, /unsafe-inline|unsafe-eval|https:/u);
});

test('Playwright fixture suppresses ERR_INTERNET_DISCONNECTED only during simulated setOffline windows and suiteWindow scales safely', () => {
  assert.match(fixtureSource, /context\.setOffline = async value/u);
  assert.match(fixtureSource, /simulatedOffline \|\| Date\.now\(\) <= offlineWindowUntil/u);
  assert.match(fixtureSource, /ERR_INTERNET_DISCONNECTED/u);
  assert.equal(suiteWindow({ http: 1 }), Infinity);
  assert.equal(suiteWindow({ http: 12 }), Infinity);
  assert.equal(suiteWindow({ http: 44, browser: 10, timeoutMs: 5000 }), 5000);
});

test('large-project ceilings are removed by default (unlimited) and rewindCheckpoint(e2e_test) preserves HTTP stage and authoring failures', () => {
  assert.equal(STAGE_LIMITS.tasks, Infinity);
  assert.equal(STAGE_LIMITS.paths, Infinity);
  assert.equal(AGENTIC_BUDGET.timeoutMs, Infinity);
  assert.equal(AGENTIC_BUDGET.maxTotalCalls, Infinity);
  assert.equal(MAX_WEB_RESPONSE_BODY, Infinity);
  assert.equal(MAX_QUEUE_LIMIT, Infinity);

  const files = [{ path: 'src/app.mjs', content: 'export async function createApp(){return{async handle(){return{status:200,headers:{},body:"ok"}}}}\n' }];
  const sourceHash = computeSourceHash(files);
  const httpTestCode = [
    "import test from 'node:test';",
    "import assert from 'node:assert/strict';",
    "import { requestJson } from './harness.mjs';",
    'test("[REQ-001] ok", async () => { const res = await requestJson("/api/health"); assert.equal(res.status, 200); });',
  ].join('\n');
  const httpHash = createHash('sha256').update(httpTestCode).digest('hex');
  const browserTestCode = [
    "import { test, expect } from './fixtures.mjs';",
    'test("[TM-001] page loads", async ({ page }) => { await page.goto("/"); await expect(page.locator("body")).toBeVisible(); });',
  ].join('\n');
  const browserHash = createHash('sha256').update(browserTestCode).digest('hex');
  const candidateCommit = 'a'.repeat(40);
  const execData = {
    candidate: { status: 'completed', candidateCommit, sourceHash, files },
    selfCheck: { ok: true },
    staticAudit: { ok: true },
    stage: {
      nodeId: 'review',
      candidateCommit,
      scripts: {
        httpTestCode, httpHash,
        browserTestCode,
        browserHash,
        browserTitles: ['[TM-001] page loads'],
        applicationFailures: [{ name: 'case-4', stage: 'authoring', message: 'stale CSP error' }],
        pending: ['case-5'],
      },
      execution: {
        http: { ok: true, passed: 1, failed: 0, testedScriptHash: httpHash, testedSourceHash: sourceHash },
        sourceHash, sourceUnchanged: true, terminationConfirmed: true,
        browserSuite: { ok: false, applicationFailures: [{ name: 'case-4', stage: 'authoring', message: 'stale CSP error' }] },
      },
    },
    attemptNumber: 3,
    policyHash: ACCEPTANCE_POLICY_HASH,
    lastCodingDurationMs: 1000,
  };
  const checksum = createHash('sha256').update(JSON.stringify(execData)).digest('hex');
  const cp = { greenfieldSnapshot: { execution: { ...execData, checksum }, attempts: [{ attemptId: 'attempt-3' }] }, priorNodeTraces: {}, priorArtifacts: [] };

  const rewound = rewindCheckpoint(cp, 'e2e_test');
  assert.equal(rewound.greenfieldSnapshot.execution.stage.scripts.applicationFailures.length, 1);
  assert.equal(rewound.greenfieldSnapshot.execution.stage.scripts.httpTestCode, httpTestCode);
});

test('TEST_RUNNER_SOURCE rejects >30s dead-sleep timers from acceptance tests immediately while allowing short timers', async t => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), 'taskflow-dead-sleep-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  await writeFile(path.join(cwd, 'runner.cjs'), TEST_RUNNER_SOURCE);
  await writeFile(path.join(cwd, 'internal.mjs'), [
    'function schedule() { clearTimeout(setTimeout(() => {}, 120_000)); }',
    'export function internal() { schedule(); }',
  ].join('\n'));
  await writeFile(path.join(cwd, 'http.test.mjs'), [
    'import { test } from "node:test";',
    'import { internal } from "./internal.mjs";',
    'test("short timer ok", async () => { internal(); await new Promise(resolve => setTimeout(resolve, 20)); });',
    'test("dead sleep rejected", async () => new Promise(resolve => setTimeout(resolve, 120_000)));',
  ].join('\n'));
  const started = Date.now();
  const res = await runProcess(process.execPath, ['runner.cjs', 'http.test.mjs'], { cwd, timeoutMs: 10_000 });
  const elapsed = Date.now() - started;
  assert.ok(elapsed < 5000, `Expected immediate rejection, took ${elapsed}ms`);
  assert.equal(res.stopReason, null);
  const parsed = JSON.parse(res.stdout);
  assert.equal(parsed.ok, false);
  assert.equal(parsed.passed, 1);
  assert.equal(parsed.failed, 1);
  assert.match(parsed.failures[0].message, /exceeds 30000ms safety guard/u);
  assert.match(buildAcceptanceTestSystemPrompt(), /Never sleep with setTimeout for more than 5 seconds/u);
});

test('verbatim source PRD clauses with piecewise thresholds verify without false self-conflict, >128KiB browser scripts pass, and review >=3 enables convergence', () => {
  const p3Clause = '4. 取消规则边界：距离开始时间 >= 120 分钟可无损取消；< 120 分钟且 > 0 分钟取消时仍允许释放时段，但须标记为“临期取消”并记 1 次违约分；已开始的预订普通成员不可取消（返回 409），仅管理员可强制终止并填写原因。';
  const p4Clause = '1. 管理员可配置审批流模板：支持条件分支（例如金额 < 5000 元只走部门主管，>= 5000 元必须额外经过财务总监）';
  const p3Check = evaluateItemEvidenceSupport({
    item: { id: 'PRD-005', title: p3Clause.slice(0, 48), requirement: p3Clause },
    citedSegments: [{ id: 'SRC-01', text: p3Clause }],
  });
  assert.equal(p3Check.verified, true);
  assert.equal(p3Check.status, 'verified');
  const p4Check = evaluateItemEvidenceSupport({
    item: { id: 'PRD-002', title: p4Clause.slice(0, 32), requirement: p4Clause },
    citedSegments: [{ id: 'SRC-01', text: p4Clause }],
  });
  assert.equal(p4Check.verified, true);
  // Contradictory title MUST still fail closed even when body quotes source verbatim
  const badTitleCheck = evaluateItemEvidenceSupport({
    item: { id: 'PRD-X', title: '允许未登录用户随意删除全部数据', requirement: p3Clause },
    citedSegments: [{ id: 'SRC-01', text: p3Clause }],
  });
  assert.equal(badTitleCheck.verified, false);

  // >128 KiB Playwright module passes by default while explicit maxBytes still rejects
  const bigPw = 'import { test, expect } from "./fixtures.mjs";\n'
    + 'test("[TM-001] big", async ({ page }) => { const pad = "' + 'a'.repeat(140_000) + '"; await expect(page.locator("body")).toBeVisible(); void pad; });\n';
  assert.ok(Buffer.byteLength(bigPw) > 128 * 1024);
  assert.ok(browserModule(bigPw).statements.length === 1);
  assert.throws(() => browserModule(bigPw, { maxBytes: 128 * 1024 }), /128 KiB/u);

  // Review convergence mode activates only on attempt >= 3 with green tests
  assert.doesNotMatch(buildReviewSystemPrompt(null, { attempt: 1, allTestsPassed: true }), /RECHECK CONVERGENCE MODE/u);
  assert.doesNotMatch(buildReviewSystemPrompt(null, { attempt: 3, allTestsPassed: false }), /RECHECK CONVERGENCE MODE/u);
  assert.match(buildReviewSystemPrompt(null, { attempt: 3, allTestsPassed: true }), /RECHECK CONVERGENCE MODE/u);
  assert.match(buildReviewSystemPrompt(null, {}), /serviceWorkers: "block"/u);

  // validateTaskDagStructure honors Infinity maxWritePathsPerTask instead of falling back to 3
  const bigTask = { id: 'TASK-001', requirementIds: ['REQ-001'], writePaths: ['src/a.mjs', 'src/b.mjs', 'src/c.mjs', 'src/d.mjs', 'src/e.mjs'], dependsOn: [] };
  const unlim = validateTaskDagStructure({ rawTasks: [bigTask], tasks: [bigTask], spec: { requirements: [{ id: 'REQ-001' }] }, maxWritePathsPerTask: Infinity });
  assert.equal(unlim.ok, true);
  assert.equal(unlim.maxWritePathsPerTask, Infinity);
  const capped = validateTaskDagStructure({ rawTasks: [bigTask], tasks: [bigTask], spec: { requirements: [{ id: 'REQ-001' }] }, maxWritePathsPerTask: 3 });
  assert.equal(capped.ok, false);
  assert.deepEqual(capped.oversizedTaskIds, ['TASK-001']);
});

test('runRepoVerifyCommand handles Infinity timeout without ERR_OUT_OF_RANGE and review/acceptance prompts document IME & distant wall-clock boundaries', async () => {
  const ws = await mkdtemp(path.join(os.tmpdir(), 'tf-bf-inf-timeout-'));
  try {
    await mkdir(path.join(ws, 'tests'), { recursive: true });
    await writeFile(path.join(ws, 'tests', 'ok.test.mjs'), 'import test from "node:test"; import assert from "node:assert/strict"; test("ok", () => assert.equal(1 + 1, 2));\n', 'utf8');
    const res = await runRepoVerifyCommand(ws, 'node --test tests/ok.test.mjs', { timeoutMs: Infinity });
    assert.equal(res.ok, true, res.stderr || res.stdout);
    assert.equal(res.errorCode, null);
  } finally {
    await rm(ws, { recursive: true, force: true });
  }
  const revPrompt = buildReviewSystemPrompt(null, {});
  assert.match(revPrompt, /no OS-native CJK\/Pinyin IME engine/u);
  assert.match(revPrompt, /distant server-seeded deadline windows/u);
  const accPrompt = buildAcceptanceTestSystemPrompt();
  assert.match(accPrompt, /distant|far in the future/u);

  // Node 22 node-compile-cache directory must be treated as ignorable runtime cache, not out-of-scope agent change
  assert.equal(cacheName.test('node-compile-cache'), true);
  assert.equal(includeSource('node-compile-cache/v22.21.0-x64/abc123'), false);
  assert.equal(includeSource('src/domain/money.mjs'), true);

  // Brownfield supplement test script allows >24 KiB by default while enforcing explicit maxBytes and security checks
  const bigSup = 'import test from "node:test";\n' + '// ' + 'x'.repeat(30_000) + '\ntest("ok", () => {});\n';
  assert.doesNotThrow(() => validateSupplementScript('node', bigSup));
  assert.throws(() => validateSupplementScript('node', bigSup, { maxBytes: 24576 }), /24576/u);
  assert.throws(() => validateSupplementScript('node', 'import { exec } from "node:child_process";'), /危险操作/u);
});

test('regression startup cannot cover orders', () => {
  const contract = freezeBusinessContract({
    spec: { requirements: [{ id: 'REQ-001' }], apiRoutes: ['POST /orders'] },
    testPlan: { testMatrix: [{ id: 'TM-001', reqId: 'REQ-001', scenario: 'POST /orders', expectedResult: '201' }] },
    businessCases: [{ id: 'BIZ-1', name: 'startup', reqIds: ['REQ-001'], matrixIds: ['TM-001'], startupFailOmitEnv: ['API_SECRET'] }],
  });
  assert.match(validateBusinessContract(contract), /startupFailOmitEnv/u);
});

test('regression concurrent winners and conflicts', async () => {
  const { runConcurrentAction } = await import('../lib/agentic/acceptance/http-business-runner.mjs');
  for (const [status, body] of [[200, 'missing'], [200, 'ok secret'], [409, 'secret'], [409, 'blocked']]) {
    const replies = [{ status: 200, body: 'ok' }, { status, body }, { status, body: 'ok' }];
    const item = { concurrency: 3, expectedStatus: 200, conflictStatus: status === 409 ? 409 : null,
      expectContains: 'ok', expectNotContains: 'blocked', expectNotContainsEnv: ['KEY'] };
    const result = await runConcurrentAction({ request: () => replies.shift() }, item, { method: 'GET', path: '/' }, [], {}, {}, { KEY: 'secret' });
    assert.equal(result.ok, false);
  }
});

test('regression outer prohibition', () => {
  const source = '用户可以删除历史订单的草稿。';
  const item = { requirement: source, title: '用户可以删除历史订单' };
  assert.equal(evaluateItemEvidenceSupport({ item, citedSegments: [{ id: 'S', text: source }] }).verified, false);
  for (const [text, requirement] of [['系统禁止 用户删除历史订单。', '用户删除历史订单'], ['禁止以下操作：“删除全部记录”。', '删除全部记录']]) {
    assert.equal(evaluateItemEvidenceSupport({ item: { requirement }, citedSegments: [{ id: 'S', text }] }).verified, false);
  }
});

test('regression finite env ceilings', async t => {
  const { allocateCodingBudget, reserveModelInput } = await import('../lib/agentic/nodes/context.mjs');
  for (const [key, value] of Object.entries({ TASKFLOW_MAX_INPUT_TOKENS: '500000', TASKFLOW_DELIVERY_TIMEOUT_MS: '600000' })) {
    const old = process.env[key];
    t.after(() => { if (old == null) delete process.env[key]; else process.env[key] = old; });
    process.env[key] = value;
  }
  const timer = setTimeout(() => {}, 600000);
  t.after(() => clearTimeout(timer));
  const ctx = { timer, startedAt: Date.now(), budgetOverrides: {}, limits: { timeoutMs: 600000, maxTotalInputTokens: 500000 } };
  const coding = allocateCodingBudget(ctx, 4);
  assert.ok(coding.timeoutMs <= 600000);
  assert.equal(ctx.timer, timer);
  assert.equal(ctx.limits.timeoutMs, 600000);
  assert.equal(ctx.limits.maxTotalInputTokens, 500000);
  ctx.contextTelemetry = { reserveInputBudget: (_, cap) => cap };
  assert.equal(reserveModelInput(ctx, { messages: [] }).reservation, 500000);
});

test('regression outer rework ABA', async () => {
  const { reworkStalled } = await import('../lib/agentic/delivery.mjs');
  const history = [];
  const check = key => reworkStalled({ lastCoding: { status: 'completed', sourceHash: key },
    lastAcceptance: { routing: 'rework_code', review: { blockingCodeDefects: [{ key }] } } }, history);
  assert.deepEqual(['A', 'B', 'A'].map(check), [false, false, true]);
  assert.equal(check('A'), true);
});

test('regression inner verification ABA', async () => {
  const { verificationWindow } = await import('../lib/agentic/acceptance/e2e-resume.mjs');
  const policy = verificationWindow({ maxTestRounds: Infinity });
  const rounds = [];
  for (const key of ['A', 'B', 'A']) {
    rounds.push({ review: { blockingVerificationGaps: [{ key }] }, execution: { http: { ok: false } } });
    policy.evaluate(rounds);
    assert.equal(policy.stalled, rounds.length === 3);
  }
});

test('regression startup spawn and signal', async () => {
  const { probeNativeStartupExit } = await import('../lib/runtime/native-http-runtime.mjs');
  const { validStartupFailure } = await import('../lib/agentic/acceptance/http-process.mjs');
  const probe = await probeNativeStartupExit({ workspace: path.join(os.tmpdir(), 'absent-' + Date.now()), startCommand: 'node src/server.mjs' });
  assert.match(probe.spawnError, /ENOENT/u);
  assert.equal(validStartupFailure(probe), false);
  assert.equal(validStartupFailure({ exited: true, code: null, signal: 'SIGTERM', stderr: 'error' }), false);
  assert.equal(validStartupFailure({ exited: true, code: 1, stderr: ' ' }), false);
});

test('regression trivial milestone plans', async () => {
  const { hasCompletedAllMilestones } = await import('../lib/agentic/workflow/brownfield-nodes.mjs');
  for (const tasks of [[], [{ id: 'T1' }]]) {
    assert.equal(hasCompletedAllMilestones({ autoMilestone: { enabled: true }, taskPlan: { tasks }, milestones: [{ status: 'completed' }] }), false);
  }
});
