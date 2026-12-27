import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { _electron } from 'playwright-core';
import { ProjectStore } from '../lib/core/store.mjs';
import { recordedRun } from '../tests/helpers/space-fixture.mjs';

const home = await mkdtemp(path.join(tmpdir(), 'hanser-space-desktop-'));
let app;
const failures = [];
const env = { ...process.env, HANSER_DESKTOP_HOME: home, HANSER_NODE: process.execPath, LLM_BASE_URL: 'http://127.0.0.1:1/v1',
  LLM_API_KEY: '', LLM_MODEL: '' };
delete env.ELECTRON_RUN_AS_NODE;

async function seed() {
  const store = await new ProjectStore(path.join(home, 'projects')).init();
  try {
    const p = await store.create({ name: '轻轨', source: { filename: '需求.md', content: '选择起点并校验菜单边界。' } });
    p.runs.push(recordedRun(p.id));
    await store.save(p);
  } finally { store.close(); }
}

async function snap(page, name) {
  if (process.env.TF_SCREENSHOTS) {
    await page.screenshot({ path: path.join(process.env.TF_SCREENSHOTS, 'space-' + name + '.png'), scale: 'css' });
  }
}

async function smoke() {
  await seed();
  app = await _electron.launch({ args: ['desktop/main.mjs'], env, timeout: 30000 });
  const page = await app.firstWindow({ timeout: 25000 });
  page.setDefaultTimeout(12000);
  page.on('pageerror', error => failures.push(error.message));
  const button = name => page.getByRole('button', { name, exact: true });
  await page.getByTestId('desktop-project-space').click();
  await page.getByTestId('project-space').waitFor();
  await button('打开 轻轨').waitFor();
  const root = page.getByTestId('project-space');
  const shade = () => root.evaluate(el => getComputedStyle(el).colorScheme);
  if (await button('切换到浅色主题').isVisible()) await button('切换到浅色主题').click();
  await snap(page, 'electron-home');
  assert.equal(await shade(), 'light');
  await button('切换到深色主题').click();
  await button('切换到浅色主题').waitFor();
  await snap(page, 'electron-dark');
  assert.equal(await shade(), 'dark');
  await button('打开 轻轨').click();
  await button('Agent 工作台').click();
  await page.getByText('补足边界验证', { exact: true }).first().waitFor();
  await snap(page, 'electron-live-dark');
  await button('切换到浅色主题').click();
  await button('切换到深色主题').waitFor();
  await snap(page, 'electron-live');
  await button('上下文与交接').click();
  await page.getByLabel('人工备注').fill('桌面交接验证');
  await button('保存交接').click();
  await page.getByText(/桌面交接验证/u).first().waitFor();
  await button('实测记录').click();
  await page.getByText('序刻 · 离线甘特编辑器', { exact: true }).waitFor();
  await snap(page, 'electron-cases');
  await button('返回主流程图').click();
  await page.getByTestId('open-project-space').click();
  await page.getByTestId('project-space').waitFor();
  assert.deepEqual(failures, []);
  console.log('Desktop project space OK - isolated profile, run, handoff, case gallery, navigation');
}

try { await smoke(); }
finally {
  if (app) {
    await app.evaluate(({ app: main }) => main.quit()).catch(() => {});
    await app.close().catch(() => {});
  }
  await rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 120 });
}
