import { hostVerificationFailure } from '../../runtime/unity-readiness.mjs';
import { recomputeRuntimeTopology } from './topology-router.mjs';
import { runRepoVerifyCommand } from '../brownfield/verification.mjs';
import { unityLayerCheck } from './unity-layer-checks.mjs';
import { createUnityRepairLoop } from './unity-local-repair.mjs';
import { guardIntegration } from './baseline-guard.mjs';

function unexecuted(test) {
  return !!test.skipped || test.actualExecuted === false;
}

function verified(test) {
  return Boolean(test.ok && !unexecuted(test));
}

function checkpoint(test, layer, taskIds, headCommitSha, repairRounds = 0) {
  const ok = verified(test);
  return { layer, taskIds, headCommitSha,
    ...(test.diagnosticOnly && {diagnosticOnly:true}),
    ...(test.fastFilteredPrecheck && {fastFilteredPrecheck:true}),
    ...(test.partialVerification && {partialVerification:test.partialVerification,checked:test.checked}), commitSha: test.commitSha || headCommitSha,
    command: test.command, durationMs: test.durationMs, ok, repaired: ok && repairRounds > 0, repairRounds };
}

function hasLayerTest(task, inspection) {
  if (task.ownedTestPath || (task.repairCard && task.caseNames?.length && inspection.techStack==='unity')) return true;
  const paths = task.writePaths || [];
  if (paths.some(file => /(?:^|\/)(?:tests?|editmode|playmode)\/|\.(?:test|spec)\./iu.test(file))) return true;
  const stems = new Set(paths.map(file => file.split('/').pop().replace(/\.[^.]+$/u, '')));
  return inspection.existingPaths.some(file => {
    const match = /(?:^|\/)([^/]+)\.(?:test|spec)\.[^.]+$/iu.exec(file);
    return match && stems.has(match[1]);
  });
}

export async function checkDependency(ctx,task,worker,head,options={},adapters={}) {
  if (options.verifyEachLayer!==true && !options.verifyCommand) {
    const quick=await unityLayerCheck(ctx,task,worker.filesModified,head,adapters);
    if (quick) return quick;
  }
  const wt=ctx.integrationWt;
  return (adapters.full || runRepoVerifyCommand)(wt.worktreePath,ctx.resolvedVerify,{
    baseCommitSha:wt.baseCommitSha,repoPath:ctx.inspection.repoPath,runSource:'coding',
    tracer:ctx.tracer,signal:ctx.signal,priorFailureText:ctx.priorFailureText,
  });
}

// Gate only a commit that would unlock a dependent task. Unrelated workers can
// keep running. The final integrated revision always goes through finalization.
export function createLayerChecks(io, ctx, options, resumed) {
  const { state } = io;
  const repairLoop=createUnityRepairLoop(io,ctx,options);
  const previous = resumed ? options.resumeProgress : null;
  const checkpoints = [...(previous?.layerCheckpoints || [])];
  const transitions = [...(previous?.topologyTransitions || [])];
  // A caller-supplied command can depend on every deliverable. Run it only
  // at finalization unless the caller explicitly opts into incremental use.
  const enabled = (options.verifyEachLayer ?? !options.verifyCommand) && !ctx.skipFinalVerify && Boolean(ctx.resolvedVerify);
  const repairs = new Map(previous?.pendingLayerRepairs || []);
  const limit = Number.isInteger(options.maxLayerReworkRounds)
    ? Math.max(0, Math.min(2, options.maxLayerReworkRounds)) : 1;

  let topology = previous?.topologyDecision || options.topologyDecision || null;
  function transition(taskId, eventKind, metrics, detail) {
    const fromMode = topology?.mode || 'parallel_worktree';
    topology = recomputeRuntimeTopology({
      currentMode: fromMode, metrics, event: { kind: eventKind }, maxDevelopers: io.width,
    });
    const event = { ...topology, taskId, layer: checkpoints.length, fromMode, toMode: topology.mode, detail, at: new Date().toISOString() };
    transitions.push(event);
    options.onTopologyTransition?.(event, topology);
    ctx.tracer?.log('coding', 'warn', event.action, taskId + ' · ' + detail);
  }

  function conflict(worker, files) {
    if (options.dynamicConflictRecovery === false) {
      worker.retryBlocked = true;
      return;
    }
    if (!io.failFast && !worker.task.recovered) {
      transition(worker.taskId, 'merge_conflict', {}, files.join(', '));
    }
  }

  function unlocksDependency(task, tasks) {
    if (!enabled || !(options.verifyEachLayer ?? hasLayerTest(task, ctx.inspection))) return false;
    return tasks.some(next => next.dependsOn?.includes(task.id)
      && next.dependsOn.every(id => id === task.id || state.completedTaskIds.has(id)));
  }

  function rejectLayer(task, worker, test, round) {
    const feedback = String(test.stderr || test.stdout || test.summary || '层间验证未通过').slice(-2000);
    worker.status = 'failed';
    worker.error = feedback;
    worker.retryBlocked = !!io.failFast || round >= limit || unexecuted(test);
    const previousFailure = repairs.get(task.id);
    const sameFailureCount = previousFailure?.feedback === feedback ? previousFailure.sameFailureCount + 1 : 1;
    transition(task.id, 'verification_failed', { verificationFailures: round + 1, sameFailureCount }, '层间验证未通过');
    if (topology.circuitBroken || topology.action === 'escalate_roundtable') worker.retryBlocked = true;
    worker.layerRetry = !worker.retryBlocked;
    if (worker.layerRetry) repairs.set(task.id, { round: round + 1, feedback, sameFailureCount });
    return !worker.retryBlocked;
  }

  async function terminalRepair(task, worker, tasks) {
    if (!task.repairCard || !task.caseNames?.length) return;
    const round = repairs.get(task.id)?.round || 0;
    const allowed = round < limit && (!io.workerRounds || task.attempts < io.workerRounds);
    const failure = await repairLoop.check(task,worker,tasks,allowed);
    if (failure) {
      state.currentHead = failure.commitSha;
      rejectLayer(task,worker,failure,round);
    } else repairs.delete(task.id);
  }

  async function check(task, worker, tasks) {
    if (!unlocksDependency(task, tasks)) return terminalRepair(task,worker,tasks);
    const wt = ctx.integrationWt;
    await guardIntegration(wt, ctx.protectedPaths, ctx.tracer);
    const head = await io.head();
    const test=await checkDependency(ctx,task,worker,head,options);
    if (head !== await io.head()) throw Error('层间验证期间集成提交已变化。');
    state.currentHead = head;
    const round = repairs.get(task.id)?.round || 0;
    if (hostVerificationFailure(test)) {
      throw Object.assign(Error(test.stderr || '层间验证宿主不可用'), {
        code:test.errorCode || 'unity_host_unavailable',faultOwner:'host',recoverable:true,
      });
    }
    const ok = verified(test);
    if (!ok && rejectLayer(task, worker, test, round)) return;
    checkpoints.push(checkpoint(test, checkpoints.length, [task.id], head, round));
    repairs.delete(task.id);
  }

  return {
    check, conflict, repairLoop,
    feedback: id => repairs.get(id)?.feedback,
    snapshot: () => ({ topologyDecision: topology, pendingLayerRepairs: [...repairs], layerCheckpoints: checkpoints.slice(), topologyTransitions: transitions.slice() }),
    finish(result) {
      if (enabled && result.testResult && result.checkpoint && !result.testResult.skipped) {
        const verified = new Set(checkpoints.flatMap(c => c.taskIds));
        const taskIds = [...state.completedTaskIds].filter(id => !verified.has(id));
        if (taskIds.length) checkpoints.push(checkpoint(result.testResult, checkpoints.length, taskIds, result.headCommitSha));
      }
      const evidence = { topologyDecision: topology, layerCheckpoints: checkpoints, topologyTransitions: transitions };
      return { ...result, ...evidence, parallelSummary: { ...result.parallelSummary, ...evidence } };
    },
  };
}
