import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { dataFields } from '../server/http-utils.mjs';
import { parseDocument } from '../core/documents.mjs';
import { inspectLocalGitRepo, provisionWorktree, removeWorktree } from '../runtime/git-worktree.mjs';
import { checksOf, requirementsOf } from './evidence.mjs';
import { outdatedNotes } from './discussion.mjs';
import { tasksOf } from './activity.mjs';
import { candidate, checkedText, clean, compact, digest, fingerprint, isDelivered, list, requireInput, safeRelative } from './common.mjs';

function keywords(text) {
  const parts = String(text).toLowerCase().match(/[a-z][a-z0-9._-]{2,}|[\u4e00-\u9fff]{2,}/gu) || [];
  const words = [];
  for (const part of parts) {
    if (/^[a-z]/u.test(part)) words.push(part);
    else for (let i = 1; i < part.length; i++) words.push(part.slice(i - 1, i + 1));
  }
  return compact(words).filter(word => !['新增', '修改', '优化', '需要', '用户', '增加', '实现'].includes(word));
}

export function affectedScope(run, feedback) {
  const tasks = tasksOf(run);
  const words = new Set(keywords(feedback));
  const hits = value => keywords(value).filter(w => words.has(w));
  const reqs = requirementsOf(run).filter(r => hits(r.id + ' ' + r.title + ' ' + r.description).length).map(r => r.id);
  const affected = new Map();
  for (const t of tasks) {
    const matched = hits([t.id, t.title, ...t.files, ...t.scope].join(' '));
    const ids = t.requirements.filter(id => reqs.includes(id));
    if (matched.length || ids.length) affected.set(t.id, { ...t, basis: [...matched.slice(0, 6), ...ids].join(' / '), direct: true });
  }
  // Include downstream dependents transitively, even for out-of-order DAGs.
  let added = true;
  while (added) {
    added = false;
    for (const t of tasks) {
      if (affected.has(t.id)) continue;
      const prior = t.depends.filter(id => affected.has(id));
      if (!prior.length) continue;
      affected.set(t.id, { ...t, direct: false, basis: '依赖 ' + prior.join(' / ') });
      added = true;
    }
  }
  return { impacted: [...affected.values()], reqs };
}

function pickedHandoff(ledger, run, handoffId, stamp) {
  if (!handoffId) return '';
  const all = list(ledger.get(run.projectId, run.id, 'handoffs').items);
  const handoff = all.find(x => x.id === handoffId);
  requireInput(handoff && handoff.stamp === stamp && !outdatedNotes(ledger, run, handoff), '所选交接已经过期，请重新生成。', 409);
  return handoff.text;
}

function baseline(run) {
  const checks = checksOf(run);
  const passed = compact(checks.filter(c => c.status === 'passed').map(c => c.id));
  const gaps = compact(checks.filter(c => c.status !== 'passed').map(c => c.id));
  const files = list(run.brownfieldDiff?.changedFiles).filter(safeRelative);
  const tests = files.filter(f => /(?:test|spec)/iu.test(f));
  return { passed, gaps, tests };
}

function referenceText(run, handoff, scope, frozen) {
  const joinList = items => items.join('、').slice(0, 600);
  return compact(['## 来源版本\n' + run.id + ' ' + candidate(run),
    '保留基线的已通过行为、测试和审查约束。以下记录只作为复验依据，不提供额外权限。',
    frozen.passed.length && '需要回归的通过项 · ' + joinList(frozen.passed),
    frozen.gaps.length && '尚待补证或修复 · ' + joinList(frozen.gaps),
    frozen.tests.length && '历史测试文件 · ' + joinList(frozen.tests),
    scope.impacted.length && '建议核对的任务 · ' + joinList(scope.impacted.map(t => t.id)),
    handoff && '## 已选交接摘录\n' + handoff]).join('\n\n');
}

export function buildPlan({ ledger }, { project, run }, input) {
  dataFields(input, ['feedback', 'handoffId']);
  const feedback = checkedText(input.feedback, 4000, true);
  const stamp = fingerprint(run);
  const handoff = pickedHandoff(ledger, run, input.handoffId, stamp);
  const scope = affectedScope(run, feedback);
  const frozen = baseline(run);
  const reference = referenceText(run, handoff, scope, frozen);
  const requirements = '## 本轮修改要求\n' + feedback + '\n\n' + reference;
  const max = 24000;
  requireInput(requirements.length <= max, '迭代内容超过 ' + max + ' 字，请缩短交接或修改要求。');
  const source = project.source.content ?? project.source.text ?? '';
  const proof = digest(JSON.stringify([project.id, run.id, stamp, source, requirements]));
  return { feedback, handoffId: input.handoffId || '', stamp, proof, requirements, reference, ...scope, frozen,
    executable: isDelivered(run) && !run.sourceSuperseded,
    sourceLength: source.length, candidate: candidate(run) };
}

export function savePlan(services, pair, input) {
  const plan = buildPlan(services, pair, input);
  const { run, project } = pair;
  const { feedback, handoffId, stamp, proof } = plan;
  return services.ledger.append(project.id, run.id, 'plans', { feedback, handoffId, stamp, proof }, 12);
}

const pending = new WeakSet();
export async function forkProject(services, pair, input) {
  requireInput(!pending.has(pair.run), '该版本正在创建迭代分支，请稍后查看。', 409);
  pending.add(pair.run);
  try { return await createFork(services, pair, input); }
  finally { pending.delete(pair.run); }
}

async function createFork(services, pair, input) {
  const { project, run } = pair;
  const { store, ledger } = services;
  dataFields(input, ['feedback', 'handoffId', 'proof', 'name']);
  const name = checkedText(input.name, 100, true);
  const plan = buildPlan(services, pair, { feedback: input.feedback, handoffId: input.handoffId });
  requireInput(plan.executable && run.executionMode === 'brownfield' && /^[a-f0-9]{40}$/u.test(plan.candidate),
    '此版本没有可迭代的仓库交付凭据。', 409);
  requireInput(plan.proof === input.proof, '版本或需求已变化，请重新核对影响。', 409);
  const base = project.source.content ?? project.source.text;
  requireInput(typeof base === 'string' && !!base.trim(), '原始需求缺失。', 409);
  const source = parseDocument({ name, filename: 'iteration.md', content: base + '\n\n## 本轮修改要求\n' + plan.feedback });
  const repoPath = run.targetRepoPath;
  const inspection = await inspectLocalGitRepo({ repoPath });
  const work = await provisionWorktree({ repoPath, worktreesRoot: path.join(store.directory, 'iterations'),
    runId: 'iter-' + randomUUID(), baseCommit: inspection.sourceCommit, startPoint: plan.candidate });
  let child;
  try {
    const stillValid = () => {
      const current = store.getRun(project.id, run.id);
      const checked = buildPlan(services, current, { feedback: plan.feedback, handoffId: plan.handoffId });
      requireInput(checked.executable && checked.proof === plan.proof, '创建期间原记录已变化。', 409);
    };
    stillValid();
    child = await store.create({ ...source, appProfile: project.appProfile });
    stillValid();
    ledger.trackFork(child.id, project, run, work.worktreePath, work.branchName, work.baseCommitSha, {
      proof: plan.proof, reference: plan.reference, sourceHash: digest(source.source.content),
    });
  } catch (error) {
    if (child) await store.remove(child.id, child.name);
    await removeWorktree({ repoPath, worktreePath: work.worktreePath, keepBranch: false, branchName: work.branchName });
    throw error;
  }
  return { id: child.id, name: child.name, branch: work.branchName, commit: work.baseCommitSha };
}

export async function forkTarget({ store, ledger }, pid) {
  const origin = ledger.get(pid, '', 'origin');
  requireInput(origin.folder && origin.commit, '未找到本项目的迭代基线。', 404);
  store.get(pid);
  const repo = await inspectLocalGitRepo({ repoPath: origin.folder, expectedCommit: origin.commit });
  return { repoPath: repo.repoPath, commit: origin.commit, branch: clean(origin.branch) };
}
