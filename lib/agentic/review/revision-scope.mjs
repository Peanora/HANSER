import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { buildReviewScope } from './scope.mjs';
import { revisionFiles } from './revision-files.mjs';

const execute=promisify(execFile);
const sha=/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u;
const virtualFiles=new Set(['brownfield-diff.patch','http.test.mjs','browser.test.mjs']);
const verified=new WeakMap();

export function reviewPolicyHash(opts) {
  const policy={baseCommit:opts.baseCommit,requirements:opts.reviewPolicy ?? opts.requirements,spec:opts.crossModuleContract,
    engine:opts.repositoryProfile?.engine,experience:opts.experienceContract,parallel:opts.parallelSeats};
  return createHash('sha256').update(JSON.stringify(policy)).digest('hex');
}

function git(revision,args,signal) {
  return execute('git',args,{cwd:revision.repoPath,encoding:'utf8',windowsHide:true,timeout:20000,
    maxBuffer:8*1024*1024,signal}).then(out=>out.stdout);
}

// Independent behavior evidence names the commit it ran on. The same cases with
// the same results on the next candidate are not a change in evidence.
function sameBehaviorEvidence(scope,previous,current) {
  const text=(files,commit)=>files.find(f=>f.path==='http.test.mjs')?.content
    ?.replace('"head":"'+commit+'"','"head":""');
  const before=text(previous,scope.baseCommit);
  return Boolean(before) && before===text(current,scope.candidateCommit);
}

function parseDelta(raw,scope,sameEvidence) {
  const changes=new Map(scope.changes.map(c=>[c.path,c]));
  const paths=[];
  let lines=0,aligned=true;
  for (const row of raw.split('\0').filter(Boolean)) {
    const match=/^(\d+)\t(\d+)\t([\s\S]+)$/u.exec(row);
    if (!match) return null;
    const [,added,removed,file]=match;
    const change=changes.get(file);
    // Both full texts already match their Git blob ids. Repeated lines can give
    // Git and structuredPatch different valid alignments. Retain all seats then.
    if (!change || change.added-change.removed!==Number(added)-Number(removed)) return null;
    if (change.added!==Number(added)) aligned=false;
    lines+=Number(added)+Number(removed);
    paths.push(file);
    changes.delete(file);
  }
  if (sameEvidence) changes.delete('http.test.mjs');
  if ([...changes.keys()].some(file=>!virtualFiles.has(file))) return null;
  return {paths,lines,aligned:aligned && !changes.size};
}

async function confirmDelta(scope,prior,opts,evidenceFiles) {
  const revision=opts.reviewRevision;
  const base=scope.baseCommit,head=scope.candidateCommit;
  if (![base,head].every(s=>sha.test(s)) || head!==revision.commit) return null;
  const run=args=>git(revision,args,opts.signal);
  try {
    const diff=['diff','--no-ext-diff','--no-textconv','--no-renames','-z'];
    const [trees,,delta,raw]=await Promise.all([
      run(['rev-parse',base+'^{tree}',head+'^{tree}']),
      run(['merge-base','--is-ancestor',base,head]),
      run([...diff,'--numstat',base,head]),
      run([...diff,'--raw','--no-abbrev',base,head]),
    ]);
    const [oldTree,tree]=trees.trim().split(/\r?\n/u);
    if (oldTree!==prior.sourceHash || tree!==opts.sourceHash) return null;
    const {restored,...files}=await revisionFiles(run,raw,opts.baseCommit,prior.files,evidenceFiles);
    const bound=buildReviewScope({...files,baseCommit:base,candidateCommit:head,
      previousIssues:opts.previousIssues,focus:opts.triageFocus});
    if (bound.mode!=='incremental' || (!bound.changes.length && !bound.files.length)) return null;
    const stats=parseDelta(delta,bound,sameBehaviorEvidence(bound,prior.files,evidenceFiles));
    if (!stats) return null;
    verified.set(bound,{...stats,restored});
    return bound;
  } catch {
    opts.signal?.throwIfAborted();
    return null;
  }
}

export function repositoryDelta(scope) { return verified.get(scope); }

export async function bindRevisionScope(rawScope,opts,prior,evidenceFiles) {
  const full=reason=>({...buildReviewScope({candidateFiles:evidenceFiles,candidateCommit:opts.candidateCommit}),reason});
  if (rawScope.mode!=='incremental') return rawScope;
  if (!rawScope.changes.length && !rawScope.files.length && evidenceFiles.length && !opts.triageFocus) {
    return full('identical_candidate_retry');
  }
  if (!opts.reviewRevision) return rawScope;
  if (!validPredecessor(opts,prior)) return full('missing_predecessor');
  if (prior.policyHash!==reviewPolicyHash(opts)) return full('review_contract_changed');
  return await confirmDelta(rawScope,prior,opts,evidenceFiles) || full('unbound_repository_delta');
}

function validPredecessor(opts,prior) {
  const last=opts.completedReview;
  const verifiedGap=last && last.commit===prior.candidateCommit && last.attempt===prior.attempt &&
    Number.isSafeInteger(prior.attempt) && prior.attempt>0 && prior.attempt<opts.attempt-1;
  return prior.runId && prior.runId===opts.reviewIdentity?.runId &&
    (prior.attempt===opts.attempt-1 || verifiedGap);
}
