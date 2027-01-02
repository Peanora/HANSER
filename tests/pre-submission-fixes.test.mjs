import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { startServer } from '../server.mjs';
import { detectQualityDegradation, renderBenchmarkReport } from '../lib/agentic/benchmark-patrol.mjs';
import { runPerfHarness } from '../lib/agentic/acceptance/perf-harness.mjs';
import { reviewWindow } from '../lib/agentic/review/unity-context.mjs';
import { buildDeliverySummary } from '../lib/agentic/reports/summary.mjs';
import { verifyGodotProjectHeadless } from '../lib/runtime/blender-godot.mjs';

test('benchmark-patrol never reports OK when 0% cases pass even if previous run was also 0%', () => {
  const zeroRun = {
    runId: 'r2',
    commitSha: 'abc1234',
    branch: 'main',
    model: 'test-model',
    suite: 'projecteval',
    mode: 'live',
    timestamp: '2027-01-02T00:00:00.000Z',
    totalCases: 3,
    passedCases: 0,
    deliverySuccessRatePct: 0,
    avgDurationSec: 120,
    totalCalls: 90,
    totalTokens: 900000,
    avgRtmCoveragePct: null,
    avgPspDeviationMaePct: null,
    avgDrePct: null,
    codingLoopCases: [],
    cases: [],
  };
  const prevZero = { ...zeroRun, runId: 'r1' };
  const deg = detectQualityDegradation(zeroRun, prevZero);
  assert.equal(deg.degraded, true);
  assert.equal(deg.severity, 'critical');
  assert.ok(deg.alerts.some(a => a.metric === 'absoluteDeliveryRate'));

  const md = renderBenchmarkReport(zeroRun, [prevZero, zeroRun], deg);
  assert.doesNotMatch(md, /巡检通过（OK）/u);
  assert.match(md, /严重质量退化（CRITICAL）/u);
});

test('perf-harness treats HTTP 4xx as errors and fails by default when error rate > 0', async () => {
  let idx = 0;
  const rt = {
    async request() {
      idx += 1;
      return { status: idx === 1 ? 200 : 404, body: Buffer.from('not found'), timing: { serviceMs: 5, queueWaitMs: 0 } };
    },
  };
  const res = await runPerfHarness({ runtime: rt, requests: 6, concurrency: 1, warmup: 0 });
  assert.equal(res.status, 'failed');
  assert.equal(res.succeeded, 1);
  assert.equal(res.errors, 5);
});

test('unity-context reviewWindow generalizes to any managed model declaring contextWindow >= 256k', () => {
  const commit = 'b'.repeat(40);
  const params = {
    repositoryProfile: { engine: 'unity' },
    candidateCommit: commit,
    reviewRevision: { repoPath: '.', commit },
    reviewScope: { mode: 'full', candidateCommit: commit, riskRouted: true },
    llm: { model: 'custom-large-model', contextWindow: 256_000 },
  };
  const binding = { targetId: 'custom-provider', executor: 'managed', model: 'custom-large-model', contextWindow: 256_000 };
  assert.equal(reviewWindow(params, binding).maxMessageTokens, 64_000);
  assert.deepEqual(reviewWindow({ ...params, llm: { model: 'custom-large-model', contextWindow: 64_000 } }, binding), {});
});

test('delivery summary does not claim HTTP 200 cold start passed when coldStart was skipped', () => {
  const summary = buildDeliverySummary({
    title: 'Demo',
    executionMode: 'greenfield',
    delivery: { sha256: 'a'.repeat(64), bytes: 1024 },
    releaseVerification: {
      status: 'checks_passed',
      coldStart: { command: 'npm start', skipped: true, passed: true, terminationConfirmed: true },
    },
  });
  const zipGate = summary.gates.find(r => r.id === 'zip_verified');
  assert.equal(zipGate.status, 'skipped');
  assert.doesNotMatch(zipGate.detail, /冷启动 HTTP 200/u);
  assert.equal(summary.archive.coldStartStatus, 'skipped');
  assert.equal(summary.archive.verified, false);
});

test('blender-godot shot probe timeout is not misclassified as display-unavailable pass', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'hanser-godot-timeout-'));
  const savedEnv = {
    CI: process.env.CI,
    GITHUB_ACTIONS: process.env.GITHUB_ACTIONS,
    TASKFLOW_SKIP_GODOT_VISUAL_QA: process.env.TASKFLOW_SKIP_GODOT_VISUAL_QA,
    DISPLAY: process.env.DISPLAY,
  };
  try {
    const fs = await import('node:fs/promises');
    await fs.mkdir(path.join(dir, 'tests'), { recursive: true });
    await fs.writeFile(path.join(dir, 'tests', 'shot_probe.gd'), 'extends SceneTree\n', 'utf8');
    delete process.env.CI;
    delete process.env.GITHUB_ACTIONS;
    delete process.env.TASKFLOW_SKIP_GODOT_VISUAL_QA;
    process.env.DISPLAY = ':99';
    const res = await verifyGodotProjectHeadless({
      projectDir: dir,
      godotPath: '/fake/godot',
      exec: async (_bin, args) => {
        if (args.includes('--script') && args.some(a => a.includes('shot_probe.gd'))) {
          throw new Error('Command failed: ETIMEDOUT killed');
        }
        return { stdout: 'Godot Engine v4.8', stderr: '' };
      },
    });
    assert.equal(res.shotProbeRan, true);
    assert.equal(res.ok, false);
  } finally {
    for (const [key, val] of Object.entries(savedEnv)) {
      if (val === undefined) delete process.env[key];
      else process.env[key] = val;
    }
    await rm(dir, { recursive: true, force: true });
  }
});

test('project delete enforces confirmationName and merge-queue cancel blocks cross-project IDOR', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'hanser-sec-fix-'));
  const app = await startServer({ dataDir: dir, port: 0, loadEnv: false });
  t.after(async () => {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  });

  const createProj = async name => {
    const r = await fetch(`${app.url}/api/projects`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name, filename: 'req.md', content: '简单待办应用，支持新增与查询。' }),
    });
    assert.equal(r.status, 201);
    return (await r.json()).project;
  };

  const p1 = await createProj('AlphaProject');
  const p2 = await createProj('BetaProject');

  // Wrong or empty confirmationName must be rejected (400)
  const badDel1 = await fetch(`${app.url}/api/projects/${p1.id}`, {
    method: 'DELETE',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ confirmationName: 'WrongName' }),
  });
  assert.equal(badDel1.status, 400);

  const badDel2 = await fetch(`${app.url}/api/projects/${p1.id}`, {
    method: 'DELETE',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ confirmationName: '' }),
  });
  assert.equal(badDel2.status, 400);

  // Enqueue item on p1 and try cancelling via p2 (IDOR must fail with 404)
  const queued = app.mergeQueue?.enqueue?.({
    projectId: p1.id,
    runId: 'run-1',
    candidateRevisionId: 'rev-1',
    candidateCommitSha: 'a'.repeat(40),
    branchName: 'hanser/run-1',
    targetBranch: 'main',
    evidenceDigest: 'dig-1',
  });
  if (queued) {
    const crossCancel = await fetch(`${app.url}/api/projects/${p2.id}/merge-queue/${queued.id}/cancel`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    assert.equal(crossCancel.status, 404);
  }

  // Exact confirmationName deletes cleanly
  const okDel = await fetch(`${app.url}/api/projects/${p1.id}`, {
    method: 'DELETE',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ confirmationName: 'AlphaProject' }),
  });
  assert.equal(okDel.status, 200);
});
