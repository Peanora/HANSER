import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { resolveProjectProfile } from '../lib/stacks/registry.mjs';
import { incrementalCoderBudget } from '../lib/agentic/coder.mjs';
import { hasVerifiedArchive } from '../lib/agentic/delivery/release-policy.mjs';
import { buildIntegrationTestReport } from '../lib/agentic/reports/rtm.mjs';
import { parseGodotBotCases } from '../lib/runtime/blender-godot.mjs';

describe('Godot 4 acceptance, .uid file policy, bot case parsing, and 30m coder budget', () => {
  const godotProfile = resolveProjectProfile({ archetypeId: 'web-game', stackId: 'godot4-3d-game' });

  it('allows Godot 4.4+/4.8 .uid sidecar files and includes soft-radial particle guardrails', () => {
    assert.ok(godotProfile.filePolicy.allowedExtensions.includes('.uid'));
    assert.match(godotProfile.stack.promptContract, /Godot 4 Forward\+/u);
    assert.match(godotProfile.stack.promptContract, /ALPHA \*= smoothstep/u);
  });

  it('parses structured [PASS] and [FAIL] bot_playtest.gd lines into individual cases', () => {
    const sample = [
      'Godot Engine v4.8.stable.official',
      '[PASS] TM-001 Frost AoE freezes central 3 dummies',
      '[PASS] TM-002 Shatter combo transitions FROZEN -> SHOCKED',
      '[FAIL] TM-003 Outer dummy unexpected hit',
      '[PASS] TM-001 Frost AoE freezes central 3 dummies',
    ].join('\n');
    const parsed = parseGodotBotCases(sample);
    assert.equal(parsed.length, 3);
    assert.equal(parsed[0].name, 'TM-001 Frost AoE freezes central 3 dummies');
    assert.equal(parsed[0].passed, true);
    assert.equal(parsed[2].name, 'TM-003 Outer dummy unexpected hit');
    assert.equal(parsed[2].passed, false);
  });

  it('allocates at least 30 minutes for godot4-3d-game incremental coding and rework', () => {
    const reworkBudget = incrementalCoderBudget(1, { stackProfile: godotProfile });
    assert.ok(reworkBudget.timeoutMs >= 1_800_000, `expected >= 1800000ms, got ${reworkBudget.timeoutMs}`);
    const fullBudget = incrementalCoderBudget(3, { stackProfile: godotProfile });
    assert.ok(fullBudget.timeoutMs >= 2_400_000, `expected >= 2400000ms, got ${fullBudget.timeoutMs}`);
  });

  it('accepts Godot coldStart without HTTP 200 in release-policy verification', () => {
    const delivery = {
      sha256: 'abc123',
      candidateCommit: 'commit-1',
      sourceHash: 'hash-1',
      manifest: { candidateCommit: 'commit-1', sourceHash: 'hash-1' },
    };
    const suite = { ok: true, passed: 2, failed: 0, skipped: false, notRun: 0 };
    const verification = {
      status: 'checks_passed',
      archiveHash: 'abc123',
      candidateCommit: 'commit-1',
      sourceHash: 'hash-1',
      sourceUnchanged: true,
      terminationConfirmed: true,
      coldStart: { command: 'godot --headless --import --quit', skipped: false, passed: true, httpStatus: null, terminationConfirmed: true },
      browserSuite: suite,
      contractSuite: suite,
    };
    assert.equal(hasVerifiedArchive(delivery, verification, { archetypeId: 'web-game', stackId: 'godot4-3d-game' }), true);
  });

  function makeGodotIntegrationInput({
    appProfile = { archetypeId: 'web-game', stackId: 'godot4-3d-game' },
    contract = {
      engine: 'godot4-headless',
      runner: 'godot4-headless',
      ok: true,
      skipped: false,
      notRun: 0,
      passed: 43,
      failed: 0,
      candidateCommit: 'commit-1',
      sourceHash: 'hash-1',
      cases: [{ name: 'REQ-001.scene | main scene boots', passed: true, evidencePurpose: 'engine_check' }],
    },
    visualQa = { blankCount: 0, blockingIssues: [], screenshots: [{ path: 'visual-qa/01_overview.png', valid: true }] },
    rtmRows = [
      { reqId: 'REQ-001', priority: 'P0', status: 'untested', taskIds: ['TASK-001'], sourceFiles: ['scripts/main.gd'], missingMatrixIds: ['TM-001'], failedMatrixIds: [] },
    ],
  } = {}) {
    return {
      appProfile,
      candidateCommit: 'commit-1',
      sourceHash: 'hash-1',
      spec: { title: 'SunnyBayDrive3D' },
      testPlan: { testMatrix: [{ id: 'TM-001', reqId: 'REQ-001', viewport: 'desktop', scenario: 'boot', expectedResult: 'playable' }] },
      rtm: { candidateCommit: 'commit-1', sourceHash: 'hash-1', rows: rtmRows },
      attempts: [{
        candidateCommit: 'commit-1',
        sourceHash: 'hash-1',
        selfCheck: { ok: true, candidateCommit: 'commit-1', sourceHash: 'hash-1', testsPassed: 40, testsFailed: 0, smokeOk: true },
        http: { ok: true, skipped: true, passed: 0, failed: 0, cases: [], candidateCommit: 'commit-1', sourceHash: 'hash-1' },
        browser: { ok: true, skipped: true, passed: 0, failed: 0, cases: [], candidateCommit: 'commit-1', sourceHash: 'hash-1' },
        contract,
        review: { verdict: 'pass', openBlockingIssues: 0, issues: [], candidateCommit: 'commit-1', sourceHash: 'hash-1' },
      }],
      releaseVerification: {
        status: 'checks_passed',
        archiveHash: 'abc123',
        candidateCommit: 'commit-1',
        sourceHash: 'hash-1',
        sourceUnchanged: true,
        terminationConfirmed: true,
        coldStart: { passed: true, skipped: false, httpStatus: null, terminationConfirmed: true, visualQa },
        contractSuite: { ok: true, passed: 43, failed: 0, skipped: false, notRun: 0, engine: 'godot4-headless' },
      },
    };
  }

  it('passes release quality gate for godot4-3d-game when native Godot suite + Visual QA pass, while keeping L2_ENGINEERING honesty', () => {
    assert.ok(godotProfile.releaseGates.includes('contract_passed'));
    assert.ok(!godotProfile.releaseGates.includes('e2e_not_skipped'));

    const report = buildIntegrationTestReport(makeGodotIntegrationInput());
    assert.equal(report.exitCriteria.e2e_not_skipped, true);
    assert.equal(report.exitCriteria.p0_verified, true);
    assert.equal(report.exitCriteria.contract_passed, true);
    assert.equal(report.overallPassed, true);
    assert.equal(report.verificationLevel.level, 'L2_ENGINEERING');
    assert.equal(report.verificationLevel.realBrowserExecuted, false);
  });

  it('still blocks godot4-3d-game when Godot suite fails, Visual QA has blank/blocking issues, or RTM is empty/uncovered', () => {
    const failedSuite = buildIntegrationTestReport(makeGodotIntegrationInput({
      contract: {
        engine: 'godot4-headless',
        runner: 'godot4-headless',
        ok: false,
        skipped: false,
        notRun: 0,
        passed: 41,
        failed: 2,
        candidateCommit: 'commit-1',
        sourceHash: 'hash-1',
        cases: [{ name: 'REQ-001.scene | failed', passed: false }],
      },
    }));
    assert.equal(failedSuite.exitCriteria.e2e_not_skipped, false);
    assert.equal(failedSuite.exitCriteria.p0_verified, false);
    assert.equal(failedSuite.overallPassed, false);

    const blankVisualQa = buildIntegrationTestReport(makeGodotIntegrationInput({
      visualQa: { blankCount: 1, blockingIssues: ['01_overview.png is blank'] },
    }));
    assert.equal(blankVisualQa.exitCriteria.e2e_not_skipped, false);
    assert.equal(blankVisualQa.exitCriteria.p0_verified, false);
    assert.equal(blankVisualQa.overallPassed, false);

    const uncoveredRtm = buildIntegrationTestReport(makeGodotIntegrationInput({
      rtmRows: [{ reqId: 'REQ-001', priority: 'P0', status: 'uncovered', taskIds: [], sourceFiles: [], missingMatrixIds: ['TM-001'], failedMatrixIds: [] }],
    }));
    assert.equal(uncoveredRtm.exitCriteria.p0_verified, false);
    assert.equal(uncoveredRtm.overallPassed, false);

    const emptyRtm = buildIntegrationTestReport(makeGodotIntegrationInput({ rtmRows: [] }));
    assert.equal(emptyRtm.exitCriteria.p0_verified, false);
    assert.equal(emptyRtm.overallPassed, false);
  });

  it('never relaxes e2e_not_skipped or p0_verified for non-Godot web-canvas-game skipping browser E2E', () => {
    const webReport = buildIntegrationTestReport(makeGodotIntegrationInput({
      appProfile: { archetypeId: 'web-game', stackId: 'web-canvas-game' },
    }));
    assert.equal(webReport.exitCriteria.e2e_not_skipped, false);
    assert.equal(webReport.exitCriteria.p0_verified, false);
    assert.equal(webReport.overallPassed, false);
  });
});
