import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { gitBytes, includeSource, readGitSnapshot } from '../lib/runtime/git-snapshot.mjs';

test('gitBytes ignores EPIPE on stdin when git ls-tree exits before stdin closes', async () => {
  const endCalls = [];
  const run = (_cmd, _args, _opts, cb) => {
    const stdin = new EventEmitter();
    stdin.end = (...args) => {
      endCalls.push(args);
      queueMicrotask(() => {
        stdin.emit('error', Object.assign(new Error('write EPIPE'), { code: 'EPIPE', syscall: 'write' }));
        cb(null, Buffer.from('tree-output'));
      });
    };
    return { stdin };
  };

  const out = await gitBytes(process.cwd(), ['ls-tree', '-rlz', '--full-tree', 'HEAD'], '', undefined, 1024, run);
  assert.equal(out.toString('utf8'), 'tree-output');
  assert.deepEqual(endCalls, [[]]);
});

test('gitBytes reports git failure instead of leaking stdin EPIPE on non-empty input', async () => {
  const endCalls = [];
  const run = (_cmd, _args, _opts, cb) => {
    const stdin = new EventEmitter();
    stdin.end = (...args) => {
      endCalls.push(args);
      queueMicrotask(() => {
        stdin.emit('error', Object.assign(new Error('write EPIPE'), { code: 'EPIPE', syscall: 'write' }));
        cb(new Error('git exited with code 128'), Buffer.alloc(0));
      });
    };
    return { stdin };
  };

  await assert.rejects(
    gitBytes(process.cwd(), ['cat-file', '--batch'], 'deadbeef\n', undefined, 1024, run),
    /无法读取指定的 Git 快照/u,
  );
  assert.deepEqual(endCalls, [['deadbeef\n']]);
});

test('readGitSnapshot reads committed blobs from a real repository', async (t) => {
  const repoDir = await mkdtemp(path.join(os.tmpdir(), 'hanser-git-snapshot-'));
  t.after(() => rm(repoDir, { recursive: true, force: true, maxRetries: 3 }));
  const git = (args) => execFileSync('git', args, { cwd: repoDir, encoding: 'utf8', windowsHide: true }).trim();
  git(['init', '-b', 'main']);
  git(['config', 'user.name', 'Snapshot Test']);
  git(['config', 'user.email', 'snapshot@local.invalid']);
  await writeFile(path.join(repoDir, 'calc.mjs'), 'export const answer = 42;\n');
  git(['add', '-A']);
  git(['commit', '-m', 'init']);
  const commit = git(['rev-parse', 'HEAD']);

  const files = await readGitSnapshot({ repoPath: repoDir, commit, include: includeSource });
  assert.equal(files.get('calc.mjs')?.toString('utf8'), 'export const answer = 42;\n');
});
