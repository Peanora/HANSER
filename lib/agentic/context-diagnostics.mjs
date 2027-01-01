// Cache reads are not necessarily part of the input count. Preserve both raw
// counters but only divide when every contributing return uses that convention.
const count = n => Number.isSafeInteger(n) && n >= 0 ? n : null;
const isNative = row => row.native || row.executor === 'native' || row.transport === 'codex-app-server';

function inclusiveSource(row) {
  if (row.cacheAccounting === 'unknown') return false;
  if (row.transport === 'codex-app-server' || row.targetId === 'cli-codex') return true;
  if (isNative(row) || row.targetId?.startsWith('cli-')) return false;
  return !/antigravity|claude-cli|opencode-cli|pi-cli|gemini-cli/iu.test(row.transport || '');
}

export function comparableCache(row, input, cached) {
  return count(input) !== null && count(cached) !== null && cached <= input && inclusiveSource(row);
}

function matchesUsage(usage, input, cached) {
  if (!usage) return true;
  if (usage.unknownUsageCalls || usage.byRoute?.some(r => !inclusiveSource(r))) return false;
  return (usage.inputTokens == null || usage.inputTokens === input) &&
    (usage.cachedInputTokens == null || usage.cachedInputTokens === cached);
}

// Older reports can carry a precomputed ratio even on opaque CLI routes.
// A plausible percentage alone is not evidence that the denominator is valid.
export function reportedCacheRatio(telemetry, usage) {
  if (!telemetry || telemetry.incomparableCacheCalls) return null;
  const input = telemetry.totalActualInputTokens ?? usage?.inputTokens;
  const cached = telemetry.totalCachedInputTokens ?? usage?.cachedInputTokens;
  if (!input || !comparableCache(telemetry, input, cached) || !matchesUsage(usage, input, cached)) return null;
  const ratio = telemetry.cacheHitRatio;
  return Number.isFinite(ratio) && ratio >= 0 && ratio <= 1 ? ratio : null;
}

export function receiptUsageFields(receipt = {}) {
  const r = receipt ?? {};
  return {
    native: isNative(r), targetId: r.targetId, transport: r.transport,
    cacheAccounting: r.cacheAccounting, peakContextTokens: r.peakContextTokens,
    actualInputTokens: r.inputTokens ?? null, cachedInputTokens: r.cachedInputTokens ?? null,
    cliPromptBytes: r.cliPromptBytes, cliPromptEstimatedTokens: r.cliPromptEstimatedTokens,
  };
}

export function newDiagnostics() {
  return {
    compactedCount: 0, shardedCalls: 0, truncatedSections: new Set(),
    seenSystemHashes: new Set(), duplicatePrefixTokens: 0, diagnosticsPartial: false,
    missingNativePeaks: 0, byPurpose: new Map(), incomparableCacheCalls: 0,
  };
}

function purposeKey(value) {
  // Group all shards of one seat together. Never use a prompt as a label.
  return typeof value === 'string' && /^[a-zA-Z0-9_.:-]{1,100}$/u.test(value) ? value.replace(/_shard_\d+$/u, '') : 'chat';
}

function recordPurpose(state, entry, observed) {
  const purpose = purposeKey(entry.purpose);
  const row = state.byPurpose.get(purpose) ?? {
    calls: 0, measuredCalls: 0, actualInputTokens: 0, estimatedInputTokens: 0,
    comparedCalls: 0, comparedInputTokens: 0, cliPromptBytes: 0, cliPromptEstimatedTokens: 0,
    cliMeasuredCalls: 0, peakTokens: 0,
  };
  row.calls++;
  if (observed !== null) {
    row.actualInputTokens += observed;
    row.measuredCalls++;
    const estimate = count(entry.estimatedInputTokens);
    if (estimate !== null) {
      row.comparedCalls++;
      row.estimatedInputTokens += estimate;
      row.comparedInputTokens += observed;
    }
  }
  if (count(entry.cliPromptBytes) !== null && count(entry.cliPromptEstimatedTokens) !== null) {
    row.cliMeasuredCalls++;
    row.cliPromptBytes += entry.cliPromptBytes;
    row.cliPromptEstimatedTokens += entry.cliPromptEstimatedTokens;
  }
  const peak = isNative(entry) ? count(entry.peakContextTokens) : observed;
  if (peak !== null) row.peakTokens = Math.max(row.peakTokens, peak);
  state.byPurpose.set(purpose, row);
}

export function recordDiagnostics(state, entry, observed, cached) {
  if (!comparableCache(entry, observed, cached)) state.incomparableCacheCalls++;
  if (isNative(entry) && count(entry.peakContextTokens) === null) state.missingNativePeaks++;
  if (entry.compacted) state.compactedCount++;
  if (entry.sharded || /_shard_\d+$/u.test(entry.purpose)) state.shardedCalls++;
  for (const name of Array.isArray(entry.truncated) ? entry.truncated : []) state.truncatedSections.add(String(name));
  const tokens = count(entry.systemPrefixTokens);
  if (entry.systemPrefixHash && tokens > 0) {
    if (state.seenSystemHashes.has(entry.systemPrefixHash)) state.duplicatePrefixTokens += tokens;
    state.seenSystemHashes.add(entry.systemPrefixHash);
  }
  recordPurpose(state, entry, observed);
}

function byPurpose(state) {
  return Object.fromEntries(Array.from(state.byPurpose, ([key, row]) => [key, {
    ...row, reportedToEstimate: row.estimatedInputTokens > 0
      ? Number((row.comparedInputTokens / row.estimatedInputTokens).toFixed(3)) : null,
  }]));
}

export function diagnosticFields(state) {
  return {
    compactedCount: state.compactedCount, shardedCalls: state.shardedCalls,
    truncatedSections: [...state.truncatedSections], missingNativePeaks: state.missingNativePeaks,
    diagnosticsPartial: state.diagnosticsPartial, incomparableCacheCalls: state.incomparableCacheCalls,
    byPurpose: byPurpose(state),
  };
}

export function exportDiagnostics(state) {
  return {
    diagnosticsVersion: 1, ...diagnosticFields(state),
    seenSystemHashes: [...state.seenSystemHashes], duplicatePrefixTokens: state.duplicatePrefixTokens,
  };
}

export function restoreDiagnostics(state, ledger, receipts) {
  if (ledger.diagnosticsVersion !== 1) {
    // Legacy budget totals remain authoritative even when the per-call evidence
    // does not contain estimates, compaction flags, system hashes or CLI traces.
    state.diagnosticsPartial = state.callCount > 0;
    for (const row of receipts) replayDiagnostics(state, row);
    if (receipts.length !== state.callCount) state.incomparableCacheCalls++;
    return;
  }
  for (const field of ['compactedCount','shardedCalls','missingNativePeaks','incomparableCacheCalls','duplicatePrefixTokens']) {
    state[field] = count(ledger[field]) ?? 0;
  }
  state.diagnosticsPartial = Boolean(ledger.diagnosticsPartial);
  state.truncatedSections = new Set(ledger.truncatedSections);
  state.seenSystemHashes = new Set(ledger.seenSystemHashes);
  state.byPurpose = new Map(Object.entries(ledger.byPurpose || {}).map(([key, row]) => [key, {...row}]));
}

export function replayDiagnostics(state, receipt) {
  if (!receipt || (receipt.error && count(receipt.inputTokens) === null)) return;
  if (count(receipt.estimatedInputTokens) === null) state.diagnosticsPartial = true;
  recordDiagnostics(state, receipt, count(receipt.inputTokens), count(receipt.cachedInputTokens));
}

export function cacheRatio(state) {
  if (!state.totalActualInputTokens || state.cachedCount !== state.callCount ||
      state.actualCount !== state.callCount || state.incomparableCacheCalls ||
      state.totalCachedInputTokens > state.totalActualInputTokens) return null;
  return Number((state.totalCachedInputTokens / state.totalActualInputTokens).toFixed(3));
}
