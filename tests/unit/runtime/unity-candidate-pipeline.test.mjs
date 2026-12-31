import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { attachConsoleErrorHints, ensurePipelinePackage } from '../../../lib/runtime/unity-candidate.mjs';

test('ensurePipelinePackage injects com.unity.pipeline into isolated candidate workspace when missing', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'hanser-unity-pipe-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(path.join(dir, 'Packages'), { recursive: true });
  const rawManifest = Buffer.from(JSON.stringify({ dependencies: { 'com.unity.ugui': '2.6.0' } }, null, 2));
  const rawLock = Buffer.from(JSON.stringify({ dependencies: {} }));
  await writeFile(path.join(dir, 'Packages/manifest.json'), rawManifest);
  await writeFile(path.join(dir, 'Packages/packages-lock.json'), rawLock);

  const files = new Map([
    ['Packages/manifest.json', rawManifest],
    ['Packages/packages-lock.json', rawLock],
  ]);
  const added = await ensurePipelinePackage(dir, files);
  assert.equal(added, true);
  assert.equal(files.has('Packages/packages-lock.json'), false);
  const disk = JSON.parse(await readFile(path.join(dir, 'Packages/manifest.json'), 'utf8'));
  assert.equal(disk.dependencies['com.unity.pipeline'], '1.2.0');
  assert.equal(disk.dependencies['com.unity.ugui'], '2.6.0');

  const second = await ensurePipelinePackage(dir, files);
  assert.equal(second, false);
});

test('attachConsoleErrorHints waives single benign Unity Licensing token refresh noise only when project has zero real errors', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'hanser-unity-lic-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const makeResult = (errorCount = 1) => ({
    ok: false,
    passedCount: 2,
    failedCount: 1,
    results: [
      { id: 'unity-editor-ready', tool: 'editor.status', ok: true },
      { id: 'unity-compile-clean', tool: 'script.recompile_status', ok: true },
      { id: 'unity-console-clean', tool: 'console.status', ok: false, summary: `MCP 控制台存在 ${errorCount} 条错误日志`, payload: { counts: { error: errorCount } } },
    ],
  });

  await writeFile(path.join(dir, 'editor.log'), [
    '[Licensing::Module] Error: Access token is unavailable; failed to update',
    '[Licensing::Client] Successfully resolved entitlement details',
  ].join('\n'), 'utf8');
  const waived = await attachConsoleErrorHints(dir, makeResult(1));
  assert.equal(waived.ok, true);
  assert.equal(waived.passedCount, 3);
  assert.equal(waived.failedCount, 0);

  await writeFile(path.join(dir, 'editor.log'), [
    '[Licensing::Module] Error: Access token is unavailable; failed to update',
    'Failed to import Assets/Foo.glb (see inspector for details)',
    '[Licensing::Client] Successfully resolved entitlement details',
  ].join('\n'), 'utf8');
  const blocked = await attachConsoleErrorHints(dir, makeResult(1));
  assert.equal(blocked.ok, false);
  assert.equal(blocked.failedCount, 1);
});
