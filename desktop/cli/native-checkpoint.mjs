import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { includeSource } from '../../lib/runtime/git-snapshot.mjs';

const digest = value => createHash('sha256').update(value).digest('hex');
const checkpointLimit = 8 * 1024 * 1024;
function identity(files) {
  const hash = createHash('sha256');
  for (const rel of [...files.keys()].sort()) {
    hash.update(JSON.stringify([rel, digest(files.get(rel))]));
  }
  return hash.digest('hex');
}

function validateEntries(task,changes) {
  const seen = new Set();
  for (const entry of changes) {
    const rel = entry.path;
    if (!includeSource(rel) || !task.canWrite(rel) || seen.has(rel) ||
        typeof entry.content !== 'string' || entry.content.includes('\0') ||
        rel === 'scripts/run-unity-tests.mjs') throw Error('invalid path');
    seen.add(rel);
  }
}

// A checkpoint is a draft, never a worker result. The only consumer is an
// already-authorized invocation for the identical run, task, scope and source.
export async function openDraft(task, before) {
  const { projectId, runId, sourceCommit, notify } = task.checkpoint || {};
  if (!projectId || !runId || !task.taskId || !task.writePaths?.length) return null;
  const home = process.env.HANSER_NATIVE_CHECKPOINT_ROOT ||
    path.join(task.hostDataDir || os.tmpdir(), 'hanser-native-drafts');
  if (!path.isAbsolute(home)) throw Error('检查点目录必须为绝对路径。');
  const repo = path.resolve(task.repoPath || task.workspace);
  const scope = [...task.writePaths].sort();
  const key = digest(JSON.stringify([projectId,runId,repo,task.taskId,sourceCommit,scope,identity(before)]));
  const dir = path.join(home, digest(JSON.stringify([projectId,runId])));
  const file = path.join(dir, key+'.json');
  const report = (status, count = 0) => notify?.({status, count, key});
  async function restore() {
    try {
      const info = await lstat(file);
      if (!info.isFile() || info.nlink !== 1 || info.size > checkpointLimit) throw Error('invalid draft');
      const data = JSON.parse(await readFile(file, 'utf8'));
      const {changes} = data;
      if (data.version !== 1 || data.key !== key || !Array.isArray(changes) || !changes.length ||
          digest(JSON.stringify(changes)) !== data.hash) throw Error('invalid draft');
      validateEntries(task,changes);
      report('restored',changes.length);
      return changes;
    } catch (err) {
      if (err.code !== 'ENOENT') report('rejected');
      return [];
    }
  }
  async function discard() {
    await rm(file,{force:true});
  }
  async function save(changes, reason) {
    if (!changes.length) {
      await discard();
      report('empty');
      return;
    }
    if (changes.some(c => typeof c.content !== 'string' || !includeSource(c.path))) throw Error('non-text draft');
    const hash = digest(JSON.stringify(changes));
    const bytes = JSON.stringify({version:1,key,hash,reason,savedAt:new Date(),changes});
    if (Buffer.byteLength(bytes) > checkpointLimit) throw Error('oversize draft');
    await mkdir(dir,{recursive:true,mode:0o700});
    const tmp = file+'.'+randomUUID();
    try {
      await writeFile(tmp,bytes,{flag:'wx',mode:0o600});
      await rename(tmp,file);
      report('saved',changes.length);
    } finally {
      await rm(tmp,{force:true});
    }
  }
  return {restore,save,discard,failed:()=>report('unavailable')};
}

// Serialize periodic saves with the before-check and terminal snapshots. Never
// mask the original failure or leave a writer racing sandbox cleanup.
export async function withDraftCapture(draft, changes, invoke) {
  if (!draft) return invoke();
  let queue = Promise.resolve();
  const save = (reason, checkedChanges) => {
    queue = queue.then(async () => draft.save(checkedChanges ?? await changes(),reason)).catch(draft.failed);
    return queue;
  };
  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try { await save('interval'); } finally { busy = false; }
  },30_000);
  timer.unref();
  try {
    const result = await invoke(checkedChanges => save('before_check',checkedChanges));
    clearInterval(timer);
    await queue;
    await draft.discard().catch(draft.failed);
    return result;
  } catch (error) {
    clearInterval(timer);
    await save('interrupted');
    throw error;
  }
}
