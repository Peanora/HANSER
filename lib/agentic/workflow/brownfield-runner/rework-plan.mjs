import { checkSpecAttempt } from '../../spec/coverage-repair.mjs';
import { designSnapshot } from '../brownfield-nodes/design-review.mjs';
import { classifyFailure } from '../failure-policy.mjs';
import { catalogPath, missingSource, referencedEvidencePaths } from '../referenced-evidence.mjs';
import { continuous, continuousSupervisor, repairRoom } from '../repair-budget.mjs';
import { reviewTestRepair } from '../review-test-repair.mjs';
import { designEvidenceKey } from '../supervisor-recovery.mjs';
import { resolvedPaths } from '../unity-source-lookup.mjs';
import { formatDesignReviewDetail } from './feedback.mjs';

const POST_CODING_REWORK_NODES = new Set(['api_test', 'e2e_test', 'review']);

const NON_RETRYABLE_REWORK_ERROR_RE = /监督器拦截编码提交|model unavailable|token budget|input budget|预算|unauthorized|api key|ENOSPC/iu;

const RETRYABLE_CODING_ERROR_RE = /runtime-proof|未产生任何文件变更|只检测到注释或空白变更/u;

export function polishReworkAvailable(ctx) {
  const configured = ctx.state.onboarding?.manifest?.visualPolish?.maxPasses;
  const max = Number.isFinite(configured) ? Math.max(0, configured) : Infinity;
  return (ctx.reworkCounts?.postCoding || 0) < Math.min(max, resolveAutoReworkBudgets(ctx).postCoding);
}

function defaultReworkRounds(ctx) {
  return Number.isInteger(ctx.run?.maxAutoReworkRounds)
    ? Math.max(0, ctx.run.maxAutoReworkRounds)
    : Math.max(0, (Number.isFinite(ctx.graph?.maxReworkRounds) ? ctx.graph.maxReworkRounds : Infinity) - 1);
}

// eslint-disable-next-line complexity
export function resolveAutoReworkBudgets(ctx) {
  if (ctx.run?.enableAutoRework === false || ctx.graph.failFast) return { preCoding: 0, postCoding: 0 };
  const polish = ctx.state?.onboarding?.manifest?.visualPolish;
  if (!polish?.enabled && ctx.graph.maxReworkRounds === 1) return { preCoding: 0, postCoding: 0 };
  const postCoding = defaultReworkRounds(ctx);
  const preCoding = postCoding > 0 ? postCoding : 0;
  if(fixedBudget(ctx.run)) return {preCoding,postCoding};
  const polishPasses = Number.isFinite(polish?.maxPasses) ? Math.max(0, polish.maxPasses) : Infinity;
  return { preCoding, postCoding: polish?.enabled ? Math.max(postCoding, polishPasses) : postCoding };
}

export function isNonRetryableReworkError(error) {
  if (error?.code==='repair_budget_exhausted') return true;
  if (!error) return false;
  if (
    error.name === 'AbortError'
    || error.code === 'worker_supervision_blocked'
    || ['team_paused','platform_evidence_gap','repair_evidence_incomplete','duplicate_review_blocked','fingerprint_loop_circuit_break','design_conflict','spec_decision_required'].includes(error.code)
    || error.code === 'review_candidate_changed'
    || error.code === 'mcp_host_unavailable'
  ) return true;
  if (error.code === 'pre_review_gate_failed' && error.failureClass !== 'code_or_asset_defect') return true;
  if (error.faultOwner) return error.faultOwner!=='candidate';
  const classified = classifyFailure({ error });
  if (['quota_rate_limit', 'env_or_policy_block', 'budget_or_loop_exhausted'].includes(classified.failureClass)) {
    return true;
  }
  if (error.failureClass === 'design_conflict') return true;
  return NON_RETRYABLE_REWORK_ERROR_RE.test(String(error.message || error));
}

const NON_RETRYABLE_TEST_ERROR_CODES = new Set(['missing_verify_command', 'unsupported_verify_command']);

function apiFaultOwner(ctx,error) { return error?.faultOwner ?? ctx.state.brownfield?.testResult?.faultOwner; }

function isHostOnlyApiTestFailure(ctx, failedNodeId,error) {
  if (failedNodeId !== 'api_test') return false;
  const owner=apiFaultOwner(ctx,error);
  if (owner) return owner!=='candidate';
  if (NON_RETRYABLE_TEST_ERROR_CODES.has(ctx.state.brownfield?.testResult?.errorCode)) return true;
  if (ctx.state.brownfield?.testResult?.ok === false) return false;
  const mcpFailed = (ctx.state.mcpVerification?.results || []).filter(r => r && !r.ok);
  if (continuous(ctx) && mcpFailed.some(r=>/Unity 编辑器正在编译或重载域/u.test(r.summary))) return false;
  return mcpFailed.length > 0 && mcpFailed.every(r => r.failureKind === 'host_unavailable');
}

export function requestedSources(dr,mounts,state=undefined) {
  const paths = (dr?.blockingFindings || []).map(f => missingSource(f, { mounts, state })).filter(file => file !== null);
  const unique = [...new Set([...paths.filter(p=>catalogPath(p,mounts)),...referencedEvidencePaths({extra:paths.filter(p=>p.length<=240 && !p.split('/').some(part=>!part || part.startsWith('.')))})])].sort();
  if (state?.repositoryProfile?.engine !== 'unity') return unique.slice(0,6);
  const rounds=state.snapshotRounds || {};
  // Use the existing 16-file snapshot ceiling. Do not starve later paths.
  return unique.sort((a,b)=>(rounds[a]||0)-(rounds[b]||0)).slice(0,16);
}

export function classifyDesignFindings(dr,state={}) {
  const out={specDefects:[],planningDefects:[],qaCoverageDefects:[],snapshotGaps:[]};
  for (const f of dr?.blockingFindings || []) {
    if (missingSource(f, { state })!==null) out.snapshotGaps.push(f);
    else if (needsSpec(f,state.spec)) out.specDefects.push(f);
    else if (['channel_unsatisfiable','req_matrix_missing','nfr_matrix_missing','qa_coverage'].includes(f.code) ||
      f.target==='testPlan.testMatrix') out.qaCoverageDefects.push(f);
    else out.planningDefects.push(f);
  }
  return out;
}

function humanFrozen(state) {
  return state.specFrozen || state.spec?.humanFrozen || state.spec?.frozenBy==='human';
}

function planningFinding(f) {
  // A bare DR-P10 with the default planning target still requires an M1 scenario.
  const text = [f.target==='planning' ? '' : f.target,f.code,f.title,f.detail,f.message].join(' ');
  if (/(?:PRD|spec|需求).{0,16}(?:缺失|遗漏|冲突|矛盾|missing|omission|contradict)/iu.test(text)) return false;
  return /planning|ownership|tasks?\b|writePaths|dependencies|test[_ .]?matrix|runtime[_ ]artifact|任务归属|测试矩阵/iu.test(text);
}

function needsSpec(f,spec) {
  const code = /^DR-P/u.test(f.id) ? f.id : f.code;
  if (/^spec(?:[.[]|$)/u.test(f.target) || /^DR-P0[1-7]$/u.test(code)) return true;
  if (planningFinding(f)) return false;
  return code === 'DR-P10' && !spec?.presentationSpec?.scenarios?.some(s=>s.core!==false && s.milestone==='M1');
}

export function resolveDesignReviewReworkTarget(dr, scheduledSet, state={}) {
  const groups=classifyDesignFindings(dr,state);
  if (groups.specDefects.length) return scheduledSet.has('spec') && !humanFrozen(state) ? 'spec' : null;
  if (!groups.planningDefects.length && (groups.snapshotGaps.length || groups.qaCoverageDefects.length || dr?.incomplete))
    return scheduledSet.has('design_review') ? 'design_review' : null;
  if (scheduledSet.has('planning')) return 'planning';
  return scheduledSet.has('design_review') ? 'design_review' : null;
}

function resolvePreCodingReworkTarget(ctx, failedNodeId, scheduledSet, error) {
  if (failedNodeId === 'spec') {
    const gap = error?.code === 'missing_node_evidence' || (ctx.state.requirementCoverage?.uncoveredCount || 0) > 0;
    return gap && scheduledSet.has('spec') ? 'spec' : null;
  }
  if (failedNodeId === 'planning') {
    const retryable = error?.code === 'missing_node_evidence' || ['empty_repository_write_scope','planning_contract_error'].includes(error?.code);
    return retryable && scheduledSet.has('planning') ? 'planning' : null;
  }
  if (failedNodeId === 'design_review') {
    return resolveDesignReviewReworkTarget(ctx.state.designReview, scheduledSet, ctx.state);
  }
  return null;
}

function isRollbackVerificationOnly(ctx, failedNodeId) {
  return failedNodeId === 'api_test' && ctx.startFromNodeId === 'api_test' && Boolean(ctx.run?.lastRollback);
}

export function reviewRetryTarget(review, error = null) {
  if (error?.code === 'pre_review_gate_failed' && error?.failureClass === 'code_or_asset_defect') return 'coding';
  if (review?.routing === 'reverify_same_candidate' || review?.verdict === 'incomplete') return 'review';
  return review?.routing === 'rework_code' ? 'coding' : null;
}

function isRetryableCodingError(error) {
  return ['milestone_blocked','coding_verification_failed'].includes(error?.code) || RETRYABLE_CODING_ERROR_RE.test(String(error?.message || error));
}

function isCandidateReleaseFailure(ctx, failedNodeId, error) {
  if (failedNodeId !== 'release' || !ctx.state.brownfield?.worktreePath) return false;
  return error?.faultOwner === 'candidate' || error?.code === 'runtime_proof_failed';
}

async function resolveReviewRework(ctx, enabledSet, error, budget) {
  if (!enabledSet.has('review')) return null;
  const plan = { phase: 'post_coding', targetNodeId: 'review', maxRounds: budget };
  if (!enabledSet.has('coding') || !enabledSet.has('api_test') ||
      !classifyFailure({error,nodeId:'review',review:ctx.state.review}).allowCodeEdit) return plan;
  const scope = await reviewTestRepair(ctx);
  return scope ? {...plan,targetNodeId:'coding',rootCause:'review_test_gap',reviewTestRepair:scope} : plan;
}

function resolvePostCodingReworkPlan(ctx, failedNodeId, enabledSet, error, budget) {
  const target = failedNodeId === 'review' ? reviewRetryTarget(ctx.state.review, error) : 'coding';
  if (!target) return null;
  if (target === 'review') return resolveReviewRework(ctx,enabledSet,error,budget);
  if (!enabledSet.has('coding') || isRollbackVerificationOnly(ctx, failedNodeId)) return null;
  if (failedNodeId === 'coding') {
    return isRetryableCodingError(error) ? { phase: 'post_coding', targetNodeId: 'coding', maxRounds: budget } : null;
  }
  if (isCandidateReleaseFailure(ctx, failedNodeId, error)) {
    return { phase: 'post_coding', targetNodeId: 'coding', maxRounds: budget };
  }
  if (!POST_CODING_REWORK_NODES.has(failedNodeId) || !ctx.state.brownfield?.worktreePath) return null;
  if (isHostOnlyApiTestFailure(ctx, failedNodeId,error)) return null;
  return { phase: 'post_coding', targetNodeId: 'coding', maxRounds: budget };
}

export function snapshotReworkPlan(ctx, failedNodeId, enabledSet, counts, budgets) {
  if (failedNodeId !== 'design_review') return null;
  const review = ctx.state.designReview;
  if (!review?.blockingFindings?.some(f=>missingSource(f, { mounts: ctx.state.evidenceMounts, state: ctx.state })!==null)) return null;
  const sources = requestedSources(review,ctx.state.evidenceMounts,ctx.state);
  const commit = ctx.graph.sourceCommit;
  const seen = ctx.requestedEvidence ??= new Set();
  const key = file=>commit+'|'+file+'|'+ctx.state.snapshotHashes?.[file];
  if (!sources.length || !enabledSet.has('design_review') || (counts.snapshotExpansion || 0) >= budgets.preCoding ||
      sources.every(file => seen.has(key(file)))) {
    throw Object.assign(Error('平台证据缺口：同版本快照补证后仍缺少可核实的源码，停止重复派工。请检查文件或读取范围：'+sources.join(', ')),
      {code:'platform_evidence_gap'});
  }
  for (const file of sources) seen.add(key(file));
  return {phase:'pre_coding',targetNodeId:'design_review',maxRounds:budgets.preCoding,
    bucket:'snapshotExpansion',rootCause:'snapshot_required',snapshotCommit:commit,requestedSources:sources};
}

function reviewAttemptKey(ctx,target,bucket) {
  const key=designEvidenceKey(ctx.state,ctx.graph.sourceCommit,target);
  if (!key) return null;
  const {spec,evidence,matrix}=ctx.state.reviewInputs || {};
  return [key,spec,evidence,bucket==='qaRepair' ? matrix : ''].join('|');
}

function planBeforeCoding(ctx, failedNodeId, preTarget, counts, budgets) {
  if (failedNodeId === 'spec') checkSpecAttempt(ctx.specAttempts ??= new Set(), ctx.state.requirementCoverage);
  const bucket = {spec:'specRework',planning:'planningRework',design_review:'qaRepair'}[preTarget];
  if ((counts[bucket] || 0) >= budgets.preCoding) return null;
  const evidenceKey = failedNodeId==='design_review' ? reviewAttemptKey(ctx,preTarget,bucket) : null;
  if (evidenceKey) {
    const attempts = ctx.designAttempts ??= new Set();
    if (attempts.has(evidenceKey)) {
      throw Error('设计任务和阻塞根因均未变化，停止重复派工。' + formatDesignReviewDetail(ctx.state.designReview));
    }
    attempts.add(evidenceKey);
  }
  return { phase: 'pre_coding', targetNodeId: preTarget, bucket, maxRounds: budgets.preCoding, evidenceKey };
}

async function expandReview(ctx,enabled,counts,budgets,target) {
  const groups=classifyDesignFindings(ctx.state.designReview,ctx.state);
  const pure=!groups.qaCoverageDefects.length && target==='design_review';
  try {
    const plan=snapshotReworkPlan(ctx,'design_review',enabled,counts,budgets);
    if (!plan) return null;
    const rounds={...ctx.state.snapshotRounds};
    for (const file of plan.requestedSources) rounds[file]=(rounds[file] || 0)+1;
    const snapshot=await designSnapshot({...ctx,state:{...ctx.state,snapshotRounds:rounds},requestedSources:plan.requestedSources},ctx.loadSnapshot);
    const evidence=JSON.parse(snapshot);
    const {files,evidenceHash}=evidence;
    const sources=resolvedPaths(plan.requestedSources,evidence);
    if (!files.some(f=>sources.includes(f.path) && ctx.state.snapshotHashes?.[f.path]!==f.evidenceHash))
      throw Object.assign(Error('快照证据未变化：'+plan.requestedSources.join(', ')),{code:'platform_evidence_gap'});
    ctx.state.snapshotRounds=rounds;
    ctx.supplement=snapshot;
    plan.evidenceHash=evidenceHash;
    if (pure) return plan;
    counts.snapshotExpansion=(counts.snapshotExpansion || 0)+1;
  } catch (error) {
    if (pure || error.code!=='platform_evidence_gap') throw error;
    ctx.state.snapshotGap=error.message;
  }
  return null;
}

function blockedDesign(state) {
  if (humanFrozen(state) && classifyDesignFindings(state.designReview,state).specDefects.length)
    state.designDecision={code:'spec_decision_required',reason:'规格已冻结，需确认修改权限。'};
  return null;
}

function guardPlanningContract(ctx,error) {
  if (error?.code!=='planning_contract_error') return;
  const seen=ctx.contractAttempts ??= new Set();
  if (seen.has(error.message)) throw error;
  seen.add(error.message);
}

export async function resolveAutoReworkPlan(ctx, failedNodeId, fullLayers, error, counts, budgets) {
  if (!failedNodeId || ctx.ac.signal.aborted || ctx.terminalResult || isNonRetryableReworkError(error)) return null;
  const enabledSet = new Set(fullLayers.flat());
  const preTarget = resolvePreCodingReworkTarget(ctx, failedNodeId, enabledSet, error);
  if (failedNodeId==='design_review') {
    if (!preTarget) return blockedDesign(ctx.state);
    ctx.supplement=null;
    const supplement=await expandReview(ctx,enabledSet,counts,budgets,preTarget);
    if (supplement) return supplement;
  }
  if (preTarget) {
    guardPlanningContract(ctx,error);
    return planBeforeCoding(ctx, failedNodeId, preTarget, counts, budgets);
  }
  budgets.postCoding = resolveAutoReworkBudgets(ctx).postCoding;
  if (repairRoom(ctx)<=0) return null;
  // On a continuous supervisor run the graph budget is per defect, even
  // after a node retry. The persistent ledger above enforces the total.
  const fixedSession = ctx.state.directorRoundOffset != null ? !continuousSupervisor(ctx) : !continuous(ctx);
  if (!budgets.postCoding || (fixedSession && counts.postCoding >= budgets.postCoding)) return null;
  return resolvePostCodingReworkPlan(ctx, failedNodeId, enabledSet, error, budgets.postCoding);
}

function fixedBudget(run){return run?.dispatchPolicy==='supervisor-v1'||Number.isInteger(run?.maxAutoReworkRounds);}
