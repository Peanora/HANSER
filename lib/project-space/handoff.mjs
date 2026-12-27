import { handoffNotes, outdatedNotes } from './discussion.mjs';
import { dataFields } from '../server/http-utils.mjs';
import { artifactText } from './files.mjs';
import { tasksOf } from './activity.mjs';
import { checksOf, requirementsOf, summaryOf, tracesOf } from './evidence.mjs';
import { candidate, checkedText, clean, compact, fingerprint, list, requireInput, runStatus, usageOf } from './common.mjs';

export const sectionNames = {
  gaps: '阻塞与待复验', decisions: '已记录的决定', tasks: '任务与责任人', requirements: '需求基线',
  architecture: '架构摘录', tests: '需要保留的通过项', files: '改动文件', recovery: '返工与恢复',
};

const line = value => clean(value, 270).replace(/\s+/gu, ' ');
const fromRows = (rows, label) => rows.map(row => line(label(row))).filter(Boolean);

async function architecture(store, run) {
  const entry = list(run.artifacts).find(a => a.name === 'architecture.md');
  if (!entry) return [];
  const content = await artifactText(store, run, entry.name).catch(() => '');
  return content.split(/\r?\n/u).map(line).filter(Boolean).slice(0, 70);
}

async function collectSections(store, run, sections, notesFromTeam) {
  const state = run.brownfieldState ?? {};
  const checks = checksOf(run);
  const tasks = tasksOf(run);
  const gaps = checks.filter(x => x.status !== 'passed').sort((a, b) => Number(a.type !== 'experience') - Number(b.type !== 'experience'));
  const errors = list(summaryOf(run).gates).filter(g => g.status === 'failed');
  const notes = fromRows(list(state.directorLog).slice(-12).reverse(), d => [d.node, d.action, d.reason].filter(Boolean).join(' · '));
  return {
    gaps: compact([line(run.automaticDelivery?.error), ...notesFromTeam.gaps.map(line), ...fromRows(errors, g => g.label + ' · ' + g.detail),
      ...fromRows(gaps, g => g.id + ' [' + g.status + '] ' + g.title)]),
    decisions: compact([...notesFromTeam.decisions.map(line), ...notes, ...Object.values(tracesOf(run)).map(t => line(t?.handoffToNext?.summary ?? t?.summary))]),
    tasks: fromRows(tasks, t => [t.id, t.role, t.status, t.title].filter(Boolean).join(' · ')),
    requirements: fromRows(requirementsOf(run), r => [r.id, r.title, r.description].filter(Boolean).join(' ')),
    tests: fromRows(checks.filter(t => t.status === 'passed'), t => t.type + '/' + t.id + ' ' + t.title),
    files: compact([...list(run.brownfieldDiff?.changedFiles).map(v => line(v?.path ?? v)), ...tasks.flatMap(t => t.files)]),
    recovery: fromRows([...list(state.recoveryLog), ...list(state.reworkHistory)].slice(-20).reverse(),
      r => [r.at, r.node ?? r.targetNodeId, r.reason].filter(Boolean).join(' · ')),
    architecture: sections.includes('architecture') ? await architecture(store, run) : [],
  };
}

function checkedOptions(input) {
  dataFields(input, ['sections', 'note', 'limit']);
  const { sections, limit } = input;
  requireInput(Number.isInteger(limit) && limit >= 800 && limit <= 12000, '交接篇幅应在 800 至 12000 字之间。');
  requireInput(Array.isArray(sections) && sections.length <= 8 && sections.every(s => typeof s === 'string' && Object.hasOwn(sectionNames, s)));
  const note = checkedText(input.note, 2000);
  requireInput(note.length <= limit - 500, '请增加篇幅或缩短人工备注。');
  return { sections: compact(sections), note, limit };
}

function allocate(rows, sections, limit) {
  // One line per topic per pass keeps long task lists from evicting risks.
  const output = new Map(sections.map(s => [s, []]));
  let omitted = 0;
  const max = Math.max(0, ...sections.map(k => rows[k].length));
  for (let i = 0; i < max; i++) {
    for (const key of sections) {
      if (!rows[key][i]) continue;
      const current = output.get(key);
      const header = current.length ? '' : '\n\n## ' + sectionNames[key];
      const text = header + '\n- ' + rows[key][i];
      if (text.length <= limit) { current.push(text); limit -= text.length; }
      else omitted++;
    }
  }
  return { text: [...output.values()].flat().join(''), omitted };
}

export async function composeHandoff(store, pair, input, ledger) {
  const { sections, note, limit } = checkedOptions(input);
  const { project, run } = pair;
  const stamp = fingerprint(run);
  const usage = usageOf(run);
  const lead = compact(['# ' + clean(project.name, 80) + ' · 交接记录', '运行 ' + run.id + ' · ' + runStatus(run),
    candidate(run) ? '候选 ' + candidate(run) : '尚无固定候选', '当前阶段 ' + clean(run.currentNodeId || run.automaticDelivery?.phase, 64),
    '已记录调用 ' + (usage.calls ?? '未知') + ' · 用量缺失 ' + (usage.unknown ?? '未知'),
    note && '\n## 人工备注\n' + note]).join('\n');
  const extra = handoffNotes(ledger, run);
  const revisions = ledger ? { discussionRevision: extra.revision, reviewRevision: extra.reviewRevision } : {};
  const rows = await collectSections(store, run, sections, extra);
  const { text, omitted } = allocate(rows, sections, limit - lead.length - 48);
  requireInput(stamp === fingerprint(store.getRun(project.id, run.id).run), '运行已更新，请重新生成交接。', 409);
  requireInput(!outdatedNotes(ledger, run, revisions), '协作记录已更新，请重新生成交接。', 409);
  return { ...revisions, text: lead + text + (omitted ? '\n\n篇幅限制，另有 ' + omitted + ' 条未纳入。' : ''), omitted, note, sections, limit, stamp };
}

export function saveReview(ledger, run, input) {
  dataFields(input, ['stamp', 'type', 'id', 'status', 'note']);
  requireInput(input.stamp === fingerprint(run), '验收对象已变化，请刷新。', 409);
  requireInput(['passed', 'failed', 'unknown'].includes(input.status));
  const check = checksOf(run).find(c => c.id === input.id && c.type === input.type);
  requireInput(check, '目标检查项已不存在。', 409);
  return ledger.append(run.projectId, run.id, 'reviews', {
    stamp: input.stamp, type: check.type, caseId: check.id, title: check.title, status: input.status,
    note: checkedText(input.note, 1200, true),
  }, 100);
}
