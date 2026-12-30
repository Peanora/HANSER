import { redactSensitiveText } from '../memory/bot-markdown-codec.mjs';
import { DIAGNOSTIC_DISCLAIMER } from './diagnostic-sandbox.mjs';

const fields=['stdout','stderr','diagnostics','feedback'];
const options=['name','field','offset','limit','tail','text'];
const maxPage=1400;
const maxInput=128*1024;

// Search and page the sanitized text. Cutting first can disclose a suffix of a
// secret, or turn search into an oracle for material that was never visible.
export function cleanLog(raw){
  if(typeof raw!=='string' || raw.length>maxInput) return '';
  const text=raw.toWellFormed().replace(/\p{Cc}/gu,c=>'\n\t\r'.includes(c)?c:' ');
  return redactSensitiveText(text)
    .replace(/-----BEGIN [^\n]*PRIVATE KEY-----[\s\S]*/giu,'[redacted]')
    .replace(/(?:bearer\s+|(?:token|secret|password|passwd|api[-_]?key|authorization|cookie|private[-_]?key)["']?\s*[:=]\s*|sk-|gh[pousr]_)[^\r\n]*/giu,'[redacted]')
    .replace(/(?:\w{2,16}:\/\/|[A-Z]:[\\/]|\\\\|(?:^|[\s("'=])\/(?:home|Users|var|opt|root|tmp|mnt|private)\/)[^\r\n]*/gimu,'[redacted]');
}

function binding(row,sha,head,commit){
  if(!row) return 'missing';
  if(!head || !sha || !commit) return 'unbound';
  if(sha!==head || head!==commit) return 'stale';
  return 'current';
}

function testStatus(bf,commit){
  const row=bf?.testResult;
  const status=binding(row,row?.commitSha,bf?.headCommitSha,commit);
  if(status!=='current') return status;
  if(row.worktreeDirty || row.actualExecuted===false || row.errorCode==='worktree_head_changed_during_test') return 'invalid';
  return 'current';
}

export function diagnosticTestSummary(bf,commit){
  const status=testStatus(bf,commit);
  if(status!=='current') return {testStatus:status,testResult:null};
  const {ok,exitCode,timedOut,stdout,stderr,diagnostics}=bf.testResult;
  return {testStatus:status,testResult:{
    ok,exitCode,timedOut,
    stdout:cleanLog(stdout).slice(0,1800),
    stderr:cleanLog(stderr).slice(0,1800),
    diagnostics:cleanLog(diagnostics).slice(0,1200),
  }};
}

function validRequest(call){
  const {field='stderr',offset=0,limit=maxPage}=call;
  if(!fields.includes(field) || !Object.keys(call).every(k=>options.includes(k))) return false;
  if(!Number.isSafeInteger(offset) || offset<0 || !Number.isSafeInteger(limit) || limit<1) return false;
  return validMode(call,offset,limit);
}

function validMode({tail=false,text},offset,limit){
  if(typeof tail!=='boolean' || (tail && (offset || text!==undefined))) return false;
  return text===undefined || (typeof text==='string' && text.length>0 && text.length<=Math.min(200,limit));
}

function pageOf(log,{offset=0,limit=maxPage,tail,text}){
  const size=Math.min(limit,maxPage);
  let start=tail?Math.max(0,log.length-size):Math.min(offset,log.length);
  if(text){
    const at=log.indexOf(text,start);
    if(at<0) return {status:'not_found'};
    start=Math.max(start,at-Math.min(240,size-text.length));
  }
  const page=log.slice(start,start+size);
  const end=start+page.length;
  return {offset:start,total:log.length,nextOffset:end<log.length?end:null,text:page};
}

// Only already-retained, version-bound fields. A pending repair is context,
// never an implicit substitute for invalidated test output.
export function readTestLog(state,commit,call){
  if(!validRequest(call)) return {...DIAGNOSTIC_DISCLAIMER,status:'denied'};
  const {brownfield:bf,pendingRecovery}=state;
  const {field='stderr'}=call;
  const status=field==='feedback'
    ? binding(pendingRecovery,pendingRecovery?.head,bf?.headCommitSha,commit)
    : testStatus(bf,commit);
  const result={...DIAGNOSTIC_DISCLAIMER,field,status};
  if(status!=='current') return result;
  const raw=field==='feedback'?pendingRecovery.feedback:bf.testResult[field];
  if(typeof raw!=='string' || !raw) return {...result,status:'empty'};
  if(raw.length>maxInput) return {...result,status:'too_large'};
  return {...result,commit,...pageOf(cleanLog(raw),call)};
}
