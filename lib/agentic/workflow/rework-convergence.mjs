import {createHash} from 'node:crypto';

const unique = items=>[...new Set(items.filter(Boolean))].sort();
const paths = text=>unique(text.match(/[\p{L}\d_./-]+\.(?:cs|mjs|js|ts|json|png|shader|asmdef)\b/giu) || []);

function isBlockingIssueEntry(issue) {
  return Boolean(
    issue && (
      issue.severity === 'blocking'
      || issue.severity === 'critical'
      || issue.originalSeverity === 'blocking'
    ),
  );
}

export function collectUniqueReviewBlockers(review) {
  const seatIssues = (review.seats || []).flatMap(seat => seat?.issues || []);
  const all = [
    ...(review.blockingCodeDefects || []),
    ...(review.blockingContractConflicts || []),
    ...(review.blockingVerificationGaps || []),
    ...(review.blockingEnvironmentFaults || []),
    ...(review.blockingTriageIssues || []),
    ...(review.issues || []).filter(isBlockingIssueEntry),
    ...seatIssues.filter(isBlockingIssueEntry),
  ];
  const unique = [];
  const seen = new Set();
  for (const issue of all) {
    const key = `${issue.title || ''}|${issue.target || ''}|${issue.detail || issue.symptom || ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(issue);
  }
  return unique;
}

function verificationSignals(state) {
  const result=state.brownfield.independentTest;
  const ids = (result?.candidate || result?.cases || []).filter(c => c.passed === false).map(c => c.id || c.name);
  if (ids.length) return ids;
  return (state.mcpVerification?.results || []).filter(r => !r.ok).map(r => [r.id, r.summary].join(' '));
}

const digest = value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
function clean(message) {
  return String(message || '').split('\n')[0].replace(/\b[0-9a-f]{8,64}\b|\d+(?:\.\d+)?ms/giu,'').trim().slice(0,360);
}

// Keep parameterized NUnit names intact, including colons in argument strings.
export function failedCaseFrames(log) {
  const matches=[...log.matchAll(/(?:^|[ \t])-[ \t]+FAIL[ \t]+([^:(\r\n]+(?:\([^\r\n]*?\))?)[ \t]*:/gmu)];
  return matches.map((m,i)=>({name:m[1].trim(),text:log.slice(m.index,matches[i+1]?.index || log.length)}));
}

function collectSignals(log,failedNodeId,visualQa,review) {
  const tests=failedCaseFrames(log).map(row=>row.name);
  for (const match of log.matchAll(/^[ \t]*FAIL[ \t]+([^:\r\n]+)/gmu)) tests.push(match[1].trim());
  for (const match of log.matchAll(/^\s*not ok \d+ - ([^\r\n]+)/gmu)) tests.push(match[1].trim());
  // Node 24's spec reporter adds a variable duration after each failed test.
  for (const match of log.matchAll(/✖[ \t]+([^\r\n]+?)[ \t]+\(\d+(?:\.\d+)?ms\)\s*$/gmu)) {
    tests.push(match[1].trim());
  }
  const compiler = [...log.matchAll(/([\w./-]+\.cs)(?:\(\d+,\d+\)|:\d+)?\s*:?\s*error (CS\d+)/giu)]
    .map(m=>m[1].replace(/^.*\/(Assets\/)/u,'$1')+' '+m[2]);
  const drift = paths(log.match(/Protected baseline drift [^\n]+/iu)?.[0] || '');
  const defects = paths([...(visualQa?.blockingIssues || []),log].join('\n')).filter(p=>/\.png$/iu.test(p));
  const findings = failedNodeId==='review' ? collectUniqueReviewBlockers(review || {}).map(issue=>
    [issue.evidence?.path || issue.target,issue.key || issue.title].filter(Boolean).join(' ')) : [];
  return unique([...tests,...compiler,...drift,...defects,...findings]);
}

// A candidate identifies evidence, never a defect. A+B and A+C share the same A counter.
function signalSource(state,node) {
  const bf=state.brownfield || {};
  const raw=bf.testResult;
  const current=raw && (!raw.commitSha || raw.commitSha===bf.headCommitSha);
  const fromTests=['coding','api_test'].includes(node) && current && raw.ok!==true;
  const extra=node==='api_test' && current && raw.ok ? verificationSignals(state) : [];
  return {test:fromTests ? raw : {},extra,scope:fromTests ? 'repository' : node};
}

export function failureUnits(state,node,message) {
  const {test,extra,scope}=signalSource(state,node);
  const output=[test.stderr,test.stdout,test.diagnostics].filter(Boolean).join('\n');
  const log=[output,message].filter(Boolean).join('\n').replaceAll('\\','/');
  const visual=state.visualQa?.candidateCommit===state.brownfield?.headCommitSha ? state.visualQa : null;
  const signals=collectSignals(log,node,visual,state.review);
  const uniqueSignals=unique([...signals,...extra]);
  if (!uniqueSignals.length) uniqueSignals.push(clean(message || output));
  return uniqueSignals.map(label=>({key:digest([scope,label]),label:label.slice(0,400)}));
}

export function failureGroup(units) { return units.length===1 ? units[0].key : digest(units.map(u=>u.key)); }

export function recurringFault(units,history=[]) {
  const counts=new Map();
  for(const row of history) {
    if(row.action==='hold') continue;
    for(const key of row.faultKeys || [row.key]) counts.set(key,(counts.get(key)||0)+1);
  }
  return units.map(u=>({...u,occurrence:(counts.get(u.key)||0)+1})).sort((a,b)=>b.occurrence-a.occurrence)[0];
}

export function computeFailureSignature({failedNodeId,error,testResult,visualQa,review}) {
  return failureGroup(failureUnits({brownfield:{testResult,headCommitSha:testResult?.commitSha},visualQa,review},failedNodeId,error?.message));
}

function attempted(state,bf,previous) {
  const files=unique([...(previous?.files || []),...(bf.filesModified || bf.diff?.changedFiles || [])]);
  const assignments=state.recoveryLog?.findLast(row=>row.assignments)?.assignments || [];
  const tasks=unique([...(previous?.tasks || []),...assignments.map(t=>t.id)]);
  return {files,tasks};
}

function mostRepeated(units,seen) {
  return units.map(u=>u.key).sort((a,b)=>(seen[b]?.repeatCount??-1)-(seen[a]?.repeatCount??-1))[0];
}

function updateFailureHistory(history,units,entry) {
  for (const unit of units) {
    const old=history.seen[unit.key];
    history.seen[unit.key]={...entry,signature:unit.key,label:unit.label,repeatCount:old ? old.repeatCount+1 : 0};
  }
  history.current=history.seen[entry.signature];
}

export function convergenceFeedback(ctx,failedNodeId,error,target='coding') {
  if (target!=='coding') return '';
  const {state}=ctx;
  const bf=state.brownfield || {};
  const units=failureUnits(state,failedNodeId,error?.message);
  const history=state.reworkConvergence ??= {seen:{}};
  const signature=mostRepeated(units,history.seen);
  const previous=history.seen[signature];
  const {files,tasks}=attempted(state,bf,previous);
  const targets=paths(units.map(u=>u.label).join('\n'));
  const drift=/Protected baseline drift/iu.test(error?.message || '');
  const repeatCount=previous ? previous.repeatCount+1 : 0;
  const narrowedTasks=(state.taskPlan?.tasks || []).filter(t=>t.writePaths?.some(p=>targets.includes(p))).map(t=>t.id);
  const entry={signature,repeatCount,files,tasks,targets,narrowedTasks,drift,head:bf.headCommitSha};
  updateFailureHistory(history,units,entry);
  ctx.tracer?.log?.('coding','info','rework_convergence',JSON.stringify({signature,repeatCount,narrowedTasks}));
  if (!repeatCount) return '';
  return '\n【重复失败收敛提示】'+JSON.stringify({...entry,files:files.slice(0,24)})+
    '\n上轮修改未解决问题。先定位根因，优先核查 targets 对应责任任务，避免重复相同补丁。受保护文件由宿主恢复。';
}

export function narrowRepeatedTasks(tasks,state={}) {
  const entry=state.reworkConvergence?.current;
  if (!entry?.repeatCount || entry.head!==state.brownfield?.headCommitSha) return tasks;
  const selected=tasks.filter(t=>entry.narrowedTasks.includes(t.id));
  if (!selected.length || !entry.targets.every(file=>selected.some(t=>t.writePaths.includes(file)))) return tasks;
  return selected;
}
