import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { attachUnityTimeoutLogTail } from '../../lib/agentic/brownfield/verification.mjs';
import { classifyFailure } from '../../lib/agentic/workflow/failure-policy.mjs';
import { infrastructureAction, recoveryDecision } from '../../lib/agentic/workflow/supervisor-recovery.mjs';

test('Unity PlayMode ETIMEDOUT after test execution routes to diagnose instead of transient infra recheck', () => {
  const stderr = [
    'UnityEngine.TestTools.EnumerableTestMethodCommand/<ExecuteEnumerableAndRecordExceptions>d__4:MoveNext ()',
    'Error: spawnSync C:\\Program Files\\Unity\\Hub\\Editor\\6000.6.5f1\\Editor\\Unity.exe ETIMEDOUT',
    "  spawnargs: ['-batchmode', '-runTests', '-testPlatform', 'PlayMode']",
  ].join('\n');
  const testResult = {
    ok: false,
    actualExecuted: true,
    timedOut: false,
    stdout: '[unity-tests] EditMode total=99 passed=99 failed=0 skipped=0\n[unity-tests] PlayMode total=undefined',
    stderr,
  };
  const state = {
    brownfield: {
      headCommitSha: 'ee82c482d99f4ff2f64806a01a37e784633b7582',
      testResult,
    },
    recoveryLog: [],
  };
  const err = Object.assign(Error('集成测试失败 ' + stderr), { code: 'coding_verification_failed' });

  assert.equal(infrastructureAction(state, err.message), null);
  const classified = classifyFailure({ error: err, nodeId: 'api_test', testResult });
  assert.equal(classified.failureClass, 'code_or_asset_defect');

  const ctx = { state, run: { enableAutoRework: true, maxAutoReworkRounds: 10 }, graph: { maxReworkRounds: 3 } };
  const decision = recoveryDecision(ctx, 'coding', err, { targetNodeId: 'coding', maxRounds: 5 });
  assert.equal(decision.action, 'diagnose');
  assert.equal(decision.failureClass, 'code_or_asset_defect');
});

test('non-test network ETIMEDOUT still classifies as infra_or_runtime_fault', () => {
  const err = Object.assign(Error('connect ETIMEDOUT 10.0.0.1:443'), { code: 'ETIMEDOUT' });
  const classified = classifyFailure({ error: err, nodeId: 'coding' });
  assert.equal(classified.failureClass, 'infra_or_runtime_fault');
});

test('a legacy timeout lookup cannot claim a PID-bound report from another process', async t => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'hanser-unity-foreign-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const logs = path.join(dir, 'Logs', 'hanser-verify');
  mkdirSync(logs, { recursive: true });
  writeFileSync(path.join(logs, 'unity-playmode-12345-6789.log'), 'another process');
  const result = await attachUnityTimeoutLogTail(dir, { ok: false, timedOut: true, stderr: 'ETIMEDOUT' });
  assert.equal(result.stderr, 'ETIMEDOUT');
  assert.equal(result.diagnostics, undefined);
});

test('attachUnityTimeoutLogTail captures newest Unity log tail before ephemeral workspace cleanup', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'hanser-unity-timeout-tail-'));
  try {
    const logDir = path.join(dir, 'Logs', 'taskflow-verify');
    mkdirSync(logDir, { recursive: true });
    writeFileSync(
      path.join(logDir, 'unity-playmode-12345.log'),
      [
        'Loaded scene Assets/Scenes/NeonDistrict.unity',
        'V23EndToEndExperiencePlayModeTests.cs:893',
        '[续玩] 初始化完成 帧=14 实时=0.896s 时间倍率=0 输入=False',
      ].join('\n'),
    );
    const enriched = await attachUnityTimeoutLogTail(dir, {
      ok: false,
      timedOut: false,
      stderr: 'Error: spawnSync Unity.exe ETIMEDOUT',
      diagnostics: '',
    });
    assert.equal(enriched.timedOut, true);
    assert.match(enriched.stderr, /\[unity-timeout-log-tail unity-playmode-12345\.log\]/);
    assert.match(enriched.stderr, /时间倍率=0/);
    assert.match(enriched.diagnostics, /V23EndToEndExperiencePlayModeTests\.cs:893/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
