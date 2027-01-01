import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, unlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createPipelineTracer } from '../../../lib/agentic/context.mjs';
import { execReviewNode } from '../../../lib/agentic/workflow/brownfield-nodes/review.mjs';
import { checkUnityMetaIntegrity } from '../../../lib/agentic/workflow/review-gate.mjs';
import { initBrownfieldExecutionState } from '../../../lib/agentic/workflow/brownfield-runner/state.mjs';

function git(cwd, args) {
  return execFileSync('git', ['-c', 'user.name=QA', '-c', 'user.email=qa@local.invalid', ...args], {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
  }).trim();
}

async function createTempRepo(t, files) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'hanser-m1-gate-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 4 }));
  git(root, ['init', '-q']);
  await writeFile(path.join(root, 'package.json'), JSON.stringify({ name: 'demo', scripts: { test: 'node --test' } }));
  await writeFile(path.join(root, 'calc.mjs'), 'export const add = (a, b) => a - b;\n');
  git(root, ['add', '-A']);
  git(root, ['commit', '-qm', 'base']);
  const baseCommitSha = git(root, ['rev-parse', 'HEAD']);

  for (const [rel, content] of Object.entries(files)) {
    const dest = path.join(root, rel);
    await mkdir(path.dirname(dest), { recursive: true });
    await writeFile(dest, content);
  }
  git(root, ['add', '-A']);
  git(root, ['commit', '-qm', 'candidate']);
  const headCommitSha = git(root, ['rev-parse', 'HEAD']);
  const treeSha = git(root, ['rev-parse', 'HEAD^{tree}']);
  const patch = git(root, ['diff', baseCommitSha, headCommitSha]);
  return { root, baseCommitSha, headCommitSha, treeSha, patch, changedFiles: Object.keys(files) };
}

function makeReviewCtx(repo, { testResult, isUnity = false, llmCalls }) {
  const tracer = createPipelineTracer();
  return {
    projectId: 'proj-m1',
    runId: 'run-m1',
    requirements: '修复 calc.mjs 的 add(a, b) 返回两数之和。',
    run: {
      id: 'run-m1',
      executionMode: 'brownfield',
      worktreePath: repo.root,
      baseCommitSha: repo.baseCommitSha,
    },
    graph: {
      targetRepoPath: repo.root,
      sourceCommit: repo.baseCommitSha,
      nodes: [
        { id: 'coding', enabled: true },
        { id: 'api_test', enabled: true },
        { id: 'review', enabled: true },
        { id: 'release', enabled: true },
      ],
    },
    state: {
      repositoryProfile: isUnity ? { engine: 'unity' } : { engine: 'node' },
      brownfield: {
        worktreePath: repo.root,
        baseCommitSha: repo.baseCommitSha,
        headCommitSha: repo.headCommitSha,
        diff: { changedFiles: repo.changedFiles, patch: repo.patch, statSummary: '1 file changed' },
        inspection: { techStack: isUnity ? 'unity' : 'node', existingPaths: ['package.json', 'calc.mjs'] },
        testResult,
      },
    },
    tracer,
    ac: new AbortController(),
    receipts: [],
    resolveLlm() {
      return {
        model: 'stub-reviewer',
        async chat() {
          llmCalls.count += 1;
          return {
            content: JSON.stringify({
              verdict: 'pass',
              summary: 'review passed',
              checklist: [{ item: 'correctness', status: 'pass', note: 'ok' }],
              issues: [],
            }),
            receipt: {
              role: 'review',
              purpose: 'review_seat',
              model: 'stub-reviewer',
              finishReason: 'stop',
              inputTokens: 100,
              outputTokens: 30,
              usageKnown: true,
              durationMs: 5,
            },
          };
        },
      };
    },
  };
}

test('execReviewNode skips expensive LLM review when compile/test proof or Unity .meta is missing', async t => {
  const repo = await createTempRepo(t, { 'calc.mjs': 'export const add = (a, b) => a + b;\n' });
  const llmCalls = { count: 0 };
  const ctxMissing = makeReviewCtx(repo, { testResult: null, llmCalls });

  await assert.rejects(
    execReviewNode(ctxMissing),
    err => err.code === 'pre_review_gate_failed' && err.failureClass === 'missing_proof',
  );
  assert.equal(llmCalls.count, 0, 'LLM review must not be invoked when test proof is missing');
  assert.ok(ctxMissing.state.supervisorFacts.some(f => f.kind === 'gate' && f.status === 'active'));
  assert.ok(ctxMissing.tracer.listArtifacts().some(a => a.name === 'pre-review-gate.json'));

  const unityRepo = await createTempRepo(t, { 'Assets/Scripts/Crane.cs': 'public class Crane {}' });
  const unityCalls = { count: 0 };
  const ctxUnity = makeReviewCtx(unityRepo, {
    isUnity: true,
    llmCalls: unityCalls,
    testResult: {
      ok: true,
      exitCode: 0,
      actualExecuted: true,
      skipped: false,
      command: 'npm test',
      commitSha: unityRepo.headCommitSha,
      treeSha: unityRepo.treeSha,
      worktreeDirty: false,
      executedAt: new Date().toISOString(),
      environment: { platform: process.platform, arch: process.arch, nodeVersion: process.version, cwd: unityRepo.root },
    },
  });

  await assert.rejects(
    execReviewNode(ctxUnity),
    err => err.code === 'pre_review_gate_failed' && err.failureClass === 'code_or_asset_defect',
  );
  assert.equal(unityCalls.count, 0, 'LLM review must be skipped when Unity .meta is missing');
});

test('execReviewNode blocks duplicate LLM review on identical head_commit + gate_report_hash', async t => {
  const repo = await createTempRepo(t, { 'calc.mjs': 'export const add = (a, b) => a + b;\n' });
  const llmCalls = { count: 0 };
  const testResult = {
    ok: true,
    exitCode: 0,
    actualExecuted: true,
    skipped: false,
    command: 'npm test',
    commitSha: repo.headCommitSha,
    treeSha: repo.treeSha,
    worktreeDirty: false,
    executedAt: new Date().toISOString(),
    environment: { platform: process.platform, arch: process.arch, nodeVersion: process.version, cwd: repo.root },
  };
  const ctx = makeReviewCtx(repo, { testResult, llmCalls });

  await execReviewNode(ctx);
  assert.equal(llmCalls.count > 0, true);
  const afterFirst = llmCalls.count;

  await assert.rejects(
    execReviewNode(ctx),
    err => err.code === 'duplicate_review_blocked' && err.failureClass === 'budget_or_loop_exhausted',
  );
  assert.equal(llmCalls.count, afterFirst, 'duplicate review on identical head_commit + gate_report_hash must make 0 additional LLM calls');

  // Adding a grounded probe proof on the same commit refreshes gateReportHash and allows re-review.
  ctx.state.brownfield.independentTest = { ok: true, commitSha: repo.headCommitSha, digest: 'probe-digest-1' };
  await execReviewNode(ctx);
  assert.ok(llmCalls.count > afterFirst, 'grounded new independentTest evidence should permit re-review');
});

test('supervisor-v1 execReviewNode triggers pre-review deterministic gate before ensureReviewBinding and propagates telemetry spans', async t => {
  const repo = await createTempRepo(t, { 'calc.mjs': 'export const add = (a, b) => a + b;\n' });
  const llmCalls = { count: 0 };
  const ctx = makeReviewCtx(repo, { testResult: null, llmCalls });
  ctx.run.dispatchPolicy = 'supervisor-v1';
  ctx.activeSpanId = 'sp-review-node';
  ctx.currentAttemptId = 'att-review-1';

  await assert.rejects(
    execReviewNode(ctx),
    err => err.code === 'pre_review_gate_failed' && err.failureClass === 'missing_proof',
  );
  assert.equal(llmCalls.count, 0);
  const gateSpan = ctx.state.supervisorSpans.find(s => s.phase === 'review_gate');
  assert.ok(gateSpan);
  assert.equal(gateSpan.parent_span_id, 'sp-review-node');
  assert.equal(gateSpan.attempt_id, 'att-review-1');
  assert.equal(gateSpan.failure_class, 'missing_proof');
  assert.ok(ctx.tracer.listArtifacts().some(a => a.name === 'pre-review-gate.json'));
});

test('Unity meta integrity catches orphan .meta left after asset deletion on real worktree and passes clean pair deletion', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'hanser-unity-del-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 4 }));
  git(root, ['init', '-q']);
  await mkdir(path.join(root, 'Assets', 'Scripts'), { recursive: true });
  await writeFile(path.join(root, 'Assets', 'Scripts', 'Old.cs'), 'public class Old {}');
  await writeFile(path.join(root, 'Assets', 'Scripts', 'Old.cs.meta'), 'fileFormatVersion: 2\nguid: 1234\n');
  git(root, ['add', '-A']);
  git(root, ['commit', '-qm', 'base']);
  const baseCommitSha = git(root, ['rev-parse', 'HEAD']);

  // Delete only Old.cs, leaving orphan Old.cs.meta behind on disk.
  await unlink(path.join(root, 'Assets', 'Scripts', 'Old.cs'));
  const orphanCheck = checkUnityMetaIntegrity({
    worktreePath: root,
    baseCommitSha,
    changedFiles: ['Assets/Scripts/Old.cs'],
    existingPaths: ['Assets/Scripts/Old.cs', 'Assets/Scripts/Old.cs.meta'],
    isUnity: true,
  });
  assert.equal(orphanCheck.status, 'failed');
  assert.match(orphanCheck.detail, /孤立.*\.meta/u);

  // Also delete Old.cs.meta -> clean pair deletion passes.
  await unlink(path.join(root, 'Assets', 'Scripts', 'Old.cs.meta'));
  const cleanCheck = checkUnityMetaIntegrity({
    worktreePath: root,
    baseCommitSha,
    changedFiles: ['Assets/Scripts/Old.cs', 'Assets/Scripts/Old.cs.meta'],
    existingPaths: ['Assets/Scripts/Old.cs', 'Assets/Scripts/Old.cs.meta'],
    isUnity: true,
  });
  assert.equal(cleanCheck.status, 'passed');
});

test('Unity meta integrity allows new scripts without .meta when baseline directory already omits .meta files', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'hanser-unity-legacy-meta-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 4 }));
  git(root, ['init', '-q']);
  await mkdir(path.join(root, 'Assets', 'Scripts', 'Core'), { recursive: true });
  await writeFile(path.join(root, 'Assets', 'Scripts', 'Core', 'Existing.cs'), 'public class Existing {}');
  git(root, ['add', '-A']);
  git(root, ['commit', '-qm', 'base-without-meta']);
  const baseCommitSha = git(root, ['rev-parse', 'HEAD']);

  await writeFile(path.join(root, 'Assets', 'Scripts', 'Core', 'NewScript.cs'), 'public class NewScript {}');
  const legacyDirCheck = checkUnityMetaIntegrity({
    worktreePath: root,
    baseCommitSha,
    changedFiles: ['Assets/Scripts/Core/NewScript.cs'],
    existingPaths: ['Assets/Scripts/Core/Existing.cs'],
    isUnity: true,
  });
  assert.equal(legacyDirCheck.status, 'passed');
});

test('brownfield guardedResolveLlm enforces global 429 backoff, blocks insufficient_quota, and links telemetry spans', async () => {
  let calls = 0;
  const engine = {
    activeControllers: new Map(),
    pauseRequested: new Set(),
    store: { appendAuditEvent() {} },
    persistRun: async () => {},
    resolveLlm() {
      return {
        model: 'stub-model',
        baseUrl: 'https://llm.local.invalid/v1',
        async chat() {
          calls += 1;
          if (calls === 1) {
            throw Object.assign(new Error('HTTP 429 Too Many Requests'), { httpStatus: 429, retryAfter: '0.2' });
          }
          if (calls === 2) {
            return {
              content: 'ok',
              usage: { inputTokens: null, outputTokens: null, usageKnown: false },
              receipt: { model: 'stub-model', inputTokens: null, outputTokens: null, usageKnown: false },
            };
          }
          throw Object.assign(new Error('You exceeded your current quota'), { httpStatus: 429, code: 'insufficient_quota' });
        },
      };
    },
  };
  const project = { id: 'p-rl', source: { content: 'req' } };
  const run = { id: 'r-rl', projectId: 'p-rl', createdAt: new Date().toISOString(), brownfieldState: {} };
  const { ctx } = initBrownfieldExecutionState(engine, { projectId: 'p-rl', runId: 'r-rl', project, run });
  ctx.telemetryRef.activeSpanId = 'sp-coding-1';
  ctx.telemetryRef.currentAttemptId = 'att-coding-1';

  const llm = ctx.guardedResolveLlm('coding', { nodeId: 'coding', taskId: 'TASK-1' });
  await assert.rejects(llm.chat({ messages: [{ role: 'user', content: 'hi' }] }), err => err.failureClass === 'quota_rate_limit');

  // Force backoff delay short so test runs fast while still measuring real wait_ms.
  ctx.state.rateLimitBackoff.blockedUntilMs = Date.now() + 30;
  const okRes = await llm.chat({ messages: [{ role: 'user', content: 'retry' }] });
  assert.equal(okRes.content, 'ok');

  // Hit insufficient_quota -> permanently pauses further calls without touching provider again.
  await assert.rejects(llm.chat({ messages: [{ role: 'user', content: 'quota' }] }), err => err.failureClass === 'quota_rate_limit');
  const callsBeforeBlocked = calls;
  await assert.rejects(llm.chat({ messages: [{ role: 'user', content: 'after quota' }] }), err => err.code === 'insufficient_quota');
  assert.equal(calls, callsBeforeBlocked, 'insufficient_quota must block further model calls immediately');

  const modelSpans = ctx.state.supervisorSpans.filter(s => s.phase === 'model_call');
  assert.equal(modelSpans.length, 4);
  assert.equal(modelSpans[0].failure_class, 'quota_rate_limit');
  assert.equal(modelSpans[0].parent_span_id, 'sp-coding-1');
  assert.equal(modelSpans[0].attempt_id, 'att-coding-1');
  assert.equal(modelSpans[1].input_tokens, null);
  assert.equal(modelSpans[1].unknown_reason, 'provider_omitted_usage');
  assert.ok(modelSpans[1].wait_ms >= 10);
});
