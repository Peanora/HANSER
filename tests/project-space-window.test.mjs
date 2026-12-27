import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import * as windows from '../lib/runtime/unity-windows.mjs';

test('Unity 图形初始化失败阻止启动，分辨率预警与真实游戏窗口证据分开判读', () => {
  for (const line of ['Switching to resolution 1280x720 failed', 'Screen: DX11 could not switch resolution (1280x720 fs=0 hz=0/1)',
    'Failed to initialize graphics']) {
    assert.throws(() => windows.assertPlayerGraphics('first frame\n' + line), { code: 'unity_host_unavailable', faultOwner: 'host' });
  }
  assert.equal(windows.assertPlayerGraphics('Switching to resolution 1280x720 failed', true), 'resolution');
  assert.throws(() => windows.assertPlayerGraphics('Failed to initialize graphics', true), { code: 'unity_host_unavailable' });
  assert.equal(windows.assertPlayerGraphics('Switching to resolution 1920x1080 succeeded\nDX11 initialized'), null);
});

test('有图形冲突的旧窗口不能仅靠摘要复用，已核对窗口类型的新回执保留分辨率预警', async t => {
  const parent = await realpath(await mkdtemp(path.join(os.tmpdir(), 'space-frame-')));
  t.after(() => rm(parent, { recursive: true, force: true, maxRetries: 3 }));
  const dir = path.join(parent, 'demo');
  await mkdir(path.join(dir, 'Windows'), { recursive: true });
  const sha = name => createHash('sha256').update(name).digest('hex');
  for (const name of ['Windows.zip', 'Windows/Game.exe', 'first-frame.png']) await writeFile(path.join(dir, name), name);
  const proof = { commit: 'a'.repeat(40), dir, smoke: 'window-rendered', exeSha256: sha('Windows/Game.exe'),
    archiveSha256: sha('Windows.zip'), frameSha256: sha('first-frame.png') };
  await windows.verifyPlayerReceipt(parent, proof.commit, proof);
  await writeFile(path.join(dir, 'player.log'), 'Switching to resolution 1280x720 failed');
  await assert.rejects(windows.verifyPlayerReceipt(parent, proof.commit, proof), { code: 'unity_host_unavailable' });
  const verified = { ...proof, windowClass: 'UnityWndClass' };
  assert.equal(await windows.verifyPlayerReceipt(parent, proof.commit, verified), 'resolution');
  await writeFile(path.join(dir, 'player.log'), 'Failed to initialize graphics');
  await assert.rejects(windows.verifyPlayerReceipt(parent, proof.commit, verified), { code: 'unity_host_unavailable' });
});
