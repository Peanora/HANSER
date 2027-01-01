import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildBrownfieldMessages } from '../../../lib/agentic/brownfield/messages.mjs';
import { runVisualCritiqueLoop } from '../../../lib/agentic/acceptance/visual-critic.mjs';
import { createNativeCoder } from '../../../desktop/cli/native-coder.mjs';
import { normalizeWorkflowGraphDraft } from '../../../lib/agentic/workflow-validator.mjs';
import { planRepairCards } from '../../../lib/agentic/workflow/company-routing.mjs';
import { classifyFailure } from '../../../lib/agentic/workflow/failure-policy.mjs';
import { migrateLegacyDefaultBudgets, repositoryDefaultsForRetry } from '../../../lib/agentic/workflow/repository-defaults.mjs';
import { evaluateScopeAmendment } from '../../../lib/agentic/workflow/scope-amendment.mjs';
import { diagnose } from '../../../lib/agentic/workflow/supervisor-diagnosis.mjs';
import { infrastructureAction, recoveryDecision } from '../../../lib/agentic/workflow/supervisor-recovery.mjs';
import { createTeamTaskQueueAdapter } from '../../../lib/agentic/workflow/task-queue-adapter.mjs';
import { openTaskQueueRuntime } from '../../../lib/agentic/workflow/task-queue-runtime.mjs';
import { assertUnityRepairScope } from '../../../lib/agentic/workflow/unity-repair-scope.mjs';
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

  const codeOnlyWorker = {
    ...worker,
    title: '修复账本计算',
    failure: 'LedgerTests.Balance mismatch',
    reason: '扣款公式符号反了',
    instruction: '仅修正 Ledger.cs 扣款逻辑',
    writePaths: ['Assets/Scripts/Core/Ledger.cs'],
  };
  const codeOnlyMessages = buildBrownfieldMessages({
    requirements,
    inspection: { techStack: 'unity', existingPaths: ['Assets/Scripts/Core/Ledger.cs'], defaultBranch: 'main', entryPoints: [] },
    worktree: { baseCommitSha: HEAD },
    resolvedVerify: 'node scripts/run-unity-tests.mjs',
    allowedWritePaths: codeOnlyWorker.writePaths,
    spec,
    taskPlan: { tasks: [codeOnlyWorker] },
    worker: codeOnlyWorker,
  });
  const codeOnlyPayload = JSON.parse(codeOnlyMessages[1].content);
  assert.equal(codeOnlyPayload.presentationSpec, undefined);
  assert.ok(codeOnlyPayload.unityTestGuidance);
});

test('visual critique loop terminates cleanly without onRefine even when maxRounds is Infinity', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'hanser-visual-critic-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 4 }));
  let captures = 0;
  const result = await runVisualCritiqueLoop({
    url: 'http://127.0.0.1:0/',
    outputDir: dir,
    maxRounds: Infinity,
    captureFn: async () => {
      captures += 1;
      return { screenshots: [], telemetry: { nonBlankRatio: 0 }, pageErrors: [], consoleErrors: [] };
    },
    llm: {
      async chat() {
        return { content: JSON.stringify({ overallScore: 2, blockingDefects: ['blank'] }) };
      },
    },
  });
  assert.equal(result.passed, false);
  assert.equal(captures, 1);
  assert.equal(result.rounds.length, 1);
});

test('createNativeCoder inherits HANSER_NATIVE_CODER_CONTEXT_SOFT_CAP for seat rotation', async t => {
  const prev = process.env.HANSER_NATIVE_CODER_CONTEXT_SOFT_CAP;
  process.env.HANSER_NATIVE_CODER_CONTEXT_SOFT_CAP = '1234';
  const dir = await mkdtemp(path.join(os.tmpdir(), 'hanser-native-cap-'));
  t.after(async () => {
    if (prev === undefined) delete process.env.HANSER_NATIVE_CODER_CONTEXT_SOFT_CAP;
    else process.env.HANSER_NATIVE_CODER_CONTEXT_SOFT_CAP = prev;
    await rm(dir, { recursive: true, force: true, maxRetries: 4 });
  });
  let rotated = false;
  const nativeSessions = {
    open: () => ({ onEvent() {}, onReady() {}, info: {}, close() {}, signal: new AbortController().signal }),
    acquireSeat: () => ({
      conversationId: 'conv-1',
      handoffSummary: '',
      memoryContext: '',
      persistThread: false,
      release(_nextId, rotate) { rotated = Boolean(rotate); },
    }),
  };
  const coder = createNativeCoder({
    model: 'test-model',
    run: { id: 'run-cap', projectId: 'proj-cap' },
    nativeSessions,
    execute: async () => ({ text: 'checkpoint done', usage: { contextTokens: 1500, inputTokens: 1500, outputTokens: 10 }, conversationId: 'conv-1' }),
  });
  await coder.chat({
    purpose: 'coding',
    messages: [{ role: 'user', content: 'hi' }],
    nativeTask: { workspace: dir, repoPath: dir, taskId: 'T1', writePaths: [], canWrite: () => true, allowUnchanged: true },
  });
  assert.equal(rotated, true);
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

test('supervisor-diagnosed repair of newly added candidate tests is allowed while baseline and frozen tests stay blocked', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'hanser-new-test-repair-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 4 }));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@local.invalid', ...args], {
    cwd: dir,
    encoding: 'utf8',
    windowsHide: true,
  }).trim();
  git('init', '-q');
  await mkdir(path.join(dir, 'Assets/Tests/PlayMode'), { recursive: true });
  await mkdir(path.join(dir, 'Assets/Scripts'), { recursive: true });
  await writeFile(path.join(dir, 'Assets/Tests/PlayMode/BaselineTests.cs'), 'void Base() {}');
  await writeFile(path.join(dir, 'Assets/Scripts/Core.cs'), 'class Core {}');
  git('add', '.');
  git('commit', '-qm', 'base');
  await writeFile(path.join(dir, 'Assets/Tests/PlayMode/NewV23Tests.cs'), 'void NewCase() {}');
  git('add', '.');
  git('commit', '-qm', 'candidate');
  const head = git('rev-parse', 'HEAD');

  const newTest = 'Assets/Tests/PlayMode/NewV23Tests.cs';
  const baseTest = 'Assets/Tests/PlayMode/BaselineTests.cs';
  const coreFile = 'Assets/Scripts/Core.cs';
  const tasks = [
    { id: 'T-QA', owner: 'qa', writePaths: [newTest, baseTest], dependsOn: [] },
    { id: 'T-CORE', owner: 'dev', writePaths: [coreFile], dependsOn: [] },
  ];
  const makeCtx = (selectedPath, frozenTestPaths = []) => ({
    run: { dispatchPolicy: 'supervisor-v1', frozenTestPaths },
    graph: { targetRepoPath: dir },
    ac: new AbortController(),
    tracer: { log() {} },
    state: {
      repositoryProfile: { engine: 'unity' },
      brownfield: {
        worktreePath: dir,
        headCommitSha: head,
        inspection: { existingPaths: [baseTest, coreFile] },
      },
      taskPlan: { tasks },
      taskLedger: structuredClone(tasks),
    },
    resolveSupervisor: () => ({
      chat: async () => ({
        content: JSON.stringify({
          action: 'repair',
          taskIds: ['T-QA'],
          reason: '已核实生产逻辑正确，问题在测试前置条件',
          assignments: [{ taskId: 'T-QA', owner: 'qa', writePaths: [selectedPath], instruction: '修复测试前置条件，保留断言' }],
        }),
      }),
    }),
  });

  // 1) Newly added non-frozen candidate test diagnosed by supervisor -> ALLOWED
  const okCards = await planRepairCards(makeCtx(newTest), tasks, `${newTest}:10 Expected empty`, head);
  assert.equal(okCards.length, 1);
  assert.deepEqual(okCards[0].writePaths, [newTest]);

  // 2) Pre-existing baseline test -> STILL BLOCKED
  await assert.rejects(
    planRepairCards(makeCtx(baseTest), tasks, `${baseTest}:10 Expected empty`, head),
    { code: 'team_blocked' },
  );

  // 3) Explicitly frozen test -> STILL BLOCKED
  await assert.rejects(
    planRepairCards(makeCtx(newTest, [newTest]), tasks, `${newTest}:10 Expected empty`, head),
    { code: 'team_blocked' },
  );
});

test('candidate test failure text with domain words like 授权/权限/预算 does not trigger false host hold', () => {
  const testResult = {
    ok: false,
    actualExecuted: true,
    exitCode: 1,
    stdout: '[unity-tests] EditMode total=90 passed=88 failed=2 skipped=0',
    stderr: [
      '- FAIL NeonDistrict.Tests.Experience.WindowsEntryEditModeTests.WindowsPreflight:',
      'UnityEditor.Build.BuildFailedException : [RealisticAssetCatalogBaker] 只读校验失败。校验入口没有写入授权，已停止烘焙或构建。',
      'Error: EditMode 未全部通过，退出码 2',
    ].join('\n'),
  };
  const state = {
    brownfield: { headCommitSha: HEAD, testResult },
    recoveryLog: [],
  };
  const err = Object.assign(Error('集成测试失败 校验入口没有写入授权'), { code: 'coding_verification_failed' });

  assert.equal(infrastructureAction(state, err.message), null);
  assert.equal(classifyFailure({ error: Error('集成测试失败 校验入口没有写入授权'), nodeId: 'api_test', testResult }).failureClass, 'code_or_asset_defect');

  const decision = recoveryDecision({ state, run: { enableAutoRework: true }, graph: {} }, 'coding', err, { targetNodeId: 'coding', maxRounds: Infinity });
  assert.notEqual(decision.action, 'hold');
  assert.equal(decision.failureClass, 'code_or_asset_defect');

  // Genuine host license/permission errors without candidate test failures still hold.
  assert.equal(infrastructureAction({ brownfield: { testResult: { ok: false, stdout: '0 tests', stderr: 'license denied' } } }, 'failed'), 'hold');
  assert.equal(infrastructureAction({ brownfield: { testResult: { ok: true } }, mcpVerification: { ok: false } }, '权限不足'), 'hold');
});

test('assertUnityRepairScope allows approvedAmendmentPaths and Assets json data while keeping protected dirs blocked', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'hanser-unity-scope-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 4 }));
  await mkdir(path.join(dir, 'Assets/Resources/Data'), { recursive: true });
  await mkdir(path.join(dir, 'Assets/Scripts'), { recursive: true });
  await writeFile(path.join(dir, 'Assets/Resources/Data/game_catalog.json'), '{}');
  await writeFile(path.join(dir, 'Assets/Scripts/Shop.cs'), 'class Shop {}');

  const ctx = {
    run: {},
    state: {
      brownfield: { worktreePath: dir },
      frozenTestPaths: ['Assets/Tests/Frozen.cs'],
    },
  };
  assert.doesNotThrow(() => assertUnityRepairScope(ctx, [{
    id: 'R1-T1',
    unityRepair: true,
    writePaths: ['Assets/Scripts/Shop.cs'],
    approvedAmendmentPaths: ['Assets/Resources/Data/game_catalog.json'],
    repairPaths: ['Assets/Scripts/Shop.cs', 'Assets/Resources/Data/game_catalog.json'],
  }]));
  assert.throws(() => assertUnityRepairScope(ctx, [{
    id: 'R1-T2',
    unityRepair: true,
    writePaths: ['ProjectSettings/GraphicsSettings.asset'],
    repairPaths: ['ProjectSettings/GraphicsSettings.asset'],
  }]), { code: 'team_blocked' });
});

test('scope amendment accepts up to 8 unowned paths and diagnosis allows up to 3 inspect rounds', async t => {
  const paths = Array.from({ length: 8 }, (_, i) => `src/mod-${i}.mjs`);
  const evalOk = evaluateScopeAmendment({
    task: { id: 'T1', owner: 'dev', writePaths: ['src/index.mjs'] },
    allTasks: [{ id: 'T1', owner: 'dev', writePaths: ['src/index.mjs'] }],
    addPaths: paths,
    rationale: '跨模块修复',
    evidence: '测试日志定位 8 个文件',
    state: {},
  });
  assert.equal(evalOk.approved, true);
  assert.equal(evalOk.approvedPaths.length, 8);

  const dir = await mkdtemp(path.join(os.tmpdir(), 'hanser-multi-inspect-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 4 }));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@local.invalid', ...args], {
    cwd: dir,
    encoding: 'utf8',
    windowsHide: true,
  }).trim();
  git('init', '-q');
  await writeFile(path.join(dir, 'a.mjs'), 'export const a = 1;');
  await writeFile(path.join(dir, 'b.mjs'), 'export const b = 2;');
  git('add', '.');
  git('commit', '-qm', 'init');
  const head = git('rev-parse', 'HEAD');
  let calls = 0;
  const res = await diagnose(
    { state: { brownfield: { worktreePath: dir, headCommitSha: head } }, ac: new AbortController(), tracer: { log() {} } },
    [{ id: 'T1', owner: 'dev', writePaths: ['a.mjs', 'b.mjs'] }],
    'b.mjs failed',
    async () => {
      calls += 1;
      if (calls === 1) return { action: 'inspect', paths: ['a.mjs'] };
      if (calls === 2) return { action: 'inspect', paths: ['b.mjs'] };
      return { action: 'repair', taskIds: ['T1'], reason: '查证两轮后定位', assignments: [{ taskId: 'T1', writePaths: ['b.mjs'] }] };
    },
  );
  assert.equal(calls, 3);
  assert.deepEqual(res.selected[0].repairPaths, ['b.mjs']);
});

test('diagnose propagates inherited taskPlan paths into writePaths so narrowed unityRepair cards pass assertUnityRepairScope', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'hanser-inherited-unity-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 4 }));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@local.invalid', ...args], {
    cwd: dir,
    encoding: 'utf8',
    windowsHide: true,
  }).trim();
  git('init', '-q');
  await mkdir(path.join(dir, 'Assets/Scripts/Vehicles'), { recursive: true });
  await writeFile(path.join(dir, 'Assets/Scripts/Vehicles/Rover.cs'), 'class Rover {}');
  await writeFile(path.join(dir, 'Assets/Scripts/Vehicles/Drone.cs'), 'class Drone {}');
  git('add', '.');
  git('commit', '-qm', 'init');
  const head = git('rev-parse', 'HEAD');

  const ctx = {
    run: {},
    ac: new AbortController(),
    tracer: { log() {} },
    state: {
      brownfield: { worktreePath: dir, headCommitSha: head },
      taskPlan: {
        tasks: [{
          id: 'TASK-004',
          owner: '车辆工程师',
          writePaths: ['Assets/Scripts/Vehicles/Rover.cs', 'Assets/Scripts/Vehicles/Drone.cs'],
        }],
      },
    },
  };
  const narrowedPool = [{
    id: 'TASK-004',
    owner: '车辆工程师',
    unityRepair: true,
    writePaths: ['Assets/Scripts/Vehicles/Rover.cs'],
    repairPaths: ['Assets/Scripts/Vehicles/Rover.cs'],
  }];
  const res = await diagnose(
    ctx,
    narrowedPool,
    'Drone.cs wrong model binding',
    async () => ({
      action: 'repair',
      taskIds: ['TASK-004'],
      reason: 'Drone.cs 绑定错误资产',
      assignments: [{ taskId: 'TASK-004', writePaths: ['Assets/Scripts/Vehicles/Drone.cs'] }],
    }),
  );
  assert.deepEqual(res.selected[0].repairPaths, ['Assets/Scripts/Vehicles/Drone.cs']);
  assert.ok(res.selected[0].writePaths.includes('Assets/Scripts/Vehicles/Drone.cs'));
  assert.doesNotThrow(() => assertUnityRepairScope(ctx, res.selected));
});
