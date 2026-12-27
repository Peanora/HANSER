import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { _electron } from 'playwright-core';

const home = await mkdtemp(path.join(tmpdir(), 'hanser-workbench-'));
const repo = path.join(home, 'demo-repository');
const env = {
  ...process.env,
  HANSER_DESKTOP_HOME: path.join(home, 'profile'),
  HANSER_NODE: process.execPath,
  LLM_BASE_URL: 'http://127.0.0.1:1/v1',
  LLM_API_KEY: '',
  LLM_MODEL: '',
};
delete env.ELECTRON_RUN_AS_NODE;

async function seedRepository() {
  await mkdir(repo);
  const git = (...args) => execFileSync('git', args, { cwd: repo, windowsHide: true });
  git('init', '-q');
  await writeFile(path.join(repo, 'main.js'), '// before\n');
  git('add', 'main.js');
  git('-c', 'user.name=fixture', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'fixture');
  await writeFile(path.join(repo, 'main.js'), '// after\n');
}

async function capture(page, name) {
  if (!process.env.TF_SCREENSHOTS) return;
  await page.mouse.move(4, 4);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: path.join(process.env.TF_SCREENSHOTS, name + '.png'),
    scale: 'css', animations: 'disabled', caret: 'hide',
  });
}

async function checkWorkbench(app) {
  const errors = [];
  const page = await app.firstWindow({ timeout: 30000 });
  page.setDefaultTimeout(16000);
  page.on('pageerror', error => errors.push(error.message));
  const button = name => page.getByRole('button', { name, exact: true });
  const tab = name => page.getByRole('tab', { name, exact: true });
  const resize = (width, height) => app.evaluate(({ BrowserWindow }, size) => {
    BrowserWindow.getAllWindows()[0].setSize(size.width, size.height);
  }, { width, height });

  const draft = page.getByLabel('输入需求或指令');
  await page.getByText('今天想完成什么？').waitFor();
  await draft.waitFor();
  await resize(1366, 850);
  if (await button('切换到浅色主题').isVisible()) await button('切换到浅色主题').click();
  assert.equal(await tab('对话').getAttribute('aria-selected'), 'true');
  assert.equal((await fetch(new URL('/api/projects', page.url()))).status, 403);
  await capture(page, 'welcome');

  await draft.fill('核对目录里的文件和改动');
  await button('切换到深色主题').click();
  await button('切换到浅色主题').waitFor();
  await capture(page, 'dark-draft');
  await tab('工作台').click();
  await page.getByTitle('独立窗口打开工作台').waitFor();
  await capture(page, 'studio');
  await tab('对话').click();
  assert.equal(await draft.inputValue(), '核对目录里的文件和改动');
  await button('切换到浅色主题').click();
  await draft.fill('');

  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
  }, repo);
  await button('打开目录').click();
  await page.getByTitle(repo, { exact: true }).first().waitFor();
  if (!await button('文件').isVisible()) await page.getByTitle('切换右侧工作栏').click();
  await button('文件').click();
  await page.getByText('main.js', { exact: true }).first().click();
  await page.getByText('// after', { exact: false }).first().waitFor();
  await capture(page, 'files');

  await button('改动').click();
  await page.locator('.patchRow.add').filter({ hasText: 'after' }).waitFor();
  await page.locator('.patchRow.del').filter({ hasText: 'before' }).waitFor();
  assert.equal(await page.locator('.patchTools .plusLines').innerText(), '+1');
  assert.equal(await page.locator('.patchTools .minusLines').innerText(), '−1');
  await capture(page, 'changes');
  await page.locator('.patchTitle').click();
  assert.equal(await page.locator('.patchRows').count(), 0);
  await page.locator('.patchTitle').click();

  await resize(960, 680);
  await button('编排').click();
  await page.getByText('暂无运行中的编排图').waitFor();
  await capture(page, 'narrow');
  await page.getByTitle('切换右侧工作栏').click();
  await page.locator('.inspector').waitFor({ state: 'detached' });
  await draft.waitFor();
  assert.deepEqual(errors, []);
}

let app;
try {
  await seedRepository();
  app = await _electron.launch({ args: ['desktop/main.mjs'], env, timeout: 40000 });
  await checkWorkbench(app);
  console.log('Desktop workbench OK: draft, theme, studio, files, diff and narrow layout.');
} finally {
  if (app) {
    await app.evaluate(({ app: main }) => main.quit()).catch(() => {});
    await app.close().catch(() => {});
  }
  await rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 120 });
}
