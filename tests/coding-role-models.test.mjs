import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { CODING_CAPABILITIES, inferTaskCapability } from '../lib/agentic/workflow/delegation.mjs';
import { AGENT_ROLES, CODING_CAPABILITY_ROLES, createAgentSettings } from '../lib/core/agent-settings.mjs';
import { createDesktopWorkflows } from '../desktop/cli/workflow.mjs';
import { createNativeSessions } from '../desktop/cli/native-coder.mjs';
import { runAgenticCoder } from '../lib/agentic/coder.mjs';
import { scopedModel } from '../lib/agentic/workflow/brownfield-runner/state.mjs';

function createLocalMockRuntime() {
  return async function startRuntime({ workspace }) {
    const appPath = path.join(workspace, 'src', 'app.mjs');
    const mod = await import(`${pathToFileURL(appPath).href}?t=${Date.now()}-${Math.random()}`);
    const app = await mod.createApp({ databasePath: path.join(workspace, '.platform', 'tmp', 'test.sqlite') });
    const server = http.createServer(async (req, res) => {
      const out = await app.handle({ method: req.method, path: req.url, headers: {}, body: '' });
      res.writeHead(out.status, out.headers || {});
      res.end(out.body);
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    return {
      url: `http://127.0.0.1:${port}`,
      pid: process.pid,
      async stop() {
        await new Promise(resolve => server.close(resolve));
        if (typeof app.close === 'function') await app.close();
        return { status: 'stopped', exitCode: 0, stopAcknowledged: true, sourceUnchanged: true, terminationConfirmed: true };
      },
    };
  };
}

const VALID_APP_MJS = [
  'export async function createApp() {',
  '  return { async handle() { return { status: 200, headers: { "content-type": "text/html" }, body: "<h1>Ready</h1>" }; }, close() {} };',
  '}',
  '',
].join('\n');

const allRoles = id => Object.fromEntries(AGENT_ROLES.map(role => [role.id, id]));
const makeProvider = (values = {}) => ({
  id: randomUUID(),
  name: `Provider-${randomUUID().slice(0, 6)}`,
  baseUrl: 'https://models.example.test/v1',
  model: 'model-default',
  apiKey: 'fixture-secret-key-000111',
  jsonMode: true,
  thinking: '',
  ...values,
});

test('inferTaskCapability respects explicit capability and infers from writePaths and owner', () => {
  assert.equal(CODING_CAPABILITIES.length, 4);
  assert.equal(inferTaskCapability({ capability: 'frontend_visual', writePaths: ['src/db.mjs'] }), 'frontend_visual');
  assert.equal(inferTaskCapability({ capability: 'general', writePaths: ['public/app.js'] }), 'general');

  assert.equal(inferTaskCapability({ writePaths: ['public/app.js', 'public/styles.css', 'tests/ui.test.mjs'] }), 'frontend_visual');
  assert.equal(inferTaskCapability({ writePaths: ['src/db.mjs', 'src/routes/items.mjs', 'tests/items.test.mjs'] }), 'backend_systems');
  assert.equal(inferTaskCapability({ writePaths: ['assets/textures/hero.png', 'assets/shaders/neon.shader'] }), 'asset_pipeline');
  assert.equal(inferTaskCapability({ writePaths: ['tests/regression.test.mjs'] }), 'qa_verification');
  assert.equal(inferTaskCapability({ writePaths: ['Assets/Scripts/UI/HudPanel.cs'] }), 'frontend_visual');
  assert.equal(inferTaskCapability({ writePaths: ['Assets/Scripts/Core/EconomyLedger.cs'] }), 'backend_systems');
  assert.equal(inferTaskCapability({ writePaths: ['src/app.mjs', 'public/index.html'] }), 'general');
  assert.equal(inferTaskCapability({ writePaths: ['src/app.mjs', 'public/index.html'], owner: '前端工程师' }), 'frontend_visual');
  assert.equal(inferTaskCapability({ owner: '后端系统开发' }), 'backend_systems');
  assert.equal(inferTaskCapability({ title: '补充回归测试用例' }), 'qa_verification');
  assert.equal(inferTaskCapability(null), 'general');
});

test('agent-settings persists codingCapabilities, resolves per coding role, and guards provider deletion', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'hanser-coding-roles-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const settings = await createAgentSettings({ directory: dir, environment: {} });
  assert.equal(CODING_CAPABILITY_ROLES.length, 4);
  assert.deepEqual(settings.view().codingCapabilities, {});

  const base = makeProvider({ name: '默认编码 API', model: 'coder-base' });
  const fe = makeProvider({ name: '前端视觉 API', model: 'claude-fe' });
  const be = makeProvider({ name: '后端系统 API', model: 'codex-be' });

  const view = await settings.save({
    revision: 0,
    providers: [base, fe, be],
    roles: allRoles(base.id),
    codingCapabilities: {
      frontend_visual: fe.id,
      backend_systems: be.id,
      asset_pipeline: '',
    },
  });
  assert.deepEqual(view.codingCapabilities, {
    frontend_visual: fe.id,
    backend_systems: be.id,
  });

  const reloaded = await createAgentSettings({ directory: dir, environment: {} });
  assert.equal(reloaded.resolve('coding').model, 'coder-base');
  assert.equal(reloaded.resolve('coding', { capability: 'frontend_visual' }).model, 'claude-fe');
  assert.equal(reloaded.resolve('coding', { capability: 'backend_systems' }).model, 'codex-be');
  assert.equal(reloaded.resolve('coding', { capability: 'asset_pipeline' }).model, 'coder-base');
  assert.equal(reloaded.resolve('coding', { capability: 'general' }).model, 'coder-base');
  assert.equal(reloaded.resolve('review', { capability: 'frontend_visual' }).model, 'coder-base');

  await assert.rejects(
    reloaded.save({ revision: view.revision, providers: [base, be], roles: view.roles }),
    err => err.status === 400,
  );
  await assert.rejects(
    reloaded.save({
      revision: view.revision,
      providers: [base, fe, be],
      roles: view.roles,
      codingCapabilities: { unknown_cap: fe.id },
    }),
    err => err.status === 400,
  );

  const cleared = await reloaded.save({
    revision: view.revision,
    providers: [base, fe, be],
    roles: view.roles,
    codingCapabilities: { frontend_visual: '', backend_systems: be.id },
  });
  assert.deepEqual(cleared.codingCapabilities, { backend_systems: be.id });
  assert.equal(reloaded.resolve('coding', { capability: 'frontend_visual' }).model, 'coder-base');
});

test('desktop workflow capabilityOverrides supports API providers without explicit model, all native CLIs, and role defaults', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'hanser-workflow-caps-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const settings = await createAgentSettings({ directory: dir, environment: {} });
  const apiDefault = makeProvider({ name: '默认 API', model: 'api-default' });
  const apiFrontend = makeProvider({ name: '前端 API', model: 'api-frontend' });
  const apiQa = makeProvider({ name: '测试 API', model: 'api-qa' });
  await settings.save({
    revision: 0,
    providers: [apiDefault, apiFrontend, apiQa],
    roles: allRoles(apiDefault.id),
    codingCapabilities: { qa_verification: apiQa.id },
  });

  const launches = [];
  const registry = {
    view: () => [
      { id: 'codex-local', key: 'codex', role: true, configured: true, defaultModel: 'gpt-codex', supportedEfforts: ['low', 'high'] },
      { id: 'cli-claude', key: 'claude', role: true, configured: true, defaultModel: 'claude-sonnet', supportedEfforts: ['medium'] },
    ],
    resolve: (id, { model }) => ({ model, baseUrl: 'https://local.invalid' }),
    requireLaunch: key => { launches.push(key); return { key }; },
  };

  const router = createDesktopWorkflows(registry, settings, createNativeSessions());
  const run = { projectId: 'p1', id: 'r1' };

  // 1) UI-style selection: API provider without explicit model + native Claude CLI without explicit model + inherited role capability
  const selected = router.select({
    targetId: 'spec',
    capabilityOverrides: {
      frontend_visual: { targetId: apiFrontend.id, executor: 'managed' },
      backend_systems: { targetId: 'cli-claude', executor: 'native' },
    },
  });
  assert.equal(selected.capabilityOverrides.frontend_visual.model, 'api-frontend');
  assert.equal(selected.capabilityOverrides.backend_systems.model, 'claude-sonnet');
  assert.equal(selected.capabilityOverrides.backend_systems.executor, 'native');
  assert.equal(selected.capabilityOverrides.qa_verification.model, 'api-qa');

  assert.equal(router.resolve('coding', selected, run, { nodeId: 'coding', capability: 'frontend_visual' }).model, 'api-frontend');
  assert.equal(router.resolve('coding', selected, run, { nodeId: 'coding', capability: 'qa_verification' }).model, 'api-qa');
  assert.equal(router.resolve('coding', selected, run, { nodeId: 'coding', capability: 'general' }).model, 'api-default');
  assert.equal(router.resolve('coding', selected, run, { nodeId: 'coding', capability: 'backend_systems' }).nativeAgent, true);
  assert.deepEqual(launches, ['claude']);

  // 2) Mismatched explicit API model is still rejected
  assert.throws(
    () => router.select({
      targetId: apiDefault.id,
      capabilityOverrides: { frontend_visual: { targetId: apiFrontend.id, executor: 'managed', model: 'wrong-model' } },
    }),
    /不匹配/,
  );
});

test('greenfield runAgenticCoder routes serial tasks to capability-specific LLMs via llmForTask', async t => {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), 'hanser-coder-roles-'));
  t.after(() => rm(rootDir, { recursive: true, force: true }));

  const invoked = [];
  const makeStubLlm = (tag, filesToWrite) => {
    let called = false;
    return {
      model: tag,
      async chat() {
        invoked.push(tag);
        if (!called) {
          called = true;
          return {
            content: '',
            toolCalls: [
              ...filesToWrite.map(([filePath, content], idx) => ({
                id: `call-${tag}-write-${idx}`,
                name: 'write_file',
                arguments: { path: filePath, content },
              })),
              {
                id: `call-${tag}-finish`,
                name: 'finish',
                arguments: { summary: `done by ${tag}` },
              },
            ],
            receipt: { model: tag, inputTokens: 10, outputTokens: 10 },
          };
        }
        return {
          content: '',
          toolCalls: [{ id: `call-${tag}-finish2`, name: 'finish', arguments: { summary: `done by ${tag}` } }],
          receipt: { model: tag, inputTokens: 10, outputTokens: 10 },
        };
      },
    };
  };

  const defaultLlm = makeStubLlm('default-model', [['src/app.mjs', VALID_APP_MJS]]);
  const backendLlm = makeStubLlm('backend-model', [['src/service.mjs', 'export const ok = true;\n']]);
  const frontendLlm = makeStubLlm('frontend-model', [['public/index.html', '<!doctype html><html><body><h1>App</h1></body></html>\n']]);

  const tasks = [
    {
      id: 'TASK-001',
      title: '后端基础服务',
      owner: '后端工程师',
      taskRole: 'foundation',
      dependsOn: [],
      writePaths: ['src/service.mjs'],
      acceptance: ['导出服务模块'],
      cpm: { layer: 0 },
    },
    {
      id: 'TASK-002',
      title: '前端界面与样式',
      owner: '前端工程师',
      taskRole: 'module',
      dependsOn: ['TASK-001'],
      writePaths: ['public/index.html'],
      acceptance: ['渲染首页'],
      cpm: { layer: 1 },
    },
    {
      id: 'TASK-003',
      title: '全栈入口集成',
      owner: '全栈工程师',
      taskRole: 'integration',
      dependsOn: ['TASK-002'],
      writePaths: ['src/app.mjs', 'public/app.js'],
      acceptance: ['入口联调通过'],
      cpm: { layer: 2 },
    },
  ];

  const result = await runAgenticCoder({
    llm: defaultLlm,
    llmForTask(task) {
      const cap = inferTaskCapability(task);
      if (cap === 'backend_systems') return backendLlm;
      if (cap === 'frontend_visual') return frontendLlm;
      return defaultLlm;
    },
    requirements: '做一个带前后端的简单应用',
    rootDir,
    useSandbox: false,
    requireUnitTests: false,
    maxParallelDevs: 1,
    runTests: async () => ({ ok: true, passed: 1, failed: 0, skipped: false, cases: [{ name: 'ok', passed: true, durationMs: 1 }] }),
    startRuntime: createLocalMockRuntime(),
    taskPlan: { tasks, executionMode: 'layered' },
    layeredPlan: {
      layers: [
        { layer: 0, taskIds: ['TASK-001'] },
        { layer: 1, taskIds: ['TASK-002'] },
        { layer: 2, taskIds: ['TASK-003'] },
      ],
    },
  });

  assert.equal(result.status, 'completed', result.error || '');
  assert.ok(invoked.includes('backend-model'));
  assert.ok(invoked.includes('frontend-model'));
  assert.ok(invoked.includes('default-model'));
});

test('greenfield parallel middle layer dispatches concurrent workers to distinct capability models', async t => {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), 'hanser-coder-parallel-roles-'));
  t.after(() => rm(rootDir, { recursive: true, force: true }));

  const invokedByTask = [];
  const makeWorkerLlm = (tag, filesToWrite) => {
    let called = false;
    return {
      model: tag,
      async chat() {
        invokedByTask.push(tag);
        if (!called) {
          called = true;
          return {
            content: '',
            toolCalls: [
              ...filesToWrite.map(([filePath, content], idx) => ({
                id: `call-${tag}-write-${idx}`,
                name: 'write_file',
                arguments: { path: filePath, content },
              })),
              {
                id: `call-${tag}-finish`,
                name: 'finish',
                arguments: { summary: `done by ${tag}` },
              },
            ],
            receipt: { model: tag, inputTokens: 10, outputTokens: 10 },
          };
        }
        return {
          content: '',
          toolCalls: [{ id: `call-${tag}-finish2`, name: 'finish', arguments: { summary: `done by ${tag}` } }],
          receipt: { model: tag, inputTokens: 10, outputTokens: 10 },
        };
      },
    };
  };

  const defaultLlm = makeWorkerLlm('default-model', [
    ['src/app.mjs', VALID_APP_MJS],
    ['public/index.html', '<!doctype html><html><body><div id="app"></div></body></html>\n'],
  ]);
  const foundationLlm = makeWorkerLlm('foundation-be-model', [['src/db.mjs', 'export const db = {};\n']]);
  const parallelBeLlm = makeWorkerLlm('parallel-be-model', [['src/items.mjs', 'export const items = [];\n']]);
  const parallelFeLlm = makeWorkerLlm('parallel-fe-model', [['public/items.js', 'export const renderItems = () => {};\n']]);

  const tasks = [
    { id: 'TASK-001', title: '基础层', owner: '后端', taskRole: 'foundation', dependsOn: [], writePaths: ['src/db.mjs'], acceptance: ['ok'], cpm: { layer: 0 } },
    { id: 'TASK-002', title: '后端商品模块', owner: '后端', taskRole: 'module', dependsOn: ['TASK-001'], writePaths: ['src/items.mjs'], acceptance: ['ok'], cpm: { layer: 1 } },
    { id: 'TASK-003', title: '前端商品界面', owner: '前端', taskRole: 'module', dependsOn: ['TASK-001'], writePaths: ['public/items.js'], acceptance: ['ok'], cpm: { layer: 1 } },
    { id: 'TASK-004', title: '全栈入口收口', owner: '全栈', taskRole: 'integration', dependsOn: ['TASK-002', 'TASK-003'], writePaths: ['src/app.mjs', 'public/index.html'], acceptance: ['ok'], cpm: { layer: 2 } },
  ];

  const result = await runAgenticCoder({
    llm: defaultLlm,
    llmForTask(task) {
      if (task.id === 'TASK-001') return foundationLlm;
      const cap = inferTaskCapability(task);
      if (cap === 'backend_systems') return parallelBeLlm;
      if (cap === 'frontend_visual') return parallelFeLlm;
      return defaultLlm;
    },
    requirements: '并行模块分工测试',
    rootDir,
    useSandbox: false,
    requireUnitTests: false,
    maxParallelDevs: 2,
    verifyBeforeCommit: false,
    runTests: async () => ({ ok: true, passed: 1, failed: 0, skipped: false, cases: [{ name: 'ok', passed: true, durationMs: 1 }] }),
    startRuntime: createLocalMockRuntime(),
    taskPlan: { tasks, executionMode: 'layered' },
    layeredPlan: {
      layers: [
        { layer: 0, taskIds: ['TASK-001'] },
        { layer: 1, taskIds: ['TASK-002', 'TASK-003'] },
        { layer: 2, taskIds: ['TASK-004'] },
      ],
    },
  });

  assert.equal(result.status, 'completed', result.error || '');
  assert.ok(result.parallelSummary?.succeededInParallel >= 2);
  assert.ok(invokedByTask.includes('parallel-be-model'));
  assert.ok(invokedByTask.includes('parallel-fe-model'));
  assert.ok(invokedByTask.includes('default-model'));
});

test('brownfield scopedModel infers task capability when planner omitted capability field', () => {
  const seen = [];
  const ctx = {
    run: { dispatchPolicy: 'supervisor-v1' },
    guardedResolveLlm(role, scope) {
      seen.push({ role, scope });
      return { model: 'ok' };
    },
  };
  scopedModel(ctx, 'coding', { nodeId: 'coding' }, {
    id: 'TASK-002',
    owner: 'UI 工程师',
    writePaths: ['frontend/components/Card.tsx'],
  });
  assert.equal(seen[0].role, 'coding');
  assert.equal(seen[0].scope.capability, 'frontend_visual');
});
