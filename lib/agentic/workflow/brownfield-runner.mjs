import { randomUUID } from 'node:crypto';
import { SSE_EVENT_TYPES, createSingleDevMvpWorkflowGraphDraft } from '../../core/contracts.mjs';
import { HttpError } from '../../core/documents.mjs';
import { inspectLocalGitRepo } from '../../runtime/git-worktree.mjs';
import { bootstrapUnity } from '../../runtime/unity-bootstrap.mjs';
import { bootstrapUnreal } from '../../runtime/unreal-adapter.mjs';
import { createPipelineTracer } from '../context.mjs';
import { normalizeWorkflowGraphDraft, validateWorkflowGraph } from '../workflow-validator.mjs';
import { assessAutoMilestonePolicy } from './auto-milestone.mjs';
import { createBrownfieldNodeHandlers } from './brownfield-runner/attempts.mjs';
import { advanceAutoReworkRound, guardRetry } from './brownfield-runner/recovery.mjs';
import { isNonRetryableReworkError, polishReworkAvailable, resolveAutoReworkBudgets, resolveAutoReworkPlan } from './brownfield-runner/rework-plan.mjs';
import { handleBrownfieldPause, handleBrownfieldRunError, initBrownfieldExecutionState, restoreArtifacts, sliceLayersFromNode } from './brownfield-runner/state.mjs';
import { automaticRepository, directRepair, hasVerificationChoice, investigateFailure, pendingFrom, superviseDelivery } from './director.mjs';
import { NODE_EVIDENCE_VERSION } from './node-evidence.mjs';
import { armElapsedLimit, parseRepairLimits, repairRoom, validateAutoReworkLimit } from './repair-budget.mjs';
import { draftForRepository } from './repository-defaults.mjs';
import { buildRepositoryProfile, permitsUnityPrototype, resolvePreparationPolicy } from './repository-profile.mjs';
import { resolveScheduledLayers, runWorkflowSchedule } from './scheduler.mjs';
import { continuous, recordRecovery, recoveryDecision } from './supervisor-recovery.mjs';
import { normalizeTaskQueueMode } from './task-queue-adapter.mjs';

export { chargeRepair, reserveModelCall } from './repair-budget.mjs';
export { resolveAutoReworkBudgets, resolveAutoReworkPlan, advanceAutoReworkRound };
export { requestedSources, classifyDesignFindings, resolveDesignReviewReworkTarget, reviewRetryTarget, snapshotReworkPlan } from './brownfield-runner/rework-plan.mjs';
export { formatApiTestDetail } from './brownfield-runner/feedback.mjs';
export { evaluateReworkTopology, resolveSupervisorConvergence } from './brownfield-runner/recovery.mjs';

export function orderedNodeIds(draft) {
  return resolveScheduledLayers(draft).orderedIds;
}

function dispatchRun(ctx,nodes,beforeNode,scheduled,full) {
  if (ctx.run.dispatchPolicy==='supervisor-v1') return runDirected(ctx,nodes,beforeNode);
  return runBrownfieldScheduleWithAutoRework(ctx,scheduled,nodes,beforeNode,full);
}

function directorCursor(ctx) {
  const nodes=ctx.graph.nodes;
  let forced=ctx.startFromNodeId;
  let pending=pendingFrom(nodes,forced);
  if (ctx.resumeDirector && ctx.state.directorPending?.length) {
    pending=new Set(ctx.state.directorPending);
    if (ctx.state.directorChoosing) {
      forced=ctx.state.directorRetry || null;
    } else if (ctx.tracer.snapshot()[forced]?.status==='passed' && !ctx.state.directorAssigned) {
      pending.delete(forced);
      forced=null;
    }
    if (!pending.has('release')) throw Error('主管断点缺少发布验收，请重新核对运行。');
  }
  return {pending,forced,assigned:ctx.resumeDirector && ctx.state.directorAssigned};
}

// A broken verifier is not evidence of a product defect.
function candidateFailure(state,bf){
  if (bf.supplementTest?.reproduced && !bf.supplementTest.ok) return true;
  return state.browserRequest && !missingBrowserProof(state,bf) && !state.browserProof.ok;
}

function unavailableSupplement(state) {
  const bf=state.brownfield;
  if (!bf?.testResult?.ok) return false;
  if (candidateFailure(state,bf)) return false;
  if (state.supplementRequest && !bf.supplementTest?.reproduced) return true;
  if (state.verificationRequest && !bf.independentTest?.reproduced) return true;
  if (bf.independentTest && !bf.independentTest.ok) return false;
  return missingBrowserProof(state,bf);
}

function missingBrowserProof(state,bf) {
  return state.browserRequest && (!state.browserProof?.realBrowserExecuted ||
    state.browserProof.commit!==bf.headCommitSha);
}

function handlePostCodingPreview(ctx, id, error, plan) {
  guardRetry(ctx, id, error);
  plan.retryChecked = true;
  const preview = recoveryDecision(ctx, id, error, plan);
  if (preview.action === 'backoff') {
    recordRecovery(ctx, preview);
    throw Object.assign(Error(preview.reason + '。' + error.message), {
      code: 'quota_rate_limit',
      failureClass: 'quota_rate_limit',
      retryAfterMs: preview.retryAfterMs || 0,
    });
  }
  if (preview.action === 'hold' && !hasVerificationChoice(ctx, id, plan, error)) {
    recordRecovery(ctx, preview);
    throw Error(preview.reason + '。' + error.message);
  }
  plan.occurrence = preview.occurrence;
  if (preview.progress) plan.progress = preview.progress;
}

function stopRecovery(error) {
  return ['repair_budget_exhausted','review_budget_exhausted','review_scope_incomplete','unity_metadata_blocked',
    'insufficient_quota','quota_exhausted'].includes(error?.code) || error?.failureClass==='quota_rate_limit';
}

async function routeFailure(ctx,id,error,limits) {
  const {available,counts,budgets}=limits;
  if (stopRecovery(error) || (id==='api_test' && unavailableSupplement(ctx.state))) throw error;
  if (['coding','api_test','review','release','e2e_test'].includes(id) && repairRoom(ctx)<=0) throw error;
  const plan=await resolveAutoReworkPlan(ctx,id,available,error,counts,budgets) ??
    (id!=='design_review' && !isNonRetryableReworkError(error) && investigateFailure(ctx,id,error,counts,budgets));
  if (!plan) throw error;
  if (plan.phase==='post_coding') handlePostCodingPreview(ctx,id,error,plan);
  return finishRepair(ctx,id,plan,error,limits);
}

async function finishRepair(ctx,id,plan,error,{counts,failures}){
  if (plan.rootCause!=='snapshot_required') await directRepair(ctx,id,plan,error);
  if(ctx.terminalResult) return;
  advanceAutoReworkRound(ctx,plan,id,error,counts,failures);
  return plan.targetNodeId;
}

export function directedLimits(ctx) {
  const budgets=resolveAutoReworkBudgets(ctx);
  const counts={...ctx.state.directorRounds,preCoding:ctx.state.directorRounds?.preCoding || 0,postCoding:ctx.state.directorRounds?.postCoding || 0};
  // Older records may have only the cumulative count. Preserve its untracked
  // portion across checkpoints without charging the current session twice.
  const spent=Math.max(ctx.run.autoReworkCount || 0,(ctx.state.directorRoundOffset || 0)+counts.postCoding);
  if (ctx.startFromNodeId && !ctx.resumeDirector) {
    ctx.state.directorRoundOffset=spent;
    counts.postCoding=0;
  } else if (spent>counts.postCoding) {
    ctx.state.directorRoundOffset=spent-counts.postCoding;
  }
  ctx.reworkCounts = counts;
  ctx.state.directorRounds=counts;
  const failures={pre_coding:{total:0,same:0},post_coding:{total:0,same:0}};
  const nodes=ctx.graph.nodes;
  const available=[nodes.filter(n=>n.enabled).map(n=>n.id)];
  return {available,counts,budgets,failures};
}

function beforeDecision(ctx,beforeNode,pending,forced) {
  ctx.state.directorPending=[...pending];
  ctx.state.directorChoosing=true;
  ctx.state.directorRetry=forced;
  return beforeNode(ctx,forced || pending.values().next().value);
}

async function runDirected(ctx,nodeById,beforeNode) {
  const handlers=createBrownfieldNodeHandlers(nodeById);
  const limits=ctx.directedLimits=directedLimits(ctx);
  const cursor=directorCursor(ctx);
  const resume=ctx.state.resumeSupervisorDecision;
  if(resume){
    ctx.reworkFeedbackByNode[resume.nodeId]=resume.answer.feedback;
    if(resume.phase==='direct_repair'){
      cursor.forced=await finishRepair(ctx,resume.nodeId,resume.plan,Error(resume.error),limits);
      if(ctx.terminalResult) return;
      cursor.pending=pendingFrom(ctx.graph.nodes,cursor.forced);
      delete ctx.state.resumeSupervisorDecision;
    }else{
      cursor.pending=new Set(resume.pending);
      cursor.forced=null;
    }
  }
  return superviseDelivery(ctx,cursor,{
    checkpoint:(pending,forced)=>beforeDecision(ctx,beforeNode,pending,forced),
    before:id=>beforeNode(ctx,id),
    execute:id=>handlers.get(id).run(ctx),
    recover:(id,error)=>routeFailure(ctx,id,error,limits),
  });
}

async function runBrownfieldScheduleWithAutoRework(ctx, scheduledLayers, nodeById, beforeNode, fullLayers = scheduledLayers) {
  const budgets = resolveAutoReworkBudgets(ctx);
  const handlersById = createBrownfieldNodeHandlers(nodeById);
  let activeLayers = scheduledLayers;
  const counts = { preCoding: 0, postCoding: continuous(ctx) ? ctx.run.autoReworkCount || 0 : 0 };
  ctx.reworkCounts = counts;
  const failureTrack = { pre_coding: { total: 0, same: 0, lastSig: '' }, post_coding: { total: 0, same: 0, lastSig: '' } };

  while (true) {
    ctx.lastFailedNodeId = null;
    try {
      await runWorkflowSchedule({ layers: activeLayers, handlersById, ctx, beforeNode });
      return;
    } catch (error) {
      const failedNodeId = ctx.lastFailedNodeId;
      if (stopRecovery(error)) throw error;
      if (error.code === 'team_paused') {
        await beforeNode(ctx,'coding');
        return;
      }
      if (failedNodeId === 'review' && ctx.state.review?.polishSummary && !polishReworkAvailable(ctx)) throw error;
      const plan = await resolveAutoReworkPlan(ctx, failedNodeId, fullLayers, error, counts, budgets);
      if (!plan) throw error;
      advanceAutoReworkRound(ctx, plan, failedNodeId, error, counts, failureTrack);
      activeLayers = sliceLayersFromNode(fullLayers, plan.targetNodeId);
    }
  }
}

async function handleBrownfieldAbort(engine, { projectId, runId, ctx, syncNow }) {
  const reason = ctx.ac.signal.reason?.message;
  const shutdown = reason === 'server_shutdown';
  if (ctx.taskQueue) {
    if (shutdown) ctx.taskQueue.snapshot();
    else ctx.taskQueue.cancelRun(reason || 'aborted');
  }
  const status = shutdown ? 'interrupted_recoverable' : 'stopped';
  await syncNow(status, null, r => { r.pauseRequested = false; r.pendingHumanNodeId = null; });
  engine.emitSse({ projectId, runId, eventType: SSE_EVENT_TYPES.RUN_STATUS, data: { status, message: '执行已中断，已保留运行记录。' } });
  return engine.store.getRun(projectId, runId).run;
}

async function completeBrownfieldRun(engine, { projectId, runId, run, syncNow }) {
  await syncNow('completed', 'release', r => {
    r.pendingHumanNodeId = null;
    r.pauseRequested = false;
    for (const key of ['deliverySummary', 'psp', 'releaseReceipt', 'runTiming']) {
      if (run[key]) r[key] = run[key];
    }
  });
  engine.emitSse({ projectId, runId, nodeId: 'release', eventType: SSE_EVENT_TYPES.RUN_STATUS, data: { status: 'completed', message: '存量仓库增量开发全流程验收完成。' } });
  return engine.store.getRun(projectId, runId).run;
}

/**
 * Execute or resume a state-machine driven brownfield run via the shared workflow scheduler.
 * @param {Object} engine
 * @param {{ projectId: string, runId: string, startFromNodeId?: string|null, humanFeedback?: string|null }} params
 */
export async function executeBrownfieldStateMachine(engine, {
  projectId,
  runId,
  startFromNodeId = null,
  humanFeedback = null,
  resumeDirector = false,
}) {
  const { project, run } = engine.store.getRun(projectId, runId);
  const { nodeById, fullLayers, scheduledLayers, tracer, contextTelemetry, syncNow, ctx } = initBrownfieldExecutionState(engine, {
    projectId, runId, project, run, startFromNodeId, humanFeedback,
  });
  engine.emitSse({ projectId, runId, eventType: SSE_EVENT_TYPES.RUN_STATUS, data: { status: 'running', executionMode: 'brownfield', workflowVersionTag: run.workflowVersionTag || null } });

  const clearLimit=armElapsedLimit(run,ctx.ac);
  try {
    await restoreArtifacts(engine.store,tracer);
    ctx.ac.signal.throwIfAborted();
    ctx.taskQueue?.onRunStart({ resuming: Boolean(startFromNodeId || resumeDirector) });
    const pause=handleBrownfieldPause(engine,{projectId,runId,syncNow});
    ctx.resumeDirector=resumeDirector;
    await dispatchRun(ctx,nodeById,pause,scheduledLayers,fullLayers);
    ctx.ac.signal.throwIfAborted();
    if (ctx.terminalResult) return ctx.terminalResult;
    return await completeBrownfieldRun(engine, { projectId, runId, run, syncNow });
  } catch (error) {
    const abort=ctx.ac.signal.reason;
    if (abort?.code==='repair_budget_exhausted') error=abort;
    else if (ctx.ac.signal.aborted) return await handleBrownfieldAbort(engine, { projectId, runId, ctx, syncNow });
    await syncNow(null, null, r => { r.pauseRequested = false; });
    return handleBrownfieldRunError(engine, projectId, runId, tracer, error, contextTelemetry);
  } finally {
    clearLimit();
    ctx.taskQueue?.close();
    engine.pauseRequested.delete(runId);
    engine.activeControllers.delete(runId);
    ctx.finished.resolve();
  }
}

function resolveTargetRepoCoords(fallbackDraft, input) {
  const targetRepoPath = input.targetRepoPath ?? fallbackDraft.targetRepoPath;
  const repoChanged = Boolean(input.targetRepoPath && input.targetRepoPath !== fallbackDraft.targetRepoPath);
  const sourceCommit = input.sourceCommit ?? (repoChanged ? null : fallbackDraft.sourceCommit);
  return { targetRepoPath, sourceCommit };
}

function launchGraph(engine, projectId, version, input) {
  if (version) return structuredClone(version.graph);
  const fallbackDraft = draftForRepository(engine, projectId);
  const { targetRepoPath, sourceCommit } = resolveTargetRepoCoords(fallbackDraft, input);
  const baseDraft = input.workflowPreset === 'single_dev_mvp'
    ? createSingleDevMvpWorkflowGraphDraft({
      projectId,
      executionMode: 'brownfield',
      targetRepoPath,
      sourceCommit,
      enableSpec: Boolean(input.enableSpec),
      enableE2e: Boolean(input.enableE2e),
      enableReview: input.enableReview !== false,
    })
    : { ...fallbackDraft, executionMode: 'brownfield', targetRepoPath, sourceCommit };
  const graph = normalizeWorkflowGraphDraft(baseDraft, projectId);
  if (input.workflowTemplate === 'fast') {
    for (const node of graph.nodes) {
      if (['meeting','spec','planning','design_review'].includes(node.id)) node.enabled = true;
    }
  }
  // A launch preference applies only to this copy of an unlocked draft.
  if (typeof input.requirePrdApproval === 'boolean') {
    const meeting = graph.nodes.find(n => n.id === 'meeting');
    if (meeting) {
      if (input.requirePrdApproval) meeting.enabled = true;
      meeting.requireHumanApproval = input.requirePrdApproval;
    }
  }
  return graph;
}

async function pinSource(graph, selection) {
  if (selection?.nodes && !graph.sourceCommit && graph.targetRepoPath) {
    graph.sourceCommit = (await inspectLocalGitRepo({ repoPath: graph.targetRepoPath })).sourceCommit;
  }
}

function assistantBinding(input, graph) {
  const assistantLink = input.claimDevelopment?.(graph);
  return assistantLink ? { assistantLink } : {};
}

function buildInitialBrownfieldRunRecord({ runId, projectId, version, graph, input, now }) {
  const optional = {};
  if(input.interactiveSupervisorHold===true||input.interactiveHold===true) optional.interactiveSupervisorHold=true;
  if (input.modelSelection) optional.modelSelection = input.modelSelection;
  if (typeof input.enableAutoRework === 'boolean') optional.enableAutoRework = input.enableAutoRework;
  if (input.repairLimits != null) optional.repairLimits=parseRepairLimits(input.repairLimits);
  if (Number.isInteger(input.maxAutoReworkRounds)) optional.maxAutoReworkRounds = input.maxAutoReworkRounds;
  if (input.taskQueueMode !== undefined && input.taskQueueMode !== null && input.taskQueueMode !== '') {
    optional.taskQueueMode = normalizeTaskQueueMode(input.taskQueueMode, { strict: true });
  }
  return {
    id: runId, projectId, engine: 'agentic', executionMode: 'brownfield',
    ...assistantBinding(input, graph),
    workflowTemplate: version ? 'standard' : input.workflowTemplate || 'standard',
    requirePrdApproval: input.requirePrdApproval,
    nodeEvidenceVersion: NODE_EVIDENCE_VERSION,
    ...optional,
    workflowVersionId: version ? version.id : null,
    workflowVersionTag: version ? version.versionTag : 'draft',
    workflowGraph: graph, targetRepoPath: graph.targetRepoPath, baseCommitSha: graph.sourceCommit || null,
    status: 'running', currentNodeId: 'intake', createdAt: now, updatedAt: now,
    nodeTraces: createPipelineTracer().snapshot(), artifacts: [], events: [],
    brownfieldState: {}, controlMetrics: { humanGates: 0, pauses: 0, retries: 0, rollbacks: 0 },
    automaticDelivery: { engine: 'agentic', executionMode: 'brownfield', status: 'running', phase: 'intake', startedAt: now, updatedAt: now },
  };
}

async function initializePreparation(run,graph,project,input,directory) {
  if (run.dispatchPolicy !== 'supervisor-v1') return;
  const repo = await inspectLocalGitRepo({repoPath:graph.targetRepoPath,expectedCommit:graph.sourceCommit || undefined});
  const requirements = project.source.content;
  const repoProfile = buildRepositoryProfile({...repo,requirements});
  run.brownfieldState.repositoryProfile = repoProfile;
  run.brownfieldState.preparationPolicy = resolvePreparationPolicy({requirements,repoProfile,graph,run:{...run,approach:input.approach}});
  const policy=run.brownfieldState.preparationPolicy;
  if (run.workflowTemplate==='standard' && policy.mode!=='deliberate' &&
      await permitsUnityPrototype({...repo,repoProfile,requirements,directory})) {
    repoProfile.minimalPrototype=true;
    if (repo.existingPaths.includes('Assets/Resources/MinimalSurface.mat')) repoProfile.prototypeSurface=true;
    // Continue to schedule every gate, including independent design review.
    Object.assign(policy,{mode:'compact',requiredStages:['meeting','spec','design_review'],reasons:['unity_minimal_prototype']});
  }
  if (run.workflowTemplate === 'fast') run.brownfieldState.preparationPolicy.requiredStages = ['meeting','spec','design_review'];
  run.brownfieldState.autoMilestone = assessAutoMilestonePolicy({requirements,repositoryProfile:repoProfile});
}

/**
 * Initialize and launch a brownfield run from a locked WorkflowVersion or normalized draft.
 * @param {Object} engine
 * @param {string} projectId
 * @param {Object} [input]
 */
export async function startBrownfieldRun(engine, projectId, input = {}) {
  validateAutoReworkLimit(input.maxAutoReworkRounds);
  const project = engine.store.get(projectId);
  const version = input.workflowVersionId ? engine.store.getWorkflowVersion(projectId, input.workflowVersionId) : null;
  const graph = launchGraph(engine, projectId, version, input);
  if (!version && input.targetRepoPath && !graph.sourceCommit) {
    const created = await bootstrapUnity(input.targetRepoPath,project.source.content,engine.store.directory)
      || await bootstrapUnreal(input.targetRepoPath, project.source.content);
    if (created) graph.sourceCommit = (await inspectLocalGitRepo({repoPath:input.targetRepoPath})).sourceCommit;
  }
  await pinSource(graph, input.modelSelection);
  const validation = validateWorkflowGraph(graph);
  if (!validation.valid) {
    const firstErr = validation.issues.find(i => i.level === 'error');
    const err = new HttpError(422, `工作流校验失败：${(firstErr && firstErr.message) || '存在错误'}`);
    err.validation = validation;
    throw err;
  }
  const now = new Date().toISOString();
  const runId = randomUUID();
  const run = buildInitialBrownfieldRunRecord({ runId, projectId, version, graph, input, now });
  if (automaticRepository(engine,projectId,version,input,graph)) run.dispatchPolicy='supervisor-v1';
  await initializePreparation(run,graph,project,input,engine.store.directory);
  const prevProjectUpdatedAt = project.updatedAt;
  project.runs.push(run);
  try {
    await engine.store.save(project);
  } catch (error) {
    const idx = project.runs.lastIndexOf(run);
    if (idx >= 0) project.runs.splice(idx, 1);
    project.updatedAt = prevProjectUpdatedAt;
    throw error;
  }
  const promise = executeBrownfieldStateMachine(engine, { projectId, runId }).catch(err => {
    console.error('[workflow-engine] brownfield execution error:', err?.message || err);
  });
  if (input.awaitCompletion) {
    await promise;
    return engine.store.getRun(projectId, runId).run;
  }
  return run;
}
