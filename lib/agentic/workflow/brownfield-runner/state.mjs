/* eslint-disable complexity */
import { setTimeout as delay } from 'node:timers/promises';
import { SSE_EVENT_TYPES, createDefaultWorkflowGraphDraft } from '../../../core/contracts.mjs';
import { HttpError } from '../../../core/documents.mjs';
import { createContextTelemetry, estimateMessagesTokens, estimateTokens } from '../../context-budget.mjs';
import { createPipelineTracer, digestText } from '../../context.mjs';
import { summarizeReceipts } from '../../llm.mjs';
import { buildDeliverySummary } from '../../reports.mjs';
import { captureRunTiming, recordWait } from '../../reports/run-timing.mjs';
import { optionalStages } from '../director.mjs';
import { inferTaskCapability } from '../delegation.mjs';
import { clearRateLimitBackoff, classifyFailure, getRateLimitBackoffState, recordRateLimitHit } from '../failure-policy.mjs';
import { reserveModelCall } from '../repair-budget.mjs';
import { resolveScheduledLayers } from '../scheduler.mjs';
import { finishSpan, recordSpan, startSpan } from '../supervisor-telemetry.mjs';
import { createRunTaskQueueAdapter } from '../task-queue-adapter.mjs';
import { verifyWorkflowEventChain } from '../workflow-event-log.mjs';

const BROWNFIELD_RETRY_GRANT_TOKENS = 4_000_000;

function buildBrownfieldTelemetryEntry(opts, estimatedInputTokens) {
  const first = Array.isArray(opts?.messages) ? opts.messages[0] : null;
  const prefixText = first?.role === 'system' && first.content ? String(first.content) : '';
  const purpose = opts?.purpose || 'brownfield_chat';
  return {
    purpose,
    estimatedInputTokens,
    compacted: Boolean(opts?._compacted),
    sharded: /_shard_\d+$/u.test(purpose),
    systemPrefixHash: prefixText ? digestText(prefixText) : null,
    systemPrefixTokens: prefixText ? estimateTokens(prefixText) : 0,
  };
}

function receiptUsageFields(receipt) {
  return {
    native: receipt?.executor === 'native' || receipt?.transport === 'codex-app-server',
    peakContextTokens: receipt?.peakContextTokens,
    actualInputTokens: receipt?.inputTokens ?? null,
    cachedInputTokens: receipt?.cachedInputTokens ?? null,
  };
}

export function scopedModel(ctx, role, scope, task) {
  if (Array.isArray(task)) return ctx.guardedResolveLlm(role, { ...scope, evidencePaths: task });
  const capability = role === 'coding' ? inferTaskCapability(task) : task?.capability;
  const routing = task ? { taskId: task.id || task.taskId, owner: task.owner, capability, writePaths: task.writePaths } : {};
  const model = ctx.guardedResolveLlm(role, { ...scope, ...routing });
  if (role === 'coding' && ctx.run.dispatchPolicy === 'supervisor-v1' && model.nativeAgent) return { ...model, reuseSession: true };
  return model;
}

function bindModelSignal(opts,signal) {
  return {...opts,signal:opts.signal ? AbortSignal.any([signal,opts.signal]) : signal};
}

function requireAvailableQuota(state) {
  if (state.rateLimitBackoff?.quotaExhausted) {
    throw Object.assign(new Error('模型配额已耗尽（insufficient_quota），已停止新模型调用。'), {
      code: 'insufficient_quota',
      failureClass: 'quota_rate_limit',
    });
  }
}

async function waitForRateLimitBackoff(state, signal) {
  requireAvailableQuota(state);
  const backoff = getRateLimitBackoffState(state);
  if (!backoff.active || backoff.remainingMs <= 0) return 0;
  const waitMs = Math.min(backoff.remainingMs, 30_000);
  await delay(waitMs, undefined, { signal });
  // A concurrent reviewer may have hit a hard quota while this one waited.
  requireAvailableQuota(state);
  return waitMs;
}

function modelSpanContext(run, state, store, telemetryRef) {
  return { runId: run.id, projectId: run.projectId, run, state, store, telemetryRef };
}

const pickFirst = (...values) => values.find(v => v !== undefined && v !== null) ?? null;

function modelSuccessOutcome(result, base, waitMs) {
  const receipt = result?.receipt || {};
  const usage = result?.usage || {};
  return {
    status: 'passed',
    wait_ms: waitMs,
    model: pickFirst(receipt.model, base.model),
    provider: pickFirst(receipt.targetId, receipt.executor, base.baseUrl),
    inputTokens: pickFirst(receipt.inputTokens, usage.inputTokens),
    outputTokens: pickFirst(receipt.outputTokens, usage.outputTokens),
    cachedInputTokens: pickFirst(receipt.cachedInputTokens, usage.cachedInputTokens),
    usageKnown: receipt.usageKnown ?? usage.usageKnown,
  };
}

function failedModelSpanOutcome(err, classified, waitMs) {
  const receipt = err?.receipt || {};
  return {
    status: 'failed',
    wait_ms: waitMs,
    error: err,
    failure_class: classified.failureClass,
    inputTokens: receipt.inputTokens ?? null,
    outputTokens: receipt.outputTokens ?? null,
    cachedInputTokens: receipt.cachedInputTokens ?? null,
    usageKnown: receipt.usageKnown ?? false,
  };
}

function handleModelChatFailure(err, { state, scope, ac, observed, contextTelemetry, reservation, baseEntry, spanCtx, span, waitMs }) {
  if (err?.code === 'repair_budget_exhausted') ac.abort(err);
  const classified = classifyFailure({ error: err, nodeId: scope?.nodeId });
  if (classified.failureClass === 'quota_rate_limit') {
    recordRateLimitHit(state, err);
    if (err && typeof err === 'object' && Object.isExtensible(err)) err.failureClass = 'quota_rate_limit';
  }
  const receipt = err?.receipt || null;
  if (receipt) observed.push(receipt);
  contextTelemetry.releaseReservation(reservation, receipt ? { ...baseEntry, ...receiptUsageFields(receipt) } : null);
  finishSpan(spanCtx, span, failedModelSpanOutcome(err, classified, waitMs));
}

function startModelCallSpan(spanCtx, { scope, opts, base, role }) {
  return startSpan(spanCtx, {
    phase: 'model_call',
    task_id: scope?.taskId ?? null,
    step_id: scope?.nodeId || opts?.purpose || role,
    model: base.model ?? null,
    provider: base.baseUrl || base.executor || null,
    resource_class: 'llm',
  });
}

function reserveBudgetWithSpan(contextTelemetry, estimatedInputTokens, maxTotalInputTokens, spanCtx, meta) {
  try {
    return contextTelemetry.reserveInputBudget(estimatedInputTokens, maxTotalInputTokens);
  } catch (err) {
    recordSpan(spanCtx, {
      phase: 'model_call',
      task_id: meta.scope?.taskId ?? null,
      step_id: meta.scope?.nodeId || meta.opts?.purpose || meta.role,
      status: 'failed',
      model: meta.base.model ?? null,
      provider: meta.base.baseUrl || meta.base.executor || null,
      resource_class: 'llm',
      failure_class: 'budget_or_loop_exhausted',
      unknown_reason: 'blocked_before_request',
      error: err,
    });
    throw err;
  }
}

function createBrownfieldGuardedResolver(resolveLlm, contextTelemetry, maxTotalInputTokens, observed, run, ac, store = null, telemetryRef = null) {
  const state = run.brownfieldState;
  const spanCtx = modelSpanContext(run, state, store, telemetryRef);
  return (role, scope) => {
    const base = resolveLlm(role, scope);
    return {
      ...base,
      async chat(opts) {
        const estimatedInputTokens = estimateMessagesTokens(opts?.messages, opts?.tools);
        const reservation = reserveBudgetWithSpan(contextTelemetry, estimatedInputTokens, maxTotalInputTokens, spanCtx, { scope, opts, base, role });
        const baseEntry = buildBrownfieldTelemetryEntry(opts, estimatedInputTokens);
        const span = startModelCallSpan(spanCtx, { scope, opts, base, role });
        let started = 0;
        let waitMs = 0;
        try {
          ac.signal.throwIfAborted();
          waitMs = await waitForRateLimitBackoff(state, ac.signal);
          reserveModelCall(run, state);
          started = Date.now();
          const result = await base.chat(bindModelSignal(opts, ac.signal));
          clearRateLimitBackoff(state);
          if (result?.receipt) observed.push(result.receipt);
          contextTelemetry.settleReservation(reservation, { ...baseEntry, ...receiptUsageFields(result?.receipt) });
          finishSpan(spanCtx, span, modelSuccessOutcome(result, base, waitMs));
          return result;
        } catch (err) {
          handleModelChatFailure(err, { state, scope, ac, observed, contextTelemetry, reservation, baseEntry, spanCtx, span, waitMs });
          throw err;
        } finally {
          if (started) (state.modelWindows ??= []).push([started, Date.now()]);
        }
      },
    };
  };
}

export function sliceLayersFromNode(layers, startFromNodeId) {
  if (!startFromNodeId) return layers;
  const flat = layers.flat();
  const idx = flat.indexOf(startFromNodeId);
  if (idx <= 0) return layers;
  const remaining = new Set(flat.slice(idx));
  return layers.map(layer => layer.filter(id => remaining.has(id))).filter(layer => layer.length > 0);
}

function recordRecoveryWait(run, error, store = null) {
  const state = run?.brownfieldState;
  if (!state) return;
  const quota=['insufficient_quota','quota_exhausted','quota_wait','quota_rate_limit'].includes(error?.code)
    || error?.failureClass === 'quota_rate_limit';
  recordWait(state,quota ? 'quota_wait' : 'manual_recovery');
  recordSpan({ runId: run.id, projectId: run.projectId, state, store }, {
    phase: 'wait',
    step_id: quota ? 'quota_wait' : 'manual_recovery',
    status: 'waiting',
    resource_class: quota ? 'llm' : 'human',
    failure_class: quota ? 'quota_rate_limit' : classifyFailure({ error }).failureClass,
    error,
  });
}

function failedTiming(run,engine,runId) {
  return captureRunTiming({run,state:run.brownfieldState || {},runId,store:engine.store});
}

function resolveRunPause(error) {
  if (error?.code === 'review_budget_exhausted') return {pauseReason:'review_budget_exhausted'};
  const verdict = classifyFailure({error});
  if (verdict.quotaExhausted) return {pauseReason:'quota_exhausted'};
  if (error?.failureClass !== 'quota_rate_limit' && error?.httpStatus !== 429) return null;
  return {pauseReason:'quota_rate_limit', delayMs:Number(error.retryAfterMs) || verdict.retryAfterMs};
}

function persistRunPause(run, pause, error) {
  if (!pause) return {};
  const state = run.brownfieldState ??= {};
  if (pause.pauseReason === 'quota_rate_limit' && state.rateLimitBackoff?.quotaExhausted) {
    pause.pauseReason = 'quota_exhausted';
  }
  const {pauseReason, delayMs} = pause;
  run.pauseReason = pauseReason;
  delete run.resumeAfter;
  if (run.automaticDelivery) delete run.automaticDelivery.resumeAfter;
  if (error?.reviewBudgetLedger) state.reviewBudgetLedger = error.reviewBudgetLedger;
  if (pauseReason === 'quota_exhausted') {
    if (!state.rateLimitBackoff?.quotaExhausted) recordRateLimitHit(state,error);
  } else if (pauseReason === 'quota_rate_limit') {
    const nowMs = Date.now();
    const current = state.rateLimitBackoff || {};
    state.rateLimitBackoff = {
      consecutiveHits: Number(current.consecutiveHits || 0) + 1,
      blockedUntilMs: Math.max(Number(current.blockedUntilMs || 0), nowMs + delayMs),
      lastHitAt: new Date(nowMs).toISOString(), lastDelayMs: delayMs, quotaExhausted: false,
    };
    run.resumeAfter = new Date(state.rateLimitBackoff.blockedUntilMs).toISOString();
    return {pauseReason,resumeAfter:run.resumeAfter};
  }
  return {pauseReason};
}

export async function handleBrownfieldRunError(engine, projectId, runId, tracer, error, contextTelemetry = null) {
  const msg = error?.message || String(error);
  const telSnapshot = contextTelemetry?.snapshot?.() ?? null;
  const pause = resolveRunPause(error);
  const terminalStatus = pause ? 'paused' : 'failed';
  await engine.persistRun(projectId, runId, r => {
    r.status = terminalStatus;
    r.runTiming=failedTiming(r,engine,runId);
    // Count the interval only if this failed run is resumed. No external
    // pause is inferred from a long model call.
    recordRecoveryWait(r, error, engine.store);
    if (telSnapshot) r.contextTelemetry = telSnapshot;
    const pauseFields = persistRunPause(r,pause,error);
    const summary = buildDeliverySummary({
      status: pause ? 'interrupted_recoverable' : 'failed',
      phase: r.currentNodeId || 'coding',
      durationMs:r.runTiming.elapsedMs,
      error: msg,
      errorCode: error?.code ?? null,
      executionMode: 'brownfield',
      spec: r.spec ?? null,
      nodeTraces: tracer.snapshot(),
      artifacts: tracer.listArtifacts(),
      brownfieldState: r.brownfieldState ?? null,
      gitBranch: r.gitBranch || null,
      usage: r.automaticDelivery?.usage ?? null,
      contextTelemetry: telSnapshot ?? r.contextTelemetry ?? null,
    });
    const { markdown: summaryMd, ...summaryData } = summary;
    r.deliverySummary = summaryData;
    tracer.registerArtifact({ nodeId: 'release', name: 'DELIVERY-SUMMARY.md', title: '交付总览报告（1+3 主入口）', stageId: 'export', kind: 'markdown', tier: 'summary', content: summaryMd });
    r.nodeTraces = tracer.snapshot();
    r.artifacts = tracer.listArtifacts();
    r.automaticDelivery = {
      ...(r.automaticDelivery || {}),
      engine: 'agentic',
      executionMode: 'brownfield',
      status: terminalStatus,
      error: msg,
      ...pauseFields,
      ...(error?.faultOwner ? {faultOwner:error.faultOwner,errorCode:error.code} : {}),
    };
  });
  engine.emitSse({ projectId, runId, eventType: SSE_EVENT_TYPES.RUN_STATUS, data: { status: terminalStatus, message: msg, ...(pause ? { pauseReason:pause.pauseReason } : {}) } });
  return engine.store.getRun(projectId, runId).run;
}

function createBrownfieldSync(engine, { projectId, runId, state, receipts, tracer, contextTelemetry }) {
  return async (statusOverride = null, currentNodeId = null, extraMutate = null) => {
    await engine.persistRun(projectId, runId, r => {
      if (statusOverride) r.status = statusOverride;
      recordWait(state,statusOverride);
      if (currentNodeId !== null) r.currentNodeId = currentNodeId;
      if (state.team) {
        r.tasks = state.team.tasks;
        r.taskStatuses = state.team.statuses;
        r.topologyDecision = state.topologyDecision;
      }
      r.nodeTraces = tracer.snapshot();
      r.artifacts = tracer.listArtifacts();
      r.contextTelemetry = contextTelemetry.snapshot();
      r.blockedMilestone = state.blockedMilestone;
      r.taskDifficulty = state.taskDifficulty;
      r.brownfieldState = {
        ...state,
        receipts: [...receipts],
        tokenBudgetLedger: contextTelemetry.exportLedgerState(receipts.length),
      };
      if(state.directorRounds) r.autoReworkCount=(state.directorRoundOffset || 0)+state.directorRounds.postCoding;
      if (!r.controlMetrics) r.controlMetrics = { humanGates: 0, pauses: 0, retries: 0, rollbacks: 0 };
      if (typeof extraMutate === 'function') extraMutate(r);
      r.automaticDelivery = {
        ...(r.automaticDelivery || {}),
        engine: 'agentic', executionMode: 'brownfield', status: r.status, phase: r.currentNodeId || r.status,
        error: null,
        usage: summarizeReceipts(receipts), updatedAt: new Date().toISOString(),
      };
    });
  };
}

export function handleBrownfieldPause(engine, { projectId, runId, syncNow }) {
  return async (current, nodeId) => {
    current.ac.signal.throwIfAborted();
    if (!engine.pauseRequested.has(runId)) return true;
    current.taskQueue?.pauseRun(`paused_before:${nodeId}`);
    recordSpan({ runId, projectId, state: current.state, store: engine.store, telemetryRef: current.telemetryRef }, {
      phase: 'wait',
      step_id: nodeId,
      status: 'paused',
      resource_class: 'human',
    });
    await syncNow('paused', nodeId, r => {
      const alreadyCounted = Boolean(r.pauseRequested);
      r.pauseRequested = false;
      if (!alreadyCounted) {
        r.controlMetrics = {
          ...(r.controlMetrics || { humanGates: 0, pauses: 0, retries: 0, rollbacks: 0 }),
          pauses: (r.controlMetrics?.pauses || 0) + 1,
        };
      }
    });
    engine.pauseRequested.delete(runId);
    engine.emitSse({ projectId, runId, nodeId, eventType: SSE_EVENT_TYPES.RUN_STATUS, data: { status: 'paused', message: `已在节点 ${nodeId} 前安全暂停，可随时恢复执行。` } });
    current.terminalResult = engine.store.getRun(projectId, runId).run;
    return false;
  };
}

function configuredBrownfieldInputBudget(engine, graph, run) {
  const explicit = engine.maxBrownfieldInputTokens || graph?.maxTotalInputTokens || run?.maxTotalInputTokens;
  return explicit ? Number(explicit) : 0;
}

function resolveBrownfieldTokenBudget(engine, graph, run, contextTelemetry, startFromNodeId) {
  const configured = configuredBrownfieldInputBudget(engine, graph, run);
  if (!configured) return 0;
  if (!startFromNodeId || engine.maxBrownfieldInputTokens) return configured;
  const priorUsed = contextTelemetry.snapshot()?.totalEffectiveInputTokens || 0;
  return Math.max(configured, priorUsed + BROWNFIELD_RETRY_GRANT_TOKENS);
}

function createBrownfieldTracer(run, runId, graph, requirements) {
  const evidenceScope = run.nodeEvidenceVersion
    ? { runId, graph, mode: 'brownfield', requirements, excluded:optionalStages(run) }
    : null;
  return createPipelineTracer({
    initialNodeTraces: run.nodeTraces || null,
    initialArtifacts: run.artifacts || null,
    evidenceScope,
  });
}

function initialFeedback(startFromNodeId, humanFeedback, pending) {
  // A manual review receipt belongs to this candidate, not a later coding attempt.
  if (startFromNodeId === 'review' && humanFeedback)
    return { humanFeedback: null, reworkFeedbackByNode: { review: humanFeedback } };
  return { humanFeedback, reworkFeedbackByNode: pending ? {[pending.target]:pending.feedback} : {} };
}

function resolvePendingRecovery(bfState, startFromNodeId, humanFeedback) {
  const pending = bfState.pendingRecovery;
  const resume = Boolean(
    pending && !humanFeedback && startFromNodeId === pending.target && pending.head === bfState.brownfield?.headCommitSha,
  );
  if (!resume) delete bfState.pendingRecovery;
  return resume ? pending : null;
}

function registerBrownfieldController(engine, runId, ac, taskQueue) {
  if (engine.activeControllers.has(runId)) {
    taskQueue?.close();
    throw new HttpError(409, '此运行仍有步骤在执行。');
  }
  const finished = Promise.withResolvers();
  engine.activeControllers.set(runId, Object.assign(ac, { finished: finished.promise }));
  engine.pauseRequested.delete(runId);
  return finished;
}

export function initBrownfieldExecutionState(engine, { projectId, runId, project, run, startFromNodeId, humanFeedback }) {
  const history = verifyWorkflowEventChain(run);
  if (!history.ok) {
    throw Object.assign(new Error('工作流运行历史损坏，拒绝在不完整事件链上继续执行。'), {
      code: 'workflow_history_invalid',
      failureClass: 'contract_violation',
      history,
    });
  }
  const graph = run.workflowGraph || createDefaultWorkflowGraphDraft({
    projectId, executionMode: 'brownfield', targetRepoPath: run.targetRepoPath, sourceCommit: run.baseCommitSha,
  });
  const nodeById = new Map(graph.nodes.map(n => [n.id, n]));
  const fullLayers = run.dispatchPolicy==='supervisor-v1' ? [] : resolveScheduledLayers(graph).layers;
  const scheduledLayers = sliceLayersFromNode(fullLayers, startFromNodeId);
  const ac = new AbortController();

  const bfState = run.brownfieldState || {};
  const pendingRecovery = resolvePendingRecovery(bfState, startFromNodeId, humanFeedback);
  run.brownfieldState = bfState;
  const receipts = Array.isArray(bfState.receipts) ? [...bfState.receipts] : [];
  const contextTelemetry = createContextTelemetry();
  contextTelemetry.seedFromReceipts(receipts, bfState.tokenBudgetLedger || null);
  const maxInputTokens = resolveBrownfieldTokenBudget(engine, graph, run, contextTelemetry, startFromNodeId);
  const observed = [];
  const telemetryRef = { activeSpanId: null, currentAttemptId: null };
  const guardedResolveLlm = createBrownfieldGuardedResolver(
    (role, scope) => engine.resolveLlm(role, run, scope), contextTelemetry, maxInputTokens, observed, run, ac, engine.store, telemetryRef,
  );
  const requirements = String(project.source?.content || '').trim();
  const tracer = createBrownfieldTracer(run, runId, graph, requirements);
  const persist = createBrownfieldSync(engine, { projectId, runId, state: bfState, receipts, tracer, contextTelemetry });
  const syncNow = (...args) => {
    for (const item of observed.splice(0)) if (!receipts.includes(item)) receipts.push(item);
    return persist(...args);
  };
  const taskQueue = createRunTaskQueueAdapter({ engine, run, state: bfState, graph });
  const finished = registerBrownfieldController(engine, runId, ac, taskQueue);
  return {
    nodeById, fullLayers, scheduledLayers, tracer, contextTelemetry, syncNow,
    ctx: {
      engine, projectId, runId, project, run, graph, state: bfState, finished, maxInputTokens, requirements, telemetryRef, taskQueue,
      startFromNodeId, ...initialFeedback(startFromNodeId, humanFeedback, pendingRecovery),
      tracer, ac, receipts, contextTelemetry, guardedResolveLlm, syncNow, terminalResult: null,
    },
  };
}

export async function restoreArtifacts(store,tracer) {
  // After a controller restart only the blob references are in the run.
  // Restore the original bytes before comparing the SRS or building reports.
  if (store.readArtifactContent) {
    for (const artifact of tracer.listArtifacts()) {
      if (!artifact.blobRef || typeof artifact.content === 'string') continue;
      const content = await store.readArtifactContent(artifact);
      if (typeof content !== 'string' || digestText(content) !== artifact.sha256) {
        throw new Error('无法恢复原始产物，请检查本机数据。文件 ' + artifact.name);
      }
      artifact.content = content;
    }
  }
}
