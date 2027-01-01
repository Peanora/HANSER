import { isDeepStrictEqual } from 'node:util';
import { readGitSnapshot } from '../../runtime/git-snapshot.mjs';
import { commitTreeMatches } from '../../runtime/git-worktree.mjs';
import { verifyIssueEvidence } from '../review/evidence.mjs';
import { protectedPaths } from './baseline-guard.mjs';
import { assertUnityRepairScope } from './unity-repair-scope.mjs';

const canonical = file => file.replaceAll('\\','/').normalize('NFC').toLowerCase().replace(/^\.\//u,'').replace(/\/+$/u,'');
const otherBlockers = ['blockingCodeDefects','blockingEnvironmentFaults','blockingContractConflicts','blockingTriageIssues'];

function eligibleReview(review, head) {
  const gaps = review?.blockingVerificationGaps;
  return review?.routing === 'reverify_same_candidate' && review.complete === true && review.verdict === 'fail'
    && review.candidateCommit === head && review.testCommitSha === head && Array.isArray(gaps) && gaps.length > 0
    && review.openBlockingIssues === gaps.length && !otherBlockers.some(key => review[key]?.length);
}

function fullUnityRun(test) {
  return test.fullUnity === true && !test.fastFilteredPrecheck && !test.partialVerification
    && !test.diagnosticOnly && !test.timedOut && !test.skipped && !test.testFilter;
}

function tested(test, head) {
  return test?.ok === true && test.commitSha === head && test.treeSha && test.actualExecuted === true
    && test.exitCode === 0 && test.executionId && test.worktreeDirty === false && test.isolatedWorkspace === true
    && fullUnityRun(test);
}

function eligibleCandidate(bf) {
  return bf?.worktreePath && bf.diff?.headCommitSha === bf.headCommitSha && bf.diff?.baseCommitSha === bf.baseCommitSha
    && tested(bf.testResult,bf.headCommitSha);
}

function verifiedGap({category,severity,evidenceStatus,evidence}, bf) {
  return category === 'verification_gap' && severity === 'blocking' && evidenceStatus === 'verified'
    && evidence?.status === 'verified' && evidence.candidateCommit === bf.headCommitSha
    && evidence.sourceHash === bf.testResult.treeSha && /^Assets\/Tests\/(?:EditMode|PlayMode)\/.+\.cs$/u.test(evidence.path);
}

function originalOwner(state, file) {
  const owners = state.taskPlan?.tasks?.filter(t => t.writePaths?.includes(file));
  if (owners?.length !== 1) return null;
  const [task] = owners;
  if (!task.owner || state.retiredTaskIds?.includes(task.id)) return null;
  return state.taskLedger?.some(entry => entry.owner === task.owner && (
    (entry.id === task.id && entry.writtenFiles?.includes(file) && entry.writePaths?.includes(file))
    || (Array.isArray(entry.sourceTaskIds) && entry.sourceTaskIds.includes(task.id))
  )) ? task : null;
}

function allowedPaths(ctx, paths) {
  const {state, run} = ctx;
  const bf = state.brownfield;
  const denied = protectedPaths(run.requirements, ctx.requirements, state.spec, state.onboarding, state.reviewScope, run.reviewScope);
  denied.push(...(state.onboarding?.manifest?.protectedPaths || []), ...(bf.inspection?.existingPaths || []));
  const frozen = denied.map(canonical);
  assertUnityRepairScope(ctx,[{unityRepair:true, writePaths:paths}]);
  return paths.every(file => bf.diff.changedFiles.includes(file) && bf.enforcedWritePaths?.includes(file)
    && !frozen.some(p => canonical(file) === p || canonical(file).startsWith(p+'/')));
}

// Check the actual Git trees, not just the possibly truncated repository inventory.
async function matchesSources(ctx, paths, gaps) {
  const bf = ctx.state.brownfield;
  if (!await commitTreeMatches(bf.worktreePath,bf.headCommitSha,bf.testResult.treeSha)) return false;
  const names = new Set(paths.map(canonical));
  const snapshot = commit => readGitSnapshot({repoPath:bf.worktreePath, commit, signal:ctx.ac?.signal,
    include:file=>names.has(canonical(file)),maxBytes:512*1024});
  if ((await snapshot(bf.baseCommitSha)).size) return false;
  const entries = await snapshot(bf.headCommitSha);
  if (entries.size !== paths.length) return false;
  const files = Array.from(entries, ([path,bytes])=>({path,content:bytes.toString('utf8')}));
  return gaps.every(({evidence})=>{
    const checked = verifyIssueEvidence(evidence,files);
    return checked.status === 'verified' && checked.quoteHash === evidence.quoteHash;
  });
}

// Only a completed review with an exclusive, writable set of newly authored tests
// can offer this choice. An ordinary evidence gap stays in independent verification.
export async function reviewTestRepair(ctx) {
  const {state,run} = ctx;
  const {review,brownfield:bf} = state;
  if (run?.dispatchPolicy !== 'supervisor-v1' || state.repositoryProfile?.engine !== 'unity'
      || !eligibleCandidate(bf) || !eligibleReview(review,bf.headCommitSha)) return null;
  if ([run.baseCommitSha,ctx.graph?.sourceCommit].some(base=>base && base!==bf.baseCommitSha)) return null;
  const gaps = review.blockingVerificationGaps;
  if (!gaps.every(gap=>verifiedGap(gap,bf))) return null;
  const paths = [...new Set(gaps.map(g=>g.evidence.path))].sort();
  const taskIds = paths.map(file=>originalOwner(state,file)?.id);
  if (!taskIds.every(Boolean)) return null;
  try {
    if (!allowedPaths(ctx,paths) || !await matchesSources(ctx,paths,gaps)) return null;
  } catch (error) {
    ctx.ac?.signal.throwIfAborted();
    return null;
  }
  return {head:bf.headCommitSha,executionId:bf.testResult.executionId,paths,taskIds};
}

export async function reviewTestTasks(ctx, tasks) {
  const pending = ctx.state.pendingRecovery;
  const scope = await reviewTestRepair(ctx);
  const reject = () => Object.assign(Error('独立审查补测范围或候选版本已变化，请重新核实。'),{code:'team_blocked'});
  if (!scope || pending.node !== 'review' || pending.target !== 'coding' || pending.head !== scope.head
      || !['repair','diagnose'].includes(pending.action)
      || (ctx.repairHead && ctx.repairHead !== scope.head)
      || !isDeepStrictEqual(pending.reviewTestRepair,scope)) throw reject();
  return [...new Set(scope.taskIds)].map(id=>{
    const paths = scope.paths.filter((_,i)=>scope.taskIds[i]===id);
    const task = tasks.find(t=>t.id===id);
    if (!task || task.owner !== originalOwner(ctx.state,paths[0]).owner ||
        !paths.every(file=>task.writePaths.includes(file))) throw reject();
    return {...task,assignedOwner:true,unityRepair:true,exactWrites:true,writePaths:paths,repairPaths:paths,
      approvedAmendmentPaths:[],suggestedFiles:paths,attempts:0,recovered:false,dependsOn:[],
      reason:'按已核实的审查证据补强本轮新增测试，保留原有用例、断言和所有验收门禁。'};
  });
}
