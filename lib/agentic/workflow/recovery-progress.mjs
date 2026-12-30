import { failedCaseFrames } from './rework-convergence.mjs';
import { repairRoom, remainingDefectRounds } from './repair-budget.mjs';

// Only full, fresh runs are comparable. In particular, a one-test diagnostic
// must never look like a reduction from eight failures to one.
function unitySample(test, label) {
  if (!test.cleanTestFailure || test.editModeOnly) return null;
  const rows = [...String(test.stdout).matchAll(/^\[unity-tests\] (EditMode|PlayMode) total=(\d+) passed=(\d+) failed=(\d+) skipped=0\r?$/gmu)];
  if (rows.length !== 2 || rows[0][1] === rows[1][1]) return null;
  const totals = {};
  let failed = 0;
  for (const [, mode, count, passed, failures] of rows) {
    if (!Number.isSafeInteger(+count) || +count < 1 || +count !== +passed + +failures) return null;
    totals[mode] = +count;
    failed += +failures;
  }
  const frames = failedCaseFrames(String(test.diagnostics || ''));
  if (!failed || new Set(frames.map(f=>f.name)).size !== failed) return null;
  const frame = frames.find(f=>f.name === label);
  if (!frame) return null;
  // Compare the first reported assertion stage, not a timestamp, line number,
  // frame count, or arbitrary number from the rest of the player log.
  const message = frame.text.split(/\r?\n/u).slice(0,2).join(' ').slice(0,480);
  const stage = message.match(/\bStage\s*(\d{1,3})\s*[:：]/iu);
  return {size:[totals.EditMode,totals.PlayMode],failed,stage:stage ? Number(stage[1]) : null};
}

function tapSample(test, label) {
  const text = String(test.stdout);
  const count = key => {
    const matches = [...text.matchAll(new RegExp('^# '+key+' (\\d+)\\r?$','gmu'))];
    return matches.length === 1 ? Number(matches[0][1]) : NaN;
  };
  const total = count('tests'), failed = count('fail');
  if (!Number.isSafeInteger(total) || !(failed > 0) || total !== count('pass') + failed ||
      count('skipped') !== 0 || count('cancelled') !== 0 || count('todo') !== 0) return null;
  const names = new Set([...text.matchAll(/^\s*not ok \d+ - (.+)$/gmu)].map(m=>m[1].trim()));
  return names.size === failed && names.has(label) ? {size:[total],failed,stage:null} : null;
}

function fullRun(test) {
  return test?.command && test.executionId && test.treeSha && test.ok === false && test.actualExecuted === true &&
    test.isolatedWorkspace === true && test.worktreeDirty === false && !test.fastFilteredPrecheck &&
    !test.partialVerification && !test.diagnosticOnly && !test.skipped && !test.testFilter;
}

function measurement(test, label) {
  if (!fullRun(test) || test.timedOut || test.aborted || test.infraFailure || test.errorCode) return null;
  const sample = test.cleanTestFailure ? unitySample(test,label) : tapSample(test,label);
  if (!sample) return null;
  const {size,failed,stage} = sample;
  const scope = JSON.stringify([test.command,test.baseCommitSha,test.fixtureManifestSha256,size]);
  return {scope,failed,stage,tree:test.treeSha,executionId:test.executionId};
}

function progressKind(rows, fault, sample) {
  const last = rows.at(-1);
  // Beating the best comparable result prevents A/B/A from buying more work.
  const best = Math.min(...rows.map(r=>r.sample.failed));
  if (sample.failed < best) return 'fewer_failures';
  const previous = last.sample;
  const advanced = sample.failed === best && previous.failed === best && previous.stage != null &&
    last.primaryDefect === fault.label && last.key === fault.group && sample.stage != null &&
    rows.filter(r=>r.primaryDefect===fault.label).every(r=>sample.stage > (r.sample.stage ?? 0));
  return advanced ? 'stage_advanced' : null;
}

function compareHistory(history, fault, sample, head) {
  const rows = history.filter(r=>r.sample?.scope === sample.scope);
  const last = rows.at(-1);
  if (!last?.faultKeys?.includes(fault.key) || rows.some(r=>r.head === head ||
      r.sample.tree === sample.tree || r.sample.executionId === sample.executionId)) return {sample};
  const kind = progressKind(rows, fault, sample);
  if (!kind) return {sample};
  const previous = last.sample;
  return {sample, progress:{
    kind, previousHead:last.head, head,
    previousFailed:previous.failed,failed:sample.failed,previousStage:previous.stage,stage:sample.stage,
    defect:fault.label, occurrence:fault.occurrence,
  }};
}

function progressEnabled({run,graph},node) {
  return run?.dispatchPolicy === 'supervisor-v1' && ['api_test','coding'].includes(node) &&
    !graph?.failFast && graph?.maxReworkRounds !== 1 && run.enableAutoRework !== false;
}

export function assessProgress(ctx, node, fault, units, history) {
  const {headCommitSha:head,testResult:test} = ctx.state.brownfield || {};
  if (!progressEnabled(ctx,node) || !head || test?.commitSha !== head) return {};
  const sample = measurement(test, fault.label);
  if (!sample) return {};
  if (fault.occurrence < 2 || fault.occurrence > (ctx.run.repairLimits?.maxPerDefect ?? Infinity) ||
      repairRoom(ctx) <= 0 || remainingDefectRounds(ctx,units.map(u=>u.key)) <= 0) return {sample};
  return compareHistory(history, fault, sample, head);
}

// A model response cannot grant itself a new attempt. The runner records this
// evidence before the decision and binds it to the actual test execution.
export function currentProgress(state, {head,occurrence,node,originNode,faultKeys}) {
  const last=state.reworkFailures?.at(-1);
  if (!last?.progress || last.node !== (originNode || node) || last.head !== head ||
      last.progress.occurrence !== occurrence || !last.faultKeys.some(key=>faultKeys.includes(key))) return null;
  return last.sample?.executionId && last.sample.executionId===state.brownfield?.testResult?.executionId
    ? last.progress : null;
}
