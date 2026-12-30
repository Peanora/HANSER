import {readGitSnapshot} from '../../runtime/git-snapshot.mjs';
import { lstatSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { isProtectedOrSensitivePath } from './scope-amendment.mjs';
import { isUnityProfile, normalizeWriteRule } from './unity-write-scope.mjs';

const key = file => file.replaceAll('\\','/').normalize('NFC').toLowerCase().replace(/\/+$/u,'');
const source = /\.(?:cs|asmdef)$/iu;
const restricted = /(?:^|\/)(?:ExternalAssets|Packages|ProjectSettings|\.hanser|\.taskflow|secrets?(?:\.[^/]*)?)(?:\/|$)/iu;

export function unityProtectedPaths({state,run}) {
  const paths = [state,run].flatMap(row => [
    ...row?.frozenTestPaths || [], ...row?.independentTestPaths || [], ...row?.verificationPaths || [],
  ]);
  const mounts = state.onboarding?.manifest?.externalAssets || [];
  return [...paths,...mounts.map(m=>m.mount),...state.contractFreeze?.files || []]
    .filter(p=>typeof p==='string' && p).map(p=>key(p).replace(/^\.\//u,''));
}

function allowed(file, denied) {
  if (!/^Assets\//iu.test(file) || restricted.test(file) || normalizeWriteRule(file)!==file) return false;
  if (isProtectedOrSensitivePath(file).blocked) return false;
  const name = key(file);
  return !denied.some(p=>p===name || name.startsWith(p+'/'));
}

// Never follow a junction, even in a parent directory. Only pre-existing
// regular files are eligible for permissions derived from failure evidence.
function existing(root,file,planned=false) {
  let current = root;
  let info = lstatSync(current,{throwIfNoEntry:false});
  for (const part of file.split('/')) {
    if (!info) return planned;
    if (!info?.isDirectory() || info.isSymbolicLink()) return false;
    current = path.join(current,part);
    info = lstatSync(current,{throwIfNoEntry:false});
  }
  return info ? info.isFile() && info.nlink===1 : planned;
}

function indexSources(root,denied) {
  const byName = new Map();
  const dirs = ['Assets'];
  while (dirs.length) {
    const dir = dirs.pop();
    const abs = path.join(root,dir);
    if (!lstatSync(abs,{throwIfNoEntry:false})?.isDirectory()) continue;
    for (const entry of readdirSync(abs,{withFileTypes:true})) {
      const file = dir+'/'+entry.name;
      if (entry.isSymbolicLink() || !allowed(file,denied)) continue;
      if (entry.isDirectory()) dirs.push(file);
      if (!entry.isFile() || !source.test(entry.name)) continue;
      const name = key(entry.name);
      byName.set(name,byName.has(name) ? null : file);
    }
  }
  return byName;
}

function assetPath(location) {
  if (restricted.test(location) || location.split('/').includes('..')) return null;
  const normalized = location.replace(/^\.\//u,'');
  if (/^(?:[A-Z]:)?\//iu.test(normalized)) {
    // A frozen runner can report the absolute path of its ephemeral copy.
    return normalized.match(/\/(Assets\/.+)$/iu)?.[1];
  }
  return normalized;
}

function locate(root,locations,denied,tasks) {
  if (!lstatSync(root,{throwIfNoEntry:false})?.isDirectory()) return [];
  const files = new Set();
  let index;
  for (const location of locations) {
    const rel = assetPath(location);
    if (!rel) continue;
    const file = rel.includes('/') ? rel : (index ??= indexSources(root,denied)).get(key(rel));
    if (file && allowed(file,denied) && existing(root,file,exactOwners(tasks,file).length>0)) files.add(file);
  }
  return [...files];
}

function exactOwners(tasks,file) {
  return tasks.filter(t=>t.writePaths?.some(p=>key(file)===key(p)));
}

function assignedTo(tasks,file,chosen,specialist) {
  const exact = exactOwners(tasks,file);
  if (exact.length) return [exact.find(t=>chosen.includes(t)) || exact.find(t=>t.fixedOwner) ||
    exact.find(t=>t.owner===specialist) || exact[0]];
  // Shared directory rules are not evidence that every member should edit
  // the same file. Prefer an explicit owner, then the most specific directory.
  const matches = tasks.flatMap(task=>(task.writePaths || []).map(p=>({task,dir:key(p)})))
    .filter(({dir})=>key(file).startsWith(dir+'/'));
  if (!matches.length) return [];
  const explicit = matches.filter(({task})=>chosen.includes(task));
  if (explicit.length) return [explicit[0].task];
  matches.sort((a,b)=>b.dir.length-a.dir.length);
  const closest = matches.filter(m=>m.dir.length===matches[0].dir.length);
  return [(closest.find(m=>m.task.owner===specialist) || closest[0]).task];
}

function narrow(task,writePaths,specialist) {
  const owner = task.fixedOwner ? task.owner : specialist || task.owner;
  return {...task,owner,assignedOwner:true,writePaths,suggestedFiles:writePaths,
    exactWrites:true,repairPaths:writePaths,approvedAmendmentPaths:[],unityRepair:true};
}

function legacyTask(tasks,paths,owner) {
  let index = 1;
  while (tasks.some(t=>t.id==='REPAIR-UNITY-'+index)) index++;
  const title = '定点修复 Unity 失败文件，保留所有验收断言';
  return narrow({id:'REPAIR-UNITY-'+index,owner:owner || 'Unity',title,description:title,dependsOn:[]},paths,owner);
}

function selectFiles(tasks,files,chosen,specialist) {
  const owned = new Map(), legacy = [];
  for (const file of files) {
    const owners = assignedTo(tasks,file,chosen,specialist);
    if (!owners.length) legacy.push(file);
    for (const task of owners) {
      if (chosen.length && !chosen.includes(task)) continue;
      if (!owned.has(task)) owned.set(task,[]);
      owned.get(task).push(file);
    }
  }
  if (legacy.length && chosen.length===1) {
    return [narrow(chosen[0],[...owned.get(chosen[0]) || [],...legacy],specialist)];
  }
  const cards = tasks.filter(t=>owned.has(t)).map(t=>narrow(t,owned.get(t),specialist));
  if (legacy.length) cards.push(legacyTask(tasks,legacy,specialist || chosen[0]?.owner));
  return cards;
}

function assignment(ctx,tasks,explicit,decision) {
  const {state} = ctx;
  const people = ctx.specialists ?? (state.directorLog?.length ? decision?.specialists : state.directorSpecialists);
  const taskIds = ctx.taskIds ?? decision?.taskIds;
  const chosen = taskIds?.length ? tasks.filter(t=>taskIds.includes(t.id)) : explicit;
  return {chosen,specialist:people?.length===1 ? people[0] : null};
}

function failureLocations(evidence) {
  const files = evidence.match(/(?:[a-z]:)?[\p{L}\p{N}_./-]+\.(?:cs|asmdef)(?![\p{L}\p{N}_./-])/giu);
  if (files) return [...new Set(files)];
  const cases = evidence.matchAll(/^\s*- FAIL (?:[\w.]+\.)?(\w+)\.\w+(?:\([^\r\n]*?\))?\s*:/gmu);
  return [...cases].map(([,fixture])=>fixture+'.cs');
}

function chosenTasks(tasks,chosen,specialist,denied,root) {
  const selected = chosen.length ? chosen : tasks.filter(t=>t.owner===specialist).slice(0,1);
  return selected.flatMap(task=>{
    const paths = task.writePaths.filter(p=>source.test(p) && allowed(p,denied) && existing(root,p,true));
    return paths.length ? [narrow(task,paths,specialist)] : [];
  });
}

function isUnityContext(ctx,tasks) {
  const profile = ctx.state.repositoryProfile;
  if (profile?.engine || profile?.isUnity) return isUnityProfile(profile);
  return tasks.some(t=>t.writePaths?.some(p=>/^Assets\/.*\.(?:cs|asmdef)$/iu.test(p)));
}

export function assertUnityRepairScope(ctx,cards) {
  const root = ctx.state.brownfield.worktreePath;
  const denied = unityProtectedPaths(ctx);
  for (const card of cards) {
    const paths = card.repairPaths || [...card.writePaths,...card.approvedAmendmentPaths || []];
    const outside = card.unityRepair && (card.approvedAmendmentPaths?.length ||
      paths.some(file=>!source.test(file) || !card.writePaths.includes(file)));
    if (outside || !paths.length || paths.some(file=>!allowed(file,denied) || !existing(root,file,true))) {
      throw Object.assign(Error('主管返工范围包含受保护、链接或非 Assets 文件。'),{code:'team_blocked'});
    }
  }
}

function passedCandidate(test,head) {
  return test?.ok===true && test.exitCode===0 && test.actualExecuted===true &&
    test.isolatedWorkspace===true && test.commitSha===head && Boolean(test.executionId) && !test.fastFilteredPrecheck;
}

// Keep only the provenance of the diagnostic. This is never accepted as test evidence.
export function invalidateCandidateTests(state,target) {
  const bf=state.brownfield;
  const prior=state.proofRepairOrigin;
  delete state.proofRepairOrigin;
  if (target==='coding' && missingBoundFlows(bf,state.runtimeProofPolicy,prior)) {
    const {commitSha,executionId}=bf.runtimeProof.binding;
    state.proofRepairOrigin={commitSha,executionId};
  }
  delete bf.independentTest;
  bf.testResult=null;
  bf.ok=false;
}

function boundToTest(binding,bf,prior) {
  if(binding?.runtime!=='unity' || binding.commitSha!==bf.headCommitSha || !binding.executionId) return false;
  if(bf.testResult===null) return prior?.commitSha===binding.commitSha && prior.executionId===binding.executionId;
  return passedCandidate(bf.testResult,bf.headCommitSha) && binding.executionId===bf.testResult.executionId;
}

function missingBoundFlows(bf,policy,prior) {
  const proof=bf?.runtimeProof;
  if (!policy?.required || proof?.status!=='failed' || proof.ok!==false) return false;
  const {binding,missingFlowIds,blockers}=proof;
  if (!boundToTest(binding,bf,prior)) return false;
  return missingFlowIds?.length>0 && missingFlowIds.every(id=>policy.requiredFlowIds?.includes(id)) &&
    blockers?.length===1 && blockers[0]==='缺失流程 '+missingFlowIds.join(', ');
}

// This is an artifact producer, not permission to change a failing case.
// Only an owned writer introduced by this run can qualify. Frozen tests stay protected.
export async function isProofWriterRepair(ctx,cards) {
  const {brownfield:bf,runtimeProofPolicy:policy,taskLedger}=ctx.state;
  if (cards.length!==1 || !missingBoundFlows(bf,policy,ctx.state.proofRepairOrigin)) return false;
  const [card]=cards;
  const paths=card.repairPaths || [];
  const [file]=paths;
  if (paths.length!==1 || !/^Assets\/Tests\/PlayMode\/.+\.cs$/u.test(file) ||
    !card.writePaths.includes(file) || !taskLedger?.some(t=>t.id===card.id && t.writtenFiles?.includes(file))) return false;
  assertUnityRepairScope(ctx,cards);
  const snapshot=commit=>readGitSnapshot({repoPath:bf.worktreePath,commit,include:name=>key(name)===key(file),
    signal:ctx.ac?.signal,maxBytes:512*1024});
  if ((await snapshot(bf.baseCommitSha)).size) return false;
  const text=(await snapshot(bf.headCommitSha)).get(file)?.toString('utf8') || '';
  return text.includes(policy.report) && /\bFile\.WriteAllText\s*\(/u.test(text) &&
    bf.runtimeProof.missingFlowIds.every(id=>text.includes('"'+id+'"'));
}

// null means no Unity routing signal. [] means there is a signal but it does
// not justify a write grant. The caller must diagnose or stop in that case.
export function focusedUnityRepair(tasks,evidence,explicit,ctx,decision) {
  const root = ctx?.worktreePath || ctx?.state?.brownfield?.worktreePath;
  if (!root || !isUnityContext(ctx,tasks)) return null;
  const {chosen,specialist} = assignment(ctx,tasks,explicit,decision);
  const locations = failureLocations(evidence);
  const denied = unityProtectedPaths(ctx);
  const files = locate(root,locations,denied,tasks);
  if (files.length) return selectFiles(tasks,files,chosen,specialist);
  if (chosen.length || (specialist && !locations.length)) return chosenTasks(tasks,chosen,specialist,denied,root);
  if (locations.length || /- FAIL |scripts\/run-unity-tests\.mjs|\bTASK-\d+\b/iu.test(evidence)) return [];
  return null;
}
