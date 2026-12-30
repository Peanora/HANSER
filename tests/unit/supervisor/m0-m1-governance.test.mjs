import assert from 'node:assert/strict';
import test from 'node:test';
import { buildRunFactLedger, queryRunFacts } from '../../../lib/agentic/fact-store.mjs';
import {
  FAILURE_CLASSES,
  FAILURE_POLICY_TABLE,
  classifyFailure,
  clearRateLimitBackoff,
  detectNoProgressLoop,
  getRateLimitBackoffState,
  isCodeReworkAllowed,
  normalizeErrorFingerprint,
  recordRateLimitHit,
  resolveFailurePolicy,
} from '../../../lib/agentic/workflow/failure-policy.mjs';
import {
  buildSupervisorContextBundle,
  resolveAuthoritativeFacts,
  upsertSupervisorFact,
} from '../../../lib/agentic/workflow/supervisor-context.mjs';
import {
  FORBIDDEN_MODEL_PLAN_FIELDS,
  assertNoModelPolicyOverrides,
  attachPlatformPlanEnvelope,
  validateTypedPlan,
} from '../../../lib/agentic/workflow/typed-plan.mjs';
import {
  checkDuplicateReview,
  checkUnityMetaIntegrity,
  evaluatePreReviewGate,
  recordReviewGateExecution,
} from '../../../lib/agentic/workflow/review-gate.mjs';
import {
  createResourceSemaphore,
  createSpanRecord,
  finishSpan,
  normalizeSpanUsage,
  startSpan,
  summarizeTelemetrySpans,
} from '../../../lib/agentic/workflow/supervisor-telemetry.mjs';
import {
  SUPERVISOR_TOOL_POLICIES,
  isConcurrentlySafeTool,
  runSupervisorAgent,
  runToolBatch as runSupervisorToolBatch,
} from '../../../lib/agentic/workflow/supervisor-agent.mjs';
import {
  BROWNFIELD_TOOL_POLICIES,
  runToolBatch as runBrownfieldToolBatch,
} from '../../../lib/agentic/brownfield/tools.mjs';
import { recoveryDecision } from '../../../lib/agentic/workflow/supervisor-recovery.mjs';
import { isNonRetryableReworkError } from '../../../lib/agentic/workflow/brownfield-runner/rework-plan.mjs';
import { directRepair } from '../../../lib/agentic/workflow/director.mjs';
import { guardRetry } from '../../../lib/agentic/workflow/brownfield-runner/recovery.mjs';
import { diagnose } from '../../../lib/agentic/workflow/supervisor-diagnosis.mjs';
import { operateTeam } from '../../../lib/agentic/workflow/company-supervisor.mjs';
import { SqliteLedger } from '../../../lib/core/sqlite-store.mjs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const HEAD_A = 'a'.repeat(40);
const HEAD_B = 'b'.repeat(40);
const TREE_A = 'c'.repeat(40);

test('telemetry spans include all required attribution fields and never write unknown usage as 0', () => {
  const ctx = { runId: 'run-1', currentAttemptId: 'att-1', state: {} };
  const span = startSpan(ctx, {
    phase: 'model_call',
    task_id: 'TASK-01',
    step_id: 'planning',
    parent_span_id: 'sp-root',
    model: 'stub-model',
    provider: 'local-stub',
    resource_class: 'llm',
    fact_ids: ['REQ-001', 'TASK-01'],
  });
  const finished = finishSpan(ctx, span, {
    status: 'passed',
    inputTokens: null,
    outputTokens: null,
    usageKnown: false,
    wait_ms: 120,
  });

  for (const field of [
    'run_id', 'task_id', 'attempt_id', 'step_id', 'parent_span_id',
    'phase', 'started_at', 'ended_at', 'status', 'model', 'provider',
    'input_tokens', 'output_tokens', 'cached_tokens', 'unknown_reason',
    'wait_ms', 'resource_class', 'failure_class', 'error_fingerprint', 'fact_ids',
  ]) {
    assert.ok(Object.hasOwn(finished, field), `missing required span field ${field}`);
  }
  assert.equal(finished.input_tokens, null);
  assert.equal(finished.output_tokens, null);
  assert.equal(finished.unknown_reason, 'provider_omitted_usage');
  assert.equal(finished.wait_ms, 120);
  assert.deepEqual(finished.fact_ids, ['REQ-001', 'TASK-01']);

  const knownUsage = normalizeSpanUsage({ inputTokens: 150, outputTokens: 45, cachedInputTokens: 30 }, { isModelSpan: true });
  assert.equal(knownUsage.input_tokens, 150);
  assert.equal(knownUsage.output_tokens, 45);
  assert.equal(knownUsage.cached_tokens, 30);
  assert.equal(knownUsage.unknown_reason, null);

  const summary = summarizeTelemetrySpans([finished, createSpanRecord({ phase: 'model_call', input_tokens: 100, output_tokens: 20, cached_tokens: 10, resource_class: 'llm' })]);
  assert.equal(summary.unknownTokenModelSpans, 1);
  assert.equal(summary.knownTokenSpans, 1);
  assert.equal(summary.inputTokens, 100);
  assert.equal(summary.outputTokens, 20);
  assert.equal(summary.cachedTokens, 10);
});

test('fact retrieval filters by runId, taskId, gitCommit, and active/supersedes lifecycle', () => {
  const ledger = buildRunFactLedger({
    projectId: 'proj-1',
    runId: 'run-1',
    gitCommit: HEAD_A,
    taskPlan: {
      tasks: [
        { id: 'T1', title: 'Core engine', writePaths: ['src/core.mjs'], requirementIds: ['REQ-001'], dependsOn: [] },
        { id: 'T2', title: 'UI panel', writePaths: ['src/ui.mjs'], requirementIds: ['REQ-002'], dependsOn: ['T1'] },
      ],
    },
    supervisorFacts: [
      { kind: 'gate', factId: 'GATE-1', runId: 'run-1', gitCommit: HEAD_A, status: 'active', payload: { summary: 'old gate' } },
      { kind: 'gate', factId: 'GATE-2', runId: 'run-1', gitCommit: HEAD_A, status: 'active', supersedes: ['GATE-1'], payload: { summary: 'new gate' } },
      { kind: 'gate', factId: 'GATE-STALE', runId: 'run-1', gitCommit: HEAD_B, status: 'active', payload: { summary: 'wrong commit' } },
      { kind: 'gate', factId: 'GATE-OTHER-RUN', runId: 'run-2', gitCommit: HEAD_A, status: 'active', payload: { summary: 'other run' } },
    ],
  });

  const activeGates = queryRunFacts(ledger, { kinds: ['gate'], runId: 'run-1', gitCommit: HEAD_A });
  assert.deepEqual(activeGates.map(f => f.factId), ['GATE-2']);

  const allGates = queryRunFacts(ledger, { kinds: ['gate'], runId: 'run-1', gitCommit: HEAD_A, includeSuperseded: true });
  assert.deepEqual(allGates.map(f => f.factId).sort(), ['GATE-1', 'GATE-2']);

  const task1Facts = queryRunFacts(ledger, { runId: 'run-1', taskId: 'T1' });
  assert.deepEqual(task1Facts.map(f => f.factId), ['T1']);

  const wrongRun = queryRunFacts(ledger, { runId: 'run-999' });
  assert.deepEqual(wrongRun, []);
});

test('ContextBundle enforces size truncation, excludes raw logs, and reports missing_evidence when ungrounded', () => {
  const emptyCtx = { runId: 'run-empty', state: {}, graph: {} };
  const missing = buildSupervisorContextBundle(emptyCtx, { requireCommitMatch: true });
  assert.equal(missing.status, 'missing_evidence');
  assert.ok(missing.missing_evidence_reasons.includes('no_authoritative_facts_for_scope'));
  assert.ok(missing.missing_evidence_reasons.includes('missing_git_commit_binding'));

  const ctx = {
    projectId: 'proj-1',
    runId: 'run-ctx',
    requirements: '1. 计算模块必须返回精确乘积。\n2. 非数字输入必须抛出 TypeError。',
    graph: { sourceCommit: HEAD_A },
    state: {
      brownfield: {
        headCommitSha: HEAD_A,
        testResult: { ok: false, exitCode: 1, commitSha: HEAD_A, stdout: 'RAW_SECRET_LOG_DUMP_'.repeat(300) },
      },
      spec: {
        requirements: Array.from({ length: 25 }, (_, i) => ({
          id: `REQ-${String(i + 1).padStart(3, '0')}`,
          title: `Requirement ${i + 1}`,
          description: 'Detailed behavior specification '.repeat(6),
        })),
      },
      taskPlan: {
        tasks: [{ id: 'TASK-1', title: 'Fix calc', writePaths: ['calc.mjs'], requirementIds: ['REQ-001'], dependsOn: [] }],
      },
    },
  };
  upsertSupervisorFact(ctx, {
    kind: 'gate',
    factId: 'GATE-OLD',
    gitCommit: HEAD_A,
    payload: { summary: 'superseded gate' },
  });
  upsertSupervisorFact(ctx, {
    kind: 'gate',
    factId: 'GATE-NEW',
    gitCommit: HEAD_A,
    supersedes: ['GATE-OLD'],
    unresolvedChecks: ['compile_and_test: exit 1'],
    payload: { summary: 'current gate failure' },
  });

  const bundle = buildSupervisorContextBundle(ctx, { maxFacts: 5, maxChars: 1400 });
  assert.equal(bundle.status, 'grounded');
  assert.equal(bundle.truncated, true);
  assert.ok(bundle.facts.length <= 5);
  assert.ok(bundle.budget.serialized_chars <= 1400);
  assert.ok(bundle.fact_ids.includes('GATE-NEW'));
  assert.ok(!bundle.fact_ids.includes('GATE-OLD'));
  assert.doesNotMatch(JSON.stringify(bundle), /RAW_SECRET_LOG_DUMP_/u);
  assert.ok(bundle.unresolved_checks.some(line => line.includes('compile_and_test')));

  const resolved = resolveAuthoritativeFacts(ctx, { commit: HEAD_A, kinds: ['gate'], requireCommitMatch: true });
  assert.equal(resolved.status, 'grounded');
  assert.deepEqual(resolved.facts.map(f => f.factId), ['GATE-NEW']);
});

test('TypedPlan validates strict schema, injects platform controls, and rejects illegal override/confidence/rollback fields', () => {
  const valid = validateTypedPlan(
    {
      action: 'repair',
      target: { taskIds: ['TASK-1'], files: ['calc.mjs'] },
      fact_ids: ['GATE-1', 'TASK-1'],
      preconditions: ['worktree is clean on HEAD'],
      success_checks: ['node --test calc.test.mjs passes'],
      reason: 'Fix multiplication overflow in calc.mjs',
    },
    {
      strict: true,
      allowedActions: ['repair', 'hold'],
      knownFactIds: ['GATE-1', 'TASK-1'],
      commit: HEAD_A,
      maxWorkers: 2,
      repairLimits: { maxRepairRounds: 3, maxModelCalls: 12 },
      failureClass: 'code_or_asset_defect',
    },
  );
  assert.equal(valid.action, 'repair');
  assert.equal(valid.scope.owner, 'platform');
  assert.equal(valid.budget.owner, 'platform');
  assert.equal(valid.retry_policy.owner, 'platform_failure_policy');
  assert.equal(valid.rollback_policy.modelScriptsForbidden, true);

  for (const illegalField of [
    'budget', 'maxModelCalls', 'repairLimits', 'retryPolicy', 'maxRetries',
    'workspaceScope', 'bypassGate', 'skipReview', 'confidence', 'confidence_score',
    'rollbackScript', 'rollback_commands',
  ]) {
    assert.ok(FORBIDDEN_MODEL_PLAN_FIELDS.includes(illegalField));
    assert.throws(
      () => assertNoModelPolicyOverrides({ action: 'repair', reason: 'ok', [illegalField]: 'override' }),
      err => err.code === 'contract_violation' && err.failureClass === 'contract_violation',
    );
  }

  assert.throws(
    () => validateTypedPlan({ action: 'release', reason: 'skip' }, { strict: true, allowedActions: ['repair', 'hold'] }),
    err => err.code === 'contract_violation',
  );
  assert.throws(
    () => validateTypedPlan(
      { action: 'repair', target: 'TASK-1', fact_ids: ['HALLUCINATED'], preconditions: ['p'], success_checks: ['s'], reason: 'r' },
      { strict: true, allowedActions: ['repair'], knownFactIds: ['REAL-1'] },
    ),
    err => err.code === 'contract_violation',
  );

  const enveloped = attachPlatformPlanEnvelope(
    { action: 'planning', reason: 'split cleanly' },
    { allowedActions: ['planning'], defaultFactIds: ['REQ-001'], maxWorkers: 2 },
  );
  assert.deepEqual(enveloped.fact_ids, ['REQ-001']);
  assert.equal(enveloped.budget.owner, 'platform');
});

test('FailurePolicy covers all 8 classes with strict code-edit gating and non-code protections', () => {
  assert.deepEqual(FAILURE_CLASSES, [
    'quota_rate_limit',
    'env_or_policy_block',
    'missing_proof',
    'contract_violation',
    'code_or_asset_defect',
    'design_conflict',
    'infra_or_runtime_fault',
    'budget_or_loop_exhausted',
  ]);

  for (const cls of FAILURE_CLASSES) {
    const policy = resolveFailurePolicy(cls);
    assert.equal(policy.failureClass, cls);
    assert.equal(isCodeReworkAllowed(cls), cls === 'code_or_asset_defect');
  }
  assert.equal(FAILURE_POLICY_TABLE.quota_rate_limit.autoAction, 'global_backoff');
  assert.equal(FAILURE_POLICY_TABLE.env_or_policy_block.autoAction, 'pause_for_human');
  assert.equal(FAILURE_POLICY_TABLE.missing_proof.autoAction, 'collect_proof');
  assert.equal(FAILURE_POLICY_TABLE.contract_violation.autoAction, 'limited_format_correction');
  assert.equal(FAILURE_POLICY_TABLE.code_or_asset_defect.autoAction, 'bounded_rework');
  assert.equal(FAILURE_POLICY_TABLE.design_conflict.autoAction, 'pause_for_human');
  assert.equal(FAILURE_POLICY_TABLE.infra_or_runtime_fault.autoAction, 'recheck_same_version');
  assert.equal(FAILURE_POLICY_TABLE.budget_or_loop_exhausted.autoAction, 'pause_for_human');

  const rateLimitErr = Object.assign(new Error('HTTP 429 Too Many Requests'), { httpStatus: 429, retryAfter: '4' });
  const c429 = classifyFailure({ error: rateLimitErr });
  assert.equal(c429.failureClass, 'quota_rate_limit');
  assert.equal(c429.autoAction, 'global_backoff');
  assert.equal(c429.allowCodeEdit, false);
  assert.equal(c429.retryAfterMs, 4000);

  const quotaErr = Object.assign(new Error('You exceeded your current quota'), { httpStatus: 429, code: 'insufficient_quota' });
  assert.equal(classifyFailure({ error: quotaErr }).autoAction, 'pause_for_human');
  assert.equal(classifyFailure({ error: new Error('EACCES permission denied') }).failureClass, 'env_or_policy_block');
  assert.equal(classifyFailure({ error: Object.assign(new Error('missing proof'), { code: 'missing_proof' }) }).failureClass, 'missing_proof');
  assert.equal(classifyFailure({ error: Object.assign(new Error('bad schema'), { code: 'contract_violation' }) }).failureClass, 'contract_violation');
  assert.equal(classifyFailure({ error: new Error('Assets/Player.cs(12,4): error CS0103') }).failureClass, 'code_or_asset_defect');
  assert.equal(classifyFailure({ error: Object.assign(new Error('规格已冻结，需确认修改权限'), { code: 'spec_decision_required' }) }).failureClass, 'design_conflict');
  assert.equal(classifyFailure({ error: Object.assign(new Error('connect ETIMEDOUT'), { code: 'ETIMEDOUT' }) }).failureClass, 'infra_or_runtime_fault');
  assert.equal(classifyFailure({ error: Object.assign(new Error('budget exhausted'), { code: 'repair_budget_exhausted' }) }).failureClass, 'budget_or_loop_exhausted');
});

test('429 rate limits trigger global backoff and env_or_policy_block pauses without code rework', async () => {
  const err429 = Object.assign(new Error('模型服务返回 HTTP 429。'), { httpStatus: 429, retryAfter: '2' });
  const envErr = new Error('EACCES: permission denied accessing host license');

  assert.equal(isNonRetryableReworkError(err429), true);
  assert.equal(isNonRetryableReworkError(envErr), true);

  const state = { brownfield: { headCommitSha: HEAD_A }, recoveryLog: [] };
  const rec429 = recoveryDecision({ state }, 'coding', err429, { targetNodeId: 'coding', maxRounds: 3 });
  assert.equal(rec429.action, 'backoff');
  assert.equal(rec429.failureClass, 'quota_rate_limit');
  assert.equal(getRateLimitBackoffState(state).active, true);
  clearRateLimitBackoff(state);
  assert.equal(getRateLimitBackoffState(state).active, false);

  const hit = recordRateLimitHit(state, err429, 10_000);
  assert.equal(hit.shouldPause, false);
  assert.ok(hit.waitMs >= 2000);

  const recEnv = recoveryDecision({ state }, 'api_test', envErr, { targetNodeId: 'coding', maxRounds: 3 });
  assert.equal(recEnv.action, 'hold');
  assert.equal(recEnv.failureClass, 'env_or_policy_block');

  const ctx = {
    state: { brownfield: { headCommitSha: HEAD_A } },
    graph: {},
    requirements: 'fix',
    ac: new AbortController(),
    tracer: { log() {}, registerArtifact() {} },
    guardedResolveLlm() { throw new Error('must not ask LLM or edit code on 429/env_policy'); },
  };
  await assert.rejects(
    directRepair(ctx, 'coding', { targetNodeId: 'coding', occurrence: 1 }, err429),
    err => err.failureClass === 'quota_rate_limit',
  );
  await assert.rejects(
    directRepair(ctx, 'api_test', { targetNodeId: 'coding', occurrence: 1 }, envErr),
    err => err.failureClass === 'env_or_policy_block',
  );
  assert.throws(() => guardRetry(ctx, 'coding', err429), err => err.failureClass === 'quota_rate_limit');
  assert.throws(() => guardRetry(ctx, 'api_test', envErr), err => err.failureClass === 'env_or_policy_block');
});

test('error fingerprint normalizes volatile details and circuit-breaks two consecutive non-improving failures', () => {
  const fp1 = normalizeErrorFingerprint({
    scope: 'api_test',
    message: '2026-12-29T10:01:02.123Z pid=1001 C:/tmp/run-1/calc.mjs:10:4 45ms - FAIL ComputeMul: expected 12',
  });
  const fp2 = normalizeErrorFingerprint({
    scope: 'api_test',
    message: '2026-12-29T10:05:55.999Z pid=9982 C:/tmp/run-2/calc.mjs:10:4 88ms - FAIL ComputeMul: expected 12',
  });
  assert.equal(fp1.fingerprint, fp2.fingerprint);

  const noProgress = detectNoProgressLoop(
    [{ fingerprint: fp1.fingerprint, failedCheckCount: 2 }],
    { fingerprint: fp2.fingerprint, failedCheckCount: 2 },
  );
  assert.equal(noProgress.circuitBreak, true);
  assert.equal(noProgress.failureClass, 'budget_or_loop_exhausted');

  const improved = detectNoProgressLoop(
    [{ fingerprint: fp1.fingerprint, failedCheckCount: 2 }],
    { fingerprint: fp2.fingerprint, failedCheckCount: 1 },
  );
  assert.equal(improved.circuitBreak, false);

  const ctx = {
    state: { brownfield: { headCommitSha: HEAD_A, testResult: { ok: false, stdout: '- FAIL Lift: 1.0' } } },
    tracer: { log() {} },
  };
  guardRetry(ctx, 'api_test', new Error('- FAIL Lift: 1.0 (12ms)'));
  assert.throws(
    () => guardRetry(ctx, 'api_test', new Error('- FAIL Lift: 1.0 (95ms)')),
    err => err.code === 'fingerprint_loop_circuit_break' && err.failureClass === 'budget_or_loop_exhausted',
  );
});

test('pre-review deterministic gate checks compile/test/meta/scope and blocks duplicate review on same commit+gate hash', () => {
  const metaMissing = checkUnityMetaIntegrity({
    isUnity: true,
    changedFiles: ['Assets/Scripts/Hero.cs'],
    existingPaths: [],
  });
  assert.equal(metaMissing.status, 'failed');
  assert.match(metaMissing.detail, /\.meta/u);

  const metaOrphan = checkUnityMetaIntegrity({
    isUnity: true,
    changedFiles: ['Assets/Scripts/Ghost.cs.meta'],
    existingPaths: [],
  });
  assert.equal(metaOrphan.status, 'failed');
  assert.match(metaOrphan.detail, /孤立/u);

  const metaValid = checkUnityMetaIntegrity({
    isUnity: true,
    changedFiles: ['Assets/Scripts/Hero.cs', 'Assets/Scripts/Hero.cs.meta'],
    existingPaths: [],
  });
  assert.equal(metaValid.status, 'passed');

  const ctx = {
    runId: 'run-gate',
    run: {},
    graph: { nodes: [{ id: 'api_test', enabled: true }] },
    requirements: 'fix calc',
    state: {
      brownfield: {
        headCommitSha: HEAD_A,
        diff: { changedFiles: ['calc.mjs'] },
        testResult: null,
      },
    },
  };
  const missingGate = evaluatePreReviewGate(ctx);
  assert.equal(missingGate.ok, false);
  assert.equal(missingGate.skipReview, true);
  assert.equal(missingGate.failureClass, 'missing_proof');
  assert.equal(missingGate.facts.length, 1);
  assert.equal(ctx.state.supervisorFacts.at(-1).factId, missingGate.factId);

  ctx.state.brownfield.testResult = {
    ok: true,
    exitCode: 0,
    actualExecuted: true,
    skipped: false,
    command: 'npm test',
    commitSha: HEAD_A,
    treeSha: TREE_A,
    worktreeDirty: false,
    executedAt: new Date().toISOString(),
    environment: { platform: process.platform, arch: process.arch, nodeVersion: process.version },
  };
  const passedGate = evaluatePreReviewGate(ctx);
  assert.equal(passedGate.ok, true);
  assert.equal(passedGate.skipReview, false);
  assert.equal(checkDuplicateReview(ctx.state, passedGate).duplicate, false);

  recordReviewGateExecution(ctx.state, passedGate, { complete: true, verdict: 'fail', reviewAttempt: 1 });
  const dup = checkDuplicateReview(ctx.state, passedGate);
  assert.equal(dup.duplicate, true);
  assert.equal(dup.previous.verdict, 'fail');

  // New pinned evidence changes gateReportHash so a legitimately grounded re-review is allowed.
  ctx.state.supervisorMemory = { sources: [{ file: 'docs/SPEC.md', commit: HEAD_A }] };
  const refreshedGate = evaluatePreReviewGate(ctx);
  assert.notEqual(refreshedGate.gateReportHash, passedGate.gateReportHash);
  assert.equal(checkDuplicateReview(ctx.state, refreshedGate).duplicate, false);
});

test('supervisor runToolBatch runs readonly tools with bounded concurrency and serializes side-effect tools', async () => {
  assert.equal(isConcurrentlySafeTool(SUPERVISOR_TOOL_POLICIES.read), true);
  assert.equal(isConcurrentlySafeTool(SUPERVISOR_TOOL_POLICIES.query_facts), true);
  assert.equal(isConcurrentlySafeTool(SUPERVISOR_TOOL_POLICIES.diagnose_command), false);
  assert.equal(isConcurrentlySafeTool(SUPERVISOR_TOOL_POLICIES.browser_inspect), false);
  assert.equal(isConcurrentlySafeTool(SUPERVISOR_TOOL_POLICIES.experiment), false);

  let activeReadonly = 0;
  let peakReadonly = 0;
  let activeMut = 0;
  let peakMut = 0;
  const order = [];
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

  const tools = {
    read: ['ro', async call => {
      activeReadonly += 1;
      peakReadonly = Math.max(peakReadonly, activeReadonly);
      order.push(`start:${call.file}`);
      await wait(25);
      if (call.file === 'broken.js') {
        activeReadonly -= 1;
        throw new Error('file unreadable');
      }
      activeReadonly -= 1;
      order.push(`end:${call.file}`);
      return { file: call.file, lines: 1, text: 'ok' };
    }, { readonly: true, sideEffect: false, exclusiveResource: null, resourceClass: 'readonly_diag' }],
    diagnose_command: ['se', async call => {
      assert.equal(activeReadonly, 0, 'side-effect tool must wait for prior readonly chunk');
      activeMut += 1;
      peakMut = Math.max(peakMut, activeMut);
      order.push(`mut-start:${call.id}`);
      await wait(20);
      activeMut -= 1;
      order.push(`mut-end:${call.id}`);
      return { ok: true, id: call.id };
    }, { readonly: false, sideEffect: true, exclusiveResource: 'diagnostic_sandbox', resourceClass: 'diagnostic_sandbox' }],
  };

  const ctx = {
    runId: 'run-batch',
    state: {},
    ac: new AbortController(),
    tracer: { log() {} },
    resourceSemaphore: createResourceSemaphore(),
  };
  const results = await runSupervisorToolBatch(ctx, {
    tools,
    calls: [
      { name: 'read', file: 'a.js' },
      { name: 'read', file: 'broken.js' },
      { name: 'read', file: 'b.js' },
      { name: 'read', file: 'c.js' },
      { name: 'diagnose_command', id: 1 },
      { name: 'diagnose_command', id: 2 },
    ],
    seen: new Set(),
    memory: {},
    commit: HEAD_A,
    signal: ctx.ac.signal,
    maxDiagnosticConcurrency: 2,
  });

  assert.equal(results.length, 6);
  assert.equal(peakReadonly, 2, 'readonly diagnostics must run with bounded concurrency = 2');
  assert.equal(peakMut, 1, 'side-effect tools must remain strictly serial');
  assert.equal(results[1].result.error.includes('查询未完成'), true, 'partial readonly failure is preserved without dropping siblings');
  assert.ok(results[0].result.result.includes('a.js'));
  assert.ok(results[3].result.result.includes('c.js'));
  assert.ok(order.indexOf('mut-end:1') < order.indexOf('mut-start:2'));
  assert.equal(ctx.state.supervisorSpans.filter(s => s.phase === 'supervisor_tool').length, 6);
  assert.equal(ctx.state.supervisorSpans.find(s => s.status === 'failed')?.phase, 'supervisor_tool');
});

test('brownfield runToolBatch runs readonly tools concurrently and keeps write/test tools strictly serial', async () => {
  assert.equal(BROWNFIELD_TOOL_POLICIES.read_file.readonly, true);
  assert.equal(BROWNFIELD_TOOL_POLICIES.write_file.sideEffect, true);
  assert.equal(BROWNFIELD_TOOL_POLICIES.run_tests.sideEffect, true);

  let activeRo = 0;
  let peakRo = 0;
  let activeSe = 0;
  let peakSe = 0;
  const seq = [];
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

  const messages = [];
  const toolState = {};
  await runBrownfieldToolBatch(
    [
      { id: '1', function: { name: 'read_file', arguments: '{"path":"a.js"}' } },
      { id: '2', function: { name: 'grep_search', arguments: '{"pattern":"foo"}' } },
      { id: '3', function: { name: 'list_files', arguments: '{}' } },
      { id: '4', function: { name: 'write_file', arguments: '{"path":"a.js","content":"1"}' } },
      { id: '5', function: { name: 'edit_file', arguments: '{"path":"a.js","replacement":"2"}' } },
      { id: '6', function: { name: 'read_file', arguments: '{"path":"a.js"}' } },
    ],
    1,
    messages,
    toolState,
    {
      maxConcurrency: 2,
      async executeToolCall(name) {
        if (BROWNFIELD_TOOL_POLICIES[name]?.readonly) {
          activeRo += 1;
          peakRo = Math.max(peakRo, activeRo);
          await wait(20);
          activeRo -= 1;
          if (name === 'grep_search') throw new Error('grep boom');
          return { payload: { ok: true, name }, done: false };
        }
        assert.equal(activeRo, 0);
        activeSe += 1;
        peakSe = Math.max(peakSe, activeSe);
        seq.push(`start:${name}`);
        await wait(15);
        seq.push(`end:${name}`);
        activeSe -= 1;
        return { payload: { ok: true, name }, done: false };
      },
    },
  );

  assert.equal(peakRo, 2);
  assert.equal(peakSe, 1);
  assert.deepEqual(messages.map(m => m.tool_call_id), ['1', '2', '3', '4', '5', '6']);
  assert.match(messages[1].content, /grep boom/u);
  assert.deepEqual(seq, ['start:write_file', 'end:write_file', 'start:edit_file', 'end:edit_file']);
  assert.equal(toolState.lastBatchTraces.length, 6);
  assert.equal(toolState.lastBatchTraces[1].ok, false);
});

test('runSupervisorAgent exposes query_facts and rejects model policy overrides', async () => {
  const ctx = {
    projectId: 'p1',
    runId: 'run-facts',
    graph: { sourceCommit: HEAD_A },
    state: {
      brownfield: { headCommitSha: HEAD_A },
      supervisorFacts: [
        { kind: 'gate', factId: 'G-1', runId: 'run-facts', gitCommit: HEAD_A, status: 'active', payload: { summary: 'gate ok' } },
      ],
    },
    ac: new AbortController(),
    tracer: { log() {} },
  };
  let turn = 0;
  const llm = {
    model: 'stub',
    async chat({ messages }) {
      turn += 1;
      if (turn === 1) return { content: JSON.stringify({ tools: [{ name: 'query_facts', kinds: ['gate'], requireCommitMatch: true }] }) };
      const payload = JSON.parse(messages.at(-1).content);
      assert.match(JSON.stringify(payload.observations), /G-1/u);
      return { content: JSON.stringify({ action: 'hold', reason: 'verified from facts' }) };
    },
  };
  const out = await runSupervisorAgent(ctx, { llm, purpose: 'test_facts', prompt: 'test', input: {}, revision: { commit: HEAD_A } });
  assert.equal(out.answer.action, 'hold');

  const overrideLlm = {
    model: 'stub',
    async chat() {
      return { content: JSON.stringify({ action: 'repair', reason: 'force', maxRetries: 99, confidence: 0.99 }) };
    },
  };
  await assert.rejects(
    runSupervisorAgent(ctx, { llm: overrideLlm, purpose: 'test_override', prompt: 'test', input: {}, revision: { commit: HEAD_A } }),
    err => err.code === 'contract_violation',
  );
});

test('telemetry propagates parent_span_id/attempt_id via telemetryRef and preserves explicit zero cached_tokens', async () => {
  const zeroCached = createSpanRecord({ phase: 'model_call', input_tokens: 80, output_tokens: 20, cached_tokens: 0, resource_class: 'llm' });
  const summaryZero = summarizeTelemetrySpans([zeroCached]);
  assert.equal(summaryZero.cachedTokens, 0);

  const nullCached = createSpanRecord({ phase: 'model_call', input_tokens: 80, output_tokens: 20, cached_tokens: null, resource_class: 'llm' });
  assert.equal(summarizeTelemetrySpans([nullCached]).cachedTokens, null);

  const telemetryRef = { activeSpanId: 'sp-node-root', currentAttemptId: 'att-node-1' };
  const ctx = {
    projectId: 'p1',
    runId: 'run-chain',
    telemetryRef,
    activeSpanId: 'sp-node-root',
    currentAttemptId: 'att-node-1',
    graph: { sourceCommit: HEAD_A },
    state: { brownfield: { headCommitSha: HEAD_A } },
    ac: new AbortController(),
    tracer: { log() {} },
  };
  let observedParentInModel = null;
  const llm = {
    model: 'stub-m',
    async chat() {
      observedParentInModel = telemetryRef.activeSpanId;
      return { content: JSON.stringify({ action: 'hold', reason: 'done' }) };
    },
  };
  await runSupervisorAgent(ctx, { llm, purpose: 'chain_check', prompt: 'p', input: {}, revision: { commit: HEAD_A } });
  const supSpan = ctx.state.supervisorSpans.find(s => s.phase === 'supervisor_decision');
  assert.ok(supSpan);
  assert.equal(supSpan.parent_span_id, 'sp-node-root');
  assert.equal(supSpan.attempt_id, 'att-node-1');
  assert.equal(observedParentInModel, supSpan.span_id, 'nested model_call must see supervisor_decision span_id as parent');
  assert.equal(telemetryRef.activeSpanId, 'sp-node-root', 'parent span must be restored after turn');
});

test('SQLite fact round-trip preserves commit/supersedes filtering and re-evaluating same gate never self-supersedes', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'hanser-fact-rt-'));
  const ledgerDb = new SqliteLedger(path.join(dir, 'facts.sqlite')).open();
  t.after(async () => {
    ledgerDb.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 4 });
  });

  const factsLedger = buildRunFactLedger({
    projectId: 'proj-sql',
    runId: 'run-sql',
    gitCommit: HEAD_A,
    supervisorFacts: [
      { kind: 'gate', factId: 'G-OLD', runId: 'run-sql', gitCommit: HEAD_A, status: 'active', payload: { summary: 'old' } },
      { kind: 'gate', factId: 'G-CUR', runId: 'run-sql', gitCommit: HEAD_A, status: 'active', supersedes: ['G-OLD'], payload: { summary: 'current' } },
    ],
  });
  ledgerDb.replaceRunFacts('proj-sql', 'run-sql', factsLedger.facts);

  const ctxSameCommit = { projectId: 'proj-sql', runId: 'run-sql', store: ledgerDb, graph: { sourceCommit: HEAD_A }, state: { brownfield: { headCommitSha: HEAD_A } } };
  const onA = resolveAuthoritativeFacts(ctxSameCommit, { kinds: ['gate'], commit: HEAD_A, requireCommitMatch: true });
  assert.deepEqual(onA.facts.map(f => f.factId), ['G-CUR']);

  const onB = resolveAuthoritativeFacts(ctxSameCommit, { kinds: ['gate'], commit: HEAD_B, requireCommitMatch: true });
  assert.equal(onB.status, 'missing_evidence');
  assert.deepEqual(onB.facts, []);

  // Re-evaluating the identical gate must NOT self-supersede the active gate fact.
  const gateCtx = {
    runId: 'run-self-sup',
    run: {},
    graph: { nodes: [{ id: 'api_test', enabled: true }] },
    state: { brownfield: { headCommitSha: HEAD_A, diff: { changedFiles: ['calc.mjs'] }, testResult: null } },
  };
  const g1 = evaluatePreReviewGate(gateCtx);
  const g2 = evaluatePreReviewGate(gateCtx);
  assert.equal(g1.factId, g2.factId);
  const active = resolveAuthoritativeFacts(gateCtx, { kinds: ['gate'], commit: HEAD_A, requireCommitMatch: true });
  assert.equal(active.status, 'grounded');
  assert.deepEqual(active.facts.map(f => f.factId), [g2.factId]);
});

test('ContextBundle strictly obeys tight maxChars budget even with many unresolved checks and large focused tasks', () => {
  const ctx = {
    projectId: 'proj-tight',
    runId: 'run-tight',
    graph: { sourceCommit: HEAD_A },
    state: {
      brownfield: {
        headCommitSha: HEAD_A,
        runtimeProof: { status: 'failed', blockers: Array.from({ length: 6 }, (_, i) => `blocker-${i}-${'x'.repeat(120)}`) },
      },
      spec: {
        requirements: Array.from({ length: 12 }, (_, i) => ({
          id: `REQ-${String(i + 1).padStart(3, '0')}`,
          title: `Feature ${i + 1}`,
          description: 'Spec text '.repeat(25),
        })),
      },
      taskPlan: {
        tasks: Array.from({ length: 8 }, (_, i) => ({
          id: `T-${i + 1}`,
          title: `Long task ${i + 1}`,
          writePaths: [`src/module-${i}/very-long-file-name-${i}.mjs`],
          requirementIds: [`REQ-${String(i + 1).padStart(3, '0')}`],
        })),
      },
    },
  };
  const bundle = buildSupervisorContextBundle(ctx, { maxFacts: 10, maxChars: 800 });
  const actualLen = JSON.stringify(bundle).length;
  assert.equal(bundle.truncated, true);
  assert.ok(actualLen <= 800, `expected serialized bundle <= 800 chars, got ${actualLen}`);
  assert.equal(bundle.budget.serialized_chars, actualLen);
});

test('missing_proof, contract_violation, design_conflict, and pure infra_or_runtime_fault never trigger code edits', async () => {
  const nonCodeErrors = [
    Object.assign(new Error('缺少同版本测试证明'), { code: 'missing_proof' }),
    Object.assign(new Error('TypedPlan 非法字段'), { code: 'contract_violation' }),
    Object.assign(new Error('规格已冻结，存在架构冲突'), { code: 'design_conflict' }),
    Object.assign(new Error('connect ETIMEDOUT'), { code: 'ETIMEDOUT' }),
    Object.assign(new Error('upstream 503'), { httpStatus: 503 }),
  ];

  const baseCtx = {
    state: { brownfield: { headCommitSha: HEAD_A }, recoveryLog: [] },
    graph: {},
    requirements: 'fix',
    ac: new AbortController(),
    tracer: { log() {}, registerArtifact() {} },
    guardedResolveLlm() { throw new Error('must not ask LLM for code edit on non-code fault'); },
  };

  for (const err of nonCodeErrors) {
    const rec = recoveryDecision({ state: { brownfield: { headCommitSha: HEAD_A }, recoveryLog: [] } }, 'coding', err, { targetNodeId: 'coding', maxRounds: 3 });
    assert.equal(rec.action, 'hold', `expected hold for ${err.code || err.httpStatus}`);
    await assert.rejects(
      directRepair(baseCtx, 'coding', { targetNodeId: 'coding', occurrence: 1 }, err),
      e => e.failureClass !== 'code_or_asset_defect',
    );
  }

  assert.throws(
    () => guardRetry(baseCtx, 'review', Object.assign(new Error('bad schema'), { code: 'contract_violation' })),
    err => err.failureClass === 'contract_violation',
  );
});

test('diagnose and operateTeam reject forbidden model override fields (confidence, rollbackScript, maxRetries)', async () => {
  const diagCtx = {
    state: { brownfield: { headCommitSha: HEAD_A } },
    ac: new AbortController(),
  };
  const cards = [{ id: 'T1', owner: 'Dev', writePaths: ['calc.mjs'] }];
  await assert.rejects(
    diagnose(diagCtx, cards, 'test failed', async () => ({
      action: 'repair',
      taskIds: ['T1'],
      reason: 'fix',
      confidence: 0.95,
      rollbackScript: 'git reset --hard HEAD~1',
    })),
    err => err.code === 'contract_violation',
  );

  const teamState = { workers: [], receipts: [], fallbackIds: [], completedTaskIds: new Set() };
  await assert.rejects(
    operateTeam({
      state: teamState,
      tasks: [{ id: 'T1', owner: 'Dev', writePaths: ['calc.mjs'], dependsOn: [] }],
      width: 1,
      select: xs => xs,
      cleanup() {},
      dispatch() {},
      save() {},
      summary: w => w,
      merge: () => [],
      head: () => HEAD_A,
      run: async task => ({ taskId: task.id, status: 'failed', receipts: [], error: 'compile error' }),
      supervise: async () => ({ action: 'retry', reason: 'retry more', maxRetries: 50 }),
    }),
    err => err.code === 'contract_violation',
  );
});

test('brownfield runToolBatch enforces resourceSemaphore mutual exclusion for side-effect tools', async () => {
  const semaphore = createResourceSemaphore();
  let activeWrites = 0;
  let peakWrites = 0;
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

  const runWorker = async id => {
    const messages = [];
    const toolState = { resourceSemaphore: semaphore };
    await runBrownfieldToolBatch(
      [{ id: `w-${id}`, function: { name: 'write_file', arguments: `{"path":"f${id}.mjs","content":"1"}` } }],
      1,
      messages,
      toolState,
      {
        async executeToolCall() {
          activeWrites += 1;
          peakWrites = Math.max(peakWrites, activeWrites);
          await wait(30);
          activeWrites -= 1;
          return { payload: { ok: true }, done: false };
        },
      },
    );
    return toolState.lastBatchTraces[0];
  };

  const [t1, t2] = await Promise.all([runWorker(1), runWorker(2)]);
  assert.equal(peakWrites, 1, 'shared worktree_write semaphore must serialize concurrent write_file callers');
  assert.equal(t1.resourceClass, 'worktree_write');
  assert.ok(t1.waitMs + t2.waitMs >= 15, 'second caller must record non-trivial semaphore waitMs');
});
