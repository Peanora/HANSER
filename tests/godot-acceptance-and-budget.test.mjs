import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { resolveProjectProfile } from '../lib/stacks/registry.mjs';
import { incrementalCoderBudget } from '../lib/agentic/coder.mjs';
import { hasVerifiedArchive, releaseBlocker } from '../lib/agentic/delivery/release-policy.mjs';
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
});

function validVisualQa(overrides = {}) {
  return {
    ok: true,
    blankCount: 0,
    blockingIssues: [],
    screenshots: [{ path: 'visual-qa/01_overview.png', valid: true, isBlankOrUniform: false, bytes: 842502 }],
    ...overrides,
  };
}

function makeGodotIntegrationInput({
  appProfile = { archetypeId: 'web-game', stackId: 'godot4-3d-game' },
  contract = {},
  releaseContract = {},
  attemptVisualQa = validVisualQa(),
  releaseVisualQa = validVisualQa(),
  includeReleaseVerification = true,
  rtmRows = [
    { reqId: 'REQ-001', priority: 'P0', status: 'untested', taskIds: ['TASK-001'], sourceFiles: ['scripts/main.gd'], missingMatrixIds: ['TM-001'], failedMatrixIds: [] },
  ],
} = {}) {
  const baseContract = {
    engine: 'godot4-headless',
    runner: 'godot4-headless',
    ok: true,
    skipped: false,
    notRun: 0,
    passed: 43,
    failed: 0,
    candidateCommit: 'commit-1',
    sourceHash: 'hash-1',
    visualQa: attemptVisualQa,
    cases: [{ name: 'REQ-001.scene | main scene boots', passed: true, evidencePurpose: 'engine_check', candidateCommit: 'commit-1', sourceHash: 'hash-1' }],
    ...contract,
  };
  const archiveContract = {
    ok: true,
    passed: 43,
    failed: 0,
    skipped: false,
    notRun: 0,
    engine: 'godot4-headless',
    candidateCommit: 'commit-1',
    sourceHash: 'hash-1',
    visualQa: releaseVisualQa,
    cases: [{ name: 'REQ-001.scene | archive check', passed: true, candidateCommit: 'commit-1', sourceHash: 'hash-1' }],
    ...releaseContract,
  };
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
      contract: baseContract,
      review: { verdict: 'pass', openBlockingIssues: 0, issues: [], candidateCommit: 'commit-1', sourceHash: 'hash-1' },
    }],
    releaseVerification: includeReleaseVerification
      ? {
        status: 'checks_passed',
        archiveHash: 'abc123',
        candidateCommit: 'commit-1',
        sourceHash: 'hash-1',
        sourceUnchanged: true,
        terminationConfirmed: true,
        coldStart: { passed: true, skipped: false, httpStatus: null, terminationConfirmed: true },
        contractSuite: archiveContract,
      }
      : null,
  };
}

function makeVerifiedRtmRows() {
  return [{
    reqId: 'REQ-001',
    priority: 'P0',
    status: 'verified',
    taskIds: ['TASK-001'],
    sourceFiles: ['scripts/main.gd'],
    testMatrixIds: ['TM-001'],
    verifiedMatrixIds: ['TM-001'],
    missingMatrixIds: [],
    failedMatrixIds: [],
    matrixResults: [{ id: 'TM-001', reqId: 'REQ-001', status: 'verified', matchedCases: ['[TM-001] boot'] }],
  }];
}

describe('Godot 4 release quality gate (godot_engine_verified)', () => {
  const godotProfile = resolveProjectProfile({ archetypeId: 'web-game', stackId: 'godot4-3d-game' });

  it('passes godot4-3d-game via honest godot_engine_verified gate while keeping p0_verified=false and L2_ENGINEERING', () => {
    assert.deepEqual([...godotProfile.releaseGates], ['godot_engine_verified', 'unit_passed', 'contract_passed', 'no_blocking_review', 'zip_verified']);

    const report = buildIntegrationTestReport(makeGodotIntegrationInput());
    assert.equal(report.exitCriteria.godot_engine_verified, true);
    assert.equal(report.exitCriteria.contract_passed, true);
    assert.equal(report.exitCriteria.p0_verified, false);
    assert.equal(report.exitCriteria.e2e_not_skipped, false);
    assert.equal(report.overallPassed, true);
    assert.equal(report.verificationLevel.level, 'L2_ENGINEERING');
    assert.equal(report.verificationLevel.realBrowserExecuted, false);
  });

  it('blocks godot4-3d-game on every single-fault engine, archive, or staleness violation even when p0_verified=true', () => {
    const verifiedRtm = makeVerifiedRtmRows();
    const control = buildIntegrationTestReport(makeGodotIntegrationInput({ rtmRows: verifiedRtm }));
    assert.equal(control.exitCriteria.p0_verified, true);
    assert.equal(control.missingMatrixItems.length, 0);
    assert.equal(control.overallPassed, true);

    const cases = [
      ['wrong engine', { contract: { engine: 'cli' } }],
      ['passed=0', { contract: { passed: 0 } }],
      ['passed=1.5 non-integer', { contract: { passed: 1.5 } }],
      ['failed missing', { contract: { failed: undefined } }],
      ['notRun missing', { contract: { notRun: undefined } }],
      ['empty cases array', { contract: { cases: [] } }],
      ['failed=1 with ok=true', { contract: { failed: 1, ok: true } }],
      ['notRun=1', { contract: { notRun: 1 } }],
      ['attempt commit missing', { contract: { candidateCommit: '' } }],
      ['attempt commit padded whitespace', { contract: { candidateCommit: ' commit-1 ' } }],
      ['attempt hash missing', { contract: { sourceHash: '' } }],
      ['suite-level contractStale', { contract: { candidateCommit: 'commit-old' } }],
      ['case-level contractStale', { contract: { cases: [{ name: 'REQ-001.scene | stale', passed: true, candidateCommit: 'commit-old', sourceHash: 'hash-1' }] } }],
      ['archive wrong engine', { releaseContract: { engine: 'cli' } }],
      ['archive cases empty', { releaseContract: { cases: [] } }],
      ['archive commit missing', { releaseContract: { candidateCommit: '' } }],
      ['archive hash missing', { releaseContract: { sourceHash: '' } }],
      ['archive suite commit stale', { releaseContract: { candidateCommit: 'commit-old' } }],
      ['archive suite hash stale', { releaseContract: { sourceHash: 'hash-old' } }],
      ['archive case commit stale', { releaseContract: { cases: [{ name: 'REQ-001.scene', passed: true, candidateCommit: 'commit-old', sourceHash: 'hash-1' }] } }],
      ['archive case hash stale', { releaseContract: { cases: [{ name: 'REQ-001.scene', passed: true, candidateCommit: 'commit-1', sourceHash: 'hash-old' }] } }],
    ];
    for (const [label, patch] of cases) {
      const report = buildIntegrationTestReport(makeGodotIntegrationInput({ rtmRows: verifiedRtm, ...patch }));
      assert.equal(report.exitCriteria.godot_engine_verified, false, `${label}: godot_engine_verified`);
      assert.equal(report.exitCriteria.contract_passed, false, `${label}: contract_passed`);
      assert.equal(report.overallPassed, false, `${label}: overallPassed`);
    }

    const missingTargetVersionCases = [
      ['target+attempt missing candidateCommit', { candidateCommit: '', contract: { candidateCommit: '' } }],
      ['target+attempt missing sourceHash', { sourceHash: '', contract: { sourceHash: '' } }],
      ['target+archive missing candidateCommit', { candidateCommit: '', releaseContract: { candidateCommit: '' } }],
      ['target+archive missing sourceHash', { sourceHash: '', releaseContract: { sourceHash: '' } }],
    ];
    for (const [label, { candidateCommit = 'commit-1', sourceHash = 'hash-1', contract = {}, releaseContract = {} }] of missingTargetVersionCases) {
      const input = makeGodotIntegrationInput({ rtmRows: verifiedRtm, contract, releaseContract });
      input.candidateCommit = candidateCommit;
      input.sourceHash = sourceHash;
      input.rtm.candidateCommit = candidateCommit;
      input.rtm.sourceHash = sourceHash;
      input.attempts[0].candidateCommit = candidateCommit;
      input.attempts[0].sourceHash = sourceHash;
      input.attempts[0].selfCheck.candidateCommit = candidateCommit;
      input.attempts[0].selfCheck.sourceHash = sourceHash;
      input.attempts[0].review.candidateCommit = candidateCommit;
      input.attempts[0].review.sourceHash = sourceHash;
      input.releaseVerification.candidateCommit = candidateCommit;
      input.releaseVerification.sourceHash = sourceHash;
      const report = buildIntegrationTestReport(input);
      assert.equal(report.exitCriteria.godot_engine_verified, false, `${label}: godot_engine_verified`);
      assert.equal(report.exitCriteria.contract_passed, false, `${label}: contract_passed`);
      assert.equal(report.overallPassed, false, `${label}: overallPassed`);
    }
  });

  it('blocks godot4-3d-game on every single-fault Visual QA, mixed blank shot, or RTM/matrix failure', () => {
    const verifiedRtm = makeVerifiedRtmRows();
    const validShot = { path: 'visual-qa/01_overview.png', valid: true, isBlankOrUniform: false, bytes: 842502 };
    const blankShot = { path: 'visual-qa/02_closeup.png', valid: true, isBlankOrUniform: true, bytes: 1200 };
    const missingBlankFlagShot = { path: 'visual-qa/02_closeup.png', valid: true, bytes: 842502 };
    const zeroByteShot = { path: 'visual-qa/03_action.png', valid: true, isBlankOrUniform: false, bytes: 0 };
    const visualCases = [
      ['missing attempt visualQa', { attemptVisualQa: null }],
      ['missing release visualQa', { releaseVisualQa: null }],
      ['zero valid screenshots', { attemptVisualQa: validVisualQa({ screenshots: [] }) }],
      ['invalid screenshot only', { releaseVisualQa: validVisualQa({ screenshots: [{ path: 'a.png', valid: false, isBlankOrUniform: false, bytes: 0 }] }) }],
      ['missing isBlankOrUniform in attempt', { attemptVisualQa: validVisualQa({ screenshots: [missingBlankFlagShot] }) }],
      ['missing isBlankOrUniform in archive', { releaseVisualQa: validVisualQa({ screenshots: [missingBlankFlagShot] }) }],
      ['mixed blank screenshot in attempt', { attemptVisualQa: validVisualQa({ screenshots: [validShot, blankShot] }) }],
      ['mixed zero-byte screenshot in archive', { releaseVisualQa: validVisualQa({ screenshots: [validShot, zeroByteShot] }) }],
      ['blankCount=1 only', { attemptVisualQa: validVisualQa({ blankCount: 1 }) }],
      ['blockingIssues only', { attemptVisualQa: validVisualQa({ blockingIssues: ['black frame'] }) }],
      ['ok=false only', { attemptVisualQa: validVisualQa({ ok: false }) }],
      ['releaseVisualQa failed', { releaseVisualQa: validVisualQa({ blankCount: 1 }) }],
    ];
    for (const [label, patch] of visualCases) {
      const report = buildIntegrationTestReport(makeGodotIntegrationInput({ rtmRows: verifiedRtm, ...patch }));
      assert.equal(report.exitCriteria.godot_engine_verified, false, `${label}: godot_engine_verified`);
      assert.equal(report.exitCriteria.contract_passed, false, `${label}: contract_passed`);
      assert.equal(report.overallPassed, false, `${label}: overallPassed`);
    }

    const rtmCases = [
      ['id-less failed matrixResult', [{ reqId: 'REQ-001', priority: 'P0', status: 'untested', taskIds: ['TASK-001'], sourceFiles: ['scripts/main.gd'], matrixResults: [{ status: 'failed' }] }]],
      ['NFR-only RTM', [{ reqId: 'NFR-001', isNfr: true, priority: 'P0', status: 'untested', taskIds: ['TASK-001'], sourceFiles: ['scripts/main.gd'] }]],
      ['empty RTM', []],
      ['uncovered RTM row', [{ reqId: 'REQ-001', priority: 'P0', status: 'uncovered', taskIds: [], sourceFiles: [] }]],
    ];
    for (const [label, rtmRows] of rtmCases) {
      const report = buildIntegrationTestReport(makeGodotIntegrationInput({ rtmRows }));
      assert.equal(report.exitCriteria.godot_engine_verified, false, `${label}: godot_engine_verified`);
      assert.equal(report.overallPassed, false, `${label}: overallPassed`);
    }
  });

  it('keeps non-Godot web-canvas-game and python-cli behavior unchanged and omits godot_engine_verified', () => {
    const webReport = buildIntegrationTestReport(makeGodotIntegrationInput({
      appProfile: { archetypeId: 'web-game', stackId: 'web-canvas-game' },
    }));
    assert.equal(Object.hasOwn(webReport.exitCriteria, 'godot_engine_verified'), false);
    assert.equal(webReport.exitCriteria.e2e_not_skipped, false);
    assert.equal(webReport.exitCriteria.p0_verified, false);
    assert.equal(webReport.overallPassed, false);

    const cliProfile = resolveProjectProfile({ archetypeId: 'cli-tool', stackId: 'python-cli' });
    assert.ok(cliProfile.releaseGates.includes('p0_verified'));
    assert.ok(!cliProfile.releaseGates.includes('godot_engine_verified'));
    const cliInput = makeGodotIntegrationInput({
      appProfile: { archetypeId: 'cli-tool', stackId: 'python-cli' },
      contract: { engine: 'cli', runner: 'cli', passed: 2, failed: 0, ok: true, cases: [{ name: '[REQ-001] ok', passed: true, assertions: 1, observations: { outputAssertions: 1 } }] },
      releaseContract: { engine: 'cli', passed: 2, failed: 0, ok: true, skipped: false, notRun: 0 },
      rtmRows: makeVerifiedRtmRows(),
    });
    const cliReport = buildIntegrationTestReport(cliInput);
    assert.equal(Object.hasOwn(cliReport.exitCriteria, 'godot_engine_verified'), false);
    assert.equal(cliReport.exitCriteria.p0_verified, true);
    assert.equal(cliReport.exitCriteria.contract_passed, true);
    assert.equal(cliReport.overallPassed, true);

    cliInput.attempts[0].review.verdict = 'fail';
    const failedCliReport = buildIntegrationTestReport(cliInput);
    assert.equal(failedCliReport.overallPassed, false);
    assert.doesNotMatch(releaseBlocker(failedCliReport), /Godot/iu);
  });
});
