import dusk from '../../examples/godot-dusk-platformer-delivery/requirements.md?raw';
import arena from '../../examples/godot-magic-arena-delivery/requirements.md?raw';
import calculator from '../../examples/calculator-delivery/requirements.md?raw';
import statistics from '../../examples/csv-stats-delivery/requirements.md?raw';
import pathfinder from '../../examples/pathfinder-sdk-delivery/requirements.md?raw';
import reconciliation from '../../examples/p5-reconciliation-delivery/requirements.md?raw';
import gantt from '../../examples/p6-gantt-delivery/requirements.md?raw';

export type Historical = {
  id: string; title: string; stack: string; status: 'delivered' | 'failed' | 'example' | 'interrupted';
  route: string; conclusion: string; evidence: string[]; source: string;
  requirements?: string; runId?: string; sha?: string; command?: string;
};

// Deliberately curated from tracked records, never from a developer data directory.
export const history: Historical[] = [
  {
    id: 'P6', title: '序刻 · 离线甘特编辑器', stack: 'Web', status: 'delivered', route: '快速流程 · 人工续跑',
    conclusion: '从七份草稿恢复，保留排班、冲突回滚、中文输入与离线持久化验证。',
    evidence: ['正式包浏览器检查 9 / 9', '应用单测 10 / 10', '独立复验涵盖桌面与窄屏拖拽、依赖冲突、存储与重启'],
    source: 'examples/p6-gantt-delivery/README.md · ISSUES.md', requirements: gantt,
    runId: '11ca53e3-7e4e-4e9a-bcc9-961b60981600', sha: '631e2c7fd14eba24ac5239947ccdb0d9d8b4aa7d2c204686af7285a011fd4190',
    command: 'node examples/p6-gantt-delivery/verify.mjs',
  },
  {
    id: 'G2D', title: '黄昏遗迹 · 平台跳跃', stack: 'Godot 4', status: 'delivered', route: '标准流程 · 简短需求',
    conclusion: '从简短需求生成一段可操控的关卡。仓库记录了交付包复验、无头试玩和桌面渲染结果。',
    evidence: ['无头试玩 24 / 24', 'API 与端到端各 2 / 2，评审 3 / 3', 'Godot 4.8 · macOS Metal 桌面实测，归档复验通过'],
    source: 'examples/godot-dusk-platformer-delivery/README.md', requirements: dusk,
    runId: 'd471e57e-79d8-4bf8-a773-c7c3d3eb7c15', sha: 'e03fd4a80fb3a0726d0d147b499401c16f748101c5d07f54a9ef40b0b654e1ea',
    command: 'godot --headless --path examples/godot-dusk-platformer-delivery --import --quit\ngodot --headless --path examples/godot-dusk-platformer-delivery --script res://tests/bot_playtest.gd',
  },
  {
    id: 'G3D', title: '魔法演武场 · 雷电与寒冰', stack: 'Godot 4', status: 'interrupted', route: '标准流程 · 冻结候选',
    conclusion: '候选完成双项验收，最终评审因服务限额中断。保留独立试玩结果，未计作正式交付。',
    evidence: ['无头试玩断言 204 / 204', 'API 与端到端各 2 / 2，前置评审经过两轮返修', '候选 317700e62a · macOS Metal 实测'],
    source: 'examples/godot-magic-arena-delivery/README.md', requirements: arena,
    runId: '50e787d6-df20-4532-85e8-e4191e035115',
    command: 'godot --headless --path examples/godot-magic-arena-delivery --import --quit\ngodot --headless --path examples/godot-magic-arena-delivery --script res://tests/bot_playtest.gd',
  },
  {
    id: 'P3', title: '会议室与实验设备排期', stack: 'Web', status: 'failed', route: '编码中断 · 草稿复测',
    conclusion: '9 个任务完成 4 个。抢订场景只允许一个会话成功，但首页返回 500，两个视口都不能登录。',
    evidence: ['草稿独立验收 5 / 6', '26 次平台调用，2 次用量未知', '达到模型用量上限，未进入工作流测试阶段，无正式包'],
    source: 'examples/p3-p4-stress-test/README.md', runId: 'd7701f0a-2332-4dcb-9f92-a75c830272dc',
  },
  {
    id: 'P4', title: '费用报销多级审批', stack: 'Web', status: 'failed', route: '编码中断 · 模块复测',
    conclusion: '10 个任务完成 4 个。保留了模块验收记录，HTTP 入口未导入，零金额、负金额和空标题仍可提交。',
    evidence: ['Web 6 组均未验证', '模块层验证 6 组核心规则，24 次平台调用，1 次用量未知', '因模型用量上限停止，无正式交付包'],
    source: 'examples/p3-p4-stress-test/README.md', runId: 'b3687dac-5b81-4097-b7f0-e2e7241b30d6',
  },
  {
    id: 'P5', title: '账单清洗、核销与对账', stack: 'CLI', status: 'delivered', route: '快速流程 · 人工恢复',
    conclusion: '自动返工修复金额冲突漏判，人工恢复后完成交付。',
    evidence: ['仓库外部黑盒 11 / 11', '历史增强引擎重放契约 13 / 13', '累计调用 15 次，其中 1 次用量未知'],
    source: 'examples/p5-reconciliation-delivery/README.md', requirements: reconciliation,
    runId: '2ca94e0d-8099-45eb-a1a7-49b5af1f937c', sha: '9c93daa2a6cba92b98056ca6d0599d815bf3971d7434bbac9c91790c38b6dffd',
    command: 'cd examples/p5-reconciliation-delivery\nnode verify.mjs',
  },
  {
    id: 'P7', title: '优惠券计价 SDK', stack: 'SDK', status: 'delivered', route: '默认失败 · 快速复跑通过',
    conclusion: '默认流程在设计评审受阻，调整编码模型并切换快速流程后取得正式交付包。',
    evidence: ['随包测试 25 / 25', '独立复验 6 / 6', '源码经过等价整理，原始 ZIP 未随库分发'],
    source: 'examples/p7-p8-stress-test/README.md', command: 'node examples/p7-p8-stress-test/verify-p7.mjs',
    sha: '4470b68e0d99ec78e63f883e2001d8a6b400605e513161c384a31c1b71b2dfe9',
  },
  {
    id: 'P8', title: 'Webhook 与 MCP 服务', stack: 'MCP', status: 'failed', route: '复跑未通过交付门禁',
    conclusion: '候选代码测试通过，交付门禁仍未放行。下载返回 409，无正式包。',
    evidence: ['候选单测 22 / 22', '独立复验 10 / 10', '默认流程在设计评审受阻，复跑终态为 quality_gate 失败'],
    source: 'examples/p7-p8-stress-test/README.md', command: 'node examples/p7-p8-stress-test/verify-p8.mjs',
  },
  {
    id: 'CSV', title: 'CSV 数据统计工具', stack: 'CLI', status: 'delivered', route: '快速流程 · 人工恢复',
    conclusion: '修复重试路径与错误格式后追加异常输入回归，冷启动复验通过。',
    evidence: ['首次 CLI 验收 5 / 12', '交付包复验 21 / 21', '模型回执 13 条，用量未知 0 条'],
    source: 'examples/csv-stats-delivery/README.md', requirements: statistics,
    runId: 'aec24aef-cf96-4d3e-83c0-66f51d192a8a', sha: 'fd2f639e328fc3130c77dceae5a2cc003a57b994abca98935d934c6f1ddad24b',
  },
  {
    id: 'A', title: '本地整数四则计算器', stack: 'Web', status: 'delivered', route: '历史运行 · 测试自修',
    conclusion: '在同一候选提交修复独立测试缺口，随后完成交付包复验。',
    evidence: ['独立 HTTP 15 / 15', '桌面与窄屏浏览器 2 / 2', '14 次调用，耗时 78.1 秒'],
    source: 'docs/VERIFICATION.md · 需求 A', requirements: calculator,
    runId: '1ee3717b-d041-4c6b-846f-eb594fdcacad', sha: '6abc1b8ca10ef1190407c77e6894229ef49477c20d1e8784b399699fb0db7bbc',
  },
  {
    id: 'SDK', title: 'PathFinder 网格寻路', stack: 'SDK', status: 'example', route: '仓库样例 · 未计入交付',
    conclusion: '提供 ESM 网格寻路库与交互演示。此处仅展示仓库材料。',
    evidence: ['含 BFS、DFS、Dijkstra、A*', '可检查打包接口和独立消费端', '没有在此引用同版交付凭据'],
    source: 'examples/pathfinder-sdk-delivery/README.md', requirements: pathfinder,
  },
];
