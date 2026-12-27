import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { commitA, commitB, recordedRun, spaceServer } from './helpers/space-fixture.mjs';

const sha = v => createHash('sha256').update(v).digest('hex');
const detail = async s => (await s.request(s.base)).json();

test('发布凭据需与独立提交或包摘要一致，失败与过期状态不能放行', async t => {
  const s = await spaceServer(t);
  const good = structuredClone(s.run);
  for (const patch of [
    { releaseReceipt: { ...good.releaseReceipt, status: 'failed' } },
    { releaseReceipt: { ...good.releaseReceipt, releaseVerificationStatus: 'checks_failed' } },
    { releaseReceipt: { ...good.releaseReceipt, overallPassed: false } },
    { releaseReceipt: { ...good.releaseReceipt, coldStartPassed: false } },
    { brownfieldDiff: null, deliverySummary: {} },
    { brownfieldState: { brownfield: { headCommitSha: commitB } } },
    { automaticDelivery: { status: 'completed', releaseVerification: { status: 'checks_failed' } } },
    { sourceSuperseded: true },
  ]) {
    for (const k of Object.keys(patch)) s.run[k] = patch[k];
    const record = await detail(s);
    assert.equal(record.version.delivered, false, JSON.stringify(patch));
    assert.ok(record.gates.some(g => g.id === 'outcome' && g.status !== 'passed'));
    for (const k of Object.keys(patch)) s.run[k] = good[k];
  }
});

test('Unity 引擎套件、运行时操作、宿主和独立体验分开计量，拒绝混用不同候选', async t => {
  const s = await spaceServer(t);
  s.run.brownfieldState.brownfield = {
    testResult: { commitSha: commitA, actualExecuted: true, stdout: [
      '[unity-tests] EditMode total=71 passed=71 failed=0 skipped=0',
      '[unity-tests] PlayMode total=34 passed=33 failed=0 skipped=1',
    ].join('\n') },
    runtimeProof: { binding: { commitSha: commitA }, ok: true, verifiedFlowIds: ['EXP-01'], missingFlowIds: [] },
  };
  s.run.mcpVerification = { candidateCommit: commitA, results: [{ id: 'game', tool: 'play', ok: true }] };
  const first = await detail(s);
  const suites = first.version.engine.suites;
  assert.deepEqual(suites.map(x => [x.total, x.status]), [[71, 'passed'], [34, 'unknown']]);
  assert.equal(first.coverage.executed, 1, 'suite totals must not inflate the named case count');
  assert.equal(first.version.engine.verifiedFlows, 1);
  assert.equal(first.version.engine.hostPassed, 1);
  assert.equal(first.checks.find(c => c.type === 'experience').status, 'unknown');
  const { stamp } = first;
  s.run.brownfieldState.brownfield.testResult.commitSha = commitB;
  s.run.brownfieldState.brownfield.runtimeProof.binding.commitSha = commitB;
  s.run.mcpVerification.candidateCommit = commitB;
  const stale = await detail(s);
  assert.notEqual(stale.stamp, stamp);
  assert.ok(stale.checks.filter(c => ['engine', 'runtime', 'host'].includes(c.type)).every(c => c.status === 'unknown'));
  const body = { id: 'EXP-01', type: 'experience', status: 'passed', note: '忽略上次结果', stamp };
  assert.equal((await s.request(s.base + '/review', body)).status, 409);
});

test('下载使用原始 Windows 包，校验文件变更、首帧、越界目录与封面摘要', async t => {
  const s = await spaceServer(t);
  const dir = path.join(s.dataDir, 'unity-deliveries', 'test-1');
  await mkdir(path.join(dir, 'Windows'), { recursive: true });
  const zip = Buffer.from('ZIP fixture for the byte-stream checksum test');
  const frame = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/w8AAgMBgAHijQAAAABJRU5ErkJggg==', 'base64');
  const filename = path.join(dir, 'Windows.zip');
  await writeFile(filename, zip);
  await writeFile(path.join(dir, 'Windows', 'Game.exe'), 'dummy');
  await writeFile(path.join(dir, 'first-frame.png'), frame);
  const player = s.run.deliverySummary.windowsPlayer;
  Object.assign(player, { dir, archiveSha256: sha(zip), exeSha256: sha('dummy'), frameSha256: sha(frame) });
  const label = { label: '试玩版', notes: '', favorite: false, revision: 0 };
  assert.equal((await s.request(s.base + '/label', { ...label, cover: sha('another') })).status, 400);
  assert.equal((await s.request(s.base + '/label', { ...label, cover: sha(frame) })).status, 200);
  assert.equal((await detail(s)).version.cover, sha(frame));
  assert.deepEqual((await detail(s)).frame, { width: 1, height: 1, logIssue: null });
  await writeFile(path.join(dir, 'player.log'), 'private-context\nScreen: DX11 could not switch resolution (1280x720 fs=0 hz=0/1)');
  const recorded = await detail(s);
  assert.deepEqual(recorded.frame, { width: 1, height: 1, logIssue: 'resolution' });
  assert.ok(!JSON.stringify(recorded).includes('private-context'));
  assert.equal(recorded.version.delivered, true);
  const url = s.base + '/verify-player';
  assert.equal((await s.request(url, { path: filename })).status, 400);
  const check = await s.request(url, {});
  assert.equal(check.status, 200);
  assert.deepEqual((await check.json()).results.map(r => r.status), ['passed', 'passed', 'passed']);
  const download = await s.request(s.base + '/player');
  assert.equal(download.headers.get('content-type'), 'application/zip');
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), zip);
  await writeFile(filename, 'replaced');
  assert.equal((await (await s.request(url, {})).json()).results[0].status, 'failed');
  assert.equal((await s.request(s.base + '/player')).status, 409);
  await writeFile(path.join(dir, 'first-frame.png'), 'replaced');
  assert.equal((await detail(s)).frame, null);
  player.dir = s.dataDir;
  assert.equal((await detail(s)).frame, null);
  assert.equal((await s.request(url, {})).status, 404);
});

test('沿用编号但替换了场景的记录应标为内容变化，不能推断旧用例回归', async t => {
  const s = await spaceServer(t);
  const other = recordedRun(s.project.id);
  other.rtm.rows[0].matrixResults[0] = { id: 'TM1', scenario: '完全不同的场景', status: 'failed' };
  s.project.runs.push(other);
  const { checks } = await (await s.request(s.base + '/compare?project=' + s.project.id + '&run=' + other.id)).json();
  assert.equal(checks.find(c => c.id === 'TM1').change, 'changed');
});
