import { repositoryDelta } from './revision-scope.mjs';

import { canInheritSeat } from './seats.mjs';
import { incrementalChangedFiles } from './scope.mjs';

function affected(paths) {
  const ids = new Set(['code_maintainability']);
  for (const file of paths) {
    if (/auth|security|persistence|config|manifest|build|shader|\.asmdef|\.asmref|packages\/|core\/|\.github\//iu.test(file)) return null;
    if (/tests?\/|tests?\.|visual-qa\/|ui\/|runtime-proof|\.css$/iu.test(file)) ids.add('test_ux_adequacy');
    else {
      ids.add('business_consistency');
      ids.add('test_ux_adequacy');
    }
    if (/domain|gameplay|contract/iu.test(file)) ids.add('business_consistency');
  }
  return ids;
}

// Sensitive code also lives in innocently named scripts. Check both added and removed lines.
function needsAllSeats(scope,paths) {
  const sensitive=/\b(?:eval|exec|spawn|fetch|XMLHttpRequest|UnityWebRequest|WebClient|HttpClient|Process|Assembly|DllImport|File|Directory|PlayerPrefs|Authorization|password|credential|token|secret|innerHTML)\b|node:(?:fs|net|child_process)|\.query\(/iu;
  // A patch can contain a git marker saying 'No newline at end of file'. Only classify changed code.
  return scope.changes.some(c=>paths.includes(c.path) && String(c.patch || '').split('\n').slice(2)
    .some(line=>/^[+-]/u.test(line) && sensitive.test(line)));
}

function smallDelta(scope,revision) {
  const delta=repositoryDelta(scope);
  if (revision && !delta?.aligned) return false;
  const paths=delta?.paths || incrementalChangedFiles(scope);
  if (!paths.length || paths.length>4 || needsAllSeats(scope,paths)) return false;
  const size=delta?.lines ?? scope.changes.reduce((n,c)=>n+c.added+c.removed,0);
  return size<=200;
}

function validPrior(prior,scope,opts,seats) {
  return opts.attempt>1 && scope.mode==='incremental' && !scope.focused && prior?.runId &&
    prior.runId===opts.reviewIdentity?.runId && prior.candidateCommit===scope.baseCommit &&
    prior.attempt===opts.attempt-1 && Array.isArray(prior.seats) && prior.seats.length===seats.length &&
    seats.every(seat=>prior.seats.some(record=>record.seatId===seat.id));
}

function reuseDecision(seats,scope,opts,prior) {
  if (!opts.parallelSeats) return 'single_reviewer';
  if (!validPrior(prior,scope,opts,seats)) return 'incompatible_predecessor';
  if (!smallDelta(scope,opts.reviewRevision)) return 'wide_or_sensitive_change';
  return null;
}

export function selectReReviewSeats(seats,scope,opts,prior) {
  const inherited = new Map();
  const reason=reuseDecision(seats,scope,opts,prior);
  const impacted=reason ? null : affected(repositoryDelta(scope)?.paths || incrementalChangedFiles(scope));
  if (!impacted) {
    scope.seatReason=reason || 'cross_cutting_change';
    return inherited;
  }
  for (const record of prior.seats) {
    if (impacted.has(record.seatId) || !canInheritSeat(record) || record.issues.length) continue;
    inherited.set(record.seatId,{...structuredClone(record),inherited:true,
      inheritedFromCommit:prior.candidateCommit,durationMs:0});
  }
  scope.seatReason=inherited.size ? 'verified_unaffected_seats' : 'all_affected_or_not_clean';
  return inherited;
}
