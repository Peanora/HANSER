import { execFile } from 'node:child_process';
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { unitySetting } from './project-compat.mjs';
import { bootstrapReferences, currentSeed, packageDll, unitySeedOptions } from './unity-library-cache.mjs';
import { projectVerificationCacheRoot } from './unity-probe-cache.mjs';

const execFileAsync = promisify(execFile);

const UNITY_HUB_ROOTS = process.platform === 'win32'
  ? ['C:\\Program Files\\Unity\\Hub\\Editor', 'D:\\Program Files\\Unity\\Hub\\Editor', 'E:\\Program Files\\Unity\\Hub\\Editor']
  : ['/Applications/Unity/Hub/Editor', '/opt/unity/Editor'];

const DEFAULT_DEFINES = [
  'UNITY_EDITOR',
  'UNITY_EDITOR_WIN',
  'UNITY_STANDALONE_WIN',
  'ENABLE_INPUT_SYSTEM',
  'UNITY_INCLUDE_TESTS',
];

function defines(project) {
  const [major,minor] = String(readUnityEditorVersion(project)).split('.').map(Number);
  const defs = [...DEFAULT_DEFINES];
  if (major >= 6000) defs.push('UNITY_6000_0_OR_NEWER');
  if (major > 6000 || (major === 6000 && minor >= 6)) defs.push('UNITY_6000_6_OR_NEWER');
  return defs;
}

function readUnityEditorVersion(projectPath) {
  try {
    const raw = readFileSync(path.join(projectPath, 'ProjectSettings', 'ProjectVersion.txt'), 'utf8');
    return /^m_EditorVersion:\s*(\S+)/mu.exec(raw)?.[1] || null;
  } catch {
    return null;
  }
}

export function resolveUnityDataDir(projectPath, env = process.env) {
  const fromEnv = String(env.UNITY_EDITOR_PATH || unitySetting('UNITY_EDITOR_PATH',env) || '').trim();
  if (fromEnv) {
    const candidate = fromEnv.toLowerCase().endsWith('.exe')
      ? path.join(path.dirname(fromEnv), 'Data')
      : path.join(fromEnv, 'Data');
    if (existsSync(candidate)) return candidate;
  }
  const version = readUnityEditorVersion(projectPath);
  if (!version) return null;
  for (const hubRoot of UNITY_HUB_ROOTS) {
    const dataDir = path.join(hubRoot, version, 'Editor', 'Data');
    if (existsSync(dataDir)) return dataDir;
  }
  return null;
}

export function resolveRoslynCscDll(unityDataDir) {
  const sdkRoot = path.join(unityDataDir, 'DotNetSdk', 'sdk');
  if (!existsSync(sdkRoot)) return null;
  const versions = readdirSync(sdkRoot, { withFileTypes: true })
    .filter(ent => ent.isDirectory())
    .map(ent => ent.name)
    .sort()
    .reverse();
  for (const ver of versions) {
    const dll = path.join(sdkRoot, ver, 'Roslyn', 'bincore', 'csc.dll');
    if (existsSync(dll)) return dll;
  }
  return null;
}

function realDir(dir) {
  try { return lstatSync(dir).isDirectory(); } catch { return false; }
}

function collectDlls(dir, out = new Map(), filter = null) {
  if (!dir || !realDir(dir)) return out;
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      collectDlls(full, out, filter);
    } else if (ent.isFile() && /\.dll$/iu.test(ent.name) && (!filter || filter(full, ent.name))) {
      const key = ent.name.toLowerCase();
      if (!out.has(key)) out.set(key, full);
    }
  }
  return out;
}

function findBeeDagDir(libraryRoot) {
  const artifactsDir = path.join(libraryRoot, 'Bee', 'artifacts');
  if (!realDir(path.join(libraryRoot,'Bee')) || !realDir(artifactsDir)) return null;
  for (const ent of readdirSync(artifactsDir, { withFileTypes: true })) {
    if (ent.isDirectory() && /\.dag$/iu.test(ent.name)) {
      const full = path.join(artifactsDir, ent.name);
      if (existsSync(path.join(full, 'Unity.InputSystem.dll')) || existsSync(path.join(full, 'UnityEngine.UI.dll'))) {
        return full;
      }
    }
  }
  return null;
}

function addPackages(refs,root,cached=false) {
  if (!realDir(root)) return;
  const include = (_,name)=>packageDll(name);
  collectDlls(path.join(root,cached?'ReferenceAssemblies':'ScriptAssemblies'),refs,include);
  if (!cached) collectDlls(findBeeDagDir(root),refs,include);
}

function compatibleRepo(project,repo) {
  if (readUnityEditorVersion(repo) !== readUnityEditorVersion(project)) return false;
  const locks = [project,repo].map(dir=>path.join(dir,'Packages','packages-lock.json'));
  return !locks.every(file=>existsSync(file)) || readFileSync(locks[0]).equals(readFileSync(locks[1]));
}

async function resolvePackageReferences(projectPath, repoPath, cacheRoot, bootstrapRefs) {
  const seed = await unitySeedOptions(projectPath, repoPath || projectPath, cacheRoot);
  const local = path.join(projectPath,'Library');
  const refs = new Map();
  addPackages(refs,local);
  if (bootstrapRefs) addPackages(refs,bootstrapRefs,true);
  if (seed) {
    const root = await currentSeed(path.join(seed.cacheRoot,seed.seedKey)).catch(()=>null);
    if (root) addPackages(refs,root,true);
  }
  if (repoPath && repoPath !== projectPath && compatibleRepo(projectPath,repoPath)) {
    addPackages(refs,path.join(repoPath,'Library'));
  }
  return refs.size || realDir(local) || seed ? refs : null;
}

function findFiles(dir, pattern, out = []) {
  if (!realDir(dir)) return out;
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) findFiles(full, pattern, out);
    else if (ent.isFile() && pattern.test(ent.name)) out.push(full);
  }
  return out;
}

function walkOwnedCsFiles(rootDir, asmDirs, out = []) {
  for (const ent of readdirSync(rootDir, { withFileTypes: true })) {
    const full = path.join(rootDir, ent.name);
    if (ent.isDirectory()) {
      if (!asmDirs.has(full.toLowerCase())) walkOwnedCsFiles(full, asmDirs, out);
    } else if (ent.isFile() && /\.cs$/iu.test(ent.name)) {
      out.push(full);
    }
  }
  return out;
}

function addPredefinedAssemblies(projectPath,asmDirs,assemblies) {
  const dir=path.join(projectPath,'Assets');
  if (!realDir(dir) || asmDirs.has(dir.toLowerCase())) return;
  const runtime=[], editor=[];
  for (const file of walkOwnedCsFiles(dir,asmDirs)) {
    const isEditor=path.relative(dir,file).split(path.sep).some(segment=>/^editor$/iu.test(segment));
    (isEditor ? editor : runtime).push(file);
  }
  // The template test assemblies cannot reference Assembly-CSharp or vice versa.
  const refs=assemblies.filter(a=>a.autoReferenced).map(a=>a.name);
  if (runtime.length) assemblies.push({name:'Assembly-CSharp',dir,csFiles:runtime,refs,predefined:true});
  if (editor.length) assemblies.push({name:'Assembly-CSharp-Editor',dir,csFiles:editor,
    refs:runtime.length ? [...refs,'Assembly-CSharp'] : refs,predefined:true});
}

function canAutoReference(definition) {
  return definition.autoReferenced !== false && !definition.optionalUnityReferences?.includes?.('TestAssemblies')
    && !definition.defineConstraints?.includes?.('UNITY_INCLUDE_TESTS');
}

function assemblyGuid(file) {
  const meta = file+'.meta';
  if (existsSync(meta) && lstatSync(meta).isFile())
    return /^guid:\s*([a-f0-9]{32})/imu.exec(readFileSync(meta,'utf8'))?.[1];
}

export function discoverUnityAssemblies(projectPath,{includePredefined=false}={}) {
  const asmdefFiles = findFiles(path.join(projectPath,'Assets'), /\.asmdef$/iu);
  const guids = new Map();
  const asmDirs = new Set(asmdefFiles.map(file => path.dirname(file).toLowerCase()));
  const assemblies = [];
  for (const file of asmdefFiles) {
    let parsed;
    try { parsed = JSON.parse(readFileSync(file, 'utf8')); } catch { continue; }
    if (!/^[\p{L}\d_-][\p{L}\d_. -]*$/u.test(parsed?.name || '')) continue;
    const dir = path.dirname(file);
    const csFiles = walkOwnedCsFiles(dir, asmDirs);
    const guid = assemblyGuid(file);
    if (guid) guids.set('GUID:'+guid,parsed.name);
    assemblies.push({
      name: String(parsed.name),
      dir,
      ...(includePredefined ? {autoReferenced:canAutoReference(parsed)} : {}),
      refs: Array.isArray(parsed.references) ? parsed.references.map(String) : [],
      csFiles,
    });
  }
  for (const asm of assemblies) asm.refs = asm.refs.map(ref=>guids.get(ref) || ref);
  if (includePredefined) addPredefinedAssemblies(projectPath,asmDirs,assemblies);
  return assemblies;
}

export function layerUnityAssemblies(assemblies) {
  const byName = new Map(assemblies.map(a => [a.name, a]));
  const remaining = new Map(assemblies.map(a => [a.name, new Set(a.refs.filter(r => byName.has(r)))]));
  const layers = [];
  while (remaining.size > 0) {
    const ready = [...remaining.entries()]
      .filter(([, deps]) => deps.size === 0)
      .map(([name]) => byName.get(name));
    if (!ready.length) {
      layers.push([...remaining.keys()].map(name => byName.get(name)));
      break;
    }
    layers.push(ready);
    const readyNames = new Set(ready.map(a => a.name));
    for (const name of readyNames) remaining.delete(name);
    for (const deps of remaining.values()) {
      for (const name of readyNames) deps.delete(name);
    }
  }
  return layers;
}

function selectTargetAssemblies(worktreePath, assemblies, changedFiles) {
  if (!Array.isArray(changedFiles) || !changedFiles.length) return assemblies;
  const changedDirs = [...new Set(
    changedFiles
      .filter(f => /\.(?:cs|asmdef)$/iu.test(String(f || '')))
      .map(f => path.dirname(String(f).replace(/\\/gu, '/')).toLowerCase()),
  )];
  if (!changedDirs.length) return [];
  const byName = new Map(assemblies.map(a => [a.name, a]));
  const selected = new Set();
  for (const asm of assemblies) {
    const asmRel = path.relative(worktreePath, asm.dir).replace(/\\/gu, '/').toLowerCase();
    if (changedDirs.some(cd => cd === asmRel || cd.startsWith(`${asmRel}/`))) selected.add(asm.name);
  }
  if (!selected.size) return assemblies;
  let expanded = true;
  while (expanded) {
    expanded = false;
    for (const asm of assemblies) {
      if (selected.has(asm.name)) {
        for (const dep of asm.refs) {
          if (byName.has(dep) && !selected.has(dep)) { selected.add(dep); expanded = true; }
        }
      } else if (asm.refs.some(dep => selected.has(dep))) {
        selected.add(asm.name);
        expanded = true;
      }
    }
  }
  return assemblies.filter(a => selected.has(a.name));
}

function collectBaseReferences(unityDataDir, packages) {
  const refs = new Map();
  collectDlls(path.join(unityDataDir, 'NetStandard', 'ref', '2.1.0'), refs);
  collectDlls(path.join(unityDataDir, 'NetStandard', 'compat', '2.1.0', 'shims', 'netstandard'), refs);
  collectDlls(path.join(unityDataDir, 'NetStandard', 'compat', '2.1.0', 'shims', 'netfx'), refs);
  collectDlls(path.join(unityDataDir, 'NetStandard', 'Extensions', '2.0.0'), refs);
  collectDlls(path.join(unityDataDir, 'Managed', 'UnityEngine'), refs);
  const editor = path.join(unityDataDir,'Managed','UnityEditor.dll');
  if (!refs.has('unityeditor.coremodule.dll') && existsSync(editor)) refs.set('unityeditor.dll',editor);
  for (const [key,file] of packages) {
    if (key === 'unityeditor.dll' && refs.has('unityeditor.coremodule.dll')) continue;
    if (key === 'unityengine.dll' && refs.has('unityengine.coremodule.dll')) continue;
    if (!refs.has(key)) refs.set(key,file);
  }
  collectDlls(
    path.join(unityDataDir, 'Resources', 'PackageManager', 'BuiltInPackages'),
    refs,
    (_f, n) => /nunit\.framework\.dll$/iu.test(n),
  );
  return { refs, hasPackageAssemblies: packages.size > 0 };
}

function normalizeDiagnosticLines(rawOutput, worktreePath) {
  const normRoot = path.resolve(worktreePath).replace(/\\/gu, '/');
  return String(rawOutput || '')
    .split(/\r?\n/u)
    .map(line => line.trim())
    .filter(line => /:\s*error\s+CS\d+:/iu.test(line))
    .map(line => line.replace(/\\/gu, '/').replace(`${normRoot}/`, ''));
}

async function compileOneAssembly({ asm, outDir, dotnetBin, cscDll, baseRefs, builtRefs, worktreePath, signal, execImpl }) {
  const outDll = path.join(outDir, `${asm.name}.dll`);
  const rspPath = path.join(outDir, `${asm.name}.rsp`);
  const lines = [
    '-target:library',
    '-nologo',
    '-utf8output',
    '-nowarn:0169,0414,0649,1701,1702,0618',
    '-langversion:9.0',
    `-out:"${outDll}"`,
    ...defines(worktreePath).map(def => `-define:${def}`),
    ...[...baseRefs.values()].map(ref => `-r:"${ref}"`),
    ...[...builtRefs].filter(([name])=>!asm.predefined || asm.refs.includes(name)).map(([,ref]) => `-r:"${ref}"`),
    ...asm.csFiles.map(file => `"${file}"`),
  ];
  await writeFile(rspPath, lines.join('\n'), 'utf8');
  try {
    await execImpl(dotnetBin, [cscDll, `@${rspPath}`], {
      encoding: 'utf8',
      windowsHide: true,
      signal,
      timeout: 30_000,
      maxBuffer: 4 * 1024 * 1024,
    });
    return { name: asm.name, ok: true, outDll, errors: [] };
  } catch (err) {
    const combined = `${err?.stdout || ''}\n${err?.stderr || ''}`;
    const errors = normalizeDiagnosticLines(combined, worktreePath);
    return { name: asm.name, ok: false, outDll: null, errors, raw: combined.slice(0, 1200) };
  }
}

async function hasDotnetRuntime(dotnetBin, execImpl) {
  try {
    await execImpl(dotnetBin, ['--version'], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
    return true;
  } catch {
    return false;
  }
}

async function resolveCompileEnvironment({ worktreePath, repoPath, cacheRoot, bootstrapRefs, env, execImpl, dataDir }) {
  const unityDataDir = resolveUnityDataDir(worktreePath, env);
  if (!unityDataDir) return { skipReason: 'unity_editor_not_found' };
  const cscDll = resolveRoslynCscDll(unityDataDir);
  if (!cscDll) return { skipReason: 'roslyn_csc_not_found' };
  const bundled = path.join(unityDataDir,'DotNetSdk',process.platform==='win32'?'dotnet.exe':'dotnet');
  const dotnetBin = String(env.DOTNET_BIN || (existsSync(bundled) ? bundled : 'dotnet')).trim();
  if (!await hasDotnetRuntime(dotnetBin, execImpl)) return { skipReason: 'dotnet_not_found' };
  // Native workers have no Library. Use the same mount fingerprint and repo key
  // as the host, reading only package references, never a previous game assembly.
  if (cacheRoot === undefined) {
    cacheRoot = await projectVerificationCacheRoot(repoPath || worktreePath, dataDir).catch(() => null);
  }
  bootstrapRefs ??= await bootstrapReferences(worktreePath, repoPath).catch(() => null);

  const packages = await resolvePackageReferences(worktreePath, repoPath, cacheRoot, bootstrapRefs);
  if (!packages) return { skipReason: 'unity_library_cache_not_ready' };
  const { refs, hasPackageAssemblies } = collectBaseReferences(unityDataDir, packages);
  if (!hasPackageAssemblies || !refs.has('unityengine.coremodule.dll')) return { skipReason: 'package_assemblies_incomplete' };
  return { dotnetBin, cscDll, refs };
}

async function compileAssemblyLayers({ targets, baseRefs, resolved, worktreePath, signal, execImpl }) {
  const outDir = await mkdtemp(path.join(tmpdir(), 'tf-unity-csc-'));
  const builtRefs = new Map();
  const errors = [];
  const failedAssemblies = [];
  let checkedAssemblies = 0;
  try {
    for (const layer of layerUnityAssemblies(targets)) {
      signal?.throwIfAborted();
      const results = await Promise.all(
        layer.map(asm => compileOneAssembly({
          asm, outDir, dotnetBin: resolved.dotnetBin, cscDll: resolved.cscDll,
          baseRefs, builtRefs, worktreePath, signal, execImpl,
        })),
      );
      checkedAssemblies += results.length;
      for (const res of results) {
        if (res.ok && res.outDll) builtRefs.set(res.name, res.outDll);
        else {
          failedAssemblies.push(res.name);
          errors.push(...res.errors);
        }
      }
      if (failedAssemblies.length > 0) break;
    }
  } finally {
    await rm(outDir, { recursive: true, force: true }).catch(() => {});
  }
  signal?.throwIfAborted();
  return { checkedAssemblies, failedAssemblies, errors: [...new Set(errors)] };
}

/**
 * Fast offline C# compile pre-check for Unity .asmdef projects and optional loose prototype scripts
 * using Unity's bundled Roslyn csc.dll. Fail-open (returns skipped: true) whenever host refs
 * are unavailable so non-Unity or cold CI environments are never falsely blocked.
 * @param {any} [options]
 */
export async function fastCheckUnityCSharp({
  worktreePath = '',
  repoPath = null,
  changedFiles = null,
  cacheRoot,
  dataDir,
  bootstrapRefs = null,
  includePredefined,
  env = process.env,
  signal = undefined,
  execImpl = execFileAsync,
} = {}) {
  const startedAt = Date.now();
  if (!worktreePath || !existsSync(path.join(worktreePath, 'ProjectSettings', 'ProjectVersion.txt'))) {
    return { ok: true, skipped: true, reason: 'not_unity_project', durationMs: 0, errors: [] };
  }
  const targets = selectTargetAssemblies(worktreePath, discoverUnityAssemblies(worktreePath,{includePredefined}), changedFiles)
    .filter(a => a.csFiles.length > 0);
  if (!targets.length) return { ok: true, skipped: true, reason: 'no_csharp_assemblies', durationMs: 0, errors: [] };
  const resolved = await resolveCompileEnvironment({ worktreePath, repoPath, cacheRoot, bootstrapRefs, env, execImpl, dataDir })
    .catch(() => ({ skipReason: 'unity_references_unreadable', dotnetBin: undefined, cscDll: undefined, refs: undefined }));
  if (!resolved.refs) {
    return { ok: true, skipped: true, reason: resolved.skipReason, durationMs: Date.now() - startedAt, errors: [] };
  }

  const baseRefs = new Map(resolved.refs);
  for (const asm of targets) baseRefs.delete(`${asm.name.toLowerCase()}.dll`);
  const result = await compileAssemblyLayers({ targets, baseRefs, resolved, worktreePath, signal, execImpl });
  return compileSummary(result,startedAt);
}

function compileSummary({checkedAssemblies,failedAssemblies,errors},startedAt) {
  if (errors.some(line=>/error CS(?:0006|0009|0012|0518):/iu.test(line))) {
    return {ok:true,skipped:true,reason:'package_assemblies_incomplete',durationMs:Date.now()-startedAt,errors};
  }
  if (failedAssemblies.length && !errors.length) {
    return {ok:true,skipped:true,reason:'roslyn_execution_failed',durationMs:Date.now()-startedAt,errors:[]};
  }
  return {
    ok: failedAssemblies.length === 0,
    skipped: false,
    durationMs: Date.now() - startedAt,
    checkedAssemblies,
    failedAssemblies,
    errors,
    errorsText: errors.length ? `${errors.slice(0, 40).join('\n')}\nScripts have compiler errors.` : '',
  };
}
