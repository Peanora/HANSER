import { structuredPatch } from 'diff';

function exactPatch(path,before,after) {
  const report=structuredPatch('a/'+path,'b/'+path,before,after,'','',{context:0,timeout:750});
  // Keep both complete sides on a pathological diff. No truncated evidence.
  if (report) return report.hunks;
  const lines=body=>body.match(/[^\n]*\n|[^\n]+$/gu)?.map(line=>line.replace(/\n$/u,'')) || [];
  const left=lines(before),right=lines(after);
  return [{oldStart:1,newStart:1,oldLines:left.length,newLines:right.length,
    lines:[...left.map(l=>'-'+l),...right.map(l=>'+'+l)]}];
}

export function buildFileDiff(path,oldContent,content) {
  const after=(content ?? '').split('\n');
  const hunks=exactPatch(path,oldContent ?? '',content ?? '');
  const patch=['--- '+(oldContent===undefined?'/dev/null':'a/'+path),'+++ '+(content===undefined?'/dev/null':'b/'+path)];
  const ranges=[];
  let added=0,removed=0;
  for (const h of hunks) {
    patch.push('@@ -'+h.oldStart+','+h.oldLines+' +'+h.newStart+','+h.newLines+' @@');
    for (const line of h.lines) patch.push(line);
    const first=Math.max(1,Math.min(h.newStart,after.length));
    ranges.push([first,Math.max(first,h.newStart+h.newLines-1)]);
    added+=h.newLines;
    removed+=h.oldLines;
  }
  if (!ranges.length) ranges.push([1,after.length]);
  return {after,ranges,change:{path,startLine:ranges[0][0],endLine:ranges.at(-1)[1],added,removed,
    patch:patch.join('\n'),deleted:content===undefined}};
}

// Lex only block boundaries. Unknown syntax, unbalanced braces and raw strings
// fall back to the complete file. The diff always contains every modified line.
function bracePairs(content) {
  if (/"""/u.test(content)) return null;
  const stripped=content.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|@"(?:""|[^"])*"|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/gu,
    m=>m.replace(/[^\n]/gu,' '));
  const lines=stripped.split('\n'),stack=[],pairs=[];
  for (const [i,line] of lines.entries()) {
    for (const token of line.match(/[{}]/gu) || []) {
      if (token==='{') stack.push(i);
      else {
        if (!stack.length) return null;
        pairs.push([stack.pop(),i]);
      }
    }
  }
  return stack.length ? null : {lines,pairs};
}

function declaration(lines,index) {
  let start=index;
  const prefix=lines[index].split('{')[0].trim();
  if (!prefix) start--;
  while (start>0 && !/[;{}]/u.test(lines[start-1]) && lines[start-1].trim()) start--;
  const header=lines.slice(Math.max(0,start),index+1).join(' ').split('{')[0].trim();
  if (!/\)\s*(?:where\s+.+)?$/u.test(header) ||
      /^(?:if|for|foreach|while|switch|using|catch|lock|else)\b/u.test(header)) return null;
  return Math.max(1,start+1);
}

export function csharpFunctions(content) {
  const parsed=bracePairs(content);
  if (!parsed) return null;
  const {lines,pairs}=parsed,methods=[];
  for (const [first,last] of pairs) {
    const start=declaration(lines,first);
    if (start) methods.push({loc:{start:{line:start},end:{line:last+1}}});
  }
  return methods;
}
