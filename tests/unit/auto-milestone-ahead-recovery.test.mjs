import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { executeMilestoneWithAutoRepair } from '../../lib/agentic/workflow/auto-milestone.mjs';

function git(cwd, args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true }).trim();
}

test('executeMilestoneWithAutoRepair verifies and returns advanced integrated HEAD when in-place repair blocks after merging commits', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'hanser-auto-milestone-ahead-'));
  try {
    git(dir, ['init']);
    git(dir, ['config', 'user.email', 'test@example.com']);
    git(dir, ['config', 'user.name', 'Test']);
    writeFileSync(path.join(dir, 'app.cs'), 'class App { int a = 1; }\n');
    git(dir, ['add', '.']);
    git(dir, ['commit', '-m', 'chore: base']);
    const baseHead = git(dir, ['rev-parse', 'HEAD']);

    writeFileSync(path.join(dir, 'app.cs'), 'class App { int a = 2; }\n');
    git(dir, ['add', '.']);
    git(dir, ['commit', '-m', 'feat(parallel): integrated 1 worktree workers for run-M6']);
    const initialHead = git(dir, ['rev-parse', 'HEAD']);

    let advancedHead = null;
    let passCount = 0;
    const logs = [];
    const verifiedHeads = [];
    const state = {
      autoMilestone: { deferIntermediateVerify: true },
      milestoneAssignment: null,
      brownfieldLayerProgress: null,
      repairCharges: [],
    };
    const ctx = {
      state,
      run: { enableAutoRework: true, maxAutoReworkRounds: 3 },
      graph: { failFast: false, maxReworkRounds: 3 },
      tracer: {
        log: (node, level, event, detail) => logs.push({ node, level, event, detail }),
        registerArtifact: () => {},
      },
    };
    const milestone = {
      id: 'M6',
      index: 1,
      title: 'Final Milestone',
      tasks: [{ id: 'TASK-009', owner: 'core', writePaths: ['app.cs'] }],
    };

    const out = await executeMilestoneWithAutoRepair({
      ctx,
      common: { verifyCommand: 'echo test' },
      milestone,
      total: 1,
      integrationWt: { worktreePath: dir, branchName: 'hanser/test', baseCommitSha: baseHead },
      currentHead: baseHead,
      teamOptions: () => ({}),
      appendCodingMemoryContext: () => '',
      runPass: async () => {
        passCount += 1;
        if (passCount === 1) {
          return {
            ok: false,
            headCommitSha: initialHead,
            checkpoint: { commitSha: initialHead, changedFiles: ['app.cs'] },
            inspection: { repoPath: dir, testCommands: [{ command: 'echo test' }] },
            diff: { changedFiles: ['app.cs'] },
            testResult: { ok: false, stderr: 'app.cs(1,1): error CS0165: stale compile error' },
            receipts: [],
          };
        }
        // Simulate a repair worker merging a commit into the integration worktree
        // and producing an untracked visual-qa screenshot, then blocking with
        // empty completedTaskIds (just like R1-T2 in retry2).
        writeFileSync(path.join(dir, 'app.cs'), 'class App { int a = 3; }\n');
        git(dir, ['add', 'app.cs']);
        git(dir, ['commit', '-m', 'merge(parallel): integrate R1-T2']);
        advancedHead = git(dir, ['rev-parse', 'HEAD']);
        mkdirSync(path.join(dir, 'visual-qa'), { recursive: true });
        writeFileSync(path.join(dir, 'visual-qa', 'shot.png'), 'png');
        state.milestoneAssignment = { id: 'M6', startPoint: initialHead };
        state.brownfieldLayerProgress = { completedTaskIds: ['R1-T2'] };
        throw Object.assign(Error('自动里程碑 M6 阻塞：R1-T3 命中域外文件 CS0407'), { code: 'team_blocked' });
      },
      verifyAhead: async ({ head }) => {
        verifiedHeads.push(head);
        return {
          ok: false,
          headCommitSha: head,
          checkpoint: { commitSha: head },
          diff: { changedFiles: ['app.cs'] },
          testResult: { ok: false, stderr: 'EditMode runtime test failure on advanced commit' },
          receipts: [],
        };
      },
    });

    assert.equal(passCount, 2);
    assert.ok(advancedHead && advancedHead !== initialHead);
    assert.deepEqual(verifiedHeads, [advancedHead]);
    assert.equal(out.head, advancedHead);
    assert.equal(out.res.headCommitSha, advancedHead);
    assert.match(out.res.testResult.stderr, /EditMode runtime test failure/);
    assert.equal(state.milestoneAssignment, undefined);
    assert.equal(state.brownfieldLayerProgress, undefined);
    assert.ok(logs.some(entry => entry.event === 'milestone_auto_repair_advanced'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('executeMilestoneWithAutoRepair recovers advanced HEAD when firstPass hits out-of-scope team_blocked after merging a fix', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'hanser-auto-milestone-firstpass-'));
  try {
    git(dir, ['init']);
    git(dir, ['config', 'user.email', 'test@example.com']);
    git(dir, ['config', 'user.name', 'Test']);
    writeFileSync(path.join(dir, 'ui.cs'), 'class Ui { int x = 1; }\n');
    git(dir, ['add', '.']);
    git(dir, ['commit', '-m', 'chore: base']);
    const baseHead = git(dir, ['rev-parse', 'HEAD']);

    let mergedHead = null;
    let passCount = 0;
    const verifiedHeads = [];
    const state = {
      autoMilestone: { deferIntermediateVerify: true },
      milestoneAssignment: null,
      brownfieldLayerProgress: null,
      repairCharges: [],
    };
    const ctx = {
      state,
      run: { enableAutoRework: false, maxAutoReworkRounds: 0 },
      graph: { failFast: true, maxReworkRounds: 1 },
      tracer: { log: () => {}, registerArtifact: () => {} },
    };
    const milestone = {
      id: 'M4',
      index: 1,
      title: 'Final',
      tasks: [{ id: 'TASK-008', owner: 'qa', writePaths: ['ui.cs'] }],
    };

    const out = await executeMilestoneWithAutoRepair({
      ctx,
      common: { verifyCommand: 'echo test' },
      inspection: { repoPath: dir, testCommands: [{ command: 'echo test' }] },
      milestone,
      total: 1,
      integrationWt: { worktreePath: dir, branchName: 'hanser/test', baseCommitSha: baseHead },
      currentHead: baseHead,
      teamOptions: () => ({}),
      appendCodingMemoryContext: () => '',
      runPass: async () => {
        passCount += 1;
        writeFileSync(path.join(dir, 'ui.cs'), 'class Ui { int x = 2; }\n');
        git(dir, ['add', 'ui.cs']);
        git(dir, ['commit', '-m', 'merge(parallel): integrate R2-T1']);
        mergedHead = git(dir, ['rev-parse', 'HEAD']);
        state.milestoneAssignment = { id: 'M4', startPoint: baseHead };
        throw Object.assign(Error('R2-T1 命中未授权测试文件 CS0165'), { code: 'team_blocked' });
      },
      verifyAhead: async ({ head }) => {
        verifiedHeads.push(head);
        return {
          ok: false,
          headCommitSha: head,
          checkpoint: { commitSha: head },
          diff: { changedFiles: ['ui.cs'] },
          testResult: { ok: false, stderr: 'PlayModeTest.cs(114): error CS0165' },
          receipts: [],
        };
      },
    });

    assert.equal(passCount, 1);
    assert.ok(mergedHead && mergedHead !== baseHead);
    assert.deepEqual(verifiedHeads, [mergedHead]);
    assert.equal(out.head, mergedHead);
    assert.equal(out.res.headCommitSha, mergedHead);
    assert.match(out.res.testResult.stderr, /CS0165/);
    assert.equal(state.milestoneAssignment, undefined);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('executeMilestoneWithAutoRepair preserves firstPass HEAD when in-place repair exits unchanged with completedTaskIds at the same HEAD', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'hanser-auto-milestone-unchanged-'));
  try {
    git(dir, ['init']);
    git(dir, ['config', 'user.email', 'test@example.com']);
    git(dir, ['config', 'user.name', 'Test']);
    writeFileSync(path.join(dir, 'pursuit.cs'), 'class Pursuit { int v = 1; }\n');
    git(dir, ['add', '.']);
    git(dir, ['commit', '-m', 'chore: base']);
    const baseHead = git(dir, ['rev-parse', 'HEAD']);

    writeFileSync(path.join(dir, 'pursuit.cs'), 'class Pursuit { int v = 2; }\n');
    git(dir, ['add', '.']);
    git(dir, ['commit', '-m', 'feat(parallel): integrated 1 worktree workers for run-M4-fix']);
    const r10Head = git(dir, ['rev-parse', 'HEAD']);

    let passCount = 0;
    const state = {
      autoMilestone: { deferIntermediateVerify: true },
      milestoneAssignment: null,
      brownfieldLayerProgress: null,
      repairCharges: [],
    };
    const ctx = {
      state,
      run: { enableAutoRework: true, maxAutoReworkRounds: 3 },
      graph: { failFast: false, maxReworkRounds: 3 },
      tracer: { log: () => {}, registerArtifact: () => {} },
    };
    const milestone = {
      id: 'M4',
      index: 1,
      title: 'Final',
      tasks: [{ id: 'TASK-005', owner: 'pursuit', writePaths: ['pursuit.cs'] }],
    };

    const out = await executeMilestoneWithAutoRepair({
      ctx,
      common: { verifyCommand: 'echo test' },
      milestone,
      total: 1,
      integrationWt: { worktreePath: dir, branchName: 'hanser/test', baseCommitSha: baseHead },
      currentHead: baseHead,
      teamOptions: () => ({}),
      appendCodingMemoryContext: () => '',
      runPass: async () => {
        passCount += 1;
        if (passCount === 1) {
          return {
            ok: false,
            headCommitSha: r10Head,
            checkpoint: { commitSha: r10Head, changedFiles: ['pursuit.cs'] },
            inspection: { repoPath: dir, testCommands: [{ command: 'echo test' }] },
            diff: { changedFiles: ['pursuit.cs'] },
            testResult: { ok: false, stderr: 'Stage4 phase=Pursuing, searchZones=0' },
            receipts: [],
          };
        }
        // R11-T1 finishes unchanged_ok at r10Head -> completedTaskIds has R11-T1, HEAD unchanged.
        state.milestoneAssignment = { id: 'M4', startPoint: r10Head };
        state.brownfieldLayerProgress = { completedTaskIds: ['R11-T1'], headCommitSha: r10Head };
        throw Object.assign(Error('自动里程碑 M4 阻塞：返工任务均未产生变更，已停止集成。'), { code: 'team_blocked' });
      },
    });

    assert.equal(passCount, 2);
    assert.equal(out.head, r10Head);
    assert.equal(out.res.headCommitSha, r10Head);
    assert.match(out.res.testResult.stderr, /Stage4 phase=Pursuing/);
    assert.equal(state.milestoneAssignment, undefined);
    assert.equal(state.brownfieldLayerProgress, undefined);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
