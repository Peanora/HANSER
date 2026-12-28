# 霓虹街区：法外账本

**[游戏源码](https://github.com/Peanora/Neon-District-Outlaw-Ledger/tree/v2.2.0)** · [自动返工实例](REPLAY.md) · [版本差异](https://github.com/Peanora/Neon-District-Outlaw-Ledger/compare/v1.0.0...v2.2.0)

从港湾步行到街口，接下一份合约，开车穿过雨夜，再打开总账核对收支。这款第三人称都市游戏展示了 HANSER 如何在同一份 Unity 工程上从 V1 迭代到 V2.2。

**[V2.2 实机与复验](V2.2/README.md)** · [人物战斗 · 14.5 秒](https://github.com/Peanora/Neon-District-Outlaw-Ledger/releases/download/v2.2.0/V2.2-combat.mp4) · [驾驶交易 · 21.4 秒](https://github.com/Peanora/Neon-District-Outlaw-Ledger/releases/download/v2.2.0/V2.2-driving.mp4) · [送审核对表](REVIEW.md)

## 核心玩法

进入街区后，玩家可以用 WASD 移动，用鼠标环顾街区。

| 操作 | 可以观察什么 |
| --- | --- |
| 按 M 打开战术地图，查看合约后关闭 | 核对合约目标，检查界面关闭后角色是否恢复控制 |
| V2.2 按 G 购车并出库，Esc 返回，在车旁按 E，再按 W | 观察驾驶视角和车速变化 |
| 在同一街口按 F6 | 对比黄昏与雨夜的车身反光、路面和建筑轮廓 |
| 按 F9 打开总账 | 查看交易记录与余额，完成合约后再核对一次 |

## 四版如何衔接

每一版从前一版合入后的工程继续开发。点击版本号可以查看对应画面、任务分工与交付校验值。

| 版本 | 本次变化 | 核对材料 |
| --- | --- | --- |
| [V1](V1/README.md) | 港湾、街区和安全屋连成一条路线。玩家可以接合约、驾驶、结算，再从总账核对资金变化。 | [需求](V1/requirements.md) · [源码](https://github.com/Peanora/Neon-District-Outlaw-Ledger/tree/v1.0.0) · [记录](V1/record.json) |
| [V2](V2/README.md) | 新增黑市车库劫案。警戒升高后，主路出现路障，黑市手续费随档位变化。 | [需求](V2/requirements.md) · [源码](https://github.com/Peanora/Neon-District-Outlaw-Ledger/tree/v2.0.0) · [记录](V2/record.json) |
| [V2.1](V2.1/README.md) | 补齐沿街建筑和远处天际线，调整雨夜反射与黄昏光照。可用 F6 在同一地点切换天气。 | [需求](V2.1/requirements.md) · [源码](https://github.com/Peanora/Neon-District-Outlaw-Ledger/tree/v2.1.0) · [记录](V2.1/record.json) |
| [V2.2](V2.2/README.md) | 更新步态、持枪和驾驶镜头，修正车位分配，复验 V2.1 存档。 | [需求](V2.2/requirements.md) · [源码](https://github.com/Peanora/Neon-District-Outlaw-Ledger/tree/v2.2.0) · [记录](V2.2/record.json) |

| V1 · 港湾起点 | V2 · 警戒路障 |
| --- | --- |
| ![港湾](V1/scene.png) | ![路障](V2/scene.png) |
| **V2.1 · 夜间街区** | **V2.2 · 雨夜驾驶** |
| ![街区](V2.1/scene.png) | ![驾驶](V2.2/scene.jpg) |

## 测试与发布

四版均取得工程验证通过回执。表内只计各版最终候选的结果。点击版本号查看可公开的测试和发布证据。

| 版本 | EditMode | PlayMode | MCP | 核对材料 |
| --- | ---: | ---: | ---: | --- |
| [V1](V1/evidence/README.md) | 24/24 | 9/9 | 3/3 | [运行日志](V1/evidence/brownfield-test.log.txt) · [测试文件](V1/evidence/test-files.md) · [审查](V1/evidence/review-report-r1.md) · [通过回执](V1/evidence/RELEASE-RECEIPT.json) |
| [V2](V2/evidence/README.md) | 40/40 | 17/17 | 3/3 | [运行日志](V2/evidence/brownfield-test.log.txt) · [测试文件](V2/evidence/test-files.md) · [审查](V2/evidence/review-report-r1.md) · [通过回执](V2/evidence/RELEASE-RECEIPT.json) |
| [V2.1](V2.1/evidence/README.md) | 51/51 | 18/18 | 3/3 | [运行日志](V2.1/evidence/brownfield-test.log.txt) · [测试文件](V2.1/evidence/test-files.md) · [审查](V2.1/evidence/review-report-r1.md) · [通过回执](V2.1/evidence/RELEASE-RECEIPT.json) |
| [V2.2](V2.2/evidence/README.md) | 81/81 | 32/32 | 3/3 | [测试索引](V2.2/evidence/cases.md) · [审查与复验](V2.2/evidence/checks.json) · [通过回执](V2.2/evidence/RELEASE-RECEIPT.json) |

## 运行与验收

按运行编号统计，历时包含等待和重试。前三版取归档时间，V2.2 取发布回执时间。模型调用按用量回执计数，Token 只计已知用量。流程数按运行时证明中的通过条目计，V2.2 见[最终核对记录](V2.2/evidence/checks.json)。

| 版本 | 归档历时 | 模型调用 | 输入 Token | 输出 Token | 用量未知的调用 | 运行时流程 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| V1 | 7 小时 15 分 | 129 | 13,297,242 | 1,874,254 | 1 | 4/4 |
| V2 | 3 小时 44 分 | 68 | 7,687,324 | 872,126 | 0 | 5/5 |
| V2.1 | 3 小时 43 分 | 66 | 10,066,968 | 166,676 | 0 | 6/6 |
| V2.2 | 10 小时 55 分 | 114 | 75,816,498 | 557,531 | 1 | 8/8 |

V2.2 历时包含约 3 小时 43 分的额度暂停，以及宿主排障和复验。8 条运行时流程与 113 项测试分别统计，详见[需求映射限制](V2.2/evidence/README.md)。

外部美术与音效源文件独立挂载，公开仓库提供源码与案例材料。
