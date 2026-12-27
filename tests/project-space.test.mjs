import test from 'node:test';
import assert from 'node:assert/strict';
import { spaceServer, recordedRun, commitB } from './helpers/space-fixture.mjs';

test('作品库按实际运行归档，不把窗口启动算作交互完成，也不下发绝对目录', async t => {
  const { request, base, run } = await spaceServer(t);
  const response = await request();
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.projects.length, 1);
  const version = result.projects[0].versions[0];
  assert.equal(version.id, run.id);
  assert.equal(version.delivered, true);
  assert.equal(version.experience, 'unverified');
  assert.equal(version.usage.unknown, 1);
  assert.ok(!JSON.stringify(result).includes('test-space-repo'));
  const details = await (await request(base)).json();
  assert.ok(details.events.some(x => x.message === '补足边界验证'));
  assert.ok(details.events.some(x => x.message === '写入 src/menu.cs'));
  assert.deepEqual(details.tasks[0].files, ['src/menu.cs']);
  assert.ok(details.checks.some(x => x.id === 'EXP-01' && x.status === 'unknown'));
  assert.ok(details.checks.some(x => x.id === 'TM1' && x.status === 'passed'));
  assert.ok(details.agents.some(x => x.role === 'engineering' && x.commands === 1));
  assert.ok(!JSON.stringify(details).includes('test-space-repo'));
});

test('作品合并与拆分只改元数据，旧标签页覆盖、越权字段、跨站写入被拒，重启保留', async t => {
  const s = await spaceServer(t);
  const other = await s.app.store.create({ name: '支线', source: { filename: 'src.md', content: '支线' } });
  const url = '/' + s.project.id + '/organize';
  const input = { revision: 0, title: '城际轻轨', archived: true, pinned: false, groupWith: other.id };
  assert.equal((await s.request(url, { ...input, path: './anything' })).status, 400);
  assert.equal((await s.request(url, input, { 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await s.request(url, input)).status, 200);
  assert.equal((await s.request(url, input)).status, 409);
  const label = { revision: 0, label: 'V1', notes: '旧版', favorite: true };
  assert.equal((await s.request(s.base + '/label', label)).status, 200);
  assert.equal((await s.request(s.base + '/label', label)).status, 409);
  await s.start();
  const { projects } = await (await s.request()).json();
  const current = projects.find(p => p.id === s.project.id);
  assert.equal(current.archived, true);
  assert.equal(current.versions[0].label, 'V1');
  assert.equal(current.group, projects.find(p => p.id === other.id).group);
  assert.equal((await s.request(url, { ...input, revision: 1, groupWith: null })).status, 200);
  const split = await (await s.request()).json();
  assert.notEqual(split.projects[0].group, split.projects[1].group);
  assert.equal(s.app.store.get(s.project.id).name, '轻轨');
  assert.equal((await s.request('/' + other.id + '/' + s.run.id)).status, 404);
});

test('独立规则验证可留存结论，坏证据与缺少证据严格区分，旧检查不可冒充新结果', async t => {
  const s = await spaceServer(t);
  const url = s.base + '/audit';
  const rules = [
    { kind: 'contains', path: 'summary.md', expected: '验证通过' },
    { kind: 'contains', path: 'summary.md', expected: '错误的预期' },
    { kind: 'case', path: 'TM1', expected: 'passed' },
    { kind: 'case', path: 'EXP-01', expected: 'passed' },
  ];
  assert.equal((await s.request(url, { rules: [{ kind: 'contains', path: '../app.env', expected: 'x' }] })).status, 400);
  const response = await s.request(url, { rules });
  assert.equal(response.status, 201);
  const { audit } = await response.json();
  assert.deepEqual(audit.results.map(x => x.status), ['passed', 'failed', 'passed', 'unknown']);
  assert.equal(audit.status, 'failed');
  assert.ok(audit.probes.length > 0 && audit.probes.every(p => p.detected));
  assert.equal(s.run.releaseReceipt.overallPassed, true);
  s.run.brownfieldDiff.headCommitSha = commitB;
  await s.app.store.save(s.project);
  const detail = await (await s.request(s.base)).json();
  assert.equal(detail.audits[0].stale, true);
  assert.equal(detail.version.delivered, false);
  assert.ok(detail.gates.some(g => g.id === 'binding' && g.status === 'failed'));
});

test('交接和迭代草稿保留来源、范围与未测条件，不创建运行、不请求模型，不接受过期凭据', async t => {
  const s = await spaceServer(t);
  const h = await s.request(s.base + '/handoff', { note: '保留原交互', limit: 1200, sections: ['decisions', 'tasks', 'gaps'] });
  assert.equal(h.status, 201);
  const { handoff } = await h.json();
  assert.ok(handoff.text.includes('EXP-01') && handoff.text.includes('保留原交互'));
  assert.ok(handoff.text.length <= 1200);
  const req = { feedback: '修改菜单交互，新增按钮', handoffId: handoff.id };
  const draft = await s.request(s.base + '/plan', req);
  assert.equal(draft.status, 200);
  const { plan } = await draft.json();
  assert.ok(plan.requirements.includes('新增按钮'));
  assert.ok(plan.requirements.includes('保留原交互'));
  assert.ok(plan.impacted.some(x => x.id === 'T1'));
  assert.equal(s.project.runs.length, 1);
  assert.equal((await s.request(s.base + '/plan', { ...req, handoffId: 'unknown' })).status, 409);
  s.run.brownfieldDiff.headCommitSha = commitB;
  assert.equal((await s.request(s.base + '/plan', req)).status, 409);
});

test('跨版本比较识别需求变动、回归和费用缺失，不推断未记录的数据', async t => {
  const s = await spaceServer(t);
  const second = recordedRun(s.project.id, {
    spec: { title: '轻轨 V2', requirements: [{ id: 'REQ1', title: '菜单更新' }, { id: 'REQ2', title: '卡片' }] },
    rtm: { rows: [{ reqId: 'REQ1', matrixResults: [{ id: 'TM1', status: 'failed' }] }] },
    automaticDelivery: { status: 'completed' },
  });
  s.project.runs.push(second);
  await s.app.store.save(s.project);
  const response = await s.request(s.base + '/compare?project=' + s.project.id + '&run=' + second.id);
  assert.equal(response.status, 200);
  const delta = await response.json();
  assert.ok(delta.requirements.some(x => x.id === 'REQ1' && x.change === 'changed'));
  assert.ok(delta.requirements.some(x => x.id === 'REQ2' && x.change === 'added'));
  assert.ok(delta.checks.some(x => x.id === 'TM1' && x.change === 'regressed'));
  assert.equal(delta.inputDelta, null);
  assert.equal(delta.costDelta, null);
});
