import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { spaceServer, recordedRun, commitA, commitB } from './helpers/space-fixture.mjs';

const sha = data => createHash('sha256').update(data).digest('hex');

async function repository(s) {
  const root = path.join(s.dataDir, 'source');
  await mkdir(root);
  const git = (...args) => execFileSync('git', ['-c', 'user.name=QA', '-c', 'user.email=qa@example.invalid', ...args],
    { cwd: root, windowsHide: true, encoding: 'utf8' }).trim();
  git('init', '-q');
  await writeFile(path.join(root, 'app.js'), 'export const value = 1;\n');
  await writeFile(path.join(root, '.env'), 'private');
  await writeFile(path.join(root, 'app.test.mjs'), "test('old', () => { assert.equal(4, 4); });");
  git('add', '-f', '.env', 'app.js', 'app.test.mjs');
  git('commit', '-qm', 'initial');
  const first = git('rev-parse', 'HEAD');
  await writeFile(path.join(root, 'app.js'), 'export const value = 2;\n');
  git('commit', '-qam', 'second');
  const second = git('rev-parse', 'HEAD');
  await writeFile(path.join(root, 'app.js'), 'unsaved local changes');
  s.run.targetRepoPath = root;
  s.run.brownfieldDiff.headCommitSha = first;
  s.run.releaseReceipt.candidateCommit = first;
  s.run.deliverySummary.windowsPlayer.commit = first;
  const newer = recordedRun(s.project.id, { targetRepoPath: root, brownfieldDiff: { headCommitSha: second } });
  s.project.runs.push(newer);
  await s.app.store.save(s.project);
  return { root, git, first, second, newer };
}

test('只比较受控 Git 快照，屏蔽凭据和未提交文件，旧版独立分支不动原工作树', async t => {
  const s = await spaceServer(t);
  const { root, first, second, git, newer } = await repository(s);
  const other = '?project=' + s.project.id + '&run=' + newer.id;
  const list = await s.request(s.base + '/files' + other);
  assert.equal(list.status, 200);
  assert.deepEqual((await list.json()).files.map(f => f.path), ['app.js']);
  const { patch } = await (await s.request(s.base + '/diff' + other + '&path=app.js')).json();
  assert.match(patch, /-export const value = 1;/u);
  assert.match(patch, /\+export const value = 2;/u);
  assert.equal((await s.request(s.base + '/source?path=.env')).status, 400);
  assert.equal((await s.request(s.base + '/source?path=..%2Fsecret.js')).status, 400);
  const body = { feedback: '为菜单交互增加快捷键', handoffId: '' };
  const { plan } = await (await s.request(s.base + '/plan', body)).json();
  const fork = { ...body, proof: plan.proof, name: '轻轨旧版修复' };
  assert.equal((await s.request(s.base + '/fork', { ...fork, feedback: '已变更' })).status, 409);
  const response = await s.request(s.base + '/fork', fork);
  assert.equal(response.status, 201);
  const { project } = await response.json();
  assert.equal(project.commit, first);
  assert.equal(git('rev-parse', 'HEAD'), second);
  assert.equal(await readFile(path.join(root, 'app.js'), 'utf8'), 'unsaved local changes');
  const target = await (await s.request('/' + project.id + '/fork-target', {})).json();
  assert.equal(await readFile(path.join(target.repoPath, 'app.js'), 'utf8').then(x => x.trim()), 'export const value = 1;');
  assert.equal(s.app.store.get(project.id).runs.length, 0);
  const child = s.app.store.get(project.id);
  assert.match(child.source.content, /快捷键/u);
  assert.doesNotMatch(child.source.content, /需要回归的通过项/u);
  const { repositoryReference } = await import('../lib/project-space/continuity.mjs');
  const context = { projectId: project.id, store: s.app.store, graph: { sourceCommit: first, targetRepoPath: target.repoPath } };
  assert.match(repositoryReference(context), /需要回归的通过项/u);
  assert.equal(repositoryReference({ ...context, graph: { sourceCommit: second, targetRepoPath: target.repoPath } }), null);
});

test('真实源码规则和弱断言检查仅读取指定候选，跨版本可重用且不会运行脚本', async t => {
  const s = await spaceServer(t);
  const { newer } = await repository(s);
  const rules = [{ kind: 'source', path: 'app.js', expected: 'value = 1' },
    { kind: 'absent', path: 'bad.js', expected: '' }];
  const resp = await s.request(s.base + '/audit', { rules });
  assert.equal(resp.status, 201);
  const { audit } = await resp.json();
  assert.equal(audit.results[0].status, 'passed');
  assert.equal(audit.results[1].status, 'passed');
  assert.match(audit.analysis.scripts[0].warnings[0].reason, /恒真/u);
  const next = await (await s.request('/' + s.project.id + '/' + newer.id + '/audit', { rules })).json();
  assert.equal(next.audit.results[0].status, 'failed');
  assert.equal(next.audit.suite, audit.suite);
});

test('图片需绑定候选与摘要，内容变化、缺图、伪造路径不可读', async t => {
  const s = await spaceServer(t);
  const folder = path.join(s.dataDir, 'visual-qa');
  await mkdir(folder);
  const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/w8AAgMBgAHijQAAAABJRU5ErkJggg==', 'base64');
  const file = path.join(folder, 'one.png');
  await writeFile(file, bytes);
  const hash = sha(bytes);
  const entry = { sha256: hash, path: 'visual-qa/one.png', bytes: bytes.length, valid: true };
  s.run.worktreePath = s.dataDir;
  s.run.brownfieldState.visualQa = { candidateCommit: commitA, screenshots: [entry] };
  const url = s.base + '/image?sha=' + hash;
  const image = await s.request(url);
  assert.equal(image.status, 200);
  assert.equal(image.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), bytes);
  entry.path = 'visual-qa/../one.png';
  assert.equal((await s.request(url)).status, 404);
  entry.path = 'visual-qa/one.png';
  s.run.brownfieldState.visualQa.candidateCommit = commitB;
  assert.equal((await s.request(url)).status, 404);
  s.run.brownfieldState.visualQa.candidateCommit = commitA;
  await writeFile(file, Buffer.from('changed'));
  assert.equal((await s.request(url)).status, 404);
});

test('服务器监控阈值触发一次，保留交接并按显式授权走暂停控制', async t => {
  const s = await spaceServer(t);
  const watch = { revision: 0, enabled: true, autoPause: true, tokens: 150, calls: 10, idleMinutes: 0, peak: 0 };
  assert.equal((await s.request(s.base + '/watch', { ...watch, tokens: -5 })).status, 400);
  assert.equal((await s.request(s.base + '/watch', watch)).status, 409);
  s.run.status = s.run.automaticDelivery.status = 'running';
  assert.equal((await s.request(s.base + '/watch', watch)).status, 200);
  assert.equal((await s.request(s.base + '/watch', watch)).status, 409);
  const { openSpaceLedger } = await import('../lib/project-space/ledger.mjs');
  const { pollWatches } = await import('../lib/project-space/watch.mjs');
  const services = { store: s.app.store, ledger: openSpaceLedger(s.app.store), workflowEngine: s.app.workflowEngine };
  await Promise.all([pollWatches(services), pollWatches(services)]);
  const detail = await (await s.request(s.base)).json();
  assert.equal(detail.watch.enabled, false);
  assert.equal(detail.alerts.length, 1);
  assert.equal(detail.alerts[0].action, 'pause_requested');
  assert.equal(detail.handoffs.length, 1);
  assert.equal(s.app.store.getRun(s.project.id, s.run.id).run.status, 'paused');
});
test('无更新提醒按实际时间触发，等待决策不请求暂停，结束后移除未触发的监控', async t => {
  const s = await spaceServer(t);
  const { pollWatches } = await import('../lib/project-space/watch.mjs');
  const { openSpaceLedger } = await import('../lib/project-space/ledger.mjs');
  const services = { store: s.app.store, ledger: openSpaceLedger(s.app.store), workflowEngine: s.app.workflowEngine };
  const watch = { revision: 0, enabled: true, autoPause: true, tokens: 0, calls: 0, idleMinutes: 5, peak: 0 };
  const now = Date.now();
  s.run.updatedAt = new Date(now).toISOString();
  s.run.status = s.run.automaticDelivery.status = 'awaiting_human';
  assert.equal((await s.request(s.base + '/watch', watch)).status, 200);
  await pollWatches(services, now + 299999);
  assert.equal(services.ledger.watched().length, 1);
  await pollWatches(services, now + 300000);
  const detail = await (await s.request(s.base)).json();
  assert.equal(detail.alerts.length, 1);
  assert.match(detail.alerts[0].message, /5 分钟/u);
  assert.equal(detail.alerts[0].action, 'reminded');
  assert.equal(s.run.status, 'awaiting_human');
  assert.equal((await s.request(s.base + '/watch', { ...watch, revision: detail.watch.revision })).status, 200);
  s.run.status = s.run.automaticDelivery.status = 'completed';
  await pollWatches(services, now + 360000);
  assert.equal(services.ledger.watched().length, 0);
  assert.equal((await (await s.request(s.base)).json()).alerts.length, 1);
});
test('创建迭代工作树期间交接过期会撤销本次临时分支和新项目，保留来源与新协作意见', async t => {
  const s = await spaceServer(t);
  const { git, root } = await repository(s);
  const before = git('worktree', 'list', '--porcelain');
  const branches = git('branch', '--list');
  const { handoff } = await (await s.request(s.base + '/handoff', {
    sections: ['gaps'], note: '保留区域选择', limit: 1600,
  })).json();
  const input = { feedback: '增加快捷键', handoffId: handoff.id };
  const { plan } = await (await s.request(s.base + '/plan', input)).json();
  const original = s.app.store.create.bind(s.app.store);
  let inserted;
  s.app.store.create = async options => {
    const child = await original(options);
    inserted = await s.request(s.base + '/discussion', {
      op: 'open', scope: 'task', ref: 'T1', message: '新发现的阻塞项', category: 'blocker', revision: 0,
    });
    return child;
  };
  const res = await s.request(s.base + '/fork', { ...input, name: '冲突的草稿', proof: plan.proof });
  assert.equal(inserted?.status, 201);
  assert.equal(res.status, 409);
  assert.equal(s.app.store.list().length, 1);
  assert.equal((await (await s.request(s.base)).json()).discussion.blockers, 1);
  assert.equal(git('worktree', 'list', '--porcelain'), before);
  assert.equal(git('branch', '--list'), branches);
  assert.equal(await readFile(path.join(root, 'app.js'), 'utf8'), 'unsaved local changes');
});
