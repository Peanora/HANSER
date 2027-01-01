import { isNUnitFailedResult, completedAssertionFailure, parseUnityResults, unityCompilerError } from '../../runtime/unity-quick-check.mjs';
import { unitySetting } from '../../runtime/project-compat.mjs';
import path from 'node:path';
import os from 'node:os';
import { lstat, open, readdir, realpath } from 'node:fs/promises';

// Never follow an output path supplied by the candidate. NUnit and editor logs
// supplement a successful host execution. No report alone authorizes a release.
function cacheRoot() {
  const configured=unitySetting('UNITY_CACHE_DIR');
  if (configured) return path.resolve(configured);
  return process.platform === 'win32'
    ? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(),'AppData','Local'),'HANSERUnityVerify')
    : path.join(os.homedir(), '.cache','hanser-unity-verify');
}

// Flag evidence gaps for independent review without changing acceptance criteria.
export function unityReviewRisks(files) {
  const risks = [];
  for (const file of files) {
    if (!/^Assets\/.+\.cs$/iu.test(file.path)) continue;
    const code = String(file.content || '');
    const warn = hint=>risks.push(file.path+' · '+hint);
    if (/\bShader\.Find\s*\(/u.test(code)) warn('核对独立构建是否保留动态查找的着色器及回退资源。');
    if (/\.onClick\.Invoke\(/u.test(code) && !/QueueStateEvent|ExecuteEvents|PointerEventData/u.test(code)) {
      warn('直接调用按钮回调无法证明桌面输入链有效，请查找指针与键盘实测。');
    }
    if (/BeforeSceneLoad/u.test(code) && /sceneLoaded/u.test(code) && !/AfterSceneLoad/u.test(code)) {
      warn('检测到仅挂载 BeforeSceneLoad + sceneLoaded，Unity 6 开启 DisableSceneReload 时编辑器点 Play 不会触发 sceneLoaded（易黑屏），请补充 AfterSceneLoad 幂等引导。');
    }
    for (const method of code.split(/(?=public\s+(?:void|IEnumerator)\s+\w+\s*\()/u)) {
      if (!/Assert\.\w+\([^\n]*(?:\.Stable\b|Rms\b)/iu.test(method)) continue;
      if (/Assert\.(?:Less|That|IsTrue|AreEqual)\w*\([^\n]*(?:Distance|Magnitude|Deviation|Position|Drift|IsFinite)/iu.test(method)) continue;
      warn((/public\s+\w+\s+(\w+)/u.exec(method)?.[1] || '稳定性')+
        ' 需查证绝对偏差。相对改善仍可能伴随大幅漂移，核对两组位置、有限性、首次接触与松绳反例。');
    }
  }
  return risks.slice(0,10).join('\n');
}

function appendInconclusive(tag,block,messages) {
  const reason = /<reason>\s*<message>([\s\S]*?)<\/message>/u.exec(block)?.[1];
  const name = /\bfullname="([^"]+)"/u.exec(tag)?.[1];
  if (reason && name) messages.push('- INCONCLUSIVE '+name.slice(0,200)+': '+
    reason.replace(/<!\[CDATA\[|\]\]>/gu,'').trim().slice(0,420));
}

export function failureFrames(xml) {
  const messages = [];
  // Parents can carry the only actionable stack when NUnit marks children
  // site="Parent". Don't let generic site="Child" summaries hide case frames.
  for (const block of xml.split(/<test-(?:case|suite)\s+/u).slice(1)) {
    const tag = block.split('>',1)[0];
    if (/\bresult="Inconclusive"/u.test(tag)) {
      appendInconclusive(tag,block,messages);
      if (messages.length >= 12) break;
      continue;
    }
    if (!isNUnitFailedResult(/result="([^"]+)"/u.exec(tag)?.[1])) continue;
    if (/\bsite="Child"/u.test(tag)) continue;
    const name = /\bfullname="([^"]+)"/u.exec(tag)?.[1];
    const detail = block.split(/<\/test-(?:case|suite)>/u,1)[0].split('<failure>',2)[1]?.split('</failure>',1)[0];
    if (!detail) continue;
    const clean = detail.replace(/<!\[CDATA\[|\]\]>|\r/gu,'').trim();
    const message = clean.split('</message>',1)[0].replace('<message>','').trim();
    const frames = clean.replace(/<\/?stack-trace>/gu,'').replaceAll('\\','/').split('\n').filter(line=>line.includes('Assets/'))
      .map(line=>line.slice(line.lastIndexOf('Assets/'),line.lastIndexOf('Assets/')+200)).slice(0,5);
    messages.push([name ? '- FAIL '+name.slice(0,200)+':' : 'NUnit:',message.split('\n').slice(0,3).join(' ').slice(0,320),...frames].join('\n'));
    if (messages.length >= 12) break;
  }
  return messages.join('\n').slice(0,4000);
}

async function readXml(handle,size,parseXml) {
  // A truncated header/tail can hide a failed or absent case in a long report.
  // Beyond the read bound, keep the run ineligible for reuse rather than infer a pass.
  if (size>32*1024*1024) return '';
  return parseXml(await handle.readFile('utf8'));
}

async function readReport(file, start, signal, parseXml=failureFrames, timeoutTail=false) {
  const info = await lstat(file);
  if (!info.isFile() || info.nlink !== 1 || info.mtimeMs < start - 1000) return '';
  const handle = await open(file,'r');
  try {
    const stat = await handle.stat();
    if (stat.ino !== info.ino || stat.dev !== info.dev || !stat.isFile()) return '';
    signal?.throwIfAborted();
    if (/\.xml$/iu.test(file)) return await readXml(handle,stat.size,parseXml);
    const data = Buffer.alloc(Math.min(64000,stat.size));
    await handle.read(data,0,data.length,stat.size-data.length);
    if (timeoutTail) return data.toString().trim().split(/\r?\n/u).slice(-30).join('\n').slice(-2400);
    return data.toString().split('\n').filter(line=>/abort_threads: Failed aborting|error CS\d+|UnityLockfile|DirectoryNotFoundException|Shader .*not found|Assembly.*(?:same folder|duplicate|non-existent|error)|\.asmdef|Scripts have compiler errors|Compilation failed/iu.test(line))
      .slice(-10).map(line=>line.slice(0,300)).join('\n');
  } finally {
    await handle.close();
  }
}

async function matchingLogsInDir(dir, pid, startedAt) {
  const actual = await realpath(dir).catch(()=>null);
  if (!actual || path.relative(dir,actual)) return [];
  const names = await readdir(dir).catch(()=>[]);
  return names.filter(name=>{
    const match = /^(?:unity-(?:editmode|playmode)|(?:editmode|playmode)-results)-(\d+)-(\d+)\.(log|xml)$/iu.exec(name);
    if (match && /^unity-/iu.test(name) !== (match[3].toLowerCase()==='log')) return false;
    return match && Number(match[2]) === pid && Number(match[1]) >= startedAt && Number(match[1]) <= Date.now();
  }).map(name=>path.join(dir,name));
}

// Use only the last editor session owned by this specific test runner. A
// workspace can contain other logs, including linked or stale output.
export async function unityTimeoutDiagnostics(project, pid, start, signal) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return '';
  const logs = await projectLogs(project, pid, start).catch(() => []);
  const stamp = file => Number(/-(\d+)-\d+\.log$/iu.exec(file)?.[1]);
  const [file] = logs.filter(f => /\.log$/iu.test(f)).sort((a,b) => stamp(b)-stamp(a));
  if (!file) return '';
  const tail = await readReport(file, start, signal, failureFrames, true).catch(() => '');
  signal?.throwIfAborted();
  return tail ? '[unity-timeout-log-tail ' + path.basename(file) + ']\n' + tail : '';
}

// The Node wrapper exits 1 on throw. Unity's *own* exit must be 0 or 2.
function reportedExits(stderr) {
  const exits = new Map();
  const lines = String(stderr).split(/\r?\n/u).filter(line=>/^\s*Error:.*(?:EditMode|PlayMode)/u.test(line));
  for (const line of lines) {
    const suites = line.match(/\b(?:EditMode|PlayMode)\b/gu) || [];
    const codes = [...line.matchAll(/(?:退出码|exit(?:\s*code)?|status)[\s:=：]*(-?\d+|null)\b/giu)].map(m=>Number(m[1]));
    if (codes.length !== 1 && codes.length !== suites.length) return null;
    if (codes.some(code=>![0,2].includes(code))) return null;
    suites.forEach((suite,i)=>exits.set(suite,codes[i] ?? codes[0]));
  }
  return exits.size ? exits : null;
}

async function projectLogs(dir,pid,start) {
  const current=await matchingLogsInDir(path.join(dir,'Logs','hanser-verify'),pid,start);
  return current.length ? current : matchingLogsInDir(path.join(dir,'Logs','taskflow-verify'),pid,start);
}

function passedNames(xml) {
  const clean=xml.replace(/<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?-->/gu,'');
  const summary=parseUnityResults(clean);
  if (!summary.ok) return null;
  const tags=clean.match(/<test-case\s[^>]*>/gu) || [];
  const passed=tags.filter(tag=>/\sresult="Passed"/u.test(tag));
  if (passed.length!==summary.total || tags.length!==summary.total) return null;
  const names=passed.map(tag=>/\sfullname="([^"]+)"/u.exec(tag)?.[1]).filter(Boolean);
  return names.length===summary.total ? names : null;
}

export async function unityReportCases(pid,start,dir,signal,stdout) {
  const files=await projectLogs(dir,pid,start);
  if (!files.length) {
    // Non-Unity repositories may implement the portable two-suite console protocol only.
    const project=await lstat(path.join(dir,'ProjectSettings','ProjectVersion.txt')).catch(error=>{
      if (error.code!=='ENOENT') throw error;
      return null;
    });
    return project ? null : [];
  }
  const names=new Set();
  for (const suite of ['EditMode','PlayMode']) {
    const xml=files.filter(f=>path.basename(f).toLowerCase().startsWith(suite.toLowerCase()+'-results-'));
    if (xml.length!==1) return null;
    const cases=await readReport(xml[0],start,signal,passedNames);
    if (!cases?.length || !stdout.includes('[unity-tests] '+suite+' total='+cases.length+' ')) return null;
    for (const name of cases) names.add(name);
  }
  return [...names];
}

// Retained for callers inspecting the run summary without consuming cases.
export async function completeUnityReports(pid,start,dir,signal) {
  const files=await projectLogs(dir,pid,start);
  if (!files.length) return true;
  for (const suite of ['EditMode','PlayMode']) {
    const issue=await suiteIssue(suite,files,new Map(),start,{stdout:'[unity-tests] '+suite},signal);
    if (issue) return false;
  }
  return true;
}

async function suiteIssue(suite,files,exits,start,error,signal) {
  const key = suite.toLowerCase();
  const xml = files.filter(file=>path.basename(file).toLowerCase().startsWith(key+'-results-'));
  const ran = exits.has(suite) || String(error.stdout).includes('[unity-tests] '+suite)
    || files.some(file=>path.basename(file).toLowerCase().startsWith('unity-'+key+'-'));
  if (!xml.length) return ran ? 'missing_test_xml' : null;
  if (xml.length !== 1) return 'ambiguous_test_xml';
  const valid = await readReport(xml[0],start,signal,text=>{
    const complete = exits.has(suite) ? completedAssertionFailure(text,exits.get(suite)) : parseUnityResults(text).ok;
    return complete ? 'complete' : '';
  });
  return valid ? null : 'invalid_test_xml';
}

function runnerIssue(error,signal) {
  if (signal?.aborted || error.aborted) return 'aborted';
  if (error.timedOut || error.stopReason==='timeout') return 'timed_out';
  if (error.killed || error.signal || error.stopReason || error.terminationConfirmed===false) return 'process_stopped';
  if (![1,2].includes(error.code ?? error.exitCode)) return 'runner_exit_unconfirmed';
  if (unityCompilerError.test([error.stderr,error.stdout].join('\n'))) return 'compile_error';
  return null;
}

// Bind each reported failure to this wrapper's fresh output. A second, passing
// suite is fine. A partial second run must never publish the first suite's cache.
export async function inspectUnityFailure(pid,start,dir,error,signal) {
  const issue = runnerIssue(error,signal);
  if (issue) return {cleanTestFailure:false,skipSaveReason:issue};
  const exits = reportedExits(error.stderr);
  if (!exits) return {cleanTestFailure:false,skipSaveReason:'runner_exit_unconfirmed'};
  const files = await projectLogs(dir,pid,start);
  for (const file of files.filter(f=>/\.log$/iu.test(f))) {
    if (unityCompilerError.test(await readReport(file,start,signal))) {
      return {cleanTestFailure:false,skipSaveReason:'compile_error'};
    }
  }
  for (const suite of ['EditMode','PlayMode']) {
    const reason = await suiteIssue(suite,files,exits,start,error,signal);
    if (reason) return {cleanTestFailure:false,skipSaveReason:reason};
  }
  const editModeOnly = exits.has('EditMode') && !files.some(file=>/playmode/iu.test(path.basename(file)));
  return {cleanTestFailure:true,editModeOnly};
}

export async function cleanUnityAssertion(pid,start,dir,error,signal) {
  return (await inspectUnityFailure(pid,start,dir,error,signal)).cleanTestFailure;
}

async function matchingLogs(root, folder, pid, startedAt) {
  return projectLogs(path.join(root,folder),pid,startedAt);
}

async function findDuplicateAsmdefHints(projectDir) {
  if (!projectDir) return [];
  const assetsDir = path.join(projectDir, 'Assets');
  const entries = await readdir(assetsDir, { recursive: true }).catch(() => []);
  const byDir = new Map();
  for (const rel of entries) {
    const normalized = String(rel).replaceAll('\\', '/');
    if (!normalized.toLowerCase().endsWith('.asmdef')) continue;
    const folder = path.posix.dirname(normalized);
    byDir.set(folder, [...(byDir.get(folder) || []), `Assets/${normalized}`]);
  }
  const hints = [];
  for (const [folder, files] of byDir) {
    if (files.length > 1) {
      hints.push(`Unity 目录 Assets/${folder} 存在多个 .asmdef 文件（Unity 禁止同目录多 .asmdef，会导致编译/测试直接失败）：${files.join(', ')}。请将新建测试 .asmdef 与测试脚本放入独立子目录，或合并到已有测试程序集。`);
    }
  }
  return hints;
}

// stdout and stderr are captured separately. Keep the suite attached to each
// fresh NUnit case through clipping, sorting and an automatic milestone retry.
async function projectFailureReport(file, startedAt, signal) {
  const report = await readReport(file,startedAt,signal).catch(()=> '');
  const mode = /^(EditMode|PlayMode)-results-/iu.exec(path.basename(file))?.[1];
  if (!mode || !report) return report;
  const suite = mode.toLowerCase() === 'playmode' ? 'PlayMode' : 'EditMode';
  return report.replace(/^(- FAIL [^\n]+:)$/gmu, '$1 [unity-case '+suite+']');
}

export async function unityDiagnostics(pid, startedAt, root = cacheRoot(), signal, projectDir = null) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return '';
  const results = await findDuplicateAsmdefHints(projectDir);
  if (projectDir) {
    const localLogs = await projectLogs(projectDir,pid,startedAt).catch(() => []);
    for (const file of localLogs.slice(0, 4)) results.push(await projectFailureReport(file, startedAt, signal));
  }
  const folders = (await readdir(root,{withFileTypes:true}).catch(()=>[]))
    .filter(entry=>entry.isDirectory() && /^[\w-]{1,32}-[a-f0-9]{8}$/iu.test(entry.name));
  for (const folder of folders.slice(0,128)) {
    signal?.throwIfAborted();
    const logs = await matchingLogs(root,folder.name,pid,startedAt).catch(()=>[]);
    for (const file of logs.slice(0,4)) results.push(await readReport(file,startedAt,signal).catch(()=> ''));
    if (logs.length) break;
  }
  const text = [...new Set(results.filter(Boolean))].join('\n').slice(0,4800);
  // Project-aware routing consumes tagged NUnit records. The standalone
  // diagnostic API returns plain case names for its existing callers.
  return projectDir ? text : text.replace(/^- FAIL ([^\n]+):$/gmu, '$1');
}

const primitive = /\bPrimitiveType\.(?:Cube|Sphere|Quad)\b/u;
const customArt = /\b(?:MeshFilter|MeshRendererData|SkinnedMeshRenderer|SpriteRenderer|SpriteShape|Texture2D|Instantiate|SetParent|CombineMeshes|CreateMesh|SetTexture|CreateSprite)\b|\bnew\s+(?:Mesh|Material)\b|\.(?:parent|sharedMesh|mesh|sharedMaterial|material|mainTexture)\s*=(?!=)|prefab/iu;
const richVisual = /\b(?:SkinnedMeshRenderer|SpriteRenderer|SpriteShape|Texture2D|Instantiate|CombineMeshes|CreateMesh|SetTexture|CreateSprite|ParticleSystem|TrailRenderer)\b|\bnew\s+Mesh\b|Resources\.Load|prefab/iu;
const barePool = /EnsurePool\s*\([^)]*PrimitiveType\.(?:Cube|Sphere)\b/u;
const control = /\b(?:Button|AddListener|IPointerClickHandler|OnPointerClick|OnGUIButton|UIDocument|VisualElement|Tutorial|Onboarding)\b|\.clicked\s*\+=|新手|点击|引导/iu;
const telemetry = /(?:GUI(?:Layout)?\.Label|\.text\s*=|OnGUI\s*\()/u;
const hotkeys = /KeyCode\.|GetKeyDown|keyboard\.current|\b(?:hotkeys?|telemetry|debug|fps)\b|\bF\d+\b/iu;
const bypass = /\.onClick\.Invoke\s*\(|\.(?:TryBuild|BuildTower|PlaceTower|TryPlaceTower|SelectTower|OnBuildClicked)\s*\(/u;
const inputChain = /Queue(?:Delta)?StateEvent|ExecuteEvents|PointerEventData|Press\s*\(|SimulateTouch|Click\s*\(/u;

function signal(file,code,pattern,reason) {
  const match = pattern.exec(file.content);
  const line = file.content.slice(0,match.index).split('\n').length;
  return {code,path:file.path,line,reason};
}

function visualRisk(sources) {
  const bare = sources.find(f => primitive.test(f.content) && /CreatePrimitive\s*\(/u.test(f.content));
  if (bare && !sources.some(f => customArt.test(f.content))) {
    return signal(bare,'whitebox_primitives_only',primitive,'仅发现基础几何体，需核对场景资源、组合表现和角色轮廓');
  }
  const pooledWhitebox = sources.find(f => barePool.test(f.content));
  if (pooledWhitebox && !sources.some(f => richVisual.test(f.content))) {
    return signal(pooledWhitebox,'whitebox_primitives_only',barePool,'建筑或敌人对象池仅使用单色基础几何体，缺少纹理、自定义网格、粒子或预制体表现');
  }
  return null;
}

function hudRisk(sources,contract) {
  const ui = contract?.criteria?.some(c => /ui|hud|ux|interaction|onboarding|controls|交互|界面|引导/iu.test(c.domain));
  const hud = ui ? sources.find(f => telemetry.test(f.content) && hotkeys.test(f.content)) : null;
  if (!hud) return null;
  if (!sources.some(f => control.test(f.content))) {
    return signal(hud,'raw_debug_hud_without_interactive_ui',telemetry,'检测到调试或快捷键文本，未发现可点击控件或引导，请核实实际界面');
  }
  if (/^zh/iu.test(String(contract?.language || '')) && !sources.some(f => /[\u4e00-\u9fff]/u.test(f.content))) {
    return signal(hud,'raw_debug_hud_without_interactive_ui',telemetry,'体验契约要求中文界面，但 HUD 与表现脚本未发现中文文案，疑似纯英文调试面板');
  }
  return null;
}

function sceneReloadRisk(sources) {
  const bootstrap = sources.find(f => /BeforeSceneLoad/u.test(f.content) && /sceneLoaded/u.test(f.content));
  if (!bootstrap || sources.some(f => /AfterSceneLoad/u.test(f.content))) return null;
  return signal(
    bootstrap,
    'missing_after_scene_load_bootstrap',
    /BeforeSceneLoad/u,
    '运行时引导仅依赖 BeforeSceneLoad + SceneManager.sceneLoaded，Unity 6 DisableSceneReload 模式下点 Play 会黑屏，需补充 AfterSceneLoad 幂等初始化',
  );
}

function presentationRisks(sources,contract) {
  return [visualRisk(sources), hudRisk(sources,contract), sceneReloadRisk(sources)].filter(Boolean);
}

export function inspectUnityExperienceSignals(files,contract) {
  const scripts = files.filter(f => /\.cs$/iu.test(f.path)).map(f => ({
    path:f.path,content:f.content.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/gu,m=>m.replace(/[^\n]/gu,' ')),
  }));
  const isTest = f => /(?:\/Tests?\/|Tests?\.cs$|\/PlayMode\/)/iu.test(f.path) || /\[UnityTest\]/u.test(f.content);
  const risks = presentationRisks(scripts.filter(f=>!isTest(f)),contract);
  for (const file of scripts.filter(isTest)) {
    if (/EditMode/iu.test(file.path)) continue;
    if (bypass.test(file.content) && !inputChain.test(file.content)) {
      risks.push(signal(file,'direct_ui_invoke_bypass',bypass,'直接调用回调或建造方法，未发现输入事件链，需核对 PlayMode 交互覆盖'));
    }
  }
  return risks;
}
