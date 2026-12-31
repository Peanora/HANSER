import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { hash, info, safeFile } from '../../runtime/verify-stage-sync.mjs';
import { includeSource } from '../../runtime/git-snapshot.mjs';

function safeSource(file) {
  if (/(?:^|\/)(?:secrets?(?:\..*)?|\.git-credentials)(?:\/|$)/iu.test(file)) return false;
  try { return includeSource(file); } catch { return false; }
}

export function referencedEvidencePaths({ requirements = '', existingPaths = undefined, memory = undefined, extra = [] }) {
  const available = existingPaths && new Set(existingPaths);
  const references = (String(requirements ?? '').match(/(?<![\w./:\\-])(?:\.\/)?[\w@.-]+(?:\/[\w@.-]+)*\.[\w-]+(?![\w/-])/gu) || [])
    .map(file => file.replace(/^\.\//u, ''))
    .filter(file => !available || available.has(file));
  return [...new Set([...extra, ...references, ...(memory?.sources || []).map(row => row?.file)])]
    .filter(safeSource);
}

export function verificationEvidencePaths(repo, manifest) {
  const files = repo?.existingPaths || [];
  const tests = files.filter(p => /^Assets\/(?:.*\/)?Tests\/.*\.asmdef$/iu.test(p)).sort().slice(0,4);
  const entries = ['scripts/run-unity-tests.mjs','Packages/manifest.json','ProjectSettings/ProjectVersion.txt','package.json',...tests];
  if (files.includes('ProjectSettings/ProjectVersion.txt')) entries.push(
    'ProjectSettings/EditorBuildSettings.asset',
    'Assets/Tests/EditMode/BootstrapEditMode.cs','Assets/Tests/PlayMode/BootstrapPlayMode.cs',
    'Assets/Tests/EditMode/HANSEREditorEntry.cs',
    'Assets/Tests/PlayMode/HANSERBatchInput.cs','Assets/Tests/PlayMode/TaskflowBatchInput.cs');
  const commands = JSON.stringify([repo?.testCommands,manifest?.commands,manifest?.scripts,manifest?.testCommands,manifest?.test,manifest?.build,manifest?.start]).replaceAll('\\\\','/');
  return referencedEvidencePaths({existingPaths:files, requirements:commands, extra:entries.filter(p=>files.includes(p))});
}

// A review target can name a contract member rather than a repository file.
// Only disambiguate inferred requests. Explicit paths and snapshot requests win.
function contractMember(target) {
  if (/\.(?:[cm]?[jt]sx?|cs|asmdef|unity|asset|py|java|go|rs|cpp|h|html|css|vue|jsonc?|ya?ml|toml|xml|md|txt)$/iu.test(target)) return false;
  return /^(?:spec|taskPlan|planning|testPlan|TASK-\d+)(?:\.[A-Za-z_]\w*|\[\d*\])+$/u.test(target);
}

function matchesWriteRule(norm, raw) {
  const rule = String(raw || '').replaceAll('\\', '/').replace(/^\.\//u, '');
  if (!rule) return false;
  return rule === norm || (rule.endsWith('/') && norm.startsWith(rule)) || (rule.endsWith('/**') && norm.startsWith(rule.slice(0, -2)));
}

function matchesPlannedWritePath(file, state) {
  const tasks = state?.taskPlan?.tasks;
  if (!Array.isArray(tasks) || !tasks.length) return false;
  const norm = file.replace(/^\.\//u, '');
  return tasks.some(task => (task?.writePaths || []).some(raw => matchesWriteRule(norm, raw)));
}

function collectBaselinePaths(state) {
  return [state?.unityAssetPaths, state?.repositoryProfile?.existingPaths, state?.verificationPaths]
    .filter(Array.isArray)
    .flat();
}

function hasUnitySiblingScript(file, existing) {
  const slash = file.lastIndexOf('/');
  const prefix = slash > 0 ? file.slice(0, slash + 1) : '';
  return Boolean(prefix && existing.some(p => p.startsWith(prefix) && p.endsWith('.cs') && !p.slice(prefix.length).includes('/')));
}

function baselineHasPath(file, mounts, state) {
  if (catalogPath(file, mounts)) return true;
  const existing = collectBaselinePaths(state);
  if (!existing.length || existing.includes(file)) return true;
  if (state?.repositoryProfile?.engine !== 'unity' || !file.endsWith('.cs')) return false;
  return hasUnitySiblingScript(file, existing);
}

function isPlannedUncreatedTarget(file, finding, context) {
  if (!file || !context?.state || finding.code === 'snapshot_required' || finding.path) return false;
  const mounts = context.mounts ?? context.state.evidenceMounts;
  return !baselineHasPath(file, mounts, context.state) && matchesPlannedWritePath(file, context.state);
}

function extractTargetPath(finding, text) {
  const field = !finding.path && finding.code !== 'snapshot_required' && contractMember(finding.target);
  const target = field ? '' : String(finding.path || finding.target || '').replaceAll('\\', '/').replace(/^\.\//u, '');
  if (target.includes('/') || /\.\w+$/u.test(target)) return target;
  return text.match(/[\p{L}\p{N}_@.-]+(?:\/[\p{L}\p{N}_@.-]+)+\.\w+/u)?.[0] || (finding.code === 'snapshot_required' ? '' : null);
}

export function missingSource(finding, context = null) {
  const text = [finding.title, finding.detail].join(' ');
  const mentionsSource = /(?:缺少|缺失|未提供|不可见|missing|unavailable).{0,30}(?:只读|源码|快照|snapshot|source)|(?:只读|源码|快照|snapshot|source).{0,30}(?:缺失|缺少|未提供|不可见|missing|unavailable)/iu.test(text);
  if (finding.code !== 'snapshot_required' && !mentionsSource) return null;
  const file = extractTargetPath(finding, text);
  return isPlannedUncreatedTarget(file, finding, context) ? null : file;
}

export function catalogPath(file,mounts=[]) {
  if (!file || file.split('/').some(part=>part==='..')) return null;
  for (const {source,mount,readOnly} of mounts) {
    if (!readOnly || !path.isAbsolute(source)) continue;
    const rel = path.isAbsolute(file) ? path.relative(source,file).replaceAll('\\','/') :
      file.startsWith(mount+'/') ? file.slice(mount.length+1) : '';
    if (rel && safeSource(rel) && !rel.split('/').some(p=>p.startsWith('.'))) return {source,rel};
  }
  return null;
}

export async function externalEvidence(file,mounts) {
  const entry = catalogPath(file,mounts);
  if (!entry) throw Error('Unauthorized catalog path');
  const src = await safeFile(entry.source,entry.rel);
  const stat = await info(src);
  if (!stat?.isFile() || stat.nlink!==1 || stat.size>1024*1024) throw Error('Invalid catalog file '+file);
  const bytes = await readFile(src);
  return {bytes,source:'external_catalog',sha256:hash(bytes)};
}
