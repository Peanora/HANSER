import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { planRepair } from '../../lib/agentic/workflow/company-routing.mjs';

function createGitFixture(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'hanser-joint-diag-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 4 }));
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', windowsHide: true }).trim();
  git('init', '-q');
  mkdirSync(path.join(dir, 'src'), { recursive: true });
  writeFileSync(path.join(dir, 'src', 'pursuit.js'), 'export const sightRange = 16;\nexport const phase = "Pursuing";\n');
  writeFileSync(path.join(dir, 'src', 'vehicle.js'), 'export function teleportVehicle(pos) { return { stalePhysicsPos: true, pos }; }\n');
  writeFileSync(path.join(dir, 'src', 'e2e.test.js'), 'assert(phase === "Searching");\n');
  git('add', '.');
  git('-c', 'user.name=QA', '-c', 'user.email=qa@local.invalid', 'commit', '-qm', 'candidate');
  const head = git('rev-parse', 'HEAD');
  // Dirty working tree change must not be read by pinned-commit read-only tools.
  writeFileSync(path.join(dir, 'src', 'vehicle.js'), 'export function teleportVehicle() { return "DIRTY_UNCOMMITTED"; }\n');
  return { dir, head };
}

test('joint independent diagnostic seat can use read-only tools on pinned commit, excludes side-effect tools, and isolates supervisorMemory', async t => {
  const { dir, head } = createGitFixture(t);
  const recovery = { action: 'diagnose', key: 'K1', head, joint: true, occurrence: 2 };
  const tasks = [
    { id: 'T-PURSUIT', title: 'Pursuit', owner: 'pursuit_dev', writePaths: ['src/pursuit.js'], dependsOn: [] },
    { id: 'T-VEHICLE', title: 'Vehicle', owner: 'vehicle_dev', writePaths: ['src/vehicle.js'], dependsOn: [] },
  ];

  let peerTurn = 0;
  let peerSystemPrompt = '';
  let peerSecondUserInput = null;
  let supervisorInput = null;

  const ctx = {
    state: {
      pendingRecovery: recovery,
      recoveryLog: [recovery],
      supervisorMemory: { plan: 'primary-supervisor-plan' },
      brownfield: { worktreePath: dir, headCommitSha: head },
    },
    tracer: { log() {} },
    ac: new AbortController(),
    resolveDiagnosticReview: () => ({
      chat: async ({ messages }) => {
        peerTurn += 1;
        if (peerTurn === 1) {
          peerSystemPrompt = messages[0].content;
          return {
            content: JSON.stringify({
              plan: 'independent-plan-should-not-overwrite-primary',
              tools: [
                { name: 'read', file: 'src/vehicle.js', line: 1, limit: 20 },
                { name: 'search', text: 'stalePhysicsPos', prefix: 'src/' },
                { name: 'diagnose_command', command: 'node', args: ['-v'] },
              ],
            }),
          };
        }
        peerSecondUserInput = JSON.parse(messages[1].content);
        return {
          content: JSON.stringify({
            action: 'advise',
            reason: 'Confirmed in src/vehicle.js: teleportVehicle leaves stalePhysicsPos=true',
          }),
        };
      },
    }),
    resolveSupervisor: () => ({
      chat: async ({ messages }) => {
        supervisorInput = JSON.parse(messages[1].content);
        return {
          content: JSON.stringify({
            action: 'repair',
            taskIds: ['T-VEHICLE'],
            reason: 'Fix stale physics position in src/vehicle.js',
            assignments: [{ taskId: 'T-VEHICLE', owner: 'vehicle_dev', writePaths: ['src/vehicle.js'], instruction: 'sync physics position' }],
          }),
        };
      },
    }),
  };

  const cards = await planRepair(ctx, tasks, 'src/e2e.test.js:1 Expected Searching but was Pursuing');

  assert.equal(peerTurn, 2);
  // Read-only tools are exposed; side-effect tools are NOT exposed.
  assert.match(peerSystemPrompt, /"read"/);
  assert.match(peerSystemPrompt, /"search"/);
  assert.match(peerSystemPrompt, /"compare_source"/);
  assert.doesNotMatch(peerSystemPrompt, /"diagnose_command"/);
  assert.doesNotMatch(peerSystemPrompt, /"browser_inspect"/);
  assert.doesNotMatch(peerSystemPrompt, /"experiment"/);

  // Pinned commit content was read (not dirty tree) and unauthorized side-effect tool was rejected.
  const obsText = JSON.stringify(peerSecondUserInput.observations);
  assert.match(obsText, /stalePhysicsPos/);
  assert.doesNotMatch(obsText, /DIRTY_UNCOMMITTED/);
  const deniedObs = peerSecondUserInput.observations.find(o => o.call?.name === 'diagnose_command');
  assert.match(String(deniedObs?.result?.error || ''), /未授权工具/);

  // Primary supervisor memory plan was not overwritten by independent diagnostic seat.
  assert.equal(ctx.state.supervisorMemory.plan, 'primary-supervisor-plan');
  assert.match(supervisorInput.independentAdvice, /stalePhysicsPos=true/);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].id, 'T-VEHICLE');
  assert.deepEqual(cards[0].repairPaths, ['src/vehicle.js']);
});

test('recallByFile accepts TypedPlan evidence metadata fields while still rejecting owner or permission overrides', async t => {
  const { dir, head } = createGitFixture(t);
  const { recallByFile } = await import('../../lib/agentic/workflow/supervisor-recall.mjs');
  const roster = [
    { id: 'T-PURSUIT', owner: 'pursuit_dev', writePaths: ['src/pursuit.js'] },
    { id: 'T-VEHICLE', owner: 'vehicle_dev', writePaths: ['src/vehicle.js'] },
  ];
  const ctx = {
    run: {},
    state: {
      brownfield: { worktreePath: dir, headCommitSha: head },
      supervisorMemory: {
        sources: [
          { file: 'src/pursuit.js', commit: head },
          { file: 'src/vehicle.js', commit: head },
        ],
      },
    },
    tracer: { log() {} },
  };
  const input = { head, sources: [] };
  const result = recallByFile(ctx, roster, input, {
    action: 'recall',
    files: ['src/pursuit.js', 'src/vehicle.js'],
    reason: 'Cross-module pursuit and vehicle teleport desync',
    fact_ids: ['fact-1'],
    evidence_ids: ['ev-1'],
    preconditions: ['commit pinned'],
    success_checks: ['PlayMode passes'],
    baseline_ref: 'base-1',
  });
  assert.equal(result.selected.length, 2);
  assert.deepEqual(result.selected.map(card => [card.id, card.owner, card.repairPaths]), [
    ['T-PURSUIT', 'pursuit_dev', ['src/pursuit.js']],
    ['T-VEHICLE', 'vehicle_dev', ['src/vehicle.js']],
  ]);

  assert.throws(
    () => recallByFile(ctx, roster, input, {
      action: 'recall',
      files: ['src/pursuit.js'],
      reason: 'try override',
      owner: 'someone_else',
    }),
    /负责人或额外权限/u,
  );
  assert.throws(
    () => recallByFile(ctx, roster, input, {
      action: 'recall',
      files: ['src/pursuit.js'],
      reason: 'try assignments',
      assignments: [{ taskId: 'T-PURSUIT', writePaths: ['src/vehicle.js'] }],
    }),
    /负责人或额外权限/u,
  );
});

test('runSupervisorAgent grants one correction turn on unknown fact_ids and rejects repeated invalid fact_ids', async t => {
  const { dir, head } = createGitFixture(t);
  const { runSupervisorAgent } = await import('../../lib/agentic/workflow/supervisor-agent.mjs');
  const ctx = {
    state: {
      brownfield: { worktreePath: dir, headCommitSha: head },
      supervisorFacts: [{ factId: 'FACT-1', status: 'active' }],
    },
    tracer: { log() {} },
    ac: new AbortController(),
  };

  let turn = 0;
  let correctionPayload = null;
  const recoveringLlm = {
    chat: async ({ messages }) => {
      turn += 1;
      if (turn === 1) {
        return { content: JSON.stringify({ action: 'advise', reason: 'cited unindexed clause', fact_ids: ['SRC-10'] }) };
      }
      correctionPayload = JSON.parse(messages[1].content).observations.at(-1);
      return { content: JSON.stringify({ action: 'advise', reason: 'corrected', fact_ids: ['FACT-1'] }) };
    },
  };
  const ok = await runSupervisorAgent(ctx, {
    llm: recoveringLlm,
    purpose: 'brownfield_supervision',
    prompt: 'diagnose',
    input: { head },
    revision: { repoPath: dir, commit: head },
    planContext: { knownFactIds: new Set(['FACT-1']) },
  });
  assert.equal(turn, 2);
  assert.equal(ok.answer.action, 'advise');
  assert.deepEqual(correctionPayload?.result?.allowedFactIds, ['FACT-1']);

  let failTurns = 0;
  const stubbornLlm = {
    chat: async () => {
      failTurns += 1;
      return { content: JSON.stringify({ action: 'advise', reason: 'still wrong', fact_ids: ['SRC-99'] }) };
    },
  };
  await assert.rejects(
    runSupervisorAgent(ctx, {
      llm: stubbornLlm,
      purpose: 'brownfield_supervision',
      prompt: 'diagnose',
      input: { head },
      revision: { repoPath: dir, commit: head },
      planContext: { knownFactIds: new Set(['FACT-1']) },
    }),
    err => err.code === 'contract_violation' && err.unknownFactIds?.includes('SRC-99'),
  );
  assert.equal(failTurns, 2);
});

test('runSupervisorAgent accepts grounded taskPlan task IDs in fact_ids even when omitted from truncated contextBundle', async t => {
  const { dir, head } = createGitFixture(t);
  const { runSupervisorAgent } = await import('../../lib/agentic/workflow/supervisor-agent.mjs');
  const ctx = {
    state: {
      brownfield: { worktreePath: dir, headCommitSha: head },
      taskPlan: { tasks: [{ id: 'TASK-007', title: 'combat', writePaths: ['a.js'] }, { id: 'TASK-008', title: 'mission', writePaths: ['b.js'] }] },
      supervisorFacts: [{ factId: 'FACT-1', status: 'active' }],
    },
    tracer: { log() {} },
    ac: new AbortController(),
  };
  const ok = await runSupervisorAgent(ctx, {
    llm: { chat: async () => ({ content: JSON.stringify({ action: 'advise', reason: 'scoped to tasks', fact_ids: ['TASK-007', 'TASK-008'] }) }) },
    purpose: 'brownfield_supervision',
    prompt: 'diagnose',
    input: { head },
    revision: { repoPath: dir, commit: head },
  });
  assert.equal(ok.answer.action, 'advise');
  assert.deepEqual(ok.typedPlan.fact_ids, ['TASK-007', 'TASK-008']);
});
