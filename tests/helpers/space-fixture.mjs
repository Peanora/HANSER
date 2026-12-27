import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../../server.mjs';

export const commitA = 'a'.repeat(40);
export const commitB = 'b'.repeat(40);
export const older = '2026-01-02T03:04:01.000Z';
export const newer = '2026-01-03T04:05:02.000Z';

export function recordedRun(projectId, patch = {}) {
  const id = patch.id ?? randomUUID();
  const commit = patch.brownfieldDiff?.headCommitSha || commitA;
  return {
    id, projectId, status: 'completed', executionMode: 'brownfield', currentNodeId: 'release',
    createdAt: older, updatedAt: newer, brownfieldTechStack: 'unity',
    targetRepoPath: path.join(os.tmpdir(), 'test-space-repo'),
    automaticDelivery: { status: 'completed', engine: 'agentic', usage: { calls: 4, inputTokens: 110, outputTokens: 70, cachedInputTokens: 60, unknownUsageCalls: 1 } },
    contextTelemetry: { peakCallTokens: 91, compactedCount: 2, truncatedSections: ['logs'] },
    nodeTraces: {
      coding: { nodeId: 'coding', agentRole: 'engineering', title: '编码', status: 'passed',
        startedAt: older, finishedAt: newer, logs: [{ seq: 1, time: older, category: 'tool', message: '写入 src/menu.cs' }] },
      api_test: { nodeId: 'api_test', agentRole: 'qa', title: '单测', status: 'passed',
        testSuite: { cases: [{ id: 'T-1', name: '边界测试', status: 'passed' }] } },
    },
    tasks: [{ id: 'T1', title: '菜单交互', owner: '开发一', writePaths: ['src/menu.cs'], requirementIds: ['REQ1'] }],
    taskStatuses: { T1: { status: 'completed', writtenFiles: ['src/menu.cs'], commitSha: commit } },
    spec: { title: '轻轨 V1.0', requirements: [{ id: 'REQ1', title: '菜单交互', description: '选择起点' }] },
    rtm: { rows: [{ reqId: 'REQ1', reqTitle: '菜单交互', status: 'verified', matrixResults: [
      { id: 'TM1', reqId: 'REQ1', scenario: '空起点', inputType: 'boundary', status: 'passed' },
    ] }] },
    brownfieldState: {
      directorLog: [{ action: 'replan', reason: '补足边界验证', at: older, node: 'planning' }],
      experienceEvidence: { candidateCommit: commit, overallStatus: 'unverified',
        criteria: [{ id: 'EXP-01', outcome: '玩家可以开车', status: 'unverified' }] },
      receipts: [{ nodeId: 'coding', role: 'engineering', durationMs: 130, commands: 1, inputTokens: 50, outputTokens: 30 }],
    },
    events: [{ sequence: 1, time: older, stageId: 'coding', message: '开始工作' }],
    artifacts: [{ name: 'summary.md', kind: 'markdown', title: '摘要', content: '菜单验证通过' }],
    brownfieldDiff: { headCommitSha: commit, changedFiles: ['src/menu.cs'], patch: 'diff --git a/src/menu.cs b/src/menu.cs\n@@ -1 +1 @@\n-old\n+new\n' },
    deliverySummary: { title: '轻轨 V1.0', verdict: 'passed', headline: '候选通过', windowsPlayer: { commit, smoke: 'window-rendered', exeSha256: '1'.repeat(64) },
      gates: [{ id: 'api_test', label: '仓库自测', status: 'passed' }] },
    releaseReceipt: { runId: id, projectId, status: 'completed', verdict: 'passed', candidateCommit: commit, overallPassed: true },
    ...patch,
  };
}

export async function spaceServer(t, options = {}) {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'hanser-space-'));
  let app;
  let url;
  t.after(async () => {
    await app?.close();
    await rm(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  async function start() {
    await app?.close();
    app = await createApp({ dataDir, agentEnvironment: {}, teamEnabled: false, ...options });
    await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
    url = 'http://127.0.0.1:' + app.server.address().port;
  }
  await start();
  const project = await app.store.create({ name: '轻轨', source: { filename: '需求.md', content: '菜单交互与选择起点，校验空值。' } });
  const run = recordedRun(project.id);
  project.runs.push(run);
  await app.store.save(project);
  async function request(route = '', data, headers = {}) {
    return fetch(url + '/api/space' + route, {
      method: data ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...headers },
      body: data ? JSON.stringify(data) : undefined,
    });
  }
  const base = '/' + project.id + '/' + run.id;
  return { get app() { return app; }, get url() { return url; }, dataDir, project, run, request, start, base };
}
