import { HttpError } from '../core/documents.mjs';
import { dataFields, readJson, requireLocalExecutionRequest, respond } from './http-utils.mjs';
import { openSpaceLedger } from '../project-space/ledger.mjs';
import { catalog, compareVersions, details } from '../project-space/versions.mjs';
import { downloadPlayer, verifyPlayer } from '../project-space/player.mjs';
import { boundImage, inspectPlayerFrame } from '../project-space/images.mjs';
import { baselineAction } from '../project-space/baseline.mjs';
import { auditRun } from '../project-space/audit.mjs';
import { compareFiles, filePatch, sourceIndex, sourceText, artifactText } from '../project-space/files.mjs';
import { composeHandoff, saveReview } from '../project-space/handoff.mjs';
import { buildPlan, forkProject, forkTarget, savePlan } from '../project-space/iteration.mjs';
import { updateDiscussion } from '../project-space/discussion.mjs';
import { saveWatch, startWatches } from '../project-space/watch.mjs';
import { clean, requireInput } from '../project-space/common.mjs';

function send(response, body, status = 200) {
  respond(response, status, body);
  return true;
}

async function readPair(services, ctx, pair, action) {
  const { response, url } = ctx;
  const { store, ledger, agenticDelivery } = services;
  const params = url.searchParams;
  const name = params.get('path') || '';
  if (!action) {
    const frame = await inspectPlayerFrame(store, pair.run);
    return send(response, { ...details(services, pair), frame });
  }
  if (action === 'player') {
    await downloadPlayer(store, pair.run, response);
    return true;
  }
  if (action === 'image') {
    const bytes = await boundImage(store, pair.run, params.get('sha'));
    respond(response, 200, bytes, 'image/png', { 'X-Content-Type-Options': 'nosniff' });
    return true;
  }
  if (action === 'patch') {
    const text = pair.run.brownfieldDiff?.patch;
    requireInput(typeof text === 'string', '此轮没有保留代码补丁。', 404);
    return send(response, { text: clean(text, 1000000), truncated: text.length > 1000000 });
  }
  if (action === 'material') {
    const text = await artifactText(store, pair.run, name);
    return send(response, { text: text.slice(0, 500000), truncated: text.length > 500000 });
  }
  if (action === 'sources') return send(response, await sourceIndex(agenticDelivery, pair));
  if (action === 'source') return send(response, { text: await sourceText(agenticDelivery, pair, name) });
  if (!['compare', 'diff', 'files'].includes(action)) return false;
  const other = store.getRun(params.get('project'), params.get('run'));
  if (action === 'compare') return send(response, compareVersions(ledger, pair, other));
  if (action === 'files') return send(response, await compareFiles(agenticDelivery, pair, other));
  return send(response, await filePatch(agenticDelivery, pair, other, name));
}

async function writePair(services, response, pair, action, body) {
  const { store, ledger } = services;
  const { run, project } = pair;
  const pid = project.id;
  const rid = run.id;
  switch (action) {
    case 'verify-player':
      dataFields(body, []);
      return send(response, await verifyPlayer(store, run));
    case 'label': return send(response, ledger.label(pid, rid, body));
    case 'discussion': return send(response, updateDiscussion(ledger, run, body), 201);
    case 'watch': return send(response, saveWatch(services, run, body));
    case 'baseline': return send(response, await baselineAction(services, pair, body));
    case 'audit': return send(response, { audit: await auditRun(services, pair, body) }, 201);
    case 'review': return send(response, { review: saveReview(ledger, run, body) }, 201);
    case 'outline':
    case 'handoff': {
      const handoff = await composeHandoff(store, pair, body, ledger);
      if (action === 'outline') return send(response, { handoff });
      return send(response, { handoff: ledger.append(pid, rid, 'handoffs', handoff) }, 201);
    }
    case 'plan': return send(response, { plan: buildPlan(services, pair, body) });
    case 'save-plan': return send(response, { draft: savePlan(services, pair, body) }, 201);
    case 'fork': return send(response, { project: await forkProject(services, pair, body) }, 201);
    default: return false;
  }
}

async function dispatch(services, ctx) {
  const { store, ledger } = services;
  const { segments, request, response, method } = ctx;
  const [, , pid, rid, action] = segments;
  if (segments.length > 5) return false;
  if (method === 'GET') {
    if (!pid) return send(response, { projects: catalog(store, ledger), revision: ledger.revision(), team: Boolean(services.teamAccess),
      editable: !services.teamAccess || services.teamAccess.identity(request.headers.cookie)?.role === 'owner' });
    if (!rid) return false;
    return readPair(services, ctx, store.getRun(pid, rid), action);
  }
  if (method !== 'POST') throw new HttpError(405, '该接口不支持此请求方法。');
  const body = await readJson(request);
  if (pid === 'group' && !rid) return send(response, { records: ledger.organizeGroup(body) });
  if (rid === 'organize' && !action) return send(response, ledger.organize(pid, body));
  if (rid === 'fork-target' && !action) {
    dataFields(body, []);
    return send(response, await forkTarget(services, pid));
  }
  if (!action) return false;
  return writePair(services, response, store.getRun(pid, rid), action, body);
}

export function createSpaceRouter(input) {
  // Lazy on custom stores without a ledger. Existing endpoints remain usable.
  const services = { ...input, ledger: input.store.ledger?.open ? openSpaceLedger(input.store) : null };
  const close = services.ledger ? startWatches(services) : async () => {};
  return {
    close,
    async handle(ctx) {
      if (ctx.segments[1] !== 'space') return false;
      requireLocalExecutionRequest(ctx.request, services.server);
      if (!services.ledger) throw new HttpError(503, '当前存储不支持项目成果中心。');
      return dispatch(services, ctx);
    },
  };
}
