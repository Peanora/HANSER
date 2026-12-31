import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildBrownfieldMessages } from '../../../lib/agentic/brownfield/messages.mjs';
import { normalizeWorkflowGraphDraft } from '../../../lib/agentic/workflow-validator.mjs';
import { migrateLegacyDefaultBudgets, repositoryDefaultsForRetry } from '../../../lib/agentic/workflow/repository-defaults.mjs';
import { diagnose } from '../../../lib/agentic/workflow/supervisor-diagnosis.mjs';
import { createTeamTaskQueueAdapter } from '../../../lib/agentic/workflow/task-queue-adapter.mjs';
import { openTaskQueueRuntime } from '../../../lib/agentic/workflow/task-queue-runtime.mjs';
import { createDefaultWorkflowGraphDraft } from '../../../lib/core/contracts.mjs';

const HEAD = 'a'.repeat(40);
const OTHER_HEAD = 'b'.repeat(40);

test('repair messages keep supervisor instructions, human directives, Unity guidance and prevent stale handoff leaks', () => {
  const worker = {
    id: 'R1-T1',
    title: '修复 HUD 显示',
    owner: 'dev-ui',
    repairCard: true,
    writePaths: ['Assets/Scripts/Ui.cs'],
    acceptance: ['复验原失败项 Scene.Hud'],
    failure: 'Scene.Hud Expected: enabled But was: disabled',
    reason: '主管根因：CanvasGroup.alpha 未在 Reset 后恢复',
    instruction: '只在 Ui.cs 中恢复 CanvasGroup.alpha，不要改动测试',
    caseNames: ['Scene.Hud'],
    faultLabels: ['Scene.Hud'],
    repairHandoff: { candidate: HEAD, executionId: 'exec-1', failures: [{ name: 'Scene.Hud', diagnostic: 'alpha=0' }] },
  };
  const requirements = [
    '原始超长背景\n'.repeat(200),
    '## 人工补充指令\n保留原有字体层级，禁止替换 Shader。',
    '## 主管自动返工\n- [Assets/Scripts/Ui.cs] HUD 不可见\n- [Assets/Scripts/Other.cs] 无关模块告警',
  ].join('\n\n');
  const spec = {
    title: 'Demo',
    summary: 'Summary',
    presentationSpec: {
      profile: 'rich',
      visualSystem: { direction: '低饱和写实工业风', consistencyRules: ['保持主视觉清晰'] },
      surfaces: [],
      stateToViewBindings: [],
      scenarios: [],
    },
  };

  const validMessages = buildBrownfieldMessages({
    requirements,
    inspection: { techStack: 'unity', existingPaths: ['Assets/Scripts/Ui.cs'], defaultBranch: 'main', entryPoints: [] },
    worktree: { baseCommitSha: HEAD },
    resolvedVerify: 'node scripts/run-unity-tests.mjs',
    allowedWritePaths: worker.writePaths,
    spec,
    taskPlan: { tasks: [worker] },
    worker,
  });
  const validPayload = JSON.parse(validMessages[1].content);
  assert.deepEqual(validPayload.repairHandoff, worker.repairHandoff);
  assert.equal('repairHandoff' in validPayload.repairPacket, false);
  assert.match(validPayload.repairPacket.supervisorReason, /CanvasGroup\.alpha/u);
  assert.match(validPayload.repairPacket.supervisorInstruction, /不要改动测试/u);
  assert.match(validPayload.repairPacket.directives, /保留原有字体层级/u);
  assert.match(validPayload.repairPacket.directives, /Ui\.cs/u);
  assert.doesNotMatch(validPayload.repairPacket.directives, /Other\.cs/u);
  assert.ok(validPayload.unityTestGuidance);
  assert.ok(validPayload.presentationSpec);

  const staleMessages = buildBrownfieldMessages({
    requirements,
    inspection: { techStack: 'unity', existingPaths: ['Assets/Scripts/Ui.cs'], defaultBranch: 'main', entryPoints: [] },
    worktree: { baseCommitSha: OTHER_HEAD },
    resolvedVerify: 'node scripts/run-unity-tests.mjs',
    allowedWritePaths: worker.writePaths,
    spec,
    taskPlan: { tasks: [worker] },
    worker,
  });
  const stalePayload = JSON.parse(staleMessages[1].content);
  assert.equal(stalePayload.repairHandoff, undefined);
  assert.equal(stalePayload.repairPacket.repairHandoff, undefined);
});

test('supervisor diagnosis protects active fixedOwner, blocks sealed task hijacking, and keeps inherited paths out of amendments', async () => {
  const activeRepair = {
    id: 'R1-T1',
    title: '修复核心逻辑',
    owner: 'dev-core',
    fixedOwner: true,
    writePaths: ['src/core-a.mjs'],
    sourceTaskIds: ['T1'],
  };
  const ctx = {
    run: { dispatchPolicy: 'supervisor-v1', enableAutoRework: true },
    graph: { failFast: false },
    ac: new AbortController(),
    tracer: { log() {} },
    state: {
      brownfield: { headCommitSha: HEAD },
      directorSpecialists: ['dev-other'],
      taskPlan: {
        tasks: [
          { id: 'T1', owner: 'dev-core', fixedOwner: true, writePaths: ['src/core-a.mjs', 'src/core-b.mjs'] },
          { id: 'T2', owner: 'dev-other', writePaths: ['src/unrelated.mjs'] },
        ],
      },
      taskLedger: [
        { id: 'R1-T1', owner: 'dev-core', writePaths: ['src/core-a.mjs'] },
        { id: 'T2', owner: 'dev-other', writePaths: ['src/unrelated.mjs'] },
      ],
    },
  };

  // Active fixedOwner must never be overwritten by taskLedger summaries.
  await assert.rejects(
    diagnose(ctx, [activeRepair], 'src/core-a.mjs failed', async () => ({
      action: 'repair',
      taskIds: ['R1-T1'],
      reason: '尝试更换固定负责人',
      assignments: [{ taskId: 'R1-T1', owner: 'dev-other', writePaths: ['src/core-a.mjs'] }],
    })),
    /固定负责人/u,
  );

  // Unrelated sealed tasks in taskLedger/taskPlan cannot be selected via repair.
  await assert.rejects(
    diagnose(ctx, [activeRepair], 'src/unrelated.mjs failed', async () => ({
      action: 'repair',
      taskIds: ['T2'],
      reason: '尝试绕过 recall 直接选封存任务',
      assignments: [{ taskId: 'T2', owner: 'dev-other', writePaths: ['src/unrelated.mjs'] }],
    })),
    { code: 'supervisor_handoff_invalid' },
  );

  // Duplicate aliases resolving to the same active card must be rejected.
  await assert.rejects(
    diagnose(ctx, [activeRepair], 'src/core-a.mjs failed', async () => ({
      action: 'repair',
      taskIds: ['R1-T1', 'T1'],
      reason: '重复引用原卡与修复卡',
    })),
    { code: 'supervisor_handoff_invalid' },
  );

  // Citing uniquely superseded source ID resolves to active card and inherits sibling
  // writePaths for validation without polluting approvedAmendmentPaths.
  const ok = await diagnose(ctx, [activeRepair], 'src/core-b.mjs failed', async () => ({
    action: 'repair',
    taskIds: ['T1'],
    reason: '根因在原任务 T1 所属兄弟文件 src/core-b.mjs',
    assignments: [{ taskId: 'T1', owner: 'dev-core', writePaths: ['src/core-b.mjs'], instruction: '修 core-b' }],
  }));
  assert.equal(ok.selected.length, 1);
  assert.equal(ok.selected[0].id, 'R1-T1');
  assert.deepEqual(ok.selected[0].repairPaths, ['src/core-b.mjs']);
  assert.equal(ok.selected[0].approvedAmendmentPaths, undefined);
});

test('workflow graph JSON round-trip preserves unlimited maxReworkRounds/maxRetries and recognizes legacy defaults', () => {
  const draft = createDefaultWorkflowGraphDraft({ projectId: 'proj-unlimited', executionMode: 'brownfield' });
  assert.equal(draft.maxReworkRounds, Infinity);
  assert.ok(draft.nodes.every(node => node.maxRetries === Infinity));

  const roundTripped = normalizeWorkflowGraphDraft(JSON.parse(JSON.stringify(draft)), 'proj-unlimited');
  assert.equal(roundTripped.maxReworkRounds, Infinity);
  assert.ok(roundTripped.nodes.every(node => node.maxRetries === Infinity));

  const greenfieldOverlay = createDefaultWorkflowGraphDraft({ projectId: 'proj-unlimited' });
  const legacyOverlayGraph = {
    ...greenfieldOverlay,
    executionMode: 'brownfield',
    targetRepoPath: 'E:/repo',
    sourceCommit: HEAD,
    maxReworkRounds: 3,
    nodes: greenfieldOverlay.nodes.map(node => ({ ...node, maxRetries: 2 })),
  };
  const repaired = repositoryDefaultsForRetry(
    { getWorkflowDraft: () => null },
    { projectId: 'proj-unlimited', executionMode: 'brownfield', targetRepoPath: 'E:/repo', sourceCommit: HEAD, workflowGraph: legacyOverlayGraph },
  );
  assert.ok(repaired);
  assert.equal(repaired.maxReworkRounds, Infinity);
  assert.equal(repaired.nodes.find(n => n.id === 'e2e_test').enabled, false);

  const migrated = migrateLegacyDefaultBudgets(
    { getWorkflowDraft: () => null },
    {
      projectId: 'proj-unlimited',
      executionMode: 'brownfield',
      workflowVersionTag: 'draft',
      dispatchPolicy: 'supervisor-v1',
      workflowGraph: {
        ...draft,
        continuousRework: true,
        maxReworkRounds: 3,
        nodes: draft.nodes.map(node => ({ ...node, maxRetries: 2 })),
      },
    },
  );
  assert.equal(migrated.maxReworkRounds, Infinity);
  assert.ok(migrated.nodes.every(node => node.maxRetries === Infinity));
});

test('team task queue keeps maxAttempts unlimited when workerRounds is omitted even after prior attempts', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'hanser-queue-unlimited-'));
  const runtime = openTaskQueueRuntime(path.join(dir, 'queue.sqlite'));
  t.after(async () => {
    runtime.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 4 });
  });
  const adapter = createTeamTaskQueueAdapter({ runtime, runId: 'run-unlimited', mode: 'enforced' });
  adapter.initialize([{ id: 'T-retry', owner: 'dev-a', attempts: 2, writePaths: ['src/a.mjs'] }]);
  assert.equal(runtime.getTask('run-unlimited', 'T-retry').maxAttempts, Infinity);
  adapter.stopAllHeartbeats();
});
