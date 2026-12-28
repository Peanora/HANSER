import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import path from 'node:path';
import { applyProjectFiles, validateProjectFiles } from '../../runtime/project-files.mjs';
import { startRuntimeForProfile } from '../../runtime/runtime-router.mjs';
import { computeSourceHash } from '../coder/workspace.mjs';
import { extractJsonObject, summarizeReceipts } from '../llm.mjs';
import {
  buildEvidenceIndexMarkdown,
  reviewCandidateAndTests,
} from './review.mjs';
import {
  runCliVerificationEngine,
  runContractVerificationForProfile,
  runPackageVerificationEngine,
  validateBrowserExtensionWorkspace,
} from './engines/index.mjs';
import { checkedSourceHash, closeVerificationRuntime, runHttpProcessVerification } from './http-process.mjs';
import { freezeBusinessContract } from './http-business-contract.mjs';
import { startWebRuntime } from '../../runtime/web-runtime.mjs';
import { createProjectAdapter } from '../../runtime/project-adapter.mjs';
import { runUniversalBrowserProbe, runUniversalInteractiveE2e } from './playwright-universal.mjs';

const hashText = value => createHash('sha256').update(String(value || '')).digest('hex');

function interfaceNames(files) {
  const manifest = files.find(f => f.path === 'package.json');
  try { return JSON.parse(manifest?.content || '{}').name || ''; } catch { return ''; }
}

function summarizeFilesForPrompt(files) {
  return files
    .map(f => `### ${f.path}\n${String(f.content || '').slice(0, 3500)}`)
    .join('\n\n')
    .slice(0, 18_000);
}

async function authorCliAcceptanceCases({ llm, requirements, spec, testPlan, signal, receipts }) {
  const reqIds = (spec?.requirements ?? []).map(r => `${r.id}: ${r.title}`).join('\n');
  const nfrIds = (spec?.nonFunctionalRequirements ?? []).map(n => `${n.id}: ${n.requirement || n.testableClause || n.metric}`).join('\n');
  const matrixSummary = (testPlan?.testMatrix ?? []).map(m => `${m.id} (${m.reqId}/${m.inputType}): ${m.scenario} => ${m.expectedResult ?? ''}`).join('\n');
  const res = await llm.chat({
    role: 'verification',
    purpose: 'generate_cli_acceptance_cases',
    jsonMode: true,
    maxOutputTokens: 6144,
    signal,
    messages: [
      {
        role: 'system',
        content: [
          'You are an independent QA Engineer writing black-box CLI acceptance test cases.',
          'Return ONLY JSON: { "cases": [{ "id": "CLI-001", "name": "[REQ-001][TM-001] ...", "args": string[], "stdin"?: string, "setupFiles"?: [{ "path": string, "content": string }], "expectedExitCode": number, "stdoutIncludes"?: string[], "stderrIncludes"?: string[], "stderrEmpty"?: boolean, "expectedFiles"?: [{ "path": string, "includes"?: string[], "exact"?: string }] }] }.',
          'expectedFiles checks ONLY files created by the invocation in its empty temporary working directory. Never stage expected output as input.',
          'For repository deliverables (README.md, package.json, tests), add expectedProjectFiles with the same path/includes/exact schema to a relevant invocation. Check real documentation snippets. Do not expect the CLI to generate repository files.',
          'If generating README.md is itself the requested command behavior, set scope: "runtime" on the expectedFiles entry.',
          'Use one case per requirement and matrix scenario. Never combine multiple IDs of the same kind. Assert actual stdout, stderr, generated file contents or a specific nonzero exit code. Derive expectations from requirements only.',
          'Include one matching [REQ-xxx] or [NFR-xxx] (and [TM-xxx] where applicable) tags in every case name so EVERY listed REQ-xxx and NFR-xxx has at least one real passing black-box CLI case, including negative/error-handling cases.',
        ].join('\n'),
      },
      {
        role: 'user',
        content: `Requirements:\n${requirements}\n\nSpec Requirements:\n${reqIds}${nfrIds ? `\n\nSpec NFRs:\n${nfrIds}` : ''}${matrixSummary ? `\n\nTest Matrix:\n${matrixSummary}` : ''}`,
      },
    ],
  });
  if (res?.receipt) receipts.push(res.receipt);
  const parsed = extractJsonObject(res?.content || '{}');
  return Array.isArray(parsed?.cases) ? parsed.cases : [];
}

async function authorPackageConsumerContract({ llm, requirements, spec, testPlan, candidateFiles, signal, receipts }) {
  const reqIds = (spec?.requirements ?? []).map(r => `${r.id}: ${r.title}`).join('\n');
  const res = await llm.chat({
    role: 'verification',
    purpose: 'generate_package_contract',
    jsonMode: true,
    maxOutputTokens: 4096,
    signal,
    messages: [
      {
        role: 'system',
        content: [
          'You are an independent QA Engineer writing a clean-room consumer import test for an SDK/Library package.',
          'Return ONLY JSON: { "consumerCases": [{ "name": "[REQ-001][TM-001] ...", "symbol": "publicFunction", "args": [1,2], "expected": 3 }] }.',
          'Use one case per scenario, matching its exact requirement and matrix IDs. For Python also include module (import name). Use only fixed JSON inputs and expected outputs from the specification, no scripts or commands.',
        ].join('\n'),
      },
      {
        role: 'user',
        content: `Requirements:\n${requirements}\n\nSpec Requirements:\n${reqIds}\nPackage: ${interfaceNames(candidateFiles)}\nMatrix: ${JSON.stringify(testPlan?.testMatrix ?? [])}`,
      },
    ],
  });
  if (res?.receipt) receipts.push(res.receipt);
  const parsed = extractJsonObject(res?.content || '{}');
  return {
    consumerScript: typeof parsed?.consumerScript === 'string' && parsed.consumerScript.trim() ? parsed.consumerScript : null,
    consumerCases: Array.isArray(parsed?.consumerCases) ? parsed.consumerCases : null,
  };
}

async function runStaticWebVerification({ workspace, stackProfile, signal }) {
  let runtime = null;
  let result;
  let receipt;
  const startedAt = Date.now();
  try {
    runtime = await startRuntimeForProfile({ profile: stackProfile, workspace, signal });
    const home = await runtime.request({ method: 'GET', path: '/' });
    const html = Buffer.isBuffer(home.body) ? home.body.toString('utf8') : String(home.body || '');
    const ok = home.status === 200 && html.trim().length > 0;
    result = {
      runner: 'http-smoke-probe',
      verificationKind: 'http_smoke_probe',
      realBrowserExecuted: false,
      ok,
      skipped: false,
      passed: ok ? 1 : 0,
      failed: ok ? 0 : 1,
      notRun: 0,
      cases: [{
        name: '静态应用首页 HTTP 探活（非真实浏览器 E2E）',
        evidencePurpose: 'smoke_probe',
        isSmokeProbe: true,
        passed: ok,
        skipped: false,
        durationMs: Date.now() - startedAt,
      }],
      failures: ok ? [] : [{ name: 'static-home', message: `首页返回 HTTP ${home.status}` }],
    };
  } catch (err) {
    result = {
      runner: 'http-smoke-probe',
      verificationKind: 'http_smoke_probe',
      realBrowserExecuted: false,
      ok: false,
      skipped: false,
      passed: 0,
      failed: 1,
      notRun: 0,
      cases: [{
        name: '静态应用首页 HTTP 探活（非真实浏览器 E2E）',
        evidencePurpose: 'smoke_probe',
        isSmokeProbe: true,
        passed: false,
        skipped: false,
        durationMs: Date.now() - startedAt,
      }],
      failures: [{ name: 'static-home', message: err?.message || 'Static runtime failed' }],
    };
  } finally {
    receipt = await closeVerificationRuntime(runtime);
  }
  return { ...result, ...receipt, ok: result.ok && receipt.terminationConfirmed };
}

function skippedSuite(reason) {
  return { ok: true, skipped: true, reason, passed: 0, failed: 0, notRun: 0, cases: [], failures: [] };
}

// Legacy SDK checks can be linked only when the invoked public symbol identifies
// a single requirement. Never spread requirements over unrelated cases.
function linkConsumerCalls(suite, spec) {
  for (const c of suite.cases) {
    const symbol = c.observations?.publicCall;
    if (!symbol || /\[REQ-/iu.test(c.name)) continue;
    const matches = (spec?.requirements ?? []).filter(r =>
      String(r.title ?? '').split(/[^a-zA-Z0-9_$]+/u).includes(symbol));
    if (matches.length === 1) c.name = '[' + matches[0].id + '] ' + c.name;
  }
}

async function authorInteractiveBrowserScenarios({ llm, requirements, spec, candidateFiles, signal, receipts }) {
  const reqIds = (spec?.requirements ?? []).map(r => `${r.id}: ${r.title}`).join('\n');
  const res = await llm.chat({
    role: 'verification',
    purpose: 'generate_universal_browser_scenarios',
    jsonMode: true,
    maxOutputTokens: 4096,
    signal,
    messages: [
      {
        role: 'system',
        content: [
          'You are an independent QA Engineer authoring black-box interactive browser E2E scenarios.',
          'Return ONLY JSON: { "scenarios": [{ "id": "E2E-001", "name": "[REQ-001] ...", "path": "/", "actions": [{ "type": "fill"|"click"|"select"|"waitForSelector"|"assertText"|"reload"|"restart", "selector"?: string, "value"?: string, "text"?: string }], "apiChecks"?: [{ "method": "GET"|"POST"|"PATCH"|"DELETE", "path": string, "body"?: object, "expectedStatus": number }] }] }.',
          'Use separate scenarios for each requirement and matrix row. Every scenario MUST perform fill/click/select and end with assertText of a nonempty business result derived from requirements.',
        ].join('\n'),
      },
      {
        role: 'user',
        content: `Requirements:\n${requirements}\n\nSpec Requirements:\n${reqIds}\n\nCandidate Files (read-only):\n${summarizeFilesForPrompt(candidateFiles)}`,
      },
    ],
  });
  if (res?.receipt) receipts.push(res.receipt);
  const parsed = extractJsonObject(res?.content || '{}');
  return Array.isArray(parsed?.scenarios) ? parsed.scenarios : [];
}

async function runMultiStackBrowserStep({
  workspace,
  stackProfile,
  signal,
  runBrowser,
  browserProbeRunner,
  interactiveScenarios = [],
  generateInteractiveE2e = false,
  llm = null,
  requirements = '',
  spec = null,
  candidateFiles = [],
  receipts = [],
}) {
  if (!runBrowser) return runStaticWebVerification({ workspace, stackProfile, signal });
  const adapter = createProjectAdapter({ workspace, profile: stackProfile, signal });
  if (browserProbeRunner) return browserProbeRunner({ adapter, timeoutMs: 25_000 });
  let scenarios = Array.isArray(interactiveScenarios) ? interactiveScenarios.filter(Boolean) : [];
  if (!scenarios.length && generateInteractiveE2e && llm) {
    scenarios = await authorInteractiveBrowserScenarios({ llm, requirements, spec, candidateFiles, signal, receipts });
  }
  if (scenarios.length > 0) {
    return runUniversalInteractiveE2e({ adapter, scenarios, timeoutMs: 30_000 });
  }
  return runUniversalBrowserProbe({ adapter, timeoutMs: 25_000 });
}

function isGodotStackProfile(stackProfile) {
  return stackProfile?.stackId === 'godot4-3d-game' || stackProfile?.stack?.id === 'godot4-3d-game';
}

async function runGodotEngineSuites({ workspace, stackProfile, signal }) {
  const godotSuite = await runContractVerificationForProfile({ workspace, profile: stackProfile, timeoutMs: 120_000, signal });
  return {
    http: skippedSuite('该应用形态无需 HTTP 接口测试'),
    browserSuite: skippedSuite('Godot 使用引擎验证'),
    contractSuite: godotSuite,
    contractPayload: { engine: 'godot4-headless', visualQaScreenshots: godotSuite.visualQa?.screenshots?.length ?? 0 },
  };
}

async function executeContract({ workspace, stackProfile, priorContract, llm, requirements, spec, testPlan, candidateFiles, signal, receipts }) {
  const engines = stackProfile.verificationEngines;
  let contractSuite, contractPayload;
  if (engines.includes('cli')) {
    const cases = priorContract?.cases ?? await authorCliAcceptanceCases({ llm, requirements, spec, testPlan, signal, receipts });
    contractSuite = await runCliVerificationEngine({ workspace, profile: stackProfile, cases, signal });
    contractPayload = { engine: 'cli', cases };
  } else if (engines.includes('package')) {
    const authored = priorContract ?? await authorPackageConsumerContract({ llm, requirements, spec, testPlan, candidateFiles, signal, receipts });
    contractSuite = await runPackageVerificationEngine({ workspace, profile: stackProfile, ...authored, signal });
    if (!authored.consumerCases) linkConsumerCalls(contractSuite, spec);
    contractPayload = { engine: 'package', ...authored };
  }
  return { contractSuite, contractPayload };
}

async function executeEngineSuites({
  workspace, stackProfile, llm, requirements, spec, testPlan, businessCases, candidateFiles, priorContract,
  startRuntime, signal, receipts, runBrowser, browserProbeRunner, interactiveScenarios, generateInteractiveE2e,
}) {
  if (isGodotStackProfile(stackProfile)) {
    return runGodotEngineSuites({ workspace, stackProfile, spec, signal });
  }
  const engines = stackProfile.verificationEngines || [];
  let http = skippedSuite('该应用形态无需 HTTP 接口测试');
  let browserSuite = skippedSuite('该应用形态无需浏览器测试');
  let contractSuite = null;
  let contractPayload = null;

  if (engines.includes('cli') || engines.includes('package')) {
    ({ contractSuite, contractPayload } = await executeContract({ workspace, stackProfile, priorContract, llm, requirements, spec, testPlan, candidateFiles, signal, receipts }));
  } else if (stackProfile.archetypeId === 'browser-extension') {
    const ext = await validateBrowserExtensionWorkspace(workspace);
    browserSuite = {
      runner: 'browser-extension-mv3',
      verificationKind: 'static_manifest_check',
      realBrowserExecuted: false,
      ok: ext.ok,
      skipped: false,
      passed: ext.ok ? 1 : 0,
      failed: ext.ok ? 0 : ext.errors.length,
      notRun: 0,
      cases: [{
        name: 'MV3 Manifest 与 CSP 静态校验（非真实浏览器 E2E）',
        evidencePurpose: 'manifest_check',
        isSmokeProbe: true,
        passed: ext.ok,
        skipped: false,
        durationMs: 0,
      }],
      failures: ext.errors.map(message => ({ name: 'mv3-manifest', message })),
    };
    contractPayload = { engine: 'browser-extension' };
  } else if (stackProfile.runtimeAdapter === 'static-web') {
    browserSuite = await runMultiStackBrowserStep({
      workspace, stackProfile, signal, runBrowser, browserProbeRunner,
      interactiveScenarios, generateInteractiveE2e, llm, requirements, spec, candidateFiles, receipts,
    });
    contractPayload = { engine: runBrowser ? (browserSuite.runner || 'playwright-universal') : 'static-web' };
  } else if (engines.includes('http')) {
    contractPayload = freezeBusinessContract({ spec, testPlan, businessCases, healthPath: stackProfile.commands?.healthcheckPath });
    http = await runHttpProcessVerification({ workspace, stackProfile, contract: contractPayload, startRuntime, signal });
    if (engines.includes('browser')) {
      browserSuite = await runMultiStackBrowserStep({
        workspace, stackProfile, signal, runBrowser, browserProbeRunner,
        interactiveScenarios, generateInteractiveE2e, llm, requirements, spec, candidateFiles, receipts,
      });
    }
  }

  if (browserSuite.replayScenarios) {
    contractPayload = { ...contractPayload, interactiveScenarios: browserSuite.replayScenarios };
    delete browserSuite.replayScenarios;
  }
  return { http, browserSuite, contractSuite, contractPayload };
}

function recordProfileSuite({ tracer, attempt, stackProfile }, nodeId, inputContext, suite, contract) {
  if (!tracer) return;
  const title = suite?.engine === 'godot4-headless' ? 'Godot 工程验收' :
    nodeId === 'api_test' ? '接口与契约验收' : '浏览器验收';
  tracer.startNode(nodeId, { attempt, inputContext, summary: '按应用形态执行' + title + '。' });
  if (!suite || suite.skipped) {
    tracer.finishNode(nodeId, { status: 'skipped', summary: `应用形态「${stackProfile.archetype.name}」跳过${title}。` });
    return;
  }
  const scriptArtifact = nodeId + '-contract-r' + attempt + '.json';
  const logArtifact = nodeId + '-results-r' + attempt + '.json';
  const { ok, engine, runner, cases, passed, failed, skipped, notRun, failures } = suite;
  const result = { ok, engine, runner, cases, passed, failed, skipped, notRun, failures,
    verificationKind: suite.verificationKind, interactionVerified: suite.interactionVerified,
    realBrowserExecuted: suite.realBrowserExecuted, probeOnly: suite.probeOnly };
  tracer.registerArtifact({ nodeId, name: scriptArtifact, title: title + '契约', kind: 'json',
    content: { nodeId, stack: stackProfile.stackId, contract, caseNames: cases?.map(c => c.name) } });
  tracer.registerArtifact({ nodeId, name: logArtifact, title: title + '执行结果', kind: 'json', content: result });
  tracer.finishNode(nodeId, { status: ok ? 'passed' : 'failed', summary: `${title}：${passed} 通过 / ${failed} 失败。`,
    testSuite: { ...result, scriptArtifact, logArtifact } });
}

function recordMultiStackNodeTraces(opts, { http, browserSuite, contractSuite, contractPayload }, sourceHash) {
  const engines = opts.stackProfile.verificationEngines || [];
  const version = { candidateCommit: opts.candidateCommit, sourceHash };
  recordProfileSuite(opts, 'api_test', version, engines.includes('http') ? http : contractSuite, contractPayload);
  recordProfileSuite(opts, 'e2e_test', version, engines.includes('browser') ? browserSuite : null, contractPayload);
}

function allRequiredEnginesPassed(stackProfile, { http, browserSuite, contractSuite }) {
  const engines = stackProfile.verificationEngines || [];
  if (isGodotStackProfile(stackProfile)) return contractSuite?.ok === true;
  if (engines.includes('http') && !http.ok) return false;
  if (engines.includes('browser') && !browserSuite.ok) return false;
  if ((engines.includes('cli') || engines.includes('package')) && !contractSuite?.ok) return false;
  return true;
}

async function buildExecutionBundle(opts, workspace, sourceHash, suites) {
  const { candidateCommit, stackProfile } = opts;
  const running = [suites.http, suites.browserSuite, suites.contractSuite].filter(Boolean);
  const terminationConfirmed = running.every(s => s.terminationConfirmed !== false);
  const sourceUnchanged = running.every(s => s.sourceUnchanged !== false)
    && await checkedSourceHash(workspace, stackProfile.filePolicy, sourceHash);
  const allPassed = terminationConfirmed && sourceUnchanged && allRequiredEnginesPassed(stackProfile, suites);
  return {
    candidateCommit, sourceHash, allPassed, sourceUnchanged, terminationConfirmed,
    runtimeIntegrityChecked: true,
    http: { ...suites.http, candidateCommit, sourceHash },
    browserSuite: { ...suites.browserSuite, candidateCommit, sourceHash },
    ...(suites.contractSuite ? { contractSuite: { ...suites.contractSuite, candidateCommit, sourceHash } } : {}),
  };
}

function buildScriptsBundle(contractPayload) {
  const contractScriptCode = `${JSON.stringify(contractPayload ?? { engine: 'none' }, null, 2)}\n`;
  return {
    httpTestCode: '',
    browserTestCode: '',
    contractScriptCode,
    httpHash: hashText(''),
    browserHash: hashText(''),
    contractHash: hashText(contractScriptCode),
  };
}

function isMultiStackReviewPassing(enginesOk, review) {
  return Boolean(enginesOk && review?.verdict === 'pass' && (review?.openBlockingIssues ?? 0) === 0 && review?.complete !== false);
}

function normalizeOptionalMultiStackOptions(options) {
  return {
    startRuntime: options.startRuntime === startWebRuntime ? null : options.startRuntime ?? null,
    staticAudit: options.staticAudit ?? null,
    bugTracker: options.bugTracker ?? [],
    attempt: options.attempt ?? 1,
    tracer: options.tracer ?? null,
    signal: options.signal,
    reviewDataDir: options.reviewDataDir ?? options.rootDir,
    reviewIdentity: options.reviewIdentity ?? null,
    reworkMs: options.reworkMs ?? null,
    runBrowser: Boolean(options.runBrowser),
    browserProbeRunner: options.browserProbeRunner ?? null,
    interactiveScenarios: options.interactiveScenarios ?? options.testPlan?.interactiveScenarios ?? [],
    generateInteractiveE2e: Boolean(options.generateInteractiveE2e),
    onProgress: options.onProgress ?? (() => {}),
  };
}

function contractScope(options) {
  return hashText(JSON.stringify([options.stackProfile.stackId, options.stackProfile.archetypeId,
    options.requirements, options.spec, options.testPlan?.testMatrix ?? []]));
}

function frozenContract(options) {
  const previous = options.previousScripts;
  if (!previous?.contractScriptCode || previous.contractScope !== contractScope(options)) return null;
  if (hashText(previous.contractScriptCode) !== previous.contractHash) throw Error('上轮验收契约校验失败');
  const payload = JSON.parse(previous.contractScriptCode);
  if (!['package','cli'].includes(payload.engine) || !options.stackProfile.verificationEngines.includes(payload.engine)) return null;
  return payload;
}

function normalizeMultiStackAcceptanceOptions(options) {
  return {
    priorContract: frozenContract(options),
    llm: options.llm,
    requirements: options.requirements,
    spec: options.spec,
    testPlan: options.testPlan ?? null,
    businessCases: options.testPlan?.businessCases ?? options.businessCases ?? [],
    candidateFiles: options.candidateFiles,
    candidateCommit: options.candidateCommit,
    rootDir: options.rootDir,
    stackProfile: options.stackProfile,
    ...normalizeOptionalMultiStackOptions(options),
  };
}

function recordProfileReview(opts, review, passed, routing) {
  const reportArtifact = 'review-report-r' + opts.attempt + '.md';
  opts.tracer?.registerArtifact({ nodeId: 'review', name: reportArtifact, title: '独立审查报告',
    content: review?.reportMarkdown || '' });
  opts.tracer?.finishNode('review', {
    status: passed ? 'passed' : 'failed',
    reviewSeats: { reportArtifact, complete: review?.complete, verdict: review?.verdict, routing,
      openBlockingIssues: review?.openBlockingIssues ?? 0 },
    summary: review?.summary || (passed ? '独立审查通过。' : '独立审查检出阻塞项。'),
  });
}

function settleMultiStackReview({ opts, candidateCommit, sourceHash, execution, scripts, enginesOk, review, receipts }) {
  if (Array.isArray(review?.receipts)) receipts.push(...review.receipts);
  const passed = isMultiStackReviewPassing(enginesOk, review);
  const routing = passed ? 'accepted' : (review?.routing === 'accepted' ? 'reverify_same_candidate' : review?.routing || 'rework_code');
  const evidenceIndex = buildEvidenceIndexMarkdown({
    requirements: opts.requirements, candidateCommit, sourceHash,
    httpHash: scripts.contractHash, browserHash: scripts.browserHash,
    executionResult: execution, reviewResult: review,
  });
  recordProfileReview(opts, review, passed, routing);
  return {
    status: passed ? 'passed' : 'failed',
    routing,
    candidateCommit,
    sourceHash,
    execution,
    scripts,
    review: { ...review, candidateCommit, sourceHash },
    evidenceIndex,
    reportMarkdown: review?.reportMarkdown || '',
    usage: summarizeReceipts(receipts),
    receipts,
  };
}

/**
 * End-to-end multi-stack independent acceptance + code review runner.
 */
export async function runMultiStackAcceptance(options) {
  const opts = normalizeMultiStackAcceptanceOptions(options);
  const policy = opts.stackProfile.filePolicy;
  const validated = validateProjectFiles(opts.candidateFiles, policy);
  const sourceHash = computeSourceHash(validated, policy);
  await mkdir(opts.rootDir, { recursive: true, mode: 0o700 });
  const workspace = await mkdtemp(path.join(await realpath(opts.rootDir), 'agentic-ms-accept-'));
  const receipts = [];

  try {
    await applyProjectFiles({ workspace, files: validated, policy });
    opts.onProgress({ phase: 'execute_tests', attempt: opts.attempt, message: `正在运行 ${opts.stackProfile.archetype.name} 独立验收…` });
    const suites = await executeEngineSuites({
      priorContract: opts.priorContract, workspace, stackProfile: opts.stackProfile, llm: opts.llm, requirements: opts.requirements,
      spec: opts.spec, testPlan: opts.testPlan, businessCases: opts.businessCases, candidateFiles: validated, startRuntime: opts.startRuntime, signal: opts.signal, receipts,
      runBrowser: opts.runBrowser, browserProbeRunner: opts.browserProbeRunner,
      interactiveScenarios: opts.interactiveScenarios, generateInteractiveE2e: opts.generateInteractiveE2e,
    });
    const execution = await buildExecutionBundle(opts, workspace, sourceHash, suites);
    const enginesOk = execution.allPassed;
    recordMultiStackNodeTraces(opts, suites, sourceHash);
    const scripts = buildScriptsBundle(suites.contractPayload);
    if (suites.contractSuite?.cases?.some(c => c.assertions > 0)) scripts.contractScope = contractScope(opts);

    opts.tracer?.startNode('review', { attempt: opts.attempt, summary: '执行多技术栈独立代码与验收审查。',
      inputContext: { candidateCommit: opts.candidateCommit, sourceHash } });
    opts.onProgress({ phase: 'independent_review', attempt: opts.attempt, message: '独立审查员正在审查候选源码与验收证据…' });
    const review = await reviewCandidateAndTests({
      llm: opts.llm, requirements: opts.requirements, spec: opts.spec, candidateFiles: validated,
      candidateCommit: opts.candidateCommit, sourceHash, httpTestCode: scripts.contractScriptCode,
      browserTestCode: '', executionResult: execution, staticAudit: opts.staticAudit, bugTracker: opts.bugTracker,
      reviewDataDir: opts.reviewDataDir, reviewIdentity: opts.reviewIdentity, reworkMs: opts.reworkMs,
      attempt: opts.attempt, round: 1, signal: opts.signal,
    });
    return settleMultiStackReview({ opts, candidateCommit: opts.candidateCommit, sourceHash, execution, scripts, enginesOk, review, receipts });
  } finally {
    await rm(workspace, { recursive: true, force: true }).catch(() => {});
  }
}
