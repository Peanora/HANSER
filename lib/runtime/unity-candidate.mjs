import { verificationCacheRoot } from './unity-probe-cache.mjs';
import { beginUnityCache, isWarmUnityLibrary } from './unity-library-cache.mjs';
import { isLocalUnityId } from './unity-bootstrap.mjs';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { createHash } from "node:crypto";
import { isUtf8 } from "node:buffer";
import { access, copyFile, lstat, realpath, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import { minimalEnv } from './managed-process.mjs';
import { includeSource, readGitSnapshot } from './git-snapshot.mjs';
import { readProjectManifest } from './project-manifest.mjs';
import {
  resolveEffectiveExternalAssets,
  syncExternalAssetJunctions,
  unlinkNestedJunctions,
} from './external-asset-pool.mjs';

const exec = promisify(execFile);
const statusTools = new Set(['editor.status','console.status','script.recompile_status']);
export function editorEnvironment(isolatedProject) {
  const env = minimalEnv();
  if (isolatedProject) env.HANSER_UNITY_ISOLATED_PROJECT = path.resolve(isolatedProject);
  for (const key of ['USERPROFILE','APPDATA','USERNAME','USERDOMAIN','ProgramFiles','ProgramFiles(x86)','ProgramData','CommonProgramFiles','PROCESSOR_ARCHITECTURE','NUMBER_OF_PROCESSORS','HOMEDRIVE','HOMEPATH']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  return env;
}

// Only the configured local Unity CLI and read-only status probes may be
// rebound. Never repoint a remote host, an arbitrary command or another project.
export function supportsUnitySession(server, verifiers, repo) {
  if ((!isLocalUnityId(server?.id) && server?.id!=='unity-mcp') || server.enabled === false || server.transport !== 'stdio') return false;
  if (!path.isAbsolute(server.command || '') || !/^unity(?:\.exe)?$/iu.test(path.basename(server.command))) return false;
  if (!verifiers?.length || verifiers[0].tool !== 'editor.status' ||
      !verifiers.every(v=>v.serverId===server.id && statusTools.has(v.tool))) return false;
  return compatibleArgs(server,repo);
}

function compatibleArgs(server,repo) {
  const args = (server.args || []).filter(arg=>arg!=='--no-banner');
  if (args[0] !== 'mcp') return false;
  if (args.length === 1) return true;
  return args.length === 3 && args[1] === '--project-path' && path.isAbsolute(args[2]) && !path.relative(repo,args[2]);
}

function defaultUnityEditorPath(version) {
  if (process.platform === 'darwin') {
    return path.join('/Applications/Unity/Hub/Editor', version, 'Unity.app', 'Contents', 'MacOS', 'Unity');
  }
  if (process.platform === 'linux') {
    return path.join(os.homedir(), 'Unity', 'Hub', 'Editor', version, 'Editor', 'Unity');
  }
  return path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Unity', 'Hub', 'Editor', version, 'Editor', 'Unity.exe');
}

export async function editorForProject(root) {
  const file = await readFile(path.join(root,'ProjectSettings','ProjectVersion.txt'),'utf8');
  const version = /^m_EditorVersion:\s*([\d.]+[abfp]\d+)\s*$/mu.exec(file)?.[1];
  if (!version) throw Error('无法确认 Unity 版本。');
  const exe = process.env.UNITY_EDITOR_PATH || defaultUnityEditorPath(version);
  if (!path.isAbsolute(exe)) throw Error('Unity 编辑器路径必须为绝对路径。');
  await access(exe);
  return {exe,version};
}

function cli(server, workspace, command, signal) {
  return exec(server.command,['command','--project-path',workspace,'--timeout','5','--json',command],
    {windowsHide:true,signal,timeout:10000,env:editorEnvironment()})
    .then(({stdout})=>JSON.parse(stdout).data?.result);
}

async function awaitReady(session) {
  const { child, server, workspace, signal, version } = session;
  const deadline = Date.now()+600_000;
  let last = '';
  while (Date.now() < deadline) {
    signal.throwIfAborted();
    if (child.exitCode !== null || child.signalCode) throw Error('候选 Unity 提前退出。');
    const status = await cli(server,workspace,'editor.status',signal).catch(err=>{last=err.message;return null;});
    if (status?.status==='ready' && !status.compiling && !status.domainReloadInProgress) {
      if (status.unityVersion !== version || !status.projectPath || path.relative(workspace,status.projectPath)) {
        throw Error('Unity 工程路径或版本与候选不符。');
      }
      return;
    }
    await sleep(2000,undefined,{signal});
  }
  throw Error('候选 Unity 启动超时。'+last.slice(0,250));
}

async function stopSession(session) {
  const {child,server,workspace} = session;
  if (!child?.pid || child.exitCode !== null || child.signalCode) return;
  const closed = once(child,'exit');
  if (session.ready) await cli(server,workspace,'editor.quit').catch(()=>{});
  if (session.ready) await Promise.race([closed,sleep(20000,undefined,{ref:false})]);
  if (child.exitCode === null && !child.signalCode) child.kill();
  await closed;
}

export async function ensurePipelinePackage(workspace, files, log) {
  const manifestBytes = files.get(packageManifestFile);
  if (!manifestBytes) return false;
  let parsed;
  try {
    parsed = JSON.parse(manifestBytes.toString('utf8'));
  } catch {
    return false;
  }
  if (!parsed?.dependencies || typeof parsed.dependencies !== 'object' || parsed.dependencies['com.unity.pipeline']) {
    return false;
  }
  const updated = {
    ...parsed,
    dependencies: { ...parsed.dependencies, 'com.unity.pipeline': '1.2.0' },
  };
  const updatedBytes = Buffer.from(`${JSON.stringify(updated, null, 2)}\n`, 'utf8');
  await writeFile(path.join(workspace, packageManifestFile), updatedBytes);
  files.set(packageManifestFile, updatedBytes);
  if (files.has(packageLockFile)) {
    await rm(path.join(workspace, packageLockFile), { force: true });
    files.delete(packageLockFile);
  }
  log?.('隔离验收副本自动补充 com.unity.pipeline@1.2.0 以连接本机 Unity Pipeline CLI。');
  return true;
}

export async function materialize(repoPath,commit,workspace,signal) {
  const files = await readGitSnapshot({repoPath,commit,signal,include:file=>
    /^(?:Assets|Packages|ProjectSettings)\//u.test(file) && includeSource(file)});
  if (!files.has('Packages/manifest.json') || !files.has('ProjectSettings/ProjectVersion.txt')) throw Error('Unity 候选快照不完整。');
  for (const [file,bytes] of files) {
    signal.throwIfAborted();
    const dest = path.join(workspace,file);
    await mkdir(path.dirname(dest),{recursive:true});
    await writeFile(dest,bytes,{flag:'wx'});
  }
  return files;
}

const yamlHeader=Buffer.from('%YAML');
const assetExtension=/\.(?:mat|prefab|unity|asset|controller|overrideController|anim|mask|playable|physicMaterial|physicsMaterial2D|renderTexture|lighting|mixer|terrainlayer|guiskin|flare|fontsettings|cubemap|signal|spriteatlasv2?)$/iu;
const packageLockFile='Packages/packages-lock.json';
const packageManifestFile='Packages/manifest.json';

export function isUnityYamlAsset(file) {
  return file.startsWith('Assets/') && assetExtension.test(file);
}

function validPackageLockJson(imported) {
  if(!isUtf8(imported) || imported.includes(0)) return false;
  try {
    const parsed=JSON.parse(imported.toString('utf8'));
    return Boolean(parsed && typeof parsed==='object' && !Array.isArray(parsed)
      && parsed.dependencies && typeof parsed.dependencies==='object' && !Array.isArray(parsed.dependencies));
  } catch {
    return false;
  }
}

async function assertValidImportedRewrite(workspace,file,files,imported,isLock) {
  if(isLock) {
    const manifestBytes=files.get(packageManifestFile);
    if(!manifestBytes || !manifestBytes.equals(await readFile(path.join(workspace,packageManifestFile)))) {
      throw Error('Unity 验收期间文件已变化，证据无效。'+packageManifestFile);
    }
    if(!validPackageLockJson(imported)) throw Error('Unity 导入包锁格式无效 '+file);
    return;
  }
  if(!imported.subarray(0,5).equals(yamlHeader) || !isUtf8(imported) || imported.includes(0)) {
    throw Error('Unity 导入资源格式无效 '+file);
  }
}

const digest=bytes=>createHash('sha256').update(bytes).digest('hex');

export async function reconcileImportedAssets(workspace,files) {
  const checkedFiles=new Map(files);
  const normalizedAssets=[];
  for(const [file,bytes] of files) {
    const isYaml=isUnityYamlAsset(file) && bytes.subarray(0,5).equals(yamlHeader);
    const isLock=file===packageLockFile;
    if(!isYaml && !isLock) continue;
    const target=path.join(workspace,file);
    if(!(await lstat(target)).isFile() || path.relative(target,await realpath(target))) {
      throw Error('Unity 资源路径已变化 '+file);
    }
    const imported=await readFile(target);
    if(bytes.equals(imported)) continue;
    await assertValidImportedRewrite(workspace,file,files,imported,isLock);
    normalizedAssets.push({file,before:digest(bytes),after:digest(imported)});
    checkedFiles.set(file,imported);
  }
  return {checkedFiles,normalizedAssets};
}

export async function verifySnapshot(workspace,files) {
  for (const [file,bytes] of files) {
    if (!bytes.equals(await readFile(path.join(workspace,file)))) throw Error('Unity 验收期间文件已变化，证据无效。'+file);
  }
}

export function pipelineHandshakeFailed(result) {
  const first = result?.results?.[0];
  return !result?.ok && first?.tool === 'editor.status' && !first.ok &&
    /Invalid response format from Pipeline server/iu.test(first.summary);
}

const REAL_UNITY_LOG_ERROR_RE = /Blender could not be found|Failed to import|error CS\d+|Shader error|Exception:|Assertion failed|\[Error\]|Unable to import|Import error|glTFast.*error|Failed loading/iu;
const BENIGN_LICENSING_NOISE_RE = /\[Licensing::Module\]\s*Error:\s*Access token is unavailable/iu;
const LICENSING_RESOLVED_RE = /\[Licensing::Client\]\s*Successfully resolved entitlement details/iu;

async function extractConsoleLogHints(workspace) {
  const raw = await readFile(path.join(workspace, 'editor.log'), 'utf8').catch(() => '');
  if (!raw) return { raw: '', hints: [], realErrors: [] };
  const seen = new Set();
  const hints = [];
  const realErrors = [];
  for (const line of raw.split(/\r?\n/u)) {
    const trimmed = line.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    if (/^\[\s*\d+\/\d+\s|\bWriteText\b|\(location:|AssetDatabase Refresh|move_path failed/u.test(trimmed)) continue;
    if (REAL_UNITY_LOG_ERROR_RE.test(trimmed)) {
      seen.add(trimmed);
      realErrors.push(trimmed.slice(0, 220));
      if (hints.length < 25) hints.push(trimmed.slice(0, 220));
    } else if (/ImportFBX|Could not |Unable to |Unsupported/iu.test(trimmed) && hints.length < 25) {
      seen.add(trimmed);
      hints.push(trimmed.slice(0, 220));
    }
  }
  return { raw, hints, realErrors };
}

function canWaiveBenignLicensingNoise(result, item, raw, realErrors) {
  if (realErrors.length > 0) return false;
  const errCount = Number(item?.payload?.counts?.error ?? item?.payload?.groundTruth?.consoleErrors ?? 0);
  if (errCount !== 1) return false;
  const compileOk = result?.results?.some(r => r?.tool === 'script.recompile_status' && r.ok === true);
  if (!compileOk) return false;
  return BENIGN_LICENSING_NOISE_RE.test(raw) && LICENSING_RESOLVED_RE.test(raw);
}

export async function attachConsoleErrorHints(workspace, result) {
  const item = result?.results?.find(r => r && r.tool === 'console.status' && !r.ok);
  if (!item) return result;
  const { raw, hints, realErrors } = await extractConsoleLogHints(workspace);
  if (canWaiveBenignLicensingNoise(result, item, raw, realErrors)) {
    item.ok = true;
    delete item.failureKind;
    item.ignoredBenignLicensingError = true;
    item.summary = 'Unity 控制台干净（已忽略 1 条本机 Licensing 令牌刷新启动噪声，脚本编译与资产导入 0 错误）';
    const passedCount = result.results.filter(r => r?.ok === true).length;
    const failedCount = result.results.length - passedCount;
    return { ...result, ok: failedCount === 0, passedCount, failedCount };
  }
  const dumpPath = path.join(os.tmpdir(), 'hanser-last-unity-candidate-editor.log');
  await copyFile(path.join(workspace, 'editor.log'), dumpPath).catch(() => {});
  item.editorLogPath = dumpPath;
  if (!hints.length) return result;
  item.editorErrorHints = hints;
  item.summary = `${item.summary}（样本：${hints.slice(0, 4).join(' | ')}）`;
  return result;
}

async function verifySession(session,files,verify,log) {
  const {server,workspace,signal} = session;
  const bound = {...server,args:['mcp','--project-path',workspace,'--no-banner']};
  await verifySnapshot(workspace,files);
  const first = await verify(workspace,bound);
  if (!pipelineHandshakeFailed(first)) return attachConsoleErrorHints(workspace, first);
  log?.('Unity Pipeline 首次握手回执无效，重新核对编辑器与候选后复验全部状态。');
  await sleep(3000,undefined,{signal});
  await awaitReady(session);
  await verifySnapshot(workspace,files);
  const second = await verify(workspace,bound);
  return attachConsoleErrorHints(workspace, {...second,initialHandshake:first.results[0].summary});
}

export async function mountCandidateExternalAssets(repoPath, workspace) {
  const manifest = await readProjectManifest(repoPath).catch(() => null);
  const mounts = await resolveEffectiveExternalAssets({ manifest });
  if (!mounts.length) return null;
  const links = await syncExternalAssetJunctions(repoPath, workspace, mounts);
  await links.remount();
  return {...links,mounts};
}

export async function cleanupCandidateWorkspace(workspace, links) {
  if (links?.cleanup) await links.cleanup();
  await unlinkNestedJunctions(workspace);
  await removeUnityWorkspace(workspace);
}

// The editor may exit before its workers release the shared log on Windows.
// Never retry an unrelated lock or change the candidate verification result.
export async function removeUnityWorkspace(workspace, remove=rm, delay=sleep) {
  const log = path.join(workspace, 'editor.log');
  for (let attempt=0; ; attempt++) {
    try { return await remove(workspace, { recursive:true, force:true, maxRetries:4 }); }
    catch (error) {
      if (error.code !== 'EBUSY' || error.path !== log || attempt >= 9) throw error;
      await delay(5000);
    }
  }
}

function candidateWorkspaceRoot() {
  const tmp = os.tmpdir();
  return process.platform === 'win32' && tmp.length > 76 && path.isAbsolute(process.env.LOCALAPPDATA || '')
    ? process.env.LOCALAPPDATA : tmp;
}

async function finishCandidateCache(cache,clean,unchangedSeed,log) {
  if (clean && unchangedSeed) {
    cache.telemetry.skipSaveReason = 'verified_seed_unchanged';
    log?.('unity_library_cache ' + JSON.stringify({...cache.telemetry,...cache.timings}));
  } else await cache?.finish(clean,log);
  if (cache) cache.telemetry.saveMs = cache.timings.cacheSaveMs;
}

async function warmSeed(cache,key,workspace) {
  return Boolean(cache.telemetry.seeded && key && key===cache.telemetry.cacheKey && await isWarmUnityLibrary(workspace));
}

// The editor can rewrite tracked project and IDE settings on import or quit.
// Run it in a fresh, commit-bound checkout, separately from the Git worktree.
export async function withUnityCandidate({server,repoPath,commit,signal,verify,log,cacheRoot=undefined,cacheRepoPath=repoPath,verifiedCacheKey=null}) {
  const workspace = await mkdtemp(path.join(candidateWorkspaceRoot(), 'tf-u-'));
  const session = {server,workspace,signal};
  let cache,clean=false,unchangedSeed=false;
  let links = null;
  try {
    if (process.platform==='win32' && workspace.length>89) throw Error('Unity 验收路径过长。');
    const start = Date.now();
    const files = await materialize(repoPath,commit,workspace,signal);
    links = await mountCandidateExternalAssets(repoPath, workspace);
    const materializeMs = Date.now()-start;
    const {exe,version} = await editorForProject(workspace);
    session.version = version;
    const root = cacheRoot === undefined ? await verificationCacheRoot(links?.mounts) : cacheRoot;
    cache = await beginUnityCache(workspace,cacheRepoPath,root);
    const libraryCacheHit = cache.telemetry.seeded;
    const pipelineInjected = await ensurePipelinePackage(workspace, files, log);
    // A read-only status check immediately following a successful repository
    // test need not publish another generation of the same warm Library.
    unchangedSeed = pipelineInjected || await warmSeed(cache,verifiedCacheKey,workspace);
    signal.throwIfAborted();
    log?.('正在隔离启动 Unity '+version+'，绑定提交 '+commit.slice(0,10));
    const bootStart = Date.now();
    const child = spawn(exe,['-batchmode','-nographics','-projectPath',workspace,'-logFile',path.join(workspace,'editor.log')],
      {cwd:os.tmpdir(),stdio:'ignore',windowsHide:true,env:editorEnvironment(workspace)});
    session.child = child;
    await once(child,'spawn');
    await awaitReady(session);
    const mcpUnityBootMs = Date.now()-bootStart;
    session.ready = true;
    const {checkedFiles,normalizedAssets}=await reconcileImportedAssets(workspace,files);
    const verifyStart = Date.now();
    const result = await verifySession(session,checkedFiles,verify,log);
    signal.throwIfAborted();
    await verifySnapshot(workspace,checkedFiles);
    clean = result.ok === true;
    return {...result,materializeMs,cacheRestoreMs:cache.timings.cacheRestoreMs,mcpUnityBootMs,mcpVerifyMs:Date.now()-verifyStart,libraryCacheHit,unityCache:cache.telemetry,...(normalizedAssets.length ? {normalizedAssets} : {}),candidateCommit:commit,editorVersion:version,verifiedFiles:files.size};
  } catch (error) {
    log?.('Unity 验收中断。退出码 '+session.child?.exitCode+'，阶段 '+(session.ready?'检查':'启动'));
    throw error;
  } finally {
    await stopSession(session);
    try {
      await finishCandidateCache(cache,clean,unchangedSeed,log);
    }
    finally { await cleanupCandidateWorkspace(workspace, links); }
  }
}
