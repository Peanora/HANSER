import { analyzeParallelPlan } from '../coder/parallel-plan.mjs';
import { SINGLE_DEV_MAX_WRITE_PATHS, assessScopeProfile } from '../spec/scope-profile.mjs';
import { assignmentBlocks, matchAssignmentFiles } from '../workflow/assignment.mjs';
import { hash } from './fields.mjs';
import { sanitizePlannedFilePath } from './paths.mjs';
import { normalizeTaskDag, validateTaskDagStructure, attachCpmSchedule } from './task-dag.mjs';

function isOfflineBrowserSpec(spec) {
  if (spec?.persistenceRequired !== false || spec.apiRoutes?.length) return false;
  const text = [spec.summary, ...(spec.requirements ?? []).map(r => r.description)].join(' ');
  return /localStorage/i.test(text) && /离线|\boffline\b/i.test(text);
}

function buildFallbackArchitecture(spec, needsDb) {
  if (isOfflineBrowserSpec(spec)) {
    return {
      overview: '浏览器独立运行，受控入口仅提供静态预览。',
      layers: [
        { name: '领域层', responsibility: '业务规则和输入校验', files: ['public/model.js'] },
        { name: '预览层', responsibility: '托管静态资源', files: ['src/app.mjs'] },
        { name: '页面层', responsibility: '离线交互和读写', files: ['public/index.html', 'public/app.js', 'public/styles.css'] },
        { name: '自测', responsibility: '领域逻辑和预览入口', files: ['tests/app.test.mjs'] },
      ],
      dataFlow: '页面交互 → 浏览器领域校验 → localStorage → 刷新读回',
      persistence: '仅使用浏览器 localStorage。',
      verificationStrategy: '单测覆盖业务边界，Edge 验证真实交互、离线加载和刷新持久化。',
    };
  }
  return {
    overview: `${spec?.title || 'Web 应用'} 采用受控 Node.js HTTP 外壳（server.mjs）+ 业务路由模块（src/app.mjs）${needsDb ? ' + 本地 SQLite 数据层（src/db.mjs）' : ''} + 响应式原生前端页面（public/），前后端职责分离并通过独立测试脚本验证。`,
    layers: [
      {
        name: needsDb ? '数据与领域层' : '核心领域与状态层',
        responsibility: needsDb ? '管理 SQLite 表结构初始化、参数校验、状态流转与冲突约束' : '管理业务数据结构、状态校验与核心计算逻辑',
        files: [needsDb ? 'src/db.mjs' : 'src/model.mjs'],
      },
      {
        name: '服务端接口层',
        responsibility: '提供 REST API 路由、输入验证、结构化错误码与静态资源托管',
        files: ['src/app.mjs'],
      },
      {
        name: '响应式前端层',
        responsibility: '实现桌面端交互界面、表单反馈、筛选/状态更新与空态展示',
        files: ['public/index.html', 'public/app.js', 'public/styles.css'],
      },
      {
        name: '开发自测',
        responsibility: '覆盖业务规则与边界条件，验证开发增量集成后的行为',
        files: ['tests/app.test.mjs'],
      },
    ],
    dataFlow: '浏览器 UI 发起 JSON API 请求 → src/app.mjs 校验并调用领域/数据层 → 返回结构化 JSON 响应 → 前端局部刷新状态与列表。',
    persistence: needsDb ? '使用 Node.js 内置 node:sqlite 持久化到运行时指定数据库路径，服务重启后完整恢复。' : '内存/本地状态按规格维护。',
    verificationStrategy: '编码 Agent 先执行沙盒单测与无头 Edge 桌面冒烟；独立验收阶段运行标准 node:test HTTP/SQLite 重启持久化与桌面 Edge 脚本，再经独立代码审查与干净目录冷启复验。',
  };
}

function buildFallbackTaskOne(needsDb, firstHalf) {
  return {
    id: 'TASK-001',
    title: needsDb ? '数据表结构与持久化模块' : '核心领域模型与业务规则',
    description: needsDb
      ? '设计并实现 SQLite 表结构、初始化迁移、基础读写方法以及关键校验/冲突约束。'
      : '设计并实现核心领域数据结构、业务计算/状态流转与输入校验逻辑。',
    phase: '数据与领域层',
    owner: '后端工程师',
    dependsOn: [],
    requirementIds: firstHalf,
    acceptance: [
      needsDb ? '支持独立数据库文件初始化，服务重启后数据完整保留' : '核心业务规则与边界校验行为符合规格',
      '所有非法输入返回清晰的结构化错误，不产生脏数据',
    ],
    writePaths: [needsDb ? 'src/db.mjs' : 'src/model.mjs'],
    inputs: ['设计规格 spec.md 中的数据模型与业务规则'],
    outputs: [needsDb ? 'src/db.mjs 数据库访问模块' : 'src/model.mjs 领域模型模块'],
  };
}

// Used only after a linked, confirmed scope decision. Keep the actual file
// boundaries executable and independently validate them before dispatch.
export function buildAdaptivePlan(spec, strategy, requirements = '') {
  const direct = strategy.mode === 'direct';
  const executionMode = direct ? 'single_dev' : 'layered';
  const requirementIds = spec.requirements.map(r => r.id);
  const blocks = assignmentBlocks(spec, direct, requirements);
  const tasks = direct ? [{
    id: 'TASK-001', title: spec.title || '交付应用', description: spec.summary || '完整实现并自测',
    writePaths: [...new Set(blocks.flatMap(b => b[1]))], requirementIds, dependsOn: [], acceptance: blocks.map(b => b[2]),
  }] : blocks.map(([title, writePaths, description], i) => ({
    id: 'TASK-00' + (i + 1), title, description, writePaths, requirementIds, acceptance: [description],
    dependsOn: i ? ['TASK-00' + i] : [], owner: '开发 Agent', phase: title,
    inputs: i ? ['上一增量实际文件与接口'] : ['已确认的规格'], outputs: writePaths,
  }));
  const normalized = normalizeTaskDag(tasks, spec);
  const architecture = buildFallbackArchitecture(spec, Boolean(spec.persistenceRequired));
  const schedule = attachCpmSchedule(normalized);
  const structure = validateTaskDagStructure({ rawTasks: tasks, tasks: normalized, spec,
    maxWritePathsPerTask: direct ? SINGLE_DEV_MAX_WRITE_PATHS : 3 });
  const unmapped = matchAssignmentFiles(spec, normalized.flatMap(task => task.writePaths), requirements)
    .filter(p => sanitizePlannedFilePath(p));
  if (unmapped.length) {
    structure.ok = false;
    structure.status = 'invalid';
    structure.violations.push('unmapped_files');
    structure.unmapped = unmapped;
  }
  if (tasks.length > 3) strategy = { ...strategy, reason: '按规格拆分领域、接口与页面模块，联调后独立验收' };
  architecture.layers = blocks.map(([name, files, responsibility]) => ({ name, files, responsibility }));
  return { source: 'adaptive', tasks: normalized, architecture, schedule, structure, executionMode,
    scopeProfile: assessScopeProfile({ requirements: spec.summary, spec }), strategy,
    parallelPlan: analyzeParallelPlan({ tasks: normalized, layers: schedule.layers, executionMode }),
    planRevision: hash(JSON.stringify({ executionMode, architecture, tasks: normalized, strategy })), receipt: null };
}

export function buildFallbackTaskPlan(spec, source = 'deterministic') {
  const reqIds = (spec?.requirements ?? []).map(r => r.id);
  const firstHalf = reqIds.slice(0, Math.max(1, Math.ceil(reqIds.length / 2)));
  const secondHalf = reqIds.slice(firstHalf.length);
  const needsDb = Boolean(spec?.persistenceRequired);

  const architecture = buildFallbackArchitecture(spec, needsDb);
  const rawTasks = [
    buildFallbackTaskOne(needsDb, firstHalf),
    {
      id: 'TASK-002',
      title: '服务端 HTTP API 与业务逻辑实现',
      description: '在 src/app.mjs 中实现全部业务 API 路由、状态码处理、静态页面托管及模块装配。',
      phase: '服务端接口层',
      owner: '后端工程师',
      dependsOn: ['TASK-001'],
      requirementIds: reqIds,
      acceptance: [
        '规格中声明的全部 HTTP 路由可正常调用并返回约定 JSON 结构',
        '空值、越界、状态非法或冲突操作返回准确的 4xx 错误码',
      ],
      writePaths: ['src/app.mjs'],
      inputs: ['TASK-001 模块接口', '设计规格 spec.md 中的接口契约'],
      outputs: ['src/app.mjs 应用入口（createApp）'],
    },
    {
      id: 'TASK-003',
      title: '响应式前端页面与交互流程',
      description: '构建桌面端（1280px）页面，打通全部创建、查询、编辑、状态操作与错误提示。',
      phase: '前端交互层',
      owner: '前端工程师',
      dependsOn: ['TASK-001'],
      requirementIds: secondHalf.length ? secondHalf : reqIds,
      acceptance: [
        '桌面端无控制台报错、无横向溢出、核心控件可正常操作',
        '页面刷新后正确从后端重新加载并展示最新状态',
      ],
      writePaths: ['public/index.html', 'public/app.js', 'public/styles.css'],
      inputs: ['TASK-001 数据模型与设计规格 spec.md 中的接口约定'],
      outputs: ['public/index.html', 'public/app.js', 'public/styles.css'],
    },
    {
      id: 'TASK-004',
      title: '前后端联调与开发自测',
      description: '集成已有增量，编写单元测试覆盖核心业务与边界场景，检查页面和接口配合情况。',
      phase: '增量集成',
      owner: '开发工程师',
      dependsOn: ['TASK-002', 'TASK-003'],
      requirementIds: reqIds,
      acceptance: [
        '沙盒内 node --test 全部通过，页面冒烟自检通过',
        '提交经过开发自测的集成候选版本',
      ],
      writePaths: ['tests/app.test.mjs'],
      inputs: ['TASK-001~003 全部源码产物'],
      outputs: ['tests/app.test.mjs', '集成候选提交'],
    },
  ];

  if (isOfflineBrowserSpec(spec)) {
    const [domain, preview, ui, integration] = rawTasks;
    Object.assign(domain, { owner: '前端工程师', writePaths: ['public/model.js'], outputs: ['public/model.js 领域规则'] });
    Object.assign(preview, {
      title: '静态资源预览', description: '实现 createApp，仅托管 public/ 下的静态文件。',
      inputs: ['静态资源清单'], acceptance: ['页面和脚本正确加载，未知路径返回 404'],
    });
    ui.acceptance = ['相对路径直接打开页面可用', '刷新后从 localStorage 恢复已保存状态'];
    integration.title = '离线交互和预览自测';
    integration.description = '测试领域模块、静态入口和页面交互，验证断网操作。';
  }
  const tasks = normalizeTaskDag(rawTasks, spec);
  const schedule = attachCpmSchedule(tasks);
  const parallelPlan = analyzeParallelPlan({ tasks, layers: schedule.layers, executionMode: 'layered' });
  return {
    source,
    architecture,
    tasks,
    schedule,
    parallelPlan,
    planRevision: hash(JSON.stringify({ architecture, tasks })),
    receipt: null,
  };
}
