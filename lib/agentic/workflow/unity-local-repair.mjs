import { extractFailedUnityTests, failedFirst, maybeFailFastUnityCompile } from '../brownfield/unity-precheck.mjs';
import { inspectWorktreeVerificationState, parseVerifyCommand } from './brownfield-verification.mjs';
import { createCheckpoint } from '../../runtime/git-worktree.mjs';
import { guardIntegration } from './baseline-guard.mjs';
import { standardUnityCheck } from './unity-layer-checks.mjs';

// Keep the existing worker queue and its retry budget. The last merge is the
// first point at which all edits for this batch can be tested together.
function eligible(io, ctx, task, tasks, options) {
  if (!task.repairCard || !task.caseNames?.length || io.failFast || io.pausing?.()) return false;
  if (options.verifyEachLayer === true || ctx.skipFinalVerify || !standardUnityCheck(ctx)) return false;
  if (!ctx.priorFailureText || !extractFailedUnityTests(ctx.priorFailureText).names.length) return false;
  return tasks.every(t => t.id === task.id || io.state.completedTaskIds.has(t.id));
}

function ownedFailure(result, task, tasks) {
  if (!result?.fastFilteredPrecheck) return false;
  const { names } = extractFailedUnityTests(result.stderr, 24);
  if (!names.length) return false;
  return names.every(name => task.caseNames.includes(name)
    && !tasks.some(other => other.id !== task.id && other.caseNames?.includes(name)));
}

async function probe(ctx, head, options) {
  const { worktreePath:cwd, baseCommitSha } = ctx.integrationWt;
  const preSnapshot = await inspectWorktreeVerificationState({
    worktreePath:cwd, baseCommitSha, verifyCommandOverride:ctx.resolvedVerify, includeDiff:false,
  });
  if (preSnapshot.dirty || preSnapshot.headCommitSha !== head || !preSnapshot.treeSha) {
    throw Error('定向复验前集成工作区已变化。');
  }
  const opts = {
    repoPath:ctx.inspection.repoPath, tracer:ctx.tracer, signal:ctx.signal,
    priorFailureText:ctx.priorFailureText, runFilteredTest:options.runFilteredTest,
  };
  const context = {parsed:parseVerifyCommand(ctx.resolvedVerify), cwd, opts, preSnapshot, baseCommitSha, runSource:'coding'};
  return await maybeFailFastUnityCompile(context) || await failedFirst(context);
}

export function createUnityRepairLoop(io,ctx,options) {
  let diagnostic;
  let retry;
  return {
    // Only replace a supervisor decision for an unambiguous recurring failure.
    // The normal onRetry accounting, scope validation and cancellation still run.
    decision(id,head) {
      if (!retry || retry.id !== id || retry.head !== head) return null;
      retry=undefined;
      return {action:'retry',reason:'集成候选的原失败用例仍未通过，原负责人继续定点修复'};
    },
    async checkpoint() {
      if (!diagnostic) return null;
      if (await io.head()!==diagnostic.head) throw Error('定向复验后集成版本发生变化。');
      return diagnostic.checkpoint;
    },
    at(head) {
      return diagnostic?.head===head ? diagnostic : null;
    },
    async check(task,worker,tasks,allowRetry) {
      if (!eligible(io,ctx,task,tasks,options) || worker.status!=='passed') return null;
      await guardIntegration(ctx.integrationWt,ctx.protectedPaths,ctx.tracer);
      if (diagnostic?.head===await io.head()) return null;
      // Finalization normally writes an empty commit. Seal it here instead:
      // the precheck, host full sweep and repair receipt must agree on HEAD.
      const checkpoint=await createCheckpoint({
        worktreePath:ctx.integrationWt.worktreePath,runId:ctx.runId,nodeId:'coding',
        message:`feat(parallel): integrated ${io.state.workers.length+1} worktree workers for ${ctx.runId}`,
      });
      const head=checkpoint.commitSha;
      const failure=await probe(ctx,head,options);
      ctx.signal?.throwIfAborted();
      if (head!==await io.head()) throw Error('定向复验期间集成提交已变化。');
      diagnostic={head,failure,checkpoint};
      if (!allowRetry || !ownedFailure(failure,task,tasks)) return null;
      retry={id:task.id,head};
      ctx.tracer?.log?.('coding','warn','unity_repair_retry',JSON.stringify(retry));
      return failure;
    },
  };
}
