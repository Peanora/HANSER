import { setTimeout } from 'node:timers/promises';
import { chromium } from 'playwright-core';
import { minimalEnv } from '../lib/runtime/managed-process.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { withBrowserJourney, checkLocalColdStart } from './helpers/native-delivery.mjs';
import { createLocalSqliteRuntime, createMockLlmForRole } from './helpers/studio-fixture.mjs';
import { spaceServer } from './helpers/space-fixture.mjs';

async function request(url, body, status = 200) {
  const response = await fetch(url, body === undefined ? {} : {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  const json = await response.json();
  assert.equal(response.status, status, JSON.stringify(json).slice(0, 360));
  return json;
}

async function localPackage(s, delivery, sha) {
  const browser = await chromium.launch({ channel: 'msedge', headless: true, chromiumSandbox: true, env: minimalEnv() });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(9000);
    await page.goto(s.url);
    await page.getByTestId('open-project-space').click();
    await page.getByRole('button', { name: '本机核对', exact: true }).click();
    const input = page.getByLabel('选择交付 ZIP');
    const download = await fetch(delivery + '/download');
    assert.equal(download.status, 200);
    const buffer = Buffer.from(await download.arrayBuffer());
    const file = { name: 'HANSER.zip', mimeType: 'application/zip', buffer };
    await input.setInputFiles(file);
    const card = page.locator('.ps-block').filter({ hasText: sha });
    await card.waitFor();
    assert.match(await card.innerText(), /与本机交付凭据一致/u);
    assert.match(await card.innerText(), /历史记录\s*通过/u);
    buffer[buffer.readUInt16LE(26) + 30] ^= 1;
    await input.setInputFiles(file);
    await page.getByText(/交付 ZIP 的内容校验失败/u).waitFor();
    await card.waitFor();
    assert.match(await card.innerText(), /与本机交付凭据一致/u);
    // Repacking identical files changes the container receipt even if entry checks all pass.
    const repacked = Buffer.from(buffer);
    repacked[repacked.readUInt16LE(26) + 30] ^= 1;
    repacked[10] ^= 1;
    repacked[repacked.readUInt32LE(repacked.length - 6) + 12] ^= 1;
    await input.setInputFiles({ ...file, buffer: repacked });
    await page.getByText('交付包摘要不匹配', { exact: true }).waitFor();
    await page.getByText('存在不一致', { exact: true }).waitFor();
  } finally { await browser.close(); }
}

async function finish(base, id) {
  const deadline = Date.now() + 95000;
  const url = base + '/' + id + '/automatic-delivery?compact=1';
  while (Date.now() < deadline) {
    const ad = await request(url);
    if (!['running', 'queued', 'starting'].includes(ad.status)) {
      if (ad.status !== 'completed') {
        const { run } = await request(base + '/' + id);
        assert.fail([ad.phase, run.automaticDelivery?.error, run.nodeTraces?.[ad.phase]?.summary].filter(Boolean).join(' · '));
      }
      assert.equal(ad.canIterate, true);
      return request(base + '/' + id + '/automatic-delivery');
    }
    await setTimeout(250);
  }
  assert.fail('delivery did not finish');
}

// Only the repository's own deterministic, trusted fixture uses this local runtime.
test('project space · verified web archive to source, independent check, preview and new version', { timeout: 210000 }, async t => {
  const runtime = createLocalSqliteRuntime();
  const journey = withBrowserJourney(createMockLlmForRole(), 'Demo');
  const observed = [];
  const marker = 'PROJECT-SPACE-HANDOFF-77';
  const agenticLlmForRole = role => {
    const client = journey(role);
    return { chat(input) {
      observed.push({ role, purpose: input.purpose, reference: JSON.stringify(input.messages).includes(marker) });
      return client.chat(input);
    } };
  };
  const s = await spaceServer(t, {
    agenticDeliveryDefault: true, agenticLlmForRole,
    agenticStartRuntime: runtime, agenticUseSandbox: false, agenticRunBrowser: true,
    agenticColdStartCheck: checkLocalColdStart(runtime), agenticVerifyArchive: true,
    automaticDeliveryReady: { available: true, ready: true },
  });
  const { project } = await request(s.url + '/api/projects', { name: 'Demo', filename: 'req.md', content: 'Build a minimal hello page.' }, 201);
  const base = s.url + '/api/projects/' + project.id + '/runs';
  const { run } = await request(base, { mode: 'model', automaticDelivery: {
    modelUsageConfirmed: true, workflowTemplate: 'standard', requirePrdApproval: false,
  } }, 201);
  const ad = await finish(base, run.id);
  const url = s.url + '/api/space/' + project.id + '/' + run.id;
  const first = await request(url);
  assert.ok(first.version.delivered);
  assert.equal(first.version.archive, ad.delivery.sha256);
  assert.equal(first.gates.find(g => g.id === 'binding').status, 'passed');
  const index = await request(url + '/sources');
  assert.ok(index.available, index.reason);
  const source = index.files.find(f => f.path === 'src/app.mjs');
  assert.ok(source && source.sha256);
  const { text } = await request(url + '/source?path=src/app.mjs');
  assert.match(text, /Demo/u);
  const { audit } = await request(url + '/audit', {
    rules: [{ kind: 'source', path: source.path, expected: 'Demo' }, { kind: 'sha256', path: source.path, expected: source.sha256 }],
  }, 201);
  assert.deepEqual(audit.results.map(r => r.status), ['passed', 'passed']);
  const delivery = base + '/' + run.id + '/automatic-delivery';
  await localPackage(s, delivery, first.version.archive);
  const { preview } = await request(delivery + '/preview', {});
  assert.match(await (await fetch(preview.url)).text(), /Demo/u);
  assert.equal((await request(delivery + '/stop-preview', {})).preview.active, false);
  const { handoff } = await request(url + '/handoff', { note: marker, sections: ['tasks'], limit: 1200 }, 201);
  const { plan } = await request(url + '/plan', { feedback: 'Keep Demo visible. Refine the heading.', handoffId: handoff.id });
  assert.equal(plan.executable, true);
  const input = { feedback: plan.feedback, modelUsageConfirmed: true, spacePlan: { proof: plan.proof, handoffId: handoff.id } };
  await request(delivery + '/iterate', { ...input, feedback: 'different' }, 409);
  assert.ok(!observed.some(c => c.reference));
  observed.length = 0;
  const { run: next } = await request(delivery + '/iterate', input, 201);
  assert.equal(next.iterationFeedback, plan.feedback);
  assert.match(next.iterationReference, /来源版本/u);
  assert.notEqual(next.id, run.id);
  await finish(base, next.id);
  assert.ok(observed.some(c => c.reference && /cod/iu.test(c.purpose)), 'selected handoff must reach the coding model');
  assert.ok(observed.some(c => c.role === 'spec'));
  assert.ok(!observed.some(c => c.role === 'spec' && c.reference), 'historical notes must not become requirements');
  const delta = await request(url + '/compare?project=' + project.id + '&run=' + next.id);
  assert.equal(delta.right.parent, run.id);
  assert.equal(delta.left.archive, first.version.archive);
  assert.equal(delta.right.delivered, true);
  assert.equal((await request(url + '/source?path=src/app.mjs')).text, text);
});
