import { includeSource } from '../../runtime/git-snapshot.mjs';
import { DIAGNOSTIC_DISCLAIMER } from './diagnostic-sandbox.mjs';
import { cleanLog, diagnosticTestSummary } from './supervisor-evidence.mjs';
import { resolveDomainPacks } from './domain-packs/registry.mjs';

const summary=(text,max)=>cleanLog(text).slice(0,max);
function accessible(path) {
  try { return includeSource(path); } catch { return false; }
}

// Keep complete entries. Log excerpts, task associations and source locations
// are hints for investigation, never a pass receipt or a write grant.
function append(info,key,value) {
  if (!value) return;
  const rows=[...(info[key] || []),value];
  if (JSON.stringify({...info,[key]:rows}).length<=3140) info[key]=rows;
  else info.partial=true;
}

function linkedPaths(state,changed,log) {
  const tasks=state.taskPlan?.tasks || [];
  const files=new Set([...changed,...tasks.flatMap(t=>t.writePaths || [])]);
  const links=[];
  for(const file of files) {
    if(!accessible(file)) continue;
    const index=log.indexOf(file);
    if(index<0) continue;
    const suffix=log.slice(index+file.length,index+file.length+30);
    const line=Number(suffix.match(/^(?::(?:line\s*)?|\()(\d+)/iu)?.[1]) || null;
    const owners=tasks.filter(t=>t.writePaths?.includes(file)).map(t=>t.id).slice(0,3);
    links.push({file,line,owners});
    if(links.length===4) break;
  }
  return links;
}

async function addSources(info,links,snapshot,signal) {
  if (!links.length) return;
  const targets=new Map(links.filter(x=>x.line).map(link=>[link.file,link.line]));
  if (!targets.size) return;
  try {
    const files=await snapshot(file=>targets.has(file));
    for(const [file,bytes] of files) {
      if (bytes.includes(0)) continue;
      const line=targets.get(file);
      const from=Math.max(1,line-1);
      const text=bytes.toString('utf8').split(/\r?\n/u).slice(from-1,line+1).join('\n');
      if (text) append(info,'sourceHints',{file,from,text:summary(text,340)});
    }
  } catch {
    signal.throwIfAborted();
    info.partial=true;
  }
}

function testClues(bf,revision) {
  const {testStatus,testResult}=diagnosticTestSummary(bf,revision.commit);
  if (!testResult) return {testStatus,testResult:null};
  const {ok,exitCode,timedOut,diagnostics,stderr,stdout}=testResult;
  return {testStatus,testResult:{ok,exitCode,timedOut,
    diagnostics:diagnostics.slice(0,480),stderr:stderr.slice(0,320),stdout:stdout.slice(0,240)}};
}

function addSummary(info,key,raw,limit) {
  const value=summary(raw,limit);
  if (!value) return;
  if (JSON.stringify({...info,[key]:value}).length<=3140) info[key]=value;
  else info.partial=true;
}

function addOtherEvidence(info,state,bf,commit) {
  if (state.review?.candidateCommit===commit) addSummary(info,'reviewSummary',state.review.summary,420);
  if (state.browserProof?.commit===commit) {
    for(const problem of (state.browserProof.failures || []).slice(0,3)) {
      append(info,'browserProofFailures',summary(JSON.stringify(problem),240));
    }
  }
  if (bf.supplementTest?.head===commit && !bf.supplementTest.ok) {
    addSummary(info,'supplementFailure',bf.supplementTest.candidateOutput,320);
  }
  addCurrentScope(info,state);
}

function addCurrentScope(info,state) {
  for (const {taskId,approved,approvedPaths} of (state.scopeAmendments || []).slice(-6)) {
    // Scope decisions belong to the run. Only project paths still assigned to this task.
    const task=state.taskPlan?.tasks?.find(t=>t.id===taskId);
    if (!task) continue;
    const paths=(approvedPaths || []).filter(file=>accessible(file) && task.approvedAmendmentPaths?.includes(file));
    append(info,'scopeAmendments',{taskId,approved,paths});
  }
}

async function addLogClues(info,ctx,changed,snapshot) {
  const {diagnostics,stderr,stdout}=ctx.state.brownfield.testResult;
  const log=[diagnostics,stderr,stdout].map(cleanLog).join('\n').replaceAll('\\','/');
  const clues=log.split(/\r?\n/u).filter(line=>/FAIL |not ok |expected|but was|actual:|error CS/iu.test(line));
  for (const line of clues.slice(0,3)) append(info,'failures',line.trim().slice(0,230));
  const links=linkedPaths(ctx.state,changed,log);
  for (const row of links) append(info,'locations',row);
  if(snapshot) await addSources(info,links,snapshot,ctx.ac.signal);
}

export async function failureSnapshot(ctx,revision,snapshot) {
  const state=ctx.state;
  const bf=state.brownfield || {};
  const current=revision.commit && revision.commit===bf.headCommitSha;
  const changed=current && (!bf.diff?.headCommitSha || bf.diff.headCommitSha===revision.commit)
    ? (bf.diff?.changedFiles || []).filter(accessible) : [];
  const info={...DIAGNOSTIC_DISCLAIMER,commit:revision.commit,
    activeDomainPacks:resolveDomainPacks({state,files:changed}).map(p=>p.id),
    ...testClues(bf,revision), changedFiles:[],changedCount:changed.length};
  if (!current) return info;
  if (info.testStatus==='current' && bf.testResult.ok===false) {
    await addLogClues(info,ctx,changed,revision.repoPath ? snapshot : null);
  }
  addOtherEvidence(info,state,bf,revision.commit);
  for (const file of changed.slice(0,24)) append(info,'changedFiles',file);
  if (info.changedFiles.length<changed.length) info.partial=true;
  return info;
}
