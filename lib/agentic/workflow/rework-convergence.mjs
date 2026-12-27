import {createHash} from 'node:crypto';

const unique = items=>[...new Set(items.filter(Boolean))].sort();
const paths = text=>unique(text.match(/[\w./-]+\.(?:cs|mjs|js|ts|json|png|shader|asmdef)\b/giu) || []);

function failureEvidence({failedNodeId,error,testResult,visualQa,review}) {
  const test = testResult?.ok===false ? testResult : {};
  const log = [error?.message,test.stderr,test.stdout,test.diagnostics].filter(Boolean).join('\n').replaceAll('\\','/');
  const signals = collectSignals(log,failedNodeId,visualQa,review);
  const code = String(test.errorCode || error?.code || '').trim().toLowerCase();
  const fallback = log.split('\n')[0].replace(/\b[0-9a-f]{8,64}\b|\d+(?:\.\d+)?ms/giu,'').trim();
  return {code,signals:signals.length ? signals : [failedNodeId,fallback]};
}

function collectSignals(log,failedNodeId,visualQa,review) {
  const tests = [...log.matchAll(/(?:- FAIL |^not ok \d+ - )([^:\r\n]+)/gmu)].map(m=>m[1].trim());
  // Node 24's spec reporter adds a variable duration after each failed test.
  for (const match of log.matchAll(/✖[ \t]+([^\r\n]+?)[ \t]+\(\d+(?:\.\d+)?ms\)\s*$/gmu)) {
    tests.push(match[1].trim());
  }
  const compiler = [...log.matchAll(/([\w./-]+\.cs)(?:\(\d+,\d+\)|:\d+)?\s*:?\s*error (CS\d+)/giu)]
    .map(m=>m[1].replace(/^.*\/(Assets\/)/u,'$1')+' '+m[2]);
  const drift = paths(log.match(/Protected baseline drift [^\n]+/iu)?.[0] || '');
  const defects = paths([...(visualQa?.blockingIssues || []),log].join('\n')).filter(p=>/\.png$/iu.test(p));
  const findings = failedNodeId==='review' ? (review?.blockingCodeDefects || []).map(i=>i.key || i.target) : [];
  return unique([...tests,...compiler,...drift,...defects,...findings]);
}

export function computeFailureSignature(input) {
  return createHash('sha256').update(JSON.stringify(failureEvidence(input))).digest('hex');
}

function attempted(state,bf,previous) {
  const files=unique([...(previous?.files || []),...(bf.filesModified || bf.diff?.changedFiles || [])]);
  const assignments=state.recoveryLog?.findLast(row=>row.assignments)?.assignments || [];
  const tasks=unique([...(previous?.tasks || []),...assignments.map(t=>t.id)]);
  return {files,tasks};
}

export function convergenceFeedback(ctx,failedNodeId,error,target='coding') {
  if (target!=='coding') return '';
  const {state}=ctx;
  const bf=state.brownfield || {};
  const input={failedNodeId,error,testResult:bf.testResult,visualQa:state.visualQa,review:state.review};
  const signature=computeFailureSignature(input);
  const history=state.reworkConvergence ??= {seen:{}};
  const previous=history.seen[signature];
  const {files,tasks}=attempted(state,bf,previous);
  const targets=paths(failureEvidence(input).signals.join('\n'));
  const drift=/Protected baseline drift/iu.test(error?.message || '');
  const repeatCount=previous ? previous.repeatCount+1 : 0;
  const narrowedTasks=(state.taskPlan?.tasks || []).filter(t=>t.writePaths?.some(p=>targets.includes(p))).map(t=>t.id);
  const entry={signature,repeatCount,files,tasks,targets,narrowedTasks,drift,head:bf.headCommitSha};
  history.current=history.seen[signature]=entry;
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
