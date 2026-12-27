import { runReworkUsage } from '../workflow/repair-budget.mjs';

const phases=['workspacePrepMs','repoVerifyMs','cacheRestoreMs','cacheSaveMs','mcpUnityBootMs','mcpVerifyMs',
  'materializeMs','mcpCacheRestoreMs','visualGateMs','totalApiTestMs'];
const nonnegative=n=>Number.isFinite(n) && n>=0;
const ms=v=>typeof v==='number'?v:Date.parse(v);
const sum=values=>values.reduce((n,v)=>n+v,0);

function union(windows,start,end) {
  const times=windows.map(([a,b])=>[Math.max(start,ms(a)),Math.min(end,ms(b))]).filter(([a,b])=>b>a);
  let covered=0,until=start;
  for (const [a,b] of times.sort((x,y)=>x[0]-y[0])) {
    covered+=Math.max(0,b-Math.max(a,until));
    until=Math.max(until,b);
  }
  return covered;
}

function timingRow(nodes,key) {
  if (!Object.hasOwn(nodes,key)) Object.defineProperty(nodes,key,{enumerable:true,
    value:{attempts:0,finished:0,failed:0,durationMs:0,firstMs:0,retryMs:0}});
  return nodes[key];
}

function addPhases(totals,verification) {
  if (!verification) return;
  for (const name of phases) {
    const duration=verification[name];
    if (verification.verificationReused && ['repoVerifyMs','workspacePrepMs','cacheRestoreMs','cacheSaveMs'].includes(name)) continue;
    if (nonnegative(duration)) totals[name]=(totals[name] || 0)+duration;
  }
}

function attemptStatistics(attempts,currentId,end) {
  const nodes={},windows=[],totals={};
  let unfinishedAttempts=0,nodeMs=0;
  for (const item of attempts) {
    const row=timingRow(nodes,item.nodeId);
    row.attempts++;
    const start=ms(item.startedAt);
    const current=currentId && item.id===currentId;
    const stop=current && !item.finishedAt ? end : ms(item.finishedAt);
    if (!(stop>=start)) {
      unfinishedAttempts++;
      continue;
    }
    const duration=nonnegative(item.durationMs) ? item.durationMs : stop-start;
    if (item.status==='failed') row.failed++;
    if (item.finishedAt) row.finished++;
    row.durationMs+=duration;
    nodeMs+=duration;
    row[item.attemptNo>1?'retryMs':'firstMs']+=duration;
    windows.push([start,stop]);
    addPhases(totals,item.payload?.verification);
  }
  return {nodes,windows,nodeMs,unfinishedAttempts,phases:totals};
}

function modelDurations(receipts,state,start,end) {
  const valid=receipts.map(row=>row.durationMs).filter(nonnegative);
  return {receipts:receipts.length,unknownDurations:receipts.length-valid.length,modelStarts:state.modelStarts ?? null,
    modelServiceMs:valid.length?sum(valid):null,modelWallMs:state.modelWindows?.length?union(state.modelWindows,start,end):null};
}

function reviewCounts(state,attempts) {
  const reviews={full:0,incremental:0,freshSeats:0,inheritedSeats:0,unclassified:0};
  const records=attempts.filter(t=>t.nodeId==='review');
  const scopes=state.reviewHistory?.map(h=>h.reviewScope) ?? records.map(t=>t.payload?.scope);
  for (const scope of scopes) {
    if (!scope) continue;
    if (['full','incremental'].includes(scope.mode)) reviews[scope.mode]++;
    reviews.freshSeats+=scope.freshSeats?.length || 0;
    reviews.inheritedSeats+=scope.inheritedSeats?.length || 0;
  }
  reviews.unclassified=Math.max(0,records.length-reviews.full-reviews.incremental);
  return reviews;
}

function workCounts(state,attempts) {
  const reviews=reviewCounts(state,attempts);
  const dispatches=(state.topologyHistory || []).filter(e=>Array.isArray(e.active) && Array.isArray(e.taskIds));
  const charges=state.repairCharges || [];
  const repairs=Object.fromEntries(['supervisor','milestone','worker'].map(kind=>[kind,charges.filter(c=>c.kind===kind).length]));
  return {reviews,repairs,dispatches:sum(dispatches.map(e=>e.taskIds.length)),
    peakWorkers:Math.max(0,...dispatches.map(e=>e.active.length)),repairCards:(state.taskLedger || []).filter(c=>c.kind==='repair').length};
}

// Wall time ends at delivery, never at a later merge. Unfinished historical
// attempts have no inventable end time and are reported as a separate count.
export function summarizeRunTiming({run,state=run.brownfieldState || {},attempts=[],receipts=state.receipts || [],endedAt,currentAttemptId}) {
  const end=ms(endedAt || run.nodeTraces?.release?.finishedAt || run.deliverySummary?.generatedAt || Date.now());
  const start=ms(run.createdAt);
  const elapsedMs=end>=start ? end-start : null;
  const {windows,...stats}=attemptStatistics(attempts,currentAttemptId,end);
  const waits=(state.waits || []).map(row=>[row.startedAt,row.finishedAt || end]);
  const activeMs=union(windows,start,end);
  const wall=union([...windows,...waits],start,end);
  return {asOf:new Date(end).toISOString(),elapsedMs,activeMs,waitMs:wall-activeMs,
    unattributedMs:elapsedMs==null?null:Math.max(0,elapsedMs-wall),overlapMs:Math.max(0,stats.nodeMs-activeMs),
    repairRounds:runReworkUsage({state,run}),...stats,...workCounts(state,attempts),...modelDurations(receipts,state,start,end)};
}

export function recordWait(state,status) {
  const previous=state.waits?.at(-1);
  const now=new Date().toISOString();
  if (previous && !previous.finishedAt) {
    if (!status || previous.status===status) return;
    previous.finishedAt=now;
  }
  if (['paused','awaiting_human','interrupted_recoverable'].includes(status)) {
    (state.waits ??= []).push({startedAt:now,status});
  }
}

export function captureRunTiming(ctx) {
  const {run,state,store,runId,receipts,currentAttemptId}=ctx;
  const attempts=store?.listNodeAttempts?.(runId) || [];
  return summarizeRunTiming({run,state,attempts,receipts,currentAttemptId,endedAt:new Date().toISOString()});
}

function minutes(value) {
  return nonnegative(value) ? (value/60000).toFixed(2)+' 分钟' : '未记录';
}

export function timingLines(timing) {
  if (!timing) return [];
  const {reviews,repairs}=timing;
  return [
    '### 运行耗时与返工明细','',
    '- 从创建到报告生成共 '+minutes(timing.elapsedMs)+'，去重后的节点执行时间为 '+minutes(timing.activeMs)+'。',
    '- 节点累计 '+minutes(timing.nodeMs)+'，其中并行重叠 '+minutes(timing.overlapMs)+'。已知等待 '+minutes(timing.waitMs)+'，未归因 '+minutes(timing.unattributedMs)+'。',
    '- 缺少结束时间的历史尝试有 '+timing.unfinishedAttempts+' 次，未补算其持续时间。',
    '- 模型服务时间累计 '+minutes(timing.modelServiceMs)+'，并发去重后 '+minutes(timing.modelWallMs)+'，有 '+timing.unknownDurations+' 份回执缺少计时。',
    '- 派工 '+timing.dispatches+' 次，峰值同时在岗 '+timing.peakWorkers+' 人。主管返工 '+repairs.supervisor+' 轮，里程碑就地修复 '+repairs.milestone+' 轮，工作任务重试 '+repairs.worker+' 轮。',
    ...(reviews.unclassified ? ['- 另有 '+reviews.unclassified+' 次审查节点尝试缺少范围记录，未计入席次。'] : []),
    '- 全量审查 '+reviews.full+' 轮，增量审查 '+reviews.incremental+' 轮。实际审查 '+reviews.freshSeats+' 席次，复用 '+reviews.inheritedSeats+' 席次。','',
    '| 节点 | 尝试次数 | 失败次数 | 首轮 | 后续轮次 | 累计 |','| --- | ---: | ---: | ---: | ---: | ---: |',
    ...Object.entries(timing.nodes).map(([id,row])=>'| '+[id,row.attempts,row.failed,minutes(row.firstMs),minutes(row.retryMs),minutes(row.durationMs)].join(' | ')+' |'),'',
  ];
}
