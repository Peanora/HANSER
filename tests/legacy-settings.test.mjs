import test from 'node:test';
import assert from 'node:assert/strict';
import { createCipheriv, randomBytes } from 'node:crypto';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMcpStore } from '../lib/integrations/mcp-store.mjs';
import { AGENT_ROLES, createAgentSettings } from '../lib/core/agent-settings.mjs';

for (const [name, open, fields] of [
  ['mcp-servers', createMcpStore, { servers: [] }],
  ['agent-settings', createAgentSettings, { providers: [], roles: Object.fromEntries(AGENT_ROLES.map(role => [role.id, 'env'])) }],
]) {
  test(name + ' reads authenticated Taskflow settings and writes HANSER on next save', async t => {
    const directory = await mkdtemp(join(await realpath(tmpdir()), 'legacy-settings-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const file = join(directory, name + '.json');
    const key = randomBytes(32);
    const iv = randomBytes(12);
    const format = 'taskflow-' + name + '-v1';
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(Buffer.from(format));
    const state = { revision: 3, ...fields };
    const ciphertext = Buffer.concat([cipher.update(JSON.stringify(state)), cipher.final()]);
    const raw = JSON.stringify({ format, iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), ciphertext: ciphertext.toString('base64') });
    await writeFile(join(directory, name + '.key'), key, { mode: 0o600 });
    await writeFile(file, raw, { mode: 0o600 });
    const options = { directory, environment: {} };
    const store = await open(options);
    assert.equal(await readFile(file, 'utf8'), raw);
    assert.equal((await store.save(state)).revision, 4);
    const current = await readFile(file, 'utf8');
    assert.equal(JSON.parse(current).format, 'hanser-' + name + '-v1');
    await open(options);
    await writeFile(file, current.replace('hanser-', 'taskflow-'));
    await assert.rejects(open(options), /无法读取或解密/);
  });
}
