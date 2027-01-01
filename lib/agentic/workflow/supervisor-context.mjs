/* eslint-disable complexity */
import { buildRunFactLedger, filterRunFacts } from '../fact-store.mjs';
import { focusAssignment } from '../prompts/focus.mjs';

const DEFAULT_MAX_FACTS = 16;
const DEFAULT_MAX_CHARS = 6000;
const KIND_PRIORITY = Object.freeze({
  gate: 100, defect: 90, verification: 85, review: 80, task: 70,
  version: 65, contract: 60, requirement: 50, test_case: 45, prd_item: 40, source_clause: 35,
});

const clip = (value, max) => String(value ?? '').slice(0, max);

function normalizeSelectorValues(value, max = 12) {
  const values = Array.isArray(value) ? value : (value === undefined || value === null ? [] : [value]);
  return [...new Set(values.flat(Infinity)
    .flatMap(item => typeof item === 'string' ? [item] : (item && typeof item === 'object'
      ? [item.id, item.factId, item.testId, item.path, item.file, item.name]
      : []))
    .map(item => String(item ?? '').trim())
    .filter(Boolean)
    .map(item => clip(item, 180)))].slice(0, max);
}

function failureSelectorTerms(failure) {
  const source = failure && typeof failure === 'object' ? failure : { detail: failure };
  return normalizeSelectorValues([
    source.key, source.id, source.bugId, source.failureClass, source.category,
    source.title, source.symptom, source.detail, source.message, source.rootCause,
  ], 10);
}

function normalizeFactSelectors(options = {}) {
  const failure = options.failure ?? options.failureContext ?? null;
  const failureTerms = normalizeSelectorValues([
    ...failureSelectorTerms(failure), ...(options.failureTerms || []),
  ], 10);
  const files = normalizeSelectorValues([
    options.files, options.file, failure?.file, failure?.path, failure?.files,
    failure?.changedFiles, failure?.paths,
  ], 12);
  const tests = normalizeSelectorValues([
    options.testIds, options.tests, options.testId,
    failure?.testId, failure?.testIds, failure?.testCaseId, failure?.testCases,
  ], 200);
  const taskIds = normalizeSelectorValues([
    options.taskIds, options.taskId, failure?.taskId, failure?.taskIds,
  ], 12);
  return { failureTerms, files, tests, taskIds };
}

function factObservedAt(fact) {
  const payload = fact?.payload || {};
  return fact?.updatedAt || fact?.updated_at || fact?.observedAt || fact?.observed_at
    || payload.updatedAt || payload.updated_at || payload.observedAt || payload.observed_at
    || payload.timestamp || null;
}

function factCommit(fact) {
  const payload = fact?.payload || {};
  return fact?.gitCommit || payload.candidateCommit || payload.headCommit || payload.commitSha
    || fact?.links?._gitCommit || null;
}

function factFreshness(fact, activeCommit) {
  const observedAt = factObservedAt(fact);
  const timestamp = observedAt ? Date.parse(observedAt) : NaN;
  const commit = factCommit(fact);
  const commitMatch = activeCommit && commit ? commit === activeCommit : null;
  let state = 'unknown';
  if (String(fact?.status || 'active') !== 'active') state = 'inactive';
  else if (commitMatch === false) state = 'stale_version';
  else if (Number.isFinite(timestamp)) state = (Date.now() - timestamp) <= 86_400_000 ? 'fresh' : 'aged';
  else if (commitMatch === true) state = 'version_bound';
  return {
    state,
    updated_at: Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null,
    age_ms: Number.isFinite(timestamp) ? Math.max(0, Date.now() - timestamp) : null,
    commit_match: commitMatch,
  };
}

function normalizeSupersedes(value) {
  if (Array.isArray(value)) return value.map(v => String(v || '').trim()).filter(Boolean);
  if (typeof value === 'string' && value.trim()) return [value.trim()];
  return [];
}

function summarizeFactPayload(fact) {
  const p = fact?.payload || {};
  const parts = [
    p.summary, p.title, p.detail, p.symptom, p.text, p.requirement, p.scenario,
    p.verdict ? `verdict=${p.verdict}` : '',
    p.status ? `status=${p.status}` : '',
  ].filter(v => typeof v === 'string' && v.trim());
  return parts.length ? clip(parts.join(' · '), 240) : clip(JSON.stringify(p), 240);
}

function factSourceRef(fact) {
  const f = fact && typeof fact === 'object' ? fact : {};
  const payload = f.payload || {};
  const commit = f.gitCommit || payload.candidateCommit || null;
  if (f.source && typeof f.source === 'object') {
    return { ...f.source, ...(f.source.commit ? {} : (commit ? { commit } : {})) };
  }
  const filePath = payload.path || payload.file;
  if (filePath) return { kind: 'file', path: filePath, commit };
  if (payload.artifact) return { kind: 'artifact', name: payload.artifact, commit };
  return { kind: f.kind || 'fact', factId: f.factId || null, commit };
}

function formatCheckLabel(item) {
  if (typeof item === 'string') return clip(item, 160);
  const raw = item?.detail || item?.id || item?.title || JSON.stringify(item);
  return clip(raw, 160);
}

function unresolvedChecksFromFact(fact) {
  const payload = fact?.payload || {};
  const checks = fact?.unresolvedChecks ?? payload.unresolvedChecks ?? payload.failedChecks ?? [];
  return Array.isArray(checks) ? checks.slice(0, 8).map(formatCheckLabel) : [];
}

function projectFactItem(fact, fallbackCommit) {
  const payload = fact.payload || {};
  const links = fact.links || {};
  return {
    fact_id: String(fact.factId || ''),
    kind: String(fact.kind || 'fact'),
    task_id: fact.taskId ?? payload.taskId ?? links.taskIds?.[0] ?? null,
    git_version: fact.gitCommit || payload.candidateCommit || fact.versionHash || fallbackCommit || null,
    status: String(fact.status || 'active'),
    summary: summarizeFactPayload(fact),
    source: factSourceRef(fact),
    freshness: factFreshness(fact, fallbackCommit),
    unresolved_checks: unresolvedChecksFromFact(fact),
  };
}

function factSelectorRelevance(fact, selectors) {
  const raw = JSON.stringify([fact.factId,fact.taskId,fact.source,fact.links,fact.payload]).toLowerCase();
  const hits = [];
  let score = 0;
  const addMatches = (kind, values, weight) => {
    for (const value of values || []) {
      const term = String(value || '').trim().toLowerCase();
      if (!term || !raw.includes(term)) continue;
      hits.push(`${kind}:${value}`);
      score += weight;
    }
  };
  const taskId = String(fact?.taskId || fact?.payload?.taskId || '').trim();
  if (taskId && selectors.taskIds.some(value => String(value).trim() === taskId)) score += 260;
  for (const id of selectors.taskIds) {
    if (raw.includes(JSON.stringify(id).toLowerCase())) {
      hits.push('task:'+id);
      score+=160;
    }
  }
  addMatches('file', selectors.files, 140);
  for (const id of selectors.tests) {
    if (fact.factId === id) {
      hits.push('test:'+id);
      score += 10000;
    } else if (raw.includes(JSON.stringify(id).toLowerCase())) {
      hits.push('test:'+id);
      score += 140;
    }
  }
  if (selectors.failureTerms.includes(fact.factId)) score += 10000;
  addMatches('failure', selectors.failureTerms, 90);
  return { score, hits: [...new Set(hits)].slice(0, 16) };
}

function mergeFactSources(persistedFacts, liveFacts, supervisorFacts) {
  const merged = new Map();
  for (const row of [...persistedFacts, ...liveFacts, ...supervisorFacts]) {
    if (!row?.factId || !row?.kind) continue;
    merged.set(`${row.kind}:${row.factId}`, row);
  }
  return [...merged.values()];
}

function resolveCtxRunId(ctx, override = null) {
  return override ?? ctx?.runId ?? ctx?.run?.id ?? null;
}

function resolveCtxCommit(ctx, override = null) {
  const state = ctx?.state || {};
  return override ?? state.brownfield?.headCommitSha ?? ctx?.graph?.sourceCommit ?? null;
}

function ledgerDeliveryPayload(activeCommit, bf) {
  const treeSha = bf.testResult?.treeSha || null;
  if (!activeCommit && !treeSha) return null;
  return { candidateCommit: activeCommit, sourceHash: treeSha };
}

function ledgerBugTracker(state) {
  return state.review?.bugTracker ?? state.bugTracker ?? null;
}

function ledgerTaskPlan(state) {
  if (state.taskPlan) return state.taskPlan;
  return state.team ? { tasks: state.team.tasks } : null;
}

function buildLiveLedger(ctx, commit) {
  const safeCtx = ctx || {};
  const state = safeCtx.state || {};
  const bf = state.brownfield || {};
  const activeCommit = resolveCtxCommit(safeCtx, commit);
  const designReview = state.designReview || {};
  return buildRunFactLedger({
    projectId: safeCtx.projectId ?? null,
    runId: resolveCtxRunId(safeCtx),
    gitCommit: activeCommit,
    requirements: safeCtx.requirements || '',
    meeting: state.meeting,
    spec: state.spec,
    requirementCoverage: state.requirementCoverage,
    taskPlan: ledgerTaskPlan(state),
    testPlan: designReview.testPlan,
    bugTracker: ledgerBugTracker(state),
    delivery: ledgerDeliveryPayload(activeCommit, bf),
    supervisorFacts: state.supervisorFacts,
  });
}

const firstPresent = (...values) => values.find(v => v !== undefined && v !== null) ?? null;

function hydrateSqliteFactRow(row, runId) {
  const links = row && typeof row.links === 'object' && row.links ? row.links : {};
  const payload = row && typeof row.payload === 'object' && row.payload ? row.payload : {};
  const gitCommit = firstPresent(row.gitCommit, payload.candidateCommit, payload.headCommit, payload.commitSha, links._gitCommit);
  const taskId = firstPresent(row.taskId, payload.taskId, links._taskId, Array.isArray(links.taskIds) ? links.taskIds[0] : null);
  const status = String(firstPresent(row.status, links._status, 'active'));
  const supersedes = normalizeSupersedes(firstPresent(row.supersedes, links._supersedes));
  return { ...row, runId, gitCommit, taskId, status, ...(supersedes.length ? { supersedes } : {}) };
}

function loadSqliteRunFacts(ctx) {
  const store = ctx?.store ?? ctx?.engine?.store;
  const runId = resolveCtxRunId(ctx);
  if (typeof store?.queryRunFacts !== 'function' || !ctx?.projectId || !runId) return [];
  try {
    // A storage page is not a relevance cutoff. Later pages can also retire
    // earlier facts, so apply lifecycle filtering after collecting them.
    const all = [];
    for (;;) {
      const rows = store.queryRunFacts({projectId:ctx.projectId,runId,limit:500,offset:all.length});
      if (!Array.isArray(rows) || !rows.length) break;
      const last = all.at(-1);
      if (last && last.kind === rows.at(-1).kind && last.factId === rows.at(-1).factId) break;
      all.push(...rows.map(row=>hydrateSqliteFactRow(row,runId)));
      if (rows.length < 500) break;
    }
    return all;
  } catch {
    return [];
  }
}

function markSupersededFacts(list, factInput, supersedes) {
  for (const existing of list) {
    const sameIdentity = existing.factId === factInput.factId && existing.kind === factInput.kind;
    if (supersedes.includes(existing.factId) || sameIdentity) {
      existing.status = 'superseded';
      existing.supersededBy = factInput.factId;
    }
  }
}

function buildSupervisorFactRecord(ctx, factInput, supersedes) {
  return {
    kind: String(factInput.kind),
    factId: String(factInput.factId),
    runId: factInput.runId ?? resolveCtxRunId(ctx),
    taskId: factInput.taskId ?? null,
    gitCommit: factInput.gitCommit ?? resolveCtxCommit(ctx),
    versionHash: String(factInput.versionHash || ''),
    status: String(factInput.status || 'active'),
    supersedes,
    source: factInput.source ?? null,
    unresolvedChecks: Array.isArray(factInput.unresolvedChecks) ? factInput.unresolvedChecks : [],
    links: factInput.links ?? {},
    payload: factInput.payload ?? {},
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Append or replace a supervisor/gate/verification fact into `ctx.state.supervisorFacts`
 * with explicit `active`/`supersedes` lifecycle tracking.
 */
export function upsertSupervisorFact(ctx, factInput) {
  if (!ctx?.state || !factInput?.factId || !factInput?.kind) return null;
  const list = (ctx.state.supervisorFacts ??= []);
  const selfId = String(factInput.factId);
  const supersedes = normalizeSupersedes(factInput.supersedes).filter(id => id !== selfId);
  markSupersededFacts(list, factInput, supersedes);
  const entry = buildSupervisorFactRecord(ctx, factInput, supersedes);
  list.push(entry);
  if (list.length > 200) list.splice(0, list.length - 200);
  return entry;
}

/**
 * Query authoritative facts filtered by current run, task, git commit/version,
 * and active/supersedes lifecycle using the real `queryRunFacts` interface.
 */
export function resolveAuthoritativeFacts(ctx, options = {}) {
  const runId = resolveCtxRunId(ctx, options.runId);
  const commit = resolveCtxCommit(ctx, options.commit);
  const persisted = loadSqliteRunFacts(ctx);
  const live = buildLiveLedger(ctx, commit);
  const supervisorFacts = Array.isArray(ctx?.state?.supervisorFacts) ? ctx.state.supervisorFacts : [];
  const inScope = rows => rows.filter(row=>options.strictRunFilter === false || !row.runId || !runId || row.runId === runId);
  const combined = mergeFactSources(persisted, inScope(live.facts), inScope(supervisorFacts));
  const baseQuery = {
    kinds: options.kinds,
    ids: options.ids,
    reqIds: options.reqIds,
    runId: options.strictRunFilter === false ? undefined : runId,
    taskId: options.taskId || undefined,
    gitCommit: options.requireCommitMatch ? commit : undefined,
    activeOnly: options.includeSuperseded !== true,
    search: options.search,
  };
  const selectors = normalizeFactSelectors(options);
  const relevant = Object.values(selectors).some(terms=>terms.length);
  const selected = filterRunFacts(combined,baseQuery);
  const limit = Number.isInteger(options.limit) && options.limit > 0 ? Math.min(200, options.limit) : 40;
  const ranked = relevant ? selected.map(fact=>({fact,...factSelectorRelevance(fact,selectors)}))
    .filter(row=>row.score > 0).sort((a,b)=>b.score-a.score).map(row=>row.fact) : selected;
  const matched = options.allMatches ? ranked : ranked.slice(0, limit);
  return {
    runId,
    commit,
    totalAvailable: combined.length,
    totalMatched: ranked.length,
    facts: matched,
    status: matched.length > 0 ? 'grounded' : 'missing_evidence',
    selectors,
  };
}

function selectFocusTasks(state, taskIds) {
  const all = state.team?.tasks || state.directorCards || state.taskPlan?.tasks || [];
  return taskIds?.length ? all.filter(t => taskIds.includes(t.id)) : all.slice(0, 8);
}

function buildPrdFocusBaseline(state) {
  if (!state.meeting?.prd) return null;
  return {
    hash: state.meeting.prdHash || null,
    decisions: state.decisions?.slice?.(-6),
    outOfScope: state.meeting.prd.outOfScope,
  };
}

function focusTaskPlanAndFeedback(state, selectedTasks) {
  const taskPlan = selectedTasks.length ? { architecture: state.taskPlan?.architecture, tasks: selectedTasks } : null;
  const feedback = state.review ? { blockingIssues: (state.review.blockingCodeDefects || []).slice(0, 6) } : null;
  return { taskPlan, feedback };
}

function buildFocusedProjection(ctx, taskIds) {
  const state = ctx?.state || {};
  const selectedTasks = selectFocusTasks(state, taskIds);
  const testPlan = state.designReview?.testPlan || null;
  if (!state.spec && !selectedTasks.length && !testPlan) return null;
  const reqIds = new Set(selectedTasks.flatMap(t => (Array.isArray(t.requirementIds) ? t.requirementIds : [])));
  const { taskPlan, feedback } = focusTaskPlanAndFeedback(state, selectedTasks);
  const focused = focusAssignment({
    spec: state.spec || null,
    taskPlan,
    assignedReqIds: reqIds.size ? reqIds : null,
    requirementsBaseline: buildPrdFocusBaseline(state),
    testPlan,
    feedback,
  });
  return {
    spec_index: typeof focused.spec === 'string' ? clip(focused.spec, 1200) : null,
    tasks: (focused.taskPlan?.tasks || []).slice(0, 8),
    acceptance_cases: (focused.testPlan?.testMatrix || []).slice(0, 6),
  };
}

function appendTestResultCheck(checks, tr, commit) {
  if (!tr || tr.ok !== false) return;
  if (tr.worktreeDirty || tr.actualExecuted===false || tr.errorCode==='worktree_head_changed_during_test') return;
  if (tr.commitSha && tr.commitSha === commit) checks.push(`repo_test failed (exit=${tr.exitCode ?? 1})`);
}

function appendStateFailureChecks(checks, state, commit) {
  const bf = state.brownfield || {};
  appendTestResultCheck(checks, bf.testResult, commit);
  const blockers = bf.runtimeProof?.status === 'failed' ? (bf.runtimeProof.blockers || []) : [];
  for (const blocker of blockers.slice(0, 4)) checks.push(`runtime_proof: ${clip(blocker, 140)}`);
  const defects = state.review?.candidateCommit===commit ? state.review?.blockingCodeDefects || [] : [];
  for (const defect of defects.slice(0, 4)) checks.push(`review_defect: ${clip(defect.title || defect.detail, 140)}`);
}

function collectBundleUnresolvedChecks(ctx, projectedFacts, commit) {
  const checks = [];
  appendStateFailureChecks(checks, ctx?.state || {}, commit);
  for (const fact of projectedFacts) {
    for (const item of fact.unresolved_checks) checks.push(`[${fact.fact_id}] ${item}`);
  }
  return [...new Set(checks)].slice(0, 16);
}

function sortAndTrimFacts(projected, maxFacts, maxChars) {
  const sorted = [...projected].sort((a, b) => {
    const relevance = (Number(b.relevance_score) || 0) - (Number(a.relevance_score) || 0);
    if (relevance) return relevance;
    return (KIND_PRIORITY[b.kind] || 10) - (KIND_PRIORITY[a.kind] || 10);
  });
  const kept = [];
  let truncated = sorted.length > maxFacts;
  let usedChars = 0;
  for (const item of sorted.slice(0, maxFacts)) {
    const serialized = JSON.stringify(item);
    if (kept.length > 0 && usedChars + serialized.length > maxChars) {
      truncated = true;
      break;
    }
    kept.push(item);
    usedChars += serialized.length;
  }
  return { kept, truncated };
}

function collectSourceRefs(facts) {
  return [...new Map(facts.map(f => [JSON.stringify(f.source), f.source])).values()].slice(0, 16);
}

function measureBundle(bundle, maxFacts, maxChars) {
  bundle.budget = {
    max_facts: maxFacts,
    max_chars: maxChars,
    fact_count: bundle.facts.length,
    serialized_chars: 0,
  };
  let len = JSON.stringify(bundle).length;
  bundle.budget.serialized_chars = len;
  len = JSON.stringify(bundle).length;
  bundle.budget.serialized_chars = len;
  return len;
}

function clipSingleEntries(bundle, maxFacts, maxChars) {
  if (measureBundle(bundle, maxFacts, maxChars) <= maxChars) return;
  if (bundle.unresolved_checks.length) {
    bundle.unresolved_checks[0] = clip(bundle.unresolved_checks[0], 72);
    bundle.truncated = true;
  }
  if (measureBundle(bundle, maxFacts, maxChars) > maxChars && bundle.facts.length) {
    bundle.facts[0] = { ...bundle.facts[0], summary: clip(bundle.facts[0].summary, 72) };
    bundle.truncated = true;
  }
  if (measureBundle(bundle, maxFacts, maxChars) > maxChars) {
    bundle.summary = clip(bundle.summary, 64);
    bundle.truncated = true;
  }
}

function trimOverflowSections(bundle, maxFacts, maxChars) {
  if (measureBundle(bundle, maxFacts, maxChars) > maxChars && bundle.focused_assignment) {
    delete bundle.focused_assignment;
    bundle.truncated = true;
  }
  if (measureBundle(bundle, maxFacts, maxChars) > maxChars && bundle.retrieval) {
    // The per-fact source/freshness fields remain mandatory. The retrieval
    // audit envelope is dropped only when an unusually small caller budget
    // leaves no room for it.
    delete bundle.retrieval;
    bundle.truncated = true;
  }
  while (measureBundle(bundle, maxFacts, maxChars) > maxChars && bundle.unresolved_checks.length > 0) {
    bundle.unresolved_checks.pop();
    bundle.truncated = true;
  }
  while (measureBundle(bundle, maxFacts, maxChars) > maxChars && bundle.source_refs.length > 0) {
    bundle.source_refs.pop();
    bundle.truncated = true;
  }
  clipSingleEntries(bundle, maxFacts, maxChars);
}

function fitBundleToCharBudget(bundle, maxFacts, maxChars) {
  if (measureBundle(bundle, maxFacts, maxChars) > maxChars && bundle.focused_assignment) {
    bundle.focused_assignment = {
      task_ids: (bundle.focused_assignment.tasks || []).map(task=>task.id).filter(Boolean),
      test_ids: (bundle.focused_assignment.acceptance_cases || []).map(row=>row.id).filter(Boolean),
    };
    bundle.truncated = true;
  }
  if (measureBundle(bundle,maxFacts,maxChars)>maxChars) delete bundle.focused_assignment;
  while (measureBundle(bundle, maxFacts, maxChars) > maxChars && bundle.facts.length > 1) {
    bundle.facts.pop();
    bundle.fact_ids = bundle.facts.map(f => f.fact_id);
    bundle.source_refs = collectSourceRefs(bundle.facts);
    bundle.summary = bundleSummaryLine(bundle.facts.length,bundle.unresolved_checks.length);
    bundle.truncated = true;
  }
  trimOverflowSections(bundle, maxFacts, maxChars);
  if (measureBundle(bundle, maxFacts, maxChars) > maxChars) {
    // The budget is a hard wire-format limit. Keep the status and provenance
    // marker, then progressively remove optional sections instead of returning
    // an over-budget context that the next model call cannot safely consume.
    const compact = {
      version: bundle.version,
      run_id: bundle.run_id,
      task_id: bundle.task_id,
      status: 'missing_evidence',
      missing_evidence_reasons: ['context_budget_too_small'],
      summary: '证据超出当前消息空间，请按编号查证。',
      facts: [],
      fact_ids: [],
      unresolved_checks: [],
      source_refs: [],
      truncated: true,
      budget: { max_facts: maxFacts, max_chars: maxChars, fact_count: 0, serialized_chars: 0 },
    };
    for (const key of ['source_refs', 'unresolved_checks', 'missing_evidence_reasons', 'summary', 'task_id', 'run_id']) {
      let length = 0;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        compact.budget.serialized_chars = length;
        const next = JSON.stringify(compact).length;
        if (next === length) break;
        length = next;
      }
      if (length <= maxChars) break;
      delete compact[key];
    }
    bundle = compact;
  }
  bundle.budget.serialized_chars = measureBundle(bundle, maxFacts, maxChars);
  if (bundle.budget.serialized_chars > maxChars) {
    // Preserve the hard cap even for unusually small caller budgets.
    delete bundle.budget;
    bundle.serialized_chars = maxChars;
    while (JSON.stringify(bundle).length > maxChars) {
      if (bundle.summary) bundle.summary = clip(bundle.summary, Math.max(0, bundle.summary.length - 16));
      else delete bundle.serialized_chars;
      if (JSON.stringify(bundle).length <= maxChars) break;
      if (bundle.missing_evidence_reasons?.length) bundle.missing_evidence_reasons.pop();
      else break;
    }
    bundle.budget = { max_facts: maxFacts, max_chars: maxChars, fact_count: 0, serialized_chars: JSON.stringify(bundle).length };
  }
  return bundle;
}

function resolveMissingEvidenceReasons(factCount, commit) {
  const reasons = [];
  if (!factCount) reasons.push('no_authoritative_facts_for_scope');
  if (!commit) reasons.push('missing_git_commit_binding');
  return reasons;
}

function buildBundleGitVersion(ctx, commit) {
  const bf = ctx?.state?.brownfield || {};
  return {
    commit,
    base_commit: bf.baseCommitSha ?? ctx?.graph?.sourceCommit ?? null,
    tree_sha: bf.testResult?.treeSha ?? null,
  };
}

function bundleSummaryLine(keptCount, unresolvedCount) {
  return keptCount
    ? clip(`已检索 ${keptCount} 条权威事实（未解决检查项 ${unresolvedCount} 项）`, 240)
    : '未找到匹配当前运行/任务/版本的权威事实，返回缺证据状态。';
}

/**
 * Construct a minimal, bounded ContextBundle for Supervisor decisions.
 * Uses fact_id, task_id, git_version, summary, status, source references, and
 * unresolved_checks — avoiding unbounded raw logs or global history in prompts.
 */
export function buildSupervisorContextBundle(ctx, options = {}) {
  const maxFacts = Math.max(1, Math.min(40, Number(options.maxFacts) || DEFAULT_MAX_FACTS));
  const maxChars = Math.max(800, Math.min(20_000, Number(options.maxChars) || DEFAULT_MAX_CHARS));
  const commit = resolveCtxCommit(ctx, options.commit ?? options.revision?.commit);
  const selectors = normalizeFactSelectors(options);
  const taskIds = [...new Set([
    ...(Array.isArray(options.taskIds) ? options.taskIds.filter(Boolean) : []),
    ...selectors.taskIds,
  ])].slice(0, 12);
  const primaryTaskId = options.taskId ?? taskIds[0] ?? null;

  const resolved = resolveAuthoritativeFacts(ctx, {
    runId: options.runId,
    taskId: options.taskId,
    commit,
    kinds: options.kinds,
    ids: options.ids,
    requireCommitMatch: options.requireCommitMatch === true,
    includeSuperseded: false,
    failure: options.failure,
    failureTerms: options.failureTerms,
    files: options.files,
    file: options.file,
    testIds: options.testIds,
    tests: options.tests,
    testId: options.testId,
    taskIds,
    limit: 200,
  });

  const projected = resolved.facts.map(fact => {
    const relevance = factSelectorRelevance(fact, resolved.selectors);
    return {
      ...projectFactItem(fact, commit),
      relevance_score: relevance.score,
      selector_hits: relevance.hits,
    };
  });
  const { kept, truncated } = sortAndTrimFacts(projected, maxFacts, Math.floor(maxChars * 0.65));
  const unresolvedChecks = collectBundleUnresolvedChecks(ctx, kept, commit);
  const missingReasons = resolveMissingEvidenceReasons(kept.length, commit);
  const focused = buildFocusedProjection(ctx, taskIds);
  const sourceRefs = [...new Map(kept.map(f => [JSON.stringify(f.source), f.source])).values()].slice(0, 16);

  const bundle = {
    version: 1,
    run_id: resolved.runId,
    task_id: primaryTaskId,
    task_ids: taskIds,
    git_version: buildBundleGitVersion(ctx, commit),
    status: missingReasons.length ? 'missing_evidence' : 'grounded',
    missing_evidence_reasons: missingReasons,
    summary: bundleSummaryLine(kept.length, unresolvedChecks.length),
    facts: kept,
    fact_ids: kept.map(f => f.fact_id),
    unresolved_checks: unresolvedChecks,
    source_refs: sourceRefs,
    retrieval: {
      source: 'project-fact-ledger',
      run_id: resolved.runId,
      task_ids: taskIds,
      failure_terms: resolved.selectors.failureTerms,
      file_paths: resolved.selectors.files,
      test_ids: resolved.selectors.tests,
      freshness_policy: options.requireCommitMatch === true ? 'active+commit-bound' : 'active',
      selected_at: new Date().toISOString(),
    },
    ...(focused ? { focused_assignment: focused } : {}),
    truncated,
  };
  return fitBundleToCharBudget(bundle, maxFacts, maxChars);
}
