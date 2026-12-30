import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSupervisorContextBundle, upsertSupervisorFact } from '../../../lib/agentic/workflow/supervisor-context.mjs';
import { runSupervisorAgent } from '../../../lib/agentic/workflow/supervisor-agent.mjs';

const HEAD = 'd'.repeat(40);

function context() {
  const ctx = {
    projectId: 'rag-project',
    runId: 'rag-run',
    requirements: '界面失败必须给出可追踪的验证结果。',
    graph: { sourceCommit: HEAD },
    state: {
      brownfield: { headCommitSha: HEAD },
      taskPlan: { tasks: [{ id: 'TASK-UI', title: '修复面板', writePaths: ['src/ui.mjs'] }] },
      designReview: { testPlan: { testMatrix: [{ id: 'TEST-UI-1', scenario: '面板渲染' }] } },
    },
  };
  upsertSupervisorFact(ctx, {
    kind: 'defect',
    factId: 'BUG-UI-1',
    taskId: 'TASK-UI',
    gitCommit: HEAD,
    source: { kind: 'file', path: 'src/ui.mjs' },
    payload: {
      title: '面板空白', symptom: 'render returned null', path: 'src/ui.mjs',
      testId: 'TEST-UI-1', updatedAt: new Date().toISOString(),
    },
  });
  upsertSupervisorFact(ctx, {
    kind: 'defect',
    factId: 'BUG-OTHER-RUN',
    runId: 'other-run',
    gitCommit: HEAD,
    payload: { title: '其他运行的错误', path: 'src/other.mjs' },
  });
  return ctx;
}

test('ContextBundle retrieves a bounded union for failure, file, and test selectors with freshness', () => {
  const bundle = buildSupervisorContextBundle(context(), {
    taskId: 'TASK-UI',
    failure: { key: 'BUG-UI-1', message: '面板空白' },
    files: ['src/ui.mjs'],
    testIds: ['TEST-UI-1'],
    requireCommitMatch: true,
    maxFacts: 8,
    maxChars: 5000,
  });
  assert.equal(bundle.status, 'grounded');
  assert.deepEqual(bundle.retrieval.task_ids, ['TASK-UI']);
  assert.ok(bundle.retrieval.failure_terms.includes('BUG-UI-1'));
  assert.deepEqual(bundle.retrieval.file_paths, ['src/ui.mjs']);
  assert.deepEqual(bundle.retrieval.test_ids, ['TEST-UI-1']);
  assert.ok(bundle.fact_ids.includes('BUG-UI-1'));
  assert.ok(!bundle.fact_ids.includes('BUG-OTHER-RUN'));
  const defect = bundle.facts.find(f => f.fact_id === 'BUG-UI-1');
  assert.equal(defect.source.path, 'src/ui.mjs');
  assert.equal(defect.source.commit, HEAD);
  assert.equal(defect.freshness.commit_match, true);
  assert.ok(['fresh', 'version_bound'].includes(defect.freshness.state));
});

test('original-message supervisor decisions receive a freshly rebuilt ContextBundle', async () => {
  const ctx = context();
  ctx.ac = new AbortController();
  ctx.tracer = { log() {} };
  let seen = null;
  const llm = {
    model: 'offline-test',
    chat: async ({ messages }) => {
      seen = JSON.parse(messages.at(-1).content);
      return { content: JSON.stringify({ action: 'hold', reason: '已读取事实' }) };
    },
  };
  await runSupervisorAgent(ctx, {
    llm,
    purpose: 'test_context_recall',
    input: {
      taskId: 'TASK-UI',
      failure: { key: 'BUG-UI-1' },
      files: ['src/ui.mjs'],
      testIds: ['TEST-UI-1'],
    },
    original: [{ role: 'system', content: 'return handoff' }, { role: 'user', content: 'task input' }],
    revision: { commit: HEAD },
  });
  assert.equal(seen.contextBundle.retrieval.run_id, 'rag-run');
  assert.deepEqual(seen.contextBundle.retrieval.file_paths, ['src/ui.mjs']);
  assert.ok(seen.contextBundle.fact_ids.includes('BUG-UI-1'));
  assert.equal(seen.contextBundle.facts.find(f => f.fact_id === 'BUG-UI-1').freshness.commit_match, true);
});
