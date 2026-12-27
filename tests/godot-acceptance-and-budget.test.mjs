import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { resolveProjectProfile } from '../lib/stacks/registry.mjs';
import { incrementalCoderBudget } from '../lib/agentic/coder.mjs';
import { hasVerifiedArchive } from '../lib/agentic/delivery/release-policy.mjs';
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
