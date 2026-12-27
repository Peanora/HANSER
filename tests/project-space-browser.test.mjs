import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { minimalEnv } from '../lib/runtime/managed-process.mjs';
import { recordedRun, spaceServer, newer } from './helpers/space-fixture.mjs';

const button = (page, name) => page.getByRole('button', { name, exact: true });
const click = (page, name) => button(page, name).click();
const waitText = (page, text) => page.locator('.ps-scroll').getByText(text).first().waitFor();

async function checkSize(page, name) {
  const fits = await page.locator('.ps-scroll').evaluate(e => e.scrollWidth <= e.clientWidth + 1);
  assert.ok(fits, name + ' should have no page overflow');
}

async function markRun(page) {
  assert.equal(await page.getByRole('button', { name: /导出成果册|导出摘要|下载案例包/u }).count(), 0);
  await click(page, '标记版本');
  await page.getByLabel('版本名称').fill('V1.1');
  await page.getByLabel('版本说明').fill('复测菜单焦点问题');
  await page.getByLabel('标为实测记录').check();
  await click(page, '保存标记');
  await waitText(page, '复测菜单焦点问题');
  await click(page, '实测记录');
  await click(page, '评审中断');
  await waitText(page, '魔法演武场 · 雷电与寒冰');
  await click(page, '查看依据');
  await waitText(page, /未计作正式交付/u);
  assert.equal(await page.getByText('历史 ZIP', { exact: true }).count(), 0);
  await click(page, '关闭');
  await click(page, '失败案例');
  await waitText(page, '会议室与实验设备排期');
  await waitText(page, '费用报销多级审批');
  await click(page, '我的实测');
  await waitText(page, '复测菜单焦点问题');
  await click(page, '查看记录');
  await page.locator('.ps-tabs').waitFor();
}

async function collaboration(page) {
  await click(page, 'Agent 工作台');
  await click(page, '新建事项');
  await page.getByLabel('关联对象').selectOption('task/T1');
  await page.getByLabel('事项类型').selectOption('blocker');
  await page.getByLabel('事项内容').fill('切换菜单后焦点丢失');
  await click(page, '记录事项');
  await waitText(page, '1 项待处理 · 1 项阻塞');
  await page.getByLabel('跟进说明').fill('在桌面端复现');
  await click(page, '添加跟进');
  await waitText(page, /在桌面端复现/u);
  await click(page, '上下文与交接');
  await click(page, '预览内容');
  await waitText(page, /切换菜单后焦点丢失/u);
  await click(page, 'Agent 工作台');
  await page.getByLabel('跟进说明').fill('已在目标版按原步骤复核');
  await click(page, '标为已解决');
  await waitText(page, '0 项待处理 · 0 项阻塞');
}

async function acceptance(page) {
  await click(page, '测试验收');
  await click(page, '查看测试文件');
  const tests = page.getByRole('dialog', { name: '本轮测试文件' });
  await tests.getByText('tests/menu.test.mjs', { exact: true }).first().waitFor();
  await tests.getByText(/assert.equal.*menuClosed/u).first().waitFor();
  assert.equal(await tests.getByText('summary.md', { exact: true }).count(), 0);
  assert.equal(await page.evaluate(() => window.testFileRan), undefined);
  await click(page, '关闭');
  const notes = page.getByLabel('人工验收意见');
  await notes.fill('这条意见仅适用于矩阵用例');
  await click(page, '未验证');
  await waitText(page, '玩家可以开车');
  assert.equal(await notes.inputValue(), '', 'a verdict must not leak onto a filtered case');
  await notes.fill('手动复测菜单切换，返回键无效');
  await page.getByLabel('人工结论').selectOption('failed');
  await click(page, '保存意见');
  await waitText(page, /手动复测菜单切换，返回键无效/u);
  await click(page, '安排修复');
  const changes = page.getByLabel('本轮修改要求');
  assert.match(await changes.inputValue(), /EXP-01.*玩家可以开车/u);
  assert.match(await changes.inputValue(), /返回键无效/u);
  await changes.fill('保留改动中的文字');
  await click(page, '测试验收');
  await click(page, '未验证');
  await click(page, '加入回归规则');
  await page.getByLabel('规则类型').selectOption('contains');
  await page.getByLabel('检查对象').fill('summary.md');
  await page.getByLabel('预期值').fill('菜单验证通过');
  await click(page, '添加');
  await click(page, '运行独立检查');
  await page.getByLabel('历史检查').waitFor();
  await waitText(page, '独立检查记录');
  await click(page, '清空草稿');
  await click(page, '通过');
  await click(page, '加入回归规则');
  await click(page, '运行独立检查');
  await click(page, '固定回归基线');
  await click(page, '启用自动回归');
  await button(page, '按基线检查此版').waitFor();
  await click(page, '按基线检查此版');
  await waitText(page, /手动回归/u);
  await click(page, '停用自动回归');
  await button(page, '固定回归基线').waitFor();
}

async function synchronize(page) {
  await click(page, '上下文与交接');
  const second = await page.context().newPage();
  try {
    second.setDefaultTimeout(11500);
    await second.goto(page.url());
    await second.getByLabel('人工备注').fill('另一个窗口的手动记录');
    await click(second, '保存交接');
    await button(second, '用于迭代').waitFor();
    await button(page, '用于迭代').waitFor({ timeout: 14500 });
    await page.getByText('交接记录', { exact: true }).first().waitFor();
    assert.match(await page.locator('.ps-block details').filter({ hasText: '另一个窗口的手动记录' }).first().textContent(), /另一个窗口/u);
  } finally { await second.close(); }
}

async function iteration(page) {
  await click(page, '上下文与交接');
  await page.getByLabel('人工备注').fill('保留菜单键盘操作');
  await click(page, '保存交接');
  await waitText(page, /保留菜单键盘操作/u);
  await page.locator('.ps-block details').filter({ hasText: '保留菜单键盘操作' }).first().waitFor();
  await click(page, '用于迭代');
  assert.equal(await page.getByLabel('本轮修改要求').inputValue(), '保留改动中的文字');
  assert.ok(await page.getByLabel('附上同版交接').inputValue());
  await click(page, '带入未通过项');
  assert.match(await page.getByLabel('本轮修改要求').inputValue(), /返回键无效/u);
  await click(page, '分析影响');
  const final = page.locator('.ps-prose').filter({ hasText: '保留菜单键盘操作' });
  await final.waitFor();
  assert.match(await final.innerText(), /返回键无效/u);
  await click(page, '保存草稿');
  await button(page, '载入草稿').waitFor();
  const route = new URL(page.url());
  assert.equal(route.searchParams.get('spaceTab'), 'continuation');
  assert.equal(route.searchParams.get('space'), 'cases');
  assert.doesNotMatch(decodeURIComponent(page.url()), /保留改动|返回键|菜单交互/u);
  await page.reload();
  await click(page, '载入草稿');
  assert.match(await page.getByLabel('本轮修改要求').inputValue(), /返回键无效/u);
  assert.ok(await page.getByLabel('附上同版交接').inputValue());
}

async function comparisons(page, run) {
  await click(page, '版本对比');
  await waitText(page, '变化量');
  const target = page.getByLabel('目标版本');
  assert.ok((await target.inputValue()).endsWith(run.id));
  await click(page, '交换版本');
  assert.ok(!(await target.inputValue()).endsWith(run.id));
  await click(page, '代码与资料');
  await waitText(page, '菜单验证通过');
  await click(page, '本轮补丁');
  await waitText(page, /\+new/u);
  await page.getByLabel('切换运行版本').selectOption({ index: 1 });
  await click(page, '持续迭代');
  assert.equal(await page.getByLabel('本轮修改要求').inputValue(), '');
  await click(page, '测试验收');
  await click(page, '未验证');
  await click(page, '安排修复');
  assert.match(await page.getByLabel('修订意见').inputValue(), /EXP-01.*玩家可以开车/u);
  await click(page, '上下文与交接');
  assert.doesNotMatch(await page.locator('.ps-scroll').innerText(), /保留菜单键盘操作/u);
}

async function unexpectedFrame(page, dir) {
  const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/w8AAgMBgAHijQAAAABJRU5ErkJggg==', 'base64');
  const sha = bytes => createHash('sha256').update(bytes).digest('hex');
  const proof = { runId: 'demo-run', projectId: 'demo-project', candidateCommit: '4'.repeat(40) };
  const meta = { ...proof, version: '帧尺寸测试', windowsExeSha256: sha('exe'), windowsZipSha256: sha('zip'), firstFrameSha256: sha(image) };
  await mkdir(path.join(dir, 'docs'), { recursive: true });
  await mkdir(path.join(dir, 'Windows'));
  await writeFile(path.join(dir, 'RELEASE-MANIFEST.json'), JSON.stringify(meta));
  await writeFile(path.join(dir, 'RELEASE-RECEIPT.json'), JSON.stringify({ ...proof, overallPassed: true, verdict: 'passed', status: 'completed' }));
  await writeFile(path.join(dir, 'docs/windows-player.json'), JSON.stringify({ commit: proof.candidateCommit, smoke: 'window-rendered' }));
  await writeFile(path.join(dir, 'Windows.zip'), 'zip');
  await writeFile(path.join(dir, 'Windows/Game.exe'), 'exe');
  await writeFile(path.join(dir, 'first-frame.png'), image);
  await click(page, '本机核对');
  await page.locator('input[webkitdirectory]').setInputFiles(dir);
  await waitText(page, /首帧尺寸 1 × 1/u);
  await click(page, '核对 ZIP');
  await waitText(page, '已核对');
  await click(page, '保存在本机');
  await button(page, '更新本机记录').waitFor();
  await click(page, '实测记录');
  await click(page, '本机留档');
  await waitText(page, '首帧待复核');
  await click(page, '打开留档');
  await waitText(page, /首帧尺寸 1 × 1/u);
  assert.equal(await button(page, '核对 ZIP').count(), 0, '压缩包不得进入浏览器缓存');
  await click(page, '移除');
  await click(page, '移除记录');
  await page.getByLabel('查看本机版本').waitFor({ state: 'detached' });
  assert.equal(await readFile(path.join(dir, 'Windows.zip'), 'utf8'), 'zip');
  assert.deepEqual(await readFile(path.join(dir, 'first-frame.png')), image);
  await click(page, '实测记录');
  await click(page, '本机留档');
  await waitText(page, '在“本机核对”保存记录后，可以在这里再次查看。');
  assert.equal(await button(page, '打开留档').count(), 0);
}

async function narrow(page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await click(page, '我的项目');
  await checkSize(page, 'library');
  await click(page, '打开 轻轨');
  for (const name of ['运行概览', 'Agent 工作台', '测试验收', '版本对比', '持续迭代', '上下文与交接', '代码与资料', '实测记录', '本机核对']) {
    await click(page, name);
    await page.locator('.ps-block:visible,.ps-empty:visible').first().waitFor();
    await checkSize(page, name);
  }
}

async function stream(page, s) {
  const fresh = recordedRun(s.project.id, { createdAt: '2026-01-05T00:00:00Z', status: 'running',
    releaseReceipt: null, automaticDelivery: { status: 'running' } });
  s.project.runs.push(fresh);
  await s.app.store.save(s.project);
  await click(page, '我的项目');
  await click(page, '刷新记录');
  await page.getByRole('button', { name: /实时协作.*1/u }).waitFor();
  await click(page, '打开 轻轨');
  await click(page, 'Agent 工作台');
  await waitText(page, '实时连接');
  assert.ok(s.app.sseBroker.activeSubscribers(fresh.id) >= 1);
  s.app.sseBroker.publish({ projectId: s.project.id, runId: fresh.id, nodeId: 'coding', data: { message: '收到实时编码进展' } });
  await page.getByText('收到实时编码进展', { exact: true }).first().waitFor({ timeout: 4800 });
  await click(page, '返回主流程图');
  await page.getByTestId('open-project-space').waitFor();
  assert.equal(new URL(page.url()).searchParams.has('space'), false);
  await page.goto(s.url + '/?space=imports&spaceProject=other&spaceRun=..%2F..&spaceTab=files');
  await button(page, '选择发布目录').waitFor();
  assert.equal(new URL(page.url()).searchParams.has('spaceRun'), false);
}

test('project space · review, handoff, next plan, local cache, two viewport sizes and a live SSE session', { timeout: 90000 }, async t => {
  const s = await spaceServer(t);
  s.run.createdAt = newer;
  s.run.artifacts.push({ name: 'tests/menu.test.mjs', nodeId: 'api_test', kind: 'code',
    content: "window.testFileRan = true;\nassert.equal(menuClosed, true);" });
  s.project.runs.unshift(recordedRun(s.project.id, { status: 'failed', automaticDelivery: { status: 'failed' }, releaseReceipt: null }));
  await s.app.store.save(s.project);
  const browser = await chromium.launch({ channel: 'msedge', headless: true, chromiumSandbox: true, env: minimalEnv() });
  const errors = [];
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    page.on('pageerror', e => errors.push(e.message));
    page.setDefaultTimeout(6500);
    await page.goto(s.url);
    await page.getByTestId('open-project-space').click();
    const focused = page.getByLabel('主流程当前运行');
    await focused.waitFor();
    const current = await focused.innerText();
    await focused.getByRole('button', { name: '测试验收' }).click();
    await page.waitForURL(url => url.searchParams.get('spaceTab') === 'quality');
    const rid = new URL(page.url()).searchParams.get('spaceRun');
    assert.ok(rid && current.includes(rid.slice(0, 7)));
    await page.getByText('逐项验收', { exact: true }).waitFor();
    await click(page, '我的项目');
    await click(page, '卡片视图');
    await click(page, '列表视图');
    await click(page, '打开 轻轨');
    await markRun(page);
    await collaboration(page);
    await acceptance(page);
    await synchronize(page);
    await iteration(page);
    await comparisons(page, s.run);
    await unexpectedFrame(page, path.join(s.dataDir, 'frame-folder'));
    await narrow(page);
    await stream(page, s);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
