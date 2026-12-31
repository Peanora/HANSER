import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { runAntigravity } from '../desktop/cli/antigravity.mjs';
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
  await writeFile(script, key === 'codex' ? fakeCodex : fakeClaude);
  await writeFile(path.join(root, 'plan.json'), JSON.stringify(plan));
  const llm = createNativeReader({ launch: { key, command: process.execPath, prefix: [script] }, model: 'm', role: 'engineering',
    scope: { nodeId: 'coding', repoPath: repo, commit }, run: { id: 'r', projectId: 'p' }, nativeSessions: createNativeSessions() });
  const ctx = { state: { brownfield: { headCommitSha: commit } }, graph: {}, ac: new AbortController(), tracer: { log() {} } };
  const result = await runSupervisorAgent(ctx, { llm, purpose: 'director_next', prompt: 'RULES', input: { goal: 'GOAL' },
    revision: { repoPath: repo, commit } });
  const saved = path.join(root, 'ephemeral');
  return { result, rows: JSON.parse(await readFile(path.join(root, 'log.json'), 'utf8')),
    ephemeral: existsSync(saved) ? await readFile(saved, 'utf8') : '' };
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

// Speaks the app-server protocol. A thread lives only as long as its process.
const fakeCodex = `
const fs = require('node:fs'), path = require('node:path'), dir = __dirname;
const plan = JSON.parse(fs.readFileSync(path.join(dir, 'plan.json'))), log = path.join(dir, 'log.json');
const load = () => fs.existsSync(log) ? JSON.parse(fs.readFileSync(log)) : [];
const say = m => process.stdout.write(JSON.stringify(m) + '\\n');
const threadId = 'thread-' + process.pid; let turns = 0, total = 0;
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  const { id, method, params } = JSON.parse(line), reply = result => say({ id, result });
  if (method === 'initialize') reply({});
  if (method === 'account/read') reply({ account: { type: 'chatgpt' } });
  if (method === 'config/read') reply({ config: {} });
  if (method === 'mcpServerStatus/list') reply({ data: [], nextCursor: null });
  if (method === 'thread/start') reply({ thread: { id: threadId }, model: 'm', modelProvider: 'openai', cwd: params.cwd,
    approvalPolicy: 'never', sandbox: { type: 'readOnly', networkAccess: false }, ephemeral: fs.appendFileSync(path.join(dir, 'ephemeral'), String(params.ephemeral) + ' ') });
  if (method === 'turn/start') {
    const rows = load(), step = plan[rows.length] || {}, turnId = 't' + ++turns;
    rows.push({ threadId, turn: turns, cwd: params.cwd, prompt: params.input[0].text });
    fs.writeFileSync(log, JSON.stringify(rows));
    if (step.fail) process.exit(1);
    reply({ turn: { id: turnId } });
    const last = { inputTokens: step.tokens || 10, outputTokens: 1, cachedInputTokens: 0 }; total += last.inputTokens;
    say({ method: 'thread/tokenUsage/updated', params: { threadId, turnId, tokenUsage: { last, total: { inputTokens: total, outputTokens: turns, cachedInputTokens: 0 } } } });
    say({ method: 'item/completed', params: { threadId, turnId, item: { type: 'agentMessage', text: JSON.stringify(step.reply) } } });
    say({ method: 'turn/completed', params: { threadId, turn: { id: turnId, status: 'completed' } } });
  }
}).on('close', () => process.exit(0));
`;
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };

test('one Codex thread serves a decision without being saved, and ends with it', async t => {
  const { result, rows, ephemeral } = await supervise(t, [{ reply: read('one.md') }, { reply: read('two.md') }, { reply: done }], 'codex');
  assert.match(JSON.stringify(result), /"action":"repair"/u);
  assert.equal(new Set(rows.map(r => r.threadId)).size, 1);
  assert.deepEqual(rows.map(r => r.turn), [1, 2, 3]);
  assert.deepEqual(rows.map(r => isFull(r.prompt)), [true, false, false]);
  assert.match(rows[2].prompt, /fact two/u);
  assert.doesNotMatch(rows[2].prompt, /fact one/u);
  assert.equal(ephemeral, 'true ');
  assert.equal(alive(Number(rows[0].threadId.slice(7))), false);
  assert.equal(existsSync(rows[0].cwd), false);
});

test('a Codex thread that dies or grows too large is replaced with the whole request', async t => {
  const dead = await supervise(t, [{ reply: read('one.md') }, { fail: true }, { reply: done }], 'codex');
  assert.deepEqual(dead.rows.map(r => isFull(r.prompt)), [true, false, true]);
  assert.match(dead.rows[2].prompt, /fact one/u);
  const large = await supervise(t, [{ reply: read('one.md'), tokens: 5_000_000 }, { reply: done }], 'codex');
  assert.deepEqual(large.rows.map(r => isFull(r.prompt)), [true, true]);
  assert.equal(new Set(large.rows.map(r => r.threadId)).size, 2);
});

test('a resumed Antigravity turn books its own usage, not the running total', async t => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), 'tf-seat-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const usage = (input, output, cached) => ({ input_tokens: input, output_tokens: output, cache_read_tokens: cached });
  const replies = [[usage(15028, 23, 0), usage(15028, 23, 0)], [usage(2427, 23, 12834), usage(17455, 46, 12834)]];
  const run = async (command, args, { onStdout }) => {
    const [step, total] = replies.shift();
    for (const row of [{ event: 'init', init: { permission_mode: 'proceed-in-sandbox' } },
      { event: 'step_update', step_update: { step_type: 'agent_response', text_delta: 'ok', usage: step } },
      { event: 'result', result: { conversation_id: 'usage-thread', status: 'SUCCESS', response: 'ok', usage: total } }]) onStdout(Buffer.from(JSON.stringify(row) + '\n'));
    return { exitCode: 0, terminationConfirmed: true };
  };
  const turn = resumeConversationId => runAntigravity({ launch: { command: 'agy', prefix: [] }, cwd, env: process.env, model: 'm',
    prompt: 'x', native: true, readOnly: true, resumeConversationId, run });
  assert.deepEqual((await turn(null)).usage, { inputTokens: 15028, outputTokens: 23, cachedInputTokens: 0 });
  assert.deepEqual((await turn('usage-thread')).usage,
    { inputTokens: 2427, outputTokens: 23, cachedInputTokens: 12834, contextTokens: 15261 });
});
