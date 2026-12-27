import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { startWebRuntime } from '../../runtime/web-runtime.mjs';
import { applyProjectFiles } from '../../runtime/project-files.mjs';
import { checkedSourceHash, runHttpProcessVerification } from '../acceptance/http-process.mjs';
import { selectLatestCandidateAttempt } from '../reports/matrix-verification.mjs';
import { checkedContractForSeal } from './multi-stack-archive.mjs';

function assertSameVersion(item, coding) {
  if (!item || item.candidateCommit !== coding.candidateCommit || item.sourceHash !== coding.sourceHash)
    throw Error('待补证的执行记录与候选版本不一致。');
}

function verifiedCaseIds(suite) {
  if (!suite.ok || suite.skipped || suite.cases.some(c => !c.passed || c.skipped))
    throw Error('HTTP 验收存在失败或跳过，不能补录观测。');
  return suite.cases.filter(c => c.evidencePurpose === 'business').map(c => c.id);
}

async function replay(ctx, coding, contract) {
  const workspace = await mkdtemp(join(await realpath(ctx.rootDir), 'http-observations-'));
  const policy = ctx.stackProfile.filePolicy;
  try {
    await applyProjectFiles({ workspace, files: coding.files, policy });
    const suite = await runHttpProcessVerification({ workspace, stackProfile: ctx.stackProfile,
      contract, startRuntime: ctx.startRuntime === startWebRuntime ? null : ctx.startRuntime, signal: ctx.combinedSignal });
    if (!suite.ok || !suite.terminationConfirmed || !suite.sourceUnchanged || !await checkedSourceHash(workspace, policy, coding.sourceHash))
      throw Error('冻结契约复验未通过或源码、进程状态不一致。');
    return suite;
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
}

// A checkpoint can predate the current observation format. Only replay an
// already passing, version-bound contract. Do not rewrite the saved attempt.
export async function refreshHttpObservations(ctx, coding, acceptance) {
  const stage = ctx.gfResume?.execution?.stage;
  if (ctx.stackProfile?.runtimeAdapter !== 'http-process' || stage?.nodeId !== 'review' || stage.routing !== 'accepted') return ctx.attempts;
  const attempt = selectLatestCandidateAttempt(ctx.attempts, coding);
  for (const item of [stage, acceptance, attempt, attempt?.http]) assertSameVersion(item, coding);
  const contract = JSON.parse(checkedContractForSeal(acceptance, ctx.stackProfile));
  const contractHash = acceptance.scripts.contractHash;
  if (attempt.http.scriptHash !== contractHash) throw Error('待补证的执行记录与冻结契约不一致。');
  const ids = verifiedCaseIds(attempt.http);
  const fresh = await replay(ctx, coding, contract);
  if (JSON.stringify(ids) !== JSON.stringify(verifiedCaseIds(fresh))) throw Error('复验业务用例与原执行顺序不一致。');
  const { sourceHash, candidateCommit } = coding;
  ctx.tracer.registerArtifact({ nodeId: 'release', stageId: 'export', name: 'http-observations.json',
    title: '冻结契约复验观测', kind: 'json', content: JSON.stringify({ sourceHash, candidateCommit, contractHash,
      cases: fresh.cases.map(({ id, passed, observations }) => ({ id, passed, observations })) }, null, 2) });
  const http = { ...fresh, candidateCommit, sourceHash, scriptHash: contractHash };
  return ctx.attempts.map(item => item === attempt ? { ...item, http } : item);
}
