import { validateDispatchPaths } from './follow-up-waves.mjs';
import { effectiveTaskWritePaths } from './scope-amendment.mjs';
import { frozenPaths } from './brownfield-nodes/candidate-evidence.mjs';

export const testPath=file=>/(?:^|\/)(?:__tests__|tests?|specs?)\/|(?:Tests?\.cs|[._](?:test|spec)\.[cm]?[jt]sx?|(?:^|\/)test_[^/]+\.py|_test\.(?:go|py))$/iu.test(file.replaceAll('\\','/'));
const key=file=>file.normalize('NFC').replaceAll('\\','/').toLowerCase();

export function handoffError(message) {
  return Object.assign(Error(message),{code:'supervisor_handoff_invalid'});
}

// The failure matcher ranks likely owners. When it misses, expose the current
// plan, never retired tasks or an earlier repair's temporary permissions.
export function recallRoster(ctx,tasks) {
  if (!ctx.requireFaultScope || ctx.run?.dispatchPolicy!=='supervisor-v1' || ctx.graph?.failFast ||
    ctx.run.enableAutoRework===false || !ctx.state.brownfield?.headCommitSha) return [];
  const retired=new Set(ctx.state.retiredTaskIds || []);
  return tasks.filter(t=>!retired.has(t.id) && !t.unityRepair && !t.repairCard);
}

function observedSources(state,input) {
  const memory=(state.supervisorMemory?.sources || []).filter(row=>row.commit===input.head);
  return new Set([...memory,...input.sources,...input.more || []].map(row=>row.file));
}

function originalOwner(roster,file) {
  const owners=roster.filter(t=>effectiveTaskWritePaths(t).some(p=>key(p)===key(file)));
  if (owners.length!==1 || !owners[0].owner || !effectiveTaskWritePaths(owners[0]).includes(file))
    throw handoffError('文件归属不明确，请核对原卡及精确文件名。');
  return owners[0];
}

// A task may normally introduce a file in a subdirectory. A shortened
// diagnosis list must never turn another owner's existing file into one.
export function checkRepairExtensions(ctx,roster,selected) {
  if (!roster.length) return;
  const blocked=new Set(frozenPaths(ctx).map(key));
  for (const task of selected) {
    const original=roster.find(row=>row.id===task.id);
    if (!original || task.unityRepair) continue;
    const paths=effectiveTaskWritePaths(original);
    for (const file of task.repairPaths || effectiveTaskWritePaths(task)) {
      if (paths.includes(file)) continue;
      const other=roster.find(row=>row.id!==task.id && effectiveTaskWritePaths(row).some(p=>key(p)===key(file)));
      if (other) throw handoffError('文件归属原卡 '+other.id+'，请查证后按文件召回。');
      validateDispatchPaths(ctx,[file],blocked);
    }
  }
}

const ALLOWED_RECALL_FIELDS = new Set([
  'action', 'files', 'reason', 'plan',
  'fact_ids', 'factIds', 'evidence_ids', 'evidenceIds',
  'preconditions', 'success_checks', 'successChecks',
  'baseline_ref', 'baselineRef', 'typedPlan', 'target',
]);

function isProtectedRecallTestFile(ctx, file) {
  if (!testPath(file)) return false;
  const baseline = [
    ...(Array.isArray(ctx?.state?.brownfield?.inspection?.existingPaths) ? ctx.state.brownfield.inspection.existingPaths : []),
    ...(Array.isArray(ctx?.state?.unityAssetPaths) ? ctx.state.unityAssetPaths : []),
    ...(Array.isArray(ctx?.state?.repositoryProfile?.existingPaths) ? ctx.state.repositoryProfile.existingPaths : []),
  ];
  if (!baseline.length) return true;
  return baseline.some(p => key(p) === key(file));
}

// Resolve a path-only request to a strict subset of existing rights. Do not
// merge model-supplied worker, scope or task metadata into the resulting cards.
export function recallByFile(ctx,roster,input,decision) {
  if (!roster.length || input.head!==ctx.state.brownfield.headCommitSha) throw Error('本次诊断不可召回原卡。');
  if (Object.keys(decision).some(k=>!ALLOWED_RECALL_FIELDS.has(k)))
    throw Error('按文件召回禁止指定负责人或额外权限。');
  const reason=String(decision.reason || '').trim().slice(0,1200);
  if (!reason) throw handoffError('主管没有提供诊断依据。');
  const files=validateDispatchPaths(ctx,decision.files,new Set(frozenPaths(ctx).map(key)));
  const observed=observedSources(ctx.state,input);
  const selected=new Map();
  for (const file of files) {
    if (isProtectedRecallTestFile(ctx, file)) throw Error('禁止通过召回修改测试文件。');
    if (!observed.has(file)) throw handoffError('请先用 read 查证当前版本的实现文件 '+file);
    const task=originalOwner(roster,file);
    if (!selected.has(task.id)) selected.set(task.id,{...task,repairPaths:[],assignedOwner:true,exactWrites:true,supervisorRecall:true});
    selected.get(task.id).repairPaths.push(file);
  }
  ctx.tracer?.log?.('coding','info','supervisor_recall','按已查证文件召回原负责人 '+[...selected.keys()].join('、'));
  return {reason,selected:[...selected.values()]};
}
