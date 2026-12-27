import { lstatSync, readdirSync } from 'node:fs';
import path from 'node:path';

const LAYERS = new Set(['unit', 'integration', 'e2e']);

// These lists only classify the original flat suite. A nested test always
// belongs to its top-level directory, even when its basename is shared.
const E2E_TESTS = new Set([
  'agentic-workbench-browser.test.mjs',
  'project-space-browser.test.mjs',
  'project-space-delivery.test.mjs',
  'final-integration-e2e.test.mjs',
  'se-l-defect-replay.test.mjs',
  'stage-delivery.test.mjs',
  'test-report-browser.test.mjs',
]);

const INTEGRATION_TESTS = new Set([
  'project-space.test.mjs',
  'project-space-runtime.test.mjs',
  'project-space-evidence.test.mjs',
  'project-space-team.test.mjs',
  'project-space-window.test.mjs',
  'acceptance-batches.test.mjs',
  'acceptance-lifecycle.test.mjs',
  'agentic-acceptance.test.mjs',
  'agentic-coder.test.mjs',
  'agentic-delivery-http.test.mjs',
  'agentic-risk-integration.test.mjs',
  'browser-handoff.test.mjs',
  'chat-first.test.mjs',
  'coder-self-check.test.mjs',
  'desktop-changes.test.mjs',
  'desktop-antigravity.test.mjs',
  'desktop-cli.test.mjs',
  'desktop-lead.test.mjs',
  'desktop-run-binding-http.test.mjs',
  'git-worktree-brownfield.test.mjs',
  'http-authoring.test.mjs',
  'macos-sandbox.test.mjs',
  'managed-reply-recovery.test.mjs',
  'multi-stack-engines-and-runtime.test.mjs',
  'phase2-semantic-coverage-and-persistence.test.mjs',
  'parallel-worktree-coder.test.mjs',
  'playwright-adapter.test.mjs',
  'playwright-agents.test.mjs',
  'playwright-direct.test.mjs',
  'playwright-native.test.mjs',
  'progressive-multi-dev-coder.test.mjs',
  'release-parent-delivery-handoff.test.mjs',
  'release-rtm-handoff.test.mjs',
  'root-context-and-report-governance.test.mjs',
  'se-b-workflow-consistency.test.mjs',
  'se-b2-approval-integrity-and-recovery.test.mjs',
  'se-c-brownfield-rollback-persistence.test.mjs',
  'se-e3-report-delivery-version-binding.test.mjs',
  'se-g-cross-os-delivery.test.mjs',
  'se-integration-evidence.test.mjs',
  'se-m-human-approval-binding.test.mjs',
  'se-o-matrix-reverify.test.mjs',
  'session-switch.test.mjs',
  'sqlite-store-and-sse.test.mjs',
  'stage-correction.test.mjs',
  'stage-release.test.mjs',
  'stage-restart.test.mjs',
  'start-local.test.mjs',
  'agent-core.test.mjs',
  'unified-agent.test.mjs',
  'unity-bootstrap.test.mjs',
  'web-runtime.test.mjs',
  'windows-sandbox.test.mjs',
  'workflow-driven-delivery.test.mjs',
  'workflow-engine.test.mjs',
  'workflow-resume.test.mjs',
  'workspace-delivery.test.mjs',
]);

function layerFor(file) {
  const slash = file.indexOf('/');
  if (slash !== -1) {
    const layer = file.slice(0, slash);
    if (LAYERS.has(layer)) return layer;
    throw new Error(`Unclassified test tests/${file}. Use tests/unit, tests/integration or tests/e2e.`);
  }
  if (E2E_TESTS.has(file)) return 'e2e';
  if (INTEGRATION_TESTS.has(file)) return 'integration';
  return 'unit';
}

function collectTests(directory, prefix, files) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const file = prefix + entry.name;
    if (entry.isDirectory()) {
      collectTests(path.join(directory, entry.name), file + '/', files);
    } else if (entry.name.endsWith('.test.mjs')) {
      if (!entry.isFile()) throw new Error(`Expected a regular test file at tests/${file}.`);
      files.push(file);
    }
  }
}

export function discoverTests(testsDir, layer = 'all') {
  if (layer !== 'all' && !LAYERS.has(layer)) {
    throw new Error(`Unknown test layer: ${layer}. Expected unit | integration | e2e | all.`);
  }
  if (!lstatSync(testsDir).isDirectory()) throw new Error(`Expected a regular test directory at ${testsDir}.`);
  const files = [];
  collectTests(testsDir, '', files);
  return files.filter(file => layerFor(file) === layer || layer === 'all').sort();
}

// spawnSync invokes Node directly. Budget UTF-16 code units for the executable,
// flags, separators and optional quotes. Keep the normal suite in one process.
export function testBatches(prefix, files, limit = process.platform === 'win32' ? 30_000 : Infinity) {
  const overhead = prefix.reduce((size, arg) => size + arg.length + 3, 0);
  const batches = [];
  let batch = [];
  let size = overhead;
  for (const file of files) {
    const length = file.length + 3;
    if (overhead + length > limit) throw new Error(`Test command is too long for ${file}.`);
    if (size + length > limit) {
      batches.push(batch);
      batch = [];
      size = overhead;
    }
    batch.push(file);
    size += length;
  }
  if (batch.length) batches.push(batch);
  return batches;
}
