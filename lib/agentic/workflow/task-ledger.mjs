import { effectiveTaskWritePaths } from './scope-amendment.mjs';
import { failedCaseFrames, failureUnits } from './rework-convergence.mjs';
import { clippedFailure, failureDetails } from './unity-failure-context.mjs';
import { withRepairHandoffs } from '../brownfield/repair-handoff.mjs';

const key=file=>String(file).normalize('NFC').replaceAll('\\','/').replace(/\/+$/u,'').toLowerCase();
const unique=values=>[...new Set(values.filter(Boolean))];
const blocked=message=>Object.assign(Error(message),{code:'team_blocked'});

function sealedIds(state) {
  return new Set([
    ...(state.taskLedger || []).map(row=>row.id),
    ...Object.entries(state.team?.statuses || {}).filter(([,s])=>['passed','unchanged_ok'].includes(s?.status)).map(([id])=>id),
    ...(state.followUpWaves || []).filter(w=>w.resultCommit).flatMap(w=>(w.tasks || []).map(t=>t.id)),
  ]);
}

export function allTasksSealed(state,tasks) {
  if (!tasks.length || state.teamAssignment || state.milestoneAssignment || state.blockedMilestone) return false;
  const sealed=sealedIds(state);
  return tasks.every(t=>sealed.has(t.id));
}

export function assertDispatchable(state,ids) {
  const sealed=sealedIds(state);
  const duplicate=ids.filter(id=>sealed.has(id));
  if (duplicate.length) throw blocked('任务已封存，须创建独立修复卡 '+duplicate.join('、'));
}

export function availableRoster(state,tasks) {
  if (tasks.some(t=>t.repairCard || t.unityRepair) || state.teamAssignment?.waveId) return tasks;
  const sealed=sealedIds(state);
  const roster=state.directorCards || state.taskPlan?.tasks || tasks;
  return roster.filter(t=>!sealed.has(t.id) && !t.unityRepair && !t.repairCard);
}

function originalOwners(state,paths) {
  const retired=new Set(state.retiredTaskIds || []);
  const active=t=>!retired.has(t.id);
  const legacy=(state.followUpWaves || []).filter(w=>w.resultCommit).flatMap(w=>w.tasks || []);
  const history=[...legacy,...state.taskLedger || []].filter(active);
  const planned=[...state.taskPlan?.tasks || [],...state.directorCards || []].filter(active);
  return unique(paths.flatMap(file=>{
    const overlaps=t=>(t.writtenFiles?.length ? t.writtenFiles : t.writePaths || []).some(p=>key(p)===key(file));
    return [history.findLast(overlaps)?.id,...planned.filter(overlaps).map(t=>t.id)];
  }));
}

function nextBatch(state) {
  const existing=new Set([...(state.taskPlan?.tasks || []),...(state.team?.tasks || []),
    ...(state.taskLedger || [])].map(row=>String(row.id).split('-T')[0]));
  let index=state.repairSequence || 0;
  do { index++; } while (existing.has('R'+index));
  state.repairSequence=index;
  return 'R'+index;
}

function partitionWrites(cards) {
  const used=new Set();
  return cards.flatMap(t=>{
    const paths=(t.repairPaths || effectiveTaskWritePaths(t)).filter(p=>{
      const normalized=key(p);
      if (used.has(normalized)) return false;
      used.add(normalized);
      return true;
    });
    return paths.length ? [{t,paths}] : [];
  });
}

function faultContext(state,feedback,head) {
  const pending=state.pendingRecovery;
  const origin=pending?.originNode || pending?.node || 'coding';
  const current=state.brownfield?.headCommitSha===head;
  const tested=state.brownfield?.testResult?.commitSha;
  const raw=current && (!tested || tested===head) ? failureDetails(state.brownfield) : '';
  const message=unique([raw,feedback]).join('\n');
  const units=failureUnits(current ? state : {},origin,message);
  const reports=failedCaseFrames(raw);
  const frames=reports.length ? reports : failedCaseFrames(feedback);
  return {origin,baseCommit:head,units,frames,message,extraKeys:pending?.faultKeys || []};
}

function relevant(text,paths,all) {
  const normalized=key(text);
  const matches=file=>normalized.includes(key(file));
  return paths.some(matches) || !all.some(matches);
}

function scopeFaults(context,paths,all) {
  const {origin,baseCommit,units,frames,message,extraKeys}=context;
  const scoped=frames.filter(frame=>relevant(frame.text,paths,all));
  const caseNames=unique(scoped.map(row=>row.name));
  const filtered=units.filter(u=>frames.some(f=>f.name===u.label) ? caseNames.includes(u.label) : relevant(u.label,paths,all));
  const selected=filtered.length ? filtered : units;
  const failure=scoped.length && scoped.length<frames.length ? scoped.map(row=>row.text).join('\n') : message;
  return {origin,baseCommit,caseNames,faultKeys:unique([...selected.map(u=>u.key),...(selected.length===units.length ? extraKeys : [])]),
    faultLabels:selected.map(u=>u.label),failure:clippedFailure(failure,1800)};
}

// The isolated full suites already produce per-case NUnit evidence. Only omit the
// extra diagnostic launch when the repair gate can verify every recorded failure.
export function useIntegratedRepairTests(state,cards) {
  const profile=state.repositoryProfile;
  if (profile?.engine!=='unity' || !profile.minimalPrototype || cards?.length!==1) return false;
  const [card]=cards;
  const {testResult:test,headCommitSha}=state.brownfield || {};
  if (!card.repairCard || !headCommitSha || card.baseCommit!==headCommitSha || test?.commitSha!==headCommitSha) return false;
  if (!isolatedUnityFailure(test)) return false;
  return trackedUnityFailures(test,card.caseNames);
}

function isolatedUnityFailure(test) {
  return test.cleanTestFailure && test.ok===false && test.actualExecuted && test.isolatedWorkspace &&
    test.command==='node scripts/run-unity-tests.mjs';
}

function trackedUnityFailures(test,names) {
  const rows=[...String(test.stdout).matchAll(/^\[unity-tests\] (EditMode|PlayMode) total=\d+ passed=\d+ failed=(\d+) skipped=0\r?$/gmu)];
  if (rows.length!==2 || rows[0][1]===rows[1][1]) return false;
  const failed=rows.reduce((sum,m)=>sum+Number(m[2]),0);
  const exact=unique(failedCaseFrames(failureDetails({testResult:test})).map(row=>row.name));
  return failed>0 && exact.length===failed && exact.every(name=>names?.includes(name));
}

// Combine only disjoint writes already granted to the same specialist for
// the very same observed failing cases. Never fold dependency chains.
function coalesceRepairs(cards) {
  const dependedOn=new Set(cards.flatMap(c=>c.dependsOn));
  const groups=new Map(), result=[];
  for (const card of cards) {
    const eligible=card.caseNames.length && card.faultKeys.length && !card.dependsOn.length &&
      !dependedOn.has(card.id) && !card.ownedTestPath && !card.unityRepair;
    const signature=eligible && JSON.stringify([card.owner,card.assignedOwner,card.role,card.origin,
      card.baseCommit,[...card.caseNames].sort(),[...card.faultKeys].sort(),card.failure]);
    const prior=signature && groups.get(signature);
    if (!prior) {
      if (signature) groups.set(signature,card);
      result.push(card);
      continue;
    }
    const paths=unique([...prior.repairPaths,...card.repairPaths]);
    prior.repairPaths=prior.writePaths=prior.suggestedFiles=paths;
    for (const field of ['sourceTaskIds','acceptance','faultLabels'])
      prior[field]=unique([...prior[field],...card[field]]);
    prior.title=unique([prior.title,card.title]).join(' / ');
    for (const field of ['instruction','repairInstruction','reason']) {
      if (card[field]) prior[field]=unique([prior[field],card[field]]).join('\n');
    }
  }
  return result;
}

// Selection uses stable ownership ids. Only this second step creates dispatchable cards.
export function allocateRepairCards(ctx,selected,feedback,head) {
  if (!head || !feedback) throw blocked('修复任务缺少候选提交或失败证据。');
  const {state}=ctx;
  const parts=partitionWrites(selected);
  if (!parts.length) throw blocked('修复任务缺少可写文件。');
  const batch=nextBatch(state);
  const ids=new Map(parts.map(({t},i)=>[t.id,batch+'-T'+(i+1)]));
  const context=faultContext(state,feedback,head);
  const all=parts.flatMap(part=>part.paths);
  const cards=parts.map(({t,paths})=>{
    const cause=scopeFaults(context,paths,all);
    const sourceTaskIds=unique([t.unityRepair && /^REPAIR-UNITY-/u.test(t.id)?null:t.id,...originalOwners(state,paths)]);
    const acceptance=['复验原失败项 '+cause.faultLabels.join('、').slice(0,600),'受影响功能回归通过，保持已通过的断言和受保护文件不变'];
    const goal='仅修复这次故障，保留原任务已交付的行为。\n'+cause.failure;
    return {...t,...cause,id:ids.get(t.id),repairCard:true,repairBatch:batch,sourceTaskIds,
      title:'修复 '+(t.title || paths.join('、')).slice(0,160),goal,description:goal,acceptance,
      owner:t.owner || t.id,writePaths:paths,suggestedFiles:paths,approvedAmendmentPaths:[],repairPaths:paths,
      dependsOn:(t.dependsOn || []).map(id=>ids.get(id)).filter(Boolean),attempts:0,recovered:false};
  });
  const selectedCards = state.repositoryProfile?.engine==='unity' ? coalesceRepairs(cards) : cards;
  return withRepairHandoffs(state, selectedCards, head);
}

export function waveCards(state,wave) {
  const context=faultContext(state,wave.reason,wave.baseCommit);
  const all=wave.tasks.flatMap(t=>t.writePaths);
  const cards=wave.tasks.map(t=>({...t,...scopeFaults(context,t.writePaths,all),repairCard:true,repairBatch:wave.id,
    sourceTaskIds:unique([...originalOwners(state,t.writePaths),...wave.impact?.affectedTaskIds || []])}));
  return withRepairHandoffs(state,cards,wave.baseCommit);
}

function sealedEntry(card,row,progress) {
  return {id:card.id,owner:row.owner || card.owner,title:card.title,kind:card.repairCard?'repair':'planned',
    batch:card.repairBatch,baseCommit:card.baseCommit || progress.baseCommitSha,sourceTaskIds:card.sourceTaskIds || [],
    writePaths:card.repairPaths || effectiveTaskWritePaths(card),writtenFiles:row.writtenFiles || [],
    acceptance:card.acceptance || [],caseNames:card.caseNames || [],origin:card.origin,faultKeys:card.faultKeys || [],faultLabels:card.faultLabels || [],
    workerCommit:row.commitSha,integrationCommit:progress.headCommitSha,integratedAt:progress.updatedAt,
    unchanged:row.status==='unchanged_ok'};
}

// Append once at successful integration. Verification receipts are separate and versioned.
export function sealIntegrated(state,progress,statuses) {
  if (!progress.headCommitSha) return;
  const done=new Set(progress.completedTaskIds || []);
  const ledger=state.taskLedger ??= [];
  for (const card of progress.cards) {
    const row=statuses[card.id];
    if (!done.has(card.id) || !['passed','unchanged_ok'].includes(row?.status)) continue;
    if (ledger.some(entry=>entry.id===card.id)) continue;
    const entry=sealedEntry(card,row,progress);
    ledger.push(structuredClone(entry));
    if (card.repairCard) row.verificationStatus=entry.unchanged ? 'unchanged' : 'pending';
  }
}
