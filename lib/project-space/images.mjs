import { open, realpath } from 'node:fs/promises';
import path from 'node:path';
import { HttpError } from '../core/documents.mjs';
import { candidate, digest, list, safeRelative } from './common.mjs';
import { summaryOf } from './evidence.mjs';
import { recordedGraphicsIssue } from '../runtime/unity-windows.mjs';
import { readGitSnapshot } from '../runtime/git-snapshot.mjs';

const MAX_IMAGE = 6 * 1024 * 1024;
const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

export function imageList(run) {
  const commit = candidate(run);
  const qa = run.brownfieldState?.visualQa;
  const player = summaryOf(run).windowsPlayer;
  const images = [];
  if (!commit) return images;
  if (qa?.candidateCommit === commit) {
    for (const shot of list(qa.screenshots)) {
      if (!shot.valid || shot.isBlankOrUniform || shot.bytes > MAX_IMAGE || !safeRelative(shot.path)) continue;
      if (!/^visual-qa\/.+\.png$/iu.test(shot.path) || !/^[a-f0-9]{64}$/u.test(shot.sha256)) continue;
      images.push({ kind: 'capture', name: shot.path, sha256: shot.sha256, width: shot.width, height: shot.height });
    }
  }
  if (player?.commit === commit && /^[a-f0-9]{64}$/u.test(player.frameSha256)) {
    images.push({ kind: 'player', name: 'first-frame.png', sha256: player.frameSha256 });
  }
  return orderShots(images);
}

function orderShots(images) {
  const rank = item => {
    if (item.kind === 'player') return 4;
    if (/(?:player|gameplay|overview|home|main|hero)/iu.test(item.name)) return 0;
    if (/(?:night|driving|battle|combat|dashboard|map|level|scene|dusk|overview)/iu.test(item.name)) return 1;
    return 2;
  };
  const sorted = images.sort((a, b) => rank(a) - rank(b));
  const first = sorted[0];
  const variety = sorted.find(i => rank(i) > rank(first) && rank(i) < 4);
  if (variety) sorted.splice(1, 0, ...sorted.splice(sorted.indexOf(variety), 1));
  const unique = sorted.filter((item, i, rows) => i === rows.findIndex(s => s.sha256 === item.sha256));
  const player = sorted.find(item => item.kind === 'player');
  const selected = unique.slice(0, 32);
  if (player && !selected.some(item => item.sha256 === player.sha256)) selected[31] = player;
  return selected;
}

async function boundedRead(root, name) {
  const base = await realpath(root);
  const filename = await realpath(path.resolve(base, name));
  const relative = path.relative(base, filename);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return null;
  const file = await open(filename, 'r');
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > MAX_IMAGE) return null;
    const bytes = Buffer.alloc(stat.size);
    const read = await file.read(bytes, 0, bytes.length, 0);
    return read.bytesRead === stat.size ? bytes : null;
  } finally { await file.close(); }
}

function valid(bytes, image) {
  if (!bytes || bytes.length < 33 || !bytes.subarray(0, 8).equals(png) || bytes.toString('ascii', 12, 16) !== 'IHDR') return false;
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  return width > 0 && height > 0 && width * height <= 36000000 && digest(bytes) === image.sha256;
}

async function playerDirectory(store, run) {
  const dir = summaryOf(run).windowsPlayer.dir;
  if (!dir) return null;
  const base = await realpath(path.join(store.directory, 'unity-deliveries'));
  const local = await realpath(dir);
  return path.dirname(local) === base && !path.basename(local).startsWith('.') ? local : null;
}

async function readPlayer(store, run, image) {
  const dir = await playerDirectory(store, run);
  return dir && boundedRead(dir, image.name);
}

export async function inspectPlayerFrame(store, run) {
  const player = summaryOf(run).windowsPlayer;
  if (!player?.commit || candidate(run) !== player.commit || !/^[a-f0-9]{64}$/u.test(player.frameSha256)) return null;
  const dir = await playerDirectory(store, run).catch(() => null);
  if (!dir) return null;
  const bytes = await boundedRead(dir, 'first-frame.png').catch(() => null);
  if (!valid(bytes, { sha256: player.frameSha256 })) return null;
  const issue = await recordedGraphicsIssue(dir).catch(() => null);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20),
    logIssue: issue || (player.logIssue === 'resolution' ? 'resolution' : null) };
}

async function readShot(run, image) {
  if (run.worktreePath) {
    const bytes = await boundedRead(run.worktreePath, image.name).catch(() => null);
    if (valid(bytes, image)) return bytes;
  }
  if (!run.targetRepoPath) return null;
  const snapshot = await readGitSnapshot({ repoPath: run.targetRepoPath, commit: candidate(run),
    include: name => name === image.name, maxBytes: MAX_IMAGE, maxFiles: 1, signal: AbortSignal.timeout(5000) });
  return snapshot.get(image.name);
}

export async function boundImage(store, run, hash) {
  const image = imageList(run).find(item => item.sha256 === hash);
  if (!image) throw new HttpError(404, '此版没有登记该图片。');
  const bytes = await (image.kind === 'player' ? readPlayer(store, run, image) : readShot(run, image)).catch(() => null);
  if (!valid(bytes, image)) throw new HttpError(404, '截图不可用或摘要已变化。');
  return bytes;
}
