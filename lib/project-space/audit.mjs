import { isDeepStrictEqual } from 'node:util';
import { dataFields } from '../server/http-utils.mjs';
import { artifactText, sourceIndex, sourceText, textSource } from './files.mjs';
import { inspectScript } from './inspect-tests.mjs';
import { checksOf, gateSummary, requirementsOf, summarizeCoverage, tracesOf } from './evidence.mjs';
import { checkedText, compact, digest, fingerprint, list, receiptMatches, requireInput, safeRelative } from './common.mjs';

const KINDS = ['case', 'requirement', 'contains', 'json', 'exists', 'source', 'sha256', 'absent'];
const result = (status, detail) => ({ status, detail });
const verdict = (ok, detail) => result(ok ? 'passed' : 'failed', detail);

function validateRule(rule) {
  requireInput(rule && typeof rule === 'object');
  dataFields(rule, ['kind', 'path', 'expected']);
  requireInput(KINDS.includes(rule.kind), '不支持该检查类型。');
  const path = checkedText(rule.path, 500, true);
  const expected = checkedText(rule.expected, 1200, !['exists', 'absent'].includes(rule.kind));
  if (['case', 'requirement'].includes(rule.kind)) requireInput(expected === 'passed');
  else requireInput(safeRelative(path), '检查路径必须是相对路径。');
  if (['source', 'absent', 'sha256'].includes(rule.kind)) requireInput(textSource(path), '仅支持源文件。');
  if (rule.kind === 'sha256') requireInput(/^[a-f0-9]{64}$/u.test(expected), '需要完整的小写 SHA-256。');
  if (rule.kind === 'json') parseJsonRule(expected);
  return { kind: rule.kind, path, expected };
}

function parseJsonRule(expected) {
  const i = expected.indexOf('=');
  const keys = expected.slice(0, i).trim().split('.');
  requireInput(i > 0 && keys.length <= 12 && keys.every(key => /^[\p{L}\d_-]+$/u.test(key)), '请按 字段.子字段=JSON值 填写。');
  try { return { keys, value: JSON.parse(expected.slice(i + 1)) }; }
  catch { requireInput(false, '等号右边应为有效的 JSON 字面量。'); }
}

function matchJSON(text, expected) {
  const { keys, value } = parseJsonRule(expected);
  let obj;
  try { obj = JSON.parse(text); } catch { return result('failed', '资料不是有效 JSON'); }
  for (const key of keys) {
    if (!obj || typeof obj !== 'object' || !Object.hasOwn(obj, key)) return result('failed', '缺少字段 ' + key);
    obj = obj[key];
  }
  const ok = isDeepStrictEqual(obj, value);
  return verdict(ok, ok ? '字段与预期严格相等' : '字段类型或内容不一致');
}

function checkState(rows, path) {
  const matches = rows.filter(c => c.id === path || c.type + '/' + c.id === path);
  if (!matches.length) return result('failed', '已固定的检查项不存在');
  if (matches.some(c => c.status === 'failed')) return result('failed', '存在明确失败记录');
  if (matches.some(c => c.status !== 'passed')) return result('unknown', '缺少同版本通过证据');
  return result('passed', '对应记录均通过');
}

function matchText(rule, text) {
  if (rule.kind === 'json') return matchJSON(text, rule.expected);
  if (rule.kind === 'exists') return verdict(text.trim().length > 0, '已核对资料存在且非空');
  const found = text.includes(rule.expected);
  return verdict(found, found ? '找到预期文本' : '找不到预期文本');
}

async function evaluateRule(ctx, rule) {
  const { kind, path, expected } = rule;
  if (kind === 'case') return checkState(ctx.checks, path);
  if (kind === 'requirement') return checkState(ctx.requirements, path);
  if (['absent', 'sha256', 'source'].includes(kind)) {
    const index = await ctx.sources();
    if (!index.available) return result('unknown', '无法读取固定版本');
    const file = index.files.find(item => item.path === path);
    if (kind === 'absent') return verdict(!file, file ? '仍在源码清单中' : '源码清单中不存在');
    if (!file) return result('failed', '缺少指定源文件');
    if (kind === 'sha256') return verdict(file.sha256 === expected, '实际摘要 ' + file.sha256);
    return matchText(rule, await ctx.source(path));
  }
  return matchText(rule, await ctx.artifact(path));
}

async function runRule(ctx, rule) {
  try { return { ...rule, ...await evaluateRule(ctx, rule) }; }
  catch (error) {
    return { ...rule, ...error.status === 404 ? result('failed', '缺少指定资料') : result('unknown', '无法核实资料，可能已变更或被移走') };
  }
}

// Negative controls exercise the same checks as the positive path. Only copies
// of evidence are mutated, never the recorded run, its tests, or its receipt.
export async function negativeControls(ctx, rules) {
  const run = ctx.pair.run;
  const probes = [];
  if (receiptMatches(run) === true) {
    const forged = { ...run, releaseReceipt: { ...run.releaseReceipt, runId: run.id + '-other' } };
    probes.push({ name: '调换交付凭据的运行编号', detected: receiptMatches(forged) === false });
  }
  for (const rule of rules.filter(r => r.status === 'passed')) {
    const id = rule.path;
    const mutated = { ...ctx, checks: [], requirements: [], artifact: async () => '', source: async () => '',
      sources: async () => ({ available: true, files: rule.kind === 'absent' ? [{ path: id }] : [] }) };
    const failure = await runRule(mutated, rule);
    probes.push({ name: '撤除或反转证据 · ' + id, detected: failure.status === 'failed' });
  }
  return probes;
}

async function inspectLinkedTests(ctx) {
  const fromTraces = Object.values(tracesOf(ctx.pair.run)).map(t => t?.testSuite?.scriptArtifact);
  const candidates = list(ctx.pair.run.artifacts).filter(a => /(?:test|spec|check).*\.[cm]?js$/iu.test(a.name)).map(a => a.name);
  const scripts = [];
  for (const name of compact([...fromTraces, ...candidates]).slice(0, 12)) {
    const text = await ctx.artifact(name).catch(() => null);
    if (text) scripts.push(inspectScript(name, text));
  }
  const index = await ctx.sources();
  const testFiles = index.files.filter(f => f.bytes <= 220000 && /(?:^|\/)(?:tests?|spec|__tests__)\/|[.-](?:spec|test)\.[cm]?js$/iu.test(f.path));
  for (const { path } of testFiles.filter(f => /\.[cm]?js$/iu.test(f.path)).slice(0, 8)) {
    const text = await ctx.source(path).catch(() => null);
    if (text) scripts.push(inspectScript(path, text));
  }
  return { scripts, available: index.available, scanned: scripts.filter(s => s.parsed).length, candidateFiles: testFiles.length };
}

function auditContext({ store, agenticDelivery }, pair) {
  let index;
  const texts = new Map();
  const memo = (key, read) => {
    if (!texts.has(key)) texts.set(key, read());
    return texts.get(key);
  };
  return {
    pair, checks: checksOf(pair.run), requirements: requirementsOf(pair.run),
    sources: () => index ??= sourceIndex(agenticDelivery, pair),
    source: path => memo('s/' + path, () => sourceText(agenticDelivery, pair, path)),
    artifact: path => memo('a/' + path, () => artifactText(store, pair.run, path)),
  };
}

export function aggregate(rows) {
  if (rows.some(x => x.status === 'failed')) return 'failed';
  return rows.length && rows.every(x => x.status === 'passed') ? 'passed' : 'unknown';
}

async function runAll(ctx, rules, baseline) {
  const results = [];
  for (const [i, rule] of rules.entries()) {
    const result = await runRule(ctx, rule);
    if (baseline && baseline.subjects[i] !== baseline.actual[i] && result.status === 'passed') {
      result.status = 'unknown';
      result.detail = '编号相同但验收对象已改变，请对照原版重新核实';
    }
    results.push(result);
  }
  return results;
}

export async function auditRun(services, pair, input, baseline = null) {
  dataFields(input, ['rules']);
  requireInput(Array.isArray(input.rules) && input.rules.length <= 32, '每次最多运行 32 条独立检查。');
  const rules = input.rules.map(validateRule);
  const { project, run } = pair;
  const stamp = fingerprint(run);
  const ctx = auditContext(services, pair);
  const results = await runAll(ctx, rules, baseline);
  const probes = await negativeControls(ctx, results);
  const analysis = await inspectLinkedTests(ctx);
  const gates = gateSummary(run, ctx.checks);
  const coverage = summarizeCoverage(ctx.checks, ctx.requirements);
  requireInput(stamp === fingerprint(services.store.getRun(project.id, run.id).run), '检查期间版本变化，请重新运行。', 409);
  requireInput(!baseline || baseline.valid(), '检查期间回归基线已改变。', 409);
  const status = probes.some(p => !p.detected) ? 'failed' : aggregate([...gates, ...results]);
  return services.ledger.append(project.id, run.id, 'audits', {
    stamp, status, results, gates, probes, analysis, coverage, baseline: baseline?.settings ?? null, suite: digest(JSON.stringify(rules)),
  }, 12);
}
