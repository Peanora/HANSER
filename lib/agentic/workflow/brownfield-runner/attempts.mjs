import { randomUUID } from 'node:crypto';
import { SSE_EVENT_TYPES } from '../../../core/contracts.mjs';
import { executeBrownfieldNode } from '../brownfield-nodes.mjs';
import { assertCurrentNodeEvidence } from '../node-evidence.mjs';
import { finishSpan, recordSpan, startSpan } from '../supervisor-telemetry.mjs';
import { polishReworkAvailable, requestedSources } from './rework-plan.mjs';
import { scopedModel } from './state.mjs';

function engineHookOptions(ctx) {
  const { engine, runId } = ctx;
  return {
    memoryStore: engine.memoryStore || null,
    commandTrustStore: engine.commandTrustStore || null,
    mcpStore: engine.mcpStore || null,
    unityHotRunner: engine.unityHotRunnerForRun?.(runId),
    buildWindowsPlayer: engine.buildWindowsPlayer || undefined,
    runRepoVerify: engine.runRepoVerify || null,
    inspectWorktree: engine.inspectWorktree || null,
  };
}

function nodeOptions(ctx,nodeId,currentAttemptId) {
  const candidate = nodeId === 'review' ? ctx.state.brownfield : null;
  const scope = {
    nodeId,
    repoPath: candidate?.worktreePath || ctx.graph.targetRepoPath,
    commit: candidate?.headCommitSha || ctx.graph.sourceCommit,
    ...(nodeId === 'design_review' ? { requestedSources: requestedSources(ctx.state.designReview,ctx.state.evidenceMounts,ctx.state) } : {}),
  };
  return {
    currentAttemptId, activeSpanId: ctx.activeSpanId ?? null, telemetryRef: ctx.telemetryRef ?? null, taskQueue: ctx.taskQueue || null,
    projectId: ctx.projectId, runId: ctx.runId, project: ctx.project, run: ctx.run, graph: ctx.graph,
    state: ctx.state, requirements: ctx.requirements, startFromNodeId: ctx.startFromNodeId, humanFeedback: ctx.humanFeedback,
    polishReworkAvailable: nodeId === 'review' && polishReworkAvailable(ctx),
    reworkFeedbackByNode: ctx.reworkFeedbackByNode || null,
    tracer: ctx.tracer, ac: ctx.ac, receipts: ctx.receipts, store: ctx.engine.store, emitSse: ctx.engine.emitSse,
    resolveDiagnosticReview: head => ctx.guardedResolveLlm('review', {
      nodeId:'review', repoPath:ctx.state.brownfield.worktreePath, commit:head,
    }),
    resolveArtDirector: (head, repoPath, visualQaPaths = []) => ctx.guardedResolveLlm('review', {
      nodeId: 'review',
      repoPath: repoPath || ctx.state.brownfield?.worktreePath || ctx.graph.targetRepoPath,
      commit: head || ctx.state.brownfield?.headCommitSha || ctx.graph.sourceCommit,
      includeVisualQa: true,
      visualQaPaths,
    }),
    resolveSupervisor: head => ctx.guardedResolveLlm('planning', {
      nodeId:'planning', repoPath:ctx.graph.targetRepoPath, commit:head || ctx.graph.sourceCommit,
    }),
    pausing:()=>ctx.engine.pauseRequested.has(ctx.runId),
    pauseTeam:()=>{ throw Object.assign(Error('主管已暂停派单，已完成任务已保存。'),{code:'team_paused'}); },
    requestedSources: scope.requestedSources, supplement:ctx.supplement,
    resolveLlm: (role, task, sources) => scopedModel(ctx,role,sources ? {...scope,requestedSources:sources} : scope,task),
    contextTelemetry: ctx.contextTelemetry, worktreesRoot: ctx.engine.worktreesRoot,
    ...engineHookOptions(ctx),
    saveMeetingDraft: () => ctx.syncNow('running', 'meeting'),
    saveCodingProgress: () => ctx.syncNow('running', 'coding'),
    saveTestPlan: () => ctx.syncNow('running', 'api_test'),
    saveBehaviorCheckpoint: () => ctx.syncNow('running', 'api_test'),
  };
}

function attemptPayload(ctx,id,before) {
  const {state}=ctx;
  const bf=state.brownfield;
  const verification=id==='api_test' ? bf?.verificationTelemetry : id==='coding' ? bf?.testResult?.verificationTelemetry : null;
  const scope=id==='review' ? state.review?.reviewScope : null;
  return {candidate:bf?.headCommitSha,verification:verification===before?.verification ? null : verification,
    scope:scope===before?.scope ? null : scope};
}

function recordNodeAttemptFailure(ctx, { attemptId, nodeId, attemptNo, attemptStartedAt, t0, before }, error) {
  ctx.lastFailedNodeId = nodeId;
  const budgetError=ctx.ac.signal.reason?.code==='repair_budget_exhausted';
  if (budgetError) error=ctx.ac.signal.reason;
  const status = error.code === 'team_paused' ? 'paused' : ctx.ac.signal.aborted && !budgetError ? 'stopped' : 'failed';
  const summary = status === 'stopped' ? '执行已中断。' : (error?.message || String(error));
  if (ctx.tracer.snapshot()[nodeId]?.status !== 'failed') ctx.tracer.finishNode(nodeId, { status, summary });
  ctx.engine.store.recordNodeAttempt?.(ctx.runId, {
    id: attemptId, nodeId, attemptNo, status, startedAt: attemptStartedAt,
    finishedAt: new Date().toISOString(), durationMs: Date.now() - t0, summary,
    payload:{...attemptPayload(ctx,nodeId,before),...(error.faultOwner && {faultOwner:error.faultOwner,faultCode:error.code})},
  });
  ctx.engine.emitSse({ projectId: ctx.projectId, runId: ctx.runId, nodeId, eventType: SSE_EVENT_TYPES.NODE_STATUS, data: { status, summary } });
}

function nodeSpanPhase(nodeId) {
  if (nodeId === 'review') return 'review';
  if (nodeId === 'api_test' || nodeId === 'e2e_test') return 'verification';
  return nodeId || 'stage';
}

function setActiveSpanState(ctx, spanId, attemptId) {
  ctx.activeSpanId = spanId;
  ctx.currentAttemptId = attemptId;
  if (ctx.telemetryRef) {
    ctx.telemetryRef.activeSpanId = spanId;
    ctx.telemetryRef.currentAttemptId = attemptId;
  }
}

function clearPassedNodeState(ctx, nodeId) {
  if (ctx.reworkFeedbackByNode?.[nodeId]) delete ctx.reworkFeedbackByNode[nodeId];
  if (ctx.state.pendingRecovery?.target === nodeId) delete ctx.state.pendingRecovery;
}

function settleStageQueueOnFailure(ctx, nodeId, stageLease, error) {
  if (!ctx.taskQueue) return;
  if (error?.code === 'team_paused') {
    ctx.taskQueue.pauseStage(nodeId, stageLease, 'team_paused');
    return;
  }
  if (ctx.ac.signal.aborted && ctx.ac.signal.reason?.message === 'server_shutdown') {
    ctx.taskQueue.stopStageHeartbeat(nodeId);
    return;
  }
  ctx.taskQueue.failStage(nodeId, stageLease, { error });
}

async function beginNodeAttempt(ctx, nodeId, cfg) {
  const before = attemptPayload(ctx, nodeId);
  const attemptStartedAt = new Date().toISOString();
  const attemptId = `att-${randomUUID().slice(0, 8)}`;
  const t0 = Date.now();
  const attemptNo = (ctx.tracer.snapshot()[nodeId]?.attempt || 0) + 1;
  const stageLease = ctx.taskQueue ? await ctx.taskQueue.claimStage(nodeId, { signal: ctx.ac.signal }) : null;
  const defaultResource = nodeId === 'coding' ? 'worktree_worker' : 'platform';
  const span = startSpan(ctx, {
    phase: nodeSpanPhase(nodeId),
    attempt_id: attemptId,
    step_id: nodeId,
    resource_class: stageLease?.resourceClass || defaultResource,
  });
  const previous = { spanId: ctx.activeSpanId ?? null, attemptId: ctx.currentAttemptId ?? null };
  setActiveSpanState(ctx, span.span_id, attemptId);
  ctx.engine.store.recordNodeAttempt?.(ctx.runId, { id: attemptId, nodeId, attemptNo, status: 'running', startedAt: attemptStartedAt });
  ctx.tracer.startNode(nodeId, { attempt: attemptNo });
  ctx.engine.emitSse({ projectId: ctx.projectId, runId: ctx.runId, nodeId, eventType: SSE_EVENT_TYPES.NODE_STATUS, data: { status: 'running', title: cfg.title } });
  return { before, attemptStartedAt, attemptId, t0, attemptNo, stageLease, span, previous };
}

function completeNodeAttempt(ctx, nodeId, meta) {
  const { attemptId, attemptNo, attemptStartedAt, t0, before, stageLease, span, previous } = meta;
  setActiveSpanState(ctx, previous.spanId, previous.attemptId);
  const trace = ctx.tracer.snapshot()[nodeId];
  const summary = trace?.summary || '';
  clearPassedNodeState(ctx, nodeId);
  ctx.taskQueue?.completeStage(nodeId, stageLease, { summary });
  finishSpan(ctx, span, { status: 'passed' });
  ctx.engine.store.recordNodeAttempt?.(ctx.runId, {
    id: attemptId, nodeId, attemptNo, status: 'passed', startedAt: attemptStartedAt,
    finishedAt: new Date().toISOString(), durationMs: Date.now() - t0, summary, payload: attemptPayload(ctx, nodeId, before),
  });
  return trace;
}

async function executeNodeAttempt(ctx, nodeId, cfg) {
  const meta = await beginNodeAttempt(ctx, nodeId, cfg);
  try {
    await ctx.syncNow('running', nodeId);
    ctx.ac.signal.throwIfAborted();
    await executeBrownfieldNode(nodeId, cfg, nodeOptions(ctx, nodeId, meta.attemptId));
    assertCurrentNodeEvidence(ctx, nodeId);
    ctx.ac.signal.throwIfAborted();
  } catch (error) {
    settleStageQueueOnFailure(ctx, nodeId, meta.stageLease, error);
    finishSpan(ctx, meta.span, { status: 'failed', error, failure_class: error?.failureClass });
    setActiveSpanState(ctx, meta.previous.spanId, meta.previous.attemptId);
    recordNodeAttemptFailure(ctx, { attemptId: meta.attemptId, nodeId, attemptNo: meta.attemptNo, attemptStartedAt: meta.attemptStartedAt, t0: meta.t0, before: meta.before }, error);
    throw error;
  }
  return completeNodeAttempt(ctx, nodeId, meta);
}

async function waitForDecision(ctx, nodeId, summary, title) {
  ctx.taskQueue?.pauseRun(`awaiting_human:${nodeId}`);
  recordSpan(ctx, { phase: 'human_block', step_id: nodeId, status: 'awaiting_human', resource_class: 'human' });
  await ctx.syncNow('awaiting_human', nodeId, r => {
    r.controlMetrics = {
      ...(r.controlMetrics || { humanGates: 0, pauses: 0, retries: 0, rollbacks: 0 }),
      humanGates: (r.controlMetrics?.humanGates || 0) + 1,
    };
    r.pauseRequested = false;
    r.pendingHumanNodeId = nodeId;
  });
  ctx.engine.emitSse({ projectId: ctx.projectId, runId: ctx.runId, nodeId, eventType: SSE_EVENT_TYPES.NODE_STATUS, data: { status: 'passed', summary } });
  ctx.engine.emitSse({ projectId: ctx.projectId, runId: ctx.runId, nodeId, eventType: SSE_EVENT_TYPES.RUN_STATUS, data: { status: 'awaiting_human', pendingNodeId: nodeId, message: `节点「${title}」已完成，等待人工确认或提出修订意见。` } });
  ctx.terminalResult = ctx.engine.store.getRun(ctx.projectId, ctx.runId).run;
  return ctx;
}

export function createBrownfieldNodeHandlers(nodeById) {
  const handlers = new Map();
  for (const [nodeId, cfg] of nodeById.entries()) {
    handlers.set(nodeId, {
      id: nodeId,
      shouldRun(ctx) {
        if (cfg.enabled === false) return false;
        const existingTrace = ctx.tracer.snapshot()[nodeId];
        return !(!ctx.startFromNodeId && existingTrace?.status === 'passed' && nodeId !== 'intake');
      },
      async onSkip(ctx) {
        if (cfg.enabled === false) {
          ctx.tracer.finishNode(nodeId, { status: 'skipped', summary: '当前工作流未启用此节点。' });
          ctx.engine.emitSse({ projectId: ctx.projectId, runId: ctx.runId, nodeId, eventType: SSE_EVENT_TYPES.NODE_STATUS, data: { status: 'skipped' } });
          await ctx.syncNow('running', nodeId);
        }
        return ctx;
      },
      async run(ctx) {
        const trace = await executeNodeAttempt(ctx, nodeId, cfg);
        const summary = trace?.summary || '';
        const needsHuman = Boolean(cfg.requireHumanApproval || cfg.kind === 'human_gate' || trace?.meetingAudit?.blockers?.length);
        if (needsHuman) return waitForDecision(ctx, nodeId, summary, cfg.title);
        await ctx.syncNow('running', nodeId);
        ctx.engine.emitSse({ projectId: ctx.projectId, runId: ctx.runId, nodeId, eventType: SSE_EVENT_TYPES.NODE_STATUS, data: { status: 'passed', summary } });
        return ctx;
      },
    });
  }
  return handlers;
}
