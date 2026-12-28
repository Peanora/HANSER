/**
 * Unified 4-Engine Verification Dispatcher:
 * - http: HTTP / REST / Webhook / MCP acceptance
 * - browser: Playwright Edge E2E (web apps, SPAs, web games, MV3 browser extensions)
 * - cli: Isolated CLI & ETL pipeline black-box contract tests
 * - package: Clean-room SDK / library install & consumer import contract tests
 */

import { runCliVerificationEngine } from './cli-engine.mjs';
import { runPackageVerificationEngine } from './package-engine.mjs';
import {
  buildExtensionEdgeLaunchOptions,
  validateBrowserExtensionWorkspace,
} from './extension-engine.mjs';
import { resolveProjectProfile } from '../../../stacks/registry.mjs';
import { verifyGodotProjectHeadless } from '../../../runtime/blender-godot.mjs';
import { readProjectFiles } from '../../../runtime/project-files.mjs';
import { auditGodotAesthetics } from '../godot-aesthetic-audit.mjs';
import { collectVisualQaEvidence, evaluateApiTestVisualGate, formatVisualQaReviewBlock } from '../../workflow/visual-qa-loop.mjs';

export {
  runCliVerificationEngine,
  runPackageVerificationEngine,
  validateBrowserExtensionWorkspace,
  buildExtensionEdgeLaunchOptions,
};

function buildGodotVerificationCases(res, visualQa) {
  const cases = [
    {
      name: 'Godot 4 headless import & quit (0 Error)',
      passed: Boolean(res.errorLines?.length === 0),
      skipped: false,
      durationMs: res.durationMs || 0,
    },
  ];
  if (Array.isArray(res.botCases) && res.botCases.length > 0) {
    cases.push(...res.botCases);
  } else if (res.botScript) {
    cases.push({
      name: `Godot headless playtest (${res.botScript})`,
      passed: res.botPassed !== false,
      skipped: false,
      durationMs: 0,
    });
  }
  if (visualQa.screenshots.length > 0) {
    cases.push({
      name: `Visual QA screenshot inspection (${visualQa.screenshots.length} frames)`,
      passed: visualQa.ok,
      skipped: false,
      durationMs: 0,
    });
  }
  return cases;
}

function buildGodotFailures(res, visualGate, aesthetic) {
  const failures = [];
  if (!res.ok) {
    const msg = res.error || res.errorLines?.join(' | ') || res.stderr || 'Godot headless verification failed';
    failures.push({ name: 'godot4-headless', message: msg });
  }
  for (const issue of aesthetic?.issues || []) {
    failures.push({ name: 'godot-aesthetic', message: issue });
  }
  for (const issue of visualGate?.blockingIssues || []) {
    failures.push({ name: 'visual-qa', message: issue });
  }
  return failures;
}

async function verifyGodotContract(workspace, timeoutMs, signal, profile = null) {
  const files = await readProjectFiles(workspace, profile?.filePolicy || null).catch(() => []);
  const aesthetic = auditGodotAesthetics(files);
  const res = await verifyGodotProjectHeadless({ projectPath: workspace, timeoutMs, signal });
  const visualQa = await collectVisualQaEvidence(workspace);
  const visualGate = evaluateApiTestVisualGate(visualQa, {
    polishConfig: { enabled: true, allowDarkTheme: true, maxClippedWhiteRatio: 0.18, maxHyperSatRatio: 0.24 },
  });
  const cases = buildGodotVerificationCases(res, visualQa);
  if (aesthetic.is3d) {
    cases.push({ name: 'Godot 3D sculpting & shader craft audit', passed: aesthetic.ok, skipped: false, durationMs: 0 });
  }
  const failures = buildGodotFailures(res, visualGate, aesthetic);
  const ok = Boolean(res.ok && aesthetic.ok && visualGate.ok);
  return {
    engine: 'godot4-headless',
    runner: 'godot4-headless',
    realBrowserExecuted: false,
    interactionVerified: false,
    verificationKind: 'engine_check',
    ok,
    skipped: false,
    passed: cases.filter(c => c.passed).length,
    failed: cases.filter(c => !c.passed).length,
    notRun: 0,
    cases: cases.map(c => ({ ...c, evidencePurpose: 'engine_check' })),
    failures,
    visualQa,
    visualQaReviewBlock: formatVisualQaReviewBlock(visualQa, { productKind: 'interactive_game' }),
    terminationConfirmed: true,
    sourceUnchanged: true,
  };
}

/**
 * Execute the non-HTTP/non-browser contract verification engines required by an app archetype.
 */
export async function runContractVerificationForProfile({
  workspace,
  profile,
  cliCases = [],
  consumerScript = null,
  consumerCases = null,
  timeoutMs = 30_000,
  signal,
  runCmd,
}) {
  const resolved = profile?.stack ? profile : resolveProjectProfile(profile);
  const engines = resolved.verificationEngines || [];

  if (resolved.stack?.id === 'godot4-3d-game') {
    return verifyGodotContract(workspace, timeoutMs, signal, resolved);
  }

  if (engines.includes('cli')) {
    return runCliVerificationEngine({
      workspace,
      profile: resolved,
      cases: cliCases,
      timeoutMs,
      signal,
      runCmd,
    });
  }

  if (engines.includes('package')) {
    return runPackageVerificationEngine({
      workspace,
      profile: resolved,
      consumerScript,
      consumerCases,
      timeoutMs,
      signal,
      runCmd,
    });
  }

  if (resolved.archetypeId === 'browser-extension') {
    const extCheck = await validateBrowserExtensionWorkspace(workspace);
    return {
      engine: 'browser-extension-manifest',
      ok: extCheck.ok,
      passed: extCheck.ok ? 1 : 0,
      failed: extCheck.ok ? 0 : extCheck.errors.length,
      skipped: 0,
      notRun: 0,
      manifest: extCheck.manifest,
      cases: [{ name: 'MV3 manifest & CSP check', passed: extCheck.ok, skipped: false, durationMs: 0 }],
      failures: extCheck.errors.map(message => ({ name: 'mv3-manifest', message })),
    };
  }

  return {
    engine: 'none',
    ok: true,
    passed: 0,
    failed: 0,
    skipped: 0,
    notRun: 0,
    cases: [],
    failures: [],
  };
}
