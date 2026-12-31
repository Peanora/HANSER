import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ensurePipelinePackage } from '../../../lib/runtime/unity-candidate.mjs';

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
