export function isCaseSkipped(testCase) {
  if (testCase?.skipped === true || testCase?.skip === true || testCase?.todo === true || testCase?.notRun === true) {
    return true;
  }
  const status = String(testCase?.status ?? '').trim().toLowerCase();
  return status === 'skipped' || status === 'skip' || status === 'todo' || status === 'not_run';
}

export function isCasePassing(testCase) {
  if (!testCase || isCaseSkipped(testCase) || testCase.error) return false;
  const status = String(testCase?.status ?? '').trim().toLowerCase();
  if (testCase.ok === false || testCase.passed === false || ['failed', 'fail', 'timedout', 'interrupted'].includes(status)) return false;
  return testCase.ok === true || testCase.passed === true || status === 'passed' || status === 'pass';
}

export function hasZeroRecordedHttpRequests(testCase) {
  if (testCase?.recordedRequests === 0) return true;
  return Array.isArray(testCase?.requestLog) && testCase.requestLog.length === 0 && testCase.recordedRequests == null;
}

const READINESS_PATH_RE = /^\/(?:api\/)?(?:healthz?|readyz?|livez?)\/?$/iu;
const READINESS_NAME_RE = /服务端健康检查|健康检查|\bhealthcheck\b|\bhealthz\b/iu;

export function isReadinessProbeCase(testCase) {
  if (!testCase || typeof testCase !== 'object') return false;
  if (
    testCase.evidencePurpose === 'readiness'
    || testCase.evidencePurpose === 'smoke_probe'
    || ['manifest_check', 'engine_check', 'browser_health_probe', 'insufficient'].includes(testCase.evidencePurpose)
    || testCase.isProbeOnly === true
    || testCase.isReadinessProbe === true
    || testCase.isSmokeProbe === true
  ) return true;
  const reqs = Array.isArray(testCase.requestLog) ? testCase.requestLog : [];
  if (reqs.length > 0 && reqs.every(r => READINESS_PATH_RE.test(String(r?.path || '').trim().split(/[?#]/u)[0]))) {
    return true;
  }
  const name = String(testCase.name ?? testCase.title ?? '');
  return READINESS_NAME_RE.test(name) && reqs.every(r => READINESS_PATH_RE.test(String(r?.path || '').trim()));
}
