import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { GIT_COMMIT_SHA_RE } from '../../core/contracts.mjs';
import { validateBrownfieldTestEvidence } from './brownfield-verification.mjs';
import { classifyFailure } from './failure-policy.mjs';
import { isNodeEnabledInGraph } from './node-registry.mjs';
import { upsertSupervisorFact } from './supervisor-context.mjs';
import { isCurrentWindowsPlayer, shouldDeferWindowsDelivery } from './windows-delivery.mjs';
import { frozenPaths } from './brownfield-nodes/candidate-evidence.mjs';

const COMPILER_ERROR_RE = /\berror\s+(?:CS|C|LNK)\d+\b|fatal error C\d+|SyntaxError:/u;
const SENSITIVE_PATH_RE = /(?:^|\/)(?:\.env(?:\.[^/]+)?|\.ssh|\.aws|\.git-credentials|secrets?\.json|id_rsa|id_ed25519|[^/]+\.(?:pem|key|pfx))$/iu;
const UNITY_RESTRICTED_RE = /^(?:ProjectSettings|Packages|Assets\/ExternalAssets)(?:\/|\.meta$|$)/iu;

const normPath = file => String(file || '').replaceAll('\\', '/').replace(/^\.\//u, '').trim();
const makeCheck = (id, status, detail, evidenceRef = null) => ({ id, status, detail, evidenceRef });

function checkLiveSnapshotBinding(liveSnapshot, head) {
  if (!liveSnapshot) return null;
  if (!liveSnapshot.exists || !liveSnapshot.isGitRepo) return liveSnapshot.error || '隔离工作区不可用。';
  if (liveSnapshot.dirty) return `工作区存在未提交改动：${(liveSnapshot.dirtyFiles || []).slice(0, 5).join(', ')}`;
  if (liveSnapshot.headCommitSha && liveSnapshot.headCommitSha !== head) return '工作区 HEAD 与候选提交不一致。';
  return null;
}

function checkCommitVersionBinding({ bf, testResult, liveSnapshot }) {
  const head = bf?.headCommitSha || '';
  if (!GIT_COMMIT_SHA_RE.test(head)) return makeCheck('commit_version_binding', 'failed', '候选版本缺少有效的 headCommitSha。');
  const liveErr = checkLiveSnapshotBinding(liveSnapshot, head);
  if (liveErr) return makeCheck('commit_version_binding', 'failed', liveErr);
  if (testResult?.commitSha && testResult.commitSha !== head) {
    return makeCheck('commit_version_binding', 'failed', '测试结果绑定的提交与当前候选提交不一致。');
  }
  const treeSha = testResult?.treeSha || liveSnapshot?.treeSha || null;
  return makeCheck('commit_version_binding', 'passed', `候选提交 ${head.slice(0, 10)} 绑定一致。`, { commit: head, treeSha });
}

function deferredWindowsStage(ctx, bf) {
  return shouldDeferWindowsDelivery(ctx) && !isCurrentWindowsPlayer(ctx?.state, bf?.headCommitSha, { requireReceipt: true });
}

function isFailedTestExecution(testResult) {
  const nonZeroExit = testResult.exitCode !== undefined && testResult.exitCode !== 0;
  return Boolean(testResult.timedOut || testResult.errorCode || testResult.ok !== true || nonZeroExit);
}

function hasEvidenceBindingTarget(bf, testResult, liveSnapshot) {
  return Boolean(bf?.worktreePath || liveSnapshot || testResult?.commitSha || testResult?.treeSha);
}

function basicTestResultFailure(testResult, apiEnabled) {
  if (!testResult) return apiEnabled ? '缺少同版本仓库编译与测试证明（testResult 缺失）。' : '缺少编码阶段实测结果。';
  if (testResult.skipped === true || testResult.actualExecuted === false) return '仓库测试未实际执行（skipped/synthetic），禁止进入 LLM 审查。';
  if (testResult.partialVerification || testResult.fastFilteredPrecheck) return '局部/筛选预检不能替代完整测试证明，禁止进入 LLM 审查。';
  const combinedOut = `${testResult.stderr || ''}\n${testResult.stdout || ''}`;
  if (COMPILER_ERROR_RE.test(combinedOut) && !testResult.ok) return '存在编译错误，请先修复编译后再进入审查。';
  if (isFailedTestExecution(testResult)) {
    return `仓库测试未通过（exitCode=${testResult.exitCode ?? 1}，errorCode=${testResult.errorCode || 'none'}）。`;
  }
  return null;
}

function checkCompileAndTest({ ctx, bf, testResult, liveSnapshot }) {
  const basicErr = basicTestResultFailure(testResult, isNodeEnabledInGraph(ctx?.graph, 'api_test', true));
  if (basicErr) return makeCheck('compile_and_test', 'failed', basicErr);
  if (hasEvidenceBindingTarget(bf, testResult, liveSnapshot)) {
    const validation = validateBrownfieldTestEvidence(testResult, {
      run: ctx?.run,
      bf,
      liveSnapshot,
      candidateStage: deferredWindowsStage(ctx, bf),
    });
    const nonRuntime = validation.ok ? [] : validation.blockers.filter(b => !b.startsWith('运行态证明未通过'));
    if (nonRuntime.length) return makeCheck('compile_and_test', 'failed', nonRuntime.join('；'));
  }
  return makeCheck('compile_and_test', 'passed', `仓库测试已实测通过（${testResult.command || 'verified'}）。`, {
    command: testResult.command || null,
    executionId: testResult.executionId || null,
    executedAt: testResult.executedAt || null,
  });
}

function hasCurrentPassedRuntimeProof(bf) {
  const rp = bf?.runtimeProof;
  if (!rp || rp.ok !== true) return false;
  return !rp.binding?.commitSha || rp.binding.commitSha === bf.headCommitSha;
}

function validateRuntimeProofViaEvidence(ctx, bf, testResult, liveSnapshot) {
  const validation = validateBrownfieldTestEvidence(testResult, {
    run: ctx?.run, bf, liveSnapshot, candidateStage: deferredWindowsStage(ctx, bf),
  });
  if (validation.runtimeProof?.ok) {
    return makeCheck('runtime_proof', 'passed', '运行态证明通过。', { status: validation.runtimeProof.status });
  }
  const blockers = validation.runtimeProof?.blockers || ['运行态证明缺失或未通过'];
  return makeCheck('runtime_proof', 'failed', blockers.join('；'));
}

function checkRuntimeProofGate({ ctx, bf, testResult, liveSnapshot }) {
  const policy = ctx?.state?.runtimeProofPolicy || bf?.runtimeProofPolicy;
  if (!policy?.required && !bf?.runtimeProof) return makeCheck('runtime_proof', 'not_applicable', '当前项目未要求额外运行态证明。');
  if (hasCurrentPassedRuntimeProof(bf)) return makeCheck('runtime_proof', 'passed', '运行态证明已绑定当前提交并通过。', { status: bf.runtimeProof.status });
  if (!testResult) return makeCheck('runtime_proof', 'failed', '缺少同版本运行态证明。');
  return validateRuntimeProofViaEvidence(ctx, bf, testResult, liveSnapshot);
}

function listBaseUnityAssets(worktreePath, baseCommitSha) {
  if (!worktreePath || !baseCommitSha || !GIT_COMMIT_SHA_RE.test(baseCommitSha)) return null;
  try {
    const out = execFileSync('git', ['ls-tree', '-r', '--name-only', baseCommitSha, '--', 'Assets'], {
      cwd: worktreePath,
      encoding: 'utf8',
      windowsHide: true,
      timeout: 5000,
    });
    return new Set(out.split(/\r?\n/u).map(file => normPath(file).toLowerCase()).filter(Boolean));
  } catch {
    return null;
  }
}

function isLegacyUntrackedAsset(file, baseAssets) {
  if (!baseAssets || !baseAssets.size) return false;
  const lower = file.toLowerCase();
  if (baseAssets.has(lower) && !baseAssets.has(`${lower}.meta`)) return true;
  const slash = lower.lastIndexOf('/');
  if (slash <= 0) return false;
  const dirPrefix = lower.slice(0, slash + 1);
  for (const entry of baseAssets) {
    if (!entry.startsWith(dirPrefix) || entry.endsWith('.meta')) continue;
    if (entry.indexOf('/', dirPrefix.length) !== -1) continue;
    if (!baseAssets.has(`${entry}.meta`)) return true;
  }
  return false;
}

function inspectUnityChangedPath(file, { authorized, hasFile, existsOnDisk, baseAssets }) {
  if (UNITY_RESTRICTED_RE.test(file) && !authorized.has(file.toLowerCase())) {
    return `受限 Unity 目录改动：${file}`;
  }
  if (!/^Assets\//iu.test(file)) return null;
  if (/\.meta$/iu.test(file)) {
    const target = file.slice(0, -5);
    if (existsOnDisk && !existsOnDisk(file)) return null;
    return target && !hasFile(target) ? `孤立 .meta 文件缺少对应资源：${file}` : null;
  }
  if (existsOnDisk && !existsOnDisk(file)) {
    return existsOnDisk(`${file}.meta`) ? `孤立 .meta 文件缺少对应资源：${file}.meta` : null;
  }
  if (hasFile(`${file}.meta`) || isLegacyUntrackedAsset(file, baseAssets)) return null;
  return `Unity 资源缺少配套 .meta 文件：${file}`;
}

function gitAssetPaths(cwd,args) {
  const out=execFileSync('git',[...args,'--','Assets'],{
    cwd,encoding:'utf8',windowsHide:true,timeout:5000,maxBuffer:32*1024*1024,stdio:['ignore','pipe','pipe'],
  });
  return new Set(out.split('\0').filter(Boolean));
}

function frozenAssetProblem(file, authorized, before, after) {
  if (UNITY_RESTRICTED_RE.test(file) && !authorized.has(file.toLowerCase())) return '受限 Unity 目录改动：'+file;
  if (!/^Assets\//iu.test(file)) return null;
  const asset = file.replace(/\.meta$/iu,'');
  const meta = asset+'.meta';
  if (!after.has(asset)) return after.has(meta) ? '孤立 .meta 文件缺少对应资源：'+meta : null;
  if (after.has(meta) || (before.has(asset) && !before.has(meta))) return null;
  return 'Unity 资源缺少配套 .meta 文件：'+asset;
}

// Review the frozen inputs, including deleted companions and both sides of a
// rename. An ignored local .meta or a different legacy sibling is no proof.
function frozenAssetCheck(root, base, head, changed, authorized) {
  if (!root || !GIT_COMMIT_SHA_RE.test(head) || !GIT_COMMIT_SHA_RE.test(base)) {
    return makeCheck('assets_and_meta','failed','缺少 Unity 基线或候选提交，无法验证 .meta。',{unavailable:true});
  }
  try {
    const tree = sha=>gitAssetPaths(root,['ls-tree','-r','-t','--name-only','-z',sha]);
    const before = tree(base);
    const after = tree(head);
    const files = gitAssetPaths(root,['diff','--no-renames','--name-only','-z',base,head]);
    for (const file of changed) files.add(file);
    const problems = new Set();
    for (const file of files) {
      const issue = frozenAssetProblem(file,authorized,before,after);
      if (issue) problems.add(issue);
    }
    if (problems.size) {
      return makeCheck('assets_and_meta','failed',[...problems].slice(0,6).join('；')+
        '。请将新增资源的真实 .meta 纳入当前候选提交，检查忽略规则并保留已有 GUID。',{commit:head,base,problemCount:problems.size});
    }
    return makeCheck('assets_and_meta','passed','Unity 资源与 .meta 完整性检查通过。',{commit:head,base});
  } catch {
    return makeCheck('assets_and_meta','failed','无法读取 Unity 候选或基线提交，请先恢复隔离仓库再复核 .meta。',{unavailable:true});
  }
}

// Without a candidate SHA this function can also preview pending edits. Only
// the pre-commit preview observes disk files and the legacy directory policy.
function previewAssetCheck(worktreePath,baseCommitSha,normalizedChanged,existingPaths,authorized) {
  const known = new Set([...existingPaths, ...normalizedChanged].map(p => normPath(p).toLowerCase()));
  const baseAssets = listBaseUnityAssets(worktreePath, baseCommitSha);
  const diskReady = Boolean(worktreePath && existsSync(worktreePath));
  const existsOnDisk = diskReady ? rel => existsSync(path.join(worktreePath, rel)) : null;
  const hasFile = existsOnDisk || (rel => known.has(rel.toLowerCase()));
  const problems = [...new Set(normalizedChanged.map(file => inspectUnityChangedPath(file, { authorized, hasFile, existsOnDisk, baseAssets })).filter(Boolean))];
  return problems.length
    ? makeCheck('assets_and_meta', 'failed', problems.slice(0, 6).join('；'))
    : makeCheck('assets_and_meta', 'passed', 'Unity 资源与 .meta 完整性检查通过。');
}

/**
 * Check Unity asset & `.meta` companion integrity as well as restricted Unity
 * directory writes on changed files.
 */
export function checkUnityMetaIntegrity({ worktreePath, baseCommitSha = null, headCommitSha = null, changedFiles = [], existingPaths = [], isUnity = null, authorizedPaths = [] }) {
  const normalizedChanged = changedFiles.map(normPath).filter(Boolean);
  if (isUnity === false || (!isUnity && !normalizedChanged.some(file => /^Assets\//iu.test(file)))) {
    return makeCheck('assets_and_meta', 'not_applicable', '非 Unity 资源改动，无需 .meta 成对校验。');
  }
  const authorized = new Set(authorizedPaths.map(p => normPath(p).toLowerCase()));
  return headCommitSha === null
    ? previewAssetCheck(worktreePath,baseCommitSha,normalizedChanged,existingPaths,authorized)
    : frozenAssetCheck(worktreePath,baseCommitSha,headCommitSha,normalizedChanged,authorized);
}

function isFileWithinEnforcedRules(file, enforced, existingSet = null) {
  const lower = file.toLowerCase();
  const isMeta = /\.meta$/iu.test(lower);
  const base = isMeta ? lower.slice(0, -5) : lower;
  if (enforced.some(rule => lower === rule || base === rule || base.startsWith(`${rule}/`))) return true;
  if (isMeta && /^assets\//u.test(lower) && !UNITY_RESTRICTED_RE.test(file) && !existingSet?.has(lower)) {
    return enforced.some(rule => rule.startsWith(`${base}/`));
  }
  return false;
}

function checkPolicyAndScope({ ctx, bf, diff }) {
  const changed = (diff?.changedFiles || []).map(normPath).filter(Boolean);
  if (!changed.length) return makeCheck('policy_and_scope', 'failed', '当前候选提交未包含任何实质文件变更。');
  const sensitive = changed.filter(file => SENSITIVE_PATH_RE.test(file));
  if (sensitive.length) return makeCheck('policy_and_scope', 'failed', `候选提交包含敏感文件：${sensitive.join(', ')}`);
  const frozen = new Set(frozenPaths(ctx || { state: {}, run: {} }).map(p => normPath(p).toLowerCase()));
  const frozenHits = changed.filter(file => frozen.has(file.toLowerCase()));
  if (frozenHits.length) return makeCheck('policy_and_scope', 'failed', `候选提交触及冻结/受保护路径：${frozenHits.join(', ')}`);
  const enforced = Array.isArray(bf?.enforcedWritePaths) && bf.enforcedWritePaths.length
    ? bf.enforcedWritePaths.map(p => normPath(p).toLowerCase())
    : null;
  if (enforced) {
    const existingSet = new Set((bf?.inspection?.existingPaths || []).map(p => normPath(p).toLowerCase()));
    const outOfScope = changed.filter(file => !isFileWithinEnforcedRules(file, enforced, existingSet));
    if (outOfScope.length) return makeCheck('policy_and_scope', 'failed', `改动超出授权写范围：${outOfScope.slice(0, 6).join(', ')}`);
  }
  return makeCheck('policy_and_scope', 'passed', `改动范围合规（${changed.length} 个文件）。`, { changedCount: changed.length });
}

function isExecutedTestDefect(ids, testResult) {
  if (!ids.has('compile_and_test') || !testResult) return false;
  const output = `${testResult.stderr || ''}\n${testResult.stdout || ''}`;
  if (COMPILER_ERROR_RE.test(output)) return true;
  return Boolean(testResult.actualExecuted && testResult.ok === false && !testResult.errorCode);
}

function resolveGateFailureClass(failedChecks, testResult) {
  if (!failedChecks.length) return null;
  const ids = new Set(failedChecks.map(c => c.id));
  const detailText = failedChecks.map(c => c.detail).join('\n');
  if (ids.has('policy_and_scope') && /受保护|敏感|越界|超出授权/u.test(detailText)) return 'env_or_policy_block';
  if (ids.has('assets_and_meta') && /受限 Unity 目录/u.test(detailText)) return 'env_or_policy_block';
  if (failedChecks.some(c => c.id === 'assets_and_meta' && c.evidenceRef?.unavailable)) return 'missing_proof';
  if (ids.has('assets_and_meta') || isExecutedTestDefect(ids, testResult)) return 'code_or_asset_defect';
  if (ids.has('commit_version_binding') || ids.has('compile_and_test') || ids.has('runtime_proof')) return 'missing_proof';
  return classifyFailure({ message: detailText, testResult }).failureClass;
}

export function computeGateReportHash({ headCommit, checks, diff, testResult, evidencePaths = [], reworkFeedback = '' }) {
  const canonical = {
    headCommit: headCommit || '',
    treeSha: testResult?.treeSha || '',
    testExecutionId: testResult?.executionId || '',
    testExecutedAt: testResult?.executedAt || '',
    changedFiles: [...(diff?.changedFiles || [])].map(normPath).sort(),
    evidencePaths: [...evidencePaths].map(normPath).sort(),
    reworkFeedback: String(reworkFeedback || '').trim(),
    checks: checks.map(({ id, status, detail }) => ({ id, status, detail })),
  };
  return createHash('sha256').update(JSON.stringify(canonical), 'utf8').digest('hex');
}

function browserAndSupplementTags(state, bf, headCommit) {
  const tags = [];
  if (state.browserProof?.commit === headCommit && state.browserProof.ok) tags.push('browser_proof:ok');
  if (bf.supplementTest?.head === headCommit && bf.supplementTest.ok) tags.push('supplement_test:ok');
  return tags;
}

function independentAndMcpTags(state, bf, headCommit) {
  const tags = [];
  const ind = bf.independentTest;
  const independentCommit = ind?.head || ind?.commitSha || null;
  if (ind?.ok && (!independentCommit || independentCommit === headCommit)) {
    tags.push(`independent_test:${ind.digest || 'ok'}`);
  }
  const mcp = state.mcpVerification;
  if (mcp?.candidateCommit === headCommit && mcp.ok) tags.push(`mcp_verification:${mcp.passedCount ?? 'ok'}`);
  return tags;
}

function collectCurrentGateEvidencePaths(state, bf, headCommit) {
  const sources = (state.supervisorMemory?.sources || [])
    .filter(s => s.commit === headCommit)
    .map(s => s.file);
  return [...sources, ...browserAndSupplementTags(state, bf, headCommit), ...independentAndMcpTags(state, bf, headCommit)];
}

function recordGateFact(ctx, { headCommit, gateReportHash, ok, failureClass, checks, failedChecks }) {
  const gateFactId = `GATE-REVIEW-${(headCommit || 'unbound').slice(0, 8)}-${gateReportHash.slice(0, 8)}`;
  const priorGateIds = (ctx?.state?.supervisorFacts || [])
    .filter(f => f.kind === 'gate' && f.status === 'active' && f.factId !== gateFactId)
    .map(f => f.factId);
  const summary = ok
    ? '评审前确定性门禁通过。'
    : `评审前确定性门禁失败（${failureClass}）：${failedChecks.map(c => c.id).join('、')}`;
  const fact = upsertSupervisorFact(ctx, {
    kind: 'gate',
    factId: gateFactId,
    gitCommit: headCommit || null,
    versionHash: gateReportHash.slice(0, 16),
    status: 'active',
    supersedes: priorGateIds,
    source: { kind: 'deterministic_gate', name: 'pre_review_gate', commit: headCommit || null },
    unresolvedChecks: failedChecks.map(c => `${c.id}: ${c.detail}`),
    payload: { ok, headCommit: headCommit || null, gateReportHash, failureClass, summary, checks },
  });
  return { gateFactId, fact };
}

function isUnityGateProject(state, bf) {
  if (state.repositoryProfile?.engine === 'unity' || state.unityBootstrap === true) return true;
  if (/unity/iu.test(bf.inspection?.techStack || '')) return true;
  if ((bf.inspection?.existingPaths || []).some(p => /^ProjectSettings\/ProjectVersion\.txt$|^Assets\/.*\.(?:unity|asmdef)$/iu.test(normPath(p)))) return true;
  // A web app's assets/ folder is not a Unity signal. Retain the conservative
  // changed-path fallback only when no repository profile is available.
  return state.repositoryProfile?.engine ? false : null;
}

function resolveGateInputs(ctx, options) {
  const state = ctx?.state || {};
  const bf = options.bf ?? state.brownfield ?? {};
  const diff = options.diff ?? bf.diff ?? { changedFiles: [] };
  const testResult = options.testResult !== undefined ? options.testResult : (bf.testResult ?? null);
  const isUnity = isUnityGateProject(state, bf);
  return { state, bf, diff, testResult, liveSnapshot: options.liveSnapshot ?? null, headCommit: bf.headCommitSha || '', isUnity };
}

function runAllGateChecks(ctx, inputs) {
  const { bf, diff, testResult, liveSnapshot, isUnity } = inputs;
  return [
    checkCommitVersionBinding({ bf, testResult, liveSnapshot }),
    checkCompileAndTest({ ctx, bf, testResult, liveSnapshot }),
    checkRuntimeProofGate({ ctx, bf, testResult, liveSnapshot }),
    checkUnityMetaIntegrity({
      worktreePath: bf.worktreePath,
      headCommitSha: inputs.headCommit,
      baseCommitSha: bf.baseCommitSha || ctx?.run?.baseCommitSha || ctx?.graph?.sourceCommit || null,
      changedFiles: diff.changedFiles || [],
      existingPaths: bf.inspection?.existingPaths || [],
      isUnity,
      authorizedPaths: ctx?.run?.authorizedProtectedPaths || [],
    }),
    checkPolicyAndScope({ ctx, bf, diff }),
  ];
}

/**
 * Deterministic pre-review gate executed BEFORE expensive LLM review.
 * Emits authoritative gate facts + failure classification and skips LLM review
 * whenever required proof/compile/test/meta/policy invariants fail.
 */
export function evaluatePreReviewGate(ctx, options = {}) {
  const inputs = resolveGateInputs(ctx, options);
  const checks = runAllGateChecks(ctx, inputs);
  const failedChecks = checks.filter(c => c.status === 'failed');
  const ok = failedChecks.length === 0;
  const failureClass = resolveGateFailureClass(failedChecks, inputs.testResult);
  const gateReportHash = computeGateReportHash({
    headCommit: inputs.headCommit,
    checks,
    diff: inputs.diff,
    testResult: inputs.testResult,
    evidencePaths: collectCurrentGateEvidencePaths(inputs.state, inputs.bf, inputs.headCommit),
    reworkFeedback: ctx?.reworkFeedbackByNode?.review || '',
  });
  const { gateFactId, fact } = recordGateFact(ctx, { headCommit: inputs.headCommit, gateReportHash, ok, failureClass, checks, failedChecks });
  return {
    ok,
    skipReview: !ok,
    headCommit: inputs.headCommit || null,
    gateReportHash,
    checks,
    failedChecks,
    failureClass,
    factId: gateFactId,
    facts: fact ? [fact] : [],
  };
}

/**
 * Prevent redundant LLM review invocations for the exact same
 * `head_commit + gate_report_hash` pair once a complete review already ran.
 */
export function checkDuplicateReview(state, gate) {
  if (!state || !gate?.headCommit || !gate?.gateReportHash) {
    return { duplicate: false, previous: null, dedupKey: null };
  }
  const dedupKey = `${gate.headCommit}:${gate.gateReportHash}`;
  const history = Array.isArray(state.reviewGateHistory) ? state.reviewGateHistory : [];
  const fromHistory = history.findLast(item => item.dedupKey === dedupKey && item.complete === true) || null;
  const fromReview = !fromHistory && state.review?.complete === true
    && state.review.candidateCommit === gate.headCommit
    && state.review.gateReportHash === gate.gateReportHash
    ? { dedupKey, headCommit: gate.headCommit, gateReportHash: gate.gateReportHash, complete: true, verdict: state.review.verdict }
    : null;
  const previous = fromHistory || fromReview;
  return { duplicate: Boolean(previous), previous, dedupKey };
}

export function recordReviewGateExecution(state, gate, reviewOut = null) {
  if (!state || !gate?.headCommit || !gate?.gateReportHash) return null;
  const entry = {
    dedupKey: `${gate.headCommit}:${gate.gateReportHash}`,
    headCommit: gate.headCommit,
    gateReportHash: gate.gateReportHash,
    gateOk: Boolean(gate.ok),
    complete: Boolean(reviewOut?.complete),
    verdict: reviewOut?.verdict ?? (gate.ok ? null : 'gate_blocked'),
    reviewAttempt: reviewOut?.reviewAttempt ?? null,
    at: new Date().toISOString(),
  };
  (state.reviewGateHistory ??= []).push(entry);
  if (state.reviewGateHistory.length > 50) state.reviewGateHistory.splice(0, state.reviewGateHistory.length - 50);
  return entry;
}
