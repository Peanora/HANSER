import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  detectCodingLoop,
  detectQualityDegradation,
  extractCaseMetrics,
  renderBenchmarkReport,
  renderTrendSvg,
  resolveBenchmarkCases,
  summarizeBenchmarkRun,
} from '../lib/agentic/benchmark-patrol.mjs';

test('resolveBenchmarkCases returns projecteval and builtin suites', () => {
  const pe = resolveBenchmarkCases('projecteval');
  assert.equal(pe.length, 3);
  assert.equal(pe[0].id, 'projecteval-01-bmi');

  const filtered = resolveBenchmarkCases('builtin', ['builtin-todo']);
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].id, 'builtin-todo');
});

test('detectCodingLoop flags repeated overwrites without passing self-check and clears after pass', () => {
  const loopEvents = [
    { tool: 'write_file', filePath: 'public/app.js' },
    { tool: 'write_file', filePath: 'public/app.js' },
    { tool: 'write_file', filePath: 'public/app.js' },
    { tool: 'write_file', filePath: 'public/app.js' },
  ];
  const flagged = detectCodingLoop({}, loopEvents);
  assert.equal(flagged.detected, true);
  assert.equal(flagged.maxConsecutiveWrites, 4);

  const healthyEvents = [
    { tool: 'write_file', filePath: 'public/app.js' },
    { tool: 'write_file', filePath: 'public/app.js' },
    { tool: 'run_self_check', message: 'tests passed ok' },
    { tool: 'write_file', filePath: 'public/app.js' },
    { tool: 'write_file', filePath: 'public/app.js' },
  ];
  const clean = detectCodingLoop({}, healthyEvents);
  assert.equal(clean.detected, false);
});

test('extractCaseMetrics and detectQualityDegradation catch success drop, coding loop, and RTM/PSP regressions', () => {
  const caseDef = resolveBenchmarkCases('projecteval')[0];
  const prevCase = extractCaseMetrics(caseDef, {
    ok: true,
    durationMs: 40_000,
    usage: { calls: 12, inputTokens: 20_000, outputTokens: 4_000 },
    rtm: { summary: { verificationPassPct: 100 } },
    pspReport: {
      estimateDeviation: { summary: { mae: 10 } },
      defectAmplification: { hasEvidence: true, phases: [{ id: 'coding', found: 4, escapedToLater: 0 }] },
      quality: { totalDefects: 4 },
    },
    attempts: [{ attempt: 1 }],
  }, []);
  const prevRun = summarizeBenchmarkRun({ commitSha: 'aaa1111', suite: 'projecteval' }, [prevCase]);

  const currCase = extractCaseMetrics(caseDef, {
    ok: false,
    durationMs: 90_000,
    usage: { calls: 24, inputTokens: 45_000, outputTokens: 9_000 },
    rtm: { summary: { verificationPassPct: 60 } },
    pspReport: {
      estimateDeviation: { summary: { mae: 32 } },
      defectAmplification: { hasEvidence: true, phases: [{ id: 'coding', found: 2, escapedToLater: 2 }] },
      quality: { totalDefects: 4 },
    },
    error: 'no-tool stall detected',
  }, []);
  const currRun = summarizeBenchmarkRun({ commitSha: 'bbb2222', suite: 'projecteval' }, [currCase]);

  const degradation = detectQualityDegradation(currRun, prevRun);
  assert.equal(degradation.degraded, true);
  assert.equal(degradation.severity, 'critical');
  assert.ok(degradation.alerts.some(a => a.metric === 'deliverySuccessRatePct'));
  assert.ok(degradation.alerts.some(a => a.metric === 'codingLoop'));
  assert.ok(degradation.alerts.some(a => a.metric === 'avgRtmCoveragePct'));
  assert.ok(degradation.alerts.some(a => a.metric === 'avgPspDeviationMaePct'));
  assert.ok(degradation.alerts.some(a => a.metric === 'avgDrePct'));

  const svg = renderTrendSvg([prevRun, currRun]);
  assert.match(svg, /<svg/);
  assert.match(svg, /aaa1111/);
  assert.match(svg, /bbb2222/);

  const report = renderBenchmarkReport(currRun, [prevRun, currRun], degradation);
  assert.match(report, /质量退化告警/);
  assert.match(report, /trend\.svg/);
});

test('benchmark-patrol-bot CLI --dry-run isolates dry-run outputs from official patrol history and charts', async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), 'hanser-bench-cli-'));
  try {
    const liveSentinel = `${JSON.stringify({
      runId: 'live-baseline-1',
      timestamp: '2027-01-01T00:00:00.000Z',
      commitSha: '1111111',
      branch: 'main',
      model: 'live-model',
      suite: 'projecteval',
      mode: 'live',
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
    })}\n`;
    fs.writeFileSync(path.join(outDir, 'history.jsonl'), liveSentinel, 'utf8');
    execFileSync(process.execPath, [
      'scripts/benchmark-patrol-bot.mjs',
      '--dry-run',
      '--suite', 'projecteval',
      '--output-dir', outDir,
    ], { cwd: process.cwd(), encoding: 'utf8' });
    assert.equal(fs.readFileSync(path.join(outDir, 'history.jsonl'), 'utf8'), liveSentinel);
    assert.equal(fs.existsSync(path.join(outDir, 'latest-report.md')), false);
    assert.equal(fs.existsSync(path.join(outDir, 'trend.svg')), false);
    assert.ok(fs.existsSync(path.join(outDir, 'dry-run-history.jsonl')));
    assert.ok(fs.existsSync(path.join(outDir, 'dry-run-report.md')));
    assert.ok(fs.existsSync(path.join(outDir, 'dry-run-trend.svg')));
    const svg = fs.readFileSync(path.join(outDir, 'dry-run-trend.svg'), 'utf8');
    assert.match(svg, /<svg/);
    assert.match(svg, /DRY-RUN/u);
    const report = fs.readFileSync(path.join(outDir, 'dry-run-report.md'), 'utf8');
    assert.match(report, /模拟演练产物（DRY-RUN）/u);
    assert.match(report, /dry-run-trend\.svg/u);
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
});
