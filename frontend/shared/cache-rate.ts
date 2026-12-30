import { reportedCacheRatio } from '../../lib/agentic/context-diagnostics.mjs';
import type { ContextTelemetry, DeliverySummary, UsageSummary } from '../studio/types';

// The denominator belongs to the source that measured it. A null ratio is an
// explicit "not comparable" decision, not a request to recompute from totals.
export function measuredCacheRatio(
  tel?: ContextTelemetry | null,
  gov?: DeliverySummary['governance'] | null,
  usage?: UsageSummary | null,
): number | null {
  const source = tel?.cacheHitRatio !== undefined ? tel : {
    ...tel, cacheHitRatio: gov?.cacheHitRatio,
    totalActualInputTokens: tel?.totalActualInputTokens ?? gov?.inputTokens,
    totalCachedInputTokens: tel?.totalCachedInputTokens ?? gov?.cachedInputTokens,
  };
  return reportedCacheRatio(source, usage ?? gov);
}
