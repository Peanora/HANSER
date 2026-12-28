import { SSE_EVENT_TYPES, createDefaultWorkflowGraphDraft } from '../../../core/contracts.mjs';
import { HttpError } from '../../../core/documents.mjs';
import { createContextTelemetry, estimateMessagesTokens, estimateTokens } from '../../context-budget.mjs';
import { createPipelineTracer, digestText } from '../../context.mjs';
import { summarizeReceipts } from '../../llm.mjs';
import { buildDeliverySummary } from '../../reports.mjs';
import { captureRunTiming, recordWait } from '../../reports/run-timing.mjs';
import { optionalStages } from '../director.mjs';
import { inferTaskCapability } from '../delegation.mjs';
import { reserveModelCall } from '../repair-budget.mjs';
import { resolveScheduledLayers } from '../scheduler.mjs';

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

function createBrownfieldGuardedResolver(resolveLlm, contextTelemetry, maxTotalInputTokens, observed, run, ac) {
  const state=run.brownfieldState;
  return (role, scope) => {
    const base = resolveLlm(role, scope);
    return {
      ...base,
      async chat(opts) {
        const estimatedInputTokens = estimateMessagesTokens(opts?.messages, opts?.tools);
        const reservation = contextTelemetry.reserveInputBudget(estimatedInputTokens, maxTotalInputTokens);
        const baseEntry = buildBrownfieldTelemetryEntry(opts, estimatedInputTokens);
        let started;
        try {
          ac.signal.throwIfAborted();
          reserveModelCall(run,state);
          started=Date.now();
          const result = await base.chat(bindModelSignal(opts,ac.signal));
          if (result?.receipt) observed.push(result.receipt);
          contextTelemetry.settleReservation(reservation, { ...baseEntry, ...receiptUsageFields(result?.receipt) });
          return result;
        } catch (err) {
          if (err?.code==='repair_budget_exhausted') ac.abort(err);
          if (err?.receipt) observed.push(err.receipt);
          contextTelemetry.releaseReservation(reservation, err?.receipt ? { ...baseEntry, ...receiptUsageFields(err.receipt) } : null);
          throw err;
        } finally {
          if (started) (state.modelWindows ??= []).push([started,Date.now()]);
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

function recordRecoveryWait(state,error) {
  if (!state) return;
  const quota=['insufficient_quota','quota_exhausted','quota_wait'].includes(error?.code);
  recordWait(state,quota ? 'quota_wait' : 'manual_recovery');
}

function failedTiming(run,engine,runId) {
  return captureRunTiming({run,state:run.brownfieldState || {},runId,store:engine.store});
}

export async function handleBrownfieldRunError(engine, projectId, runId, tracer, error, contextTelemetry = null) {
  const msg = error?.message || String(error);
  const telSnapshot = contextTelemetry?.snapshot?.() ?? null;
  await engine.persistRun(projectId, runId, r => {
    r.status = 'failed';
    r.runTiming=failedTiming(r,engine,runId);
    // Count the interval only if this failed run is resumed. No external
    // pause is inferred from a long model call.
    recordRecoveryWait(r.brownfieldState,error);
    if (telSnapshot) r.contextTelemetry = telSnapshot;
    const summary = buildDeliverySummary({
      status: 'failed',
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
      status: 'failed',
      error: msg,
      ...(error?.faultOwner ? {faultOwner:error.faultOwner,errorCode:error.code} : {}),
    };
  });
  engine.emitSse({ projectId, runId, eventType: SSE_EVENT_TYPES.RUN_STATUS, data: { status: 'failed', message: msg } });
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

export function initBrownfieldExecutionState(engine, { projectId, runId, project, run, startFromNodeId, humanFeedback }) {
  const graph = run.workflowGraph || createDefaultWorkflowGraphDraft({
    projectId, executionMode: 'brownfield', targetRepoPath: run.targetRepoPath, sourceCommit: run.baseCommitSha,
  });
  const nodeById = new Map(graph.nodes.map(n => [n.id, n]));
  const fullLayers = run.dispatchPolicy==='supervisor-v1' ? [] : resolveScheduledLayers(graph).layers;
  const scheduledLayers = sliceLayersFromNode(fullLayers, startFromNodeId);
  const ac = new AbortController();

  const bfState = run.brownfieldState || {};
  const pending = bfState.pendingRecovery;
  const resume = pending && !humanFeedback && startFromNodeId === pending.target &&
    pending.head === bfState.brownfield?.headCommitSha;
  if (!resume) delete bfState.pendingRecovery;
  run.brownfieldState = bfState;
  const receipts = Array.isArray(bfState.receipts) ? [...bfState.receipts] : [];
  const contextTelemetry = createContextTelemetry();
  contextTelemetry.seedFromReceipts(receipts, bfState.tokenBudgetLedger || null);
  const maxInputTokens = resolveBrownfieldTokenBudget(engine, graph, run, contextTelemetry, startFromNodeId);
  const observed = [];
  const guardedResolveLlm = createBrownfieldGuardedResolver(
    (role, scope) => engine.resolveLlm(role, run, scope), contextTelemetry, maxInputTokens, observed, run, ac,
  );
  const requirements = String(project.source?.content || '').trim();
  const tracer = createBrownfieldTracer(run, runId, graph, requirements);
  const persist = createBrownfieldSync(engine, { projectId, runId, state: bfState, receipts, tracer, contextTelemetry });
  const syncNow = (...args) => {
    for (const item of observed.splice(0)) if (!receipts.includes(item)) receipts.push(item);
    return persist(...args);
  };
  if (engine.activeControllers.has(runId)) throw new HttpError(409, '此运行仍有步骤在执行。');
  const finished = Promise.withResolvers();
  engine.activeControllers.set(runId, Object.assign(ac, { finished: finished.promise }));
  engine.pauseRequested.delete(runId);
  return {
    nodeById, fullLayers, scheduledLayers, tracer, contextTelemetry, syncNow,
    ctx: {
      engine, projectId, runId, project, run, graph, state: bfState, finished, maxInputTokens, requirements,
      startFromNodeId, ...initialFeedback(startFromNodeId, humanFeedback, resume ? pending : null),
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
