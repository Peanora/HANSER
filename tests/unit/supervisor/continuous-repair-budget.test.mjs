import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveAutoReworkBudgets, resolveAutoReworkPlan } from '../../../lib/agentic/workflow/brownfield-runner.mjs';
import { canAddTasks } from '../../../lib/agentic/workflow/follow-up-waves.mjs';
import { chargeRepair, repairRoom, runReworkUsage } from '../../../lib/agentic/workflow/repair-budget.mjs';
import { recoveryDecision } from '../../../lib/agentic/workflow/supervisor-recovery.mjs';
import { investigateFailure } from '../../../lib/agentic/workflow/director.mjs';

function context(run = {}, graph = {}) {
  const ctx = {
    run: { dispatchPolicy: 'supervisor-v1', ...run },
    graph: { continuousRework: true, maxReworkRounds: 3, ...graph },
    state: {
      brownfield: { worktreePath: process.cwd(), headCommitSha: 'a'.repeat(40) },
      directorRounds: { postCoding: 0 },
    },
    ac: new AbortController(),
  };
  ctx.directedLimits = { budgets: resolveAutoReworkBudgets(ctx) };
  return ctx;
}

function request(ctx) {
  const error = Object.assign(Error('new defect'), { code: 'coding_verification_failed' });
  return resolveAutoReworkPlan(ctx, 'coding', [['coding', 'api_test']], error,
    ctx.state.directorRounds, ctx.directedLimits.budgets);
}

function spend(ctx, kind = 'supervisor', key = String(runReworkUsage(ctx)), milestone = 'M4') {
  chargeRepair(ctx, kind, { faultKeys: [key], milestone, head: ctx.state.brownfield.headCommitSha });
  if (kind === 'supervisor') ctx.state.directorRounds.postCoding++;
}

test('a supervisor can resume for new defects after three mixed charges without changing user limits', async () => {
  const ctx = context({ repairLimits: { maxRepairRounds: 5 } });
  spend(ctx, 'milestone');
  spend(ctx, 'supervisor');
  spend(ctx, 'milestone');
  ctx.state = structuredClone(ctx.state);
  ctx.state.directorRoundOffset = 1;
  ctx.state.directorRounds.postCoding = 0;
  const incoming = await request(ctx);
  assert.equal(incoming.targetNodeId, 'coding');
  assert.equal(incoming.maxRounds, 2);
  assert.equal(canAddTasks(ctx), true);
  assert.equal(ctx.state.repairCharges.length, 3);
  spend(ctx);
  assert.equal(repairRoom(ctx), 1);
  spend(ctx, 'worker');
  assert.equal(await request(ctx), null);
  assert.equal(canAddTasks(ctx), false);
  assert.throws(() => spend(ctx), { code: 'repair_budget_exhausted' });
  assert.equal(ctx.run.maxAutoReworkRounds, undefined);
  assert.deepEqual(ctx.run.repairLimits, { maxRepairRounds: 5 });
});

test('continuous supervisors can pursue distinct failures beyond 30 waves, including after resume', async () => {
  const ctx = context();
  ctx.state.followUpWaves = [];
  for (let i = 0; i < 36; i++) {
    assert.equal(canAddTasks(ctx), true, 'wave ' + i);
    assert.equal((await request(ctx)).maxRounds, 2);
    ctx.state.followUpWaves.push({ status: 'completed', failureKey: 'defect-' + i });
    spend(ctx);
    if (i === 12) {
      ctx.state = structuredClone(ctx.state);
      ctx.state.directorRoundOffset = ctx.state.directorRounds.postCoding;
      ctx.state.directorRounds.postCoding = 0;
    }
  }
  assert.equal(runReworkUsage(ctx), 36);
  assert.equal(repairRoom(ctx), Infinity);
  ctx.run.maxFollowUpWaves = 36;
  assert.equal(canAddTasks(ctx), false);
  delete ctx.run.maxFollowUpWaves;
  ctx.state.followUpWaves.at(-1).failureKey = ctx.state.followUpWaves.at(-2).failureKey;
  assert.equal(canAddTasks(ctx), false);
});

test('a manual resume does not turn a continuous graph into a fixed session', async () => {
  const ctx = context();
  ctx.state.directorRoundOffset = 1;
  spend(ctx);
  spend(ctx);
  assert.equal((await request(ctx))?.targetNodeId, 'coding');
  assert.equal(runReworkUsage(ctx), 3);
});

test('a new review triage can investigate after unrelated repairs, within the explicit ledger', () => {
  const ctx = context({ repairLimits: { maxRepairRounds: 3 } });
  ctx.state.review = { routing: 'needs_triage', candidateCommit: ctx.state.brownfield.headCommitSha };
  const triage = () => investigateFailure(ctx, 'review', Error('missing evidence'),
    ctx.state.directorRounds, ctx.directedLimits.budgets);
  spend(ctx);
  spend(ctx);
  assert.equal(triage()?.evidenceOnly, true);
  spend(ctx, 'worker');
  assert.equal(triage(), null);
});

test('unrelated progress cannot lift the graph limit on one recurring defect, explicit defect or milestone caps', () => {
  const ctx = context({ repairLimits: { maxPerDefect: 1, maxPerMilestone: 3 } });
  for (const key of ['A', 'B', 'C']) spend(ctx, 'worker', key);
  assert.throws(() => spend(ctx, 'worker', 'D'), { code: 'repair_budget_exhausted' });
  assert.throws(() => spend(ctx, 'supervisor', 'A', 'M5'), { code: 'repair_budget_exhausted' });
  assert.equal(ctx.state.repairCharges.length, 3);
  spend(ctx, 'milestone', 'D', 'M5');
  const plan = { targetNodeId: 'coding', maxRounds: resolveAutoReworkBudgets(ctx).postCoding };
  ctx.state.recoveryLog = [];
  for (const id of ['a', 'b', 'c']) {
    const commitSha = ctx.state.brownfield.headCommitSha = id.repeat(40);
    ctx.state.brownfield.testResult = { ok: false, commitSha, actualExecuted: true, stderr: '- FAIL A.SameCase: same assertion' };
    const action = recoveryDecision(ctx, 'api_test', Error('case failed'), plan);
    ctx.state.recoveryLog.push(action);
  }
  assert.equal(ctx.state.recoveryLog.at(-1).action, 'hold');
});

test('fixed ceilings, fail-fast, disabled retries and saved non-continuous graphs remain bounded', async () => {
  const fixed = context({ maxAutoReworkRounds: 3 });
  spend(fixed, 'milestone');
  spend(fixed);
  spend(fixed, 'worker');
  assert.equal(await request(fixed), null);
  assert.equal(canAddTasks(fixed), false);
  assert.throws(() => spend(fixed), { code: 'repair_budget_exhausted' });
  const legacy = context({}, { continuousRework: false });
  spend(legacy);
  spend(legacy);
  assert.equal(await request(legacy), null);
  assert.equal(canAddTasks(legacy), false);
  for (const halted of [context({ enableAutoRework: false }), context({ maxAutoReworkRounds: 0 }),
    context({ repairLimits: { maxRepairRounds: 0 } }), context({}, { failFast: true }), context({}, { maxReworkRounds: 1 })]) {
    assert.equal(await request(halted), null);
    assert.equal(canAddTasks(halted), false);
    assert.throws(() => spend(halted), { code: 'repair_budget_exhausted' });
  }
});
