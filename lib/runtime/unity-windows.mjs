import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { cp, mkdir, mkdtemp, lstat, open, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { runProcess } from './managed-process.mjs';
import { cleanupCandidateWorkspace, editorEnvironment, editorForProject, materialize, mountCandidateExternalAssets, isUnityYamlAsset, reconcileImportedAssets, verifySnapshot } from './unity-candidate.mjs';

export function wantsWindowsPlayer(request) {
  const text=String(request||'');
  if (/(?:不要|无需|不用|禁止|不需要|不要求|不必|do not|without)[^。；\n]{0,24}(?:Windows|Win64|exe|独立程序)/iu.test(text)) return false;
  return /(?:交付|提供|打包|构建|导出|生成|发布|build|deliver|export)[^。；\n]{0,70}(?:Windows\s*(?:x64\s*)?(?:可执行|独立|程序|客户端|版|游戏(?:版本?|程序|客户端|包)|桌面(?:应用|程序|客户端)|player|build|exe)|Win64\b|\.exe\b)|Windows\s*(?:可执行程序|独立程序|可执行文件)/iu.test(text);
}

async function sha(file) {
  const hash=createHash('sha256');
  for await(const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

async function run(exe,args,cwd,signal,timeoutMs,isolatedProject) {
  const result=await runProcess(exe,args,{cwd,signal,timeoutMs,env:editorEnvironment(isolatedProject)});
  signal.throwIfAborted();
  if(result.stopReason || result.exitCode!==0 || !result.terminationConfirmed)
    throw Error('Windows 执行失败 '+(result.stopReason || result.exitCode)+' '+result.stderr.slice(-550));
  return result.stdout;
}

// Never follow links from candidate output into unrelated files.
async function inspectTree(dir) {
  const stat=await lstat(dir);
  if(!stat.isDirectory() || path.relative(dir,await realpath(dir))) throw Error('构建目录无效');
  for(const item of await readdir(dir,{withFileTypes:true})){
    const file=path.join(dir,item.name);
    if(item.isDirectory()) await inspectTree(file);
    else if(!item.isFile() || (await lstat(file)).nlink!==1) throw Error('构建目录含链接或特殊文件');
  }
}

export async function validatePlayer(dir) {
  await inspectTree(dir);
  for(const name of ['Game.exe','UnityPlayer.dll','Game_Data/globalgamemanagers']){
    const stat=await lstat(path.join(dir,name)).catch(()=>null);
    if(!stat?.isFile() || !stat.size) throw Error('缺少 Windows 运行文件 '+name);
  }
}

const owners = {
  unity_editor_missing:'host',windows_module_missing:'host',unity_host_unavailable:'host',
  player_capture_unavailable:'harness',archive_failed:'platform',receipt_binding_mismatch:'evidence',
  unity_compile_failed:'candidate',unity_scene_build_failed:'candidate',player_runtime_exception:'candidate',
  windows_delivery_failed:'platform',
};

export function windowsFault(error,code='windows_delivery_failed') {
  if (error.name==='AbortError' || error.faultOwner) return error;
  const reason=Object.hasOwn(owners,error.code) ? error.code : code;
  return Object.assign(error,{code:reason,faultOwner:owners[reason]});
}

export function classifyBuildFailure(error) {
  if (/license|licensing|disk space|access denied/iu.test(error.message)) return windowsFault(error,'unity_host_unavailable');
  if (/error CS\d+|compilation failed/iu.test(error.message)) return windowsFault(error,'unity_compile_failed');
  if (/module|not installed|unsupported build target|build support|not supported/iu.test(error.message))
    return windowsFault(error,'windows_module_missing');
  if (/scene.*(?:failed|error|missing|not found)|(?:failed|error|missing|not found).*scene|BuildFailedException/iu.test(error.message)) return windowsFault(error,'unity_scene_build_failed');
  return windowsFault(error,'unity_host_unavailable');
}

function graphicsIssue(log) {
  if (/Failed to initialize graphics/iu.test(log)) return 'initialization';
  return /Switching to resolution \d+\s*x\s*\d+ failed|Screen:\s*\S+ could not switch resolution/iu.test(log)
    ? 'resolution' : null;
}

function validateGraphics(issue, identifiedWindow) {
  if (issue === 'initialization' || (issue === 'resolution' && !identifiedWindow))
    throw windowsFault(Error('Windows 播放器图形初始化失败或分辨率切换异常且无法确认游戏窗口。'), 'unity_host_unavailable');
  return issue;
}

export function assertPlayerGraphics(log, identifiedWindow = false) {
  return validateGraphics(graphicsIssue(log), identifiedWindow);
}

// Old captures can include a Windows error dialog. Read a bounded prefix of
// the adjacent log, never expose its contents, and keep missing logs optional.
export async function recordedGraphicsIssue(dir) {
  const target = path.join(dir, 'player.log');
  if (await realpath(target).catch(() => null) !== target) return null;
  const stat = await lstat(target).catch(() => null);
  if (!stat?.isFile() || stat.nlink !== 1) return null;
  const file = await open(target, 'r');
  try {
    const bytes = Buffer.alloc(Math.min(stat.size, 2 * 1024 * 1024));
    const chunk = await file.read(bytes, 0, bytes.length, 0);
    return graphicsIssue(bytes.toString('utf8', 0, chunk.bytesRead));
  } finally { await file.close(); }
}

export async function verifyPlayerReceipt(parent,commit,proof) {
  try { return await verifyBinding(parent,commit,proof); }
  catch(error) { throw windowsFault(error,'receipt_binding_mismatch'); }
}

async function verifyBinding(parent,commit,proof) {
  if(!proof || proof.commit!==commit || proof.smoke!=='window-rendered' ||
    path.relative(parent,path.dirname(proof.dir)) || path.relative(proof.dir,await realpath(proof.dir)))
    throw Error('Windows 交付证据与当前提交或目录不匹配。');
  for(const [file,expected] of [['Windows.zip',proof.archiveSha256],['first-frame.png',proof.frameSha256],
    ['Windows/Game.exe',proof.exeSha256]]){
    const target=path.join(proof.dir,file);
    if(path.relative(target,await realpath(target)) || !(await lstat(target)).isFile() || await sha(target)!==expected)
      throw Error('Windows 交付证据已变化 '+file);
  }
  const issue = await recordedGraphicsIssue(proof.dir);
  return validateGraphics(issue || proof.logIssue || null, proof.windowClass === 'UnityWndClass');
}

// Unity 6 serializes these settings on editor exit after a clean Win64 import.
const editorSettings = new Set([
  'Assets/Settings/DefaultVolumeProfile.asset','Assets/Settings/PC_RPAsset.asset',
  'Assets/Settings/UniversalRenderPipelineGlobalSettings.asset','ProjectSettings/GraphicsSettings.asset',
  'ProjectSettings/ProjectSettings.asset','ProjectSettings/UnityConnectSettings.asset',
]);

export async function checkBuildInputs(src,files) {
  const {checkedFiles:unchanged,normalizedAssets:settingsChanges}=await reconcileImportedAssets(src,files);
  for(const file of editorSettings) {
    if(!files.has(file) || isUnityYamlAsset(file)) continue;
    const before=createHash('sha256').update(files.get(file)).digest('hex');
    const target=path.join(src,file);
    if(!(await lstat(target)).isFile() || path.relative(target,await realpath(target))) throw Error('配置文件路径已变化 '+file);
    const after=await sha(target);
    if(before!==after) settingsChanges.push({file,before,after});
    unchanged.delete(file);
  }
  await verifySnapshot(src,unchanged);
  return settingsChanges;
}

const SAMPLE_SCENE_RE = /^Assets\/Scenes\/SampleScene\.unity$/iu;
const CANDIDATE_SCENE_RE = /^Assets\/(?:[^/]+\/)*[^/]+\.unity$/iu;
const EXCLUDED_SCENE_RE = /^Assets\/(?:ExternalAssets|Tests|_HANSERWinBuild)\//iu;
const PRIORITY_SCENE_RE = /(?:^|\/)(?:main|title|boot|menu|entry|start)[^/]*\.unity$/iu;
const WIN_BUILD_HELPER_DIR = 'Assets/_HANSERWinBuild';
const WIN_BUILD_HELPER_FILE = 'Assets/_HANSERWinBuild/Editor/_HANSERWinBuild.cs';
const WIN_BUILD_HELPER_SOURCE = [
  'using System;',
  'using UnityEditor;',
  'using UnityEditor.Build.Reporting;',
  'public static class HANSERPlatformWinBuild {',
  '  public static void Build() {',
  '    string[] args = Environment.GetCommandLineArgs();',
  '    string output = ReadArg(args, "-hanserPlayerOut");',
  '    string rawScenes = ReadArg(args, "-hanserScenes");',
  '    if (string.IsNullOrEmpty(output) || string.IsNullOrEmpty(rawScenes)) throw new InvalidOperationException("Missing build arguments");',
  '    string[] scenes = rawScenes.Split(new[] { \';\' }, StringSplitOptions.RemoveEmptyEntries);',
  '    var report = BuildPipeline.BuildPlayer(new BuildPlayerOptions { scenes = scenes, locationPathName = output, target = BuildTarget.StandaloneWindows64, options = BuildOptions.None });',
  '    if (report.summary.result != BuildResult.Succeeded) throw new InvalidOperationException("BuildFailedException: " + report.summary.result + " errors=" + report.summary.totalErrors);',
  '  }',
  '  private static string ReadArg(string[] args, string name) {',
  '    for (int i = 0; i < args.Length - 1; i++) if (string.Equals(args[i], name, StringComparison.OrdinalIgnoreCase)) return args[i + 1];',
  '    return null;',
  '  }',
  '}',
  '',
].join('\n');

export function parseEnabledBuildScenes(yamlBytes) {
  if (!yamlBytes) return [];
  const text = Buffer.isBuffer(yamlBytes) ? yamlBytes.toString('utf8') : String(yamlBytes);
  const scenes = [];
  for (const match of text.matchAll(/-\s+enabled:\s*([01])\s*\r?\n\s*path:\s*([^\r\n]+)/gu)) {
    if (match[1] === '1') {
      const p = match[2].trim().replaceAll('\\', '/');
      if (p) scenes.push(p);
    }
  }
  return scenes;
}

function compareCandidateScenes(a, b) {
  const aDir = a.startsWith('Assets/Scenes/') ? 0 : 1;
  const bDir = b.startsWith('Assets/Scenes/') ? 0 : 1;
  if (aDir !== bDir) return aDir - bDir;
  const aPri = PRIORITY_SCENE_RE.test(a) ? 0 : 1;
  const bPri = PRIORITY_SCENE_RE.test(b) ? 0 : 1;
  return aPri !== bPri ? aPri - bPri : a.localeCompare(b);
}

export function resolveBuildScenes(files) {
  const enabled = parseEnabledBuildScenes(files.get('ProjectSettings/EditorBuildSettings.asset'));
  if (enabled.some(scene => !SAMPLE_SCENE_RE.test(scene))) return null;
  const candidates = [...files.keys()]
    .filter(file => CANDIDATE_SCENE_RE.test(file) && !EXCLUDED_SCENE_RE.test(file) && !SAMPLE_SCENE_RE.test(file))
    .sort(compareCandidateScenes);
  return candidates.length ? candidates : null;
}

async function prepareExplicitSceneBuildArgs(src, player, log, scenes) {
  if (!scenes?.length) {
    return {
      args: ['-batchmode', '-quit', '-projectPath', src, '-buildTarget', 'Win64', '-buildWindows64Player', player, '-logFile', log],
      cleanup: async () => {},
    };
  }
  const helperPath = path.join(src, WIN_BUILD_HELPER_FILE);
  await mkdir(path.dirname(helperPath), { recursive: true });
  await writeFile(helperPath, WIN_BUILD_HELPER_SOURCE, 'utf8');
  return {
    args: [
      '-batchmode', '-quit', '-projectPath', src, '-buildTarget', 'Win64',
      '-executeMethod', 'HANSERPlatformWinBuild.Build',
      '-hanserPlayerOut', player, '-hanserScenes', scenes.join(';'),
      '-logFile', log,
    ],
    cleanup: async () => {
      await rm(path.join(src, WIN_BUILD_HELPER_DIR), { recursive: true, force: true }).catch(() => {});
      await rm(path.join(src, `${WIN_BUILD_HELPER_DIR}.meta`), { force: true }).catch(() => {});
    },
  };
}

export function buildLogFailure(error,log) {
  const lines=log.split(/\r?\n/u).filter(line=>!line.startsWith('##utp:'));
  const details=[];
  for(const [i,line] of lines.entries()) {
    if (/^Default Volume Profile has been modified/u.test(line)) details.push(line);
    else if (/^(?:Error building Player: )?BuildFailedException:/iu.test(line)) {
      details.push(line);
      for(const next of lines.slice(i+1,i+6)) {
        if(!/^Assets\//iu.test(next)) break;
        details.push(next);
      }
    } else if (/error CS\d+|compilation failed|license error|no valid license|disk space|access denied|module .*missing|not installed|unsupported build target|build support|scene.*(?:failed|missing|not found)/iu.test(line)) {
      details.push(line);
    }
  }
  return classifyBuildFailure(Error(error.message+' '+details.map(s=>s.slice(0,370)).slice(-10).join('\n').slice(-2200)));
}

async function build(src,dir,commit,files,signal) {
  await verifySnapshot(src,files);
  const {exe,version}=await editorForProject(src).catch(error=>{throw windowsFault(error,'unity_editor_missing');});
  const log=path.join(dir,'build.log');
  const player=path.join(dir,'Windows','Game.exe');
  await mkdir(path.dirname(player));
  const scenes = resolveBuildScenes(files);
  const { args, cleanup } = await prepareExplicitSceneBuildArgs(src, player, log, scenes);
  try {
    await run(exe,args,os.tmpdir(),signal,1800000,src);
  } catch(error) {
    signal.throwIfAborted();
    throw buildLogFailure(error,await readFile(log,'utf8').catch(()=>''));
  } finally {
    await cleanup();
  }
  const settingsChanges=await checkBuildInputs(src,files);
  await validatePlayer(path.dirname(player));
  return {commit,version,settingsChanges,...(scenes?{scenes}:{}),exeSha256:await sha(player)};
}

// Host state pins all bytes, not just the executable. Check the copy again
// before launch and never bring log files, pid or screenshots into a retry.
export async function playerTreeHash(root) {
  await validatePlayer(root);
  const digest=createHash('sha256');
  async function visit(dir) {
    for (const name of (await readdir(dir)).sort()) {
      const file=path.join(dir,name);
      const stat=await lstat(file);
      if (stat.isSymbolicLink() || (!stat.isDirectory() && (!stat.isFile() || stat.nlink!==1)))
        throw Error('Windows 包含有外部链接');
      digest.update(JSON.stringify([path.relative(root,file),stat.isDirectory()?null:await sha(file)]));
      if (stat.isDirectory()) await visit(file);
    }
  }
  await visit(root);
  return digest.digest('hex');
}

export async function restorePlayerBuild({parent,commit,executionId,resumeBuild,signal},dir) {
  const saved=resumeBuild;
  if (!saved || !executionId || saved.executionId!==executionId || saved.commit!==commit ||
      !/^[a-f0-9]{12}-[a-zA-Z0-9]{6}$/u.test(saved.folder) || !saved.folder.startsWith(commit.slice(0,12)+'-')) return null;
  const origin=path.join(parent,saved.folder,'Windows');
  try {
    signal?.throwIfAborted();
    if (await playerTreeHash(origin)!==saved.treeSha256) return null;
  } catch {
    signal?.throwIfAborted();
    return null;
  }
  const target=path.join(dir,'Windows');
  await cp(origin,target,{recursive:true,errorOnExist:true,force:false});
  signal?.throwIfAborted();
  if (await playerTreeHash(target)!==saved.treeSha256 || await sha(path.join(target,'Game.exe'))!==saved.exeSha256)
    throw windowsFault(Error('复用的 Windows 文件发生变化'),'receipt_binding_mismatch');
  return {commit,executionId,version:saved.version,settingsChanges:saved.settingsChanges,
    scenes:saved.scenes,exeSha256:saved.exeSha256,treeSha256:saved.treeSha256,reusedBuild:true};
}

export async function buildWindowsPlayer(options) {
  try { return await buildCandidate(options); }
  catch(error) { throw windowsFault(error); }
}

async function buildCandidate(options) {
  const {repoPath,commit,parent,signal,onProgress,executionId=undefined}=options;
  if(process.platform!=='win32' || !/^[a-f0-9]{40,64}$/u.test(commit)) throw Error('需要 Windows 和完整候选提交。');
  await mkdir(parent,{recursive:true});
  const dir=await mkdtemp(path.join(parent,commit.slice(0,12)+'-'));
  const prior=await restorePlayerBuild(options,dir);
  if (prior) {
    onProgress?.('已核对完整 Windows 包哈希，重新验证本次启动与窗口画面');
    return captureBuild(options,dir,prior);
  }
  const src=await mkdtemp(path.join(os.tmpdir(),'tf-win-'));
  let links=null;
  try {
    const files=await materialize(repoPath,commit,src,signal);
    links=await mountCandidateExternalAssets(repoPath,src);
    onProgress?.('正在从独立快照构建 Windows x64 '+commit.slice(0,10));
    const receipt=await build(src,dir,commit,files,signal);
    const treeSha256=await playerTreeHash(path.join(dir,'Windows'));
    return await captureBuild(options,dir,{...receipt,treeSha256,executionId});
  } finally {
    await cleanupCandidateWorkspace(src,links).catch(e=>console.warn('Unity 临时目录仍在使用',src,e.code));
  }
}

async function captureBuild(options,dir,receipt) {
  try {
    return await finishPlayer(dir,receipt,options.signal,options.onProgress);
  } catch (error) {
    const fault=windowsFault(error,'player_capture_unavailable');
    if (['player_capture_unavailable','unity_host_unavailable'].includes(fault.code) && receipt.executionId)
      options.onCaptureFailure?.({...receipt,folder:path.basename(dir)});
    throw fault;
  }
}

async function finishPlayer(dir,receipt,signal,onProgress) {
  const system=path.join(process.env.SystemRoot,'System32');
  onProgress?.('正在验证独立程序启动与窗口画面');
  const smoke=await readFile(new URL('./templates/player-smoke.ps1',import.meta.url),'utf8');
  const captureError=await run(path.join(system,'WindowsPowerShell/v1.0/powershell.exe'),['-NoProfile','-NonInteractive','-Command',smoke],dir,signal,120000).then(()=>null,error=>error);
  signal.throwIfAborted();
  const log=await readFile(path.join(dir,'player.log'),'utf8').catch(error=>{throw captureError || error;});
  const logIssue=assertPlayerGraphics(log,!captureError);
  const failures=log.split('\n').filter(s=>/Exception:|FATAL ERROR|Crash!!!|check failed\.|Shader error in/iu.test(s));
  if(failures.length) throw windowsFault(Error('Windows 独立程序启动异常 '+failures.slice(-3).join('\n').slice(-600)),'player_runtime_exception');
  if (captureError) throw captureError;
  const frame=path.join(dir,'first-frame.png');
  if((await lstat(frame)).size<1000) throw Error('未取得独立程序画面');
  const playerDir=path.join(dir,'Windows');
  await validatePlayer(playerDir);
  if(await playerTreeHash(playerDir)!==receipt.treeSha256 || await sha(path.join(playerDir,'Game.exe'))!==receipt.exeSha256) throw windowsFault(Error('启动后可执行程序发生变化'),'receipt_binding_mismatch');
  const files=(await readdir(playerDir)).filter(name=>!name.includes('DontShip') && !name.startsWith('-'));
  const archive=path.join(dir,'Windows.zip');
  await run(path.join(system,'tar.exe'),['-a','-cf',archive,'-C',playerDir,'--',...files],dir,signal,300000).catch(error=>{throw windowsFault(error,'archive_failed');});
  const pid=Number(await readFile(path.join(dir,'player.pid'),'utf8'));
  const proof={...receipt,pid,dir,archiveSha256:await sha(archive).catch(error=>{throw windowsFault(error,'archive_failed');}),frameSha256:await sha(frame),smoke:'window-rendered',
    windowClass:'UnityWndClass',logIssue};
  await writeFile(path.join(dir,'receipt.json'),JSON.stringify(proof,null,2),{flag:'wx'}).catch(error=>{throw windowsFault(error);});
  return proof;
}
