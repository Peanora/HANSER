import { clean, compact, fingerprint, list, runStatus, safeRelative, suggestedGroup, usageOf } from './common.mjs';
import { activeBaseline } from './baseline.mjs';
import { discussion, outdatedNotes } from './discussion.mjs';
import { activityOf } from './activity.mjs';
import { checksOf, deliveryFacts, gateSummary, requirementsOf, summarizeCoverage, summaryOf } from './evidence.mjs';
import { artifactIndex, indexChanges } from './files.mjs';
import { imageList } from './images.mjs';

function generatedLabel(project, run) {
  const candidates = [summaryOf(run).title, run.spec?.title, project.name];
  for (const name of candidates) {
    const found = /\bv\d+(?:\.\d+){0,3}(?![\d.])/iu.exec(name || '');
    if (found) return found[0].toUpperCase();
  }
  return '';
}

function versionLabels(project, run, label) {
  return {
    id: run.id, projectId: project.id, project: project.name, title: clean(summaryOf(run).title ?? run.spec?.title, 180),
    label: label.label || generatedLabel(project, run), notes: label.notes || '', favorite: !!label.favorite,
    revision: label.revision, created: run.createdAt, updated: run.updatedAt || run.createdAt,
  };
}

const defaultStack = project => project.appProfile?.stackId || project.appProfile?.archetypeId;

function versionLinks(project, run, origin) {
  return {
    mode: run.executionMode ?? 'greenfield', stage: run.currentNodeId || run.automaticDelivery?.phase || '',
    template: clean(run.workflowTemplate ?? run.automaticDelivery?.workflowTemplate),
    stack: clean(run.brownfieldTechStack || defaultStack(project)),
    parent: run.parentRunId || origin.runId || '', parentProject: run.parentRunId ? project.id : origin.projectId || '',
    branch: clean(run.gitBranch, 160), base: clean(run.baseCommitSha || run.previousDeliveryCommit, 64),
  };
}

function versionRow(project, run, get) {
  const label = get(project.id, run.id, 'label');
  const watch = get(project.id, run.id, 'watch');
  const origin = get(project.id, '', 'origin');
  const shots = imageList(run);
  const cover = shots.find(s => s.sha256 === label.cover)?.sha256 || '';
  return {
    ...versionLabels(project, run, label), ...versionLinks(project, run, origin),
    archivedSource: !!run.sourceSuperseded, usage: usageOf(run), watching: !!watch.enabled, alert: watch.message || '',
    autoPause: !!run.pauseRequested, reworks: run.autoReworkCount ?? list(run.brownfieldState?.reworkHistory).length,
    cover, thumbnail: cover || shots[0]?.sha256 || '', fallback: shots.find(s => s.kind === 'player')?.sha256 || '',
    autoCheck: get(project.id, run.id, 'automatic-audit').status || '',
    issueRevision: get(project.id, run.id, 'discussion').revision,
    pendingIssues: get(project.id, run.id, 'discussion').pending ?? 0, ...deliveryFacts(run),
  };
}

export function catalog(store, ledger) {
  const get = ledger.catalog();
  return store.list().map(summary => {
    const project = store.get(summary.id);
    const work = get(summary.id, '', 'work');
    const origin = get(project.id, '', 'origin');
    return {
      id: project.id, name: project.name, updated: project.updatedAt, group: work.group || suggestedGroup(project),
      automatic: !work.group, title: work.title || '', revision: work.revision, archived: !!work.archived, pinned: !!work.pinned,
      stack: clean(summary.appProfile?.stackId || summary.appProfile?.archetypeId),
      origin: origin.runId ? { projectId: origin.projectId, runId: origin.runId, branch: origin.branch, commit: origin.commit } : null,
      versions: project.runs.map(run => versionRow(project, run, get)),
    };
  });
}

function runMaterials(run) {
  const history = list(run.brownfieldState?.reworkHistory).map(r => ({
    at: clean(r.at), from: clean(r.failedNodeId), to: clean(r.targetNodeId), reason: clean(r.reason ?? r.rootCause, 650),
  }));
  const files = compact(list(run.brownfieldDiff?.changedFiles).map(f => typeof f === 'string' ? f : f.path).filter(safeRelative));
  return { artifacts: artifactIndex(run), files, images: imageList(run), history, patch: Boolean(run.brownfieldDiff?.patch) };
}

export function details({ store, ledger }, { project, run }) {
  const checks = checksOf(run);
  const requirements = requirementsOf(run);
  const stamp = fingerprint(run);
  const get = ledger.get;
  const history = kind => list(get(project.id, run.id, kind).items).map(item => ({
    ...item, stale: item.stamp !== stamp || (kind === 'handoffs' && outdatedNotes(ledger, run, item)),
  }));
  const checkpoints = store.listCheckpoints(run.id).map(c => ({
    id: clean(c.id ?? c.checkpointId), node: clean(c.nodeId), at: clean(c.createdAt), summary: clean(c.summary ?? c.label),
  }));
  return {
    version: versionRow(project, run, get), stamp, checks, requirements, coverage: summarizeCoverage(checks, requirements),
    gates: gateSummary(run, checks), ...activityOf(store, run), ...runMaterials(run), checkpoints,
    baseline: activeBaseline({ ledger, store }, project),
    discussion: discussion(ledger, run), audits: history('audits'), handoffs: history('handoffs'), reviews: history('reviews'),
    watch: get(project.id, run.id, 'watch'), alerts: get(project.id, run.id, 'alerts').items ?? [],
    plans: history('plans'), decisions: list(run.brownfieldState?.directorLog).slice(-20)
      .map(d => ({ at: clean(d.at), node: clean(d.node), action: clean(d.action), reason: clean(d.reason, 650) })),
    source: !run.sourceSuperseded ? clean(project.source.content ?? project.source.text, 48000) : '',
    reason: clean(run.automaticDelivery?.error ?? run.deliverySummary?.diagnostics?.[0]?.message, 1200),
  };
}

function changes(left, right, isCheck = false) {
  const key = item => isCheck ? item.type + '/' + item.id : item.id;
  const before = new Map(left.map(item => [key(item), item]));
  const rows = [];
  for (const item of right) {
    const prev = before.get(key(item));
    before.delete(key(item));
    const change = changeType(prev, item, isCheck);
    if (change) rows.push({ id: item.id, type: item.type, title: item.title, previous: prev?.title,
      before: prev?.status ?? '', after: item.status, change, description: item.description, oldDescription: prev?.description });
  }
  for (const item of before.values()) rows.push({ id: item.id, type: item.type, title: item.title, before: item.status, after: '', change: 'removed' });
  return rows;
}

function differentTitle(prev, item) {
  return item.title !== prev.title && item.title !== item.id && prev.title !== prev.id;
}

function changeType(prev, item, check) {
  if (!prev) return 'added';
  if (check) {
    if (differentTitle(prev, item)) return 'changed';
    if (item.status === 'failed' && prev.status === 'passed') return 'regressed';
    if (item.status === 'passed' && prev.status === 'failed') return 'fixed';
    if (item.status === 'unknown' && prev.status === 'passed') return 'lost';
  }
  if (prev.status !== item.status || item.title !== prev.title || prev.description !== item.description) return 'changed';
  return '';
}

function compareAudits(ledger, a, b) {
  const current = v => {
    const rows = list(ledger.get(v.projectId, v.id, 'audits').items);
    const stamp = rows.length && fingerprint(v);
    return rows.filter(r => r.stamp === stamp && r.results.length);
  };
  const left = current(a);
  const comparisons = [];
  for (const next of current(b)) {
    const previous = left.find(r => r.suite === next.suite);
    if (!previous || comparisons.some(c => c.suite === next.suite)) continue;
    const rules = next.results.map((r, i) => ({
      kind: r.kind, path: r.path, expected: r.expected, before: previous.results[i].status, after: r.status,
      previous: previous.results[i].detail, detail: r.detail,
    }));
    comparisons.push({ suite: next.suite, from: previous.at, to: next.at, rules });
  }
  return comparisons;
}

export function compareVersions(ledger, a, b) {
  const left = versionRow(a.project, a.run, ledger.get);
  const right = versionRow(b.project, b.run, ledger.get);
  const delta = key => left.usage[key] == null || right.usage[key] == null ? null : right.usage[key] - left.usage[key];
  const first = runMaterials(a.run);
  const second = runMaterials(b.run);
  const newerFiles = new Set(second.files);
  const olderFiles = new Set(first.files);
  return {
    left, right, fromImages: first.images, toImages: second.images,
    inputDelta: delta('input'), outputDelta: delta('output'), costDelta: delta('cost'), callDelta: delta('calls'),
    durationDelta: delta('duration'), requirements: changes(requirementsOf(a.run), requirementsOf(b.run)),
    checks: changes(checksOf(a.run), checksOf(b.run), true), suites: compareAudits(ledger, a.run, b.run),
    artifacts: indexChanges(first.artifacts, second.artifacts),
    touched: { onlyLeft: first.files.filter(f => !newerFiles.has(f)), onlyRight: second.files.filter(f => !olderFiles.has(f)),
      both: second.files.filter(f => olderFiles.has(f)) },
    repairs: second.history, state: [runStatus(a.run), runStatus(b.run)],
  };
}
