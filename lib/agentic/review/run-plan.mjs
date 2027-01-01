import { prepareReviewSeat } from './seats.mjs';
import { planReviewRoutes } from './risk-routing.mjs';
import { reviewPolicyHash } from './revision-scope.mjs';
import { runSeatQueue } from './budget.mjs';

function orderRecords(seats,inherited,routes,fresh) {
  const reviewed=new Map(inherited);
  routes.forEach(({seat},i)=>reviewed.set(seat?.id,fresh[i]));
  if (!reviewed.size) throw Object.assign(Error('没有可验证的独立审查范围。'),{code:'review_scope_incomplete'});
  return seats.map(seat=>reviewed.get(seat?.id)).filter(Boolean);
}

export async function runReviewPlan(opts,{seats,inherited,reviewFiles,reviewScope,shared}) {
  const {reviewBudget:budget,tracer,signal} = opts;
  const {routes,summary}=await planReviewRoutes({
    seats:seats.filter(seat=>!inherited.has(seat?.id)),reviewScope,candidateFiles:reviewFiles,
    repositoryProfile:opts.repositoryProfile,reviewRevision:opts.reviewRevision,
    changedFiles:opts.changedFiles,baseCommit:opts.baseCommit,signal,
  });
  const policy=reviewPolicyHash(opts);
  const prepared=[];
  for (const {seat,candidateFiles,reviewScope:scope} of routes) {
    signal?.throwIfAborted();
    prepared.push(await prepareReviewSeat({
      ...shared,seat,candidateFiles,reviewScope:scope,
      reviewBudget:budget,reviewPolicyHash:policy,reviewModelSelection:opts.reviewModelSelection,
      reviewDataDir:opts.reviewDataDir,reviewIdentity:opts.reviewIdentity,forceFreshReview:opts.forceFreshReview,
    }));
  }
  budget?.preflight(tracer,summary);
  const freshSeats=routes.map(route=>route.seat);
  if (opts.parallelSeats) {
    const titles=freshSeats.map(seat=>seat.title).join('、');
    tracer?.log('review','info','parallel_start','独立审查 '+freshSeats.length+' 席（'+titles+'），候选提交 '+String(opts.candidateCommit).slice(0,8)+'。');
  }
  const fresh=await runSeatQueue(prepared,budget?.limits.maxReviewConcurrency ?? prepared.length);
  return {seatResults:orderRecords(seats,inherited,routes,fresh),freshSeats,routing:summary};
}
