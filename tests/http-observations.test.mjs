import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { resolveProjectProfile } from '../lib/stacks/registry.mjs';
import { computeSourceHash } from '../lib/agentic/coder/workspace.mjs';
import { refreshHttpObservations } from '../lib/agentic/delivery/http-observations.mjs';

async function setup(t) {
  const rootDir = await mkdtemp(join(tmpdir(), 'qa-observation-'));
  t.after(() => rm(rootDir, { recursive: true, force: true }));
  const profile = resolveProjectProfile({ stackId: 'node-mcp-bot' });
  const files = [{ path: 'src/server.mjs', content: 'export const stock = 1;' }];
  const coding = { files, sourceHash: computeSourceHash(files, profile.filePolicy), candidateCommit: 'b'.repeat(40) };
  const version = { sourceHash: coding.sourceHash, candidateCommit: coding.candidateCommit };
  const reqIds = ['REQ-001'];
  const businessCases = ['before', 'restart', 'after'].map((id, index) => ({ id, name: id, method: 'GET', expectedStatus: 200,
    path: index === 1 ? '/catalog' : '/stock', expectContains: 'item', reqIds, matrixIds: ['TM-001'], ...(index === 1 ? { restartBefore: true } : {}) }));
  const contractScriptCode = JSON.stringify({ engine: 'http-process', routes: ['GET /stock', 'GET /catalog'],
    requirementIds: reqIds, requiredRows: [{ id: 'TM-001', reqId: reqIds[0] }], businessCases });
  const contractHash = createHash('sha256').update(contractScriptCode).digest('hex');
  const cases = businessCases.map(({ id, matrixIds }) => ({ id, matrixIds, passed: true, evidencePurpose: 'business', observations: {} }));
  const http = { ...version, ok: true, cases, scriptHash: contractHash };
  const acceptance = { ...version, scripts: { contractHash, contractScriptCode },
    execution: { allPassed: true, terminationConfirmed: true, sourceUnchanged: true, http } };
  const starts = [];
  const ctx = { rootDir, stackProfile: profile, attempts: [{ ...version, http }],
    gfResume: { execution: { stage: { ...version, nodeId: 'review', routing: 'accepted' } } },
    tracer: { log() {}, registerArtifact() {} },
    startRuntime: async () => {
      starts.push(1);
      return { request: async () => ({ status: 200, body: ['item'] }), stop: async () => ({ terminationConfirmed: true }) };
    } };
  return { ctx, coding, acceptance, starts };
}

test('HTTP-54 restored approval replays the frozen contract without amending historical attempts', async t => {
  const { ctx, coding, acceptance, starts } = await setup(t);
  const attempts = await refreshHttpObservations(ctx, coding, acceptance);
  assert.equal(starts.length, 2);
  assert.equal(attempts.at(-1).http.cases.at(-1).observations.restartReads, 1);
  assert.equal(ctx.attempts.at(-1).http.cases.at(-1).observations.restartReads, undefined);
});

test('HTTP-55 stale, failed or mismatched evidence cannot be promoted by a clean observation replay', async t => {
  for (const change of [{ ok: false }, { sourceHash: 'other' }, { scriptHash: 'other' }]) {
    const { ctx, coding, acceptance, starts } = await setup(t);
    Object.assign(ctx.attempts[0].http, change);
    await assert.rejects(refreshHttpObservations(ctx, coding, acceptance));
    assert.equal(starts.length, 0);
  }
  const { ctx, coding, acceptance } = await setup(t);
  ctx.startRuntime = async () => ({ request: async () => ({ status: 200, body: [] }), stop: async () => true });
  await assert.rejects(refreshHttpObservations(ctx, coding, acceptance));
});
