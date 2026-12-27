import { extractJsonObject } from '../llm.mjs';
import { buildWidebandDelphiMessages } from '../prompts/planning.mjs';
import { normalizeTaskEstimate } from '../schedule.mjs';

const DELPHI_METRIC_KEYS = ['modelCalls', 'codingRounds', 'changedLoc'];
const DELPHI_SEATS = [
  { id: 'estimator-1', perspective: '实现工作量' },
  { id: 'estimator-2', perspective: '契约与依赖' },
  { id: 'estimator-3', perspective: '测试与返工风险' },
];
export const WIDEBAND_SPREAD_THRESHOLD = 0.5;

const roundDelphiNumber = value => Number(Number(value).toFixed(2));

export function median(values) {
  const nums = (Array.isArray(values) ? values : []).map(Number).filter(Number.isFinite).sort((a, b) => a - b);
  if (!nums.length) return undefined;
  const middle = Math.floor(nums.length / 2);
  return nums.length % 2 === 1
    ? nums[middle]
    : (nums[middle - 1] + nums[middle]) / 2;
}

export function computeSpread(values) {
  const nums = (Array.isArray(values) ? values : []).map(Number).filter(Number.isFinite);
  if (!nums.length) return 0;
  const max = Math.max(...nums);
  const min = Math.min(...nums);
  const med = median(nums);
  return med > 0 ? roundDelphiNumber((max - min) / med) : (max > 0 ? Infinity : 0);
}

function emptyDelphiMetric() {
  return {
    source: 'omitted',
    optimistic: undefined,
    mostLikely: undefined,
    pessimistic: undefined,
    expected: undefined,
    stdDev: undefined,
  };
}

function emptyDelphiMetrics() {
  return Object.fromEntries(DELPHI_METRIC_KEYS.map(key => [key, emptyDelphiMetric()]));
}

function normalizeDelphiMetrics(rawMetrics) {
  const normalized = normalizeTaskEstimate({ metrics: rawMetrics && typeof rawMetrics === 'object' ? rawMetrics : {} });
  const result = {};
  for (const key of DELPHI_METRIC_KEYS) {
    const metric = normalized.metrics[key];
    result[key] = metric.source === 'provided' ? { ...metric, source: 'provided' } : emptyDelphiMetric();
  }
  return result;
}

function extractDelphiEstimates(content, validTaskIds) {
  const parsed = extractJsonObject(content);
  const list = Array.isArray(parsed?.estimates) ? parsed.estimates : [];
  const estimates = new Map();
  for (const item of list) {
    const taskId = String(item?.taskId || '').trim();
    if (!validTaskIds.has(taskId)) continue;
    estimates.set(taskId, normalizeDelphiMetrics(item?.metrics));
  }
  return estimates;
}

function normalizeProvidedDelphiSeats(rawSeats, tasks) {
  const validTaskIds = new Set(tasks.map(task => String(task.id).trim()));
  const list = Array.isArray(rawSeats) ? rawSeats : [];
  const results = [];
  for (const definition of DELPHI_SEATS) {
    const raw = list.find(item => String(item?.seat || item?.id || '').trim() === definition.id);
    if (!raw) continue;
    const estimates = new Map();
    for (const item of (Array.isArray(raw.estimates) ? raw.estimates : [])) {
      const taskId = String(item?.taskId || '').trim();
      if (!validTaskIds.has(taskId)) continue;
      estimates.set(taskId, normalizeDelphiMetrics(item?.metrics));
    }
    results.push({ seat: definition, metricsByTaskId: estimates, receipt: null });
  }
  return results;
}

async function requestDelphiSeat({ llm, tracer, signal, round, seat, tasks, spec, spreadsById, highestLowestById = {}, validTaskIds }) {
  const messages = buildWidebandDelphiMessages({ round, seat: seat.id, tasks, spec, spreadsById, highestLowestById });
  const purpose = `wideband_delphi_round${round}_${seat.id}`;
  try {
    const res = await llm.chat({
      signal,
      role: 'engineering',
      purpose,
      jsonMode: true,
      maxOutputTokens: 4096,
      messages,
    });
    tracer?.recordPrompt('planning', {
      role: 'engineering',
      purpose,
      model: res.receipt?.model,
      messages,
      responsePreview: res.content,
      durationMs: res.receipt?.durationMs,
      inputTokens: res.receipt?.inputTokens,
      outputTokens: res.receipt?.outputTokens,
    });
    return {
      seat,
      metricsByTaskId: extractDelphiEstimates(res.content, validTaskIds),
      receipt: res.receipt ?? null,
    };
  } catch (error) {
    // 调用方主动取消不是“这一席没估”，不能被当成普通缺失吞掉。
    if (signal?.aborted) throw error;
    return {
      seat,
      metricsByTaskId: new Map(),
      receipt: null,
      error: { message: error?.message || String(error), aborted: false },
    };
  }
}

function buildDelphiSeatEntries(seatResults, taskId) {
  return seatResults.map(({ seat, metricsByTaskId }) => ({
    seat: seat.id,
    perspective: seat.perspective,
    metrics: metricsByTaskId.get(taskId) ?? emptyDelphiMetrics(),
  }));
}

function buildDelphiRoundRecord({ round, seatResults, taskId, threshold }) {
  const seats = buildDelphiSeatEntries(seatResults, taskId);
  const spreads = {};
  const triggers = [];
  const highestLowest = {};

  for (const key of DELPHI_METRIC_KEYS) {
    const values = seats.map(entry => entry.metrics[key]?.expected).filter(Number.isFinite);
    const spread = computeSpread(values);
    spreads[key] = spread;
    if (spread > threshold) {
      triggers.push(key);
      if (values.length) {
        const high = Math.max(...values);
        const low = Math.min(...values);
        const highSeat = seats.find(entry => entry.metrics[key]?.expected === high)?.seat;
        const lowSeat = seats.find(entry => entry.metrics[key]?.expected === low)?.seat;
        highestLowest[key] = { highSeat, lowSeat, high, low };
      }
    }
  }

  return { round, seats, spreads, triggered: triggers.length > 0, triggers, highestLowest };
}

function buildDelphiFinal(roundRecord) {
  const medians = {};
  const metrics = emptyDelphiMetrics();
  for (const key of DELPHI_METRIC_KEYS) {
    const candidates = roundRecord.seats
      .map(entry => ({ seat: entry.seat, metric: entry.metrics[key] }))
      .filter(entry => entry.metric?.source === 'provided' && Number.isFinite(entry.metric.expected));
    const med = median(candidates.map(entry => entry.metric.expected));
    medians[key] = med;
    if (med === undefined) continue;
    const chosen = candidates
      .slice()
      .sort((a, b) => Math.abs(a.metric.expected - med) - Math.abs(b.metric.expected - med))[0];
    metrics[key] = { ...chosen.metric, expected: med, source: 'delphi' };
  }
  return {
    sourceRound: roundRecord.round,
    source: roundRecord.round === 2 ? 'round2_median' : 'round1_median',
    medians,
    metrics,
  };
}

function initDelphiResultTasks(list) {
  return list.map(task => ({
    taskId: String(task.id).trim(),
    title: String(task.title || task.id).trim(),
    rounds: [],
    triggeredSecondRound: false,
    final: {
      sourceRound: 0,
      source: 'unavailable',
      medians: Object.fromEntries(DELPHI_METRIC_KEYS.map(key => [key, undefined])),
      metrics: emptyDelphiMetrics(),
    },
  }));
}

function buildUnavailableDelphi({ threshold, resultTasks, taskCount, reason, errors = [] }) {
  return {
    source: 'unavailable',
    threshold,
    reason,
    errors,
    tasks: resultTasks,
    summary: { taskCount, secondRoundTaskIds: [], skippedSecondRoundTaskIds: [], llmCalls: 0 },
  };
}

function checkDelphiPreconditions({ llm, providedRound1, missingSeats, allowSeatCalls, tracer }) {
  if (!llm && !providedRound1.length) return 'no_llm';
  if (!llm && missingSeats.length) return 'incomplete_provided_seats';
  if (!missingSeats.length || allowSeatCalls) return null;
  if (!providedRound1.length) return 'seats_not_provided';
  tracer?.recordPrompt?.('planning', {
    role: 'engineering',
    purpose: 'wideband_delphi_partial_seats',
    messages: [],
    responsePreview: `provided=${providedRound1.map(entry => entry.seat.id).join(',')} missing=${missingSeats.map(seat => seat.id).join(',')}`,
  });
  return null;
}

async function runDelphiSeatRound(ctx, { round, roundTasks, spreadsById = {}, seatDefs = DELPHI_SEATS, highestLowestById = {} }) {
  const seatResults = [];
  for (const seat of seatDefs) {
    const result = await requestDelphiSeat({
      llm: ctx.llm,
      tracer: ctx.tracer,
      signal: ctx.signal,
      round,
      seat,
      tasks: roundTasks,
      spec: ctx.spec,
      spreadsById,
      highestLowestById,
      validTaskIds: ctx.validTaskIds,
    });
    ctx.calledSeatCount += 1;
    if (result.error) ctx.seatFailures.push({ seat: seat.id, round, ...result.error });
    seatResults.push(result);
    ctx.llmCalls += 1;
  }
  return seatResults;
}

function recordDelphiRoundForTasks(tasks, byId, { round, seatResults, threshold }) {
  for (const task of tasks) {
    const taskId = String(task.id).trim();
    byId.get(taskId).rounds.push(buildDelphiRoundRecord({ round, seatResults, taskId, threshold }));
  }
}

function finalizeDelphiTasks(resultTasks) {
  for (const task of resultTasks) {
    const selectedRound = task.rounds.find(record => record.round === 2) ?? task.rounds[0];
    task.triggeredSecondRound = task.rounds.length > 1;
    task.final = buildDelphiFinal(selectedRound);
  }
}

async function executeDelphiSecondRound(roundCtx, { triggeredTasks, byId, threshold }) {
  const spreadsById = Object.fromEntries(triggeredTasks.map(task => {
    const id = String(task.id).trim();
    return [id, byId.get(id).rounds[0].spreads];
  }));
  const highestLowestById = Object.fromEntries(triggeredTasks.map(task => {
    const id = String(task.id).trim();
    return [id, byId.get(id).rounds[0].highestLowest ?? {}];
  }));
  const round2Seats = await runDelphiSeatRound(roundCtx, { round: 2, roundTasks: triggeredTasks, spreadsById, highestLowestById });
  recordDelphiRoundForTasks(triggeredTasks, byId, { round: 2, seatResults: round2Seats, threshold });
}

function normalizeDelphiOptions(options = {}) {
  return {
    tasks: Array.isArray(options.tasks) ? options.tasks : [],
    spec: options.spec ?? {},
    llm: options.llm ?? null,
    tracer: options.tracer ?? null,
    signal: options.signal,
    threshold: options.threshold ?? WIDEBAND_SPREAD_THRESHOLD,
    providedSeats: options.providedSeats ?? null,
    allowSeatCalls: options.allowSeatCalls ?? true,
  };
}

export async function runWidebandDelphi(options = {}) {
  const { tasks, spec, llm, tracer, signal, threshold, providedSeats, allowSeatCalls } = normalizeDelphiOptions(options);
  const list = tasks.filter(task => task && String(task.id || '').trim());
  const resultTasks = initDelphiResultTasks(list);
  if (!list.length) return buildUnavailableDelphi({ threshold, resultTasks, taskCount: 0, reason: 'no_tasks' });

  const providedRound1 = providedSeats ? normalizeProvidedDelphiSeats(providedSeats, list) : [];
  const missingSeats = DELPHI_SEATS.filter(definition => !providedRound1.some(entry => entry.seat.id === definition.id));
  const blockReason = checkDelphiPreconditions({ llm, providedRound1, missingSeats, allowSeatCalls, tracer });
  if (blockReason) return buildUnavailableDelphi({ threshold, resultTasks, taskCount: list.length, reason: blockReason });

  const byId = new Map(resultTasks.map(task => [task.taskId, task]));
  const roundCtx = {
    llm, tracer, signal, spec,
    validTaskIds: new Set(list.map(task => String(task.id).trim())),
    seatFailures: [], calledSeatCount: 0, llmCalls: 0,
  };

  const round1Seats = providedRound1.slice();
  if (missingSeats.length && allowSeatCalls) {
    round1Seats.push(...await runDelphiSeatRound(roundCtx, { round: 1, roundTasks: list, seatDefs: missingSeats }));
  }
  if (roundCtx.calledSeatCount > 0 && roundCtx.seatFailures.length === roundCtx.calledSeatCount) {
    return buildUnavailableDelphi({ threshold, resultTasks, taskCount: list.length, reason: 'all_seats_failed', errors: roundCtx.seatFailures });
  }

  const seatOrder = new Map(DELPHI_SEATS.map((seat, index) => [seat.id, index]));
  round1Seats.sort((a, b) => (seatOrder.get(a.seat.id) ?? 99) - (seatOrder.get(b.seat.id) ?? 99));
  recordDelphiRoundForTasks(list, byId, { round: 1, seatResults: round1Seats, threshold });

  const triggeredTasks = list.filter(task => byId.get(String(task.id).trim()).rounds[0].triggered);
  const mayEstimate = Boolean(llm && allowSeatCalls);
  if (triggeredTasks.length && mayEstimate) await executeDelphiSecondRound(roundCtx, { triggeredTasks, byId, threshold });

  finalizeDelphiTasks(resultTasks);
  const triggeredIds = triggeredTasks.map(task => String(task.id).trim());
  return {
    source: 'wideband_delphi',
    threshold,
    tasks: resultTasks,
    summary: {
      taskCount: list.length,
      providedSeatIds: providedRound1.map(entry => entry.seat.id),
      secondRoundTaskIds: mayEstimate ? triggeredIds : [],
      skippedSecondRoundTaskIds: mayEstimate ? [] : triggeredIds,
      llmCalls: roundCtx.llmCalls,
    },
  };
}

function mergeDelphiMetricsIntoTask(task, finalMetrics) {
  const rawMetrics = {};
  for (const key of DELPHI_METRIC_KEYS) {
    const metric = finalMetrics?.[key];
    rawMetrics[key] = metric?.source === 'delphi'
      ? { optimistic: metric.optimistic, mostLikely: metric.mostLikely, pessimistic: metric.pessimistic }
      : {};
  }
  task.estimate = normalizeTaskEstimate({ ...(task.estimate || {}), metrics: rawMetrics });
  for (const key of DELPHI_METRIC_KEYS) {
    const finalMetric = finalMetrics?.[key];
    if (finalMetric?.source !== 'delphi' || !task.estimate.metrics?.[key]) continue;
    // normalizeTaskEstimate 会按 O/M/P 重算 PERT 期望，只有两席有效时中位数会被
    // 最接近的那一席覆盖；这里把席位中位数写回去，保留归一化后的边界约束。
    task.estimate.metrics[key] = {
      ...task.estimate.metrics[key],
      expected: Number.isFinite(finalMetric.expected) ? finalMetric.expected : task.estimate.metrics[key].expected,
      stdDev: Number.isFinite(finalMetric.stdDev) ? finalMetric.stdDev : task.estimate.metrics[key].stdDev,
      source: 'delphi',
    };
  }
}

function applyDelphiToTask(task, result, delphiReason) {
  if (result.final?.source === 'unavailable') {
    task.delphi = { taskId: result.taskId, source: 'unavailable', reason: delphiReason ?? 'unavailable' };
    return;
  }
  task.delphi = result;
  const hasAnyMetric = DELPHI_METRIC_KEYS.some(key => {
    const metric = result.final?.metrics?.[key];
    return metric?.source === 'delphi' && Number.isFinite(metric.expected);
  });
  if (hasAnyMetric) mergeDelphiMetricsIntoTask(task, result.final?.metrics);
}

export function applyDelphiToTasks(tasks, delphi) {
  const byId = new Map((delphi?.tasks || []).map(task => [task.taskId, task]));
  for (const task of tasks) {
    const result = byId.get(task.id);
    if (result) applyDelphiToTask(task, result, delphi?.reason);
  }
  return tasks;
}
