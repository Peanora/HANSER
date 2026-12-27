import { randomUUID } from 'node:crypto';
import { dataFields } from '../server/http-utils.mjs';
import { checkedText, clean, fingerprint, list, requireInput } from './common.mjs';
import { tasksOf } from './activity.mjs';
import { tracesOf } from './evidence.mjs';

const categories = ['blocker', 'question', 'decision', 'note'];
export function discussion(ledger, run) {
  const record = ledger.get(run.projectId, run.id, 'discussion');
  const items = list(record.items);
  const open = items.filter(i => !i.closed);
  return { revision: record.revision, items, pending: open.length, blockers: open.filter(i => i.category === 'blocker').length };
}

function scopeFor(run, input) {
  if (input.scope === 'run' && input.ref === '') return { label: '本次运行', scope: 'run', ref: '' };
  if (input.scope === 'task') {
    const task = tasksOf(run).find(t => t.id === input.ref);
    requireInput(task, '目标任务已变更，请刷新。', 409);
    return { label: [task.id, task.title, task.role].filter(Boolean).join(' · '), scope: 'task', ref: task.id };
  }
  const traces = tracesOf(run);
  requireInput(input.scope === 'stage' && typeof input.ref === 'string' && Object.hasOwn(traces, input.ref), '请选择已有阶段。');
  return { label: clean(traces[input.ref]?.title) || input.ref, scope: 'stage', ref: input.ref };
}

function newThread(run, input, message, at) {
  dataFields(input, ['revision', 'op', 'scope', 'ref', 'category', 'message']);
  requireInput(categories.includes(input.category));
  return { id: randomUUID(), ...scopeFor(run, input), category: input.category, opened: at,
    updated: at, closed: false, message, replies: [] };
}

function amend(items, input, message, at) {
  dataFields(input, ['revision', 'op', 'id', 'message']);
  requireInput(['reply', 'resolve', 'reopen'].includes(input.op));
  const target = items.find(t => t.id === input.id);
  requireInput(target, '协作事项已不存在。', 404);
  requireInput(input.op === 'reply' || target.closed === (input.op === 'reopen'), '事项状态已经更新。', 409);
  requireInput(target.replies.length < 60, '此事项已有 60 条记录，请另开事项并引用原记录。');
  const closed = input.op === 'reply' ? target.closed : input.op === 'resolve';
  const updated = { ...target, updated: at, closed, replies: [...target.replies, { op: input.op, message, at }] };
  return [updated, ...items.filter(t => t.id !== target.id)];
}

export function updateDiscussion(ledger, run, input) {
  const current = discussion(ledger, run);
  requireInput(input.revision === current.revision, '另一窗口已更新协作事项，请刷新再提交。', 409);
  const message = checkedText(input.message, 1200, true);
  const at = new Date().toISOString();
  const items = input.op === 'open' ? [newThread(run, input, message, at), ...current.items] : amend(current.items, input, message, at);
  requireInput(items.length <= 160 && Buffer.byteLength(JSON.stringify(items)) < 1500000, '此轮协作记录已满，请导出交接并继续下一版。');
  const pending = items.filter(i => !i.closed).length;
  const value = ledger.save(run.projectId, run.id, 'discussion', { items, pending }, current.revision);
  return { revision: value.revision, pending, item: items[0] };
}

export function handoffNotes(ledger, run) {
  if (!ledger) return { revision: 0, reviewRevision: 0, gaps: [], decisions: [] };
  const { items, revision } = discussion(ledger, run);
  const reviews = ledger.get(run.projectId, run.id, 'reviews');
  const lines = item => [item.label, item.message, item.replies.at(-1)?.message].filter(Boolean).join(' · ');
  const open = items.filter(i => !i.closed && ['blocker', 'question'].includes(i.category));
  const decisions = items.filter(i => i.category === 'decision' || i.closed);
  const stamp = fingerprint(run);
  const latest = new Map();
  for (const review of list(reviews.items)) {
    const key = review.type + '/' + review.caseId;
    if (review.stamp === stamp && !latest.has(key)) latest.set(key, review);
  }
  const failed = [...latest].filter(([, r]) => r.status !== 'passed').map(([k, r]) => '人工复核 · ' + k + ' · ' + r.note);
  return { revision, reviewRevision: reviews.revision, gaps: [...open.map(lines), ...failed], decisions: decisions.map(lines) };
}

export function outdatedNotes(ledger, run, value) {
  if (value.discussionRevision === undefined) return false;
  return value.discussionRevision !== ledger.get(run.projectId, run.id, 'discussion').revision ||
    value.reviewRevision !== ledger.get(run.projectId, run.id, 'reviews').revision;
}
