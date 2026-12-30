import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdtemp, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createUnityHotRunner } from './unity-hot-runner.mjs';
import { startProbeEditor } from './unity-probe-editor.mjs';
import { beginUnityCache } from './unity-library-cache.mjs';
import { probeCacheRoot } from './unity-probe-cache.mjs';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');

// Only existing C# files can change in place. New/deleted files, package, asset,
// version, assembly or mount changes invalidate the whole disposable editor.
async function capture(cwd, skip, projected = null) {
  const inputs = new Map();
  const changes = [];
  async function visit(dir) {
    for (const name of await readdir(dir)) {
      const file = path.join(dir,name);
      if (skip.has(file)) continue;
      const stat = await lstat(file);
      if (stat.isDirectory()) {
        await visit(file);
        continue;
      }
      if (!stat.isFile()) throw Error('Unexpected source link in Unity probe');
      if (/\.cs$/iu.test(name)) {
        const bytes = await readFile(file);
        const hash = digest(bytes);
        inputs.set(file,hash);
        if (projected && projected.get(file) !== hash) changes.push({name:path.relative(cwd,file),bytes});
      } else inputs.set(file,[stat.size,stat.mtimeMs,stat.ctimeMs].join(':'));
    }
  }
  await visit(cwd);
  return {inputs,changes};
}

async function isCurrent(state,cwd) {
  const {inputs} = await capture(cwd,state.skip);
  if (inputs.size !== state.inputs.size) return false;
  for (const [key,value] of inputs) {
    if (state.inputs.get(key) !== value) return false;
    if (!/\.cs$/iu.test(key)) continue;
    const dest = path.join(state.root,path.relative(cwd,key));
    if (path.relative(dest,await realpath(dest)) || digest(await readFile(dest)) !== value) return false;
  }
  return true;
}

async function patch(root,changes) {
  for (const {name,bytes} of changes) {
    const dest = path.join(root,name);
    if (path.relative(dest,await realpath(dest)) || !(await lstat(dest)).isFile()) throw Error('Unsafe Unity probe target');
    const temp = dest+'.'+randomUUID()+'~';
    await writeFile(temp,bytes,{flag:'wx'});
    await rename(temp,dest);
  }
}

async function sync(state, cwd) {
  const {inputs,changes} = await capture(cwd,state.skip,state.inputs);
  if (inputs.size !== state.inputs.size) return null;
  for (const [key,value] of inputs) {
    if (!state.inputs.has(key) || (state.inputs.get(key)!==value && !/\.cs$/iu.test(key))) return null;
  }
  await patch(state.root,changes);
  state.inputs = inputs;
  return changes.length;
}

async function startSession(options, adapters) {
  const {cwd,repoPath,dataDir,signal} = options;
  const dir = await mkdtemp(path.join(os.tmpdir(),'tf-diag-'));
  let probe, runner;
  async function dispose() {
    await runner?.dispose();
    await probe?.cleanup();
    await rm(dir,{recursive:true,force:true,maxRetries:8,retryDelay:150});
  }
  try {
    probe = await adapters.prepare(cwd,repoPath,dir);
    const {project,mounts,skip} = probe;
    const root = await realpath(project);
    const {inputs} = await capture(cwd,skip);
    // Read a diagnostic seed once. An instrumented editor never publishes caches.
    const cache = await beginUnityCache(project,repoPath || cwd,await probeCacheRoot(mounts,dataDir));
    signal.throwIfAborted();
    const ownedBridge = await (adapters.start || startProbeEditor)({project,dir,parseResult:adapters.parseResult});
    runner = createUnityHotRunner({projectPath:project,ownedBridge,idleTimeoutMs:adapters.idleTimeoutMs});
    return {root,runner,dispose,inputs,skip,cache};
  } catch (error) {
    await dispose();
    throw error;
  }
}

async function runSession(state,options,reused,changed,timeoutMs) {
  const {signal,platform,testFilter} = options;
  const run = action => state.runner.runIncremental({action,signal,testFilter,timeoutMs});
  const refresh = changed ? await run('refresh') : null;
  const result = refresh && !refresh.ok ? refresh : await run(platform.toLowerCase());
  if (result.mode !== 'bridge') throw Error('Unity probe unavailable');
  return {...result,probeMode:'hot',sessionReused:reused,refreshedFiles:changed,
    cacheRestoreMs:reused ? 0 : state.cache.timings.cacheRestoreMs};
}

// Owned by a single Worker bridge, never shared between worktrees or verification lanes.
export function createProbeSession(adapters) {
  const controller = new AbortController();
  let state, pending = Promise.resolve(), disabled = false;
  async function close() {
    const old = state;
    state = null;
    await old?.dispose();
  }
  async function execute(request) {
    const start = Date.now();
    const signal = request.signal ? AbortSignal.any([request.signal,controller.signal]) : controller.signal;
    signal.throwIfAborted();
    const options = {...request,signal};
    if (!disabled) {
      try {
        const changes = state && !state.runner.retired ? await sync(state,options.cwd) : null;
        if (changes === null) {
          await close();
          state = await startSession(options,adapters);
        }
        signal.throwIfAborted();
        const result = await runSession(state,options,changes !== null,changes || 0,adapters.timeout);
        signal.throwIfAborted();
        if ((result.ok || result.cleanTestFailure) && !await isCurrent(state,options.cwd).catch(()=>false)) {
          await close();
          return {ok:false,stale:true,error:'Unity probe inputs changed during test',durationMs:Date.now()-start};
        }
        if (!result.ok && !result.cleanTestFailure) await close();
        return {...result,durationMs:Date.now()-start};
      } catch (error) {
        disabled = true;
        await close();
        signal.throwIfAborted();
        if (error.name === 'TimeoutError') return {ok:false,timedOut:true,error:error.message,durationMs:Date.now()-start};
      }
    }
    const fallback = await adapters.cold(options);
    return {...fallback,probeMode:'cold_fallback',durationMs:Date.now()-start};
  }
  return {
    run(options) {
      const result = pending.then(()=>execute(options));
      pending = result.catch(()=>undefined);
      return result;
    },
    async dispose() {
      controller.abort();
      await pending;
      await close();
    },
  };
}
