import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createNativeReader, createNativeSessions } from '../desktop/cli/native-coder.mjs';
import { runSupervisorAgent } from '../lib/agentic/workflow/supervisor-agent.mjs';

// Stands in for Claude Code: conversations belong to a directory, like the real one.
const fakeClaude = `
const fs = require('node:fs'), path = require('node:path');
const dir = __dirname, args = process.argv.slice(2), prompt = fs.readFileSync(0, 'utf8');
const plan = JSON.parse(fs.readFileSync(path.join(dir, 'plan.json')));
const log = path.join(dir, 'log.json'), rows = fs.existsSync(log) ? JSON.parse(fs.readFileSync(log)) : [];
const at = args.indexOf('--resume'), resume = at < 0 ? null : args[at + 1];
const step = plan[rows.length] || {};
const id = resume || 'chat-' + rows.length;
const known = rows.some(r => r.id === resume && r.cwd === process.cwd());
const failed = Boolean(resume && (!known || step.fail));
rows.push({ id: failed ? null : id, resume, cwd: process.cwd(), prompt, failed });
fs.writeFileSync(log, JSON.stringify(rows));
if (failed) { console.error('No conversation found'); process.exit(1); }
const usage = { input_tokens: step.tokens || 10, output_tokens: 1 };
console.log(JSON.stringify({ type: 'assistant', session_id: id, message: { content: [], usage } }));
console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, session_id: id, result: JSON.stringify(step.reply), usage }));
`;
const read = file => ({ tools: [{ name: 'read', file }] });
const done = { action: 'repair', reason: 'enough' };

async function supervise(t, plan, key = 'claude') {
  const root = await mkdtemp(path.join(os.tmpdir(), 'tf-follow-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 4 }));
  const repo = path.join(root, 'repo');
  const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', windowsHide: true }).trim();
  execFileSync('git', ['init', '-q', repo]);
  for (const name of ['one', 'two', 'three']) await writeFile(path.join(repo, name + '.md'), 'fact ' + name);
  git('add', '.');
  git('-c', 'user.name=QA', '-c', 'user.email=test@local.invalid', 'commit', '-qm', 'baseline');
  const commit = git('rev-parse', 'HEAD');
  const script = path.join(root, 'cli.cjs');
  await writeFile(script, fakeClaude);
  await writeFile(path.join(root, 'plan.json'), JSON.stringify(plan));
  const calls = [];
  const execute = key === 'claude' ? undefined : async options => {
    calls.push(options);
    return { text: JSON.stringify(plan[calls.length - 1].reply), conversationId: 'thread', usage: { inputTokens: 10, outputTokens: 1 } };
  };
  const llm = createNativeReader({ launch: { key, command: process.execPath, prefix: [script] }, model: 'm', role: 'engineering',
    scope: { nodeId: 'coding', repoPath: repo, commit }, run: { id: 'r', projectId: 'p' }, nativeSessions: createNativeSessions(), execute });
  const ctx = { state: { brownfield: { headCommitSha: commit } }, graph: {}, ac: new AbortController(), tracer: { log() {} } };
  const result = await runSupervisorAgent(ctx, { llm, purpose: 'director_next', prompt: 'RULES', input: { goal: 'GOAL' },
    revision: { repoPath: repo, commit } });
  const log = path.join(root, 'log.json');
  return { result, calls, rows: existsSync(log) ? JSON.parse(await readFile(log, 'utf8')) : [] };
}

const isFull = prompt => /RULES/u.test(prompt) && /GOAL/u.test(prompt);

test('a resumed supervisor conversation receives only the new observations', async t => {
  const { result, rows } = await supervise(t, [{ reply: read('one.md') }, { reply: read('two.md') }, { reply: done }]);
  assert.match(JSON.stringify(result), /"action":"repair"/u);
  assert.deepEqual(rows.map(r => r.resume), [null, 'chat-0', 'chat-0']);
  assert.equal(new Set(rows.map(r => r.cwd)).size, 1);
  assert.deepEqual(rows.map(r => isFull(r.prompt)), [true, false, false]);
  assert.match(rows[1].prompt, /fact one/u);
  assert.match(rows[2].prompt, /fact two/u);
  assert.doesNotMatch(rows[2].prompt, /fact one/u);
  assert.equal(existsSync(rows[0].cwd), false);
});

test('a lost conversation is restarted with the whole request, then continues from the new one', async t => {
  const { rows } = await supervise(t, [{ reply: read('one.md') }, { fail: true }, { reply: read('two.md') }, { reply: done }]);
  assert.deepEqual(rows.map(r => r.resume), [null, 'chat-0', null, 'chat-2']);
  assert.ok(isFull(rows[2].prompt));
  assert.match(rows[2].prompt, /fact one/u);
  assert.equal(isFull(rows[3].prompt), false);
  assert.match(rows[3].prompt, /fact two/u);
});

test('a conversation over the context cap is replaced and the new one gets everything', async t => {
  const { rows } = await supervise(t, [{ reply: read('one.md'), tokens: 5_000_000 }, { reply: read('two.md') }, { reply: done }]);
  assert.deepEqual(rows.map(r => r.resume), [null, null, 'chat-1']);
  assert.ok(isFull(rows[1].prompt));
  assert.match(rows[1].prompt, /fact one/u);
});

test('ephemeral Codex readers still receive the whole request every time', async t => {
  const { calls } = await supervise(t, [{ reply: read('one.md') }, { reply: read('two.md') }, { reply: done }], 'codex');
  assert.equal(calls.length, 3);
  assert.ok(calls.every(call => !call.resumeConversationId && isFull(call.prompt)));
  assert.match(calls[2].prompt, /fact one/u);
});
