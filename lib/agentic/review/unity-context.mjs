// Local packing profile, not a claim about the provider's context window.
// On the frozen 54-change Neon candidate 64k retained the four-seat coverage
// with 14 first-pass shards. Keep room for CLI overhead, reads and the answer.
const managedNeon = Object.freeze({maxMessageTokens:64_000,maxShardTokens:54_000,maxFilesPerShard:24});
const nativeWindow = Object.freeze({maxMessageTokens:160_000,maxShardTokens:120_000,maxFilesPerShard:128});

function isFrozenPanel({reviewScope,reviewRevision,repositoryProfile,candidateCommit}) {
  return repositoryProfile?.engine==='unity' && !repositoryProfile.minimalPrototype &&
    reviewScope?.mode==='full' && reviewScope.riskRouted===true && !reviewScope.focused &&
    reviewRevision?.repoPath && candidateCommit && reviewRevision.commit===candidateCommit &&
    reviewScope.candidateCommit===candidateCommit;
}

function managedNeonBinding(llm,binding) {
  if (binding?.targetId!=='cli-agy' || binding.executor!=='managed') return false;
  if (binding.model!=='gemini-4-neon-medium' || llm?.model!==binding.model) return false;
  if (llm.targetId && llm.targetId!==binding.targetId) return false;
  // If either the selected or effective model declares a smaller window,
  // respect it. The CLI can add context, and a turn may request more files.
  return [binding.contextWindow,llm.contextWindow].every(size=>
    size==null || (Number.isSafeInteger(size) && size>=256_000));
}

export function reviewWindow(params,binding) {
  const {maxMessageTokens,llm}=params;
  if (Number.isInteger(maxMessageTokens) && maxMessageTokens>0) return {maxMessageTokens};
  if (llm?.nativeAgent) return nativeWindow;
  return isFrozenPanel(params) && managedNeonBinding(llm,binding) ? managedNeon : {};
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
