# 霓虹街区：法外账本

**[游戏源码](https://github.com/Peanora/Neon-District-Outlaw-Ledger)** · [交付现场](REPLAY.md) · [四个版本](https://github.com/Peanora/Neon-District-Outlaw-Ledger/tags) · [版本差异](https://github.com/Peanora/Neon-District-Outlaw-Ledger/compare/v1.0.0...v2.2.0)

从港湾步行到街口，接下一份合约，开车穿过雨夜，再打开总账核对收支。这款第三人称都市游戏展示了 HANSER 如何在同一份 Unity 工程上连续交付四个版本。

![V2.2 雨夜驾驶](V2.2/scene.png)

## 核心玩法

新游戏引导结束后，玩家可以用 WASD 移动，用鼠标环顾街区。

| 操作 | 可以观察什么 |
| --- | --- |
| 按 M 打开战术地图，查看合约后关闭 | 核对合约目标，检查界面关闭后角色是否恢复控制 |
| 走到车旁按 E，再按 W | 观察上车动作、驾驶视角和车速变化 |
| 在同一街口按 F6 | 对比黄昏与雨夜的车身反光、路面和建筑轮廓 |
| 按 F9 打开总账 | 查看交易记录与余额，完成合约后再核对一次 |

## 四次交付如何衔接

每一版从前一版合入后的工程继续开发。点击版本号可以查看对应画面、任务分工与交付校验值。

| 版本 | 本次变化 | 核对材料 |
| --- | --- | --- |
| [V1](V1/README.md) | 港湾、街区和安全屋连成一条路线。玩家可以接合约、驾驶、结算，再从总账核对资金变化。 | [需求](V1/requirements.md) · [源码](https://github.com/Peanora/Neon-District-Outlaw-Ledger/tree/v1.0.0) · [记录](V1/record.json) |
| [V2](V2/README.md) | 新增黑市车库劫案。警戒升高后，主路出现路障，黑市手续费随档位变化。 | [需求](V2/requirements.md) · [源码](https://github.com/Peanora/Neon-District-Outlaw-Ledger/tree/v2.0.0) · [记录](V2/record.json) |
| [V2.1](V2.1/README.md) | 补齐沿街建筑和远处天际线，调整雨夜反射与黄昏光照。可用 F6 在同一地点切换天气。 | [需求](V2.1/requirements.md) · [源码](https://github.com/Peanora/Neon-District-Outlaw-Ledger/tree/v2.1.0) · [记录](V2.1/record.json) |
| [V2.2](V2.2/README.md) | 围绕步行、持枪、上车和开车调整角色动作与反馈，同时整理中文菜单、引导和 HUD。 | [需求](V2.2/requirements.md) · [源码](https://github.com/Peanora/Neon-District-Outlaw-Ledger/tree/v2.2.0) · [记录](V2.2/record.json) |

| V1 · 港湾起点 | V2 · 警戒路障 | V2.1 · 夜间街区 |
| --- | --- | --- |
| ![港湾](V1/scene.png) | ![路障](V2/scene.png) | ![街区](V2.1/scene.png) |

## 测试与发布

四版均取得工程验证通过回执。点击版本号查看测试计划、构建和运行日志、验收附录及场景截图。

| 版本 | EditMode | PlayMode | MCP | 核对材料 |
| --- | ---: | ---: | ---: | --- |
| [V1](V1/evidence/README.md) | 24/24 | 9/9 | 3/3 | [运行日志](V1/evidence/brownfield-test.log.txt) · [测试文件](V1/evidence/test-files.md) · [审查](V1/evidence/review-report-r1.md) · [通过回执](V1/evidence/RELEASE-RECEIPT.json) |
| [V2](V2/evidence/README.md) | 40/40 | 17/17 | 3/3 | [运行日志](V2/evidence/brownfield-test.log.txt) · [测试文件](V2/evidence/test-files.md) · [审查](V2/evidence/review-report-r1.md) · [通过回执](V2/evidence/RELEASE-RECEIPT.json) |
| [V2.1](V2.1/evidence/README.md) | 51/51 | 18/18 | 3/3 | [运行日志](V2.1/evidence/brownfield-test.log.txt) · [测试文件](V2.1/evidence/test-files.md) · [审查](V2.1/evidence/review-report-r1.md) · [通过回执](V2.1/evidence/RELEASE-RECEIPT.json) |
| [V2.2](V2.2/evidence/README.md) | 71/71 | 34/34 | 3/3 | [运行日志](V2.2/evidence/brownfield-test.log.txt) · [测试文件](V2.2/evidence/test-files.md) · [审查](V2.2/evidence/review-report-r1.md) · [通过回执](V2.2/evidence/RELEASE-RECEIPT.json) |

## 运行与验收

下表按四份归档的运行编号统计。历时取创建至归档的时间差，包含等待。调用数取各版用量附录，Token 只计已知用量。流程数取各版 runtime-proof.json 中标记通过的条目。

| 版本 | 归档历时 | 模型调用 | 输入 Token | 输出 Token | 用量未知的调用 | 运行时流程 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| V1 | 7 小时 15 分 | 129 | 13,297,242 | 1,874,254 | 1 | 4/4 |
| V2 | 3 小时 44 分 | 68 | 7,687,324 | 872,126 | 0 | 5/5 |
| V2.1 | 3 小时 43 分 | 66 | 10,066,968 | 166,676 | 0 | 6/6 |
| V2.2 | 13 小时 24 分 | 263 | 82,703,435 | 1,452,055 | 0 | 6/6 |

V2.2 的原始测试日志记录 105 项通过，失败和跳过均为 0。四版工作流都未启用浏览器 E2E，Unity PlayMode 已执行。体验报告仍有未核验项，工程测试通过不代表每条需求均完成独立体验验收。

外部美术与音效源文件独立挂载，公开仓库提供源码与案例材料。
