import { constants } from 'node:fs';
import path from 'node:path';
import {createHash, randomUUID} from 'node:crypto';
import {copyFile, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, rmdir, utimes, writeFile} from 'node:fs/promises';

const hash = data => createHash('sha256').update(data).digest('hex');
// Exclude Library/Bee: Bee/Tundra DAGs embed absolute temp-workspace paths that crash cross-directory compilation.
const allowed = new Map(['Artifacts','DataStore','Pipeline','ArtifactDB','SourceAssetDB','ShaderCache','PackageCache','BuildPlayerData']
  .map(name=>[name.toLowerCase(),name]));
const transient = /^(?:UnityLockfile|EditorInstance\.json|Bee|TempArtifacts|Temp|TempCache|Logs|obj|.*\.(?:pid|lock|tmp|log)|.*-lock)$/iu;

export function computeUnityLibrarySeedKey({unityVersion, externalAssetsHash, packagesLockHash}) {
  return hash(JSON.stringify([unityVersion,externalAssetsHash,packagesLockHash]));
}

import { manifestSource, unitySetting } from './project-compat.mjs';

async function manifestIdentity(project,repo) {
  for (const root of new Set([project,repo])) {
    const manifest=await manifestSource(root);
    if (manifest) return manifest.raw;
  }
  return '';
}

export async function unitySeedOptions(projectPath,repoPath,cacheRoot=unitySetting('UNITY_CACHE_ROOT')) {
  if (!cacheRoot || !path.isAbsolute(cacheRoot)) return null;
  try {
    const version = await readFile(path.join(projectPath,'ProjectSettings/ProjectVersion.txt'),'utf8');
    const unityVersion = /^m_EditorVersion:\s*(\S+)/mu.exec(version)?.[1];
    if (!unityVersion) return null;
    const lock = await readFile(path.join(projectPath,'Packages/packages-lock.json'));
    const config = await manifestIdentity(projectPath,repoPath);
    const externalAssetsHash = hash(JSON.stringify([config,unitySetting('EXTERNAL_ASSETS_HASH')]));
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

async function copyBlob(from,to) {
  try { await copyFile(from,to,constants.COPYFILE_FICLONE); }
  catch (error) {
    // Some filesystems reject clone requests without performing the normal copy fallback.
    if (!['EINVAL','ENOTSUP','EOPNOTSUPP'].includes(error.code)) throw error;
    await copyFile(from,to);
  }
}

async function copyCleanEntry(source,target,name,root) {
  if (transient.test(name)) return;
  const from=path.join(source,name);
  const to=path.join(target,root ? allowed.get(name.toLowerCase()) : name);
  const stat=await lstat(from);
  if (stat.isSymbolicLink()) return;
  if (stat.isDirectory()) {
    await mkdir(to);
    return {from,to};
  }
  if (stat.isFile()) {
    await copyBlob(from,to);
    await utimes(to,stat.atime,stat.mtime);
  }
}

// Limit copying to four entries across the tree. Drain a failed batch before
// removing its staging directory, including on Windows with live file handles.
async function copyClean(source,target,names,root=false) {
  const dirs=[];
  for (let i=0;i<names.length;i+=4) {
    const batch=names.slice(i,i+4).map(name=>copyCleanEntry(source,target,name,root));
    for (const item of await Promise.allSettled(batch)) {
      if (item.status==='rejected') throw item.reason;
      if (item.value) dirs.push(item.value);
    }
  }
  for (const {from,to} of dirs) await copyClean(from,to,await readdir(from));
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

// Only the controller's own template import can register these package DLLs.
// The optional editor-free diagnostic never seeds a verifier or copies game code.
const templateRoots = new Map();

async function referenceIdentity(project) {
  const files = ['ProjectSettings/ProjectVersion.txt','Packages/manifest.json','Packages/packages-lock.json'];
  const digests = await Promise.all(files.map(async file => hash(await readFile(path.join(project,file)))));
  return hash(JSON.stringify(digests));
}

export async function saveBootstrapReferences(seed,repo,directory) {
  const id = await referenceIdentity(seed);
  const base = path.join(directory,'unity-references');
  const root = path.join(base,id);
  if (!await entries(path.join(root,'ReferenceAssemblies'))) {
    await mkdir(base,{recursive:true});
    const tmp = await mkdtemp(path.join(base,'refs-'));
    try {
      await snapshotReferences(path.join(seed,'Library'),tmp);
      if (!(await entries(path.join(tmp,'ReferenceAssemblies')))?.length) return;
      await rename(tmp,root);
    } finally {
      await rm(tmp,{recursive:true,force:true});
    }
  }
  templateRoots.set(path.resolve(repo),{id,root});
  if (templateRoots.size>64) templateRoots.delete(templateRoots.keys().next().value);
}

export async function bootstrapReferences(project,repo) {
  const entry = repo && templateRoots.get(path.resolve(repo));
  if (!entry || !project) return null;
  const id = await referenceIdentity(project).catch(()=>null);
  return id === entry.id ? entry.root : null;
}

async function hasBlob(target) {
  const stat = await lstat(target);
  if (stat.isFile()) return stat.size > 0;
  if (!stat.isDirectory()) return false;
  for (const entry of await readdir(target)) {
    if (!transient.test(entry) && await hasBlob(path.join(target,entry))) return true;
  }
  return false;
}

async function importIssue(dir,requireDataStore=false) {
  const names = await entries(dir) || [];
  const has = name => {
    const entry = names.find(item=>item.toLowerCase()===name.toLowerCase());
    return entry ? hasBlob(path.join(dir,entry)) : false;
  };
  if (!await has('ArtifactDB') || !await has('SourceAssetDB')) return 'missing_import_databases';
  if (await has('DataStore') || (!requireDataStore && await has('Artifacts'))) return null;
  return 'missing_import_blobs';
}

// Restoring even a single package used to count as a hit. A 6000.6 import
// without DataStore still needs a cold launch budget, including on stale hits.
export async function isWarmUnityLibrary(projectPath) {
  try {
    const version = await readFile(path.join(projectPath,'ProjectSettings/ProjectVersion.txt'),'utf8');
    const minor = /^m_EditorVersion:\s*6000\.(\d+)\./mu.exec(version)?.[1];
    return !await importIssue(path.join(projectPath,'Library'),Number(minor)>=6);
  } catch {
    return false;
  }
}

function assertSeparate(a,b) {
  const relative = path.relative(a,b);
  if (!relative || relative === '..' || (!relative.startsWith('..'+path.sep) && !path.isAbsolute(relative))) {
    throw Error('Unity seed and Library must be separate');
  }
}

async function stageLibrary(source,target,names,save,{requireImport,onSkipped}) {
  await mkdir(path.dirname(target),{recursive:true});
  // Windows mkdtemp rejects long prefixes before Unity can reuse even a
  // single artifact. Stage beside the target with a fixed-length basename.
  const tmp = path.join(path.dirname(target),'.stage-'+randomUUID());
  await mkdir(tmp,{mode:0o700});
  try {
    await copyClean(source,tmp,names.filter(name=>allowed.has(name.toLowerCase())),true);
    if (save) await snapshotReferences(source,tmp);
    if (!(await readdir(tmp)).length) return false;
    const issue = requireImport && await importIssue(tmp);
    if (issue) {
      onSkipped?.(issue);
      return false;
    }
    return await publish(tmp,target,save);
  } finally {
    await rm(tmp,{recursive:true,force:true});
  }
}

async function transfer(options,save) {
  const {projectPath,cacheRoot,seedKey,dryRun=false} = options;
  if (!/^[a-z0-9_-]+$/iu.test(seedKey)) throw Error('Invalid Unity seed key');
  const library = path.join(projectPath,'Library');
  const seed = path.join(cacheRoot,seedKey);
  const [source,target] = save ? [library,seed] : [await currentSeed(seed),library];
  assertSeparate(source,target);
  assertSeparate(target,source);
  if (!save && (await entries(target))?.length) return false;
  const available = await entries(source) || [];
  const names = available.filter(name=>allowed.has(name.toLowerCase()) || (save && name==='ScriptAssemblies'));
  if (!names.length || dryRun) return Boolean(names.length);
  return stageLibrary(source,target,names,save,options);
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

function rejectionReason(ok,result) {
  if (result.timedOut || result.stopReason==='timeout') return 'timed_out';
  if (result.aborted || result.stopReason==='cancelled') return 'aborted';
  if (result.killed || result.signal) return 'killed';
  if (result.stopReason) return 'process_stopped';
  if (result.terminationConfirmed===false) return 'termination_unconfirmed';
  if (result.compileError) return 'compile_error';
  if (result.crashed || result.infraFailure) return 'infrastructure_failure';
  if (ok!==true && result.cleanTestFailure!==true) return result.skipSaveReason || 'not_clean_failure';
  return null;
}

/** @typedef {{seeded:boolean, saved:boolean, cacheKey:string|null, restoreError?:string, saveError?:string, skipSaveReason?:string}} CacheTelemetry */

/** @param {CacheTelemetry} telemetry */
async function saveGeneration(telemetry,seed,ok,result) {
  telemetry.saved = false;
  delete telemetry.saveError;
  delete telemetry.skipSaveReason;
  const reason = rejectionReason(ok,result);
  if (!seed || reason) {
    telemetry.skipSaveReason = reason || 'missing_seed_config';
    return;
  }
  try {
    let skipSaveReason = 'no_cache_entries';
    telemetry.saved = await saveUnityLibrarySeed({...seed,requireImport:!ok,
      onSkipped:reason=>{ skipSaveReason = reason; }});
    if (!telemetry.saved) telemetry.skipSaveReason = skipSaveReason;
  } catch (error) {
    telemetry.skipSaveReason = 'save_error';
    telemetry.saveError = error.code || 'invalid_generation';
  }
}

export async function beginUnityCache(projectPath,repoPath,cacheRoot) {
  const restoreStart = Date.now();
  const seed = await unitySeedOptions(projectPath,repoPath,cacheRoot);
  /** @type {CacheTelemetry} */
  const telemetry = {seeded:false,saved:false,cacheKey:seed?.seedKey ?? null};
  if (seed) telemetry.seeded = await seedUnityLibrary(seed).catch(error=>{
    telemetry.restoreError = error.code || 'invalid_generation';
    return false;
  });
  const timings = {cacheRestoreMs:Date.now()-restoreStart,cacheSaveMs:0,cacheSkipReason:telemetry.restoreError || null};
  return {
    telemetry,
    timings,
    async finish(ok,log,result={}) {
      const start = Date.now();
      await saveGeneration(telemetry,seed,ok,result);
      timings.cacheSaveMs = Date.now()-start;
      timings.cacheSkipReason = telemetry.skipSaveReason || telemetry.restoreError || null;
      if (cacheRoot || unitySetting('UNITY_CACHE_ROOT')) log?.('unity_library_cache '+JSON.stringify({...telemetry,...timings}));
    },
  };
}

export async function withUnityCache(projectPath,repoPath,verify,log,cacheRoot = undefined) {
  const cache = await beginUnityCache(projectPath,repoPath,cacheRoot);
  let result;
  try {
    result = await verify(projectPath,await isWarmUnityLibrary(projectPath));
  } catch (error) {
    await cache.finish(false,log,{skipSaveReason:'verification_error',
      aborted:error?.name==='AbortError',timedOut:error?.name==='TimeoutError'});
    throw error;
  }
  await cache.finish(result.ok,log,result);
  return {...result,libraryCacheHit:cache.telemetry.seeded,unityCache:cache.telemetry,unityCacheTimings:cache.timings};
}
