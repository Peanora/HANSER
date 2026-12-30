import { independentTestMatches } from './independent-test.mjs';
import { commitTreeMatches, commitTouchedPaths, isCommitAncestor } from '../../runtime/git-worktree.mjs';

const incomplete=message=>Object.assign(Error('修复卡独立验收未完成。'+message),{code:'repair_evidence_incomplete'});
const sha=/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/iu;

function activeRepairs(state) {
  const retired=new Set(state.retiredTaskIds || []);
  return (state.taskLedger || []).filter(card=>card.kind==='repair' && !card.unchanged && !retired.has(card.id));
}

function statusRow(ctx,id,record) {
  const {state,run}=ctx;
  for (const statuses of [state.team?.statuses,run.taskStatuses]) {
    if (!statuses?.[id] || statuses[id].verificationStatus==='passed') continue;
    statuses[id].verificationStatus=record.status;
    statuses[id].verificationCommit=record.head;
    statuses[id].verificationDetail=record.problem || '';
  }
}

function recordWaveResults(state,records) {
  for (const wave of state.followUpWaves || []) {
    const group=records.filter(row=>row.batch===wave.id);
    if (!group.length || wave.verificationStatus==='passed') continue;
    wave.verificationStatus=group.every(row=>row.status==='passed') ? 'passed' : 'blocked';
    wave.verificationCommit=group[0].head;
  }
}

function publish(ctx,records,nodeId) {
  const {state}=ctx;
  const history=state.repairChecks ??= [];
  for (const row of records) {
    history.push(row);
    statusRow(ctx,row.id,row);
  }
  recordWaveResults(state,records);
  ctx.tracer?.registerArtifact?.({nodeId,stageId:'diagnosis',kind:'json',name:'repair-acceptance.json',
    title:'修复卡逐项验收',content:JSON.stringify({tasks:state.taskLedger,checks:history},null,2)});
}

function successfulRun(test) {
  return test?.ok && test.exitCode===0 && test.actualExecuted && test.command && !test.skipped &&
    !test.partialVerification && !test.fastFilteredPrecheck && !test.diagnosticOnly && !test.timedOut && !test.errorCode && !test.worktreeDirty;
}

export function hasRepairCases(state,test) {
  const cards=activeRepairs(state);
  if (!cards.length || !test?.fullUnity) return true;
  const names=new Set(test.unityPassedCases || []);
  return cards.every(card=>card.caseNames?.every(name=>names.has(name)) ?? true);
}

function bindingProblem(state,test) {
  const bf=state.brownfield;
  if (!successfulRun(test)) return '缺少实际执行且通过的仓库验证';
  if (!sha.test(test.treeSha) || test.commitSha!==bf.headCommitSha) return '测试没有绑定到当前候选提交和代码树';
  if (/run-unity-tests\.mjs/iu.test(test.command) && !test.fullUnity) return '缺少完整 Unity 双套件结果';
  if (bf.independentTestRequired && !independentTestMatches(state)) return '缺少独立行为验证';
  return '';
}

function cardBinding(card) {
  return JSON.stringify([card.baseCommit,card.workerCommit,card.integrationCommit,card.writtenFiles,card.acceptance,card.caseNames]);
}

async function proofContext(state,test) {
  const {worktreePath:root,headCommitSha:head}=state.brownfield;
  const common=bindingProblem(state,test);
  if (common) return {common};
  if (!await commitTreeMatches(root,head,test.treeSha)) return {common:'测试代码树与实际提交不符'};
  const ancestry=new Map();
  function ancestor(a,b) {
    const key=a+'|'+b;
    if (!ancestry.has(key)) ancestry.set(key,isCommitAncestor(root,a,b));
    return ancestry.get(key);
  }
  return {root,head,ancestor,history:state.repairChecks || []};
}

async function inspectCard(card,test,proof) {
  if (proof.common) return proof.common;
  if (!card.writtenFiles?.length || !card.acceptance?.length) return '缺少实际改动或验收条件';
  const {root,head,ancestor,history}=proof;
  if (!await ancestor(card.integrationCommit,head)) return '修复提交没有集成到当前候选';
  // An accepted immutable change needs only its descendant and current test evidence checked again.
  const known=history.some(row=>row.id===card.id && row.status==='passed' && row.binding===cardBinding(card));
  if (!known && (!await ancestor(card.baseCommit,card.workerCommit) || !await ancestor(card.workerCommit,card.integrationCommit) ||
      !await commitTouchedPaths(root,card.baseCommit,card.workerCommit,card.writtenFiles))) {
    return '修复提交、实际改动与集成版本不匹配';
  }
  if (!test.fullUnity) return '';
  const passed=new Set(test.unityPassedCases || []);
  const missing=(card.caseNames || []).filter(name=>!passed.has(name));
  return missing.length ? '未复验原失败用例 '+missing.join('、') : '';
}

function receipt(card,bf,test,nodeId,problem) {
  return {id:card.id,batch:card.batch,binding:cardBinding(card),head:bf.headCommitSha,treeSha:test?.treeSha,command:test?.command,
    executionId:test?.executionId,at:new Date().toISOString(),nodeId,status:problem?'blocked':'passed',problem,
    integrationCommit:card.integrationCommit,caseNames:card.caseNames || [],independentDigest:bf.independentTest?.digest};
}

// One host execution may supply evidence for many cards. A green sibling
// cannot clear a missing case or an unrelated integration commit.
export async function verifyRepairCards(ctx,test,nodeId='api_test') {
  const {state}=ctx, bf=state.brownfield;
  const cards=activeRepairs(state);
  if (!cards.length) return;
  const records=[],proof=await proofContext(state,test);
  for (const card of cards) {
    const problem=await inspectCard(card,test,proof);
    records.push(receipt(card,bf,test,nodeId,problem));
  }
  publish(ctx,records,nodeId);
  requireRepairProof(ctx);
}

export function blockPendingRepairs(ctx,nodeId,problem) {
  const {state}=ctx, bf=state.brownfield;
  if (!bf?.headCommitSha) return;
  const cards=activeRepairs(state).filter(card=>{
    const last=state.repairChecks?.findLast(row=>row.id===card.id);
    return last?.head!==bf.headCommitSha || last.status!=='blocked';
  });
  if (cards.length) publish(ctx,cards.map(card=>receipt(card,bf,bf.testResult,nodeId,String(problem).slice(0,500))),nodeId);
}

export function requireRepairProof(ctx) {
  const {state}=ctx, bf=state.brownfield;
  const cards=activeRepairs(state);
  if (!cards.length) return;
  const reason=bindingProblem(state,bf.testResult);
  if (reason) throw incomplete(reason);
  const missing=[];
  for (const card of cards) {
    const last=state.repairChecks?.findLast(row=>row.id===card.id);
    if (last?.status!=='passed' || last.head!==bf.headCommitSha || last.treeSha!==bf.testResult?.treeSha ||
        last.binding!==cardBinding(card) || last.executionId!==bf.testResult.executionId) {
      missing.push(card.id+' '+(last?.problem || '需要在当前候选版本重新验证'));
    }
  }
  if (missing.length) throw incomplete(missing.join('；'));
}

export function repairReviewContext(state) {
  const cards=activeRepairs(state);
  if (!cards.length) return '';
  return '逐卡核对验收条件、改动与回归证据。仓库测试不代替需求判断，未解决的阻塞项必须明确指出。\n'+JSON.stringify(
    cards.map(({id,sourceTaskIds,acceptance,writtenFiles,caseNames})=>({id,sourceTaskIds,acceptance,writtenFiles,caseNames})));
}

export async function retiredAfterRollback(state,root,restored) {
  const retired=new Set(state?.retiredTaskIds || []);
  for (const card of state?.taskLedger || []) {
    if (await isCommitAncestor(root,card.integrationCommit,restored)) retired.delete(card.id);
    else retired.add(card.id);
  }
  return [...retired];
}
