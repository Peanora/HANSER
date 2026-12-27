import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { stripTypeScriptTypes } from 'node:module';
import { agents, createRegistry, discover } from '../desktop/cli/catalog.mjs';
import { terminalArguments } from '../desktop/cli/sessions.mjs';
import { createAgentSettings, AGENT_ROLES } from '../lib/core/agent-settings.mjs';
import { createAgenticLlm } from '../lib/agentic/llm.mjs';

async function directory(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'hanser-connect-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 4 }));
  return root;
}

test('all terminal commands are discoverable and use fixed interactive arguments', async t => {
  const root = await directory(t);
  const commands = agents.map(a => a.commands[0]);
  assert.equal(new Set(commands).size, 37);
  for (const name of commands) await writeFile(path.join(root, name + (process.platform === 'win32' ? '.exe' : '')), '');
  const found = await discover({ roots: [root], environment: {} });
  assert.deepEqual(found.map(a => a.key), agents.map(a => a.key));
  assert.deepEqual(terminalArguments('rovo'), ['rovodev', 'run']);
  assert.deepEqual(terminalArguments('openclaw'), ['tui']);
  assert.deepEqual(terminalArguments('nanobot'), ['agent']);
  assert.deepEqual(terminalArguments('vibe'), []);
});

test('managed Kimi reads stdin with an empty tool set and no inherited MCP, supports persisted bindings and final chat text', async t => {
  const root = await directory(t);
  const stub = path.join(root, 'kimi.cjs');
  await writeFile(stub, `
    const fs = require('node:fs'), assert = require('node:assert/strict');
    const args = process.argv.slice(2), arg = flag => args[args.indexOf(flag)+1];
    assert.ok(args.includes('--quiet'));
    assert.equal(arg('--skills-dir'), process.cwd());
    assert.ok(fs.readFileSync(arg('--agent-file'),'utf8').includes('tools: []'));
    assert.deepEqual(JSON.parse(fs.readFileSync(arg('--mcp-config-file'))), {mcpServers:{}});
    assert.equal(arg('--model'), 'fixture');
    assert.ok(!args.join(' ').includes('private-question'));
    assert.ok(fs.readFileSync(0,'utf8').includes('private-question'));
    console.log('fixture-reply');
  `);
  const registry = createRegistry({
    scan: () => discover({ roots: [], environment: { HANSER_KIMI_EXE: stub, HANSER_KIMI_MODEL: 'fixture' } }),
    check: async item => ({ ...item, status: 'unknown' }),
  });
  await registry.refresh();
  const options = { directory: root, environment: {}, desktopCli: registry };
  const settings = await createAgentSettings(options);
  const roles = Object.fromEntries(AGENT_ROLES.map(role => [role.id, 'cli-kimi']));
  await settings.save({ revision: 0, providers: [], roles });
  const config = (await createAgentSettings(options)).resolve('review');
  const messages = [{ role: 'user', content: 'private-question' }];
  const result = await createAgenticLlm({ config, fetchImpl: () => assert.fail('unexpected HTTP request') }).chat({ messages });
  assert.equal(result.content, 'fixture-reply');
  const chunks = [];
  const response = await config.cliStream({ messages, onChunk: chunk => chunks.push(chunk) });
  assert.deepEqual(chunks, ['fixture-reply']);
  assert.equal(response.usage.inputTokens, null);
  await writeFile(stub, 'process.exit(1)');
  await assert.rejects(config.cliStream({ messages }), /执行失败/u);
});

test('API presets retain distinct endpoints, use Chat Completions and never forward a stored key to another origin', async t => {
  const source = await readFile(new URL('../frontend/settings/presets.ts', import.meta.url), 'utf8');
  const outputText = stripTypeScriptTypes(source);
  const { PROVIDER_PRESETS: presets, detectPresetByUrl } = await import('data:text/javascript;base64,' + Buffer.from(outputText).toString('base64'));
  assert.equal(new Set(presets.map(p => p.id)).size, 20);
  assert.equal(detectPresetByUrl('https://api.openai.com.example.org/v1'), undefined);
  const settings = await createAgentSettings({ directory: await directory(t), environment: {} });
  const providers = presets.map(p => ({ id: p.id, name: p.vendor, baseUrl: p.baseUrl, model: p.defaultModel || 'local-model',
    apiKey: p.local ? '' : 'offline-fixture-key-123456', jsonMode: p.jsonMode }));
  const view = await settings.save({ revision: 0, providers, roles: settings.view().roles });
  for (const p of presets) {
    assert.equal(detectPresetByUrl(p.baseUrl + '/').id, p.id);
    const config = settings.resolveProvider(p.id);
    let request;
    const llm = createAgenticLlm({ config, fetchImpl: async (url, init) => {
      request = { url: String(url), auth: new Headers(init.headers).get('authorization'), model: JSON.parse(init.body).model };
      return Response.json({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'ok' } }] });
    } });
    const reply = await llm.chat({ messages: [{ role: 'user', content: 'demo' }] });
    assert.equal(reply.content, 'ok');
    assert.deepEqual(request, { url: p.baseUrl + '/chat/completions', auth: p.local ? null : 'Bearer offline-fixture-key-123456', model: config.model });
  }
  const changed = { ...view.providers[0], baseUrl: 'https://another.example.org/v1' };
  await assert.rejects(settings.save({ revision: 1, providers: [changed], roles: view.roles }), /密钥/u);
});
