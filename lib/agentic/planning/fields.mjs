import { createHash } from 'node:crypto';

export const hash = value => createHash('sha256').update(value).digest('hex');

export function normalizeStringList(items) {
  return Array.isArray(items) ? items.map(item => String(item).trim()).filter(Boolean) : [];
}

export function pickNonEmptyText(value, fallbackValue) {
  return typeof value === 'string' && value.trim() ? value.trim() : fallbackValue;
}

export function normalizePlanningMetadata(raw) {
  const valid=['vertical_first','module_parallel','single_dev','hybrid'];
  return {
    ...(valid.includes(raw?.planningStrategy) ? {planningStrategy:raw.planningStrategy} : {}),
    ...(Array.isArray(raw?.milestones) ? {milestones:raw.milestones.filter(m=>m && typeof m==='object' && !Array.isArray(m))} : {}),
  };
}
