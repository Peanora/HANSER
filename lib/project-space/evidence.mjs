import { engineEvidence } from './engine-evidence.mjs';
import { amount, candidate, clean, compact, digest, isDelivered, list, receiptMatches, runStatus, safeRelative } from './common.mjs';

export function normalizeStatus(value) {
  if ([true, 'pass', 'passed', 'success', 'succeeded', 'verified', 'covered', 'ok', 'met'].includes(value)) return 'passed';
  if ([false, 'fail', 'failed', 'error', 'blocked', 'rejected', 'regression', 'invalid'].includes(value)) return 'failed';
  return 'unknown';
}

export const experienceOf = run => run.brownfieldState?.experienceEvidence ?? run.experienceEvaluation ?? run.automaticDelivery?.experienceEvaluation;
export const tracesOf = run => run.nodeTraces ?? run.automaticDelivery?.nodeTraces ?? {};
export const summaryOf = run => run.deliverySummary ?? run.automaticDelivery?.deliverySummary ?? {};
export const matrixOf = run => list((run.rtm ?? run.automaticDelivery?.rtm)?.rows);

function specRequirements(run) {
  const index = new Map();
  const spec = run.spec ?? run.automaticDelivery?.spec ?? run.brownfieldState?.spec;
  for (const r of list(spec?.requirements)) {
    const title = clean(r.title ?? r.text ?? r, 300);
    const id = clean(r.id) || digest(title).slice(0, 10);
    index.set(id, { id, title, description: clean(r.description ?? r.detail, 900), status: 'unknown', files: [], tasks: [] });
  }
  return index;
}

export function requirementsOf(run) {
  const index = specRequirements(run);
  for (const row of matrixOf(run)) {
    const id = clean(row.reqId ?? row.prdId);
    if (!id) continue;
    const prev = index.get(id);
    index.set(id, {
      id, title: prev?.title || clean(row.reqTitle ?? row.title) || id, description: prev?.description ?? '',
      status: normalizeStatus(row.status), files: list(row.sourceFiles).filter(safeRelative).slice(0, 80),
      tasks: list(row.taskIds).map(x => clean(x, 80)).slice(0, 60),
    });
  }
  return [...index.values()];
}

function traceCases(run) {
  const rows = [];
  for (const [node, trace] of Object.entries(tracesOf(run))) {
    if (!trace?.testSuite || trace.testSuiteCurrent === false) continue;
    const suite = trace.testSuite;
    for (const item of list(suite.cases)) {
      const title = clean(item.name ?? item.title, 320);
      const status = (item.skipped || item.notRun) ? 'unknown' : normalizeStatus(item.status ?? item.passed);
      rows.push({
        id: clean(item.caseId ?? item.id) || node + '-' + digest(title).slice(0, 10), type: node, title, status,
        detail: clean(item.message ?? item.reason, 380), requirements: list(item.reqIds), duration: amount(item.durationMs),
        assertions: amount(item.assertions), source: clean(suite.scriptArtifact), boundary: isBoundary(title),
      });
    }
    if (!list(suite.cases).length) {
      for (const failure of list(suite.failures)) rows.push({ id: node + '-' + digest(String(failure.name)).slice(0, 10),
        title: clean(failure.name), type: node, status: 'failed', detail: clean(failure.message, 380), requirements: [] });
    }
  }
  return rows;
}

function isBoundary(text) {
  return /边界|异常|极限|空值|重复|越界|无效|拒绝|错误|boundary|negative|invalid|edge case|overflow|empty|denied|duplicate/iu.test(text);
}

function matrixCases(run) {
  const index = new Map();
  for (const row of matrixOf(run)) {
    for (const m of list(row.matrixResults)) {
      const id = clean(m.id);
      if (!id) continue;
      const prev = index.get(id);
      const status = normalizeStatus(m.status);
      const requirements = compact([...(prev?.requirements ?? []), clean(m.reqId ?? row.reqId)]);
      if (prev && (prev.status === 'failed' || status === 'passed')) {
        prev.requirements = requirements;
        continue;
      }
      index.set(id, { id, title: clean(m.scenario ?? m.dimension, 320) || id, type: 'matrix', status,
        detail: clean(m.reason ?? m.expectedResult, 380), requirements,
        boundary: isBoundary([m.inputType, m.scenario, m.dimension].join(' ')) });
    }
  }
  return [...index.values()];
}

export function checksOf(run) {
  const experience = experienceOf(run);
  const mismatch = experience?.candidateCommit && experience.candidateCommit !== candidate(run);
  const scenarios = list(experience?.criteria ?? experience?.scenarioResults ?? experience?.scenarios).map((c, i) => ({
    type: 'experience', id: clean(c.id ?? c.scenarioId) || 'EXP-' + (i + 1), title: clean(c.outcome ?? c.name ?? c.title, 320),
    status: mismatch ? 'unknown' : normalizeStatus(c.status ?? c.passed),
    detail: mismatch ? '交互证据与候选版本不一致' : clean(c.reason ?? c.message ?? c.domain, 360), requirements: list(c.reqIds),
  }));
  return [...matrixCases(run), ...traceCases(run), ...engineEvidence(run).checks, ...scenarios];
}

function counts(checks) {
  return { passed: checks.filter(c => c.status === 'passed').length, failed: checks.filter(c => c.status === 'failed').length,
    unknown: checks.filter(c => c.status === 'unknown').length };
}

function outcomeGate(run, binding) {
  const state = runStatus(run);
  const superseded = run.sourceSuperseded || run.superseded;
  const done = isDelivered(run);
  const failed = binding === false || state === 'failed' || (state === 'completed' && binding && !superseded && !done);
  const detail = superseded ? '需求已变更，原版仅供参考' : done ? '本轮留存了可核对的通过记录。下载时还须校验实际文件。'
    : state === 'completed' ? '运行已结束，交付资格需重新核实。' : '当前运行状态 · ' + state;
  return { id: 'outcome', title: '交付结论', status: done ? 'passed' : failed ? 'failed' : 'unknown', detail };
}

export function gateSummary(run, checks) {
  const receipt = run.releaseReceipt;
  const binding = receiptMatches(run);
  const bound = binding === false ? '当前候选、项目、运行或包摘要与交付凭据不符' : binding === true ? '凭据与已记录的运行及版本信息相符' : '缺少可核对的交付凭据';
  const gates = [{ id: 'binding', title: '交付凭据', status: normalizeStatus(binding), detail: bound }, outcomeGate(run, binding)];
  for (const g of list(summaryOf(run).gates)) gates.push({
    id: 'stage:' + clean(g.id), title: clean(g.label ?? g.id), status: normalizeStatus(g.status), detail: clean(g.detail, 460),
  });
  const player = summaryOf(run).windowsPlayer;
  if (player) gates.push({
    id: 'player', title: 'Windows 窗口捕获记录',
    status: playerStatus(player, candidate(run)),
    detail: '原始凭据记录的窗口捕获结果。请另核对首帧、运行日志和独立体验。',
  });
  if (receipt?.coldStartStatus === 'skipped') gates.push({
    id: 'cold', title: '交付包冷启动', status: 'skipped', detail: '冷启动已跳过（不满足正式发布冷启门禁）',
  });
  else if (receipt?.coldStartPassed != null) gates.push({
    id: 'cold', title: '交付包冷启动', status: normalizeStatus(receipt.coldStartPassed), detail: clean(receipt.releaseVerificationStatus),
  });
  return [...gates, ...suiteGates(checks)];
}

function playerStatus(player, head) {
  if (!head || !player.commit) return 'unknown';
  if (player.commit !== head) return 'failed';
  return normalizeStatus(player.smoke === 'window-rendered' ? true : player.smoke);
}

function suiteGates(checks) {
  const gates = [];
  const byType = new Map();
  for (const c of checks) {
    if (!byType.has(c.type)) byType.set(c.type, []);
    byType.get(c.type).push(c);
  }
  for (const [type, cases] of byType) {
    const count = counts(cases);
    const labels = { runtime: '运行时流程', engine: 'Unity 测试套件', host: '外部宿主验收', experience: '体验验收', matrix: '需求测试矩阵', api_test: '接口与单元测试', e2e_test: '端到端测试' };
    gates.push({ id: 'suite:' + type, title: labels[type] || type, status: count.failed ? 'failed' : count.unknown ? 'unknown' : 'passed',
      detail: count.passed + ' 项通过，' + count.failed + ' 项失败，' + count.unknown + ' 项待证实' });
  }
  return gates;
}

export function summarizeCoverage(checks, requirements) {
  const executed = checks.filter(c => !['matrix', 'experience', 'runtime', 'engine', 'host'].includes(c.type));
  const verified = requirements.filter(r => r.status === 'passed').length;
  return { ...counts(checks), total: checks.length, verified, requirements: requirements.length,
    boundary: checks.filter(c => c.boundary && c.status !== 'unknown').length,
    weak: executed.filter(c => c.assertions === 0 && c.status === 'passed').length,
    executed: executed.filter(c => c.status !== 'unknown').length, missing: requirements.filter(r => r.status !== 'passed').map(r => r.id),
    experience: counts(checks.filter(c => c.type === 'experience')) };
}

function platformFacts(run, summary) {
  const level = run.verificationLevel ?? {};
  return {
    level: clean(level.label ?? level.level), browser: typeof level.realBrowserExecuted === 'boolean' ? level.realBrowserExecuted : null,
    archive: clean(run.releaseReceipt?.archiveSha256 || run.automaticDelivery?.delivery?.sha256, 64),
    description: clean(summary.headline ?? run.automaticDelivery?.error ?? run.automaticDelivery?.message, 280),
  };
}

export function deliveryFacts(run) {
  const summary = summaryOf(run);
  const experience = experienceOf(run);
  const player = summary.windowsPlayer;
  const verified = candidate(run);
  return {
    candidate: verified, delivered: isDelivered(run), status: runStatus(run),
    experience: experience?.candidateCommit && experience.candidateCommit !== verified ? 'stale' : clean(experience?.overallStatus ?? experience?.status) || 'unknown',
    ...platformFacts(run, summary), engine: engineEvidence(run).summary,
    player: player ? { smoke: clean(player.smoke), sha256: clean(player.exeSha256), frame: clean(player.frameSha256),
      archive: clean(player.archiveSha256), commit: clean(player.commit), version: clean(player.version) } : null,
  };
}
