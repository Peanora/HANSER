import assert from 'node:assert/strict';
import test from 'node:test';
import { designSnapshot } from '../lib/agentic/workflow/brownfield-nodes/design-review.mjs';
import { classifyDesignFindings, requestedSources, resolveAutoReworkPlan } from '../lib/agentic/workflow/brownfield-runner/rework-plan.mjs';

const layers = [['spec', 'planning', 'design_review']];
const route = ctx => resolveAutoReworkPlan(ctx, 'design_review', layers, Error('revise'), {}, { preCoding: 2 });
const finding = target => ({ target, detail: '缺少只读资产复用约束' });
function context(...blockingFindings) {
  const state = { designReview: { blockingFindings }, verificationPaths: ['scripts/test.js'] };
  const loadSnapshot = async () => new Map([['scripts/test.js', Buffer.from('test')]]);
  return { state, graph: { sourceCommit: 'pinned' }, ac: new AbortController(), loadSnapshot };
}

test('a specification defect alongside planning defects requests spec repair without reading fields as files', async () => {
  const spec = finding('spec.experienceContract.assetStrategy');
  const plans = ['TASK-005.writePaths', 'taskPlan.tasks[0].dependencies', 'planning.schedule'].map(finding);
  const qa = finding('testPlan.testMatrix');
  const ctx = context(...plans, spec, qa);
  const review = ctx.state.designReview;
  ctx.requestedSources = requestedSources(review);
  const body = JSON.parse(await designSnapshot(ctx, ctx.loadSnapshot));
  assert.deepEqual(body.files.map(file => file.path), ['scripts/test.js']);
  assert.deepEqual(classifyDesignFindings(review), {
    specDefects: [spec], planningDefects: plans, qaCoverageDefects: [qa], snapshotGaps: [],
  });
  assert.equal((await route(ctx)).targetNodeId, 'spec');
  assert.equal(ctx.supplement, null);
  ctx.state.specFrozen = true;
  assert.equal(await route(ctx), null);
  assert.equal(ctx.state.designDecision.code, 'spec_decision_required');
});

test('explicit evidence and real files still block on a missing snapshot', async () => {
  const target = 'spec.requirements[0].acceptance';
  const reqs = [
    [{ ...finding(target), path: 'Assets/Actor.cs' }, 'Assets/Actor.cs'],
    [{ code: 'snapshot_required', target: 'spec.custom' }, 'spec.custom'],
    [finding('spec.test.mjs'), 'spec.test.mjs'],
    [finding('spec.json'), 'spec.json'],
    [finding('spec/actor.cs'), 'spec/actor.cs'],
    [finding('./spec.experienceContract'), 'spec.experienceContract'],
    [{ target, detail: '缺少只读源码 scripts/actor.js' }, 'scripts/actor.js'],
  ];
  for (const [issue, file] of reqs) {
    const ctx = context(issue);
    assert.deepEqual(requestedSources(ctx.state.designReview), [file]);
    await assert.rejects(route(ctx), { code: 'platform_evidence_gap' });
  }
});
