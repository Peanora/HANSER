import {isUtf8} from 'node:buffer';
import {readGitSnapshot} from '../../runtime/git-snapshot.mjs';
import {redactSensitiveText} from '../memory/bot-markdown-codec.mjs';
import {DIAGNOSTIC_DISCLAIMER} from './diagnostic-sandbox.mjs';
import {isInspectableRepoPath} from './scope-amendment.mjs';

const privatePath=/(?:^|\/)\.?(?:secrets?|tokens?|passwords?|git-credentials|private[-_]key|service[-_]account)(?:[._/-]|$)/iu;
const sensitiveText=/-----BEGIN [\w ]*PRIVATE KEY-----|(?:password|api[_-]?key|secret|access[_-]?token|authorization|cookie)["']?\s*[:=]\s*["']?\S+/iu;
const fullCommit=value=>typeof value==='string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(value);

function checkBinding(ctx,revision) {
  ctx.ac.signal.throwIfAborted();
  const bf=ctx.state.brownfield;
  if (!fullCommit(ctx.graph?.sourceCommit) || !fullCommit(revision.commit) ||
    revision.commit!==bf?.headCommitSha || !bf.worktreePath || bf.worktreePath!==revision.repoPath) {
    throw Error('缺少匹配的冻结基线或候选版本。');
  }
}

function checkRequest(call) {
  const {file,line}=call;
  if (Object.keys(call).some(key=>!['name','file','line'].includes(key)) ||
      (line!==undefined && (!Number.isSafeInteger(line) || line<1))) throw Error('对照仅接受文件名和起始行。');
  if (typeof file!=='string' || file.length>512 || privatePath.test(file) ||
      isInspectableRepoPath(file).clean!==file) throw Error('文件不可用。');
}

async function readLines(repoPath,commit,signal,file) {
  const snapshot=await readGitSnapshot({repoPath,commit,signal,include:path=>path===file,maxFiles:1,maxBytes:1024*1024});
  // Excluded entries such as symlinks are not proof that the file was deleted.
  const bytes=snapshot.get(file);
  if (!bytes) return null;
  if (bytes.includes(0) || !isUtf8(bytes)) throw Error('需要 UTF-8 文本文件。');
  const text=bytes.toString('utf8');
  if (sensitiveText.test(text) || redactSensitiveText(text)!==text) throw Error('文件不可用。');
  return text ? text.split('\n') : [];
}

function firstDifference(left,right) {
  if (!left || !right) return left===right ? null : 1;
  for (let i=0;i<Math.max(left.length,right.length);i++) {
    if (left[i]!==right[i]) return i+1;
  }
  return null;
}

function excerpt(commit,lines,firstLine) {
  if (!lines) return {commit,status:'not_in_snapshot'};
  const start=firstLine-1;
  const text=lines.slice(start,start+24).join('\n');
  return {commit,status:'present',firstLine,lines:lines.length,text,
    truncated:lines.length>0 && (start>0 || lines.length>start+24)};
}

// The tool transport cuts raw JSON at 3200 characters. Fit escaped text without
// dropping either commit, the truncation flags or the diagnostic disclaimer.
function fitResult(result) {
  const {baseline,candidate}=result;
  for (const part of [baseline,candidate]) {
    if (part.text?.length>1200) {
      part.text=part.text.slice(0,1200);
      part.truncated=true;
    }
  }
  while (JSON.stringify(result).length>3200) {
    const part=(baseline.text?.length || 0)>(candidate.text?.length || 0) ? baseline : candidate;
    part.text=part.text.slice(0,Math.floor(part.text.length*0.8));
    part.truncated=true;
  }
  return result;
}

export async function compareSource(ctx,revision,call) {
  checkRequest(call);
  checkBinding(ctx,revision);
  const {file,line}=call;
  const {repoPath,commit}=revision;
  const source=ctx.graph.sourceCommit;
  const read=sha=>readLines(repoPath,sha,ctx.ac.signal,file);
  const before=await read(source);
  const after=source===commit ? before : await read(commit);
  checkBinding(ctx,revision);
  if (source!==ctx.graph.sourceCommit || (!before && !after)) throw Error('没有可对照的版本。');
  const firstDifferenceLine=firstDifference(before,after);
  const firstLine=line ?? firstDifferenceLine ?? 1;
  return fitResult({...DIAGNOSTIC_DISCLAIMER,file,changed:firstDifferenceLine!==null,firstDifferenceLine,
    baseline:excerpt(source,before,firstLine),candidate:excerpt(commit,after,firstLine)});
}
