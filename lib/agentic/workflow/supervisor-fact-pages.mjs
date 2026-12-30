import { randomUUID } from 'node:crypto';
import { resolveAuthoritativeFacts } from './supervisor-context.mjs';

const maxChars = 3200;
const fields = ['kinds', 'ids', 'reqIds', 'taskIds', 'failureTerms', 'files', 'tests', 'testIds'];
function queryOptions(call, commit) {
  const query = { commit, requireCommitMatch:call.requireCommitMatch === true, failure:call.failure };
  for (const name of fields) {
    if (Array.isArray(call[name])) query[name] = call[name];
  }
  for (const name of ['taskId','search']) if (typeof call[name] === 'string') query[name] = call[name];
  query.limit = Number.isSafeInteger(call.limit) && call.limit > 0 ? Math.min(200,call.limit) : 16;
  return query;
}

function indexItem(fact) {
  const p = fact.payload || {};
  return {
    kind:fact.kind, factId:fact.factId, versionHash:fact.versionHash,
    title:String(p.title || p.scenario || p.summary || p.requirement || '').slice(0,80),
  };
}

// Split just the JSON of a single oversized record. Fragments are navigation
// material, never accepted as observed full facts.
function fragmentPage(envelope, row, offset) {
  const raw = JSON.stringify(row);
  const fragment = {factId:row.factId, offset, length:raw.length, text:''};
  const output = {...envelope,fragment};
  let lo = 0, hi = Math.min(raw.length-offset,maxChars);
  while (lo < hi) {
    const mid = Math.ceil((hi+lo)/2);
    fragment.text = raw.slice(offset,offset+mid);
    if (JSON.stringify(output).length<=maxChars) lo=mid;
    else hi=mid-1;
  }
  if (!lo) throw Error('单条事实的编号或版本信息过长');
  fragment.text=raw.slice(offset,offset+lo);
  return output;
}

function buildPage(current, nextCursor) {
  const {snapshot, index, offset, part, pageSize} = current;
  const rows = [];
  const result = {
    status:'grounded', runId:snapshot.runId, commit:snapshot.commit, total:snapshot.facts.length,
    nextCursor, ...(index ? {index:rows} : {facts:rows}),
  };
  for (const fact of snapshot.facts.slice(offset,offset+pageSize)) {
    rows.push(fact);
    if (JSON.stringify(result).length<=maxChars) continue;
    rows.pop();
    break;
  }
  if (rows.length) return {value:result,offset:offset+rows.length,part:0};
  const value=fragmentPage(result,snapshot.facts[offset],part);
  const next=part+value.fragment.text.length;
  return next===value.fragment.length ? {value,offset:offset+1,part:0} : {value,offset,part:next};
}

function beginQuery(ctx, revision, call) {
  const query = queryOptions(call,revision.commit);
  const index = call.mode==='index';
  // Explicit limits bound the requested set. A bare lookup can walk the
  // complete matching ledger, even when its first page has only 16 entries.
  const resolved = resolveAuthoritativeFacts(ctx,{...query,allMatches:call.limit==null});
  const facts = index ? resolved.facts.map(indexItem) : resolved.facts;
  return {index,pageSize:query.limit,offset:0,part:0,snapshot:{
    runId:resolved.runId,commit:resolved.commit,facts,
  }};
}

// Cursors belong to one invocation and one immutable view. Neither the model
// nor a different invocation may supply an alternative ledger or commit.
export function createFactReader(ctx,revision) {
  const pages = new Map();
  const startHead=ctx.state.brownfield?.headCommitSha;
  return call=>{
    const current = call.cursor == null ? beginQuery(ctx,revision,call) : pages.get(call.cursor);
    if (!current || ctx.state.brownfield?.headCommitSha!==startHead ||
        current.snapshot.commit!==(revision.commit ?? startHead ?? ctx.graph?.sourceCommit ?? null)) {
      return {status:'missing_evidence',facts:[],reason:'游标已过期，请重新按条件查询。'};
    }
    if (!current.snapshot.facts.length) {
      return {status:'missing_evidence',runId:current.snapshot.runId,commit:current.snapshot.commit,facts:[],
        reason:'未找到匹配当前运行、任务和版本的事实。'};
    }
    const token=randomUUID();
    const {value,offset,part}=buildPage(current,token);
    if (offset<current.snapshot.facts.length) pages.set(token,{...current,offset,part});
    else value.nextCursor=null;
    return value;
  };
}
