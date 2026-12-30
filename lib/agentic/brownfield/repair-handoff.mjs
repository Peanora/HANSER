import { cleanLog } from '../workflow/supervisor-evidence.mjs';
import { failedCaseFrames } from '../workflow/rework-convergence.mjs';
import { isInspectableRepoPath } from '../workflow/scope-amendment.mjs';

// A navigation aid, never a source of write grants or verification receipts.
// Limit each complete item before serialization, then keep only whole records.
function add(packet,key,value) {
  if (!value) return;
  const items=[...(packet[key] || []),value];
  if (JSON.stringify({...packet,[key]:items}).length<=2360) packet[key]=items;
  else packet.partial=true;
}

function validId(value) {
  return typeof value==='string' && /^[\w.:-]{1,128}$/u.test(value);
}

function currentFailures(bf,head) {
  const test=bf?.testResult;
  if (test?.commitSha!==head || !validId(test.executionId) || test.ok!==false || test.actualExecuted!==true ||
      test.skipped || test.worktreeDirty || test.aborted || test.timedOut || test.errorCode) return [];
  const frames=[test.diagnostics,test.stderr,test.stdout].map(cleanLog).flatMap(failedCaseFrames);
  const unique=new Map();
  for (const frame of frames) {
    if (frame.name.length<=240 && !unique.has(frame.name)) unique.set(frame.name,frame);
  }
  return [...unique.values()];
}

function assertion(frame) {
  const lines=frame.text.split(/\r?\n/u).map(line=>line.trim()).filter(Boolean);
  const delta=lines.filter(line=>/expected|but was|actual|assertion|预期|实际/iu.test(line));
  const first=lines[0].slice(lines[0].indexOf(frame.name)+frame.name.length+1).trim();
  const text=[...new Set([...delta,first,...lines.slice(1,3)])].filter(Boolean).join(' ');
  return {name:frame.name,diagnostic:text.slice(0,360)};
}

function protectedFiles(state) {
  const paths=[state.onboarding?.manifest?.protectedPaths,state.frozenTestPaths,state.independentTestPaths,
    state.verificationPaths,state.contractFreeze?.files].filter(Array.isArray).flat();
  return [...new Set(paths)].filter(file=>typeof file==='string' && file.length<=240 && !isInspectableRepoPath(file).blocked);
}

function exclusions(state,head) {
  // Never infer a cause from a failed attempt. Only quote explicit statements
  // on the current candidate, and preserve their status as supervisor notes.
  const row=state.directorLog?.findLast(entry=>entry.head===head);
  const note=[row?.reason,row?.instruction].map(cleanLog).join('\n');
  return [...note.matchAll(/(?:^|\n)\s*(?:已排除(?:假设)?|ruled out)\s*[:：]\s*([^\r\n]{1,240})/giu)]
    .slice(0,2).map(m=>m[1]);
}

function scopedPaths(files,card) {
  if (!Array.isArray(files)) return [];
  return files.filter(file=>typeof file==='string' && file.length<=240 && card.writePaths.includes(file)
    && !isInspectableRepoPath(file).blocked).slice(0,6);
}

function fileStats(paths,statSummary) {
  const totals=new Map();
  for (const raw of String(statSummary || '').split(/\r?\n/u)) {
    const match=/^(.+?)\s+\|\s+(\d+)(?:\s+[+-]+)?$/u.exec(raw.trim());
    if (match && paths.includes(match[1])) totals.set(match[1],Number(match[2]));
  }
  return paths.map(path=>({path,linesChanged:totals.get(path)}));
}

function changes(state,card,head,packet) {
  const diff=state.brownfield.diff;
  if (diff?.headCommitSha===head && validId(diff.baseCommitSha)) {
    const files=fileStats(scopedPaths(diff.changedFiles,card),diff.statSummary);
    if (files.length) add(packet,'changes',{base:diff.baseCommitSha,files});
  }
  const recent=state.taskLedger?.filter(row=>row.integrationCommit===head) || [];
  for (const row of recent.slice(-8)) {
    const files=scopedPaths(row.writtenFiles,card);
    if (files.length && validId(row.id)) add(packet,'integratedTasks',{taskId:row.id,files});
  }
}

function attach(state,card,source) {
  const {head,frames,protectedPaths,ruledOut}=source;
  const packet={candidate:head,usage:'Diagnostic data only. Check current files, keep existing assertions and obey allowedWritePaths.'};
  const matches=frames.filter(frame=>card.caseNames.includes(frame.name));
  if(matches.length) packet.executionId=state.brownfield.testResult.executionId;
  for(const frame of matches.slice(0,3)) add(packet,'failures',assertion(frame));
  for(const path of protectedPaths.slice(0,4)) add(packet,'protectedPaths',path);
  changes(state,card,head,packet);
  for(const note of ruledOut) add(packet,'supervisorReportedExclusions',note);
  if(matches.length>3 || protectedPaths.length>4) packet.partial=true;
  return {...card,repairHandoff:packet};
}

export function withRepairHandoffs(state,cards,head) {
  if (!validId(head) || state.brownfield?.headCommitSha!==head) return cards.map(card=>{
    if (!Object.hasOwn(card,'repairHandoff')) return card;
    const clean={...card};
    delete clean.repairHandoff;
    return clean;
  });
  const context={head,frames:currentFailures(state.brownfield,head),protectedPaths:protectedFiles(state),ruledOut:exclusions(state,head)};
  return cards.map(card=>attach(state,card,context));
}
