import { compatibleBusinessLink, freezeBusinessContract } from '../acceptance/http-business-contract.mjs';

const linkFaults = new Set(['links', 'row_route', 'requirement', 'negative']);

// A readback may support an existing proof. Never use it to guess the target
// of an unbound request. Require an explicit endpoint or a startup scenario.
function possibleTarget(item, row) {
  if (item.startupFailOmitEnv?.length) return row.startupFailure && compatibleBusinessLink(item, row);
  if (!row.route && !row.routes?.length) return false;
  if (row.inputType === 'negative' && [item.expectedStatus].flat().some(status => status < 400)) return false;
  return compatibleBusinessLink({ ...item, readback: undefined }, row);
}

export function planLinkRepair(spec, testPlan, issues) {
  const faulty = new Set(issues.filter(i => linkFaults.has(i.code)).map(i => i.caseId));
  const linkOptions = [];
  if (!faulty.size) return { linkOptions };
  const { businessCases, requiredRows } = freezeBusinessContract({ spec, testPlan, businessCases: testPlan.businessCases });
  const byId = new Map(requiredRows.map(row => [row.id, row]));
  const changes = new Map();
  const unresolved = [];
  for (const item of businessCases) {
    if (!faulty.has(item.id)) continue;
    const keep = item.matrixIds.filter(id => byId.has(id) && compatibleBusinessLink(item, byId.get(id)));
    if (keep.length) {
      changes.set(item.id, keep);
      continue;
    }
    const choices = requiredRows.filter(row => possibleTarget(item, row)).map(row => row.id);
    if (choices.length === 1) changes.set(item.id, choices);
    else if (choices.length > 1) linkOptions.push({ id: item.id, choices });
    else unresolved.push(item.id);
  }
  // Re-evaluate a swap as a unit, before asking for any missing coverage.
  const fixed = changes.size ? businessCases.map(item =>
    changes.has(item.id) ? { ...item, matrixIds: changes.get(item.id) } : item) : null;
  return { fixed, linkOptions, unresolved };
}

export function linkChangesBetween(before = [], after = []) {
  const original = new Map(before.map(c => [c.id, c.matrixIds]));
  return after.flatMap(item => {
    const prior = original.get(item.id);
    return prior && JSON.stringify(prior) !== JSON.stringify(item.matrixIds)
      ? [{ id: item.id, before: prior, after: item.matrixIds }] : [];
  });
}
