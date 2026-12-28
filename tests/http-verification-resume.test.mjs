import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { runAgenticDelivery } from '../lib/agentic/delivery.mjs';

const requirements = '通过 HTTP 提供只读工单工具目录。';
const spec = {
  title: '工单工具目录', summary: requirements, persistenceRequired: false,
  requirements: [{ id: 'REQ-001', title: '工单工具目录', sourceQuote: requirements, description: requirements }],
  nonFunctionalRequirements: [], features: ['查询工具'], apiRoutes: ['GET /healthz', 'GET /tools'], dataModel: [], uiFlows: [], edgeCases: [],
};
const plan = {
  executionMode: 'single',
  architecture: { overview: 'HTTP 工单工具目录', layers: [{ name: 'server', responsibility: 'HTTP', files: ['src/server.mjs'] }],
    dataFlow: 'HTTP', persistence: 'none', verificationStrategy: 'HTTP' },
  tasks: [{ id: 'TASK-001', title: '实现工单目录', description: requirements, phase: '开发', taskRole: 'integration',
    owner: '后端', dependsOn: [], requirementIds: ['REQ-001'], acceptance: ['GET /tools 返回 issue.get'],
    writePaths: ['src/server.mjs', 'tests/app.test.mjs'], inputs: [], outputs: ['src/server.mjs'] }],
};
const testMatrix = [
  ['positive', '查询工单服务', '返回 issue.get'],
  ['negative', '查询工单服务，数量为负', '返回 400'],
  ['boundary', '查询工单服务，数量为零', '返回空列表'],
].map(([inputType, scenario, expectedResult], i) => ({ id: 'TM-00' + (i + 1), reqId: 'REQ-001',
  dimension: '工具', scenario, expectedResult, inputType, viewport: 'api' }));
// Keep the positive case incomplete until the resumed QA repair. The other
// two rows must have distinct inputs and their own observable outcomes.
const request = { id: 'BIZ-001', path: '/tools', method: 'GET', expectedStatus: 200, reqIds: ['REQ-001'], matrixIds: ['TM-001'] };
const businessCases = [
  request,
  { ...request, id: 'BIZ-002', path: '/tools?limit=-1', matrixIds: ['TM-002'], expectedStatus: 400, expectContains: 'invalid limit' },
  { ...request, id: 'BIZ-003', path: '/tools?limit=0', matrixIds: ['TM-003'], expectJson: [{ path: 'tools', length: 0 }] },
];
const review = { verdict: 'pass', summary: '通过', testPlan: { testMatrix, businessCases } };
const server = `import { createServer } from 'node:http';
export const tools = () => ['issue.get'];
if (process.env.PORT) createServer((req, res) => {
  res.setHeader('Content-Type', 'application/json');
  if (req.url === '/tools?limit=-1') { res.statusCode = 400; return res.end(JSON.stringify({error:'invalid limit'})); }
  if (req.url === '/tools?limit=0') return res.end(JSON.stringify({ tools: [] }));
  res.end(JSON.stringify(req.url === '/tools' ? tools() : {ok:true}));
}).listen(Number(process.env.PORT), '127.0.0.1');`;
const unit = `import test from 'node:test';
import assert from 'node:assert/strict';
import {tools} from '../src/server.mjs';
test('tools', () => assert.deepEqual(tools(), ['issue.get']));`;

function model(calls, fix) {
  const steps = [
    ['write_file', { path: 'src/server.mjs', content: server }],
    ['write_file', { path: 'tests/app.test.mjs', content: unit }],
    ['run_self_check', {}], ['finish', { summary: 'Implemented.' }],
  ];
  return role => ({ async chat({ purpose }) {
    calls.push(purpose);
    const receipt = { role, purpose, model: 'local-mock', durationMs: 4, inputTokens: 10, outputTokens: 10, usageKnown: true };
    const answer = response => ({ content: JSON.stringify(response), toolCalls: [], receipt });
    if (purpose === 'design_spec') return answer(spec);
    if (purpose === 'pm_task_plan') return answer(plan);
    if (purpose === 'design_review_gate') return answer(review);
    if (purpose === 'http_qa_business_repair') return answer(fix ? { patches: [{ id: request.id, expectContains: 'issue.get' }] } : {});
    if (role === 'coding') {
      const [name, args] = steps.shift();
      return { content: '', toolCalls: [{ id: 'step_' + calls.length, name, arguments: args }], receipt };
    }
    return answer({ verdict: 'pass', summary: '已覆盖', routing: 'accepted', complete: true, issues: [], findings: [] });
  } });
}

test('HTTP-32 unresolved QA retains the actual candidate, resume verifies and releases that commit without re-coding', async t => {
  const rootDir = await mkdtemp(join(tmpdir(), 'hanser-http-qa-'));
  t.after(() => rm(rootDir, { recursive: true, force: true }));
  let checkpoint;
  const options = { rootDir, runId: 'http-qa-resume', projectId: 'http-qa', requirements,
    appProfile: { archetypeId: 'bot-mcp', stackId: 'node-mcp-bot', runtimeMode: 'native' },
    workflowTemplate: 'standard', preparationMode: 'efficient', runBrowser: false, enableRequirementsMeeting: false,
    verifyArchive: true, coldStartCheck: true, useSandbox: false, executable: null,
    budget: { maxTotalCalls: 22, maxCodeAttempts: 1, maxPreCodingCalls: 3 },
    onStageSnapshot(stage, snap) { checkpoint = { ...snap, mode: 'resume_greenfield_gate' }; },
  };
  const first = [];
  const rejected = await runAgenticDelivery({ ...options, llmForRole: model(first, false) });
  assert.equal(rejected.phase, 'api_test', rejected.error);
  assert.equal(rejected.errorCode, 'http_plan_unresolved');
  assert.ok(first.includes('coding_turn_1'));
  assert.equal(rejected.designReview.httpVerification.status, 'blocked');
  assert.ok(!rejected.zipBytes && !rejected.delivery);
  const commit = checkpoint.greenfieldSnapshot.execution.candidate.candidateCommit;
  assert.ok(commit);
  const resumed = [];
  const result = await runAgenticDelivery({ ...options, llmForRole: model(resumed, true), resumeFrom: structuredClone(checkpoint) });
  assert.equal(result.status, 'completed', result.error);
  assert.equal(result.releaseVerification.status, 'checks_passed');
  assert.ok(result.zipBytes.length);
  assert.equal(result.releaseVerification.http.cases.filter(c => c.evidencePurpose === 'business' && c.passed).length, 3);
  assert.equal(result.designReview.httpVerification.status, 'ready');
  assert.deepEqual(resumed, ['http_qa_business_repair', 'http_qa_test_plan_audit', 'independent_review']);
  assert.equal(checkpoint.greenfieldSnapshot.execution.candidate.candidateCommit, commit);
  for (const name of ['design-review-report.md', 'test-plan.md']) {
    const original = rejected.artifacts.find(a => a.name === name);
    assert.ok(original.sha256);
    assert.equal(result.artifacts.find(a => a.name === name).sha256, original.sha256);
  }
  assert.ok(result.artifacts.some(a => a.name === 'http-qa-plan.md'));
});
