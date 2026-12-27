import { createTwoFilesPatch } from 'diff';
import { includeSource, readGitSnapshot } from '../runtime/git-snapshot.mjs';
import { candidate, clean, digest, isDelivered, list, requireInput, safeRelative } from './common.mjs';

const textFile = /\.(?:txt|md|json|[cm]?[jt]sx?|css|html?|vue|svelte|scss|py|go|rs|rb|java|kt|cs|cpp|c|h|hpp|shader|gd|sql|toml|ya?ml|xml|sh|asmdef|csproj)$/iu;
const MAX_FILE = 400000;

export function textSource(name) {
  if (!safeRelative(name) || !textFile.test(name)) return false;
  try { return includeSource(name); } catch { return false; }
}

export function artifactIndex(run) {
  return list(run.artifacts).filter(a => safeRelative(a.name)).map(a => ({
    path: a.name, title: clean(a.title), node: clean(a.nodeId ?? a.stageId), category: clean(a.kind),
    sha256: a.sha256 ?? (typeof a.content === 'string' ? digest(a.content) : ''),
    bytes: a.bytes ?? (typeof a.content === 'string' ? Buffer.byteLength(a.content) : null),
  }));
}

async function gitSource(run, only = '') {
  const commit = candidate(run);
  requireInput(commit && run.targetRepoPath && isDelivered(run), '仅从已交付的指定提交读取源码。', 409);
  return readGitSnapshot({ repoPath: run.targetRepoPath, commit,
    include: name => (!only || name === only) && textSource(name),
    signal: AbortSignal.timeout(12000), maxBytes: only ? MAX_FILE : 28 * 1024 * 1024, maxFiles: 6000 });
}

export async function sourceIndex(service, pair) {
  const { project, run } = pair;
  if (!isDelivered(run)) return { files: [], available: false, reason: '没有已核对的交付版本。' };
  try {
    if (run.executionMode === 'brownfield') {
      const files = await gitSource(run);
      return { available: true, from: 'git', files: [...files].map(([name, buf]) => ({
        path: name, category: 'source', bytes: buf.length, sha256: digest(buf),
      })) };
    }
    const info = await service.manifest(project, run);
    return { available: true, from: 'archive', files: info.files.filter(f => textSource(f.path)) };
  } catch {
    return { files: [], available: false, reason: '无法读取原始提交或已验证交付包，可能已移走或超出快照上限。' };
  }
}

export async function sourceText(service, pair, name) {
  const { project, run } = pair;
  requireInput(textSource(name), '此文件不能作为文本查看。');
  requireInput(isDelivered(run), '仅可读取已交付的版本。', 409);
  if (run.executionMode !== 'brownfield') {
    const item = await service.readArchiveFile(project, run, name);
    requireInput(item.bytes <= MAX_FILE, '文件过大，无法在线打开。', 413);
    return item.content;
  }
  const source = await gitSource(run, name).catch(() => null);
  requireInput(source, '固定提交不可用或文件过大。', 409);
  const buf = source.get(name);
  requireInput(buf && !buf.includes(0), '此提交内没有对应文本。', 404);
  return buf.toString('utf8');
}

export async function artifactText(store, run, name) {
  requireInput(safeRelative(name), '无效资料名。');
  const artifact = list(run.artifacts).find(a => a.name === name);
  requireInput(artifact, '缺少资料。', 404);
  requireInput(!(artifact.bytes > 4 * 1024 * 1024), '资料过大。', 413);
  const text = await store.readArtifactContent(artifact);
  requireInput(typeof text === 'string', '无法读取已归档资料。', 409);
  if (artifact.sha256) requireInput(digest(text) === artifact.sha256, '资料摘要已变化。', 409);
  return text;
}

export function indexChanges(left, right) {
  const index = new Map(left.map(f => [f.path, f]));
  const changes = [];
  for (const file of right) {
    const old = index.get(file.path);
    index.delete(file.path);
    if (old && old.sha256 === file.sha256) continue;
    changes.push({ path: file.path, change: old ? 'changed' : 'added', before: old?.bytes ?? 0, after: file.bytes });
  }
  for (const file of index.values()) changes.push({ path: file.path, change: 'removed', before: file.bytes, after: 0 });
  return changes;
}

export async function compareFiles(service, a, b) {
  const [left, right] = await Promise.all([sourceIndex(service, a), sourceIndex(service, b)]);
  if (!left.available || !right.available) return { available: false, files: [], reason: left.reason || right.reason };
  return { available: true, files: indexChanges(left.files, right.files), leftCount: left.files.length, rightCount: right.files.length };
}

export async function filePatch(service, a, b, name) {
  const read = async pair => {
    try { return await sourceText(service, pair, name); }
    catch (error) { if (error.status === 404) return null; throw error; }
  };
  const [old, next] = await Promise.all([read(a), read(b)]);
  requireInput(old != null || next != null, '两个版本均无该文件。', 404);
  const patch = createTwoFilesPatch('a/' + name, 'b/' + name, old ?? '', next ?? '', '', '', { context: 4, timeout: 350, maxEditLength: 5000 });
  requireInput(typeof patch === 'string', '差异过大，建议分别查看版本源码。', 413);
  return { patch };
}
