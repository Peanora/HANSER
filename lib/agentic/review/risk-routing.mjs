import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { indexRelatedCode } from './related-code.mjs';

const execute=promisify(execFile);
const code='code_maintainability', business='business_consistency';
const security='security_architecture', ux='test_ux_adequacy';
const roles=[code,business,security,ux];
const patchName='brownfield-diff.patch';
const sha=/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u;
const sensitive=/\b(?:PlayerPrefs|UnityWebRequest|HttpClient|WebClient|Process|DllImport|Authorization|password|credential|secret|BinaryFormatter)\b|\bAssembly\s*\.\s*Load/iu;
const diskIO=/\b(?:File|Directory)\s*\.\s*\w+\s*\(/u;
const tests=/\/(?:Tests?|PlayMode|EditMode)\/|Tests?\.cs$/iu;

function standardScriptMeta(content) {
  const text=content.trim().replaceAll('\r\n','\n');
  return /^fileFormatVersion: 2\nguid: [a-f0-9]{32}(?:\nMonoImporter:\n  externalObjects: \{\}(?:\n  serializedVersion: 2\n  defaultReferences: \[\]\n  executionOrder: 0\n  icon: \{(?:instanceID|fileID): 0\}\n  userData: *\n  assetBundleName: *\n  assetBundleVariant: *)?)?$/iu.test(text);
}

function primaryRole(path,content) {
  if (path===patchName) return code;
  if (/\.cs\.meta$/iu.test(path)) return standardScriptMeta(content) ? security : null;
  if (/\.(?:asmdef|asmref|shader|hlsl|compute|dll)$/iu.test(path)) return security;
  if (/^(?:Packages|ProjectSettings)\/|\/(?:Persistence|Config|Storage|Network|Security|Editor)\//iu.test(path)) return security;
  if (/\/(?:Tests?|PlayMode|EditMode|UI|HUD|Views?|Screens?)\/|Tests?\.cs$|\.uxml$|\.uss$/iu.test(path)) return ux;
  if (/(?:Bootstrap|Coordinator|Orchestrator|EventBus|RuntimeContracts|CoreTypes)\.cs$/iu.test(path)) return code;
  if (/\/(?:Gameplay|Core|Domain|Rules|Economy|World|Combat|AI)\/.*\.cs$/iu.test(path)) return business;
  return null;
}

function assignment(path,content,deleted) {
  const primary=primaryRole(path,content);
  if (!primary) return {path,primary:code,reviewers:roles.slice(),risk:'unclassified'};
  if (/\.cs\.meta$/iu.test(path)) return {path,primary,reviewers:[primary],risk:'script_meta'};
  const reviewers=new Set([primary]);
  // A test's own fixture handling belongs with the test reviewer. Still
  // escalate external calls, credentials and native access in any file.
  if (sensitive.test(content) || deleted || (!tests.test(path) && diskIO.test(content))) reviewers.add(security);
  if (/\/(?:Persistence|Storage|Network)\/|(?:Bootstrap|Coordinator|Orchestrator|EventBus|RuntimeContracts|CoreTypes)\.cs$/iu.test(path)) {
    reviewers.add(business);
  }
  if (/\.asm(?:def|ref)$|\/Editor\/|^ProjectSettings\//iu.test(path)) reviewers.add(code);
  if (/\bDontDestroyOnLoad\s*\(|\bstatic\s+event\b/u.test(content)) reviewers.add(code);
  return {path,primary,reviewers:[...reviewers],risk:deleted?'deletion':reviewers.size>1?'cross_cutting':'standard'};
}

function incomplete(paths) {
  const error=Error('审查缺少同版本源文件或完整删除补丁，未覆盖 '+paths.slice(0,5).join('、'));
  return Object.assign(error,{code:'review_scope_incomplete',missingPaths:paths});
}

// A truncated display patch is insufficient to establish a deletion. Resolve
// missing text only from the pinned pair, with renames shown as delete + add.
async function deletedPatch(opts,file) {
  const {baseCommit,reviewRevision:{repoPath,commit},signal}=opts;
  if (!sha.test(baseCommit) || !sha.test(commit)) throw incomplete([file]);
  const args=['--literal-pathspecs','diff','--no-ext-diff','--no-textconv','--no-renames','--no-color',
    '--diff-filter=D',baseCommit,commit,'--',file];
  try {
    const {stdout}=await execute('git',args,{cwd:repoPath,windowsHide:true,encoding:'utf8',signal,
      maxBuffer:8*1024*1024,timeout:15000});
    if (/^deleted file mode /mu.test(stdout) && !/^Binary files /mu.test(stdout)) return stdout;
  } catch {
    signal?.throwIfAborted();
  }
  throw incomplete([file]);
}

function activeCorpus({candidateFiles,reviewScope,changedFiles}) {
  if (reviewScope.mode!=='incremental') {
    return {files:candidateFiles,changes:[],required:[...new Set(changedFiles)]};
  }
  const {files,changes}=reviewScope;
  return {files,changes,required:[...new Set(changes.map(change=>change.path))]};
}

function disabledReason({seats,reviewScope,repositoryProfile,reviewRevision,changedFiles}) {
  if (repositoryProfile?.engine!=='unity' || repositoryProfile.minimalPrototype) return 'classic_review';
  if (!reviewRevision?.commit) return 'no_frozen_revision';
  if (reviewRevision.commit!==reviewScope?.candidateCommit || changedFiles?.length===0) throw incomplete(['candidate diff']);
  if (!roles.every(id=>seats.some(seat=>seat?.id===id)) || seats.length!==roles.length) return 'partial_team';
  if (reviewScope.focused || !Array.isArray(changedFiles)) return 'narrow_review';
  return null;
}

function planAssignments(corpus,deletions) {
  const bodies=new Map();
  const removed=new Set(corpus.changes.filter(c=>c.deleted).map(c=>c.path));
  const add=(path,text)=>bodies.set(path,(bodies.get(path) || '')+'\n'+text);
  for (const file of corpus.files) add(file.path,file.content);
  for (const change of corpus.changes) add(change.path,change.patch);
  for (const [path,text] of deletions) add(path,text);
  return [...bodies].map(([path,text])=>assignment(path,text,deletions.has(path) || removed.has(path)));
}

function withDeletionPatch(files,deletions) {
  if (!deletions.size) return files;
  return [...files,...Array.from(deletions,([path,content])=>({path,content,deletionPatch:true}))];
}

function buildRoutes(opts,corpus,deletions) {
  const all=planAssignments(corpus,deletions);
  const expected=new Set(corpus.required);
  const assignments=all.filter(a=>expected.has(a.path));
  const bySeat={};
  const routes=[];
  for (const seat of opts.seats) {
    const assigned=all.filter(a=>a.reviewers.includes(seat.id)).map(a=>a.path);
    if (!assigned.length) continue;
    const paths=new Set(assigned);
    const own=row=>paths.has(row.path);
    const removed=new Map([...deletions].filter(([path])=>paths.has(path)));
    const files=withDeletionPatch(opts.candidateFiles.filter(own),removed);
    bySeat[seat.id]=assigned.filter(path=>expected.has(path));
    const reviewScope={...opts.reviewScope,riskRouted:true,assignedPaths:bySeat[seat.id],
      files:corpus.files.filter(own),changes:corpus.changes.filter(own)};
    routes.push({seat,candidateFiles:files,reviewScope});
  }
  const uncovered=corpus.required.filter(path=>!assignments.some(item=>item.path===path));
  if (uncovered.length || !routes.length) throw incomplete(uncovered);
  indexRelatedCode(routes,opts.candidateFiles);
  const summary={enabled:true,reason:'unity_risk',changedCount:expected.size,assignedCount:assignments.length,assignments,bySeat};
  return {routes,summary};
}

function classicRoutes({seats,candidateFiles,reviewScope},reason) {
  return {routes:seats.map(seat=>({seat,candidateFiles,reviewScope})),summary:{enabled:false,reason}};
}

export async function planReviewRoutes(opts) {
  const {candidateFiles,reviewScope}=opts;
  const reason=disabledReason(opts);
  if (reason) return classicRoutes(opts,reason);
  const corpus=activeCorpus(opts);
  const available=new Set(corpus.files.filter(f=>typeof f.content==='string').map(f=>f.path));
  const deletions=new Map();
  if (reviewScope.mode==='incremental') {
    for (const change of corpus.changes) {
      if (!change.patch) throw incomplete([change.path]);
      if (change.deleted) available.add(change.path);
    }
  }
  for (const file of corpus.required) {
    if (available.has(file)) continue;
    if (reviewScope.mode==='incremental') throw incomplete([file]);
    deletions.set(file,await deletedPatch(opts,file));
  }
  if (opts.changedFiles.length<3) {
    return classicRoutes({...opts,candidateFiles:withDeletionPatch(candidateFiles,deletions)},'narrow_review');
  }
  return buildRoutes(opts,corpus,deletions);
}
