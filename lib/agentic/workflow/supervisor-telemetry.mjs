import { randomUUID } from 'node:crypto';
import { classifyFailure, normalizeErrorFingerprint } from './failure-policy.mjs';

const MAX_RETAINED_SPANS = 400;

const safeInt = value => (Number.isSafeInteger(value) && value >= 0 ? value : null);
const safeNonNeg = value => (Number.isFinite(value) && value >= 0 ? Math.round(value) : 0);

function normalizeFactIds(factIds) {
  if (!Array.isArray(factIds)) return [];
  return [...new Set(factIds.map(id => String(id || '').trim()).filter(Boolean))].slice(0, 64);
}

function defaultUnknownReason(isModelSpan, hasError) {
  if (!isModelSpan) return 'non_model_span';
  return hasError ? 'request_failed_before_usage' : 'provider_omitted_usage';
}

function explicitUnknownReason(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/**
 * Normalize token usage fields strictly without ever writing unknown usage as 0.
 * When any token count is unavailable, it stays `null` alongside an explicit `unknown_reason`.
 */
export function normalizeSpanUsage(usage = {}, { isModelSpan = false } = {}) {
  const src = usage && typeof usage === 'object' ? usage : {};
  const inputTokens = safeInt(src.input_tokens ?? src.inputTokens);
  const outputTokens = safeInt(src.output_tokens ?? src.outputTokens);
  const cachedTokens = safeInt(src.cached_tokens ?? src.cachedInputTokens);
  if (src.usageKnown === false || inputTokens === null || outputTokens === null) {
    const unknownReason = explicitUnknownReason(src.unknown_reason) ?? defaultUnknownReason(isModelSpan, Boolean(src.error));
    return { input_tokens: null, output_tokens: null, cached_tokens: null, unknown_reason: unknownReason };
  }
  return { input_tokens: inputTokens, output_tokens: outputTokens, cached_tokens: cachedTokens, unknown_reason: null };
}

function resolveProviderName(opts = {}) {
  const direct = [opts.provider, opts.targetId, opts.executor].find(v => typeof v === 'string' && v.trim());
  if (direct) return direct.trim();
  if (typeof opts.baseUrl === 'string' && opts.baseUrl.trim()) {
    try {
      return new URL(opts.baseUrl).host;
    } catch {
      return opts.baseUrl.slice(0, 64);
    }
  }
  return null;
}

function isModelSpanInput(opts, fallbackModel = null) {
  return opts.phase === 'model_call' || opts.resource_class === 'llm' || Boolean(opts.model ?? fallbackModel);
}

const SPAN_DEFAULTS = Object.freeze({
  run_id: null, task_id: null, attempt_id: null, step_id: null, parent_span_id: null,
  ended_at: null, model: null, failure_class: null, error_fingerprint: null,
});

export function createSpanRecord(opts = {}) {
  const src = opts && typeof opts === 'object' ? { ...SPAN_DEFAULTS, ...opts } : { ...SPAN_DEFAULTS };
  const usage = normalizeSpanUsage(src, { isModelSpan: isModelSpanInput(src) });
  return {
    span_id: src.span_id || `sp-${randomUUID().slice(0, 12)}`,
    run_id: src.run_id,
    task_id: src.task_id,
    attempt_id: src.attempt_id,
    step_id: src.step_id,
    parent_span_id: src.parent_span_id,
    phase: String(src.phase || 'unknown'),
    started_at: src.started_at || new Date().toISOString(),
    ended_at: src.ended_at,
    status: String(src.status || 'running'),
    model: src.model,
    provider: resolveProviderName(src),
    ...usage,
    wait_ms: safeNonNeg(src.wait_ms),
    resource_class: String(src.resource_class || 'platform'),
    failure_class: src.failure_class,
    error_fingerprint: src.error_fingerprint,
    fact_ids: normalizeFactIds(src.fact_ids),
  };
}

function storeSpan(ctx, span) {
  const state = ctx?.state;
  if (!state || typeof state !== 'object') return span;
  const list = (state.supervisorSpans ??= []);
  const idx = list.findIndex(item => item.span_id === span.span_id);
  if (idx >= 0) list[idx] = span;
  else {
    list.push(span);
    if (list.length > MAX_RETAINED_SPANS) list.splice(0, list.length - MAX_RETAINED_SPANS);
  }
  return span;
}

function appendSpanAudit(ctx, span) {
  const store = ctx?.store ?? ctx?.engine?.store;
  if (typeof store?.appendAuditEvent !== 'function' || !ctx?.projectId) return;
  try {
    store.appendAuditEvent({
      projectId: ctx.projectId,
      runId: span.run_id || ctx.runId || null,
      nodeId: span.step_id || null,
      eventType: `telemetry.${span.phase}`,
      actor: 'supervisor-telemetry',
      payload: span,
      createdAt: span.ended_at || span.started_at,
    });
  } catch {
    return;
  }
}

const firstPresent = (...values) => values.find(v => v !== undefined && v !== null) ?? null;

function spanContextDefaults(ctx) {
  const ref = ctx?.telemetryRef || {};
  return {
    run_id: firstPresent(ctx?.runId, ctx?.run?.id),
    attempt_id: firstPresent(ctx?.currentAttemptId, ref.currentAttemptId),
    parent_span_id: firstPresent(ctx?.activeSpanId, ref.activeSpanId),
  };
}

export function startSpan(ctx, opts = {}) {
  const span = createSpanRecord({
    ...spanContextDefaults(ctx),
    ...opts,
    status: opts.status || 'running',
    ended_at: null,
  });
  return storeSpan(ctx, span);
}

function resolveFailureAttributes(outcome, span) {
  if (!outcome?.error && !outcome?.failure_class && !outcome?.error_fingerprint) {
    return { failure_class: span.failure_class, error_fingerprint: span.error_fingerprint };
  }
  const classified = outcome.failure_class
    ? { failureClass: outcome.failure_class }
    : classifyFailure({ error: outcome.error, nodeId: span.step_id });
  const fp = outcome.error_fingerprint
    ? { fingerprint: outcome.error_fingerprint }
    : normalizeErrorFingerprint({ error: outcome.error, scope: span.step_id || span.phase });
  return {
    failure_class: classified.failureClass ?? null,
    error_fingerprint: fp.fingerprint || null,
  };
}

function mergeOutcomeUsage(span, outcome) {
  return normalizeSpanUsage(
    {
      input_tokens: outcome.input_tokens ?? outcome.inputTokens ?? span.input_tokens,
      output_tokens: outcome.output_tokens ?? outcome.outputTokens ?? span.output_tokens,
      cached_tokens: outcome.cached_tokens ?? outcome.cachedInputTokens ?? span.cached_tokens,
      usageKnown: outcome.usageKnown,
      unknown_reason: outcome.unknown_reason,
      error: outcome.error,
    },
    { isModelSpan: isModelSpanInput(span, outcome.model) },
  );
}

export function finishSpan(ctx, span, outcome = {}) {
  if (!span) return null;
  const out = outcome && typeof outcome === 'object' ? outcome : {};
  const usage = mergeOutcomeUsage(span, out);
  const failure = resolveFailureAttributes(out, span);
  const finished = {
    ...span,
    ended_at: out.ended_at || new Date().toISOString(),
    status: String(out.status || (out.error ? 'failed' : 'passed')),
    model: out.model ?? span.model,
    provider: resolveProviderName(out) ?? span.provider,
    ...usage,
    wait_ms: out.wait_ms != null ? safeNonNeg(out.wait_ms) : span.wait_ms,
    ...failure,
    fact_ids: out.fact_ids ? normalizeFactIds([...span.fact_ids, ...out.fact_ids]) : span.fact_ids,
  };
  storeSpan(ctx, finished);
  appendSpanAudit(ctx, finished);
  return finished;
}

export function recordSpan(ctx, opts = {}) {
  const now = new Date().toISOString();
  const span = createSpanRecord({
    ...spanContextDefaults(ctx),
    started_at: opts.started_at || now,
    ended_at: opts.ended_at || now,
    status: opts.status || (opts.error ? 'failed' : 'passed'),
    ...opts,
  });
  Object.assign(span, resolveFailureAttributes(opts, span));
  storeSpan(ctx, span);
  appendSpanAudit(ctx, span);
  return span;
}

function accumulateSpanSummary(acc, span) {
  acc.byPhase[span.phase] = (acc.byPhase[span.phase] || 0) + 1;
  if (span.failure_class) acc.byFailureClass[span.failure_class] = (acc.byFailureClass[span.failure_class] || 0) + 1;
  acc.totalWaitMs += safeNonNeg(span.wait_ms);
  if (span.input_tokens !== null && span.output_tokens !== null) {
    acc.knownTokenSpans += 1;
    acc.knownInputTokens += span.input_tokens;
    acc.knownOutputTokens += span.output_tokens;
  } else if (span.resource_class === 'llm' || span.phase === 'model_call') {
    acc.unknownTokenModelSpans += 1;
  }
  if (span.cached_tokens !== null) {
    acc.knownCachedSpans += 1;
    acc.knownCachedTokens += span.cached_tokens;
  }
}

export function summarizeTelemetrySpans(spans = []) {
  const list = Array.isArray(spans) ? spans : [];
  const acc = {
    byPhase: {}, byFailureClass: {}, totalWaitMs: 0,
    knownInputTokens: 0, knownOutputTokens: 0, knownCachedTokens: 0,
    knownTokenSpans: 0, knownCachedSpans: 0, unknownTokenModelSpans: 0,
  };
  for (const span of list) accumulateSpanSummary(acc, span);
  return {
    totalSpans: list.length,
    byPhase: acc.byPhase,
    byFailureClass: acc.byFailureClass,
    totalWaitMs: acc.totalWaitMs,
    knownTokenSpans: acc.knownTokenSpans,
    unknownTokenModelSpans: acc.unknownTokenModelSpans,
    inputTokens: acc.knownTokenSpans > 0 ? acc.knownInputTokens : null,
    outputTokens: acc.knownTokenSpans > 0 ? acc.knownOutputTokens : null,
    cachedTokens: acc.knownCachedSpans > 0 ? acc.knownCachedTokens : null,
  };
}

function bindWaiterAbort(queue, entry, signal) {
  if (!signal) return;
  const onAbort = () => {
    const idx = queue.indexOf(entry);
    if (idx >= 0) queue.splice(idx, 1);
    entry.reject(signal.reason || Object.assign(new Error('Aborted'), { name: 'AbortError' }));
  };
  signal.addEventListener('abort', onAbort, { once: true });
  entry.cleanup = () => signal.removeEventListener('abort', onAbort);
}

/**
 * Lightweight in-process async resource semaphore enforcing bounded concurrency
 * for readonly diagnostics and strict mutual exclusion (limit=1) for side-effect
 * or Unity/worktree-exclusive operations.
 */
export function createResourceSemaphore(limits = {}) {
  const defaults = {
    readonly_diag: 4, llm: 3, worktree_write: 1, worktree_verify: 1,
    worktree_integration: 1, diagnostic_sandbox: 1, browser_runtime: 1,
    sandbox_probe: 1, unity_exclusive: 1, ...limits,
  };
  const inUse = new Map();
  const waiters = new Map();

  function limitFor(resourceClass) {
    const configured = Number(defaults[resourceClass]);
    return Number.isInteger(configured) && configured >= 1 ? configured : 1;
  }

  async function acquire(resourceClass, signal = null) {
    signal?.throwIfAborted?.();
    const key = String(resourceClass || 'default');
    const active = inUse.get(key) || 0;
    if (active < limitFor(key)) {
      inUse.set(key, active + 1);
      return 0;
    }
    const waitStarted = Date.now();
    await new Promise((resolve, reject) => {
      const entry = { resolve, reject, cleanup: null };
      const queue = waiters.get(key) || [];
      queue.push(entry);
      waiters.set(key, queue);
      bindWaiterAbort(queue, entry, signal);
    });
    return Date.now() - waitStarted;
  }

  function release(resourceClass) {
    const key = String(resourceClass || 'default');
    const queue = waiters.get(key);
    if (queue?.length) {
      const next = queue.shift();
      next.cleanup?.();
      next.resolve();
      return;
    }
    const active = Math.max(0, (inUse.get(key) || 1) - 1);
    if (active === 0) inUse.delete(key);
    else inUse.set(key, active);
  }

  async function runExclusive(resourceClass, fn, signal = null) {
    const waitMs = await acquire(resourceClass, signal);
    try {
      const value = await fn({ waitMs });
      return { value, waitMs };
    } finally {
      release(resourceClass);
    }
  }

  return { acquire, release, runExclusive, activeCount: key => inUse.get(key) || 0 };
}
