import assert from 'node:assert/strict';
import test from 'node:test';
import { directedLimits, resolveAutoReworkBudgets, startBrownfieldRun } from '../../../lib/agentic/workflow/brownfield-runner.mjs';
import { initBrownfieldExecutionState } from '../../../lib/agentic/workflow/brownfield-runner/state.mjs';
import { createWorkflowControlHandlers } from '../../../lib/agentic/workflow/controls.mjs';
import { chargeRepair, repairRoom, runReworkUsage } from '../../../lib/agentic/workflow/repair-budget.mjs';
import { draftForRepository } from '../../../lib/agentic/workflow/repository-defaults.mjs';

function fixture() {
  const project = { id: 'P', runs: [] };
  const engine = {
    activeControllers: new Map(), pauseRequested: new Set(),
    store: { get: () => project, getRun: () => ({ project, run }) },
    persistRun: (_projectId, _runId, apply) => apply(run),
  };
  const run = {
    id: 'R', projectId: project.id, executionMode: 'brownfield', status: 'paused',
    taskQueueMode: 'off', dispatchPolicy: 'supervisor-v1',
    workflowGraph: draftForRepository(engine, project.id), brownfieldState: {},
  };
  const init = startFromNodeId => initBrownfieldExecutionState(engine, {
    projectId: project.id, runId: run.id, project, run, startFromNodeId,
  });
  return { project, engine, run, init };
}

test('resuming a legacy run preserves cumulative charges across the first checkpoint and the next retry', async () => {
  for (const resumeDirector of [true, false]) {
    const { init, run } = fixture();
    Object.assign(run, { autoReworkCount: 3, maxAutoReworkRounds: 4 });
    const { ctx, syncNow } = init('coding');
    ctx.resumeDirector = resumeDirector;
    directedLimits(ctx);
    await syncNow();
    assert.equal(run.autoReworkCount, 3);
    assert.equal(repairRoom(ctx), 1);
    chargeRepair(ctx, 'supervisor');
    ctx.state.directorRounds.postCoding++;
    await syncNow();
    assert.equal(run.autoReworkCount, 4);
    assert.equal(runReworkUsage(ctx), 4);
    assert.throws(() => chargeRepair(ctx, 'worker'), { code: 'repair_budget_exhausted' });
  }
});

test('manual retry and resume cannot raise any explicit input budget or invent a default grant', () => {
  for (const [engineCap, graphCap, runCap, expected] of [
    [undefined, undefined, undefined, 0], [undefined, undefined, 10, 10],
    [undefined, 30, undefined, 30], [50, 25, 10, 10], [5, 20, 10, 5],
  ]) {
    for (const start of [undefined, 'coding']) {
      const { init, run, engine } = fixture();
      engine.maxBrownfieldInputTokens = engineCap;
      run.workflowGraph.maxTotalInputTokens = graphCap;
      run.maxTotalInputTokens = runCap;
      const { ctx } = init(start);
      assert.equal(ctx.maxInputTokens, expected);
      if (expected) assert.throws(() => ctx.contextTelemetry.reserveInputBudget(expected + 1, ctx.maxInputTokens),
        { code: 'token_budget_exceeded' });
    }
  }
});

// End at the persistence boundary, before any task, model or repository work starts.
const saved = Error('saved');
async function launch(maxAutoReworkRounds) {
  const { engine, project } = fixture();
  let captured;
  engine.store.save = value => { captured = value.runs.at(-1); throw saved; };
  try {
    await startBrownfieldRun(engine, project.id, {
      targetRepoPath: process.cwd(), sourceCommit: 'a'.repeat(40), maxAutoReworkRounds,
    });
  } catch (error) {
    if (error !== saved) throw error;
  }
  return captured;
}

async function retry(maxAutoReworkRounds) {
  const { engine, run } = fixture();
  run.maxAutoReworkRounds = 2;
  engine.persistRun = (_project, _run, apply) => { apply(run); throw saved; };
  try {
    await createWorkflowControlHandlers(engine).retryNode(run.projectId, run.id, { nodeId: 'coding', maxAutoReworkRounds });
  } catch (error) {
    if (error !== saved) throw error;
  }
  return run;
}

test('launch uses the full caller-specified round cap without a hidden 30-round ceiling', async () => {
  const run = await launch(50);
  assert.equal(run.maxAutoReworkRounds, 50);
  assert.equal(resolveAutoReworkBudgets({ run, graph: run.workflowGraph }).postCoding, 50);
  assert.equal((await launch()).maxAutoReworkRounds, undefined);
});

test('retry accepts explicit limits beyond 30 and preserves the previous limit when omitted', async () => {
  assert.equal((await retry(50)).maxAutoReworkRounds, 50);
  assert.equal((await retry(0)).maxAutoReworkRounds, 0);
  assert.equal((await retry()).maxAutoReworkRounds, 2);
});

test('launch and retry reject invalid round limits instead of silently ignoring them', async () => {
  for (const value of ['3', -1, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
    for (const action of [launch, retry]) await assert.rejects(action(value), { status: 422, message: /maxAutoReworkRounds/u });
  }
});
