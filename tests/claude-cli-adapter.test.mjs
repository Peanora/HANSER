import assert from 'node:assert/strict';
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
