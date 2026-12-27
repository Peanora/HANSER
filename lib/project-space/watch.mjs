import { pollBaselines } from './baseline.mjs';
import { dataFields } from '../server/http-utils.mjs';
import { decisionStates, liveStates, requireInput, runStatus, usageOf } from './common.mjs';
import { composeHandoff } from './handoff.mjs';

const waiting = new Set([...decisionStates, 'paused', 'interrupted_recoverable']);
const canMonitor = status => (liveStates.has(status) && status !== 'stop_requested') || waiting.has(status);

function threshold(value, max) {
  requireInput(Number.isSafeInteger(value) && value >= 0 && value <= max, '阈值应为非负整数，0 表示关闭此项。');
  return value;
}

export function saveWatch(services, run, input) {
  dataFields(input, ['enabled', 'autoPause', 'tokens', 'calls', 'idleMinutes', 'peak', 'revision']);
  const { enabled, autoPause } = input;
  requireInput(typeof enabled === 'boolean' && typeof autoPause === 'boolean');
  requireInput(!autoPause || !services.teamAccess, '团队模式仅支持提醒，暂停需负责人手动确认。', 403);
  const rules = { tokens: threshold(input.tokens, 1e10), calls: threshold(input.calls, 1e6),
    idleMinutes: threshold(input.idleMinutes, 43200), peak: threshold(input.peak, 1e8) };
  requireInput(!enabled || Object.values(rules).some(Boolean), '请至少启用一个阈值。');
  requireInput(!enabled || canMonitor(runStatus(run)), '本轮已结束或正在停止，无法开启监控。', 409);
  return services.ledger.save(run.projectId, run.id, 'watch', {
    ...rules, enabled, autoPause, message: '', armedAt: new Date().toISOString(),
  }, input.revision);
}

export function watchReasons(run, rules, now = Date.now()) {
  const usage = usageOf(run);
  const tokens = (usage.input ?? 0) + (usage.output ?? 0);
  const idle = Math.floor((now - Date.parse(run.updatedAt ?? run.createdAt)) / 60000);
  const reasons = [];
  if (rules.tokens && tokens >= rules.tokens) reasons.push('已记录输入与输出共 ' + tokens + ' tokens');
  if (rules.peak && usage.peak >= rules.peak) reasons.push('单次上下文峰值 ' + usage.peak);
  if (rules.calls && usage.calls >= rules.calls) reasons.push('已调用 ' + usage.calls + ' 次');
  if (rules.idleMinutes && idle >= rules.idleMinutes) reasons.push('连续 ' + idle + ' 分钟没有运行更新');
  return reasons;
}

async function inspectWatch(services, rules, now) {
  const { ledger, store, workflowEngine } = services;
  const { pid, rid, revision } = rules;
  let pair;
  try { pair = store.getRun(pid, rid); } catch { return; }
  const state = runStatus(pair.run);
  if (!canMonitor(state)) {
    ledger.save(pid, rid, 'watch', { tokens: rules.tokens, calls: rules.calls, idleMinutes: rules.idleMinutes,
      peak: rules.peak, enabled: false, autoPause: false, message: '', armedAt: rules.armedAt }, revision);
    return;
  }
  if (pair.run.pauseRequested && state === 'running') return;
  // Do not consume a budget alarm or pause again while waiting for an operator.
  const eligible = state === 'running' ? rules : { idleMinutes: rules.idleMinutes };
  const reasons = watchReasons(pair.run, eligible, now);
  if (!reasons.length) return;
  const message = reasons.join('，');
  const auto = state === 'running' && rules.autoPause && !services.teamAccess;
  // Claim first. A concurrent edit or a second controller cannot pause twice.
  ledger.save(pid, rid, 'watch', { tokens: rules.tokens, calls: rules.calls, idleMinutes: rules.idleMinutes,
    peak: rules.peak, enabled: false, autoPause: rules.autoPause, message, armedAt: rules.armedAt }, revision);
  let action = 'reminded';
  if (auto) {
    try { await workflowEngine.pauseRun(pid, rid); action = 'pause_requested'; }
    catch { action = 'pause_failed'; }
  }
  ledger.append(pid, rid, 'alerts', { message, action }, 30);
  const handoff = await composeHandoff(store, store.getRun(pid, rid), {
    limit: 3600, sections: ['gaps', 'decisions', 'tasks', 'recovery'], note: '监控触发 · ' + message,
  }, ledger).catch(() => null);
  if (handoff) ledger.append(pid, rid, 'handoffs', handoff);
}

export async function pollWatches(services, now = Date.now()) {
  for (const rules of services.ledger.watched()) {
    try { await inspectWatch(services, rules, now); }
    catch (err) {
      if (err?.status !== 409 && err?.status !== 404) console.warn('[space] 监控未能完成检查。');
    }
  }
}

export function startWatches(services) {
  let busy = null;
  let checking = null;
  const timer = setInterval(() => {
    if (!checking) checking = pollBaselines(services).catch(() => console.warn('[space] 回归检查未完成。')).finally(() => { checking = null; });
    if (busy) return;
    busy = pollWatches(services).catch(() => console.warn('[space] 无法读取监控设置。')).finally(() => { busy = null; });
  }, 10000);
  timer.unref();
  return async () => { clearInterval(timer); await Promise.all([busy, checking]); };
}
