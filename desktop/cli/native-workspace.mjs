import { openDraft, withDraftCapture } from './native-checkpoint.mjs';
import { lstat, mkdir, mkdtemp, readdir, readFile, realpath, rm, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { isUtf8 } from 'node:buffer';
import { readGitSnapshot, includeSource, privateName, cacheName, unsafeName } from '../../lib/runtime/git-snapshot.mjs';
import { withProjectedExecutionWorkspace } from '../../lib/runtime/execution-workspace.mjs';
import { readProjectManifest } from '../../lib/runtime/project-manifest.mjs';
import { syncExternalAssetJunctions } from '../../lib/runtime/external-asset-pool.mjs';
import {
  DEFAULT_BINARY_CHANGE_BUDGET_BYTES,
  DEFAULT_MAX_BINARY_ASSET_BYTES,
  isAllowedBinaryAssetPath,
  matchesBinaryAssetMagic,
  validateBinaryAssetBuffer,
} from '../../lib/runtime/binary-assets.mjs';

export { withProjectedExecutionWorkspace };

const maxBytes = 64 * 1024 * 1024;
const maxFiles = 10_000;
const maxChangeBytes = 8 * 1024 * 1024;

function checkEntry(name, stat) {
  if (stat.isSymbolicLink() || (!stat.isDirectory() && (!stat.isFile() || stat.nlink > 1)) || unsafeName.test(name)) {
    throw Error('原生工作区包含链接、特殊文件或不安全的文件名，未导入。');
  }
}

async function isAllowedExternalLink(absolute, stat, allowedLinks) {
  if (!stat.isSymbolicLink() || !allowedLinks?.size) return false;
  const expected = allowedLinks.get(path.resolve(absolute));
  if (!expected) return false;
  const actual = await realpath(absolute).catch(() => null);
  return actual === expected;
}

async function resolveAllowedLinkMap(paths) {
  const map = new Map();
  for (const raw of paths || []) {
    const abs = path.resolve(raw);
    const target = await realpath(abs).catch(() => null);
    if (target) map.set(abs, target);
  }
  return map;
}

async function snapshot(root, { source = false, signal, allowedLinks = null } = {}) {
  const files = new Map();
  let count = 0;
  let bytes = 0;
  async function visit(relative, depth) {
    if (depth > 64) throw Error('原生工作区目录过深。');
    const names = await readdir(path.join(root, relative));
    for (const name of names) {
      signal?.throwIfAborted();
      const rel = relative ? relative + '/' + name : name;
      if (rel === '.hanser-tmp') continue;
      if (privateName.test(name)) {
        if (source) continue;
        throw Error('原生 Agent 创建了受保护的文件，未导入。');
      }
      if (++count > maxFiles) throw Error('原生工作区文件过多，请缩小项目范围。');
      const absolute = path.join(root, rel);
      const stat = await lstat(absolute);
      if (await isAllowedExternalLink(absolute, stat, allowedLinks)) continue;
      checkEntry(name, stat);
      if (stat.isDirectory()) {
        if (!cacheName.test(name)) await visit(rel, depth + 1);
        continue;
      }
      bytes += stat.size;
      if (bytes > maxBytes) throw Error('原生工作区源码超过 64 MiB，请缩小项目范围。');
      files.set(rel, await readFile(absolute, { signal }));
    }
  }
  await visit('', 0);
  return files;
}

const UNITY_IDE_FILE_RE = /^[^/]+\.(?:csproj|unityproj|sln|slnx)$/iu;
const UNITY_VSCODE_FILE_RE = /^\.vscode\/(?:settings|extensions|launch)\.json$/iu;
const UNITY_TEMP_ASSET_RE = /^Assets\/(?:InitTestScene[^/]*\.unity(?:\.meta)?|SceneDependencyCache[^/]*)$/iu;

function hasFolderEntry(map, folderPath) {
  const prefix = `${folderPath}/`;
  for (const key of map.keys()) {
    if (key.startsWith(prefix)) return true;
  }
  return false;
}

function isIgnorableUnitySidecar(rel, before, after) {
  if (!before.has('ProjectSettings/ProjectVersion.txt')) return false;
  if (UNITY_IDE_FILE_RE.test(rel) || UNITY_VSCODE_FILE_RE.test(rel) || UNITY_TEMP_ASSET_RE.test(rel)) {
    return true;
  }
  if (!before.has(rel) && /^Assets\/.+\.meta$/iu.test(rel)) {
    const target = rel.slice(0, -5);
    return after.has(target) || hasFolderEntry(after, target);
  }
  return false;
}

function isRelocatedIntoOwnedSubfolder(rel, after) {
  const slash = rel.lastIndexOf('/');
  if (slash <= 0) return false;
  const dir = rel.slice(0, slash);
  const base = rel.slice(slash + 1);
  const prefix = `${dir}/`;
  const suffix = `/${base}`;
  for (const candidate of after.keys()) {
    if (candidate.startsWith(prefix) && candidate.endsWith(suffix) && candidate.lastIndexOf('/') > slash) {
      return true;
    }
  }
  return false;
}

function classifyDeletedKey(key, after, canWrite, isUnityProject, allowDeleteRename) {
  if (isUnityProject && UNITY_TEMP_ASSET_RE.test(key)) return 'ignore';
  const isRelocatedMeta = isUnityProject && key.endsWith('.meta') && isRelocatedIntoOwnedSubfolder(key.slice(0, -5), after);
  if (isRelocatedMeta || (canWrite(key) && isRelocatedIntoOwnedSubfolder(key, after))) return 'delete';
  if (!allowDeleteRename) throw Error('原生模式暂不导入删除或重命名，请保留原文件。');
  return canWrite(key) ? 'delete' : 'out_of_scope';
}

function collectDeletedEntries(before, after, canWrite, isUnityProject, allowDeleteRename = false) {
  const deletions = [];
  const outOfScope = [];
  for (const key of before.keys()) {
    if (after.has(key)) continue;
    const verdict = classifyDeletedKey(key, after, canWrite, isUnityProject, allowDeleteRename);
    if (verdict === 'delete') deletions.push({ path: key, deleted: true });
    else if (verdict === 'out_of_scope') outOfScope.push(key);
  }
  if (outOfScope.length) {
    throw Object.assign(
      Error('原生 Agent 删除的文件超出任务写入范围，未导入。文件 ' + outOfScope.slice(0, 8).join('、')),
      { code: 'native_out_of_scope', outOfScopePaths: outOfScope },
    );
  }
  return deletions;
}

function resolveNativeChangeConfig(options) {
  const allowBinaryAssets = options?.allowBinaryAssets === true;
  return {
    allowBinaryAssets,
    maxBinaryAssetBytes: Number(options?.maxBinaryAssetBytes || DEFAULT_MAX_BINARY_ASSET_BYTES),
    changeBudget: allowBinaryAssets ? DEFAULT_BINARY_CHANGE_BUDGET_BYTES : maxChangeBytes,
  };
}

function encodeNativeChangedFile(rel, value, cfg) {
  const isText = isUtf8(value) && !value.includes(0);
  if (isText) return { path: rel, content: value.toString('utf8') };
  if (!cfg.allowBinaryAssets || !isAllowedBinaryAssetPath(rel)) throw Error('原生模式只导入 UTF-8 文本。');
  validateBinaryAssetBuffer(rel, value, cfg.maxBinaryAssetBytes);
  return { path: rel, encoding: 'base64', contentBase64: value.toString('base64') };
}

export function collectChanges(before, after, canWrite, options = {}) {
  const isUnityProject = before.has('ProjectSettings/ProjectVersion.txt');
  const changes = collectDeletedEntries(before, after, canWrite, isUnityProject, options?.allowDeleteRename === true);
  const outOfScope = [];
  const cfg = resolveNativeChangeConfig(options);
  let bytes = 0;
  for (const [rel, value] of after) {
    if (before.get(rel)?.equals(value)) continue;
    if (!canWrite(rel)) {
      if (!isIgnorableUnitySidecar(rel, before, after) && outOfScope.length < 8) outOfScope.push(rel);
      continue;
    }
    const encoded = encodeNativeChangedFile(rel, value, cfg);
    bytes += value.length;
    if (bytes > cfg.changeBudget) {
      throw Error(`原生 Agent 变更超过 ${Math.round(cfg.changeBudget / (1024 * 1024))} MiB，未导入。`);
    }
    changes.push(encoded);
  }
  if (outOfScope.length) {
    throw Object.assign(
      Error('原生 Agent 的变更超出任务写入范围，未导入。文件 ' + outOfScope.join('、')),
      { code: 'native_out_of_scope', outOfScopePaths: outOfScope },
    );
  }
  return changes;
}

function candidateSnapshot(files = []) {
  const result = new Map();
  let bytes = 0;
  for (const file of files) {
    if (!includeSource(file.path)) continue;
    const value = Buffer.from(file.content);
    bytes += value.length;
    if (bytes > maxBytes || result.size >= maxFiles || result.has(file.path)) throw Error('候选快照过大或含重复路径。');
    result.set(file.path, value);
  }
  return result;
}

const VISUAL_QA_OVERLAY_DIRS = ['visual-qa', 'Assets/Tests/VisualQA', 'Saved/Screenshots', 'test-results', 'playwright-report'];
const MAX_VISUAL_QA_OVERLAY_FILES = 12;

async function overlaySinglePng(before, repoPath, rel, signal) {
  const clean = String(rel || '').trim().replaceAll('\\', '/').replace(/^\.\//u, '');
  if (!clean || !/\.png$/iu.test(clean) || before.has(clean) || !includeSource(clean)) return false;
  const buf = await readFile(path.join(repoPath, clean), { signal }).catch(() => null);
  if (!buf || !matchesBinaryAssetMagic(clean, buf) || buf.length > DEFAULT_MAX_BINARY_ASSET_BYTES) return false;
  before.set(clean, buf);
  return true;
}

async function discoverVisualQaPngs(before, repoPath) {
  const discovered = [];
  for (const dirRel of VISUAL_QA_OVERLAY_DIRS) {
    const absDir = path.join(repoPath, dirRel);
    let names = [];
    try { names = await readdir(absDir); } catch { continue; }
    for (const name of names) {
      if (!/\.png$/iu.test(name)) continue;
      const rel = `${dirRel}/${name}`;
      if (before.has(rel)) continue;
      const info = await lstat(path.join(absDir, name)).catch(() => null);
      if (info?.isFile()) discovered.push({ rel, mtimeMs: info.mtimeMs || 0 });
    }
  }
  return discovered.sort((a, b) => b.mtimeMs - a.mtimeMs || a.rel.localeCompare(b.rel, 'en'));
}

async function overlayVisualQaScreenshots(before, repoPath, signal, priorityPaths = []) {
  if (!repoPath) return;
  let added = 0;
  for (const rel of Array.isArray(priorityPaths) ? priorityPaths : []) {
    if (added >= MAX_VISUAL_QA_OVERLAY_FILES) return;
    if (await overlaySinglePng(before, repoPath, rel, signal)) added += 1;
  }
  const discovered = await discoverVisualQaPngs(before, repoPath);
  for (const item of discovered) {
    if (added >= MAX_VISUAL_QA_OVERLAY_FILES) break;
    if (await overlaySinglePng(before, repoPath, item.rel, signal)) added += 1;
  }
}

async function readOnlySource(scope, signal) {
  const before = scope.repoPath
    ? await readGitSnapshot({ ...scope, include: includeSource, maxFiles, maxBytes, signal })
    : candidateSnapshot(scope.files);
  if (scope.repoPath && scope.includeVisualQa !== false) {
    await overlayVisualQaScreenshots(before, scope.repoPath, signal, scope.visualQaPaths);
  }
  return before;
}

async function readUnchanged(cwd, before, signal, execute) {
  const response = await execute(cwd, before);
  signal?.throwIfAborted();
  const after = await snapshot(cwd, { signal });
  if (before.size !== after.size || [...before].some(([key, data]) => !after.get(key)?.equals(data))) {
    throw Error('只读任务修改了快照，已拒绝该结果。');
  }
  return response;
}

export async function withReadOnlyCopy(scope, signal, execute) {
  const before = await readOnlySource(scope, signal);
  return withSnapshot(before, signal, cwd => readUnchanged(cwd, before, signal, execute));
}

/** A read-only snapshot kept for several calls. CLIs find a conversation by its directory. */
export async function openReadOnlyCopy(scope, signal) {
  const before = await readOnlySource(scope, signal);
  const cwd = await mkdtemp(path.join(tmpdir(), 'tf-seat-'));
  try {
    await fillSnapshot(cwd, before, signal);
  } catch (error) {
    await removeSnapshotDir(cwd);
    throw error;
  }
  return {
    run: (runSignal, execute) => readUnchanged(cwd, before, runSignal, execute),
    close: () => removeSnapshotDir(cwd),
  };
}

const TRANSIENT_CLEANUP_CODES = new Set(['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY']);

export async function removeSnapshotDir(cwd, rmImpl = rm) {
  try {
    await rmImpl(cwd, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
    return true;
  } catch (error) {
    if (TRANSIENT_CLEANUP_CODES.has(error?.code)) {
      console.warn(`[native-workspace] 临时快照清理延迟（${error.code}）：${cwd}`);
      return false;
    }
    throw error;
  }
}

async function fillSnapshot(cwd, before, signal) {
  await mkdir(path.join(cwd, '.hanser-tmp'));
  for (const [rel, value] of before) {
    signal?.throwIfAborted();
    const target = path.join(cwd, rel);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, value, { flag: 'wx', signal });
  }
}

async function withSnapshot(before, signal, execute) {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tf-native-'));
  try {
    await fillSnapshot(cwd, before, signal);
    return await execute(cwd);
  } finally {
    await removeSnapshotDir(cwd);
  }
}

async function mountCopyExternalLinks(root, cwd, externalAssets, allowedSourceLinks) {
  const copyLinkTargets = new Map();
  if (!allowedSourceLinks.size && !externalAssets?.length) return copyLinkTargets;
  const copyLinks = await syncExternalAssetJunctions(root, cwd, externalAssets);
  await copyLinks.remount();
  for (const srcAbs of copyLinks.skipResolvedPaths) {
    const rel = path.relative(root, srcAbs);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) continue;
    const destAbs = path.resolve(cwd, rel);
    const targetReal = await realpath(destAbs).catch(() => null);
    if (targetReal) copyLinkTargets.set(destAbs, targetReal);
  }
  return copyLinkTargets;
}

async function unlinkCopyLinks(copyLinkTargets) {
  for (const linkAbs of copyLinkTargets.keys()) {
    const st = await lstat(linkAbs).catch(() => null);
    if (st?.isSymbolicLink()) await unlink(linkAbs).catch(() => {});
  }
}

// The CLI has exited before the second walk. Reject the entire change set
// on a policy violation or a concurrent edit, before passing data to HANSER.
export async function withNativeCopy(task, signal, execute) {
  const { workspace, canWrite, allowBinaryAssets = false, maxBinaryAssetBytes } = task;
  if (!workspace || !path.isAbsolute(workspace) || typeof canWrite !== 'function') throw Error('缺少原生编码工作区。');
  const root = await realpath(workspace);
  const manifest = await readProjectManifest(root).catch(() => null);
  const sourceLinks = await syncExternalAssetJunctions(root, root, manifest?.externalAssets);
  const allowedSourceLinks = await resolveAllowedLinkMap(sourceLinks.skipResolvedPaths);
  const before = await snapshot(root, { source: true, signal, allowedLinks: allowedSourceLinks });
  // Only the disposable copy gets a fail-fast runner. The host validates the original.
  const runner = 'scripts/run-unity-tests.mjs';
  const guarded = new Map(before);
  if (before.has('ProjectSettings/ProjectVersion.txt') && before.has(runner)) {
    guarded.set(runner, Buffer.from("console.error('HANSER_HOST_ONLY: Unity tests run on the HANSER host.'); process.exit(2);"));
  }
  const draft = await openDraft(task,before);
  const restored = await draft?.restore() || [];
  const initial = new Map(guarded);
  for (const entry of restored) initial.set(entry.path, Buffer.from(entry.content));
  return withSnapshot(initial, signal, async cwd => {
    const copyLinkTargets = await mountCopyExternalLinks(root, cwd, manifest?.externalAssets, allowedSourceLinks);
    const readOnlyExternalDirs = [...new Set(copyLinkTargets.values())];
    async function delta(token) {
      const after = await snapshot(cwd, { signal:token, allowedLinks: copyLinkTargets });
      if (guarded.get(runner) !== before.get(runner) && !guarded.get(runner).equals(after.get(runner) || Buffer.alloc(0))) {
        throw Error('不能在原生编码副本中改写宿主 Unity 验证入口。');
      }
      return collectChanges(guarded, after, canWrite, { allowBinaryAssets, maxBinaryAssetBytes });
    }
    try {
      return await withDraftCapture(draft, () => delta(undefined), async saveDraft => {
        const result = await execute(cwd, {
          readOnlyExternalDirs, saveDraft, restored:restored.length,
          validateChanges: () => delta(signal),
        });
        signal?.throwIfAborted();
        const changes = await delta(signal);
        const current = await snapshot(root, { source: true, signal, allowedLinks: allowedSourceLinks });
        if (before.size !== current.size || [...before].some(([key, data]) => !current.get(key)?.equals(data))) {
          throw Error('执行期间源文件发生变化，未导入原生变更。');
        }
        return { ...result, changes };
      });
    } finally {
      await unlinkCopyLinks(copyLinkTargets);
    }
  });
}
