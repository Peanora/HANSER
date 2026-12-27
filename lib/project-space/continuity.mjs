import path from 'node:path';
import { dataFields } from '../server/http-utils.mjs';
import { buildPlan } from './iteration.mjs';
import { openSpaceLedger } from './ledger.mjs';
import { digest, requireInput } from './common.mjs';

// The product requirements remain the user-authored delta. Resolve all extra
// context from the pinned run on the controller, never from a client prompt.
export function verifiedReference(store, pid, rid, feedback, input) {
  dataFields(input, ['proof', 'handoffId']);
  const pair = store.getRun(pid, rid);
  const plan = buildPlan({ ledger: openSpaceLedger(store) }, pair, { feedback, handoffId: input.handoffId });
  requireInput(plan.proof === input.proof && plan.executable, '所选证据或需求已变化，请重新核对影响范围。', 409);
  return plan.reference;
}

export function repositoryReference(ctx) {
  const db = ctx.store?.ledger?.db;
  if (!db || !ctx.projectId || !ctx.graph?.targetRepoPath) return null;
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='space_records'").get()) return null;
  const row = db.prepare("SELECT payload FROM space_records WHERE project_id=? AND run_id='' AND kind='origin'").get(ctx.projectId);
  if (!row) return null;
  const { context, commit, folder } = JSON.parse(row.payload);
  if (!context || commit !== ctx.graph.sourceCommit || path.relative(folder, ctx.graph.targetRepoPath)) return null;
  const source = ctx.store.get(ctx.projectId).source?.content;
  return typeof source === 'string' && digest(source) === context.sourceHash ? context.reference : null;
}
