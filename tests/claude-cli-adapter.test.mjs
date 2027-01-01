import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { runClaude } from '../desktop/cli/claude.mjs';
import { cliEnvironment } from '../desktop/cli/model.mjs';

const usage = (input, write, read) => ({ input_tokens: input, cache_creation_input_tokens: write, cache_read_input_tokens: read, output_tokens: 5 });

async function call(options = {}) {
  let args;
  const rows = [
    { type: 'assistant', session_id: 's', message: { content: [], usage: usage(4, 9000, 0) } },
    { type: 'assistant', session_id: 's', message: { content: [], usage: usage(4, 600, 9000) } },
    { type: 'result', subtype: 'success', is_error: false, session_id: 's', result: 'ok', usage: usage(8, 9600, 9000) },
  ];
  const result = await runClaude({ launch: { command: 'claude', prefix: [] }, cwd: '/tmp', env: {}, prompt: 'x', ...options,
    run: async (_command, list) => { args = list; return { stdout: rows.map(r => JSON.stringify(r)).join('\n'), exitCode: 0, terminationConfirmed: true }; } });
  return { args, result };
}

test('Claude receipts count cache writes and expose the context size that rotates a seat', async () => {
  const { result } = await call({ native: true, readOnly: true });
  assert.deepEqual(result.usage, { inputTokens: 9608, outputTokens: 5, cachedInputTokens: 9000, contextTokens: 9604 });
});

test('text calls replace the coding-agent prompt while native calls keep it', async () => {
  assert.ok((await call()).args.includes('--system-prompt'));
  assert.ok(!(await call({ native: true })).args.includes('--system-prompt'));
});

test('the CLI environment keeps USER so macOS can find the login', { skip: !process.env.USER }, () => {
  assert.equal(cliEnvironment('claude').USER, process.env.USER);
});

test('a writing seat runs commands only inside the Claude sandbox', async () => {
  const settings = args => {
    assert.equal(args.filter(arg => arg === '--settings').length, 1);
    const value = JSON.parse(args[args.indexOf('--settings') + 1]);
    assert.equal(value.disableAllHooks, true);
    return value.sandbox ?? null;
  };
  const { args } = await call({ native: true, platform: 'darwin' });
  assert.deepEqual(settings(args), { enabled: true, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false });
  assert.ok(!args.includes('bypassPermissions'));
  for (const options of [{ native: true, platform: 'win32' }, { native: true, readOnly: true, platform: 'darwin' }, { platform: 'darwin' }]) {
    assert.equal(settings((await call(options)).args), null);
  }
});

test('only the empty sandbox marker is removed from the workspace', async t => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'claude-marker-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const marker = path.join(cwd, '.claude', '.cc-writes');
  await mkdir(marker, { recursive: true });
  await call({ native: true, cwd });
  assert.equal(existsSync(path.join(cwd, '.claude')), false);
  await mkdir(marker, { recursive: true });
  await writeFile(path.join(cwd, '.claude', 'settings.json'), '{}');
  await call({ native: true, cwd });
  assert.equal(existsSync(path.join(cwd, '.claude', 'settings.json')), true);
});
