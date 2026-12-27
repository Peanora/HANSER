import { affectedSources } from './focus.mjs';
import { parse } from 'acorn';

function functions(content) {
  let tree;
  try { tree = parse(content, { ecmaVersion: 'latest', sourceType: 'module', locations: true }); }
  catch { return null; } // Unparseable changed source is reviewed whole, never omitted.
  const found = [];
  function visit(node) {
    if (!node || typeof node !== 'object') return;
    if (/^(?:FunctionDeclaration|FunctionExpression|ArrowFunctionExpression)$/u.test(node.type)) found.push(node);
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(visit);
      else if (value && typeof value === 'object' && value.type) visit(value);
    }
  }
  visit(tree); return found;
}

import { buildFileDiff, csharpFunctions } from './change-context.mjs';

function mergeLineRanges(ranges) {
  const merged = [];
  for (const [first, last] of ranges.sort((a, b) => a[0] - b[0])) {
    const prior = merged.at(-1);
    if (prior && first <= prior[1] + 1) prior[1] = Math.max(prior[1], last);
    else merged.push([first, last]);
  }
  return merged;
}

function contextNodes(path,content) {
  if (/\.[cm]?js$/u.test(path)) return functions(content);
  if (/\.cs$/iu.test(path)) return csharpFunctions(content);
  if (/\.patch$/iu.test(path)) return [];
  return null;
}

function buildFileContexts(path,content,after,hunks) {
  const nodes=contextNodes(path,content);
  const ranges=[];
  if (!nodes) ranges.push([1,after.length]);
  else for (const [start,end] of hunks) {
    const containing=nodes.filter(n=>n.loc.start.line<=end && n.loc.end.line>=start);
    if (!containing.some(n=>n.loc.start.line<=start && n.loc.end.line>=end)) {
      ranges.push([Math.max(1,start-8),Math.min(after.length,end+8)]);
    }
    for (const node of containing) ranges.push([node.loc.start.line,node.loc.end.line]);
  }
  return mergeLineRanges(ranges).map(([first,last])=>({path,startLine:first,endLine:last,
    content:after.slice(first-1,last).map((line,index)=>(first+index)+': '+line).join('\n')}));
}

function addFocus(contexts, files, changes, focus) {
  const byPath = new Map();
  for (const { path, start, end } of focus.ranges) {
    const content = files.get(path);
    if (content == null) return false;
    const lines = content.split('\n');
    const ranges = byPath.get(path) ?? [];
    const bounds = buildFileContexts(path,content,lines,[[start,end]]);
    ranges.push([Math.max(start - 4, 1), Math.min(end + 4, lines.length)], ...bounds.map(c => [c.startLine, c.endLine]));
    byPath.set(path, ranges);
  }
  for (const [path, ranges] of byPath) {
    const lines = files.get(path).split('\n');
    for (const [first, last] of mergeLineRanges(ranges)) {
      const content = lines.slice(first - 1, last).map((line, i) => (first + i) + ': ' + line).join('\n');
      contexts.push({ path, startLine: first, endLine: last, content });
    }
  }
  const all = Array.from(files, ([path, content]) => ({ path, content }));
  contexts.push(...affectedSources(all, changes));
  return true;
}

function issueRange(issue,content) {
  const {startLine,endLine,quote}=issue.evidence || {};
  const lines=content.split('\n');
  const offset=quote ? content.indexOf(quote) : -1;
  if (offset>=0 && offset===content.lastIndexOf(quote)) {
    const line=content.slice(0,offset).split('\n').length;
    return [line,line+quote.split('\n').length-1];
  }
  if (!Number.isInteger(startLine) || startLine<1 || startLine>lines.length) return [1,lines.length];
  const end=Number.isInteger(endLine) ? Math.max(startLine,endLine) : startLine;
  return [startLine,Math.min(lines.length,end)];
}

function openIssueContexts(files,contexts,issues) {
  const ranges=new Map();
  for (const issue of issues) {
    const path=issue.evidence?.path || issue.target;
    if (!files.has(path)) continue;
    if (!ranges.has(path)) ranges.set(path,[]);
    ranges.get(path).push(issueRange(issue,files.get(path)));
  }
  for (const [path,hunks] of ranges) {
    const content=files.get(path),lines=content.split('\n');
    const bounds=buildFileContexts(path,content,lines,mergeLineRanges(hunks));
    for (const row of bounds) {
      const covered=contexts.some(c=>c.path===path && c.startLine<=row.startLine && c.endLine>=row.endLine);
      if (!covered) contexts.push(row);
    }
  }
  return [...ranges.keys()];
}

function bindFocus(focus,base,changes,contexts,current) {
  if (base!==focus.base || changes.some(c=>/^(?:http|browser)\.test\.mjs$/u.test(c.path))) return false;
  return addFocus(contexts,current,changes,focus);
}

/** Keep all hunks and only their containing functions or nearby lines. */
export function buildReviewScope({ candidateFiles, previousFiles, baseCommit = null, candidateCommit = null, focus, previousIssues = [] }) {
  if (!Array.isArray(previousFiles)) {
    return { mode: 'full', reason: 'previous_snapshot_not_provided',
      baseCommit: null, candidateCommit, files: structuredClone(candidateFiles), changes: [] };
  }
  const previous = new Map(previousFiles.map(file => [file.path, file.content]));
  const current = new Map(candidateFiles.map(file => [file.path, file.content]));
  if (previous.size !== previousFiles.length || current.size !== candidateFiles.length) throw new Error('Review snapshot contains duplicate paths.');
  const changes = [], contexts = [];
  for (const path of new Set([...previous.keys(), ...current.keys()])) {
    const oldContent = previous.get(path), content = current.get(path);
    if (oldContent === content) continue;
    const { after, ranges, change } = buildFileDiff(path, oldContent, content);
    changes.push(change);
    if (content === undefined) continue;
    contexts.push(...buildFileContexts(path,content,after,ranges));
  }
  if (focus && !bindFocus(focus,baseCommit,changes,contexts,current)) {
    return { ...buildReviewScope({ candidateFiles, candidateCommit }), reason: 'unbound_dispute' };
  }
  const openIssueFiles=openIssueContexts(current,contexts,previousIssues);
  return { mode: 'incremental', baseCommit, candidateCommit, files: contexts, changes,
    ...(openIssueFiles.length ? {openIssueFiles} : {}),
    ...(focus ? { focused: true } : {}),
    scopeNotice: focus
      ? 'Check each disputed assertion against requirements, current evidence and the changed code. Identify a wrong assertion by its exact test file and case start line as a blocking verification_gap. A past passing test is not a requirement. Preserve all real regressions.'
      : 'Only changed lines/functions and prior open issues were reviewed; unchanged source was not re-reviewed.' };
}

export function incrementalChangedFiles(scope) {
  return scope.mode==='incremental' ? scope.changes.map(change=>change.path) : [];
}
