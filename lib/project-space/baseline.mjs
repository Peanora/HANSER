import { randomUUID } from 'node:crypto';
import { dataFields } from '../server/http-utils.mjs';
import { digest, fingerprint, list, requireInput, runStatus, suggestedGroup } from './common.mjs';
import { auditRun } from './audit.mjs';
import { checksOf, requirementsOf } from './evidence.mjs';

const group = (ledger, project) => ledger.get(project.id, '', 'work').group || suggestedGroup(project);
const identity = (v, k) => v.projectId === k.projectId && v.runId === k.id;
const terminal = new Set(['completed', 'failed']);

function sourceCurrent({ ledger, store }, policy) {
  try {
    const { project, run } = store.getRun(policy.projectId, policy.runId);
    return policy.group === group(ledger, project) && policy.stamp === fingerprint(run);
  } catch { return false; }
}

function policyFor({ ledger }, project) {
  const target = group(ledger, project);
  return ledger.policies().find(row => row.group === target);
}

export function activeBaseline(services, project) {
  const rule = policyFor(services, project);
  if (!rule) return null;
  const { id, projectId, runId, at, rules, suite } = rule;
  return { id, projectId, runId, at, rules, suite, current: sourceCurrent(services, rule) };
}

// A matrix or test number alone cannot identify a behaviour across versions.
export function ruleSubject(rule, checks, requirements) {
  if (!['case', 'requirement'].includes(rule.kind)) return '';
  const rows = rule.kind === 'case' ? checks : requirements;
  const names = rows.filter(r => rule.path === r.id || rule.path === r.type + '/' + r.id)
    .map(r => [r.type, r.id, r.title, r.description]).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return names.length ? digest(JSON.stringify(names)) : '';
}

function subjectList(run, rules) {
  const checks = checksOf(run);
  const requirements = requirementsOf(run);
  return rules.map(r => ruleSubject(r, checks, requirements));
}

function pin(services, { project, run }, input) {
  dataFields(input, ['op', 'auditId']);
  const { ledger } = services;
  const audit = list(ledger.get(project.id, run.id, 'audits').items).find(a => a.id === input.auditId);
  requireInput(terminal.has(runStatus(run)) && audit && fingerprint(run) === audit.stamp, '请先在已结束的目标版本运行独立检查。', 409);
  requireInput(audit.results.length > 0 && audit.results.every(t => t.status === 'passed') && audit.probes.every(p => p.detected),
    '固定回归项前，请确认所选额外规则和反向检查全部通过。', 409);
  const rules = audit.results.map(({ kind, path, expected }) => ({ kind, path, expected }));
  const entry = {
    id: randomUUID(), enabled: true, group: group(ledger, project), at: new Date().toISOString(),
    projectId: project.id, runId: run.id, stamp: audit.stamp, rules, suite: audit.suite, subjects: subjectList(run, rules),
  };
  ledger.pin(entry);
  return { id: entry.id, at: entry.at };
}

async function check(services, pair, policy, trigger) {
  const { run } = pair;
  const settings = { id: policy.id, runId: policy.runId, projectId: policy.projectId, trigger };
  requireInput(terminal.has(runStatus(run)), '等待该版运行结束后再执行回归。', 409);
  return auditRun(services, pair, { rules: policy.rules }, {
    settings, subjects: policy.subjects, actual: subjectList(run, policy.rules),
    valid: () => policyFor(services, pair.project)?.id === policy.id && sourceCurrent(services, policy),
  });
}

export async function baselineAction(services, pair, input) {
  if (input.op === 'pin') return pin(services, pair, input);
  dataFields(input, ['op', 'id']);
  const policy = policyFor(services, pair.project);
  requireInput(policy && policy.id === input.id, '回归基线已改变，请刷新。', 409);
  if (input.op === 'unpin') {
    services.ledger.save(policy.projectId, policy.runId, 'baseline', { enabled: false }, policy.revision);
    return { removed: true };
  }
  requireInput(input.op === 'check', '未知的基线操作。');
  requireInput(sourceCurrent(services, policy), '基线证据已改变，需重新固定规则。', 409);
  return { audit: await check(services, pair, policy, 'manual') };
}

async function checkTarget(services, pair, policy, now) {
  const { ledger } = services;
  const { project, run } = pair;
  if (identity(policy, run) || !terminal.has(runStatus(run)) || !(run.createdAt >= policy.at)) return;
  const stamp = fingerprint(run);
  const last = ledger.get(project.id, run.id, 'automatic-audit');
  const same = last.policyId === policy.id && last.stamp === stamp;
  if (same && (last.status !== 'checking' || now - Date.parse(last.at) < 180000)) return;
  const record = { policyId: policy.id, stamp, at: new Date(now).toISOString(), status: 'checking' };
  const claim = ledger.save(project.id, run.id, 'automatic-audit', record, last.revision);
  try {
    const audit = await check(services, pair, policy, 'automatic');
    ledger.save(project.id, run.id, 'automatic-audit', { ...record, auditId: audit.id, status: audit.status }, claim.revision);
  } catch {
    ledger.save(project.id, run.id, 'automatic-audit', { ...record, status: 'interrupted' }, claim.revision);
  }
}

// The application controller is the only scheduler. A policy does not launch
// generated code, verification scripts, models, or any user-installed command.
export async function pollBaselines(services, now = Date.now()) {
  const { store, ledger } = services;
  const policies = ledger.policies();
  if (!policies.length) return;
  const active = new Map(policies.filter(p => sourceCurrent(services, p)).map(p => [p.group, p]));
  for (const summary of store.list()) {
    const project = store.get(summary.id);
    const policy = active.get(group(ledger, project));
    if (!policy || ledger.get(project.id, '', 'work').archived) continue;
    for (const run of project.runs) {
      try { await checkTarget(services, { project, run }, policy, now); }
      catch (e) { if (e?.status !== 409) console.warn('[space] 本轮自动回归暂不可用。'); }
    }
  }
}
