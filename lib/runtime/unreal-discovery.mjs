import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

function scanUnrealSubdirs(parent, roots) {
  let dirs = [];
  try { dirs = readdirSync(parent, { withFileTypes: true }); } catch { return; }
  for (const d of dirs) {
    if (!d.isDirectory() || !/^UE_5\.\d+/iu.test(d.name)) continue;
    const first = path.join(parent, d.name);
    roots.push(first);
    let nested = [];
    try { nested = readdirSync(first, { withFileTypes: true }); } catch { continue; }
    for (const sub of nested) {
      if (sub.isDirectory() && /^UE_5\.\d+/iu.test(sub.name)) roots.push(path.join(first, sub.name));
    }
  }
}

function candidateUnrealRoots(env = process.env) {
  const roots = [];
  for (const key of ['UNREAL_ENGINE_ROOT', 'UE_ROOT']) {
    if (env[key]) {
      const root = String(env[key]).trim();
      roots.push(root);
      scanUnrealSubdirs(root, roots);
    }
  }
  const parents = process.platform === 'win32'
    ? [
      'E:\\Epic Games',
      'E:\\Tools\\Epic Games',
      'D:\\Epic Games',
      path.join(env.ProgramFiles || 'C:\\Program Files', 'Epic Games'),
    ]
    : ['/Users/Shared/Epic Games', '/opt/unreal-engine'];
  for (const parent of parents) {
    if (existsSync(parent)) scanUnrealSubdirs(parent, roots);
  }
  return [...new Set(roots)];
}

function engineVersionAt(root) {
  try {
    const doc = JSON.parse(readFileSync(path.join(root, 'Engine', 'Build', 'Build.version'), 'utf8'));
    return [doc.MajorVersion, doc.MinorVersion].join('.');
  } catch { return '5.x'; }
}

function buildUnrealEntry(engineRoot) {
  const binDir = path.join(engineRoot, 'Engine', 'Binaries', process.platform === 'win32' ? 'Win64' : 'Linux');
  const editorExe = path.join(binDir, process.platform === 'win32' ? 'UnrealEditor.exe' : 'UnrealEditor');
  const editorCmdExe = path.join(binDir, process.platform === 'win32' ? 'UnrealEditor-Cmd.exe' : 'UnrealEditor-Cmd');
  if (!existsSync(editorCmdExe) && !existsSync(editorExe)) return null;
  const verMatch = /UE_(5\.\d+(?:\.\d+)?)/iu.exec(path.basename(engineRoot));
  return {
    found: true,
    version: verMatch ? verMatch[1] : engineVersionAt(engineRoot),
    engineRoot,
    editorExe: existsSync(editorExe) ? editorExe : null,
    editorCmdExe: existsSync(editorCmdExe) ? editorCmdExe : editorExe,
    templatesDir: path.join(engineRoot, 'Templates'),
  };
}

export function detectLocalUnreal(env = process.env, { engineAssociation = null } = {}) {
  const matches = entry => !engineAssociation || entry?.version === engineAssociation || entry?.version === engineAssociation.split(".").slice(0, 2).join(".");
  const pinnedExe = String(env.UE_EDITOR_PATH || '').trim();
  if (pinnedExe && existsSync(pinnedExe)) {
    const engineRoot = path.resolve(pinnedExe, '..', '..', '..', '..');
    const pinned = buildUnrealEntry(engineRoot) || {
      found: true,
      version: '5.x',
      engineRoot,
      editorExe: pinnedExe,
      editorCmdExe: pinnedExe,
      templatesDir: path.join(engineRoot, 'Templates'),
    };
    if (matches(pinned)) return pinned;
  }
  const found = candidateUnrealRoots(env)
    .map(buildUnrealEntry)
    .filter(Boolean)
    .sort((a, b) => b.version.localeCompare(a.version, 'en', { numeric: true }));
  return found.find(matches) || {
    found: false,
    version: null,
    engineRoot: null,
    editorExe: null,
    editorCmdExe: null,
    templatesDir: null,
  };
}

// Standalone project verifiers embed the same discovery functions as the host.
export function unrealDiscoverySource() {
  return [scanUnrealSubdirs, candidateUnrealRoots, engineVersionAt, buildUnrealEntry, detectLocalUnreal].join("\n");
}
