import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { startServer } from '../server.mjs';
import { startWebRuntime } from '../lib/runtime/web-runtime.mjs';
import { buildDeliverySummary } from '../lib/agentic/reports/summary.mjs';
import { buildIntegrationTestReport } from '../lib/agentic/reports/rtm.mjs';
import { buildReleaseReceipt } from '../lib/agentic/reports/projector.mjs';
import { buildRunFactLedger } from '../lib/agentic/fact-store.mjs';
import { currentTests } from '../lib/agentic/reports/test-results.mjs';
import { formatArchiveVerificationFailure } from '../lib/agentic/delivery/archive.mjs';
import { isDelivered } from '../lib/project-space/common.mjs';
import { gateSummary } from '../lib/project-space/evidence.mjs';
import { evaluateRuntimeProof, resolveRuntimeProofPolicy } from '../lib/agentic/workflow/runtime-proof.mjs';
import { renderBenchmarkReport, renderTrendSvg } from '../lib/agentic/benchmark-patrol.mjs';
import { buildEvidenceIndexMarkdown, buildReviewReportMarkdown } from '../lib/agentic/acceptance/review.mjs';

test('Fix 1: startWebRuntime validates explicit maxBodyBytes option', async () => {
  const fakeExe = process.execPath;
  for (const invalid of [0, -1, 1.5, Number.NaN, '1024']) {
    await assert.rejects(
      () => startWebRuntime({
        workspace: process.cwd(),
        executable: fakeExe,
        nodeExecutable: fakeExe,
        maxBodyBytes: invalid,
      }),
      { code: 'invalid_budget' },
    );
  }
});

test('Fix 2: CLI and SDK acceptance summaries never claim HTTP 200 or dual-suite verification', () => {
  const cliSummary = buildDeliverySummary({
    title: 'Billing CLI',
    executionMode: 'greenfield',
    appProfile: { archetypeId: 'cli-tool', stackId: 'node-ts-cli' },
    delivery: { sha256: 'a'.repeat(64), bytes: 2048 },
    releaseVerification: {
      status: 'checks_passed',
      appProfile: { archetypeId: 'cli-tool', stackId: 'node-ts-cli' },
      coldStart: { command: 'node src/cli.mjs', skipped: false, passed: true, httpStatus: null, terminationConfirmed: true },
      http: { ok: true, skipped: true, passed: 0, failed: 0, cases: [] },
      browserSuite: { ok: true, skipped: true, passed: 0, failed: 0, cases: [] },
      contractSuite: { engine: 'cli', ok: true, skipped: false, passed: 13, failed: 0, cases: [] },
    },
  });
  const cliGate = cliSummary.gates.find(g => g.id === 'zip_verified');
  assert.equal(cliGate.status, 'passed');
  assert.doesNotMatch(cliGate.detail, /HTTP 200|双套件/u);
  assert.match(cliGate.detail, /cli 13 项通过/u);

  const sdkFailedSummary = buildDeliverySummary({
    title: 'Promo SDK',
    executionMode: 'greenfield',
    appProfile: { archetypeId: 'sdk-library', stackId: 'ts-npm-sdk' },
    releaseVerification: {
      status: 'checks_failed',
      error: 'consumer test failed',
      coldStart: { command: 'npm test', skipped: false, passed: false, httpStatus: null, terminationConfirmed: true },
      contractSuite: { engine: 'package', ok: false, skipped: false, passed: 0, failed: 1, cases: [] },
    },
  });
  const diag = sdkFailedSummary.diagnostics.find(d => d.attribution === 'archive_verification');
  assert.ok(diag);
  assert.doesNotMatch(diag.expected, /HTTP 200|双套件/u);

  const reportWithoutExplicitProfile = buildIntegrationTestReport({
    spec: { title: 'Billing CLI' },
    releaseVerification: {
      status: 'checks_passed',
      appProfile: { archetypeId: 'cli-tool', stackId: 'node-ts-cli' },
      coldStart: { command: 'node src/cli.mjs', skipped: false, passed: true, httpStatus: null, terminationConfirmed: true },
      contractSuite: { engine: 'cli', ok: true, skipped: false, passed: 5, failed: 0, cases: [] },
      terminationConfirmed: true,
      sourceUnchanged: true,
    },
  });
  assert.doesNotMatch(reportWithoutExplicitProfile.layers[3].detail, /HTTP 200|Edge/u);
  assert.match(reportWithoutExplicitProfile.layers[3].detail, /cli 5 项通过/u);
});

test('Fix 3: skipped cold start never records coldStartPassed=true or passing archive test row', () => {
  const skippedRv = {
    status: 'checks_passed',
    coldStart: { command: 'npm start', skipped: true, passed: true, terminationConfirmed: true },
    http: { ok: true, passed: 2, failed: 0, cases: [] },
    browserSuite: { ok: true, passed: 1, failed: 0, cases: [] },
  };
  const receipt = buildReleaseReceipt({
    projectId: 'p1',
    runId: 'r1',
    status: 'failed',
    passed: false,
    releaseVerification: skippedRv,
  });
  assert.equal(receipt.coldStartStatus, 'skipped');
  assert.equal(receipt.coldStartPassed, null);
  assert.equal(receipt.releaseVerificationStatus, 'cold_start_skipped');

  const ledger = buildRunFactLedger({
    projectId: 'p1',
    runId: 'r1',
    releaseVerification: skippedRv,
    delivery: { sha256: 'b'.repeat(64), bytes: 100 },
  });
  const deliveryFact = ledger.facts.find(f => f.factId === 'delivery_state');
  assert.equal(deliveryFact.payload.coldStartStatus, 'skipped');
  assert.equal(deliveryFact.payload.coldStartPassed, null);
  assert.equal(deliveryFact.payload.releaseVerificationStatus, 'cold_start_skipped');

  const testSnap = currentTests({
    id: 'r1',
    updatedAt: '2027-01-02T00:00:00.000Z',
    automaticDelivery: { releaseVerification: skippedRv },
  });
  const releaseLayer = testSnap.layers.find(l => l.id === 'release');
  assert.equal(releaseLayer.passed, 0);
  assert.equal(releaseLayer.skipped, 1);

  assert.match(formatArchiveVerificationFailure(skippedRv), /冷启动 npm start 已跳过/u);

  const runWithSkippedCold = {
    id: 'r1',
    projectId: 'p1',
    status: 'completed',
    automaticDelivery: { status: 'completed', releaseVerification: skippedRv, delivery: { sha256: 'b'.repeat(64) } },
    releaseReceipt: {
      projectId: 'p1',
      runId: 'r1',
      status: 'completed',
      verdict: 'passed',
      overallPassed: true,
      archiveSha256: 'b'.repeat(64),
      coldStartStatus: 'skipped',
      coldStartPassed: null,
      releaseVerificationStatus: 'cold_start_skipped',
    },
  };
  assert.equal(isDelivered(runWithSkippedCold), false);
  const gates = gateSummary(runWithSkippedCold, []);
  const coldGate = gates.find(g => g.id === 'cold');
  assert.equal(coldGate.status, 'skipped');
});

test('Fix 4: runtime proof rejects empty object, empty array, empty string, null, and NaN in flow.after', () => {
  const commitSha = 'a'.repeat(40);
  const policy = resolveRuntimeProofPolicy({
    manifest: { runtimeProof: { required: true, requirePlayerExperience: false, runtime: 'unity', target: 'windows', requiredFlowIds: ['EXP-01'] } },
  });
  const base = {
    schemaVersion: 1,
    runtime: 'unity',
    target: 'windows',
    commitSha,
    executionId: 'exec-1',
    buildOk: true,
    bootOk: true,
    blockingIssues: [],
    ok: true,
  };
  for (const emptyAfter of [{}, [], '', '   ', null, undefined, Number.NaN]) {
    const resNoStage = evaluateRuntimeProof(
      { ...base, flows: [{ id: 'EXP-01', ok: true, after: emptyAfter }] },
      { policy, candidateCommit: commitSha, executionId: 'exec-1' },
    );
    assert.equal(resNoStage.ok, false, `must reject empty after without stage: ${JSON.stringify(emptyAfter)}`);

    const resDelivery = evaluateRuntimeProof(
      { ...base, flows: [{ id: 'EXP-01', ok: true, after: emptyAfter }] },
      { policy, candidateCommit: commitSha, executionId: 'exec-1', stage: 'delivery' },
    );
    assert.equal(resDelivery.ok, false, `must reject empty after in delivery stage: ${JSON.stringify(emptyAfter)}`);
  }

  for (const validAfter of [0, false, { frame: 42 }, ['step1'], 'pos=(1,0,2)']) {
    const res = evaluateRuntimeProof(
      { ...base, flows: [{ id: 'EXP-01', ok: true, after: validAfter }] },
      { policy, candidateCommit: commitSha, executionId: 'exec-1', stage: 'delivery' },
    );
    assert.equal(res.ok, true, `must accept valid after: ${JSON.stringify(validAfter)}`);
  }
});

test('Fix 5: benchmark patrol separates live and dry-run runs in trend SVG and markdown reports', () => {
  const liveRun = {
    runId: 'live-1',
    timestamp: '2027-01-01T00:00:00.000Z',
    commitSha: 'aaaa111',
    branch: 'main',
    model: 'real-model',
    suite: 'projecteval',
    mode: 'live',
    totalCases: 3,
    passedCases: 3,
    deliverySuccessRatePct: 100,
    avgDurationSec: 50,
    totalCalls: 15,
    totalTokens: 50000,
    avgRtmCoveragePct: 100,
    avgPspDeviationMaePct: 5,
    avgDrePct: 90,
    codingLoopCases: [],
    cases: [],
  };
  const dryRun = {
    ...liveRun,
    runId: 'dry-1',
    commitSha: 'dddd999',
    model: 'dry-run-fixture',
    mode: 'dry-run',
    passedCases: 2,
    deliverySuccessRatePct: 66.7,
  };
  const liveSvg = renderTrendSvg([liveRun, dryRun], { mode: 'live' });
  assert.match(liveSvg, /aaaa111/u);
  assert.doesNotMatch(liveSvg, /dddd999/u);

  const drySvg = renderTrendSvg([liveRun, dryRun], { mode: 'dry-run' });
  assert.match(drySvg, /dddd999/u);
  assert.doesNotMatch(drySvg, /aaaa111/u);
  assert.match(drySvg, /DRY-RUN/u);

  const liveReport = renderBenchmarkReport(liveRun, [dryRun, liveRun], { degraded: false, severity: 'ok', alerts: [] });
  assert.doesNotMatch(liveReport, /dddd999/u);
  assert.match(liveReport, /aaaa111/u);
});

test('Fix 6: /api/workbench/ops counts manual pauses in human interventions and excludes active runs from regression trend', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'hanser-ops-fix-'));
  const app = await startServer({ dataDir: dir, port: 0, loadEnv: false });
  t.after(async () => {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  });

  const createRes = await fetch(`${app.url}/api/projects`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'OpsStatsProject', filename: 'req.md', content: 'Simple app' }),
  });
  assert.equal(createRes.status, 201);
  const { project } = await createRes.json();

  const mkRun = (id, createdAt, status, delivered, pauses = 0) => ({
    id,
    projectId: project.id,
    status,
    createdAt,
    updatedAt: createdAt,
    controlMetrics: { humanGates: 0, pauses, retries: 0, rollbacks: 0 },
    automaticDelivery: {
      status,
      downloadReady: delivered,
      downloadAvailable: delivered,
      usage: { calls: 1, inputTokens: 100, outputTokens: 50 },
    },
  });

  // 10 finished runs (all delivered, oldest 5 + newest 5), PLUS 1 manually paused finished run and 2 currently running runs
  const runs = [];
  for (let i = 1; i <= 10; i += 1) {
    const day = String(i).padStart(2, '0');
    runs.push(mkRun(`fin-${i}`, `2027-01-${day}T00:00:00.000Z`, 'completed', true, i === 10 ? 1 : 0));
  }
  runs.push(mkRun('active-1', '2027-01-20T00:00:00.000Z', 'running', false, 0));
  runs.push(mkRun('active-2', '2027-01-21T00:00:00.000Z', 'running', false, 0));
  runs.push(mkRun('paused-1', '2027-01-22T00:00:00.000Z', 'paused', false, 1));

  await app.store.updateProject(project.id, current => {
    current.runs = runs;
  });

  const opsRes = await fetch(`${app.url}/api/workbench/ops`);
  assert.equal(opsRes.status, 200);
  const ops = await opsRes.json();

  // fin-10 had 1 manual pause so only 9 of 10 finished runs were truly unattended (90%, not 100%)
  assert.equal(ops.summary.unattendedDeliveredRuns, 9);
  assert.equal(ops.summary.unattendedRatePct, 90);
  const fin10 = ops.recentRuns.find(r => r.runId === 'fin-10');
  assert.equal(fin10.unattended, false);

  // Active & paused runs must NOT dilute the latestHalf (recent 5 finished runs are 100%, prev 5 are 100%)
  assert.equal(ops.gates.regression.recentPct, 100);
  assert.equal(ops.gates.regression.baselinePct, 100);
  assert.equal(ops.gates.regression.deltaPct, 0);
  assert.equal(ops.gates.regression.status, 'stable');
});

test('Fix 7: review reports label 40-char Git tree IDs as Git Tree SHA-1 and 64-char digests as SHA-256', () => {
  const baseReview = {
    reviewMode: 'multi_seat_parallel',
    seats: [{ seatId: 'code', name: '代码', verdict: 'pass', summary: 'ok', issues: [], checklist: [] }],
    verdict: 'pass',
    routing: 'accepted',
    openBlockingIssues: 0,
    blockingCodeDefects: [],
    blockingVerificationGaps: [],
    advisories: [],
    metrics: { sloc: 100, kloc: 0.1 },
    summary: 'ok',
  };
  const sha1Tree = '3c269aa108424db4fe0b0733d6fced49b70963ab';
  const sha256Hash = 'a'.repeat(64);

  const mdSha1 = buildReviewReportMarkdown({
    attempt: 1,
    round: 1,
    candidateCommit: 'c'.repeat(40),
    sourceHash: sha1Tree,
    executionResult: { stack: 'unity' },
    reviewResult: baseReview,
  });
  assert.match(mdSha1, /源码树摘要（Git Tree SHA-1）/u);
  assert.doesNotMatch(mdSha1, /源码摘要（SHA-256）/u);

  const mdSha256 = buildReviewReportMarkdown({
    attempt: 1,
    round: 1,
    candidateCommit: 'c'.repeat(40),
    sourceHash: sha256Hash,
    executionResult: { stack: 'unity' },
    reviewResult: baseReview,
  });
  assert.match(mdSha256, /源码摘要（SHA-256）/u);

  const idxSha1 = buildEvidenceIndexMarkdown({
    requirements: 'test',
    candidateCommit: 'c'.repeat(40),
    sourceHash: sha1Tree,
    httpHash: sha256Hash,
    browserHash: sha256Hash,
    executionResult: { sourceUnchanged: true, terminationConfirmed: true, http: { passed: 1, failed: 0 }, browserSuite: { passed: 1, failed: 0 } },
    reviewResult: baseReview,
  });
  assert.match(idxSha1, /Source Git Tree \(SHA-1\)/u);
  assert.doesNotMatch(idxSha1, /Source SHA-256/u);

  const idxSha256 = buildEvidenceIndexMarkdown({
    requirements: 'test',
    candidateCommit: 'c'.repeat(40),
    sourceHash: sha256Hash,
    httpHash: sha256Hash,
    browserHash: sha256Hash,
    executionResult: { sourceUnchanged: true, terminationConfirmed: true, http: { passed: 1, failed: 0 }, browserSuite: { passed: 1, failed: 0 } },
    reviewResult: baseReview,
  });
  assert.match(idxSha256, /Source SHA-256/u);
});

test('Fix 5 CLI default --dry-run does not touch docs/team/benchmark when run in isolated temp cwd', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'hanser-patrol-default-'));
  try {
    const scriptPath = path.resolve('scripts/benchmark-patrol-bot.mjs');
    execFileSync(process.execPath, [scriptPath, '--dry-run', '--suite', 'projecteval'], {
      cwd: dir,
      encoding: 'utf8',
    });
    assert.equal(fs.existsSync(path.join(dir, 'docs', 'team', 'benchmark', 'history.jsonl')), false);
    assert.ok(fs.existsSync(path.join(dir, 'docs', 'team', 'benchmark', 'dry-run', 'dry-run-history.jsonl')));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
