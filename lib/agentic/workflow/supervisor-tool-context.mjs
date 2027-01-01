import { randomUUID } from 'node:crypto';

const maxResultChars=3200;
const archivedKinds=new Set(['read','test_log','search','compare_source','list','inspect_failure','query_facts','recall_observation']);

// Never cut serialized JSON. The model can ask for narrower file/log ranges.
// Fact pages and failure snapshots are bounded by their own renderers.
export function toolText(value) {
  const text=JSON.stringify(value);
  if (text.length<=maxResultChars) return text;
  const page={truncated:true,originalChars:text.length,preview:''};
  let end=3000;
  do {
    page.preview=text.slice(0,end);
    end=Math.floor(end*0.9);
  } while (JSON.stringify(page).length>maxResultChars);
  return JSON.stringify(page);
}

function folded(result,handle,commit) {
  const {name,file,line,field,offset}=result.call;
  return {call:{name,file,line,field,offset},handle,commit,folded:true};
}

export function createToolHistory(ctx,revision) {
  const cache=new Map();
  const initialHead=ctx.state.brownfield?.headCommitSha;
  const commit=revision.commit;
  function recall({handle}) {
    const text=cache.get(handle)?.text;
    if (!text || ctx.state.brownfield?.headCommitSha!==initialHead || revision.commit!==commit) {
      return {status:'missing_evidence',reason:'查证快照已失效。'};
    }
    // Return the exact sanitized observation. Never rerun a tool or read a working tree.
    return JSON.parse(text);
  }
  function archive(row) {
    if (row.folded || !archivedKinds.has(row.call?.name) || !row.result?.result) return row;
    const text=row.result.result;
    if (text.length<512) return row;
    const handle=randomUUID();
    cache.set(handle,{text,key:JSON.stringify(row.call)});
    return folded(row,handle,commit);
  }
  const keyOf=row=>row.folded ? cache.get(row.handle)?.key : JSON.stringify(row.call);
  function advance(previous,results,seen) {
    const rows=[...previous.map(archive),...results];
    const kept=rows.slice(-Math.max(12,results.length));
    const visible=new Set(kept.map(keyOf));
    // While a handle remains visible the model can recall it. Once evicted,
    // permit a fresh read. Never re-enable commands or side effects here.
    for(const row of rows.slice(0,rows.length-kept.length)) {
      const key=keyOf(row);
      if (archivedKinds.has(row.call?.name) && !visible.has(key)) seen.delete(key);
      if (row.folded) cache.delete(row.handle);
    }
    return kept;
  }
  return {recall,advance};
}

// Only pages actually selected for a model message can contribute exact IDs.
// Index entries, continuation fragments and truncated tool output are not evidence.
export function recordDeliveredFacts(memory,commit,observations) {
  const ids=[];
  for (const row of observations) {
    if (row.call?.name!=='query_facts' || !row.result?.result) continue;
    const page=JSON.parse(row.result.result);
    if (page.status==='grounded' && page.commit===commit && Array.isArray(page.facts)) {
      ids.push(...page.facts.map(f=>f.factId).filter(Boolean));
    }
  }
  if (!ids.length) return;
  const previous=memory.observedFactCommit===commit?memory.observedFactIds || []:[];
  memory.observedFactCommit=commit;
  memory.observedFactIds=[...new Set([...previous,...ids])].slice(-64);
}

export function observedIds(memory,commit) {
  return memory?.observedFactCommit===commit ? memory?.observedFactIds || [] : [];
}
