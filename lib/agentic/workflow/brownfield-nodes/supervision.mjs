import { verifyExecutorPostRunBoundary } from '../../executors/executor-protocol.mjs';
import { matchesArtFile } from '../art-provenance.mjs';
import { followUpWritePaths } from '../follow-up-waves.mjs';
import { workerWriteScope } from '../unity-write-scope.mjs';
import { inspectWorkerOutput } from '../worker-supervisor.mjs';

const HARD_SUPERVISION_VIOLATIONS = new Set(['frozen_test_tampering', 'out_of_scope_write', 'placeholder_only']);

function flattenPaths(items, fields) {
  if (!Array.isArray(items)) return [];
  const out = [];
  for (const item of items) {
    for (const field of fields) {
      const list = item?.[field];
      if (Array.isArray(list)) out.push(...list);
    }
  }
  return out;
}

export function gatherEnforcedPaths(state, bf) {
  const planTasks = state.taskPlan ? state.taskPlan.tasks : null;
  const teamTasks = state.teamAssignment ? state.teamAssignment.tasks : null;
  const workers = bf.parallelSummary ? bf.parallelSummary.workers : null;
  const recoveryAssignments = Array.isArray(state.recoveryLog)
    ? state.recoveryLog.flatMap(entry => (Array.isArray(entry?.assignments) ? entry.assignments : []))
    : null;
  const artFiles = state.artAssets ? state.artAssets.generatedFiles : [];
  return [
    ...new Set([
      ...flattenPaths(planTasks, ['writePaths']),
      ...followUpWritePaths(state),
      ...flattenPaths(teamTasks, ['writePaths', 'repairPaths']),
      ...flattenPaths(workers, ['writePaths']),
      ...flattenPaths(recoveryAssignments, ['writePaths', 'repairPaths']),
      ...(artFiles || []),
    ]),
  ];
}

function collectEnforcedWritePaths(state, bf) {
  if (!bf) return [];
  if (Array.isArray(bf.enforcedWritePaths) && bf.enforcedWritePaths.length)
    return [...new Set([...bf.enforcedWritePaths, ...gatherEnforcedPaths(state, bf)])];
  if (!bf.parallelSummary && !(state.taskPlan && state.taskPlan.source === 'model' && bf.nativeAgent)) return [];
  return gatherEnforcedPaths(state, bf);
}

function assertArtIntegrity(assets, root) {
  for (const file of assets?.generatedFiles || []) {
    if (!matchesArtFile(assets, root, file))
      throw Object.assign(Error('平台文件内容已变化 ' + file), { code: 'worker_supervision_blocked' });
  }
}

function fallbackWriteRules(state) {
  const planned = state.taskPlan?.tasks?.flatMap(t => t.writePaths || []);
  return planned?.length ? planned : ['Assets'];
}

export function supervisedPaths(state, bf, files) {
  const rules = collectEnforcedWritePaths(state, bf);
  const scope = workerWriteScope(
    { ...state.repositoryProfile, ...bf.inspection },
    null,
    rules.length ? rules : fallbackWriteRules(state),
  );
  if (scope) assertArtIntegrity(state.artAssets, bf.worktreePath);
  if (!scope) return rules;
  const staged = new Set(state.artAssets?.generatedFiles || []);
  const outside = files.filter(file => !scope.isAllowed(file) && !staged.has(file));
  if (outside.length)
    throw Object.assign(Error('Unity 写入越界 ' + outside.join(', ')), { code: 'worker_supervision_blocked' });
  return [...new Set([...rules, ...files])];
}

export function recordCodingSupervision(ctx, bf) {
  const { state, run } = ctx;
  const diff = bf.diff || {};
  const testResult = bf.testResult || null;
  const allowedWritePaths = supervisedPaths(state, bf, diff.changedFiles || []);
  const frozenTestPaths = Array.isArray(state.frozenTestPaths)
    ? state.frozenTestPaths
    : Array.isArray(run.frozenTestPaths)
      ? run.frozenTestPaths
      : [];
  const touchedPaths = diff.changedFiles || [];
  const supervision = inspectWorkerOutput({
    task: { writePaths: allowedWritePaths },
    touchedPaths,
    diffText: diff.patch || '',
    frozenTestPaths,
    verificationRun: { executed: Boolean(testResult), ok: Boolean(testResult && testResult.ok) },
  });
  const beforeHashes = Object.fromEntries(touchedPaths.map(p => [p, 'before']));
  const afterHashes = Object.fromEntries(touchedPaths.map(p => [p, 'after']));
  const boundaryAudit = verifyExecutorPostRunBoundary({
    beforeHashes,
    afterHashes,
    allowedWritePaths,
    frozenTestPaths,
    readOnly: false,
  });
  state.supervision = supervision;
  run.workerSupervision = supervision;
  state.boundaryAudit = boundaryAudit;
  run.boundaryAudit = boundaryAudit;
  const hardViolations = supervision.violations.filter(v => HARD_SUPERVISION_VIOLATIONS.has(v.code));
  if (hardViolations.length > 0) {
    const summary = hardViolations.map(v => `${v.code}: ${v.detail}`).join('；');
    ctx.tracer?.log('coding', 'error', 'worker_supervision_blocked', `监督器拦截编码产物：${summary}`);
    throw Object.assign(new Error(`监督器拦截编码提交（${supervision.recommendedAction}）：${summary}`), {
      code: 'worker_supervision_blocked',
    });
  }
}
