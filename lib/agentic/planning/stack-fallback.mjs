import { analyzeParallelPlan } from '../coder/parallel-plan.mjs';
import { normalizeTaskEstimate } from '../schedule.mjs';
import { SINGLE_DEV_MAX_WRITE_PATHS } from '../spec/scope-profile.mjs';
import { hash } from './fields.mjs';
import { sanitizePlannedFilePath } from './paths.mjs';
import { validateTaskDagStructure, attachCpmSchedule } from './task-dag.mjs';
import { buildFallbackTaskPlan } from './web-fallback.mjs';

// A runtime adapter describes how to run a project. It does not determine its
// language, entry point, build manifest or test layout.
const STACK_PLAN_PATHS = {
  'node-ts-react-fullstack': ['package.json', 'tsconfig.json', 'src/server.ts', 'client/main.tsx', 'index.html', 'tests/app.test.ts'],
  'node-vue-fullstack': ['package.json', 'tsconfig.json', 'src/server.ts', 'client/main.ts', 'client/App.vue', 'index.html', 'tests/app.test.ts'],
  'python-fastapi-web': ['requirements.txt', 'src/main.py', 'public/index.html', 'public/app.js', 'tests/test_app.py'],
  'python-fastapi-api': ['requirements.txt', 'src/main.py', 'tests/test_app.py'],
  'node-express-api': ['package.json', 'tsconfig.json', 'src/app.ts', 'tests/app.test.ts'],
  'go-gin-api': ['go.mod', 'src/main.go', 'src/main_test.go'],
  'java-spring-api': ['pom.xml', 'src/main/java/app/Application.java', 'src/test/java/app/ApplicationTest.java'],
  'react-vite-spa': ['package.json', 'tsconfig.json', 'index.html', 'src/main.tsx', 'tests/app.test.ts'],
  'vue-vite-spa': ['package.json', 'tsconfig.json', 'index.html', 'src/main.ts', 'src/App.vue', 'tests/app.test.ts'],
  'python-cli': ['requirements.txt', 'src/cli.py', 'tests/test_cli.py'],
  'node-ts-cli': ['src/cli.mjs', 'tests/cli.test.mjs'],
  'go-cli': ['go.mod', 'src/main.go', 'src/main_test.go'],
  'ts-npm-sdk': ['package.json', 'src/index.mjs', 'tests/sdk.test.mjs'],
  'python-package': ['pyproject.toml', 'src/app/__init__.py', 'tests/test_app.py'],
  'edge-chrome-extension': ['manifest.json', 'popup/index.html', 'popup/popup.js', 'src/logic.mjs', 'tests/ext.test.mjs'],
  'node-mcp-bot': ['package.json', 'src/server.mjs', 'tests/server.test.mjs'],
  'python-mcp-bot': ['requirements.txt', 'src/main.py', 'tests/test_app.py'],
  'web-canvas-game': ['public/index.html', 'public/game.js', 'src/engine.mjs', 'tests/game.test.mjs'],
  'godot4-3d-game': ['project.godot', 'scenes/Main.tscn', 'scripts/Main.gd', 'tools/generate_assets.py', 'tests/smoke.gd'],
};

function defaultPathsForStack(stackProfile) {
  const stackId = stackProfile.stackId ?? stackProfile.stack.id;
  const paths = STACK_PLAN_PATHS[stackId];
  if (!paths?.length) throw new Error('未配置该技术栈的默认任务文件 ' + stackId);
  return paths.map(p => {
    if (!sanitizePlannedFilePath(p, stackProfile.filePolicy)) throw new Error('默认任务文件不符合技术栈约定 ' + p);
    return p;
  });
}

export function stackArchitecture(spec, stackProfile, writePaths) {
  return {
    overview: `${spec?.title || stackProfile.archetype.name} 采用 ${stackProfile.stack.name} 架构实现并通过对应独立验收引擎验证。`,
    layers: [{ name: stackProfile.archetype.name, responsibility: '核心功能实现与单元测试', files: writePaths }],
    dataFlow: `${stackProfile.archetype.name} 按规格处理输入并输出结构化结果。`,
    persistence: spec?.persistenceRequired ? '按技术栈契约持久化本地数据。' : '轻量无状态或本地文件存储。',
    verificationStrategy: `采用 ${stackProfile.verificationEngines.join(' / ')} 验收引擎与独立代码审查。`,
  };
}

const GAME_3D_MILESTONE_RE = /(?:3d|blender|three\.js|webgpu|godot|开放世界|赛车|赛博|open[- ]world)/iu;

function is3dGameMilestoneCandidate(spec, stackProfile) {
  const stackId = stackProfile?.stackId ?? stackProfile?.stack?.id;
  if (stackId !== 'web-canvas-game' && stackId !== 'godot4-3d-game') return false;
  const text = `${spec?.title || ''} ${(spec?.requirements || []).map(r => r.title || r.description || '').join(' ')}`;
  return GAME_3D_MILESTONE_RE.test(text);
}

function build3dGameMilestoneTasks({ stackProfile, reqIds }) {
  const stackId = stackProfile.stackId ?? stackProfile.stack.id;
  const allReqs = reqIds.length ? reqIds : ['REQ-001'];
  if (stackId === 'godot4-3d-game') {
    return [
      {
        id: 'TASK-001', milestone: 'M1', title: 'Godot 4 核心数值、存档与无头 Bot 仿真验证',
        description: '建立 project.godot、共享经济/升级/重铸规则脚本（scripts/game_state.gd）与无头自动试玩测试 Bot（tests/bot_playtest.gd），验证存档回环、同目标升级提速与策略差异。',
        phase: 'M1 · 核心规则与Bot', owner: '系统数值工程师', dependsOn: [], requirementIds: allReqs,
        acceptance: ['godot --headless --script res://tests/bot_playtest.gd 零报错通过'],
        writePaths: ['project.godot', 'scripts/game_state.gd', 'tests/bot_playtest.gd'],
        inputs: ['设计规格 spec.md'], outputs: ['project.godot', 'scripts/game_state.gd', 'tests/bot_playtest.gd'],
        estimate: normalizeTaskEstimate({}),
      },
      {
        id: 'TASK-002', milestone: 'M2', title: '风格化 3D 世界、定制 Shader 与尺度成长表现',
        description: '编写定制 .gdshader（大气天空、水面/能量波、边缘光材质）与程序化 3D 场景/巨物尺度对照（scenes/Main.tscn、scripts/Main.gd），实现核心爽点交互与手感。',
        phase: 'M2 · 3D场景与Shader', owner: '图形与玩法工程师', dependsOn: ['TASK-001'], requirementIds: allReqs,
        acceptance: ['Godot 4 无头导入与运行零报错，无死黑天空或闪白过曝'],
        writePaths: ['scenes/Main.tscn', 'scripts/Main.gd', 'shaders/world.gdshader', 'shaders/entity.gdshader'],
        inputs: ['M1 数值模块与 project.godot'], outputs: ['scenes/Main.tscn', 'scripts/Main.gd', 'shaders/world.gdshader'],
        estimate: normalizeTaskEstimate({}),
      },
      {
        id: 'TASK-003', milestone: 'M3', title: 'HUD 交互引导、重铸确认、程序化音效与交付说明',
        description: '完善清晰大字 HUD、点按/长按/快捷键、重铸确认框（失去/保留/获得+取消）、程序化音效与交付说明.md。',
        phase: 'M3 · UI与体验打磨', owner: '体验工程师', dependsOn: ['TASK-002'], requirementIds: allReqs,
        acceptance: ['干净目录导入运行零报错且 bot_playtest.gd 全绿'],
        writePaths: ['scripts/hud.gd', 'scripts/audio.gd', '交付说明.md'],
        inputs: ['M2 3D 场景'], outputs: ['scripts/hud.gd', 'scripts/audio.gd', '交付说明.md'],
        estimate: normalizeTaskEstimate({}),
      },
    ];
  }
  return [
    {
      id: 'TASK-001', milestone: 'M1', title: 'Blender 3D PBR 资产建模与贴图底座',
      description: '编写 Blender 无头脚本 tools/generate_assets.py 导出高精细 .glb 模型与程序化 PBR 贴图。',
      phase: 'M1 · 资产建模', owner: '3D 美术工程师', dependsOn: [], requirementIds: allReqs,
      acceptance: ['Blender 导出有效 .glb 并生成预览图'],
      writePaths: ['tools/generate_assets.py', 'public/js/textures.js', 'public/js/assets.js'],
      inputs: ['设计规格 spec.md'], outputs: ['tools/generate_assets.py', 'public/js/textures.js', 'public/js/assets.js'],
      estimate: normalizeTaskEstimate({}),
    },
    {
      id: 'TASK-002', milestone: 'M2', title: '核心物理、音效、HUD 与单元测试',
      description: '实现纯 ESM 物理/AI/计分逻辑（src/physics.mjs）、引擎音效、HUD 与 node:test 全量单测。',
      phase: 'M2 · 物理与单测', owner: '核心引擎工程师', dependsOn: ['TASK-001'], requirementIds: allReqs,
      acceptance: ['node --test 全部单元测试通过'],
      writePaths: ['src/physics.mjs', 'public/js/physics.mjs', 'public/js/audio.js', 'public/js/hud.js', 'tests/physics.test.mjs'],
      inputs: ['设计规格 spec.md'], outputs: ['src/physics.mjs', 'tests/physics.test.mjs'],
      estimate: normalizeTaskEstimate({}),
    },
    {
      id: 'TASK-003', milestone: 'M3', title: 'Three.js PBR 世界渲染、克制泛光与视觉打磨',
      description: '通过离线 /vendor/three/ 组装大气天空球、湿润沥青反射、阴影、克制 Bloom 与入口页面，通过视觉门禁。',
      phase: 'M3 · 视觉打磨', owner: '图形渲染工程师', dependsOn: ['TASK-002'], requirementIds: allReqs,
      acceptance: ['浏览器 0 报错且通过像素过曝/死黑天空视觉门禁'],
      writePaths: ['public/index.html', 'public/css/style.css', 'public/js/world.js', 'public/js/main.js'],
      inputs: ['M1 资产与 M2 物理模块'], outputs: ['public/index.html', 'public/js/world.js', 'public/js/main.js'],
      estimate: normalizeTaskEstimate({}),
    },
  ];
}

function buildMultiStackFallbackPlan({ spec, source, stackProfile, scopeProfile, estimateCalibration, receipt = undefined }) {
  const reqIds = (spec?.requirements ?? []).map(r => r.id);
  const use3dMilestones = is3dGameMilestoneCandidate(spec, stackProfile);
  const tasks = use3dMilestones
    ? build3dGameMilestoneTasks({ stackProfile, reqIds })
    : [{
      id: 'TASK-001',
      title: `${stackProfile.archetype.shortLabel}核心实现与单测`,
      description: `基于 ${stackProfile.stack.name} 完成全部需求功能与单元测试。`,
      phase: '全栈/核心实现',
      owner: '开发工程师',
      dependsOn: [],
      requirementIds: reqIds.length ? reqIds : ['REQ-001'],
      acceptance: ['语法检查与单元测试全部通过', '满足全部规格需求条款'],
      writePaths: defaultPathsForStack(stackProfile),
      inputs: ['设计规格 spec.md'],
      outputs: defaultPathsForStack(stackProfile),
      estimate: normalizeTaskEstimate({}),
    }];
  const writePaths = [...new Set(tasks.flatMap(t => t.writePaths))];
  const architecture = stackArchitecture(spec, stackProfile, writePaths);
  const schedule = attachCpmSchedule(tasks);
  const parallelPlan = analyzeParallelPlan({ tasks, layers: schedule.layers, stackProfile, executionMode: 'single_dev' });
  return {
    source,
    executionMode: 'single_dev',
    scopeProfile,
    calibration: estimateCalibration,
    architecture,
    tasks,
    schedule,
    parallelPlan,
    structure: validateTaskDagStructure({ rawTasks: tasks, tasks, spec, maxWritePathsPerTask: SINGLE_DEV_MAX_WRITE_PATHS }),
    planRevision: hash(JSON.stringify({ architecture, tasks })),
    receipt: receipt ?? null,
  };
}

export function buildScopedFallbackPlan({ spec, source, executionMode, scopeProfile, estimateCalibration, stackProfile = null, receipt = undefined }) {
  if (stackProfile && !stackProfile.isLegacyNodeWeb) {
    return buildMultiStackFallbackPlan({ spec, source, stackProfile, scopeProfile, estimateCalibration, receipt });
  }
  const fallback = buildFallbackTaskPlan(spec, source);
  const parallelPlan = analyzeParallelPlan({ tasks: fallback.tasks, layers: fallback.schedule?.layers, stackProfile, executionMode });
  return {
    ...fallback,
    executionMode,
    scopeProfile,
    calibration: estimateCalibration,
    parallelPlan,
    structure: validateTaskDagStructure({ rawTasks: fallback.tasks, tasks: fallback.tasks, spec }),
    ...(receipt !== undefined ? { receipt } : {}),
  };
}
