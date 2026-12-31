import assert from 'node:assert/strict';
import test from 'node:test';
import { describeArtifact, partitionArtifacts } from '../../frontend/shared/artifact-catalog.ts';
import { buildCleanLogRows, isNoiseMessage, translateCategory } from '../../frontend/shared/log-stream.ts';

test('artifact catalog separates human-readable docs from opaque internal JSON and logs', () => {
  const { primary, code, internal } = partitionArtifacts([
    { name: 'RELEASE-RECEIPT.json' },
    { name: 'srs.json' },
    { name: 'design-base.json' },
    { name: 'director-decision-1.json' },
    { name: 'prd.md' },
    { name: 'meeting-minutes.md' },
    { name: 'spec.md' },
    { name: 'DELIVERY-SUMMARY.md' },
    { name: 'src/app.mjs' },
    { name: 'delivery/manifest.json' },
    { name: 'http-raw-log.txt' },
  ]);

  assert.deepEqual(
    primary.map((e) => e.item.name),
    ['DELIVERY-SUMMARY.md', 'prd.md', 'meeting-minutes.md', 'spec.md'],
  );
  assert.equal(primary[1].meta.label, '产品需求文档 (PRD)');
  assert.equal(primary[2].meta.label, '需求会议纪要');
  assert.deepEqual(
    code.map((e) => e.item.name),
    ['src/app.mjs'],
  );
  assert.ok(internal.some((e) => e.item.name === 'srs.json'));
  assert.ok(internal.some((e) => e.item.name === 'RELEASE-RECEIPT.json'));
  assert.ok(internal.some((e) => e.item.name === 'director-decision-1.json'));
  assert.ok(internal.some((e) => e.item.name === 'delivery/manifest.json'));
  assert.ok(internal.some((e) => e.item.name === 'http-raw-log.txt'));
  assert.equal(describeArtifact('review-report-r2.md').label, '代码审查报告（第 2 轮）');
});

test('log normalizer drops heartbeat noise, translates categories, and merges SSE without duplicates', () => {
  assert.equal(isNoiseMessage('节点白盒轨迹已更新'), true);
  assert.equal(isNoiseMessage('   '), true);
  assert.equal(isNoiseMessage('产品经理提交 3 项提案'), false);
  assert.equal(translateCategory('meeting'), '会议');
  assert.equal(translateCategory('api_test'), '接口测试');
  assert.equal(translateCategory('native_model_activity'), '模型推理');
  assert.equal(translateCategory('native_tool_activity'), '工具执行');
  assert.equal(translateCategory('native_file_activity'), '文件活动');
  assert.equal(translateCategory('native_heartbeat'), 'Agent 心跳');

  const rows = buildCleanLogRows(
    [
      { time: '2026-12-28T01:00:00Z', level: 'info', category: 'system', message: '节点白盒轨迹已更新' },
      { time: '2026-12-28T01:00:01Z', level: 'info', category: 'meeting', message: '产品经理、架构师、测试负责人并发起草提案' },
      { time: '2026-12-28T01:00:05Z', level: 'success', category: 'moderator', message: '会议收敛完成，生成 5 条 PRD 需求' },
      { time: '2026-12-28T01:00:06Z', level: 'warn', category: 'vote', message: 'PRD-002 存在 1 票保留意见' },
    ],
    [
      { seq: 1, runId: 'r1', eventType: 'node.log', nodeId: 'meeting', timestamp: '2026-12-28T01:00:05Z', message: '会议收敛完成，生成 5 条 PRD 需求' },
      { seq: 2, runId: 'r1', eventType: 'node.log', nodeId: 'meeting', timestamp: '2026-12-28T01:00:07Z', message: '节点白盒轨迹已更新' },
      { seq: 3, runId: 'r1', eventType: 'node.log', nodeId: 'meeting', timestamp: '2026-12-28T01:00:08Z', message: '等待人工确认第 1 轮需求' },
      { seq: 4, runId: 'r1', eventType: 'node.log', nodeId: 'coding', timestamp: '2026-12-28T01:00:09Z', message: '其他阶段日志' },
    ],
    'meeting',
  );

  assert.equal(rows.length, 4);
  assert.equal(rows[0].categoryLabel, '会议');
  assert.equal(rows[1].categoryLabel, '主持人');
  assert.equal(rows[1].isMilestone, true);
  assert.equal(rows[2].level, 'warn');
  assert.equal(rows[3].isLive, true);
  assert.equal(rows[3].message, '等待人工确认第 1 轮需求');
});
