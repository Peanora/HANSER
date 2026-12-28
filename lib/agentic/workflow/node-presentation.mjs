// Stack-aware node presentation & white-box test inventory.
// Keeps internal workflow node IDs (`api_test`, `e2e_test`, `release`) intact
// for 100% compatibility with archived runs while rendering accurate labels,
// descriptions, and test-file transparency for Web, Unity, CLI, SDK, and repo runs.

const UNITY_RE = /\b(?:unity|godot|unreal)\b|run-unity-tests|unity-deliveries|\.unity\b|editmode|playmode/iu;
const CLI_RE = /\bcli\b|command[-_ ]?line|终端工具|命令行/iu;
const PACKAGE_RE = /\b(?:sdk|library|package|npm-lib|py-lib)\b|工具库|依赖包/iu;
const TEST_FILE_RE = /(?:^|\/)(?:assets\/tests|tests?|__tests__|e2e|spec)\/|(?:\.|_)(?:test|spec|tests)\.[a-z0-9]+$|scripts\/run-[^/]*tests?\.[^/]+$/iu;
const NATIVE_ENGINES = new Set(['unity', 'godot', 'unreal']);

function extractRun(context) {
  if (!context || typeof context !== 'object') return {};
  if ('run' in context || 'ad' in context) {
    return {
      run: context.run ?? null,
      ad: context.ad ?? null,
      repository: context.repository,
      stackProfile: context.stackProfile,
    };
  }
  return {
    run: context,
    ad: context.automaticDelivery ?? null,
    repository: context.repository,
    stackProfile: context.stackProfile,
  };
}

function getTraces(run, ad) {
  return ad?.nodeTraces ?? run?.automaticDelivery?.nodeTraces ?? run?.nodeTraces ?? {};
}

function getEngines(run, stackProfile) {
  const raw = stackProfile?.verificationEngines
    ?? run?.stackProfile?.verificationEngines
    ?? run?.projectManifest?.verificationEngines
    ?? run?.brownfieldState?.repositoryProfile?.verificationEngines;
  return Array.isArray(raw) ? raw.map(e => String(e).toLowerCase()) : [];
}

function isGraphNodeEnabled(run, nodeId, fallback) {
  const nodes = run?.workflowGraph?.nodes;
  if (!Array.isArray(nodes) || !nodes.length) return fallback;
  const hit = nodes.find(n => n?.id === nodeId);
  return hit ? hit.enabled !== false : fallback;
}

function brownfieldCommandHint(run) {
  const bf = run?.brownfieldState?.brownfield;
  return [bf?.testResult?.command, bf?.verifyCommand].filter(Boolean).join(' ');
}

function runtimeHint(run) {
  const manifest = run?.projectManifest;
  return [manifest?.runtimeProof?.runtime, manifest?.runtime].filter(Boolean).join(' ');
}

function collectEngineHints(run, traces) {
  const repoProfile = run?.brownfieldState?.repositoryProfile ?? run?.repositoryProfile ?? null;
  const engine = String(repoProfile?.engine ?? '').toLowerCase();
  const hints = [engine, run?.brownfieldTechStack, runtimeHint(run), traces?.api_test?.testCommand, brownfieldCommandHint(run)]
    .filter(Boolean)
    .join(' ');
  return { engine, hints };
}

function isUnityContext(run, traces) {
  const { engine, hints } = collectEngineHints(run, traces);
  if (NATIVE_ENGINES.has(engine)) return true;
  if (traces?.e2e_test?.evidence?.proof?.nativeProject === true) return true;
  return UNITY_RE.test(hints);
}

function classifyNonBrowserStack(engines, stackHint) {
  const hasBrowser = engines.includes('browser');
  if (engines.includes('cli') && !hasBrowser) return 'cli';
  if (engines.includes('package') && !hasBrowser) return 'package';
  if (!engines.length && CLI_RE.test(stackHint)) return 'cli';
  if (!engines.length && PACKAGE_RE.test(stackHint)) return 'package';
  return null;
}

function collectStackHint(run, stackProfile) {
  return [
    stackProfile?.stackId,
    stackProfile?.archetypeId,
    run?.stackProfile?.stackId,
    run?.stackProfile?.archetypeId,
    run?.stackId,
    run?.archetypeId,
  ].filter(Boolean).join(' ');
}

function specializedEngine(run, ad, stackProfile, traces) {
  const { hints, engine } = collectEngineHints(run, traces);
  if (engine === 'unity') return null;
  const runtime = [hints, collectStackHint(run, stackProfile), run?.appProfile?.stackId,
    ad?.appProfile?.stackId, traces.api_test?.testSuite?.engine].join(' ');
  if (/godot/iu.test(runtime)) return 'godot';
  if (/unreal|\bUE5\b/iu.test(runtime)) return 'unreal';
  return null;
}

/**
 * Resolve the verification profile of a run or stack context.
 * @param {any} context
 * @returns {'unity'|'godot'|'unreal'|'cli'|'package'|'repository'|'web_api'|'web'}
 */
export function resolveVerificationProfile(context) {
  const { run, ad, repository, stackProfile } = extractRun(context);
  const traces = getTraces(run, ad);
  const engine = specializedEngine(run, ad, stackProfile, traces);
  if (engine) return engine;
  if (isUnityContext(run, traces)) return 'unity';

  const engines = getEngines(run, stackProfile);
  const nonBrowser = classifyNonBrowserStack(engines, collectStackHint(run, stackProfile));
  if (nonBrowser) return nonBrowser;

  const mode = run?.executionMode ?? run?.workflowGraph?.executionMode;
  if (repository === true || mode === 'brownfield') return 'repository';
  if (engines.includes('http') && !engines.includes('browser')) return 'web_api';
  return 'web';
}

function engineMeta(engine, purpose) {
  return Object.freeze({ label: engine + ' 验收', title: engine + ' 工程验收', phase: '引擎验收',
    owner: '引擎执行器', suiteLabel: engine + ' 工程验收', level: 'L2', purpose });
}

const API_TEST_META = Object.freeze({
  godot: engineMeta('Godot', '无界面导入、启动与可选的试玩脚本和画面检查'),
  unreal: engineMeta('UE5', '检查编辑器状态、关卡和画面，具体范围以宿主记录为准'),
  unity: Object.freeze({
    label: '引擎验收',
    title: '引擎独立验收',
    phase: '引擎验收',
    purpose: '运行 EditMode 逻辑测、PlayMode 真场景与 Visual QA 画面预检',
    owner: '独立引擎验收',
    suiteLabel: '引擎独立验收',
    level: 'L2',
  }),
  cli: Object.freeze({
    label: '命令验收',
    title: '命令行独立验收',
    phase: '命令验收',
    purpose: '在隔离目录执行真实 CLI 命令并校验退出码与输出副作用',
    owner: '独立命令验收',
    suiteLabel: '命令契约测试',
    level: 'L2',
  }),
  package: Object.freeze({
    label: '包契约测',
    title: '包接口与契约验收',
    phase: '包契约测',
    purpose: '独立安装打包产物并验证公开导出接口与契约',
    owner: '独立契约验收',
    suiteLabel: '包接口契约测试',
    level: 'L2',
  }),
  repository: Object.freeze({
    label: '仓库测试',
    title: '仓库独立验收',
    phase: '仓库验收',
    purpose: '在隔离工作区执行目标仓库自动化测试与运行态校验',
    owner: '独立仓库验收',
    suiteLabel: '仓库独立验收',
    level: 'L2',
  }),
  web_api: Object.freeze({
    label: '接口验收',
    title: '接口与契约验收',
    phase: '接口验收',
    purpose: '独立生成并执行 HTTP 接口与数据库持久化测试',
    owner: '独立测试 Agent',
    suiteLabel: 'HTTP 接口测试',
    level: 'L2',
  }),
  web: Object.freeze({
    label: '接口验收',
    title: '接口与契约验收',
    phase: '接口验收',
    purpose: '独立生成并执行 HTTP 接口与数据库持久化测试',
    owner: '独立测试 Agent',
    suiteLabel: 'HTTP 接口测试',
    level: 'L2',
  }),
});

const RELEASE_META = Object.freeze({
  unity: Object.freeze({
    label: '构建冷启',
    title: '独立构建与冷启复验',
    phase: '构建冷启',
    purpose: '同版本构建 Windows 独立程序，脱离编辑器冷启动并核验首帧',
    owner: '独立交付门禁',
    suiteLabel: '独立构建冷启',
    level: 'L4',
  }),
  repository: Object.freeze({
    label: '分支交付',
    title: '候选分支与交付复验',
    phase: '分支交付',
    purpose: '核验同版本测审凭据，输出候选分支、RTM 追踪矩阵与交付总览',
    owner: '交付复验器',
    suiteLabel: '交付门禁复验',
    level: 'L4',
  }),
  default: Object.freeze({
    label: '交付复验',
    title: '封存与冷启复验',
    phase: '封存交付',
    purpose: 'SHA-256 封存归档，全新空目录解包冷启动并复验核心用例',
    owner: '交付复验器',
    suiteLabel: '交付包复验',
    level: 'L4',
  }),
});

const STATIC_NODE_META = Object.freeze({
  intake: { label: '原始需求', title: '原始需求锁定', phase: '需求录入', purpose: '锁定需求原文与版本快照', owner: '产品席', suiteLabel: '原始需求' },
  meeting: { label: '需求会议', title: '多席需求会议', phase: '三席讨论', purpose: '产品 / 架构 / 测试并发提案与收敛', owner: '多角色会议', suiteLabel: '需求会议' },
  prd: { label: '需求规格', title: '需求基线（PRD）', phase: 'SRS 基线', purpose: '功能范围、优先级与验收标准基线', owner: 'PRD 门禁', suiteLabel: '需求基线' },
  spec: { label: '设计规格', title: '规格与契约设计', phase: '详细设计', purpose: '逻辑模块、数据模型、接口契约与测试计划设计', owner: '规格师', suiteLabel: '设计规格' },
  planning: { label: '任务拆解', title: 'PM 任务拆解与排期', phase: 'PM 排期', purpose: '架构方案、任务 DAG 拆解与 CPM 排期', owner: 'PM 编排', suiteLabel: '任务拆解' },
  design_review: { label: '设计评审', title: '编码前设计评审', phase: '设计评审', purpose: '检查清单、测试计划与风险台账核查', owner: '设计审查', suiteLabel: '设计评审' },
  coding: { label: '开发自测', title: '编码与单元自测', phase: '增量开发', purpose: '按分层依赖隔离编码、局部自测与串行合入', owner: '编码 Agent', suiteLabel: '单元自检', level: 'L1' },
  review: { label: '代码审查', title: '独立代码审查', phase: '独立审查', purpose: '四席并行核对源码、测试报告与实机证物', owner: '独立代码审查', suiteLabel: '独立审查' },
});

function buildInapplicableE2e(profile, reason, owner) {
  return {
    id: 'e2e_test',
    profile,
    label: '浏览器 E2E',
    title: '浏览器端到端验收',
    phase: '不适用',
    purpose: reason,
    owner,
    suiteLabel: '浏览器端到端（不适用）',
    level: 'L3',
    applicable: false,
    inapplicableReason: reason,
  };
}

function hasActiveE2eTrace(traces) {
  const status = traces?.e2e_test?.status;
  return Boolean(status && status !== 'pending' && status !== 'skipped');
}

function limitedBrowser(run, traces) {
  const suite = traces.e2e_test?.testSuite ?? run?.automaticDelivery?.attempts?.at(-1)?.browser;
  if (!suite) return null;
  if (suite.runner === 'browser-extension-mv3') return 'MV3 清单与 CSP 静态检查';
  if (suite.probeOnly || suite.runner === 'playwright-universal') return '浏览器页面加载与异常检查';
  if (['static-web', 'http-smoke-probe'].includes(suite.runner)) return '首页 HTTP 探活';
  if (suite.runner === 'repo-e2e-command' && !suite.interactionVerified) return '仓库测试命令';
  return null;
}

function resolveE2ePresentation(profile, run, traces) {
  if (profile === 'godot' || profile === 'unreal') {
    return buildInapplicableE2e(profile, '原生引擎工程不执行浏览器 E2E，玩法验证需独立证据', '不适用（非 Web）');
  }
  if (profile === 'unity') {
    return buildInapplicableE2e(
      profile,
      '原生引擎项目无网页 DOM，端到端验收已由 Unity PlayMode 真场景与独立冷启承接',
      '不适用（非 Web）',
    );
  }
  if (profile === 'cli' || profile === 'package' || profile === 'web_api') {
    return buildInapplicableE2e(profile, '当前技术栈无前端浏览器界面，不执行浏览器端到端验收', '不适用（非浏览器）');
  }
  if (profile === 'repository' && !isGraphNodeEnabled(run, 'e2e_test', false) && !hasActiveE2eTrace(traces)) {
    return buildInapplicableE2e(profile, '当前存量仓库未启用浏览器端到端验收，以仓库独立验收为准', '未启用');
  }
  const limit = limitedBrowser(run, traces);
  if (limit) return { id: 'e2e_test', profile, label: '工程检查', title: limit, phase: '工程检查',
    purpose: limit + '，未验证浏览器业务交互', owner: '验收执行器', suiteLabel: limit,
    level: 'L2', applicable: true, inapplicableReason: '' };
  return {
    id: 'e2e_test',
    profile,
    label: '浏览器 E2E',
    title: '浏览器端到端验收',
    phase: '浏览器 E2E',
    purpose: 'Playwright 真实 Edge 桌面端交互验收',
    owner: '独立测试 Agent',
    suiteLabel: 'Playwright 浏览器验收',
    level: 'L3',
    applicable: true,
    inapplicableReason: '',
  };
}

function fallbackNodePresentation(nodeId, profile, run, traces) {
  const graphTitle = run?.workflowGraph?.nodes?.find(n => n?.id === nodeId)?.title?.trim();
  const traceTitle = traces?.[nodeId]?.title?.trim();
  const fallback = graphTitle || traceTitle || nodeId;
  return {
    id: nodeId,
    profile,
    label: fallback,
    title: fallback,
    phase: fallback,
    purpose: '流程步骤',
    owner: '工作流节点',
    suiteLabel: fallback,
    level: '',
    applicable: true,
    inapplicableReason: '',
  };
}

/**
 * Resolve stack-aware presentation metadata for a workflow node ID.
 * @param {string} nodeId
 * @param {any} [context]
 */
export function resolveNodePresentation(nodeId, context) {
  const { run, ad } = extractRun(context);
  const profile = resolveVerificationProfile(context);
  const traces = getTraces(run, ad);

  if (nodeId === 'meeting' && traces?.meeting?.meetingAudit?.mode === 'source') {
    return { id: nodeId, profile, ...STATIC_NODE_META.meeting, label: '原文登记', title: '按原文直接登记基线', applicable: true, inapplicableReason: '' };
  }
  if (nodeId === 'api_test') {
    return { id: nodeId, profile, ...(API_TEST_META[profile] ?? API_TEST_META.web), applicable: true, inapplicableReason: '' };
  }
  if (nodeId === 'e2e_test') return resolveE2ePresentation(profile, run, traces);
  if (nodeId === 'release') {
    return { id: nodeId, profile, ...(RELEASE_META[profile] ?? RELEASE_META.default), applicable: true, inapplicableReason: '' };
  }
  const base = STATIC_NODE_META[nodeId];
  if (base) return { id: nodeId, profile, level: '', ...base, applicable: true, inapplicableReason: '' };
  return fallbackNodePresentation(nodeId, profile, run, traces);
}

const DOC_RULES = [
  { key: 'test-plan', re: /^test-plan(?:\.v\d+)?\.md$/iu, label: '前置测试计划与矩阵', category: 'plan', priority: 1 },
  { key: 'playwright-plan', re: /^playwright-plan-.*\.md$/iu, label: '浏览器 E2E 测试计划', category: 'plan', priority: 2 },
  { key: 'rtm-matrix', re: /^(?:docs\/)?(?:rtm-matrix|appendix-verification-rtm)(?:\.v\d+)?\.md$/iu, label: '需求追踪矩阵 (RTM)', category: 'trace', priority: 3 },
  { key: 'integration-report', re: /^(?:docs\/)?integration-test-report(?:\.v\d+)?\.md$/iu, label: '独立集成测试报告', category: 'report', priority: 4 },
  { key: 'brownfield-test-log', re: /^brownfield-test(?:\.v\d+)?\.log$/iu, label: '仓库测试终端日志', category: 'log', priority: 5 },
  { key: 'tested-candidate', re: /^tested-candidate(?:\.v\d+)?\.md$/iu, label: '同版本测试绑定回执', category: 'receipt', priority: 6 },
  { key: 'visual-qa', re: /^(?:api-test-visual-qa|runtime-proof-audit|visual-qa-manifest)(?:\.v\d+)?\.json$/iu, label: '画面与运行态证物', category: 'evidence', priority: 7 },
  { key: 'review-report', re: /^review-report-.*\.md$/iu, label: '独立代码审查报告', category: 'review', priority: 8 },
  { key: 'test-script', re: /(?:http|browser|e2e|api).*\.test\.[cm]?js$|^tests\/.*\.[a-z]+$/iu, label: '独立验收测试脚本', category: 'script', priority: 9 },
];

function artifactRevisionRank(name) {
  const m = /\.v(\d+)\.[^.]+$/iu.exec(name);
  if (m) return Number(m[1]);
  const r = /-r(\d+)\./iu.exec(name);
  return r ? Number(r[1]) : 0;
}

function classifyTestSourceGroup(filePath) {
  const norm = filePath.replace(/\\/gu, '/');
  if (/EditMode/iu.test(norm)) return 'EditMode 纯逻辑单测';
  if (/PlayMode/iu.test(norm)) return 'PlayMode 真场景测试';
  if (/^scripts\//iu.test(norm)) return '测试执行入口脚本';
  if (/e2e|playwright|browser/iu.test(norm)) return '端到端浏览器测试';
  if (/api|http|contract/iu.test(norm)) return '接口与契约测试';
  return '自动化测试源码';
}

const HOW_TESTED_BY_PROFILE = Object.freeze({
  godot: 'Godot 无界面导入与启动。试玩脚本和画面检查以实际执行记录为准。',
  unreal: 'Unreal Engine 编辑器与关卡检查。截图和玩家操作分别核对。',
  unity: '编码前产出测试计划矩阵 → 编码中编写 EditMode/PlayMode 测试源码 → 独立节点执行受保护测试脚本（EditMode 纯逻辑 + PlayMode 真场景 + Visual QA 截屏）→ 脱离编辑器构建独立程序并冷启动核验首帧。',
  cli: '编码前产出测试计划矩阵 → 隔离目录执行真实 CLI 命令与参数边界测试 → 核验退出码、标准输出与文件副作用 → 独立封包冷启复验。',
  package: '编码前产出测试计划矩阵 → 实际打包并离线安装到隔离环境 → 调用公开接口并核对冻结的输入输出 → 封包冷启复验。',
  repository: '编码前产出测试计划与前审 → 在隔离工作区执行目标仓库自有测试脚本与运行态证明 → 独立审查清零后核验同版本交付。',
  web_api: '编码前产出测试计划矩阵 → 独立生成 HTTP 接口与数据库持久化测试脚本（AST 防删弱断言）→ 空目录解包冷启动重跑复验。',
  web: '编码前产出测试计划矩阵 → 独立执行 HTTP 接口与数据库持久化测试 + 真实 Edge 浏览器 Playwright 交互验收 → 解压 ZIP 到全新空目录冷启动重跑双套件。',
});

function collectCommands(run, traces) {
  const raw = [
    traces?.api_test?.testCommand,
    traces?.coding?.testCommand,
    run?.brownfieldState?.brownfield?.testResult?.command,
    run?.brownfieldState?.brownfield?.verifyCommand,
  ];
  return [...new Set(raw.map(s => (typeof s === 'string' ? s.trim() : '')).filter(Boolean))];
}

function artifactBytes(art) {
  if (typeof art?.bytes === 'number') return art.bytes;
  return typeof art?.content === 'string' ? art.content.length : 0;
}

function shouldReplaceDoc(prev, rev, art) {
  if (!prev) return true;
  if (rev !== prev.rev) return rev > prev.rev;
  return !art.versionOf && Boolean(prev.artifact?.versionOf);
}

function collectTestDocuments(run, traces) {
  const rawArtifacts = [
    ...(Array.isArray(run?.artifacts) ? run.artifacts : []),
    ...Object.values(traces).flatMap(t => (Array.isArray(t?.artifacts) ? t.artifacts : [])),
  ];
  const picked = new Map();
  for (const art of rawArtifacts) {
    const name = typeof art?.name === 'string' ? art.name : '';
    const rule = name ? DOC_RULES.find(r => r.re.test(name)) : null;
    if (!rule) continue;
    const key = rule.key === 'test-script' ? `script:${name}` : rule.key;
    const rev = artifactRevisionRank(name);
    if (shouldReplaceDoc(picked.get(key), rev, art)) {
      picked.set(key, { key, name, label: rule.label, category: rule.category, priority: rule.priority, bytes: artifactBytes(art), rev, artifact: art });
    }
  }
  return [...picked.values()].sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name));
}

function normalizeTestPath(raw) {
  if (typeof raw !== 'string') return '';
  const norm = raw.replace(/\\/gu, '/').trim();
  if (!norm || norm.endsWith('.meta') || norm.endsWith('.asmdef')) return '';
  return TEST_FILE_RE.test(norm) ? norm : '';
}

function gatherRawPaths(run, traces) {
  const diffFiles = (run?.brownfieldDiff?.changedFiles ?? []).map(f => (typeof f === 'string' ? f : f?.path));
  const taskFiles = (run?.tasks ?? []).flatMap(t => [
    ...(t?.writePaths ?? []),
    ...(t?.suggestedFiles ?? []),
    ...(t?.writtenFiles ?? []),
  ]);
  const statusFiles = Object.values(run?.taskStatuses ?? {}).flatMap(st => st?.writtenFiles ?? []);
  const scriptFiles = Object.values(traces).map(tr => tr?.testSuite?.scriptArtifact);
  return [...diffFiles, ...taskFiles, ...statusFiles, ...scriptFiles];
}

function collectTestSources(run, traces) {
  const files = [...new Set(gatherRawPaths(run, traces).map(normalizeTestPath).filter(Boolean))].sort();
  const groupMap = new Map();
  for (const file of files) {
    const group = classifyTestSourceGroup(file);
    if (!groupMap.has(group)) groupMap.set(group, []);
    groupMap.get(group).push(file);
  }
  return {
    testSourceFiles: files,
    testSourceGroups: [...groupMap.entries()].map(([group, list]) => ({ group, files: list })),
  };
}

/**
 * Collect white-box testing visibility data (how tested, commands, test documents,
 * test source files, and non-applicable layer explanations) for any run.
 * @param {any} run
 * @param {any} [ad]
 */
export function collectTestInventory(run, ad = null) {
  const ctx = { run, ad };
  const profile = resolveVerificationProfile(ctx);
  const traces = getTraces(run, ad);
  const { testSourceFiles, testSourceGroups } = collectTestSources(run, traces);
  const e2ePres = resolveNodePresentation('e2e_test', ctx);
  const limit = e2ePres.applicable && limitedBrowser(run, traces);
  const inapplicableNotes = !e2ePres.applicable && e2ePres.inapplicableReason
    ? [{ id: 'e2e_test', label: e2ePres.title, reason: e2ePres.inapplicableReason }]
    : [];

  return {
    profile,
    howTestedSummary: limit ? limit + '，缺少真实浏览器业务交互证据。' :
      HOW_TESTED_BY_PROFILE[profile] ?? HOW_TESTED_BY_PROFILE.web,
    commands: collectCommands(run, traces),
    testDocuments: collectTestDocuments(run, traces),
    testSourceFiles,
    testSourceGroups,
    inapplicableNotes,
  };
}
