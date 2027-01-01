import { validUnityFilter } from '../../runtime/unity-quick-check.mjs';

const suiteNames = ['EditMode','PlayMode'];

export function unityCaseHints(text) {
  const hints = new Map();
  for (const match of String(text || '').matchAll(/- FAIL\s+([\w.+]+)(?:\(.*?\))?\s*:\s*\[unity-case (EditMode|PlayMode)\]/gu)) {
    const [, name, suite] = match;
    if (!hints.has(name)) hints.set(name,new Set());
    hints.get(name).add(suite);
  }
  return hints;
}

// A diagnostic filter is bounded by the host command contract. Batch within
// each suite so a long set of PlayMode cases never launches EditMode.
export function unityFilterBatches(names) {
  const groups = [];
  for (const name of names) {
    if (!validUnityFilter(name)) return [];
    const combined = [groups.at(-1),name].join(';');
    if (groups.length && combined.length <= 200) groups[groups.length-1] = combined;
    else groups.push(name);
  }
  return groups;
}

export function priorUnityPlan(names,platforms,text) {
  const hints = unityCaseHints(text);
  const fallback = platforms.length ? platforms : suiteNames;
  const bySuite = new Map();
  for (const name of names) {
    if (!validUnityFilter(name)) continue;
    const targets = hints.has(name) ? [...hints.get(name)] : fallback;
    for (const suite of targets) {
      if (!bySuite.has(suite)) bySuite.set(suite,[]);
      bySuite.get(suite).push(name);
    }
  }
  return [...bySuite].flatMap(([platform,cases]) =>
    unityFilterBatches(cases).map(testFilter=>({platform,testFilter})));
}
