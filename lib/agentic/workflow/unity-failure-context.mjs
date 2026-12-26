// Keep machine-readable lines ahead of bounded human summaries.
function lineRank(line) {
  if (/^\[unity-tests\]/u.test(line)) return 0;
  if (/^- FAIL |error CS\d+/iu.test(line)) return 1;
  return 2;
}

export function unityLines(text) {
  return [...new Set(String(text || '').split(/\r?\n/u)
    .filter(line=>/^\s*(?:- FAIL |\[unity-tests\])|error CS\d+|\.cs(?::\d+|\(\d+,)/iu.test(line))
    .map(line=>line.trim().slice(0,400)))].sort((a,b)=>lineRank(a)-lineRank(b)).slice(0,24).join('\n');
}

export function failureDetails(result) {
  const test = result?.testResult;
  if (!test || test.ok === true) return '';
  return [test.stderr,test.stdout,test.diagnostics].filter(Boolean).join('\n').trim();
}

export function clippedFailure(text,limit) {
  if (text.length <= limit) return text;
  const lines = unityLines(text).slice(0,Math.floor(limit/2));
  const rest = limit-lines.length-6;
  return [lines,text.slice(0,Math.floor(rest/3)),'...',text.slice(-Math.floor(rest*2/3))].filter(Boolean).join('\n');
}

export function concreteUnityFiles(text) {
  const paths=String(text).replaceAll('\\','/').match(/(?:assets\/)?[\p{L}\d_./-]+\.(?:cs|asmdef)\b/giu) || [];
  return paths.map(file=>file.toLowerCase());
}

export function explicitCards(tasks,text) {
  const ids = new Set(String(text).toUpperCase().match(/\bTASK-\d+\b/gu));
  return tasks.filter(t=>ids.has(String(t.id).toUpperCase()));
}

export function scopeMilestoneTasks(milestoneTasks) {
  const localIds = new Set(milestoneTasks.map(t => String(t.id)));
  return milestoneTasks.map(t => ({
    ...t,
    dependsOn: (t.dependsOn || []).filter(dep => localIds.has(String(dep))),
  }));
}

function taskPaths(task) {
  const tests = Array.isArray(task.tests) ? task.tests : [task.tests];
  return [...task.writePaths || [], ...tests,task.ownedTestPath]
    .filter(p=>typeof p==='string' && p).map(p=>p.replaceAll('\\','/').toLowerCase().replace(/^\.\//u,''));
}

function ownersFor(tasks,file) {
  const exact = tasks.filter(t=>taskPaths(t).some(p=>file===p || file.endsWith('/'+p)));
  if (exact.length) return exact;
  const direct = tasks.filter(t=>taskPaths(t).some(p=>file.startsWith(p.replace(/\/$/u,'')+'/')));
  if (direct.length) return direct;
  const basename = file.split('/').pop();
  return tasks.filter(t=>taskPaths(t).some(p=>p.split('/').pop()===basename));
}

export function selectReworkTasks(tasks,failureText,existingCommit) {
  if (!existingCommit) return tasks;
  if (!failureText) return tasks;
  const text = String(failureText).replaceAll('\\','/').toLowerCase();
  const evidence = text.replace(/command=[^\r\n]*?[,，]\s*exitcode=-?\d+/gu,'');
  const files = evidence.match(/[\p{L}\d_./-]+\.[a-z][a-z0-9]{0,11}\b/gu) || [];
  const concrete = concreteUnityFiles(evidence).flatMap(file=>ownersFor(tasks,file));
  const cards = explicitCards(tasks,text);
  const owners = new Set(concrete.length ? concrete : cards.length ? cards : files.flatMap(file=>ownersFor(tasks,file)));
  if (!owners.size || owners.size===tasks.length) return tasks;
  return scopeMilestoneTasks(tasks.filter(t=>owners.has(t)));
}
