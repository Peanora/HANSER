import test from 'node:test';
import assert from 'node:assert/strict';
import * as intake from '../lib/agentic/spec/intake.mjs';
import { auditAndSanitizeEvidence } from '../lib/agentic/meeting.mjs';
import { digestText } from '../lib/agentic/context.mjs';
import { buildRtmMatrix } from '../lib/agentic/reports.mjs';

const text = '材料入库后应记录仓库编号和物料类别并保留运输批次和收货凭据，同时核对历史订单及发票状态，禁止在未经仓库管理员明确确认和核对实际入库数量之前将当前批次标记为可以销售。';
const restore = (meeting, source) => intake.sourcePrdForTraceability?.(meeting, source) ?? meeting.prd;
function historical() {
  const meeting = intake.captureRequirements(text);
  const item = meeting.prd.inScope[0];
  item.title = text.slice(0, 64);
  auditAndSanitizeEvidence({ prd: meeting.prd, sourceSegments: meeting.sourceSegments });
  meeting.baseline.sha256 = meeting.prdHash = digestText(JSON.stringify(meeting.prd));
  assert.equal(item.evidenceVerified, false);
  return meeting;
}

test('SRC-01 an automatic title cannot cut a literal source condition in half', () => {
  const item = intake.captureRequirements(text).prd.inScope[0];
  assert.equal(item.evidenceVerified, true);
  assert.equal(item.requirement, text);
  assert.equal(item.sourceBasis, text);
});

test('SRC-02 replay only an exact historical source baseline and preserve the original snapshot', () => {
  const old = historical();
  const prior = structuredClone(old);
  const prd = restore(old, text);
  assert.equal(prd.inScope[0].evidenceVerified, true);
  assert.deepEqual(old, prior);
  const rows = sourceQuote => buildRtmMatrix({ meetingMode: 'source', prd,
    spec: { requirements: [{ id: 'REQ-001', prdId: 'PRD-001', sourceQuote }] } }).rows;
  assert.equal(rows(text)[0].prdId, 'PRD-001');
  assert.equal(rows(text.slice(0, 64))[0].prdId, '—');
});

test('SRC-03 never promote edited, voted, missing or mismatched historical evidence', () => {
  const old = historical();
  const changed = structuredClone(old);
  changed.prd.inScope[0].requirement += '补充说明。';
  changed.baseline.sha256 = changed.prdHash = digestText(JSON.stringify(changed.prd));
  for (const meeting of [changed, { ...old, mode: 'meeting' }, { ...old, baseline: null },
    { ...old, prdHash: 'stale' }, { ...old, sourceSegments: [] }])
    assert.equal(restore(meeting, text).inScope[0].evidenceVerified, false);
  assert.equal(restore(old, text + '修改了要求。').inScope[0].evidenceVerified, false);
});
