import { randomUUID } from 'node:crypto';
import { SSE_EVENT_TYPES } from '../../core/contracts.mjs';
import { recordSpan } from './supervisor-telemetry.mjs';

export const interactiveSupervisorEnabled=run=>run?.interactiveSupervisorHold===true ||
  (run?.executionMode==='brownfield' && run.interactiveHold===true);

export function createSupervisorQuestion(ctx,decision,checkpoint){
  const id=randomUUID(), {state}=ctx;
  const candidateCommit=state.brownfield?.headCommitSha || ctx.graph.sourceCommit;
  return {id,owner:'supervisor',taskId:checkpoint.nodeId,nodeId:checkpoint.nodeId,
    text:String(decision.question || decision.reason).slice(0,800),createdAt:new Date().toISOString(),answer:null,
    checkpoint:{...checkpoint,questionId:id,candidateCommit,pending:[...state.directorPending],
      waveId:state.followUpWaves?.at(-1)?.id || null}};
}
export async function suspendSupervisor(ctx,question){
  const {checkpoint,...q}=question;
  ctx.state.pendingSupervisorDecision=checkpoint;
  delete ctx.state.resumeSupervisorDecision;
  recordSpan(ctx,{phase:'human_block',step_id:q.nodeId,status:'awaiting_human',resource_class:'human'});
  await ctx.syncNow('awaiting_human',q.nodeId,r=>{
    r.pendingHumanNodeId=q.nodeId;
    r.pendingGateChallenge={challengeId:q.id,nodeId:q.nodeId};
    r.automaticDelivery={...r.automaticDelivery,status:'awaiting_human'};
    r.coordination ||= {};
    (r.coordination.questions ||= []).push(q);
    r.controlMetrics ||= {};
    r.controlMetrics.humanGates=(r.controlMetrics.humanGates||0)+1;
  });
  ctx.terminalResult=ctx.engine.store.getRun(ctx.projectId,ctx.runId).run;
  ctx.engine.emitSse({projectId:ctx.projectId,runId:ctx.runId,nodeId:q.nodeId,eventType:SSE_EVENT_TYPES.RUN_STATUS,
    data:{status:'awaiting_human',pendingNodeId:q.nodeId,message:q.text,challengeId:q.id}});
}
