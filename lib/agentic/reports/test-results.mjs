// Pure projection shared by Studio and the retry handler. Never use a rendered
// report, a failure total or a previous attempt as evidence of a passing case.
import { safeTrace } from '../diagnostics.mjs';
import { resolveNodePresentation } from '../workflow/node-presentation.mjs';

export const testLayers = ['coding', 'api_test', 'e2e_test', 'release'];
const names = ['单元自检', '接口测试', '浏览器测试', '交付包复验'];
const count = value => Number.isSafeInteger(value) && value > 0 ? value : 0;
/** @typedef {{key:string, id:string, name:string, status:string, count:number, detail:string, aggregate:boolean, durationMs:number|null, line:number, assertions:number}} TestRow */
/** @typedef {{id:string, name:string, passed:number, failed:number, skipped:number, omitted:boolean, applicable?:boolean, inapplicableReason?:string}} TestLayer */
/** @typedef {{rows:TestRow[], layers:TestLayer[], commit:string, revision:string}} TestSnapshot */
/** @typedef {{before:TestRow|null, after:TestRow|null, change:string}} TestChange */
const brief = value => safeTrace(value).replace(/\x1b\[[0-9;]*m/gu, '').trim().slice(0, 1200);

function caseStatus(item) {
  if (item.skipped || item.notRun || ['skipped', 'not_run', 'pending', 'interrupted'].includes(item.status)) return 'skipped';
  if (item.passed === true || item.status === 'passed') return 'passed';
  if (item.passed === false || ['failed', 'timedOut'].includes(item.status)) return 'failed';
  return 'skipped';
}

// A single failed journey may emit both a runner assertion and an application
// diagnosis. Count executed cases, not the number of diagnostic messages.
function failureDetails(suite) {
  const messages = new Map();
  for (const failure of suite.failures ?? []) {
    const parts = messages.get(failure.name) ?? new Set();
    if (failure.message) parts.add(brief(failure.message));
    messages.set(failure.name, parts);
  }
  const details = new Map();
  for (const [name, parts] of messages) {
    const limit = Math.floor(1190 / Math.max(1, parts.size));
    details.set(name, [...parts].map(part => part.slice(0, limit)).join('\n\n'));
  }
  return details;
}

function suiteRows(id, suite) {
  const failures = failureDetails(suite);
  const rows = [];
  const add = (item, status, detail, amount = 1, aggregate = false) => {
    const name = brief(item.name) || '未命名用例';
    const key = JSON.stringify([id, rows.length, name]);
    rows.push({
      key, id, name, status, detail: brief(detail), count: amount, aggregate,
      durationMs: Number.isFinite(item.durationMs) ? item.durationMs : null,
      line: count(item.line), assertions: count(item.assertions),
    });
  };
  for (const item of suite.cases ?? []) {
    const status = suite.skipped ? 'skipped' : caseStatus(item);
    const detail = status === 'failed' ? failures.get(item.name) : null;
    add(item, status, detail || item.error?.message || item.error || item.message);
    if (status === 'failed') failures.delete(item.name);
  }
  if (!suite.skipped) {
    for (const [name, detail] of failures) add({ name }, 'failed', detail);
  }
  const missing = (status, total, name) => {
    const n = count(total) - rows.filter(row => row.status === status).length;
    if (n > 0) add({ name }, status, suite.error, n, true);
  };
  if (!suite.skipped) {
    missing('passed', suite.passed, '通过项（仅有汇总）');
    missing('failed', suite.failed, '失败项（仅有汇总）');
  }
  missing('skipped', suite.notRun, '未执行项（仅有汇总）');
  return rows;
}

/** @returns {TestSnapshot} */
function snapshot(suites, commit = '', revision = '', context = null) {
  const rows = [];
  const layers = testLayers.map((id, index) => {
    const suite = suites[id];
    const pres = context ? resolveNodePresentation(id, context) : null;
    const applicable = pres ? pres.applicable : true;
    const layer = {
      id,
      name: pres ? pres.suiteLabel : names[index],
      passed: 0,
      failed: 0,
      skipped: 0,
      omitted: Boolean(suite?.skipped) || !applicable,
      applicable,
      inapplicableReason: pres?.inapplicableReason || '',
    };
    if (suite) {
      for (const row of suiteRows(id, suite)) {
        layer[row.status] += row.count;
        rows.push(row);
      }
    }
    return layer;
  });
  return { rows, layers, commit, revision };
}

function selfCheckSuite(check) {
  if (!check) return null;
  return { ...check, passed: check.testsPassed, failed: check.testsFailed };
}

export function attemptTests(attempt) {
  return snapshot({
    coding: selfCheckSuite(attempt.selfCheck), api_test: attempt.contract ?? attempt.http, e2e_test: attempt.browser,
  }, attempt.candidateCommit);
}

function traceSuite(trace, fallback) {
  if (!trace) return fallback;
  if (trace.status === 'skipped') return { skipped: true };
  if (['pending', 'running'].includes(trace.status) || trace.testSuiteCurrent === false) return null;
  const suite = trace.testSuite;
  if (trace.status === 'failed' && suite && trace.testSuiteCurrent !== true &&
      suite.passed > 0 && !suite.failed && !suite.failures?.length) return null;
  return suite || fallback;
}

function archiveSuite(verification) {
  if (!['checks_passed', 'checks_failed'].includes(verification?.status)) return null;
  if (verification.coldStart?.skipped === true) {
    return { cases: [{
      name: '交付包解压、冷启动与脚本复验',
      skipped: true,
      status: 'skipped',
      message: '已核验归档与冻结套件，但冷启动已跳过（不计入通过）',
      durationMs: verification.durationMs,
    }] };
  }
  return { cases: [{
    name: '交付包解压、冷启动与脚本复验', passed: verification.status === 'checks_passed',
    error: verification.error || verification.coldStart?.error, durationMs: verification.durationMs,
  }] };
}

function buildRepositoryCommandCase(result, trace) {
  const passed = result.ok === true && trace.status === 'passed';
  return {
    name: result.command || '仓库测试',
    passed,
    message: passed ? (result.stdout || trace.summary || '') : '',
    error: passed ? '' : (result.stderr || trace.summary),
    durationMs: result.durationMs,
  };
}

function repositorySuite(run, trace) {
  const done = trace?.status === 'failed' || trace?.status === 'passed';
  if (!done) return null;
  if (trace?.testSuite?.cases?.length) return trace.testSuite;
  const result = run.brownfieldState?.brownfield?.testResult;
  return result ? { cases: [buildRepositoryCommandCase(result, trace)] } : null;
}

function activeAttempt(ad, traces) {
  const latest = ad.attempts?.at(-1);
  const attempt = traces.coding?.attempt;
  return !attempt || latest?.attemptId === 'attempt-' + attempt ? latest : null;
}

function reportCommit(run, active) {
  return active?.candidateCommit || run.brownfieldState?.brownfield?.testResult?.commitSha || '';
}

export function currentTests(run) {
  const ad = run.automaticDelivery ?? {};
  const traces = run.nodeTraces ?? ad.nodeTraces ?? {};
  const active = activeAttempt(ad, traces);
  const commit = reportCommit(run, active);
  const revision = JSON.stringify([run.id, run.updatedAt, run.controlMetrics?.retries ?? 0, commit]);
  const suites = {
    coding: traceSuite(traces.coding, selfCheckSuite(active?.selfCheck)),
    api_test: traceSuite(traces.api_test, active?.contract ?? active?.http),
    e2e_test: traceSuite(traces.e2e_test, active?.browser),
    release: archiveSuite(ad.releaseVerification),
  };
  if (run.executionMode === 'brownfield') {
    suites.api_test = repositorySuite(run, traces.api_test);
  }
  return snapshot(suites, commit, revision, { run, ad });
}

// A reordered or renumbered case can match by unique name in the same suite.
// Duplicates, aggregate-only records and renamed tests cannot prove a fix.
function uniqueCases(rows) {
  const map = new Map();
  for (const row of rows) {
    if (row.aggregate || row.name === '未命名用例') continue;
    const id = JSON.stringify([row.id, row.name]);
    map.set(id, map.has(id) ? null : row);
  }
  return map;
}

function classifyChange(before, after) {
  if (before?.status === 'failed') {
    if (after?.status === 'passed') return 'fixed';
    return after?.status === 'failed' ? 'stillFailing' : 'unverified';
  }
  if (after?.status === 'failed') return before?.status === 'passed' ? 'regression' : 'newFailure';
  if (!after) return 'missing';
  return before ? 'unchanged' : 'added';
}

/** @param {TestSnapshot|null} before @param {TestSnapshot} after @returns {TestChange[]} */
export function compareTests(before, after) {
  const previous = before?.rows ?? [];
  const prior = uniqueCases(previous);
  const unique = uniqueCases(after.rows);
  const matched = new Set();
  const result = after.rows.map(row => {
    const id = JSON.stringify([row.id, row.name]);
    const old = unique.get(id) === row ? prior.get(id) ?? null : null;
    if (old) matched.add(old);
    return { before: old, after: row, change: classifyChange(old, row) };
  });
  for (const row of previous) {
    if (!matched.has(row)) result.push({ before: row, after: null, change: classifyChange(row, null) });
  }
  return result;
}
