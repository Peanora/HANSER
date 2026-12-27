import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { buildPmPlanMessages } from '../lib/agentic/prompts/planning.mjs';
import {
  MAX_TASK_WRITE_PATHS,
  REPOSITORY_LAYERED_MAX_WRITE_PATHS,
  generatePmTaskPlan,
} from '../lib/agentic/planning.mjs';
import { runLayeredBrownfieldCoding } from '../lib/agentic/parallel-coder.mjs';
import { evaluateReworkTopology } from '../lib/agentic/workflow/brownfield-runner.mjs';

const execFileAsync = promisify(execFile);

async function git(cwd, args) {
  const { stdout } = await execFileAsync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  return stdout.trim();
}

async function initTempRepo(prefix, files) {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  await git(dir, ['init', '-b', 'main']);
  await git(dir, ['config', 'user.name', 'Test User']);
  await git(dir, ['config', 'user.email', 'test@local.invalid']);
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, content, 'utf8');
  }
  await git(dir, ['add', '-A']);
  await git(dir, ['commit', '-m', 'chore: initial commit']);
  const head = await git(dir, ['rev-parse', 'HEAD']);
  return { dir, head };
}

function makeWriteAndFinishLlm(fileMapByAttempt) {
  let attempt = 0;
  return () => {
    const currentAttempt = attempt;
    attempt += 1;
    let step = 0;
    return {
      async chat({ messages }) {
        step += 1;
        const plan = fileMapByAttempt[Math.min(currentAttempt, fileMapByAttempt.length - 1)];
        const entry = typeof plan === 'function' ? plan({ step, messages, attempt: currentAttempt }) : plan;
        if (step === 1) {
          return {
            content: '',
            toolCalls: [{
              id: `w-${currentAttempt}-${step}`,
              function: { name: 'write_file', arguments: JSON.stringify(entry) },
            }],
            receipt: { model: 'mock', inputTokens: 10, outputTokens: 10, durationMs: 5 },
          };
        }
        return {
          content: '',
          toolCalls: [{
            id: `f-${currentAttempt}-${step}`,
            function: { name: 'finish', arguments: JSON.stringify({ summary: `done attempt ${currentAttempt}` }) },
          }],
          receipt: { model: 'mock', inputTokens: 5, outputTokens: 5, durationMs: 2 },
        };
      },
    };
  };
}

test('repository planner uses vertical-slice guidance and allows up to 6 writePaths per layered task without relaxing greenfield limit', async () => {
  assert.equal(MAX_TASK_WRITE_PATHS, 3);
  assert.equal(REPOSITORY_LAYERED_MAX_WRITE_PATHS, 6);

  const spec = {
    title: 'Aegis Bastion Core',
    summary: 'Unity 6 dual-camera tactical defense',
    persistenceRequired: true,
    requirements: [
      { id: 'REQ-001', title: 'Flow field', description: 'Dynamic pathfinding' },
      { id: 'REQ-002', title: 'Power grid', description: 'Connected grid solver' },
    ],
  };
  const messages = buildPmPlanMessages({
    requirements: 'Build flow field and power grid with colocated tests',
    spec,
    repository: {
      techStack: 'unity',
      existingPaths: ['Core/Aegis.Core.csproj', 'Tests/Aegis.Tests.csproj'],
      entryPoints: ['Assets/Scripts/GameEntry.cs'],
      testCommands: ['dotnet test'],
    },
  });
  const sys = messages[0].content;
  assert.match(sys, /vertical-slice incremental/u);
  assert.match(sys, /up to 6 writePaths per task/u);
  assert.match(sys, /NEVER defer unit\/EditMode tests/u);
  assert.match(sys, /NEVER create coding tasks purely for defense scripts/u);

  const mockPlan = {
    executionMode: 'layered',
    architecture: {
      overview: 'Pure C# core + Unity presentation',
      layers: [{ name: 'Core', responsibility: 'Simulation', files: ['Core/Grid.cs'] }],
      dataFlow: 'Command -> Simulation -> View',
      persistence: 'JSON snapshot',
      verificationStrategy: 'dotnet test',
    },
    tasks: [
      {
        id: 'TASK-001',
        title: '核心流场与防堵死引擎（含单测）',
        description: '实现网格、流场与单测',
        taskRole: 'foundation',
        phase: 'L0 核心底座',
        owner: '核心开发',
        dependsOn: [],
        requirementIds: ['REQ-001'],
        acceptance: ['dotnet test 通过'],
        writePaths: [
          'Core/Grid.cs',
          'Core/FlowField.cs',
          'Core/PathValidator.cs',
          'Core/SimulationContracts.cs',
          'Tests/FlowFieldTests.cs',
        ],
        ownedTestPath: 'Tests/FlowFieldTests.cs',
        sharedEntities: ['grid_cells'],
        inputs: ['spec.md'],
        outputs: ['Core/FlowField.cs'],
      },
      {
        id: 'TASK-002',
        title: '动态电网与电池调度（含单测）',
        description: '实现电网连通分量与电池调度及单测',
        taskRole: 'module',
        phase: 'L1 核心模块',
        owner: '系统开发',
        dependsOn: ['TASK-001'],
        requirementIds: ['REQ-002'],
        acceptance: ['dotnet test 通过'],
        writePaths: [
          'Core/PowerNode.cs',
          'Core/PowerGridSolver.cs',
          'Core/BatteryBank.cs',
          'Tests/PowerGridTests.cs',
        ],
        ownedTestPath: 'Tests/PowerGridTests.cs',
        sharedEntities: ['power_subnets'],
        inputs: ['Core/SimulationContracts.cs'],
        outputs: ['Core/PowerGridSolver.cs'],
      },
    ],
  };

  const plan = await generatePmTaskPlan({
    llm: {
      async chat() {
        return { content: JSON.stringify(mockPlan), receipt: { model: 'mock', inputTokens: 100, outputTokens: 100, durationMs: 10 } };
      },
    },
    requirements: 'Build flow field and power grid',
    spec,
    repository: {
      techStack: 'unity',
      existingPaths: ['Core/Aegis.Core.csproj'],
      entryPoints: [],
      testCommands: ['dotnet test'],
    },
  });

  assert.equal(plan.source, 'model');
  assert.equal(plan.structure.ok, true);
  assert.equal(plan.structure.maxWritePathsPerTask, 6);
  assert.deepEqual(plan.structure.oversizedTaskIds, []);
  assert.equal(plan.tasks[0].writePaths.length, 5);
});

test('runLayeredBrownfieldCoding verifies each layer incrementally, repairs a broken L0 via topology router before unlocking L1', async t => {
  const repo = await initTempRepo('tf-dyn-repair-', {
    'package.json': JSON.stringify({ name: 'dyn-repair', type: 'module', scripts: { test: 'node --test' } }, null, 2),
    'src/core.mjs': 'export function score(x) { return x * 2; }\n',
    'src/ui.mjs': 'import { score } from "./core.mjs";\nexport function render(x) { return `score=${score(x)}`; }\n',
    'test/core.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { score } from "../src/core.mjs";\ntest("core", () => { assert.equal(score(3), 6); });\n',
  });
  const worktreesRoot = await mkdtemp(path.join(os.tmpdir(), 'tf-wt-dyn-repair-'));
  t.after(async () => {
    await rm(worktreesRoot, { recursive: true, force: true });
    await rm(repo.dir, { recursive: true, force: true });
  });

  const tasks = [
    { id: 'T1', title: 'Upgrade core multiplier', writePaths: ['src/core.mjs', 'test/core.test.mjs'], dependsOn: [] },
    { id: 'T2', title: 'Update ui renderer', writePaths: ['src/ui.mjs'], dependsOn: ['T1'] },
  ];

  const executionOrder = [];
  let t1Calls = 0;
  const llmForRole = (_role, task) => {
    let step = 0;
    return {
      async chat() {
        step += 1;
        if (step === 1) {
          if (task.id === 'T1') {
            t1Calls += 1;
            executionOrder.push(`T1#${t1Calls}`);
            // First attempt introduces a bug (returns x * 3 while test expects x * 2); repair fixes it
            const content = t1Calls === 1
              ? 'export function score(x) { return x * 999; }\n'
              : 'export function score(x) { return x * 2; }\nexport const verified = true;\n';
            return {
              content: '',
              toolCalls: [{ id: `t1-${t1Calls}`, function: { name: 'write_file', arguments: JSON.stringify({ path: 'src/core.mjs', content }) } }],
              receipt: { model: 'mock', inputTokens: 10, outputTokens: 10, durationMs: 5 },
            };
          }
          executionOrder.push('T2');
          return {
            content: '',
            toolCalls: [{
              id: 't2-1',
              function: {
                name: 'write_file',
                arguments: JSON.stringify({
                  path: 'src/ui.mjs',
                  content: 'import { score } from "./core.mjs";\nexport function render(x) { return `SCORE:${score(x)}`; }\n',
                }),
              },
            }],
            receipt: { model: 'mock', inputTokens: 10, outputTokens: 10, durationMs: 5 },
          };
        }
        return {
          content: '',
          toolCalls: [{ id: `fin-${task.id}-${t1Calls}`, function: { name: 'finish', arguments: JSON.stringify({ summary: 'done' }) } }],
          receipt: { model: 'mock', inputTokens: 5, outputTokens: 5, durationMs: 2 },
        };
      },
    };
  };

  const transitions = [];
  const out = await runLayeredBrownfieldCoding({
    llmForRole,
    repoPath: repo.dir,
    requirements: 'Keep core passing and update ui',
    tasks,
    worktreesRoot,
    runId: 'dyn-repair-run',
    onTopologyTransition: entry => transitions.push(entry),
  });

  assert.equal(out.ok, true, out.summary);
  // L0 failed once, repaired BEFORE T2 ever ran
  assert.deepEqual(executionOrder, ['T1#1', 'T1#2', 'T2']);
  assert.equal(out.layerCheckpoints.length, 2);
  assert.equal(out.layerCheckpoints[0].layer, 0);
  assert.equal(out.layerCheckpoints[0].repaired, true);
  assert.equal(out.layerCheckpoints[1].layer, 1);
  assert.equal(out.layerCheckpoints[1].ok, true);
  assert.ok(transitions.length >= 1);
  assert.equal(transitions[0].layer, 0);
  const uiCode = await readFile(path.join(out.worktreePath, 'src/ui.mjs'), 'utf8');
  assert.match(uiCode, /SCORE:/u);
});

test('runLayeredBrownfieldCoding fails closed at broken L0 without executing downstream L1 when repair budget is 0', async t => {
  const repo = await initTempRepo('tf-dyn-stop-', {
    'package.json': JSON.stringify({ name: 'dyn-stop', type: 'module', scripts: { test: 'node --test' } }, null, 2),
    'src/core.mjs': 'export const VALUE = 1;\n',
    'src/next.mjs': 'export const NEXT = 1;\n',
    'test/core.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { VALUE } from "../src/core.mjs";\ntest("val", () => { assert.equal(VALUE, 1); });\n',
  });
  const worktreesRoot = await mkdtemp(path.join(os.tmpdir(), 'tf-wt-dyn-stop-'));
  t.after(async () => {
    await rm(worktreesRoot, { recursive: true, force: true });
    await rm(repo.dir, { recursive: true, force: true });
  });

  const tasks = [
    { id: 'T1', title: 'Break core', writePaths: ['src/core.mjs'], dependsOn: [] },
    { id: 'T2', title: 'Should not run', writePaths: ['src/next.mjs'], dependsOn: ['T1'] },
  ];

  let t2Called = false;
  const llmForRole = (_role, task) => {
    if (task.id === 'T2') t2Called = true;
    return makeWriteAndFinishLlm([{ path: 'src/core.mjs', content: 'export const VALUE = 999;\n' }])();
  };

  const out = await runLayeredBrownfieldCoding({
    llmForRole,
    repoPath: repo.dir,
    requirements: 'Test fail-closed layer gate',
    tasks,
    worktreesRoot,
    runId: 'dyn-stop-run',
    maxLayerReworkRounds: 0,
  });

  assert.equal(out.ok, false);
  assert.equal(t2Called, false, 'Downstream layer T2 must not run after L0 fails its gate');
  assert.equal(out.layerCheckpoints.length, 1);
  assert.equal(out.layerCheckpoints[0].ok, false);
});

test('runLayeredBrownfieldCoding dynamically degrades parallel merge conflict into serial_conflict_recovery', async t => {
  const repo = await initTempRepo('tf-dyn-conflict-', {
    'package.json': JSON.stringify({ name: 'dyn-conflict', type: 'module', scripts: { test: 'node --test' } }, null, 2),
    'src/a.mjs': 'export const A = 1;\n',
    'src/b.mjs': 'export const B = 1;\n',
    'src/shared.mjs': 'export const TAG = "base";\n',
    'test/check.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { TAG } from "../src/shared.mjs";\ntest("tag", () => { assert.ok(TAG.includes("resolved")); });\n',
  });
  const worktreesRoot = await mkdtemp(path.join(os.tmpdir(), 'tf-wt-dyn-conflict-'));
  t.after(async () => {
    await rm(worktreesRoot, { recursive: true, force: true });
    await rm(repo.dir, { recursive: true, force: true });
  });

  // Disjoint declared writePaths so they enter parallelBatch, but both touch src/shared.mjs (enforceWriteScope: false)
  // to force a real Git merge conflict and verify dynamic serial_conflict_recovery!
  const tasks = [
    { id: 'P1', title: 'Parallel worker 1', writePaths: ['src/a.mjs'], dependsOn: [] },
    { id: 'P2', title: 'Parallel worker 2', writePaths: ['src/b.mjs'], dependsOn: [] },
  ];

  let p2Count = 0;
  const llmForRole = (_role, task) => {
    let step = 0;
    return {
      async chat() {
        step += 1;
        if (step === 1) {
          if (task.id === 'P1') {
            return {
              content: '',
              toolCalls: [{ id: 'p1-w', function: { name: 'write_file', arguments: JSON.stringify({ path: 'src/shared.mjs', content: 'export const TAG = "p1";\n' }) } }],
              receipt: { model: 'mock', inputTokens: 10, outputTokens: 10, durationMs: 5 },
            };
          }
          p2Count += 1;
          const tag = p2Count === 1 ? 'p2-conflict' : 'p1+p2-resolved';
          return {
            content: '',
            toolCalls: [{ id: `p2-w-${p2Count}`, function: { name: 'write_file', arguments: JSON.stringify({ path: 'src/shared.mjs', content: `export const TAG = "${tag}";\n` }) } }],
            receipt: { model: 'mock', inputTokens: 10, outputTokens: 10, durationMs: 5 },
          };
        }
        return {
          content: '',
          toolCalls: [{ id: `fin-${task.id}-${p2Count}`, function: { name: 'finish', arguments: JSON.stringify({ summary: 'done' }) } }],
          receipt: { model: 'mock', inputTokens: 5, outputTokens: 5, durationMs: 2 },
        };
      },
    };
  };

  const out = await runLayeredBrownfieldCoding({
    llmForRole,
    repoPath: repo.dir,
    requirements: 'Resolve conflicting edits dynamically',
    tasks,
    worktreesRoot,
    runId: 'dyn-conflict-run',
    enforceWriteScope: false,
  });

  assert.equal(out.ok, true, out.summary);
  assert.ok(out.topologyTransitions.some(tr => tr.toMode === 'serial_conflict_recovery' && tr.action === 'serialize_conflicting_tasks'));
  assert.ok(out.parallelSummary.fallbackTaskIds.includes('P2'));
  const shared = await readFile(path.join(out.worktreePath, 'src/shared.mjs'), 'utf8');
  assert.match(shared, /p1\+p2-resolved/u);
});

test('evaluateReworkTopology passes real metrics/budget to recomputeRuntimeTopology and triggers circuit break & diagnostic assist', () => {
  const ctx = {
    engine: { maxBrownfieldInputTokens: 100_000 },
    state: { topologyDecision: { mode: 'single_agent' }, topologyHistory: [] },
    run: { topologyDecision: null, topologyHistory: [] },
    contextTelemetry: { snapshot: () => ({ totalActualInputTokens: 50_000 }) },
  };

  // Same error repeated -> diagnostic_assist (does not stop yet, records history)
  const diag = evaluateReworkTopology(ctx, 1, 'api_test:same-error', 'api_test:same-error');
  assert.equal(diag.stop, false);
  assert.equal(diag.decision.mode, 'diagnostic_assist');
  assert.equal(diag.decision.action, 'add_readonly_diagnostician');
  assert.equal(ctx.run.topologyHistory.length, 1);

  // 3+ verification failures -> escalate_roundtable -> stops blind rework
  const escalated = evaluateReworkTopology(ctx, 2, 'api_test:err-3', 'api_test:err-2');
  assert.equal(escalated.stop, true);
  assert.equal(escalated.decision.action, 'escalate_roundtable');
  assert.equal(ctx.run.topologyHistory.length, 2);

  // Exhausted token budget (< 5% remaining) -> circuit_break_pause -> stops rework
  ctx.contextTelemetry = { snapshot: () => ({ totalActualInputTokens: 97_000 }) };
  const broken = evaluateReworkTopology(ctx, 0, 'api_test:err-budget', '');
  assert.equal(broken.stop, true);
  assert.equal(broken.decision.circuitBroken, true);
  assert.equal(broken.decision.action, 'circuit_break_pause');
});

test('a second authorized layer repair must pass before dependent work starts', async t => {
  const repo = await initTempRepo('hanser-budget-', {
    'package.json': JSON.stringify({ type: 'module', scripts: { test: 'node --test' } }),
    'src/core.mjs': 'export const n = 0;\n',
    'test/core.test.mjs': 'import { n } from "../src/core.mjs"; import assert from "node:assert/strict"; assert.equal(n, 3);\n',
  });
  const worktreesRoot = await mkdtemp(path.join(os.tmpdir(), 'hanser-budget-wt-'));
  t.after(async () => {
    await rm(worktreesRoot, { recursive: true, force: true, maxRetries: 3 });
    await rm(repo.dir, { recursive: true, force: true, maxRetries: 3 });
  });
  const calls = [];
  const core = makeWriteAndFinishLlm([1, 2, 3].map(n => ({ path: 'src/core.mjs', content: 'export const n = ' + n + ';\n' })));
  const ui = makeWriteAndFinishLlm([{ path: 'src/ui.mjs', content: 'export const ready = true;\n' }]);
  const out = await runLayeredBrownfieldCoding({
    llmForRole: (_, task) => { calls.push(task.id); return task.id === 'core' ? core() : ui(); },
    tasks: [
      { id: 'core', title: 'Set n to 3', writePaths: ['src/core.mjs'], dependsOn: [] },
      { id: 'ui', title: 'Expose readiness', writePaths: ['src/ui.mjs'], dependsOn: ['core'] },
    ],
    requirements: 'Set n to 3 and expose readiness', repoPath: repo.dir, worktreesRoot,
    runId: 'layer-budget', maxLayerReworkRounds: 2,
  });
  assert.deepEqual(calls, ['core', 'core', 'core', 'ui']);
  assert.equal(out.ok, true);
  assert.equal(out.layerCheckpoints[0].repairRounds, 2);
  assert.equal(out.layerCheckpoints.at(-1).headCommitSha, out.headCommitSha);
});
