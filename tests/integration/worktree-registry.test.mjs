import test from 'node:test';
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const git = (cwd, ...args) => childProcess.execFileSync('git', args, { cwd, windowsHide: true, encoding: 'utf8' }).trim();

function repository(root, name) {
  const repo = path.join(root, name);
  git(root, 'init', '-b', 'main', repo);
  git(repo, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--allow-empty', '-m', 'seed');
  return repo;
}

// Intercept the async Git boundary during import only. All commands except
// the held, failing add still use real Git in the isolated fixture.
async function observeGit(before) {
  const saved = childProcess.execFile;
  const run = promisify(saved);
  childProcess.execFile = Object.assign((...args) => saved(...args), {
    [promisify.custom]: async (file, args, options) => {
      if (file === 'git') await before(options.cwd, args);
      return run(file, args, options);
    },
  });
  syncBuiltinESMExports();
  try {
    return await import('../../lib/runtime/git-worktree.mjs?registry-test');
  } finally {
    childProcess.execFile = saved;
    syncBuiltinESMExports();
  }
}

test('worktree mutations share the Git common directory queue and a failed add frees its successors', { timeout: 30000 }, async t => {
  const root = await mkdtemp(path.join(await realpath(os.tmpdir()), 'wt-registry-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 4 }));
  const repo = repository(root, 'one');
  const other = repository(root, 'two');
  const linked = path.join(root, 'linked');
  const stale = path.join(root, 'stale');
  git(repo, 'worktree', 'add', '--detach', linked);
  git(repo, 'worktree', 'add', '--detach', stale);

  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  const adding = Promise.withResolvers();
  const removing = Promise.withResolvers();
  const overlapping = [];
  let held = false;
  const { provisionWorktree, removeWorktree } = await observeGit(async (cwd, args) => {
    if (args.includes('hanser/blocked')) {
      held = true;
      started.resolve();
      await release.promise;
      held = false;
      throw Error('simulated add failure');
    }
    if (!held || cwd === other) return;
    // Wait for both contenders to reach the registry boundary. No sleeps.
    if (args.includes('--git-common-dir') || args.includes('worktree')) {
      (cwd === linked ? adding : removing).resolve();
    }
    if (args.includes('worktree')) overlapping.push(args.slice(args.indexOf('worktree'), args.indexOf('worktree') + 2));
  });
  const add = (repoPath, runId) => provisionWorktree({ repoPath, runId, worktreesRoot: root });
  const failure = assert.rejects(add(repo, 'blocked'), /simulated add failure/u);
  await started.promise;
  const followups = Promise.allSettled([add(linked, 'second'), removeWorktree({ repoPath: repo, worktreePath: stale })]);
  try {
    await Promise.all([adding.promise, removing.promise]);
    // An independent repository must finish while the first add is still held.
    const independent = await add(other, 'unrelated');
    assert.equal(git(independent.worktreePath, 'rev-parse', 'HEAD'), git(other, 'rev-parse', 'HEAD'));
  } finally {
    release.resolve();
  }
  await failure;
  const [created, removed] = await followups;
  assert.deepEqual(overlapping, [], 'another operation touched the same registry during worktree add');
  assert.equal(created.status, 'fulfilled', created.reason?.message);
  assert.equal(removed.value?.removed, true, removed.reason?.message);
  assert.equal(git(created.value.worktreePath, 'rev-parse', 'HEAD'), git(repo, 'rev-parse', 'HEAD'));
});
