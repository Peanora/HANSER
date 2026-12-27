import { createHash } from 'node:crypto';
import { open, realpath } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { candidate, isDelivered, requireInput } from './common.mjs';
import { summaryOf } from './evidence.mjs';

// Only a controller-recorded Unity build is eligible. No user path, command,
// executable name or archive location is accepted over HTTP.
async function resolvePlayer(store, run) {
  const player = summaryOf(run).windowsPlayer;
  requireInput(isDelivered(run) && player?.commit && player.commit === candidate(run), '该运行没有绑定此候选的播放器。', 409);
  const root = await realpath(path.join(store.directory, 'unity-deliveries')).catch(() => null);
  const dir = player.dir && await realpath(player.dir).catch(() => null);
  requireInput(root && dir && path.dirname(dir) === root, '此安装下没有找到已登记的本机播放器。', 404);
  return { player, dir };
}

async function openBound(dir, name, expected) {
  requireInput(/^[a-f0-9]{64}$/u.test(expected), '没有登记文件摘要。', 409);
  const filename = path.join(dir, name);
  requireInput(await realpath(filename).catch(() => null) === filename, '文件已移动或不是原始交付文件。', 404);
  const file = await open(filename, 'r');
  try {
    const stat = await file.stat();
    requireInput(stat.isFile() && stat.size > 0 && stat.size <= 8 * 1024 ** 3, '无法读取此交付文件。', 409);
    const hash = createHash('sha256');
    for await (const chunk of file.createReadStream({ autoClose: false, start: 0, end: stat.size - 1 })) hash.update(chunk);
    const after = await file.stat();
    requireInput(after.size === stat.size && after.mtimeMs === stat.mtimeMs && hash.digest('hex') === expected, '文件摘要与交付版本不一致。', 409);
    return { file, bytes: stat.size };
  } catch (error) { await file.close(); throw error; }
}

export async function verifyPlayer(store, run) {
  const { dir, player } = await resolvePlayer(store, run);
  const results = [];
  for (const [name, expected] of [
    ['Windows.zip', player.archiveSha256], ['Windows/Game.exe', player.exeSha256], ['first-frame.png', player.frameSha256],
  ]) {
    try {
      const { file, bytes } = await openBound(dir, name, expected);
      await file.close();
      results.push({ name, status: 'passed', bytes });
    } catch (error) {
      results.push({ name, status: error.status === 409 && expected ? 'failed' : 'unknown',
        detail: error.status ? error.message : '文件暂不可读' });
    }
  }
  return { results, at: new Date().toISOString() };
}

export async function downloadPlayer(store, run, response) {
  const { dir, player } = await resolvePlayer(store, run);
  const { file, bytes } = await openBound(dir, 'Windows.zip', player.archiveSha256);
  try {
    response.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': bytes, 'Cache-Control': 'no-store',
      'Content-Disposition': 'attachment; filename="Windows-' + candidate(run).slice(0, 10) + '.zip"' });
    await pipeline(file.createReadStream({ start: 0, end: bytes - 1, autoClose: false }), response);
  } finally { await file.close(); }
}
