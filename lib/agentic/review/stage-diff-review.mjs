import { computeWorkerDelta } from '../coder/parallel-layer.mjs';
import { extractJsonObject } from '../llm.mjs';
import { safeTrace } from '../diagnostics.mjs';

const SYSTEM_PROMPT = [
  '你是阶段增量代码审查员（Stage Diff Reviewer），在只读隔离快照上与阶段独立 QA 并行工作。',
  '只审查本阶段新增或修改的代码是否满足本阶段目标、契约与需求，严禁把后续阶段尚未开发的功能当作阻塞缺陷。',
  '严格分级：',
  '- blockingDefects（仅限 P0）：违反本阶段需求或接口契约、数据破坏/状态机错误、事务缺失导致并发损坏、明显安全漏洞或前端入口未挂载导致功能不可用。每项必须给出存在于当前源码树中的真实文件路径 paths。',
  '- advisories（P1 建议）：代码结构、可读性、边界提示优化等非阻塞意见，将自动转交下一阶段开发参考，不中断当前流水线。',
  '如果本阶段代码已正确实现本阶段目标且无 P0 缺陷，必须返回 verdict: "pass" 与 blockingDefects: []。',
  '只返回 JSON：{"verdict":"pass"|"fail","summary":string,"blockingDefects":[{"key":string,"title":string,"detail":string,"paths":string[],"requirementIds":string[]}],"advisories":[{"title":string,"detail":string,"targetPath":string}]}',
].join('\n');

function numberLines(content, maxChars = 14_000) {
  const lines = String(content ?? '').split('\n').map((line, i) => `${i + 1}: ${line}`).join('\n');
  return lines.length > maxChars ? lines.slice(0, maxChars) + '\n... (truncated)' : lines;
}

const RECHECK_APPENDIX = [
  '',
  '【复查模式】本阶段此前已因 priorBlockingDefects 召回开发修复。请只核对原阻塞项是否已解决以及本次改动是否引入明显新 P0 回归；',
  '若原阻塞项已解决且无严重回归，必须返回 verdict: "pass" 与 blockingDefects: []，其余进一步加固或罕见边缘建议请写入 advisories 转交后续阶段与终局全量审查，严禁移动球门反复发明全新边缘假设阻塞阶段晋级。',
].join('\n');

function buildDiffPayload(ctx, job, changedFiles, priorDefects = []) {
  const { stage, base } = job;
  const stageReqSet = new Set(stage.requirementIds ?? []);
  const stageReqs = (ctx.spec?.requirements ?? []).filter(r => stageReqSet.has(r.id));
  const futureStages = (ctx.taskPlan?.stages ?? [])
    .filter(s => s.index > stage.index)
    .map(s => ({ id: s.id, goal: s.goal, requirementIds: s.requirementIds }));
  return {
    stage: { id: stage.id, goal: stage.goal, contract: stage.contract, acceptance: stage.acceptance, requirementIds: stage.requirementIds },
    stageRequirements: stageReqs,
    outOfScopeFutureStages: futureStages,
    ...(priorDefects.length ? { priorBlockingDefects: priorDefects } : {}),
    changedFiles: changedFiles.map(f => ({ path: f.path, content: numberLines(f.content) })),
    allSnapshotPaths: (base.files ?? []).map(f => f.path),
  };
}

function stageAllowedPaths(ctx, job, changedFiles) {
  const taskIds = new Set(job.stage.taskIds ?? []);
  const planned = (ctx.taskPlan?.tasks ?? []).filter(t => taskIds.has(t.id)).flatMap(t => t.writePaths ?? []);
  return new Set([...planned, ...changedFiles.map(f => f.path)]);
}

function normalizeBlockingDefect(raw, snapshotPaths, stagePaths, stageReqSet) {
  if (!raw || typeof raw !== 'object') return null;
  const title = String(raw.title || '').trim();
  const detail = String(raw.detail || '').trim();
  if (!title || !detail) return null;
  const rawPaths = Array.isArray(raw.paths) ? raw.paths.map(p => String(p || '').trim()).filter(Boolean) : [];
  const verifiedPaths = rawPaths.filter(p => snapshotPaths.has(p) && stagePaths.has(p));
  const rawReqs = Array.isArray(raw.requirementIds) ? raw.requirementIds.map(r => String(r || '').trim()).filter(Boolean) : [];
  const outOfScopeReq = rawReqs.length > 0 && rawReqs.every(r => !stageReqSet.has(r));
  if (!verifiedPaths.length || outOfScopeReq) {
    return { downgraded: true, title, detail, targetPath: rawPaths[0] || '' };
  }
  const reqIds = rawReqs.filter(r => stageReqSet.has(r));
  return {
    downgraded: false,
    key: String(raw.key || 'stage_diff_defect').trim().slice(0, 64),
    title: title.slice(0, 160),
    detail: detail.slice(0, 600),
    paths: verifiedPaths,
    requirementIds: reqIds.length ? reqIds : [...stageReqSet],
  };
}

function normalizeAdvisories(rawAdvisories, downgraded) {
  const fromModel = (Array.isArray(rawAdvisories) ? rawAdvisories : [])
    .filter(item => item && typeof item === 'object' && String(item.title || item.detail || '').trim())
    .map(item => ({
      title: String(item.title || '审查建议').trim().slice(0, 120),
      detail: String(item.detail || item.title || '').trim().slice(0, 400),
      targetPath: String(item.targetPath || '').trim().slice(0, 200),
    }));
  const fromDowngraded = downgraded.map(item => ({
    title: `[降级观察] ${item.title}`.slice(0, 120),
    detail: item.detail.slice(0, 400),
    targetPath: item.targetPath.slice(0, 200),
  }));
  return [...fromModel, ...fromDowngraded].slice(0, 8);
}

function classifyDiffFindings(parsed, ctx, job, changedFiles) {
  const snapshotPaths = new Set((job.base.files ?? []).map(f => f.path));
  const stagePaths = stageAllowedPaths(ctx, job, changedFiles);
  const stageReqSet = new Set(job.stage.requirementIds ?? []);
  const verified = [];
  const downgraded = [];
  for (const raw of Array.isArray(parsed?.blockingDefects) ? parsed.blockingDefects : []) {
    const item = normalizeBlockingDefect(raw, snapshotPaths, stagePaths, stageReqSet);
    if (!item) continue;
    if (item.downgraded) downgraded.push(item);
    else verified.push(item);
  }
  const advisories = normalizeAdvisories(parsed?.advisories, downgraded);
  return { verified, advisories };
}

function buildDiffReviewCheck(stageId, ok, summary, advisoriesCount, blockingCount) {
  const detail = ok
    ? (summary || `增量审查通过（非阻塞建议 ${advisoriesCount} 项）`)
    : `检出 ${blockingCount} 项本阶段 P0 代码缺陷：${summary}`;
  return { name: `${stageId} 阶段增量代码审查`, passed: ok, stage: stageId, detail: detail.slice(0, 400) };
}

async function invokeDiffReviewer(ctx, llm, job, messages, purpose) {
  try {
    const response = await llm.chat({
      signal: job.signal, role: 'review', purpose, jsonMode: true, maxOutputTokens: 4096, messages,
    });
    ctx.tracer?.recordPrompt?.('review', {
      role: 'review', purpose, model: response.receipt?.model, messages,
      responsePreview: response.content, durationMs: response.receipt?.durationMs,
      inputTokens: response.receipt?.inputTokens, outputTokens: response.receipt?.outputTokens,
    });
    return response;
  } catch (err) {
    if (job.signal?.aborted) throw err;
    ctx.tracer?.log?.('coding', 'warn', purpose, `${job.stage.id} 阶段增量审查跳过（留待终局全量审查）：${safeTrace(err?.message || err)}`);
    return null;
  }
}

function buildDiffOutcome(job, changedFiles, parsed, verified, advisories) {
  const summary = String(parsed.summary || '').trim().slice(0, 400);
  const ok = verified.length === 0;
  const diffReview = {
    stageId: job.stage.id, commit: job.base.commit, digest: job.base.digest,
    verdict: ok ? 'pass' : 'fail', summary, blockingCount: verified.length,
    advisories, reviewedPaths: changedFiles.map(f => f.path),
  };
  const check = buildDiffReviewCheck(job.stage.id, ok, summary, advisories.length, verified.length);
  if (ok) return { ok: true, check, diffReview };
  const error = `${job.stage.id} 阶段增量审查检出代码缺陷：` + verified.map(d => `[${d.key}] ${d.title} (${d.paths.join(', ')}) — ${d.detail}`).join('；');
  return {
    ok: false, check, diffReview, error: error.slice(0, 1200),
    issue: {
      kind: 'business',
      paths: [...new Set(verified.flatMap(d => d.paths))],
      requirementIds: [...new Set(verified.flatMap(d => d.requirementIds))],
    },
  };
}

function applyRecheckGuard(verified, advisories, prior) {
  if (!prior || prior.blockingRounds < 1 || !verified.length) return { verified, advisories };
  const priorKeys = new Set((prior.lastDefects ?? []).map(d => d.key));
  const kept = [];
  const deferred = [];
  for (const item of verified) {
    if (prior.blockingRounds < 2 && priorKeys.has(item.key)) kept.push(item);
    else deferred.push({ title: `[转交终审] ${item.title}`.slice(0, 120), detail: item.detail.slice(0, 400), targetPath: item.paths[0] || '' });
  }
  return { verified: kept, advisories: [...advisories, ...deferred].slice(0, 8) };
}

function recordStageDiffHistory(ctx, stageId, commit, verified) {
  if (!ctx.stageDiffHistory) ctx.stageDiffHistory = new Map();
  const prev = ctx.stageDiffHistory.get(stageId) ?? { blockingRounds: 0, lastCommit: null, lastDefects: [] };
  if (verified.length > 0) {
    ctx.stageDiffHistory.set(stageId, {
      blockingRounds: prev.blockingRounds + 1,
      lastCommit: commit,
      lastDefects: verified.map(d => ({ key: d.key, title: d.title, paths: d.paths })),
    });
  }
}

function buildStageDiffMessages(ctx, job, changedFiles, prior, isRecheck) {
  return [
    { role: 'system', content: isRecheck ? SYSTEM_PROMPT + RECHECK_APPENDIX : SYSTEM_PROMPT },
    { role: 'user', content: JSON.stringify(buildDiffPayload(ctx, job, changedFiles, isRecheck ? prior.lastDefects : [])) },
  ];
}

/**
 * Run a scoped read-only diff review on a frozen stage snapshot in parallel
 * with stage QA. Only verified P0 defects within the current stage scope block
 * promotion; P1 advisories are forwarded to the next stage's handoff notes.
 */
export async function reviewStageDiff(ctx, job, options) {
  const llm = options.reviewer?.(job.base);
  if (!llm) return null;
  const delta = computeWorkerDelta(job.previousFiles ?? [], job.base.files ?? []);
  const changedPaths = new Set(delta.addedOrModified.map(f => f.path));
  const changedFiles = (job.base.files ?? []).filter(f => changedPaths.has(f.path));
  if (!changedFiles.length) return null;

  const prior = ctx.stageDiffHistory?.get(job.stage.id);
  const isRecheck = Boolean(prior && prior.blockingRounds > 0 && prior.lastCommit !== job.base.commit);
  const messages = buildStageDiffMessages(ctx, job, changedFiles, prior, isRecheck);
  const response = await invokeDiffReviewer(ctx, llm, job, messages, `stage_diff_review_${job.stage.id}`);
  if (!response) return null;
  let parsed;
  try { parsed = extractJsonObject(response.content) ?? {}; } catch { return null; }
  const classified = classifyDiffFindings(parsed, ctx, job, changedFiles);
  const { verified, advisories } = isRecheck
    ? applyRecheckGuard(classified.verified, classified.advisories, prior)
    : classified;
  recordStageDiffHistory(ctx, job.stage.id, job.base.commit, verified);
  return buildDiffOutcome(job, changedFiles, parsed, verified, advisories);
}
