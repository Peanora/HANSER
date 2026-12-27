import { randomBytes } from 'node:crypto';
import { startRuntimeForProfile } from '../../runtime/runtime-router.mjs';
import { probeNativeStartupExit } from '../../runtime/native-http-runtime.mjs';
import { readProjectFiles } from '../../runtime/project-files.mjs';
import { computeSourceHash } from '../coder/workspace.mjs';
import { runMultiStackBusinessCases } from './http-business-runner.mjs';
import { collectRuntimeEnvKeys, normalizeBusinessCases, validateBusinessContract } from './http-business-contract.mjs';

function buildSyntheticTestEnv(contract) {
  const env = {};
  for (const key of collectRuntimeEnvKeys(contract)) {
    env[key] = `tf-ephemeral-test-${randomBytes(16).toString('hex')}`;
  }
  return env;
}

// Run the same checks on a candidate and on the files unpacked from its ZIP.
function buildReadinessCase(healthPath, status, ok, durationMs) {
  return {
    name: `服务端就绪探活 (${healthPath})`,
    evidencePurpose: 'readiness',
    isReadinessProbe: true,
    passed: ok,
    skipped: false,
    durationMs,
    recordedRequests: status == null ? 0 : 1,
    requestLog: status == null ? [] : [{ stepIndex: 0, phase: 'setup', method: 'GET', path: healthPath, hasAuth: false, status, durationMs }],
    observations: { statuses: status == null ? {} : { [status]: 1 } },
  };
}

function buildUnavailableHttpSuite(readinessCase, healthPath, status, notRun) {
  return {
    ok: false, readinessOk: false, businessVerified: 0, skipped: false, passed: 0, failed: 1, notRun,
    cases: [readinessCase],
    failures: [{ name: 'healthcheck', message: `服务不可用：${healthPath} 返回 HTTP ${status}` }],
    latencyStats: null,
  };
}

function finalizeHttpProcessResult({ readinessCase, biz, problem }) {
  const missingBusiness = Boolean(problem);
  const failures = [...biz.failures];
  if (missingBusiness) {
    failures.push({ name: 'business-evidence-missing', message: problem });
  }
  return {
    ok: !missingBusiness && biz.ok,
    readinessOk: true,
    businessVerified: biz.passed,
    businessVerificationMissing: missingBusiness,
    skipped: false,
    passed: 1 + biz.passed,
    failed: biz.failed + (missingBusiness ? 1 : 0),
    notRun: 0,
    cases: [readinessCase, ...biz.cases],
    failures,
    latencyStats: null,
  };
}

async function verifyRunningService({ runtime, healthPath, contract, cases, startedAt, syntheticTestEnv, restartRuntime, verifyStartupFail }) {
  const res = await runtime.request({ method: 'GET', path: healthPath });
  const readinessOk = res.status >= 200 && res.status < 300;
  const readinessCase = buildReadinessCase(healthPath, res.status, readinessOk, Date.now() - startedAt);
  if (!readinessOk) return buildUnavailableHttpSuite(readinessCase, healthPath, res.status, cases.length);
  const problem = validateBusinessContract(contract);
  const biz = !problem
    ? await runMultiStackBusinessCases({ runtime, businessCases: cases, syntheticTestEnv, restartRuntime, verifyStartupFail })
    : { ok: false, passed: 0, failed: 0, cases: [], failures: [] };
  return finalizeHttpProcessResult({ readinessCase, biz, problem });
}

export async function closeVerificationRuntime(runtime) {
  if (!runtime || typeof runtime.stop !== 'function') return { terminationConfirmed: false };
  try {
    // In-process adapters may resolve without a receipt. A rejected promise
    // or an explicit negative receipt must never be upgraded to success.
    const result = await runtime.stop();
    return {
      terminationConfirmed: result !== false && result?.terminationConfirmed !== false,
      sourceUnchanged: result?.sourceUnchanged !== false,
    };
  } catch {
    return { terminationConfirmed: false };
  }
}

export async function checkedSourceHash(workspace, policy, sourceHash) {
  try {
    const files = await readProjectFiles(workspace, policy);
    return computeSourceHash(files, policy) === sourceHash;
  } catch {
    // A missing, invalid or unreadable tree cannot be tied to the candidate.
    return false;
  }
}

function unavailableResult(healthPath, startedAt, notRun, err) {
  return {
    ok: false, readinessOk: false, runtimeFailure: true, businessVerified: 0, skipped: false, passed: 0, failed: 1, notRun,
    cases: [buildReadinessCase(healthPath, null, false, Date.now() - startedAt)],
    failures: [{ name: 'healthcheck', message: err?.message || 'HTTP runtime failed' }],
    latencyStats: null,
  };
}

export function validStartupFailure(probe) {
  return Boolean(probe.exited && !probe.spawnError && !probe.signal && Number.isInteger(probe.code)
    && probe.code > 0 && [probe.stderr, probe.stdout].some(value => value?.trim()));
}

export async function runHttpProcessVerification({ workspace, stackProfile, contract, startRuntime, signal }) {
  let runtime;
  let result;
  let receipt;
  const startedAt = Date.now();
  const healthPath = stackProfile.commands?.healthcheckPath || '/healthz';
  const cases = normalizeBusinessCases(contract?.businessCases);
  const syntheticTestEnv = buildSyntheticTestEnv(contract);
  const start = startRuntime ?? startRuntimeForProfile;
  const startOne = () => start({ workspace, profile: stackProfile, signal, syntheticTestEnv });
  const restartRuntime = async () => {
    const prev = await closeVerificationRuntime(runtime);
    if (!prev.terminationConfirmed) throw new Error('重启前未能确认旧服务进程退出');
    runtime = await startOne();
    const probe = await runtime.request({ method: 'GET', path: healthPath });
    if (probe.status < 200 || probe.status >= 300) throw new Error(`重启后健康检查返回 HTTP ${probe.status}`);
    return runtime;
  };
  const verifyStartupFail = async omitKeys => {
    const startCmd = stackProfile.commands?.start;
    if (!startCmd || !stackProfile.stack?.supportsNative) {
      return { ok: false, code: null, error: '当前运行环境不支持本地启动失败探针' };
    }
    const filteredEnv = Object.fromEntries(
      Object.entries(syntheticTestEnv).filter(([k]) => !omitKeys.includes(k)),
    );
    const probe = await probeNativeStartupExit({ workspace, startCommand: startCmd, syntheticTestEnv: filteredEnv });
    if (!validStartupFailure(probe)) {
      return { ok: false, code: probe.code, error: `缺少 ${omitKeys.join(',')} 时进程未 fail-closed 退出（exited=${probe.exited}, code=${probe.code}）` };
    }
    return { ok: true, code: probe.code, stderr: probe.stderr };
  };
  try {
    runtime = await startOne();
    result = await verifyRunningService({ runtime, healthPath, contract, cases, startedAt, syntheticTestEnv, restartRuntime, verifyStartupFail });
  } catch (err) {
    result = unavailableResult(healthPath, startedAt, cases.length, err);
  } finally {
    receipt = await closeVerificationRuntime(runtime);
  }
  const ok = result.ok && receipt.terminationConfirmed && receipt.sourceUnchanged !== false;
  return { ...result, ...receipt, ok };
}
