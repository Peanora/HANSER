import { createHmac } from 'node:crypto';
import { createStepEvidenceRecord } from '../../core/contracts.mjs';
import { formattedMarker, isDeliveryReplay } from './http-readback.mjs';

const HEALTH_PATH_RE = /^\/(?:api\/)?(?:healthz?|readyz?|livez?)\/?$/iu;
const TEMPLATE_VAR_RE = /\{\{([a-zA-Z][a-zA-Z0-9_]{0,31})\}\}/gu;

export function isHealthOnlyPath(routePath) {
  return HEALTH_PATH_RE.test(String(routePath || '').trim().split(/[?#]/u)[0]);
}

function normalizeBodyText(raw) {
  if (raw == null) return '';
  if (Buffer.isBuffer(raw)) return raw.toString('utf8');
  return typeof raw === 'string' ? raw : JSON.stringify(raw);
}

export function containsEntityValue(value, marker) {
  if (value == null) return false;
  if (typeof value !== 'object') return String(value) === String(marker);
  return Object.values(value).some(v => containsEntityValue(v, marker));
}

function bodyHasMarker(bodyText, marker) {
  let parsed;
  try { parsed = JSON.parse(bodyText); } catch { return bodyText.includes(String(marker)); }
  return containsEntityValue(parsed, marker);
}

function countValue(value, target) {
  if (value === null || typeof value !== 'object') return Number(value === target);
  return Object.values(value).reduce((n, child) => n + countValue(child, target), 0);
}

function matchesJson(body, checks) {
  let data;
  try { data = JSON.parse(body); } catch { return false; }
  return checks.every(check => {
    if (Object.hasOwn(check, 'value')) return countValue(data, check.value) === check.count;
    const value = readJsonPath(data, check.path);
    if (Object.hasOwn(check, 'equals')) return value === check.equals;
    return Array.isArray(value) && value.length === check.length;
  });
}

function extractBodyMatchError(bodyText, spec, syntheticTestEnv) {
  if (spec.expectJson && !matchesJson(bodyText, spec.expectJson)) return '响应 JSON 字段、数组长度或值出现次数与断言不一致';
  if (spec.expectContains != null && !bodyHasMarker(bodyText, spec.expectContains)) {
    return `响应内容缺少预期实体特征「${spec.expectContains}」`;
  }
  if (spec.expectNotContains != null && bodyHasMarker(bodyText, spec.expectNotContains)) {
    return `响应内容仍包含已应移除的实体特征「${spec.expectNotContains}」`;
  }
  for (const envKey of Array.isArray(spec.expectNotContainsEnv) ? spec.expectNotContainsEnv : []) {
    const secretVal = syntheticTestEnv?.[envKey];
    if (secretVal && bodyText.includes(secretVal)) {
      return `响应内容泄露了受保护环境变量 ${envKey} 的明文值`;
    }
  }
  return null;
}

function matchesExpectedStatus(actual, expected) {
  if (Array.isArray(expected)) return expected.includes(actual);
  if (Number.isInteger(expected)) return actual === expected;
  return actual >= 200 && actual < 300;
}

function resolveTemplateValue(value, vars) {
  if (typeof value === 'string') {
    return value.replace(TEMPLATE_VAR_RE, (_, key) => {
      if (!Object.hasOwn(vars, key)) throw Error('前序响应未捕获变量 ' + key);
      return String(vars[key]);
    });
  }
  if (Array.isArray(value)) return value.map(item => resolveTemplateValue(item, vars));
  if (value && typeof value === 'object' && !Buffer.isBuffer(value)) {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = resolveTemplateValue(v, vars);
    return out;
  }
  return value;
}

function readJsonPath(obj, dotPath) {
  let cur = obj;
  for (const part of String(dotPath).replace(/^\$\./u, '').split('.')) {
    if (cur == null || typeof cur !== 'object' || !Object.hasOwn(cur, part)) return undefined;
    cur = cur[part];
  }
  return cur;
}

function applyCaptures(bodyText, capture, vars) {
  if (!capture || typeof capture !== 'object') return;
  let parsed;
  try { parsed = JSON.parse(bodyText); } catch { return '捕获变量需要有效的 JSON 响应'; }
  const values = Object.create(null);
  for (const [varName, jsonPath] of Object.entries(capture)) {
    const val = readJsonPath(parsed, jsonPath);
    if (/(?:^|\.)confirmationToken$/u.test(jsonPath) && typeof val !== 'string') return '确认令牌须为非空字符串 ' + varName;
    if (val == null || typeof val === 'object' || !String(val).trim()) return '响应未提供有效的捕获变量 ' + varName;
    if (String(val).match(TEMPLATE_VAR_RE)) return '响应捕获变量仍为占位符 ' + varName;
    values[varName] = String(val);
  }
  Object.assign(vars, values);
}

function buildSizedPayload(sizeBytes, body) {
  // Expand templates first. JSON permits trailing whitespace. Sign precisely
  // these UTF-8 bytes, including padding, without replacing business fields.
  if (body !== undefined) {
    const raw = typeof body === 'string' ? body : JSON.stringify(body);
    const padding = sizeBytes - Buffer.byteLength(raw, 'utf8');
    if (padding < 0) throw Error('原始请求正文超过 bodySizeBytes，不能截断业务数据');
    return raw + ' '.repeat(padding);
  }
  const prefix = '{"pad":"';
  const suffix = '"}';
  const overhead = Buffer.byteLength(prefix + suffix, 'utf8');
  if (sizeBytes <= overhead) return 'a'.repeat(sizeBytes);
  return prefix + 'a'.repeat(sizeBytes - overhead) + suffix;
}

function formatSignTimestamp(format, offsetSec) {
  const nowMs = Date.now() + (offsetSec || 0) * 1000;
  if (format === 'unix_ms') return String(Math.floor(nowMs));
  if (format === 'iso') return new Date(nowMs).toISOString();
  return String(Math.floor(nowMs / 1000));
}

function prepareRequestPayload(item, syntheticTestEnv) {
  const headers = item.headers ? { ...item.headers } : {};
  let body = item.bodySizeBytes ? buildSizedPayload(item.bodySizeBytes, item.body) : item.body;
  if (item.bodySizeBytes && !Object.keys(headers).some(k => k.toLowerCase() === 'content-type')) {
    headers['content-type'] = 'application/json';
  }
  if (!item.sign) return { headers, body };
  const secret = syntheticTestEnv?.[item.sign.secretEnv];
  if (!secret) throw new Error(`缺少签名所需的临时测试环境变量：${item.sign.secretEnv}`);
  const rawBody = typeof body === 'string' ? body : JSON.stringify(body ?? {});
  const ts = formatSignTimestamp(item.sign.timestampFormat, item.sign.timestampOffsetSec);
  const payload = item.sign.payloadFormat.replace('{timestamp}', ts).replace('{rawBody}', () => rawBody);
  const digest = createHmac('sha256', secret).update(Buffer.from(payload, 'utf8')).digest('hex');
  headers[item.sign.signatureHeader] = `${item.sign.signaturePrefix || ''}${digest}`;
  if (item.sign.timestampHeader) headers[item.sign.timestampHeader] = ts;
  if (!Object.keys(headers).some(k => k.toLowerCase() === 'content-type')) headers['content-type'] = 'application/json';
  body = item.sign.tamperBody ? `${rawBody} ` : rawBody;
  return { headers, body };
}

function buildStepFromRequest(stepIndex, phase, req, res, durationMs) {
  const headers = req.headers && typeof req.headers === 'object' ? req.headers : {};
  const hasAuth = Boolean(
    req.hasAuth
    || Object.keys(headers).some(k => /^(?:authorization|cookie|x-session-token|x-auth-token)$/iu.test(k)),
  );
  return createStepEvidenceRecord({
    stepIndex, phase, method: req.method || 'GET',
    pathTemplate: (req.path || '/').split('?')[0],
    principalAlias: req.principalAlias ?? null, hasAuth,
    status: res?.status ?? null, durationMs,
  });
}

function requestOptsFromSpec(spec) {
  const method = spec.method || 'GET';
  return {
    method,
    path: spec.path,
    headers: spec.headers,
    ...(method !== 'GET' && spec.body !== undefined ? { body: spec.body } : {}),
  };
}

function transitionMatches(text, read, expected) {
  if (!read.transition) return true;
  try { return readJsonPath(JSON.parse(text), read.transition.path) === expected; } catch { return false; }
}

function exactlyOneReply(text, marker) {
  try { return countValue(JSON.parse(text), marker) === 1; } catch { return false; }
}

function matchesDerivedReply(item, text) {
  const marker = item.readback.expectContains;
  if (isDeliveryReplay(item)) return exactlyOneReply(text, marker);
  if (!formattedMarker(item, marker)) return true;
  try { return containsEntityValue(JSON.parse(text), marker); } catch { return text === marker; }
}

async function runSingleReadback(runtime, item, stepIndex, requestLog, statuses) {
  const readback = item.readback;
  const startedAt = Date.now();
  const res = await runtime.request(requestOptsFromSpec(readback));
  const durationMs = Date.now() - startedAt;
  const step = buildStepFromRequest(stepIndex, 'readback', readback, res, durationMs);
  requestLog.push(step);
  if (res.status) statuses[res.status] = (statuses[res.status] ?? 0) + 1;
  const bodyText = normalizeBodyText(res.body);
  if (!matchesExpectedStatus(res.status, readback.expectedStatus ?? 200)) {
    return {
      ok: false, persisted: false,
      error: `回读 ${step.method} ${step.path} 返回 HTTP ${res.status}，预期 ${readback.expectedStatus ?? 200}`,
    };
  }
  if (!transitionMatches(bodyText, readback, readback.expectContains))
    return { ok: false, persisted: false, error: '回读目标字段未变为预期状态' };
  if (!matchesDerivedReply(item, bodyText))
    return { ok: false, persisted: false, error: '回读缺少完整的格式化业务值' };
  const contentError = extractBodyMatchError(bodyText, readback);
  if (contentError) {
    return { ok: false, persisted: false, error: `回读校验失败（未实际落库或未生效）：${contentError}` };
  }
  const verified = Boolean(readback.expectContains || readback.expectNotContains);
  return { ok: verified, persisted: verified, error: verified ? null : '回读缺少实体内容断言' };
}

function buildBusinessCaseResult(item, { passed, durationMs, requestLog, statuses, persisted, error, extraObservations = {} }) {
  return {
    id: item.id || null,
    name: item.name || `${item.method || 'GET'} ${item.path || '/'}`,
    reqIds: Array.isArray(item.reqIds) ? item.reqIds : [],
    nfrIds: Array.isArray(item.nfrIds) ? item.nfrIds : [],
    matrixIds: Array.isArray(item.matrixIds) ? item.matrixIds : [],
    evidencePurpose: 'business',
    isReadinessProbe: false,
    passed,
    skipped: false,
    durationMs,
    recordedRequests: requestLog.length,
    requestLog,
    observations: {
      statuses,
      persisted,
      readbackVerified: Boolean(item.readback && persisted),
      responseAssertions: passed ? [item, item.readback].filter(rule => rule &&
        (rule.expectContains != null || rule.expectNotContains != null || rule.expectJson?.length ||
          rule.expectNotContainsEnv?.length || rule.capture && Object.keys(rule.capture).length)).length : 0,
      ...extraObservations,
    },
    ...(error ? { error } : {}),
  };
}

function expectedTransition(item) {
  const statuses = [item.expectedStatus].flat();
  if (!item.readback || statuses.some(status => status >= 300)) return null;
  if (isDeliveryReplay(item)) return 'replay';
  if (item.noSideEffect) return null;
  if (item.method === 'DELETE') return 'remove';
  if (['POST', 'PUT', 'PATCH'].includes(item.method) && item.readback.expectContains) return 'write';
  return null;
}

function skipRestartBaseline(item) {
  return item.restartBefore && !isDeliveryReplay(item) && !item.readback.transition && !formattedMarker(item, item.readback.expectContains);
}

function checkBaseline(body, read, transition, repeatedWrite) {
  if (transition === 'replay') return exactlyOneReply(body, read.expectContains) ? null : '重复投递前应恰有一条原回复';
  if (read.transition) return transitionMatches(body, read, read.transition.from) ? null : '写入前目标字段不符合预期状态';
  if (transition === 'remove' && !bodyHasMarker(body, read.expectNotContains)) return '删除前未读到目标记录，无法证明删除生效';
  if (transition === 'write' && !repeatedWrite && bodyHasMarker(body, read.expectContains)) {
    return { reasonCode: 'ambiguous_write_baseline', message: '写入前已有目标值，需为新增或更新选择可区分的测试数据' };
  }
  return null;
}

async function verifyInitialState(runtime, item, requestLog, statuses, repeatedWrite) {
  const transition = expectedTransition(item);
  if (!transition || skipRestartBaseline(item)) return null;
  const read = item.readback;
  const start = Date.now();
  const response = await runtime.request(requestOptsFromSpec(read));
  requestLog.push(buildStepFromRequest(0, 'setup', read, response, Date.now() - start));
  statuses[response.status] = (statuses[response.status] ?? 0) + 1;
  if (transition === 'write' && response.status === 404 && !read.transition) return null;
  if (!matchesExpectedStatus(response.status, read.expectedStatus)) return '无法确认写入前的实体状态';
  return checkBaseline(normalizeBodyText(response.body), read, transition, repeatedWrite);
}

function concurrentBodyError(entries, winners, item, env) {
  const protectedKeys = new Set([...(item.expectNotContainsEnv ?? []), ...Object.keys(env ?? {})]);
  const expected = { ...item, expectNotContainsEnv: [...protectedKeys] };
  const forbidden = { ...expected, expectContains: null, expectJson: null };
  for (const { res } of entries) {
    const text = normalizeBodyText(res.body);
    if (item.expectNotContains != null && text.includes(String(item.expectNotContains))) return '并发响应包含禁止内容';
    const error = extractBodyMatchError(text, winners.includes(res) ? expected : forbidden, env);
    if (error) return error;
  }
  return null;
}

export async function runConcurrentAction(runtime, item, actionReq, requestLog, statuses, vars, syntheticTestEnv) {
  const count = item.concurrency;
  const entries = await Promise.all(Array.from({ length: count }, async () => {
    const t0 = Date.now();
    const res = await runtime.request({
      method: actionReq.method, path: actionReq.path, headers: actionReq.headers,
      ...(actionReq.body !== undefined ? { body: actionReq.body } : {}),
    });
    return { res, durationMs: Date.now() - t0 };
  }));
  let winners = [];
  let conflicts = 0;
  for (const { res, durationMs } of entries) {
    requestLog.push(buildStepFromRequest(requestLog.length, 'action', actionReq, res, durationMs));
    if (res.status) statuses[res.status] = (statuses[res.status] ?? 0) + 1;
    if (matchesExpectedStatus(res.status, item.expectedStatus)) winners.push(res);
    else if (item.conflictStatus && res.status === item.conflictStatus) conflicts += 1;
  }
  const error = concurrentBodyError(entries, winners, item, syntheticTestEnv);
  if (error) return { ok: false, error };
  if (item.conflictStatus) {
    if (winners.length !== 1 || conflicts !== count - 1) {
      return { ok: false, error: `并发请求预期 1 次 ${item.expectedStatus} + ${count - 1} 次 ${item.conflictStatus}，实际状态分布 ${JSON.stringify(statuses)}` };
    }
  } else if (winners.length !== count) {
    return { ok: false, error: `并发请求预期全部返回 ${JSON.stringify(item.expectedStatus)}，实际状态分布 ${JSON.stringify(statuses)}` };
  }
  const bodyText = normalizeBodyText(winners[0].body);
  const captureError = applyCaptures(bodyText, item.capture, vars);
  return captureError ? { ok: false, error: captureError } : { ok: true };
}

async function runSingleAction(runtime, item, actionReq, requestLog, statuses, vars, syntheticTestEnv) {
  const t0 = Date.now();
  const res = await runtime.request({
    method: actionReq.method, path: actionReq.path, headers: actionReq.headers,
    ...(actionReq.body !== undefined ? { body: actionReq.body } : {}),
  });
  const step = buildStepFromRequest(requestLog.length, 'action', actionReq, res, Date.now() - t0);
  requestLog.push(step);
  if (res.status) statuses[res.status] = (statuses[res.status] ?? 0) + 1;
  if (!matchesExpectedStatus(res.status, item.expectedStatus)) {
    return { ok: false, error: `${step.method} ${step.path} 返回 HTTP ${res.status}，预期 ${JSON.stringify(item.expectedStatus ?? '2xx')}` };
  }
  const bodyText = normalizeBodyText(res.body);
  const bodyError = extractBodyMatchError(bodyText, item, syntheticTestEnv);
  if (bodyError) return { ok: false, error: bodyError };
  const captureError = applyCaptures(bodyText, item.capture, vars);
  return captureError ? { ok: false, error: captureError } : { ok: true };
}

async function runStartupFailCheck(ctx, item, startedAt) {
  if (typeof ctx.verifyStartupFail !== 'function') {
    return buildBusinessCaseResult(item, { passed: false, durationMs: Date.now() - startedAt, requestLog: [], statuses: {}, persisted: null, error: '当前运行器不支持启动失败探针' });
  }
  const probe = await ctx.verifyStartupFail(item.startupFailOmitEnv);
  const durationMs = Date.now() - startedAt;
  const step = createStepEvidenceRecord({
    stepIndex: 0, phase: 'action', method: 'SPAWN', pathTemplate: '/startup-fail-check',
    principalAlias: null, hasAuth: false, status: probe.code ?? null, durationMs,
  });
  return buildBusinessCaseResult(item, {
    passed: Boolean(probe.ok), durationMs, requestLog: [step],
    statuses: probe.code != null ? { [probe.code]: 1 } : {},
    persisted: null, error: probe.ok ? null : (probe.error || '启动失败探针未通过'),
    extraObservations: { startupFailExitCode: probe.code ?? null },
  });
}

async function executeOneBusinessCase(ctx, item, repeatedWrite) {
  const startedAt = Date.now();
  if (item.startupFailOmitEnv?.length) return runStartupFailCheck(ctx, item, startedAt);
  const requestLog = [];
  const statuses = {};
  const extraObservations = {};
  if (item.restartBefore) {
    if (typeof ctx.restartRuntime !== 'function') {
      return buildBusinessCaseResult(item, { passed: false, durationMs: Date.now() - startedAt, requestLog, statuses, persisted: false, error: '当前运行器不支持进程重启验证' });
    }
    ctx.beforeRestart = null;
    ctx.runtime = await ctx.restartRuntime();
    ctx.beforeRestart = ctx.reads;
    ctx.reads = new Map();
    ctx.restartCaseId = item.id;
  }
  const problem = await verifyInitialState(ctx.runtime, item, requestLog, statuses, repeatedWrite);
  if (problem) {
    return {
      ...buildBusinessCaseResult(item, {
        passed: false, durationMs: Date.now() - startedAt, requestLog, statuses, persisted: null, error: problem.message ?? problem, extraObservations,
      }),
      ...(problem.reasonCode ? { reasonCode: problem.reasonCode } : {}),
    };
  }
  const prepared = prepareRequestPayload(item, ctx.syntheticTestEnv);
  const actionReq = {
    method: item.method || 'GET', path: item.path || '/',
    headers: prepared.headers, body: prepared.body,
    principalAlias: item.principalAlias ?? null, hasAuth: item.hasAuth,
  };
  if (item.concurrency >= 2) extraObservations.concurrentWrites = item.concurrency;
  const action = item.concurrency >= 2
    ? await runConcurrentAction(ctx.runtime, item, actionReq, requestLog, statuses, ctx.state.vars, ctx.syntheticTestEnv)
    : await runSingleAction(ctx.runtime, item, actionReq, requestLog, statuses, ctx.state.vars, ctx.syntheticTestEnv);
  if (!action.ok) {
    return buildBusinessCaseResult(item, { passed: false, durationMs: Date.now() - startedAt, requestLog, statuses, persisted: false, error: action.error, extraObservations });
  }
  if (item.readback) {
    const rb = await runSingleReadback(ctx.runtime, item, requestLog.length, requestLog, statuses);
    return buildBusinessCaseResult(item, { passed: rb.ok, durationMs: Date.now() - startedAt, requestLog, statuses, persisted: rb.persisted, error: rb.error, extraObservations });
  }
  return buildBusinessCaseResult(item, { passed: true, durationMs: Date.now() - startedAt, requestLog, statuses, persisted: null, error: null, extraObservations });
}

// Keep this evidence local to one ordered run. A later case may prove a
// value observed before the restart, but never one first seen afterwards.
function observeRead(ctx, item, result) {
  if (!result.passed || item.startupFailOmitEnv) return;
  // A request that itself initiated and passed a real restart probe also
  // covers rejection of a replay. Only later reads require a matching baseline.
  if (item.restartBefore) {
    result.observations.restartReads = 1;
    result.observations.restartCaseId = ctx.restartCaseId;
  }
  const direct = item.method === 'GET' || item.readOnly;
  const read = direct ? item : item.readback;
  if (!read?.expectContains || ![read.expectedStatus ?? 200].flat().every(n => n >= 200 && n < 300)) return;
  const key = JSON.stringify([read.method, read.path, read.headers, read.body, read.expectContains]);
  const baselineCaseId = ctx.beforeRestart?.get(key);
  if (direct && baselineCaseId) {
    result.observations.restartReads = 1;
    result.observations.restartCaseId = ctx.restartCaseId;
    result.observations.baselineCaseId = baselineCaseId;
  }
  ctx.reads.set(key, item.id);
}

function writeIdentity(item, vars) {
  const resolved = resolveTemplateValue(item, vars);
  if (expectedTransition(resolved) !== 'write') return null;
  return JSON.stringify([resolved.method, resolved.path, resolved.headers, resolved.body, resolved.readback]);
}

async function executeWithBaseline(ctx, item) {
  const key = writeIdentity(item, ctx.state.vars);
  const repeat = Boolean(key && ctx.state.lastProvenWrite === key);
  if (item.method !== 'GET') ctx.state.lastProvenWrite = null;
  const resolved = resolveTemplateValue(item, ctx.state.vars);
  const result = await executeOneBusinessCase(ctx, resolved, repeat);
  observeRead(ctx, resolved, result);
  if (key && result.passed) ctx.state.lastProvenWrite = key;
  return result;
}

async function runSafeBusinessCase(ctx, item) {
  try {
    const result = await executeWithBaseline(ctx, item);
    if (!result.passed) invalidateCaptures(ctx, item);
    return result;
  } catch (err) {
    invalidateCaptures(ctx, item);
    const message = err?.message || 'Business request failed';
    return buildBusinessCaseResult(item, {
      passed: false, durationMs: 0, requestLog: [], statuses: {}, persisted: false, error: message,
    });
  }
}

function invalidateCaptures(ctx, item) {
  for (const name of Object.keys(item.capture ?? {})) delete ctx.state.vars[name];
}

/**
 * Run frozen multi-stack HTTP business cases (action + entity readback) against
 * an already-started runtime, separate from /healthz readiness probing.
 */
export async function runMultiStackBusinessCases({ runtime, businessCases = [], syntheticTestEnv = {}, restartRuntime = null, verifyStartupFail = null }) {
  const cases = [];
  const failures = [];
  const ctx = { runtime, syntheticTestEnv, restartRuntime, verifyStartupFail, reads: new Map(), state: { lastProvenWrite: null, vars: {} } };
  for (const item of Array.isArray(businessCases) ? businessCases : []) {
    if (!item?.path || isHealthOnlyPath(item.path)) continue;
    const result = await runSafeBusinessCase(ctx, item);
    cases.push(result);
    if (!result.passed) failures.push({ name: result.name, message: result.error || 'Business check failed' });
  }
  const passed = cases.filter(c => c.passed).length;
  const failed = cases.length - passed;
  return { ok: cases.length > 0 && failed === 0, passed, failed, cases, failures };
}
