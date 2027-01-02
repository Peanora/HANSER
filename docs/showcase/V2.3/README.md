# V2.3 · 暗线追踪与城市动态生态

[五版对照](../README.md) · [需求原文](requirements.md) · [游戏仓库（main）](https://github.com/Peanora/Neon-District-Outlaw-Ledger) · [V2.3 快照](https://github.com/Peanora/Neon-District-Outlaw-Ledger/tree/v2.3.0) · [版本记录](record.json) · **[测试与发布记录](evidence/README.md)** · [送审核对表](../REVIEW.md)

在 V2.2 基础上，V2.3 补齐了城市街道行人、社会车流与警戒联动的动态生态，新增多阶段分支合约「暗线追踪」，实装警车定向拦截、末次位置搜索与三途径脱战，并将战术地图升级为步行/驾驶自适应的实时小地图，同时保持 V2.2 历史存档与复式总账兼容。

| 暗线追踪 · 街道生态与实时战术小地图 | 动态追捕 · 警情态势、路障与搜索区 |
| --- | --- |
| ![V2.3 暗线追踪](scene.png) | ![V2.3 动态追捕与小地图](pursuit.png) |

## 从需求到交付

HANSER 在 V2.2 正式候选（`58260a98`）基础上创建隔离工作树，围绕 7 张初始任务卡和后续返工修复卡（共 [24 张封账任务卡](evidence/progress.json)）组织并发编码，最终候选 `cf8e96f8` 通过 `node scripts/run-unity-tests.mjs`（EditMode **90/90**、PlayMode **52/52**，0 失败、0 跳过）、MCP 宿主检查（**3/3**）、4 席独立代码审查（0 阻塞、6 条非阻塞建议）与 Windows x64 独立构建首帧渲染检查，5 条运行时证明流程（`EXP-01`–`EXP-05`）全部通过。

表中列出初始规划（TASK 编号）的分工与归档状态，完整 24 张任务卡与修复轮次见[任务与检查点](evidence/progress.json)。

| 规划编号 | 工作内容 | 负责角色 | 记录状态 |
| --- | --- | --- | --- |
| TASK-001 | V2.3 领域模型、暗线追踪状态机、掩体元数据与 V2.2 存档兼容 | 核心领域架构师 | passed |
| TASK-002 | 城市动态生态：行人避障受惊、社会车流与警戒联动 | 城市生态AI工程师 | passed |
| TASK-003 | 动态警方追捕拦截、末次位置搜索与三途径脱战 | 追捕与载具系统工程师 | passed |
| TASK-004 | 「暗线追踪」世界实体、尾随反跟踪 AI 与地标掩体视觉 | 合约玩法与场景地标工程师 | passed |
| TASK-005 | 自适应战术小地图、警情态势图层与中文交互面板升级 | 战术HUD与中文UI工程师 | passed |
| TASK-006 | 正式场景全局协同接线、生态追捕联动与存档闭环 | 主场景运行时集成工程师 | passed |
| TASK-007 | Windows x64 独立构建与 V2.3 正式场景端到端实机验证 | 构建交付与端到端QA工程师 | passed |

## 从 V2.2 继续开发（过程与真实口径）

- **基线**　V2.2 验收候选 `58260a98` 与公开快照 `0c9152c9` 文件树相同。V2.3 在此基础上变更 55 个文件（+11,502 / -293 行）。[比较源码](https://github.com/Peanora/Neon-District-Outlaw-Ledger/compare/v2.2.0...v2.3.0)
- **过程**　北京时间 12 月 31 日 16:17 从平台提交 `c2db99de` 启动，19:43 完成交付，累计历时约 3 小时 25 分（`205m 40s`，包含 11 轮自动修复和 4 次断点续跑，并非单次零中断跑通）。中途我们在平台侧修了原生格式重试（`d631d320`）并放宽了过于僵硬的主管熔断门禁（`69fea538`：取消重复故障换人直接硬中断、允许主管诊断后修复候选新增测试并减少宿主误判），随后从检查点继续跑完；最后 54 分钟（18:49–19:43）一次跑通剩余修复、142 项 Unity 测试、4 席独立审查与 Windows 打包。全过程**未由人工修改候选游戏源码，也未放宽任何测试断言**（AI 写的 PlayMode 测试里有 3 处步进/瞬移加速捷径，终审席已如实记为非阻塞建议 `BUG-R1-04..06`，详见[审查报告](evidence/review-report-r1.md)）。
- **用量**　Gemini 4 Neon Medium（`cli-agy / native`）。平台记录 61 次模型启动与 61 份调用回执，其中 2 份回执用量未知；已知总输入 Token `35,820,260`（由未缓存输入 `4,809,175` + 缓存读取 `31,011,085` 构成；`DELIVERY-SUMMARY.md` 分列显示这两项且因原生单步峰值不可见记峰值为 `0`），输出 Token `948,482`。
- **证据核对备注**　[v23-runtime-proof.json](evidence/v23-runtime-proof.json) 中 `EXP-04` 快照处于非追捕步行态（`警车标记=0 路障标记=4 搜索圈高亮=False`），小地图警车/搜索区雷达图层另由 `V23TacticalMapAndPursuitUiPlayModeTests` 专项覆盖；其 `playerShotPath` 引用的中间 PIE 截图路径未随公开证据包归档，公开首帧校验图见 [first-frame.png](evidence/first-frame.png)。

## 核对版本

- 运行编号 `9c9954c4-851e-4919-8090-7310b6891d5b` · 执行编号 `9cf94f34-ac81-41e8-998d-a4c94dabc37e`
- 原始候选提交 `cf8e96f8a7013789cc79105bbdab6097d445813c`
- [导入提交](https://github.com/Peanora/Neon-District-Outlaw-Ledger/commit/3ffcf98f6311779095a2899aba91ae521716e05d)（`v2.3.0`）与原始候选的 Git 文件树均为 `3c269aa108424db4fe0b0733d6fced49b70963ab`
- `Windows.zip` SHA-256 为 `9b4f12ce6cb76a8c583faa7bd66ff9af0a662463ecbae6898b50bc24773a7942`
- 主程序 `.exe` SHA-256 为 `001aeebfb92718f8b49f0c0e0a03e313c54669552b08e952b2fee3ddd143683a`

[查看测试与发布证据](evidence/README.md) · [核对运行时流程](evidence/v23-runtime-proof.json)
