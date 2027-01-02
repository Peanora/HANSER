// Local packing profile for managed large-context models, not a claim about the provider's total window.
// Keep generous room for CLI overhead, follow-up file reads, and the final JSON answer.
const LARGE_CONTEXT_MIN_TOKENS = 256_000;
const VERIFIED_MANAGED_CONTEXT_WINDOWS = new Map([
  ['cli-agy:gemini-4-neon-medium', 256_000],
]);
const managedLargeContext = Object.freeze({maxMessageTokens:64_000,maxShardTokens:54_000,maxFilesPerShard:24});
const nativeWindow = Object.freeze({maxMessageTokens:160_000,maxShardTokens:120_000,maxFilesPerShard:128});

function isFrozenPanel({reviewScope,reviewRevision,repositoryProfile,candidateCommit}) {
  return repositoryProfile?.engine==='unity' && !repositoryProfile.minimalPrototype &&
    reviewScope?.mode==='full' && reviewScope.riskRouted===true && !reviewScope.focused &&
    reviewRevision?.repoPath && candidateCommit && reviewRevision.commit===candidateCommit &&
    reviewScope.candidateCommit===candidateCommit;
}

function hasVerifiedLargeWindow(binding,llm) {
  const declared=[binding?.contextWindow,llm?.contextWindow].filter(size=>size!=null);
  if (declared.some(size=>!Number.isSafeInteger(size) || size<LARGE_CONTEXT_MIN_TOKENS)) return false;
  if (declared.length>0) return true;
  const key=`${binding.targetId}:${binding.model}`;
  return (VERIFIED_MANAGED_CONTEXT_WINDOWS.get(key) ?? 0)>=LARGE_CONTEXT_MIN_TOKENS;
}

function managedLargeContextBinding(llm,binding) {
  if (!binding?.targetId || binding.executor!=='managed') return false;
  if (!binding.model || llm?.model!==binding.model) return false;
  if (llm.targetId && llm.targetId!==binding.targetId) return false;
  // Respect any explicitly declared smaller context window on either binding or llm.
  return hasVerifiedLargeWindow(binding,llm);
}

export function reviewWindow(params,binding) {
  const {maxMessageTokens,llm}=params;
  if (Number.isInteger(maxMessageTokens) && maxMessageTokens>0) return {maxMessageTokens};
  if (llm?.nativeAgent) return nativeWindow;
  return isFrozenPanel(params) && managedLargeContextBinding(llm,binding) ? managedLargeContext : {};
}

function compactMcp(mcp) {
  if (mcp?.ok!==true || mcp.skipped || mcp.failedCount!==0 || !mcp.executed || mcp.executed!==mcp.passedCount) return mcp;
  const {results}=mcp;
  if (!Array.isArray(results) || results.length!==mcp.executed || !results.every(r=>r?.ok===true && !r.skipped)) return mcp;
  return {...mcp,results:results.map(row=>{
    const item={...row};
    delete item.summary;
    return item;
  })};
}

function criterionStatus(row,contract) {
  if (!row?.id || !['pass','structural_pass','verified'].includes(row.status)) return row;
  const matches=contract.filter(item=>item?.id===row.id);
  if (matches.length!==1) return row;
  const copy={...row};
  for (const key of ['domain','outcome']) {
    if (typeof row[key]==='string' && row[key]===matches[0][key]) delete copy[key];
  }
  return copy;
}

function compactExperience(evidence,contract) {
  if (!Array.isArray(contract?.criteria) || !Array.isArray(evidence?.criteria)) return evidence;
  return {...evidence,criteria:evidence.criteria.map(row=>criterionStatus(row,contract.criteria))};
}

// Every shard is independent. Keep the actual contract, test failures,
// disputed outcomes, unverified items and candidate binding in every request.
export function routedUnityExecution(full,isFollowup) {
  if (!isFollowup) return full;
  const summary={...full,experienceEvidence:compactExperience(full.experienceEvidence,full.experienceContract)};
  if (full.allPassed===true) summary.mcpVerification=compactMcp(full.mcpVerification);
  return JSON.stringify(summary).length < JSON.stringify(full).length ? summary : full;
}
