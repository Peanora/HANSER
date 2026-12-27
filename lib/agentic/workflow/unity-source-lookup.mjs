import { catalogPath, referencedEvidencePaths } from './referenced-evidence.mjs';

// A review may name a C# type as a file. Only look among safe Git blobs in
// the same Unity folder, and never replace an existing or unreadable entry.
function allowed(file, mounts) {
  if (!file.startsWith('Assets/') || !file.endsWith('.cs') || file.length > 240) return false;
  if (file.split('/').some(p => !p || p.startsWith('.') || /^ExternalAssets$/iu.test(p))) return false;
  return !catalogPath(file, mounts) && referencedEvidencePaths({ extra:[file] }).length === 1;
}

const folder = file => file.slice(0, file.lastIndexOf('/') + 1);
const typeName = file => file.slice(file.lastIndexOf('/') + 1, -3);

// Skip comments and quoted text before matching declaration tokens. No project
// compiler, build scripts, worktree files or checkout filters are involved.
const nonCode = /\/\/[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)|("{3,})[\s\S]*?(?:\1|$)|@(?:\$)?"(?:""|[^"])*(?:"|$)|"(?:\\[^\r\n]|[^"\\\r\n])*"|'(?:\\[^\r\n]|[^'\\\r\n])*'/gu;
const declaration = /(?<![\p{ID_Continue}@])(?:class|struct|interface|enum|record(?:\s+(?:class|struct))?)\s+@?([\p{ID_Start}_]\p{ID_Continue}*)\s*(?=[{(<:;])/gu;

function declarations(bytes) {
  if (bytes.includes(0)) return new Set();
  const code = bytes.toString('utf8').replace(nonCode, ' ');
  return new Set([...code.matchAll(declaration)].map(match => match[1]));
}

function lookups(ctx, snapshot) {
  const { repositoryProfile, unityAssetPaths, evidenceMounts } = ctx.state;
  if (repositoryProfile?.engine !== 'unity' || !ctx.requestedSources?.length) return [];
  const inventory = new Set(unityAssetPaths);
  return [...new Set(ctx.requestedSources)].filter(file =>
    !snapshot.has(file) && !inventory.has(file) && allowed(file, evidenceMounts) &&
    /^[\p{ID_Start}_]\p{ID_Continue}*$/u.test(typeName(file)));
}

function matchSources(missing, candidates, snapshot) {
  const aliases = new Map();
  for (const file of missing) {
    const hits = candidates.filter(row => folder(row.path) === folder(file) && row.types.has(typeName(file)));
    if (hits.length > 1) throw Error('C# 类型有多个声明文件，请指定实际路径：' + file);
    if (!hits.length) continue;
    const [{path, bytes}] = hits;
    aliases.set(file, path);
    snapshot.set(path, bytes);
  }
  return aliases;
}

export async function resolveUnitySources(ctx, load, snapshot) {
  const missing = lookups(ctx, snapshot);
  if (!missing.length) return new Map();
  const folders = new Set(missing.map(folder));
  const include = file => folders.has(folder(file)) && allowed(file, ctx.state.evidenceMounts);
  const files = await load({
    repoPath:ctx.graph.targetRepoPath, commit:ctx.graph.sourceCommit, signal:ctx.ac.signal,
    include, maxFiles:256, maxBytes:8 * 1024 * 1024,
  });
  const candidates = [];
  for (const [path, bytes] of files) {
    if (include(path)) candidates.push({ path, types:declarations(bytes), bytes });
  }
  return matchSources(missing, candidates, snapshot);
}

export function resolvedPaths(paths, snapshot) {
  const resolved = snapshot.resolvedSources;
  if (!resolved) return paths;
  return [...new Set(paths.map(file => resolved[file] ?? file))];
}
