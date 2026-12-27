import { execFileSync } from 'node:child_process';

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

// Snapshot patches include removed lines. Cross-check against Git to catch clipped evidence.
function smallDelta(scope,revision) {
  const paths = incrementalChangedFiles(scope);
  if (!paths.length || paths.length>4) return false;
  const size = scope.changes.reduce((n,c)=>n+c.patch.split('\n').length-3,0);
  if (size>200) return false;
  if (!revision) return true;
  if (![scope.baseCommit,revision.commit].every(id=>/^[a-f0-9]{40,64}$/iu.test(id))) return false;
  try {
    const rows = execFileSync('git',['diff','--no-renames','--numstat','-z',scope.baseCommit,revision.commit],
      {cwd:revision.repoPath,encoding:'utf8',windowsHide:true}).split('\0').filter(Boolean);
    let lines=0;
    for (const row of rows) {
      const [added,removed,file]=row.split('\t');
      if (!paths.includes(file)) return false;
      lines+=Number(added)+Number(removed);
    }
    return rows.length>0 && lines<=200;
  } catch { return false; }
}

function validPrior(prior,scope,opts,seats) {
  return opts.attempt>1 && scope.mode==='incremental' && !scope.focused && prior?.runId &&
    prior.runId===opts.reviewIdentity?.runId && prior.candidateCommit===scope.baseCommit &&
    prior.attempt===opts.attempt-1 && Array.isArray(prior.seats) && prior.seats.length===seats.length &&
    seats.every(seat=>prior.seats.some(record=>record.seatId===seat.id));
}

export function selectReReviewSeats(seats,scope,opts,prior) {
  const inherited = new Map();
  if (!opts.parallelSeats || !validPrior(prior,scope,opts,seats) || !smallDelta(scope,opts.reviewRevision)) return inherited;
  const impacted = affected(incrementalChangedFiles(scope));
  if (!impacted) return inherited;
  for (const record of prior.seats) {
    if (impacted.has(record.seatId) || !canInheritSeat(record)) continue;
    inherited.set(record.seatId,{...structuredClone(record),inherited:true,
      inheritedFromCommit:prior.candidateCommit,durationMs:0});
  }
  return inherited;
}
