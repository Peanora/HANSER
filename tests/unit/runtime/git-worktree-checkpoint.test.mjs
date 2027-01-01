import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createCheckpoint } from '../../../lib/runtime/git-worktree.mjs';

function makeRepo(dir) {
  const git = (...args) => execFileSync('git', args, { cwd: dir, windowsHide: true, encoding: 'utf8' });
  git('init', '-b', 'main');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.com');
  return git;
}

test('createCheckpoint succeeds and excludes visual-qa whether or not .gitignore ignores visual-qa', async t => {
  for (const ignoreVisualQa of [true, false]) {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'hanser-cp-vqa-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const git = makeRepo(dir);
    await writeFile(path.join(dir, '.gitignore'), ignoreVisualQa ? 'visual-qa/\n' : '', 'utf8');
    await writeFile(path.join(dir, 'README.md'), 'init\n', 'utf8');
    git('add', '-A');
    git('commit', '-qm', 'init');

    await mkdir(path.join(dir, 'visual-qa'), { recursive: true });
    await writeFile(path.join(dir, 'visual-qa', 'shot.png'), Buffer.from([137, 80, 78, 71]));
    await writeFile(path.join(dir, 'code.txt'), 'changed\n', 'utf8');

    const cp = await createCheckpoint({ worktreePath: dir, runId: 'run-vqa', nodeId: 'coding', message: 'test cp' });
    assert.deepEqual(cp.changedFiles, ['code.txt']);
    assert.ok(cp.commitSha);
  }
});
