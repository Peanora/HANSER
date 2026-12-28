import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { minimalEnv, runProcess } from '../../../runtime/managed-process.mjs';
import { runCommandInDocker } from '../../../runtime/docker-runtime.mjs';

import { isDeepStrictEqual } from 'node:util';
import { readLegacyConsumer, validConsumer } from './consumer-checks.mjs';

function failResult(name, message) {
  return {
    engine: 'package',
    ok: false,
    passed: 0,
    failed: 1,
    skipped: 0,
    notRun: 0,
    artifactName: null,
    cases: [{ name, passed: false, skipped: false, durationMs: 0 }],
    failures: [{ name, message }],
  };
}

function evaluateResults(cases, result, artifactName) {
  let actual;
  try {
    actual = JSON.parse(result.stdout.trim().split(/\r?\n/u).at(-1));
  } catch { /* failed or missing output */ }
  const completed = result.exitCode === 0 && result.terminationConfirmed !== false &&
    Array.isArray(actual) && actual.length === cases.length;
  const records = cases.map((c, i) => ({
    name: c.name, assertions: completed ? 1 : 0, evidencePurpose: 'business',
    passed: completed && isDeepStrictEqual(actual[i], c.expected), skipped: false,
    observations: { publicCall: c.symbol, resultChecked: completed },
  }));
  const failures = records.filter(c => !c.passed).map(c => ({ name: c.name,
    message: completed ? '公开接口返回值与冻结预期不符' : (result.stderr || '未取得完整的消费方执行结果').slice(0, 600) }));
  return { engine: 'package', ok: !failures.length, passed: records.length - failures.length, failed: failures.length,
    skipped: false, notRun: 0, artifactName, cases: records, failures, terminationConfirmed: result.terminationConfirmed };
}

function callsJson(cases) {
  return JSON.stringify(cases.map(({symbol, args}) => [symbol, args]));
}

async function installConsumerPackage(workspace, cwd, timeoutMs, signal) {
  const bin = path.dirname(process.execPath);
  const npm = [path.join(bin, 'node_modules/npm/bin/npm-cli.js'),
    path.resolve(bin, '../lib/node_modules/npm/bin/npm-cli.js'), '/usr/share/nodejs/npm/bin/npm-cli.js',
    process.env.npm_execpath].find(file => file && path.isAbsolute(file) && existsSync(file));
  if (!npm) return '找不到 npm，无法验证实际发布包';
  const invoke = args => runProcess(process.execPath, [npm, ...args, '--offline', '--ignore-scripts',
    '--no-audit', '--no-fund', '--cache', path.join(cwd, '.npm-cache')], {
    cwd, env: minimalEnv(), timeoutMs, signal, maxOutputBytes: 256 * 1024,
  });
  const pack = await invoke(['pack', workspace, '--json']);
  if (pack.exitCode !== 0 || !pack.terminationConfirmed) return 'npm pack 失败 ' + pack.stderr.slice(0, 400);
  const file = JSON.parse(pack.stdout)[0]?.filename;
  if (!file || path.basename(file) !== file || !file.endsWith('.tgz')) return 'npm 未生成可复核的发布包';
  const install = await invoke(['install', '--no-save', '--package-lock=false', path.join(cwd, file)]);
  return install.exitCode === 0 && install.terminationConfirmed ? null : '离线安装失败 ' + install.stderr.slice(0, 400);
}

function importOnly(res) {
  const imported = res.exitCode === 0 && res.terminationConfirmed && res.stdout.trim() === '[]';
  return { ...failResult('consumer-evidence', imported ? '导入通过，缺少公开接口返回值断言' : '消费方导入失败'),
    importVerified: imported };
}

async function verifyNodePackageNative({ workspace, consumerScript, consumerCases, timeoutMs, signal }) {
  const pkgPath = path.join(workspace, 'package.json');
  let pkg;
  try {
    pkg = JSON.parse(await readFile(pkgPath, 'utf8'));
  } catch {
    return failResult('package-manifest', '缺少有效的 package.json，无法执行装包契约验收。');
  }
  if (!pkg?.name || !pkg?.version) {
    return failResult('package-manifest', 'package.json 必须声明合法的 name 与 version 字段。');
  }

  if (!/^(?:@[a-z0-9_-][a-z0-9._-]*\/)?[a-z0-9_-][a-z0-9._-]*$/iu.test(pkg.name)) return failResult('package-manifest', '包名无效');
  let checks;
  try {
    checks = consumerCases ?? readLegacyConsumer(consumerScript, pkg.name);
  } catch (error) {
    return failResult('consumer-evidence', '证据不足，' + error.message);
  }
  if (!Array.isArray(checks) || !checks.every(validConsumer)) {
    return failResult('consumer-evidence', '证据不足，仅导入包不能验证业务行为，需提供公开函数、输入和预期值');
  }
  const consumerDir = await mkdtemp(path.join(os.tmpdir(), 'tf-pkg-consumer-'));
  try {
    await writeFile(
      path.join(consumerDir, 'package.json'),
      JSON.stringify({ name: 'hanser-consumer-verify', private: true, type: 'module' }, null, 2),
      'utf8',
    );
    const problem = await installConsumerPackage(workspace, consumerDir, timeoutMs, signal);
    if (problem) return failResult('package-install', problem);
    const verifyCode = [
      'import * as api from ' + JSON.stringify(pkg.name) + ';',
      'const results = [];',
      'for (const [key,args] of ' + callsJson(checks) + ') {',
      '  if (!Object.hasOwn(api, key)) throw Error("Missing public export");',
      '  const result = await api[key](...args);',
      '  if (result === undefined || (typeof result === "number" && !Number.isFinite(result))) throw Error("Non JSON result");',
      '  results.push(result);',
      '}',
      'console.log(JSON.stringify(results));',
    ].join('\n');
    const verifyFile = path.join(consumerDir, 'verify.mjs');
    await writeFile(verifyFile, verifyCode, 'utf8');

    const res = await runProcess(process.execPath, [verifyFile], {
      cwd: consumerDir,
      env: minimalEnv({ PATH: process.env.PATH || '' }),
      timeoutMs,
      maxOutputBytes: 128 * 1024,
      signal,
    });
    if (!checks.length) return importOnly(res);
    return evaluateResults(checks, res, pkg.name + '@' + pkg.version);
  } finally {
    await rm(consumerDir, { recursive: true, force: true }).catch(() => {});
  }
}

async function verifyPackageInDocker({ workspace, profile, consumerCases, timeoutMs, signal, runCmd }) {
  if (!Array.isArray(consumerCases) || !consumerCases.length ||
    !consumerCases.every(c => validConsumer(c) && /^[a-zA-Z][\w.]*$/u.test(c.module ?? ''))) {
    return failResult('consumer-evidence', '证据不足，Python 包需要公开模块、函数、输入和预期值');
  }
  const calls = consumerCases.map(({module, symbol, args}) => [module, symbol, args]);
  const encoded = Buffer.from(JSON.stringify(calls)).toString('base64');
  const driver = 'import json,importlib,base64; calls=json.loads(base64.b64decode("' + encoded +
    '")); print(json.dumps([getattr(importlib.import_module(m),s)(*a) for m,s,a in calls],allow_nan=False))';
  const command = 'python -m build --wheel --no-isolation -o /tmp/wheels && python -m pip install --no-index --no-deps /tmp/wheels/*.whl && cd /tmp && python -I -c ' + "'" + driver + "'";
  const result = await runCommandInDocker({ workspace, stack: profile.stack, command, networkEnabled: false,
    readOnlyRoot: false, writableWorkspace: true, timeoutMs, signal, runCmd });
  return evaluateResults(consumerCases, result, profile.stack.id);
}

export async function runPackageVerificationEngine({
  workspace,
  profile,
  consumerScript = null,
  consumerCases = null,
  timeoutMs = 30_000,
  signal,
  runCmd,
}) {
  if (profile?.effectiveRuntimeMode === 'docker') {
    return verifyPackageInDocker({ workspace, profile, consumerCases, timeoutMs, signal, runCmd });
  }
  return verifyNodePackageNative({ workspace, consumerScript, consumerCases, timeoutMs, signal });
}
