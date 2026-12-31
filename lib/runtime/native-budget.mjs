// A coding turn spends active time on the model and separate, bounded time on
// host diagnostics. Explicit caller cancellation always takes precedence.
const minute = 60_000;
export function boundedMs(value, fallback) {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 && n <= 2_147_483_647 ? n : fallback;
}

export function codingBudget(env = process.env) {
  const active = boundedMs(env.HANSER_NATIVE_CODER_TIMEOUT_MS, 45 * minute);
  const total = boundedMs(env.HANSER_NATIVE_CODER_TOTAL_MS, Math.min(active + 45 * minute, 2_147_483_647));
  const context = boundedMs(env.HANSER_NATIVE_CODER_CONTEXT_SOFT_CAP, 100_000);
  return {
    timeoutMs: Math.min(active, total),
    hardTimeoutMs: total,
    idleTimeoutMs: boundedMs(env.HANSER_NATIVE_CODER_IDLE_MS, 15 * minute),
    contextSoftCapTokens: context,
  };
}

export function codingClock(signal, options, failure = message => Error(message)) {
  const cancelled = Promise.withResolvers();
  const now = () => performance.now();
  let remaining = options.timeoutMs;
  let started = now(), timer, idle, pending = 0, closed = false;
  function stop(error) {
    if (closed) return;
    dispose();
    cancelled.reject(error);
  }
  const abort = () => stop(signal.reason ?? failure('Codex 原生任务已取消。'));
  const hard = setTimeout(() => stop(failure('Codex 编码任务总时限已到。')), options.hardTimeoutMs);
  function activity() {
    if (closed || pending) return;
    clearTimeout(idle);
    idle = setTimeout(() => stop(failure('Codex 编码长时间无活动。')), options.idleTimeoutMs);
  }
  function arm() {
    started = now();
    timer = setTimeout(() => stop(failure('Codex 原生任务执行超时。')), Math.max(1, Math.ceil(remaining)));
    activity();
  }
  async function diagnostic(invoke) {
    if (closed) throw failure('编码任务已结束。');
    if (pending++ === 0) {
      remaining -= now() - started;
      clearTimeout(timer);
      clearTimeout(idle);
    }
    try { return await invoke(); }
    finally { if (--pending === 0 && !closed) arm(); }
  }
  function dispose() {
    closed = true;
    clearTimeout(timer);
    clearTimeout(idle);
    clearTimeout(hard);
    signal?.removeEventListener('abort', abort);
  }
  arm();
  signal?.addEventListener('abort', abort, {once:true});
  if (signal?.aborted) abort();
  return {promise:cancelled.promise, dispose, diagnostic, activity};
}
