import { extractCaseIds } from '../reports/matrix-verification.mjs';
import { containsEntityValue, isHealthOnlyPath } from './http-business-runner.mjs';
import { formattedMarker, isDeliveryReplay, priorDelivery, validTransition } from './http-readback.mjs';

const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
const CONTENT_HEADERS = new Set([
  'accept', 'content-type', 'if-match', 'if-none-match',
  'idempotency-key', 'x-idempotency-key', 'x-request-id',
  'x-delivery-id', 'x-github-delivery', 'x-github-event', 'x-event-type',
  'x-webhook-id', 'x-webhook-event', 'x-webhook-timestamp',
  'x-webhook-signature', 'x-hub-signature-256', 'x-signature-256', 'x-timestamp',
]);
const SAFE_ENV_KEY_RE = /^[A-Z][A-Z0-9_]{1,63}$/u;
const SAFE_VAR_RE = /^[a-zA-Z][a-zA-Z0-9_]{0,31}$/u;
const SAFE_PATH_RE = /^[a-zA-Z0-9_.-]{1,64}$/u;
const SIGN_FORMATS = new Set(['{rawBody}', '{timestamp}.{rawBody}', '{timestamp}:{rawBody}', '{timestamp}\n{rawBody}']);
const TS_FORMATS = new Set(['unix_seconds', 'unix_ms', 'iso']);
const TEMPLATE_VAR_RE = /\{\{([a-zA-Z][a-zA-Z0-9_]{0,31})\}\}/gu;
const MAX_CONCURRENCY = 32;
const MAX_GENERATED_BODY_BYTES = 2 * 1024 * 1024;
const string = value => typeof value === 'string' ? value.trim() : '';
const list = value => Array.isArray(value) ? value : [];

function localRoute(raw) {
  const path = string(raw);
  if (!/^\/(?!\/)/u.test(path) || /[\\#\s]/u.test(path)) return false;
  const url = new URL(path, 'http://localhost');
  let decoded;
  try { decoded = decodeURIComponent(url.pathname); } catch { return false; }
  if (/[\\\s#?]/u.test(decoded) || decoded.includes('..') || decoded.startsWith('//')) return false;
  return url.origin === 'http://localhost' && !isHealthOnlyPath(decoded)
    && ![...url.searchParams.keys()].some(k => /secret|token|password|api.?key|cookie/iu.test(k));
}

function validHeaders(headers) {
  if (headers == null) return true;
  return typeof headers === 'object' && !Array.isArray(headers)
    && Object.entries(headers).every(([key, val]) => CONTENT_HEADERS.has(key.toLowerCase()) && string(val) && !/[\r\n]/u.test(val));
}

function validStatus(status) {
  const codes = Array.isArray(status) ? status : [status];
  return codes.length && codes.every(n => Number.isInteger(n) && n >= 200 && n < 600);
}

function hasEmbeddedCredential(value) {
  if (typeof value === 'string') {
    return /\bBearer\s+\S+|(?:^|[?&{\s,])["']?(?:authorization|cookie|access[_-]?token|api[_-]?key|client[_-]?secret|refresh[_-]?token)["']?\s*[:=]/iu.test(value);
  }
  if (!value || typeof value !== 'object') return false;
  return Object.entries(value).some(([key, child]) =>
    /^(?:authorization|cookie|(?:access|refresh|auth|session)?[_-]?token|api[_-]?key|client[_-]?secret|private[_-]?key)$/iu.test(key)
      || hasEmbeddedCredential(child));
}

function validSignParts({ algorithm, secretEnv, signatureHeader, timestampHeader, timestampFormat, payloadFormat, signaturePrefix, offset }) {
  if (algorithm !== 'hmac-sha256' || !SAFE_ENV_KEY_RE.test(secretEnv)) return false;
  if (!CONTENT_HEADERS.has(signatureHeader.toLowerCase())) return false;
  if (timestampHeader && !CONTENT_HEADERS.has(timestampHeader.toLowerCase())) return false;
  if (!TS_FORMATS.has(timestampFormat) || !SIGN_FORMATS.has(payloadFormat)) return false;
  return Number.isFinite(offset) && !/[\r\n]/u.test(signaturePrefix) && signaturePrefix.length <= 32;
}

function normalizeSign(raw) {
  if (raw == null) return { ok: true, value: null };
  if (typeof raw !== 'object' || Array.isArray(raw)) return { ok: false };
  const parts = {
    algorithm: string(raw.algorithm || 'hmac-sha256').toLowerCase(),
    secretEnv: string(raw.secretEnv),
    signatureHeader: string(raw.signatureHeader),
    timestampHeader: string(raw.timestampHeader),
    timestampFormat: string(raw.timestampFormat || 'unix_seconds').toLowerCase(),
    payloadFormat: typeof raw.payloadFormat === 'string' && raw.payloadFormat ? raw.payloadFormat : '{rawBody}',
    signaturePrefix: typeof raw.signaturePrefix === 'string' ? raw.signaturePrefix : '',
    offset: raw.timestampOffsetSec == null ? 0 : Number(raw.timestampOffsetSec),
  };
  if (!validSignParts(parts)) return { ok: false };
  return {
    ok: true,
    value: {
      algorithm: parts.algorithm, secretEnv: parts.secretEnv,
      signatureHeader: parts.signatureHeader, signaturePrefix: parts.signaturePrefix,
      ...(parts.timestampHeader ? { timestampHeader: parts.timestampHeader, timestampFormat: parts.timestampFormat } : {}),
      ...(parts.offset ? { timestampOffsetSec: Math.trunc(parts.offset) } : {}),
      payloadFormat: parts.payloadFormat,
      ...(raw.tamperBody ? { tamperBody: true } : {}),
    },
  };
}

function normalizeCapture(raw) {
  if (raw == null) return { ok: true, value: null };
  if (typeof raw !== 'object' || Array.isArray(raw)) return { ok: false };
  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    const key = string(k);
    const val = string(v).replace(/^\$\./u, '');
    if (!SAFE_VAR_RE.test(key) || !SAFE_PATH_RE.test(val)) return { ok: false };
    out[key] = val;
  }
  return { ok: true, value: Object.keys(out).length ? out : null };
}

function applyNumericExtra(raw, method, extra) {
  if (raw.bodySizeBytes != null) {
    const n = Number(raw.bodySizeBytes);
    if (method === 'GET' || !Number.isInteger(n) || n < 1 || n > MAX_GENERATED_BODY_BYTES) return false;
    extra.bodySizeBytes = n;
  }
  if (raw.concurrency != null) {
    const c = Number(raw.concurrency);
    if (!Number.isInteger(c) || c < 2 || c > MAX_CONCURRENCY) return false;
    extra.concurrency = c;
  }
  if (raw.conflictStatus != null) {
    const cs = Number(raw.conflictStatus);
    if (!extra.concurrency || !Number.isInteger(cs) || cs < 400 || cs >= 600) return false;
    extra.conflictStatus = cs;
  }
  return true;
}

function normalizeEnvKeyList(raw) {
  if (raw == null) return { ok: true, value: null };
  if (!Array.isArray(raw) || !raw.length || raw.length > 8) return { ok: false };
  const keys = raw.map(string);
  if (!keys.every(k => SAFE_ENV_KEY_RE.test(k))) return { ok: false };
  return { ok: true, value: [...new Set(keys)] };
}

function applySecurityExtras(raw, extra) {
  const notEnv = normalizeEnvKeyList(raw.expectNotContainsEnv);
  const omitEnv = normalizeEnvKeyList(raw.startupFailOmitEnv);
  if (!notEnv.ok || !omitEnv.ok) return false;
  if (notEnv.value) extra.expectNotContainsEnv = notEnv.value;
  if (omitEnv.value) extra.startupFailOmitEnv = omitEnv.value;
  return true;
}

function normalizeExtraOptions(raw, method, reading) {
  if (reading) return readbackOptions(raw);
  const sign = normalizeSign(raw.sign);
  const capture = normalizeCapture(raw.capture);
  if (!sign.ok || !capture.ok) return { ok: false };
  const extra = {};
  if (sign.value) extra.sign = sign.value;
  if (capture.value) extra.capture = capture.value;
  if (raw.readOnly === true && method === 'POST') extra.readOnly = true;
  if (raw.noSideEffect === true && method === 'POST') extra.noSideEffect = true;
  if (raw.restartBefore === true) extra.restartBefore = true;
  if (!applySecurityExtras(raw, extra)) return { ok: false };
  return applyNumericExtra(raw, method, extra) ? { ok: true, extra } : { ok: false };
}

function readbackOptions(raw) {
  if (raw.transition === undefined) return { ok: true, extra: {} };
  const path = string(raw.transition?.path);
  const from = string(raw.transition?.from);
  if (!SAFE_PATH_RE.test(path) || !from || hasEmbeddedCredential(from)) return { ok: false };
  return { ok: true, extra: { transition: { path, from } } };
}

function validReadbackMethod(method, raw) {
  return method === 'GET' || (method === 'POST' && raw.body !== undefined);
}

function startupFailSpec(raw, reading) {
  if (reading || !Array.isArray(raw?.startupFailOmitEnv) || !raw.startupFailOmitEnv.length) return undefined;
  const omit = normalizeEnvKeyList(raw.startupFailOmitEnv);
  return omit.ok ? { method: 'GET', path: '/startup-fail-check', expectedStatus: 400, startupFailOmitEnv: omit.value } : null;
}

function validJsonCheck(check) {
  if (!check || typeof check !== 'object' || Object.keys(check).length !== 2) return false;
  const scalar = value => value === null || ['boolean', 'number', 'string'].includes(typeof value);
  const count = value => Number.isSafeInteger(value) && value >= 0;
  if (Object.hasOwn(check, 'value')) return scalar(check.value) && count(check.count);
  if (typeof check.path !== 'string' || !/^[\w-]+(\.[\w-]+)*$/u.test(check.path)) return false;
  return Object.hasOwn(check, 'equals') ? scalar(check.equals) : count(check.length);
}

function validJsonChecks(raw) {
  if (!raw) return false;
  if (raw.expectJson === undefined) return true;
  if (raw.startupFailOmitEnv?.length) return false;
  const checks = list(raw.expectJson);
  return checks.length > 0 && checks.length <= 32 && checks.every(validJsonCheck) && !hasEmbeddedCredential(checks);
}

function allowedMethod(method, raw, reading) {
  return METHODS.has(method) && (!reading || validReadbackMethod(method, raw));
}

function requestSpec(raw, reading) {
  if (!validJsonChecks(raw)) return null;
  const startup = startupFailSpec(raw, reading);
  if (startup !== undefined) return startup;
  if (!localRoute(raw?.path) || !validHeaders(raw.headers)) return null;
  if ([raw.body, raw.expectContains, raw.expectNotContains].some(hasEmbeddedCredential)) return null;
  const method = string(raw.method || 'GET').toUpperCase();
  if (!allowedMethod(method, raw, reading)) return null;
  const status = raw.expectedStatus ?? (reading ? 200 : null);
  if (!validStatus(status)) return null;
  const { ok, extra } = normalizeExtraOptions(raw, method, reading);
  if (!ok) return null;
  return { method, path: string(raw.path), expectedStatus: status, ...requestOptions(raw, method), ...extra };
}

function requestOptions(raw, method) {
  const result = {};
  if (raw.expectJson) result.expectJson = raw.expectJson;
  if (raw.headers) result.headers = { ...raw.headers };
  if (method !== 'GET' && raw.body !== undefined) result.body = raw.body;
  // Test for blank assertions without changing significant payload whitespace.
  if (string(raw.expectContains)) result.expectContains = raw.expectContains;
  if (string(raw.expectNotContains)) result.expectNotContains = raw.expectNotContains;
  return result;
}

function normalizeCase(raw, i) {
  const request = requestSpec(raw, false);
  if (!request) return null;
  const readback = raw.readback ? requestSpec(raw.readback, true) : null;
  if (raw.readback && !readback) return null;
  const ids = extractCaseIds(raw);
  const id = string(raw.id) || 'BIZ-' + (i + 1);
  return {
    id, name: string(raw.name) || id, ...ids, ...request,
    ...(readback ? { readback } : {}),
  };
}

function diagnoseExtraFailure(raw, method, reading) {
  if (!normalizeSign(raw.sign).ok) return 'sign 配置无效';
  if (!normalizeCapture(raw.capture).ok) return 'capture 映射无效';
  if (!normalizeExtraOptions(raw, method, reading).ok) return 'concurrency(2-32)/bodySizeBytes/expectNotContainsEnv 字段无效';
  return '格式无效';
}

function diagnoseRequestFailure(raw, reading) {
  if (!validJsonChecks(raw)) return 'expectJson 断言格式无效';
  if (startupFailSpec(raw, reading) === null) return 'startupFailOmitEnv 键名无效';
  if (!localRoute(raw?.path)) return 'path 非法或为健康探活路由';
  if (!validHeaders(raw.headers)) return 'headers 含不允许的请求头或格式错误';
  if ([raw.body, raw.expectContains, raw.expectNotContains].some(hasEmbeddedCredential)) return '包含受限凭据字段或令牌字面量';
  const method = string(raw.method || 'GET').toUpperCase();
  if (!METHODS.has(method) || (reading && !validReadbackMethod(method, raw))) return reading ? 'readback 方法须为 GET 或带 body 的 POST' : 'HTTP 方法不支持';
  const status = raw.expectedStatus ?? (reading ? 200 : null);
  if (!validStatus(status)) return 'expectedStatus 无效';
  return diagnoseExtraFailure(raw, method, reading);
}

export function diagnoseInvalidBusinessCases(rawList) {
  const out = [];
  for (const [i, raw] of list(rawList).entries()) {
    if (normalizeCase(raw, i)) continue;
    const rawId = string(raw?.id);
    const id = /^BIZ-[A-Z0-9_-]{1,24}$/iu.test(rawId) ? rawId : `BIZ-${i + 1}`;
    const reason = !requestSpec(raw, false)
      ? diagnoseRequestFailure(raw, false)
      : `readback: ${diagnoseRequestFailure(raw.readback, true)}`;
    out.push(`${id}(${reason})`);
  }
  return out;
}

export function normalizeBusinessCases(raw) {
  return list(raw).map(normalizeCase).filter(Boolean);
}

export function collectRuntimeEnvKeys(contract) {
  const rawKeys = [
    ...list(contract?.runtimeEnvKeys),
    ...list(contract?.businessCases).flatMap(c => [
      c?.sign?.secretEnv,
      ...list(c?.expectNotContainsEnv),
      ...list(c?.startupFailOmitEnv),
    ]),
  ];
  return [...new Set(rawKeys.map(string).filter(k => SAFE_ENV_KEY_RE.test(k)))].slice(0, 8);
}

function matchesAddress(item, declared) {
  const parts = declared.split(/\s+/u);
  if (parts[0].toUpperCase() !== item.method || !parts[1]) return false;
  const pathParts = path => path.split('?')[0].replace(/\/$/u, '').split('/');
  const actual = pathParts(item.path);
  const target = pathParts(parts[1]);
  return actual.length === target.length && target.every((v, i) =>
    v === actual[i] || (/^(?::[\w-]+|\{[\w-]+\})$/u.test(v) && Boolean(actual[i])));
}

function bodyContainsEntityValue(body, marker) {
  if (typeof body === 'string') {
    try { return containsEntityValue(JSON.parse(body), marker); } catch { return body.includes(String(marker)); }
  }
  return containsEntityValue(body, marker);
}

function successful(item) {
  return [item.expectedStatus].flat().every(n => n < 300);
}

function confirmationBody(body) {
  if (typeof body !== 'string') return body;
  try { return JSON.parse(body); } catch { return null; }
}

function consumesConfirmation(cases, index, name) {
  for (const next of cases.slice(index + 1)) {
    if (next.method === 'POST' && !next.readOnly && !next.noSideEffect && !next.bodySizeBytes
        && !isConfirmation(next) && confirmationBody(next.body)?.confirmationToken === '{{' + name + '}}') return true;
    if (Object.hasOwn(next.capture ?? {}, name)) break;
  }
  return false;
}

function isConfirmation(item) {
  return item.method === 'POST' && /\/confirmations\/?$/iu.test(item.path.split('?')[0]);
}

export function confirmsEntity(item, next) {
  if (!next || !successful(next) || !item.expectContains || !next.expectContains || next.bodySizeBytes) return false;
  if (next.method !== 'GET' && !next.readOnly) return false;
  if (!item.matrixIds.every(id => next.matrixIds.includes(id))) return false;
  const refs = collectReferencedVars([next.path, next.body]);
  return Object.entries(item.capture ?? {}).some(([name, path]) => refs.has(name) && /(?:^|[._-])(?:id|key|uuid)$|(?:Id|ID|Key|UUID)$/u.test(path))
    && bodyContainsEntityValue(item.body, next.expectContains);
}

function writeProofProblem(item, rows, next) {
  const read = item.readback;
  if (read && !successful(read)) return '回读应成功';
  if (read?.transition) return validTransition(item) ? null : '状态变化须对同一实体指定有效字段和不同的前后值';
  if (item.method === 'DELETE') return read?.expectNotContains ? null : '删除后须回读并确认原实体消失';
  if (!read) {
    if (!rows.some(row => row.stateful) && hasAssertion(item)) return null;
    if (confirmsEntity(item, next)) return null;
    return '写入缺少实体回读，无法证明持久化。请增加读回本次实体字段的 readback';
  }
  return null;
}

function writeProofIssue(cases, index, rows) {
  const item = cases[index];
  const message = writeProofProblem(item, rows, cases[index + 1]);
  if (message) return { code: 'readback', field: 'readback', message };
  const read = item.readback;
  if (isDeliveryReplay(item)) return priorDelivery(cases, index) ? null
    : { code: 'replay', field: 'readback', message: '重复投递须与前序成功写入的投递标识、查询目标和完整回读值一致' };
  if (!read || read.transition || item.method === 'DELETE' || (item.noSideEffect && read.expectNotContains)) return null;
  const fault = { code: 'readback_marker', field: 'readback.expectContains' };
  if (!read.expectContains) return { ...fault, message: '写入后须按目标实体进行回读' };
  if (item.body == null || bodyContainsEntityValue(item.body, read.expectContains) || formattedMarker(item, read.expectContains)) return null;
  return { ...fault, message: '回读断言须匹配本次请求的实体字段、包含完整业务值的格式化结果或同一实体的状态变化' };
}

function hasAssertion(item) {
  return Boolean(item.expectContains || item.expectNotContains || item.expectNotContainsEnv?.length || item.expectJson?.length);
}

function responseIssue(item, cases, index) {
  if (isConfirmation(item)) {
    const tokens = Object.entries(item.capture ?? {}).filter(([, path]) => /(?:^|\.)confirmationToken$/u.test(path));
    if (tokens.some(([name]) => consumesConfirmation(cases, index, name))) return null;
    return { code: 'confirmation', field: 'capture', message: '须捕获 confirmationToken 并在后续操作的 confirmationToken 字段中使用' };
  }
  if (hasAssertion(item)) return null;
  const kind = item.noSideEffect ? '无副作用请求' : '查询';
  return { code: 'assertion', field: 'expectContains', message: kind + '缺少响应内容断言，请提供可观察的响应值' };
}

function proofIssue(cases, index, rows) {
  const item = cases[index];
  if (item.startupFailOmitEnv?.length) return null;
  const codes = [item.expectedStatus].flat();
  if (codes.every(n => n >= 400)) {
    if (rows.some(row => row.inputType === 'positive'))
      return { code: 'negative', field: 'matrixIds', message: '拒绝用例不能代替正向业务' };
    return null;
  }
  if (!successful(item)) return { code: 'status', field: 'expectedStatus', message: '成功和失败须分别断言' };
  if (item.method === 'GET' || (!item.readback && (isConfirmation(item) || item.readOnly || item.noSideEffect)))
    return responseIssue(item, cases, index);
  return writeProofIssue(cases, index, rows);
}

function caseMatchesDeclaredRoute(c, route, allowReadback) {
  return matchesAddress(c, route)
    || Boolean(allowReadback && c.readback && matchesAddress(c.readback, route));
}

// A matrix row can name a second, read-only RPC next to a literal HTTP
// route. Freeze the exact selector AND its unique declared transport. Neither
// readbacks, payload text nor a prefix of the selector identify an operation.
function directSelector(item) {
  if (item.method !== 'POST' || !item.readOnly || !successful(item) || !item.expectContains) return null;
  let body = item.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { return null; }
  }
  const values = ['method', 'name', 'operation', 'op', 'tool'].map(k => body?.[k]).filter(v => v !== undefined);
  return values.length === 1 && typeof values[0] === 'string' ? values[0] : null;
}

function namedReads(row, description, rowRoutes, cases, routes) {
  if (row.inputType !== 'positive' || rowRoutes.length !== 1 || !rowRoutes[0].startsWith('GET ')) return [];
  const tokens = new Set(description.match(/(?<![\w./-])[a-zA-Z_][\w-]*(?:\.[a-zA-Z_][\w-]*)+(?![\w/-]|\.[\w-])/gu));
  const bindings = new Map();
  for (const item of cases) {
    const selector = directSelector(item);
    if (!tokens.has(selector) || !ownsRequirement(item, row.reqId ?? row.requirementId)) continue;
    const targets = bindings.get(selector) ?? new Set();
    for (const route of routes) if (matchesAddress(item, route)) targets.add(route);
    bindings.set(selector, targets);
  }
  return [...bindings].filter(([, targets]) => targets.size === 1)
    .map(([selector, targets]) => ({ selector, route: [...targets][0] }));
}

function matchesOperation(item, operation) {
  return directSelector(item) === operation.selector && matchesAddress(item, operation.route);
}

function ownsRequirement(item, reqId) {
  return item.reqIds.includes(reqId) || item.nfrIds.includes(reqId);
}

export function compatibleBusinessLink(item, row) {
  if (!ownsRequirement(item, row.reqId) || rowMismatch(row, item)) return false;
  return row.inputType !== 'positive' || Boolean(item.startupFailOmitEnv?.length) || successful(item);
}

function rowMismatch(row, item) {
  if (list(row.operations).some(op => matchesOperation(item, op))) return null;
  if (item.startupFailOmitEnv?.length) return row.startupFailure ? null : '不允许 startupFailOmitEnv，请核对启动失败场景的关联行';
  return transportMismatch(row, item, row.inputType !== 'positive');
}

function transportMismatch(row, item, allowReadback) {
  if (row.routes?.length > 1)
    return row.routes.some(r => caseMatchesDeclaredRoute(item, r, allowReadback)) ? null : '请求路径或方法与矩阵不同';
  if (row.route && !caseMatchesDeclaredRoute(item, row.route, allowReadback)) return '请求路径或方法与矩阵不同';
  if (row.verb && item.method !== row.verb
    && !(allowReadback && row.route && item.readback && matchesAddress(item.readback, row.route))) return '请求方法与矩阵不同';
  return null;
}

function collectReferencedVars(value, found = new Set()) {
  if (typeof value === 'string') {
    for (const m of value.matchAll(TEMPLATE_VAR_RE)) found.add(m[1]);
  } else if (Array.isArray(value)) {
    for (const item of value) collectReferencedVars(item, found);
  } else if (value && typeof value === 'object') {
    for (const child of Object.values(value)) collectReferencedVars(child, found);
  }
  return found;
}

function captureIssues(item, captured) {
  const issues = [];
  for (const field of ['path', 'headers', 'body', 'expectContains', 'expectNotContains', 'expectJson', 'readback']) {
    for (const name of collectReferencedVars(item[field])) {
      if (captured.has(name)) continue;
      const self = field === 'readback' && Object.hasOwn(item.capture ?? {}, name);
      const reason = self ? '回读在写入前建立基线，不能引用本次捕获的变量' : '引用了未在前序用例 capture 中声明的变量';
      issues.push({ code: self ? 'self_readback' : 'unbound', field, variable: name, message: reason + ' {{' + name + '}}' });
    }
  }
  for (const key of Object.keys(item.capture ?? {})) captured.add(key);
  return issues;
}

function caseIssues(item, rows, routes) {
  const issues = [];
  if (!rows.length || rows.length !== item.matrixIds.length)
    issues.push({ code: 'links', field: 'matrixIds', message: '未关联有效矩阵行' });
  for (const row of rows) {
    if (!ownsRequirement(item, row.reqId))
      issues.push({ code: 'requirement', field: 'reqIds', rowId: row.id, message: '需求与矩阵不一致' });
    const message = rowMismatch(row, item);
    if (message) issues.push({ code: 'row_route', field: 'matrixIds', rowId: row.id, message });
  }
  if (!item.startupFailOmitEnv?.length && routes.length && !routes.some(r => matchesAddress(item, r)))
    issues.push({ code: 'route', field: 'path', message: '未匹配规格中的路由' });
  if (routes.length && item.readback && !routes.some(r => matchesAddress(item.readback, r)))
    issues.push({ code: 'read_route', field: 'readback.path', message: '回读未匹配规格中的路由' });
  return issues;
}

function matrixProblem(contract, rows) {
  if (!rows.length || rows.some(r => !string(r?.id) || !string(r.reqId))) return '缺少有效的冻结业务矩阵';
  if (new Set(rows.map(r => r.id)).size !== rows.length) return '业务矩阵编号重复';
  if (!Array.isArray(contract.requirementIds)) return '缺少关联需求清单';
  const ids = new Set(contract.requirementIds);
  if (rows.some(r => !ids.has(r.reqId) && !/^NFR-/iu.test(r.reqId))) return '矩阵行缺少对应的需求';
  if (contract.requirementIds.some(id => !rows.some(r => r.reqId === id))) return '业务需求缺少对应矩阵行';
  return null;
}

function invalidCases(contract, raw) {
  const reasons = list(contract.invalidCaseReasons).length ? contract.invalidCaseReasons : diagnoseInvalidBusinessCases(raw);
  const message = '业务请求路径、请求头、方法、凭据或状态码无效';
  return (reasons.length ? reasons : ['']).map(reason => ({
    code: 'invalid', field: 'request', caseId: String(reason).match(/^BIZ-[A-Z0-9_-]+/iu)?.[0],
    message: reason ? message + '：' + reason : message,
  }));
}

function coverageIssues(rows, cases) {
  const missing = [];
  for (const row of rows) {
    const linked = cases.filter(c => c.matrixIds.includes(row.id) && compatibleBusinessLink(c, row));
    if (!linked.length || (row.operations?.length && !linked.some(c => matchesAddress(c, row.route))))
      missing.push({ code: 'uncovered', field: 'matrixIds', rowId: row.id, message: '缺少关联业务用例，请补充该行的请求和断言' });
    for (const op of list(row.operations)) {
      if (!linked.some(c => matchesOperation(c, op)))
        missing.push({ code: 'uncovered', field: 'matrixIds', rowId: row.id, operation: op.selector, message: '缺少直接调用及断言 ' + op.selector });
    }
  }
  return missing;
}

export function collectBusinessContractIssues(contract) {
  if (contract?.engine !== 'http-process') return [{ code: 'engine', field: 'engine', message: '交付包缺少 HTTP 业务契约' }];
  const raw = list(contract.businessCases);
  const cases = normalizeBusinessCases(raw);
  const rows = list(contract.requiredRows);
  const issues = contract.invalidCases || cases.length !== raw.length ? invalidCases(contract, raw) : [];
  const matrix = matrixProblem(contract, rows);
  if (matrix) return [...issues, { code: 'matrix', field: 'testMatrix', message: matrix }];
  if (new Set(cases.map(c => c.id)).size !== cases.length)
    issues.push({ code: 'duplicate', field: 'id', message: '业务用例编号重复' });
  if (new Set(cases.map(c => c.name)).size !== cases.length)
    issues.push({ code: 'duplicate', field: 'name', message: '业务用例名称重复，无法区分失败记录' });
  const captured = new Set();
  for (const [index, item] of cases.entries()) {
    const linked = rows.filter(r => item.matrixIds.includes(r.id));
    const faults = [...caseIssues(item, linked, list(contract.routes)), ...captureIssues(item, captured)];
    const proof = proofIssue(cases, index, linked);
    if (proof) faults.push(proof);
    issues.push(...faults.map(fault => ({ caseId: item.id, ...fault })));
  }
  return [...issues, ...coverageIssues(rows, cases)];
}

export function describeBusinessIssues(issues) {
  return issues.map(i => [i.caseId, i.rowId, i.field, i.message].filter(Boolean).join(' ')).join('；') || null;
}

export function validateBusinessContract(contract) {
  return describeBusinessIssues(collectBusinessContractIssues(contract));
}

function extractDeclaredRowRoutes(description) {
  const matches = description.match(/\b(?:GET|POST|PUT|PATCH|DELETE)\s+\/[a-zA-Z0-9_./:{}-]+/giu) || [];
  const seen = new Set();
  const out = [];
  for (const raw of matches) {
    const norm = raw.replace(/\s+/u, ' ').trim();
    const parts = norm.split(' ');
    if (isHealthOnlyPath(parts[1])) continue;
    const key = parts[0].toUpperCase() + ' ' + parts[1];
    if (!seen.has(key)) { seen.add(key); out.push(key); }
  }
  return out;
}

export function freezeBusinessContract({ spec, testPlan, businessCases, healthPath }) {
  const raw = list(businessCases);
  const cases = normalizeBusinessCases(raw);
  const matrix = list(testPlan?.testMatrix);
  const routes = list(spec?.apiRoutes).map(string).filter(r => /^(?:GET|POST|PUT|PATCH|DELETE)\s+\//iu.test(r));
  const requiredRows = matrix.filter(r => r.viewport !== 'desktop' && r.viewport !== 'browser').map(row => {
    const description = [row.scenario, row.expectedResult].join(' ');
    const rowRoutes = extractDeclaredRowRoutes(description);
    const operations = namedReads(row, description, rowRoutes, cases, routes);
    return {
      id: row.id, reqId: row.reqId ?? row.requirementId, inputType: row.inputType,
      ...(rowRoutes.length === 1 ? { route: rowRoutes[0], verb: rowRoutes[0].split(' ')[0] } : {}),
      ...(rowRoutes.length > 1 ? { routes: rowRoutes } : {}),
      ...(operations.length ? { operations } : {}),
      ...(!rowRoutes.length && /\b(?:startup|boot|fail[- ]closed)\b|启动|缺少.*环境变量|missing.*env|配置缺失/iu.test([row.dimension, description].join(' ')) ? { startupFailure: true } : {}),
      stateful: Boolean(spec?.persistenceRequired || /持久|落库|回读|新增|创建|写入|保存|更新|persist|create|save|update/iu.test(description)),
    };
  });
  const runtimeEnvKeys = collectRuntimeEnvKeys({ runtimeEnvKeys: testPlan?.runtimeEnvKeys, businessCases: cases });
  const invalidCaseReasons = cases.length !== raw.length
    ? diagnoseInvalidBusinessCases(raw)
    : list(testPlan?.invalidCaseReasons);
  return {
    engine: 'http-process', healthPath: healthPath ?? '/healthz',
    routes,
    requirementIds: list(spec?.requirements).map(r => r.id).filter(id => id &&
      (!matrix.some(row => row.reqId === id) || requiredRows.some(row => row.reqId === id))),
    requiredRows, businessCases: cases,
    ...(runtimeEnvKeys.length ? { runtimeEnvKeys } : {}),
    ...(cases.length !== raw.length || testPlan?.invalidBusinessCases ? { invalidCases: true, ...(invalidCaseReasons.length ? { invalidCaseReasons } : {}) } : {}),
  };
}
