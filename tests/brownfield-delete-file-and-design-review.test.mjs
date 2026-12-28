import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { runBrownfieldDeliveryStep } from '../lib/agentic/brownfield.mjs';
import { evaluateDesignEvidenceFeasibility } from '../lib/agentic/design-review.mjs';
import { requiresBrowserChannel } from '../lib/agentic/nfr-matrix-verification.mjs';

function makeTempGitRepo() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'hanser-bf-delete-'));
  const repoDir = path.join(root, 'repo');
  const worktreesRoot = path.join(root, 'worktrees');
  mkdirSync(path.join(repoDir, 'src'), { recursive: true });
  mkdirSync(path.join(repoDir, 'tests'), { recursive: true });
  mkdirSync(worktreesRoot, { recursive: true });

  writeFileSync(path.join(repoDir, 'package.json'), JSON.stringify({
    name: 'bf-delete-fixture',
    type: 'module',
    scripts: { test: 'node --test tests/regression.test.mjs' },
  }, null, 2));
  writeFileSync(path.join(repoDir, 'src/ledger.mjs'), 'export function add(a, b) { return a + b; }\n');
  writeFileSync(path.join(repoDir, 'src/legacy-helper.mjs'), 'export const UNUSED = true;\n');
  writeFileSync(path.join(repoDir, 'tests/regression.test.mjs'), [
    "import test from 'node:test';",
    "import assert from 'node:assert/strict';",
    "import { add } from '../src/ledger.mjs';",
    "test('add works', () => { assert.equal(add(1, 2), 3); });",
    '',
  ].join('\n'));

  const git = (args) => execFileSync('git', args, { cwd: repoDir, encoding: 'utf8' });
  git(['init', '-b', 'main']);
  git(['config', 'user.name', 'Test']);
  git(['config', 'user.email', 'test@local']);
  git(['add', '-A']);
  git(['commit', '-m', 'chore: baseline']);
  return { root, repoDir, worktreesRoot };
}

test('Brownfield managed coding loop supports delete_file and enforces allowedWritePaths & protectedPaths', async () => {
  const { root, repoDir, worktreesRoot } = makeTempGitRepo();
  try {
    let turn = 0;
    const toolResults = [];
    const fakeLlm = {
      async chat({ messages, tools }) {
        turn += 1;
        if (turn === 1) {
          assert.ok(tools.some(t => t.function?.name === 'delete_file'), 'BROWNFIELD_TOOLS must expose delete_file');
          return {
            content: 'Deleting obsolete helper and testing guards.',
            toolCalls: [
              { id: 'c1', function: { name: 'delete_file', arguments: JSON.stringify({ path: 'src/legacy-helper.mjs' }) } },
              { id: 'c2', function: { name: 'delete_file', arguments: JSON.stringify({ path: 'tests/regression.test.mjs' }) } },
              { id: 'c3', function: { name: 'delete_file', arguments: JSON.stringify({ path: 'package.json' }) } },
              { id: 'c4', function: { name: 'delete_file', arguments: JSON.stringify({ path: 'src/does-not-exist.mjs' }) } },
            ],
          };
        }
        for (const msg of messages.filter(m => m.role === 'tool')) {
          toolResults.push({ id: msg.tool_call_id, payload: JSON.parse(msg.content) });
        }
        return {
          content: 'Done.',
          toolCalls: [
            { id: 'c5', function: { name: 'finish', arguments: JSON.stringify({ summary: 'Removed legacy helper.' }) } },
          ],
        };
      },
    };

    const res = await runBrownfieldDeliveryStep({
      llm: fakeLlm,
      repoPath: repoDir,
      requirements: 'Remove unused src/legacy-helper.mjs without touching protected regression tests.',
      worktreesRoot,
      runId: 'bf-del-1',
      allowedWritePaths: ['src/legacy-helper.mjs', 'src/does-not-exist.mjs', 'tests/regression.test.mjs'],
      protectedPaths: ['tests/regression.test.mjs'],
    });

    assert.equal(res.ok, true);
    assert.equal(toolResults.find(r => r.id === 'c1')?.payload.ok, true);
    assert.equal(toolResults.find(r => r.id === 'c2')?.payload.ok, false);
    assert.match(toolResults.find(r => r.id === 'c2')?.payload.error, /protectedPaths/u);
    assert.equal(toolResults.find(r => r.id === 'c3')?.payload.ok, false);
    assert.match(toolResults.find(r => r.id === 'c3')?.payload.error, /writePaths/u);
    assert.equal(toolResults.find(r => r.id === 'c4')?.payload.ok, false);

    // Deletion is physically committed in worktree while host repo remains untouched
    assert.equal(existsSync(path.join(res.worktreePath, 'src/legacy-helper.mjs')), false);
    assert.equal(existsSync(path.join(res.worktreePath, 'tests/regression.test.mjs')), true);
    assert.equal(existsSync(path.join(repoDir, 'src/legacy-helper.mjs')), true);
    assert.ok(res.diff.changedFiles.includes('src/legacy-helper.mjs'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('non-browser Brownfield repositoryProfile does not falsely trigger channel_unsatisfiable', () => {
  const cliProfile = {
    engine: 'other',
    productKind: 'other',
    verificationCapabilities: { managedUnity: false, managedUnreal: false, testCommands: true, graphicsCapture: false },
  };
  const nfr = {
    id: 'NFR-003',
    category: 'compatibility',
    requirement: '改造后仍保持零第三方运行时依赖，仅使用 Node.js 内置模块。',
    testableClause: 'package.json 中不包含运行时 dependencies，且 npm test 在纯 Node 环境通过。',
  };

  assert.equal(requiresBrowserChannel(nfr, [{ id: 'TM-003', viewport: 'api' }], { repositoryProfile: cliProfile }), false);
  // Explicit browser channel still overrides non-browser profile
  assert.equal(requiresBrowserChannel({ ...nfr, requiredChannel: 'browser' }, [], { repositoryProfile: cliProfile }), true);

  const feasibility = evaluateDesignEvidenceFeasibility({
    repositoryProfile: cliProfile,
    spec: {
      requirements: [{ id: 'REQ-001', title: '并发不超卖' }],
      nonFunctionalRequirements: [nfr],
    },
    testPlan: {
      testMatrix: [
        { id: 'TM-001', reqId: 'REQ-001', viewport: 'api', inputType: 'positive' },
        { id: 'TM-003', reqId: 'NFR-003', viewport: 'api', inputType: 'positive' },
      ],
    },
  });
  assert.equal(feasibility.ok, true);
  assert.equal(feasibility.findings.length, 0);

  // Interactive web app profile still enforces browser channel on UI NFRs
  const webProfile = {
    engine: 'other',
    productKind: 'interactive_app',
    verificationCapabilities: { managedUnity: false, managedUnreal: false, testCommands: true, graphicsCapture: false },
  };
  const uiNfr = {
    id: 'NFR-007',
    category: 'usability',
    requirement: '点击取消按钮后页面列表立即移除该记录。',
    testableClause: '桌面浏览器点击取消按钮后列表移除。',
  };
  assert.equal(requiresBrowserChannel(uiNfr, [{ id: 'TM-007', viewport: 'api' }], { repositoryProfile: webProfile }), true);
});
