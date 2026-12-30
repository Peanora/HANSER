import { posix } from 'node:path';
import { normalizeWriteRule, deriveUnityWriteScope, isUnityProfile } from '../workflow/unity-write-scope.mjs';
import { sanitizeRepositoryPath } from './paths.mjs';
import { breaksCycle, analyzeTaskDag } from './task-dag.mjs';

function requiredFiles(task,contract) {
  const files = new Set();
  function visit(value) {
    if (value && typeof value === 'object') {
      Object.entries(value).forEach(([key, child]) => {
        visit(key);
        visit(child);
      });
      return;
    }
    if (typeof value !== 'string') return;
    const text = value.replaceAll('\\', '/');
    let source, end;
    for (const match of text.matchAll(/(?:[\w@.-]+\/)*[\w@-][\w@.-]*\.(?:cs|unity|asset|asmdef|mjs|js|tsx?|json|py|cpp|java|html|css|shader|prefab|uxml|uss|md)\b/giu)) {
      const raw = match[0];
      const relative = /^\.\.?\//u.test(raw);
      const between = text.slice(end, match.index);
      const imported = relative && source && !/[。；;\n]/u.test(between) && /导入|引入|引用|\b(?:import|from|require)\b/iu.test(between);
      const file = sanitizeRepositoryPath(imported ? posix.join(posix.dirname(source), raw) : raw);
      if (imported && !file) contractFailure(task, raw, [], 'invalid relative import');
      if (file) files.add(file);
      if (!relative) {
        source = file?.includes('/') ? file : null;
        end = match.index + raw.length;
      }
    }
  }
  visit([task.acceptance,task.outputs,task.verification,contract?.[task.id]]);
  return files;
}

function milestoneRank(task,milestones) {
  const stage=task.milestone || milestones.find(m=>m.taskIds?.includes(task.id) || m.tasks?.some(t=>(t.id || t)===task.id))?.id;
  return Number(/^M(\d+)$/iu.exec(stage)?.[1] || 0);
}

function contractFailure(task,file,owners,reason) {
  const finding={code:'planning_contract_error',target:'planning',taskId:task.id,path:file,owners:owners.map(t=>t.id),reason};
  throw Object.assign(Error('任务执行契约冲突 '+JSON.stringify(finding)),finding);
}

function validateOwnership(ctx,task,file) {
  const {tasks,byId,milestones}=ctx;
  const owners=tasks.filter(t=>t.writePaths?.some(p=>ctx.key(p)===ctx.key(file)));
  const rank=t=>milestoneRank(t,milestones);
  const before=(a,b)=>breaksCycle(byId,a.id,b.id);
  if (owners.some(a=>owners.some(b=>!before(a,b) && !before(b,a)))) contractFailure(task,file,owners,'parallel writers');
  if (owners.some(owner=>before(owner,task) && rank(owner)<=rank(task))) return;
  const [writer]=owners;
  if (owners.length!==1 || rank(task)!==1 || rank(writer)<=1 || !/Tests?\.cs$/iu.test(file) ||
    before(writer,task) || writer.writePaths.length<2 || ctx.key(writer.ownedTestPath)===ctx.key(file))
    contractFailure(task,file,owners,'missing prerequisite writer');
  writer.writePaths=writer.writePaths.filter(p=>ctx.key(p)!==ctx.key(file));
  task.writePaths=[...task.writePaths || [],file];
  writer.dependsOn=[...new Set([...writer.dependsOn || [],task.id])];
  ctx.adjustments.push({file,from:writer.id,to:task.id});
}

export function classifyContractArtifact(file) {
  const name = String(file || '').replaceAll('\\','/');
  if (name.split('/').includes('..')) return 'source_file';
  const output = /^(?:\.\/)?(?:visual-qa|artifacts|Builds?|Logs)\//iu;
  const receipt = /(?:^|\/)(?:(?:runtime-proof|windows-receipt|player-receipt|coverage|junit)[^/]*\.json|test-results[^/]*\.(?:xml|json)|junit[^/]*\.xml)$/iu;
  return output.test(name) || receipt.test(name) ? 'runtime_artifact' : 'source_file';
}

function shouldSkipContractFile(file, name, existing, known, repositoryProfile) {
  if (classifyContractArtifact(file)==='runtime_artifact' || existing.has(file)) return true;
  if (known.includes(file)) return false;
  return !name.includes('/') && repositoryProfile?.engine !== 'unity' && !name.endsWith('.cs');
}

function contractTargets(task, known, name, key, repositoryProfile) {
  const matches = contractPaths(known, name, key, repositoryProfile);
  if (!matches.length) return [name];
  if (matches.length === 1) return matches;
  // A move may list both paths and later refer to the shared basename.
  // Check every explicit target. Never guess between different scopes.
  const declared = new Set((task.writePaths ?? []).map(key));
  if (isUnityProfile(repositoryProfile) || !matches.every(file => declared.has(key(file)))) {
    contractFailure(task, name, [], 'ambiguous path');
  }
  return matches;
}

export function validateTaskExecutionContracts({tasks,milestones=[],existingPaths=[],repositoryProfile,verificationContract}) {
  const copy=structuredClone(tasks);
  checkUnityWrites(copy,existingPaths,repositoryProfile);
  const key=isUnityProfile(repositoryProfile) ? file=>normalizeWriteRule(file).toLowerCase() : file=>file;
  const ctx={key,tasks:copy,milestones,byId:new Map(copy.map(t=>[t.id,t])),adjustments:[]};
  const existing=new Set(existingPaths);
  const known=[...new Set([...existing,...copy.flatMap(t=>t.writePaths || [])])];
  for (const task of copy) {
    for (const name of requiredFiles(task,verificationContract)) {
      const targets = contractTargets(task, known, name, key, repositoryProfile);
      for (const file of targets) {
        if (targets.length === 1 && shouldSkipContractFile(file, name, existing, known, repositoryProfile)) continue;
        validateOwnership(ctx,task,file);
      }
    }
  }
  if (!analyzeTaskDag(copy).acyclic) contractFailure({},'',[],'cyclic dependencies');
  return {tasks:copy,adjustments:ctx.adjustments};
}

export function checkUnityWrites(tasks,existingPaths,profile) {
  if (!isUnityProfile(profile) && !/unity/iu.test(profile?.techStack)) return;
  for (const task of tasks) {
    const scope=deriveUnityWriteScope({writePaths:task.writePaths,existingPaths,isUnity:true,excluded:task.excludedMetaPaths});
    for (const file of task.writePaths || []) if (!scope.isAllowed(file)) contractFailure(task,file,[],'Unity write scope');
  }
}

function contractPaths(paths,name,key,repositoryProfile) {
  const target=key(name);
  const exact=paths.filter(p=>key(p)===target || (!name.includes('/') && key(p).endsWith('/'+target)));
  if (exact.length) return exact;
  // Unity planning specs often write runtime-relative `StreamingAssets/...` or
  // `Resources/...` paths without the `Assets/` prefix. Fall back to the
  // canonical `Assets/...` target only when no exact path matches, so root-level
  // paths (e.g. `scripts/...`) never alias with `Assets/...`.
  if (isUnityProfile(repositoryProfile) && /^(?:streamingassets|resources)\//iu.test(target)) {
    const prefixed=key('Assets/'+name);
    return paths.filter(p=>key(p)===prefixed);
  }
  return [];
}
