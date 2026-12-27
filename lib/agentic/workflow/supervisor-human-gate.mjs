import {HttpError} from '../../core/documents.mjs';
import {SSE_EVENT_TYPES} from '../../core/contracts.mjs';
import {inspectWorktreeVerificationState} from './brownfield-verification.mjs';

export { interactiveSupervisorEnabled, createSupervisorQuestion, suspendSupervisor } from './supervisor-question.mjs';

export function validateSupervisorAnswer(run,input){
  const state=run.brownfieldState,p=state?.pendingSupervisorDecision;
  if(!p || run.status!=='awaiting_human'||input.challengeId!==p.questionId||
    run.pendingGateChallenge?.challengeId!==p.questionId || run.pendingHumanNodeId!==p.nodeId ||
    (input.nodeId && input.nodeId!==p.nodeId)) throw new HttpError(409,'主管问题已更新或已答复');
  const q=checkedQuestion(run,input,state,p);
  return {q,p};
}
async function checkHead(engine,run,p){
  const bf=run.brownfieldState.brownfield;
  if(!bf) return;
  if(run.worktreePath && run.worktreePath!==bf.worktreePath) throw new HttpError(409,'候选工作树已变化');
  const live=await (engine.inspectWorktree || inspectWorktreeVerificationState)({worktreePath:bf.worktreePath,baseCommitSha:bf.baseCommitSha,includeDiff:false});
  if(live.dirty!==false || live.headCommitSha!==p.candidateCommit) throw new HttpError(409,'工作树已变化');
}
function consume(r,input){
  const {q,p}=validateSupervisorAnswer(r,input);
  const state=r.brownfieldState, stopped=input.action==='reject';
  q.answer={action:input.action,feedback:String(input.feedback||'').slice(0,4000),at:new Date().toISOString()};
  const memory=state.supervisorMemory ||= {};
  (memory.humanDecisions ||= []).push({questionId:q.id,question:q.text,...q.answer});
  if(!stopped) {
    state.resumeSupervisorDecision={...p,answer:q.answer};
    state.directorPending=[...p.pending];
  }
  delete state.pendingSupervisorDecision;
  r.pendingGateChallenge=null;
  r.pendingHumanNodeId=null;
  r.status=stopped?'stopped':'running';
  r.automaticDelivery={...r.automaticDelivery,status:r.status};
}
const consuming=new Set();
export async function advanceSupervisorHumanDecision(engine,projectId,runId,input){
  if(consuming.has(runId)||engine.activeControllers?.has(runId)) throw new HttpError(409,'正在处理主管决策');
  consuming.add(runId);
  try{
    const get=()=>engine.store.getRun(projectId,runId).run;
    const run=get(),{p}=validateSupervisorAnswer(run,input);
    const {executeBrownfieldStateMachine}=await import('./brownfield-runner.mjs');
    if(input.action!=='reject') await checkHead(engine,run,p);
    await engine.persistRun(projectId,runId,r=>consume(r,input));
    if(input.action==='reject'){
      engine.emitSse({projectId,runId,eventType:SSE_EVENT_TYPES.RUN_STATUS,data:{status:'stopped'}});
    }else{
      const task=executeBrownfieldStateMachine(engine,{projectId,runId,startFromNodeId:p.nodeId,resumeDirector:true});
      consuming.delete(runId);
      if(input.awaitCompletion) await task;
      else void task.catch(() => {});
    }
    return get();
  }finally{consuming.delete(runId);}
}

function checkedQuestion(run,input,state,p){
  const q=run.coordination.questions.find(x=>x.id===p.questionId && x.owner==='supervisor');
  if(!q || q.answer || (state.brownfield?.headCommitSha || run.baseCommitSha)!==p.candidateCommit ||
    (state.followUpWaves?.at(-1)?.id || null)!==p.waveId) throw new HttpError(409,'候选版本已变化');
  if(!['approve','revise','reject'].includes(input.action) || (input.action==='revise'&&!String(input.feedback||'').trim()))
    throw new HttpError(400,'无效主管答复');
  return q;
}
