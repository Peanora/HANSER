# 霓虹街区：法外账本

**[游戏源码（V2.3）](https://github.com/Peanora/Neon-District-Outlaw-Ledger/tree/v2.3.0)** · [自动返工实例](REPLAY.md) · [版本差异（V1 → V2.3）](https://github.com/Peanora/Neon-District-Outlaw-Ledger/compare/v1.0.0...v2.3.0)

从港湾步行到街口，接下一份合约，穿行在行人、社会车流与巡逻警车交织的霓虹雨夜，尾随目标、抉择分支、摆脱追捕，再打开总账核对收支。这款第三人称都市游戏展示了 HANSER 如何在同一份 Unity 工程上从 V1 连续迭代到 V2.3。

**[V2.3 暗线追踪与复验](V2.3/README.md)** · [V2.2 实机与复验](V2.2/README.md) · [人物战斗 · 14.5 秒](https://github.com/Peanora/Neon-District-Outlaw-Ledger/releases/download/v2.2.0/V2.2-combat.mp4) · [驾驶交易 · 21.4 秒](https://github.com/Peanora/Neon-District-Outlaw-Ledger/releases/download/v2.2.0/V2.2-driving.mp4) · [送审核对表](REVIEW.md)

## 核心玩法

进入街区后，玩家可以用 WASD 移动，用鼠标环顾街区。

| 操作 | 可以观察什么 |
| --- | --- |
| 按 M 打开战术地图，接取合约后关闭 | 查看「暗线追踪」等合约目标，观察右下角实时小地图与动态导航 |
| 按 G 购车并出库，Esc 返回，在车旁按 E，再按 W | 观察驾驶视角、社会车流避让、车速变化与小地图自适应缩放 |
| 开火或高速逼近街道行人，触发通缉后脱离视野 | 观察行人惊慌逃离、警车定向拦截、末次位置搜索圈及换车/掩体/绕行脱战 |
| 在同一街口按 F6 | 对比黄昏与雨夜的车身反光、路面和建筑轮廓 |
| 按 F9 打开总账 | 查看交易记录与余额，对比不同分支交付后的报酬与后续交易价格 |

## 五版如何衔接

每一版从前一版合入后的工程继续开发。点击版本号可以查看对应画面、任务分工、迭代过程与交付校验值。

| 版本 | 本次变化 | 核对材料 |
| --- | --- | --- |
| [V1](V1/README.md) | 港湾、街区和安全屋连成一条路线。玩家可以接合约、驾驶、结算，再从总账核对资金变化。 | [需求](V1/requirements.md) · [源码](https://github.com/Peanora/Neon-District-Outlaw-Ledger/tree/v1.0.0) · [记录](V1/record.json) |
| [V2](V2/README.md) | 新增黑市车库劫案。警戒升高后，主路出现路障，黑市手续费随档位变化。 | [需求](V2/requirements.md) · [源码](https://github.com/Peanora/Neon-District-Outlaw-Ledger/tree/v2.0.0) · [记录](V2/record.json) |
| [V2.1](V2.1/README.md) | 补齐沿街建筑和远处天际线，调整雨夜反射与黄昏光照。可用 F6 在同一地点切换天气。 | [需求](V2.1/requirements.md) · [源码](https://github.com/Peanora/Neon-District-Outlaw-Ledger/tree/v2.1.0) · [记录](V2.1/record.json) |
| [V2.2](V2.2/README.md) | 更新步态、持枪和驾驶镜头，修正车位分配，复验 V2.1 存档。 | [需求](V2.2/requirements.md) · [源码](https://github.com/Peanora/Neon-District-Outlaw-Ledger/tree/v2.2.0) · [记录](V2.2/record.json) |
| [V2.3](V2.3/README.md) | 新增城市动态生态、分支合约「暗线追踪」、定向追捕与三途径脱战、自适应战术小地图，兼容 V2.2 存档。 | [需求](V2.3/requirements.md) · [源码](https://github.com/Peanora/Neon-District-Outlaw-Ledger/tree/v2.3.0) · [记录](V2.3/record.json) |

| V1 · 港湾起点 | V2 · 警戒路障 |
| --- | --- |
| ![港湾](V1/scene.png) | ![路障](V2/scene.png) |
| **V2.1 · 夜间街区** | **V2.2 · 雨夜驾驶** |
| ![街区](V2.1/scene.png) | ![驾驶](V2.2/scene.jpg) |
| **V2.3 · 暗线追踪与街道生态** | **V2.3 · 动态追捕与战术小地图** |
| ![暗线追踪](V2.3/scene.png) | ![动态追捕](V2.3/pursuit.png) |

## 测试与发布

五版均取得工程验证通过回执、4 席独立审查零阻塞放行与 Windows x64 首帧渲染检查。表内只计各版最终候选的结果，点击版本号查看可公开的测试和发布证据。

| 版本 | EditMode | PlayMode | MCP | 核对材料 |
| --- | ---: | ---: | ---: | --- |
| [V1](V1/evidence/README.md) | 24/24 | 9/9 | 3/3 | [运行日志](V1/evidence/brownfield-test.log.txt) · [测试文件](V1/evidence/test-files.md) · [审查](V1/evidence/review-report-r1.md) · [通过回执](V1/evidence/RELEASE-RECEIPT.json) |
| [V2](V2/evidence/README.md) | 40/40 | 17/17 | 3/3 | [运行日志](V2/evidence/brownfield-test.log.txt) · [测试文件](V2/evidence/test-files.md) · [审查](V2/evidence/review-report-r1.md) · [通过回执](V2/evidence/RELEASE-RECEIPT.json) |
| [V2.1](V2.1/evidence/README.md) | 51/51 | 18/18 | 3/3 | [运行日志](V2.1/evidence/brownfield-test.log.txt) · [测试文件](V2.1/evidence/test-files.md) · [审查](V2.1/evidence/review-report-r1.md) · [通过回执](V2.1/evidence/RELEASE-RECEIPT.json) |
| [V2.2](V2.2/evidence/README.md) | 81/81 | 32/32 | 3/3 | [测试索引](V2.2/evidence/cases.md) · [审查与复验](V2.2/evidence/checks.json) · [通过回执](V2.2/evidence/RELEASE-RECEIPT.json) |
| [V2.3](V2.3/evidence/README.md) | 90/90 | 52/52 | 3/3 | [测试输出](V2.3/evidence/brownfield-test.log.txt) · [审查报告](V2.3/evidence/review-report-r1.md) · [核对记录](V2.3/evidence/checks.json) · [通过回执](V2.3/evidence/RELEASE-RECEIPT.json) |

## 运行与验收

按运行编号统计，历时包含自动返工、等待和检查点续跑。前三版取归档时间，V2.2 与 V2.3 取发布回执时间。模型调用按用量回执计数，Token 只计已知用量（V2.3 输入 Token 为总输入，其中未缓存 `4,809,175`、缓存命中 `31,011,085`）。流程数按运行时证明中的通过条目计。

| 版本 | 归档历时 | 模型调用 | 输入 Token | 输出 Token | 用量未知的调用 | 运行时流程 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| V1 | 7 小时 15 分 | 129 | 13,297,242 | 1,874,254 | 1 | 4/4 |
| V2 | 3 小时 44 分 | 68 | 7,687,324 | 872,126 | 0 | 5/5 |
| V2.1 | 3 小时 43 分 | 66 | 10,066,968 | 166,676 | 0 | 6/6 |
| V2.2 | 10 小时 55 分 | 114 | 75,816,498 | 557,531 | 1 | 8/8 |
| V2.3 | 3 小时 25 分 | 61 | 35,820,260 | 948,482 | 2 | 5/5 |

## 工程过程与真实口径

五个版本均在隔离 Git 工作树中由 HANSER 自主完成设计、并发编码、自动修复与受控验收，最终候选全部取得工程通过回执、独立审查零阻塞与 Windows 独立包构建验证——**全过程未由人工手写修改候选游戏源码，亦未由人工放宽测试断言**（其中 V2.3 由 AI 编写的 PlayMode 测试存在 3 处步进/瞬移加速捷径，已由终审席如实披露为非阻塞建议 `BUG-R1-04..06`）。

同时如实说明实际研发形态：这五版展现的是复杂 Unity 工程在真实环境中的**多轮自动返工与受控断点续跑交付**，并非单次零中断、零干预的“一镜到底”跑通。从 V1 到 V2.1 在漫长编码与发布阶段均经历了多轮自动返工或阶段重试；V2.2 历时包含约 3 小时 43 分的额度暂停与宿主逻辑排障；V2.3 基于起点提交 `c2db99de` 启动，中途在平台侧修复原生格式重试（`d631d320`）并调整主管恢复门禁（`69fea538`：重复故障换人硬中断降级告警、允许主管诊断后修复候选新增测试、放宽单次增补路径上限 4→8 与诊断轮次 1→3 并收窄候选测试失败时的宿主误判）后从检查点续跑，最终连续 54 分钟一次跑通全部 142 项测试、4 席审查与独立打包。各版节点耗时、修复卡与限制说明均在对应目录如实公开，供独立核对。

外部美术与音效源文件独立挂载，公开仓库提供源码与案例材料。
