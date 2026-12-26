import { constants } from 'node:fs';
import path from 'node:path';
import {createHash, randomUUID} from 'node:crypto';
import {copyFile, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, rmdir, utimes, writeFile} from 'node:fs/promises';

const hash = data => createHash('sha256').update(data).digest('hex');
// Exclude Library/Bee: Bee/Tundra DAGs embed absolute temp-workspace paths that crash cross-directory compilation.
const allowed = new Set(['Artifacts','DataStore','Pipeline','ArtifactDB','SourceAssetDB','ShaderCache','PackageCache','BuildPlayerData']);
const transient = /^(?:UnityLockfile|EditorInstance\.json|Bee|TempArtifacts|Temp|TempCache|Logs|obj|.*\.(?:pid|lock|tmp|log)|.*-lock)$/iu;

export function computeUnityLibrarySeedKey({unityVersion, externalAssetsHash, packagesLockHash}) {
  return hash(JSON.stringify([unityVersion,externalAssetsHash,packagesLockHash]));
}

// Native copies intentionally omit private .taskflow files. Keep the same
// project identity without copying the manifest into the worker sandbox.
async function manifestIdentity(project,repo) {
  for (const root of new Set([project,repo])) {
    try { return await readFile(path.join(root,'.taskflow/project.json'),'utf8'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  return '';
}

export async function unitySeedOptions(projectPath,repoPath,cacheRoot=process.env.TASKFLOW_UNITY_CACHE_ROOT) {
  if (!cacheRoot || !path.isAbsolute(cacheRoot)) return null;
  try {
    const version = await readFile(path.join(projectPath,'ProjectSettings/ProjectVersion.txt'),'utf8');
    const unityVersion = /^m_EditorVersion:\s*(\S+)/mu.exec(version)?.[1];
    if (!unityVersion) return null;
    const lock = await readFile(path.join(projectPath,'Packages/packages-lock.json'));
    const config = await manifestIdentity(projectPath,repoPath);
    const externalAssetsHash = hash(JSON.stringify([config,process.env.TASKFLOW_EXTERNAL_ASSETS_HASH]));
    const seedKey = computeUnityLibrarySeedKey({unityVersion,externalAssetsHash,packagesLockHash:hash(lock)});
    return {projectPath,cacheRoot:path.join(cacheRoot,hash(path.resolve(repoPath))),seedKey};
  } catch { return null; }
}

async function entries(dir) {
  try {
    const stat = await lstat(dir);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw Error('Unsafe Unity cache directory');
    return await readdir(dir);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function copyClean(source,target,names) {
  for (const name of names) {
    if (transient.test(name)) continue;
    const from = path.join(source,name);
    const to = path.join(target,name);
    const stat = await lstat(from);
    if (stat.isSymbolicLink()) continue;
    if (stat.isDirectory()) {
      await mkdir(to);
      await copyClean(from,to,await readdir(from));
    } else if (stat.isFile()) {
      await copyFile(from,to,constants.COPYFILE_FICLONE);
      await utimes(to,stat.atime,stat.mtime);
    }
  }
}

export async function currentSeed(seed) {
  try {
    const id = await readFile(seed+'.current','utf8');
    if (!/^[a-f0-9-]{36}$/u.test(id)) throw Error('Invalid Unity cache pointer');
    return seed+'.'+id;
  } catch (error) {
    if (error.code === 'ENOENT') return seed;
    throw error;
  }
}

async function publish(tmp,target,save) {
  if (!save) {
    const existing = await entries(target);
    if (existing?.length) return false;
    if (existing) await rmdir(target);
    await rename(tmp,target);
    return true;
  }
  // Publish a complete generation with one atomic file replacement on Windows.
  const prior = await currentSeed(target);
  const id = randomUUID();
  const generation = target+'.'+id;
  const pointer = generation+'.current';
  await rename(tmp,generation);
  try {
    await writeFile(pointer,id,{flag:'wx'});
    await rename(pointer,target+'.current');
  } catch (error) {
    await rm(generation,{recursive:true,force:true});
    await rm(pointer,{force:true});
    throw error;
  }
  if (prior !== target) await rm(prior,{recursive:true,force:true,maxRetries:3}).catch(()=>false);
  return true;
}

export const packageDll = name => /^(?:Unity(?:Engine|Editor)?\.[\w.-]+|nunit\.framework)\.dll$/iu.test(name) && !/\.ref\.dll$/iu.test(name);

async function snapshotReferences(source,tmp) {
  const dir = path.join(source,'ScriptAssemblies');
  const names = (await entries(dir) || []).filter(packageDll);
  if (!names.length) return;
  const target = path.join(tmp,'ReferenceAssemblies');
  await mkdir(target);
  for (const name of names) {
    const file = path.join(dir,name);
    if ((await lstat(file)).isFile()) await copyFile(file,path.join(target,name));
  }
}

async function hasBlob(dir) {
  for (const entry of await entries(dir) || []) {
    const target = path.join(dir,entry);
    const stat = await lstat(target);
    if (stat.isFile() && stat.size > 0) return true;
    if (stat.isDirectory() && await hasBlob(target)) return true;
  }
  return false;
}

async function imported(dir) {
  for (const name of ['ArtifactDB','SourceAssetDB']) {
    const stat = await lstat(path.join(dir,name)).catch(()=>null);
    if (!stat?.isFile() || !stat.size) return false;
  }
  for (const name of ['DataStore','Artifacts']) {
    if (await hasBlob(path.join(dir,name))) return true;
  }
  return false;
}

function assertSeparate(a,b) {
  const relative = path.relative(a,b);
  if (!relative || relative === '..' || (!relative.startsWith('..'+path.sep) && !path.isAbsolute(relative))) {
    throw Error('Unity seed and Library must be separate');
  }
}

async function transfer({projectPath,cacheRoot,seedKey,dryRun=false,requireImport=false},save) {
  if (!/^[a-z0-9_-]+$/iu.test(seedKey)) throw Error('Invalid Unity seed key');
  const library = path.join(projectPath,'Library');
  const seed = path.join(cacheRoot,seedKey);
  const [source,target] = save ? [library,seed] : [await currentSeed(seed),library];
  assertSeparate(source,target);
  assertSeparate(target,source);
  if (!save && (await entries(target))?.length) return false;
  const available = await entries(source) || [];
  const names = available.filter(name=>allowed.has(name) || (save && name==='ScriptAssemblies'));
  if (!names.length || dryRun) return Boolean(names.length);
  await mkdir(path.dirname(target),{recursive:true});
  const tmp = await mkdtemp(target+'.staging-');
  try {
    await copyClean(source,tmp,names.filter(name=>allowed.has(name)));
    if (save) await snapshotReferences(source,tmp);
    if (!(await readdir(tmp)).length) return false;
    if (requireImport && !await imported(tmp)) return false;
    return await publish(tmp,target,save);
  } finally {
    await rm(tmp,{recursive:true,force:true});
  }
}

export async function seedUnityLibrary(options) {
  try { return await transfer(options,false); }
  catch (error) {
    // A concurrent publisher may have retired the generation we were reading.
    if (error.code !== 'ENOENT') throw error;
    return transfer(options,false);
  }
}
export const saveUnityLibrarySeed = options => transfer(options,true);

function canPublish(ok,result) {
  return (ok === true || result.cleanTestFailure === true) && !result.timedOut && !result.aborted
    && !result.killed && !result.stopReason && !result.signal && result.terminationConfirmed !== false;
}

export async function beginUnityCache(projectPath,repoPath,cacheRoot) {
  const seed = await unitySeedOptions(projectPath,repoPath,cacheRoot);
  const telemetry = {seeded:false,saved:false,cacheKey:seed?.seedKey ?? null};
  if (seed) telemetry.seeded = await seedUnityLibrary(seed).catch(error=>{
    telemetry.restoreError = error.code || 'invalid_generation';
    return false;
  });
  return {
    telemetry,
    async finish(ok,log,result={}) {
      if (seed && canPublish(ok,result)) {
        telemetry.saved = await saveUnityLibrarySeed({...seed,requireImport:!ok}).catch(error=>{
          telemetry.saveError = error.code || 'invalid_generation';
          return false;
        });
      }
      if (cacheRoot || process.env.TASKFLOW_UNITY_CACHE_ROOT) log?.('unity_library_cache '+JSON.stringify(telemetry));
    },
  };
}

export async function withUnityCache(projectPath,repoPath,verify,log) {
  const cache = await beginUnityCache(projectPath,repoPath);
  const result = await verify(projectPath);
  await cache.finish(result.ok,log,result);
  return {...result,libraryCacheHit:cache.telemetry.seeded,unityCache:cache.telemetry};
}
