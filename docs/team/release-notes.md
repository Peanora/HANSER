# 冲刺发布说明

2026-12-09 发布阶段里程碑 `v0.3.0`（标签指向 `5bb2ac3`）；2027-01-02 发布课程送审基线 `v1.0.0`。

[六个模块已集成](integration-test-report.md)。B、C、D、E 的对应提交为 `c602b71`、`b26a89fe`、`3465ca87`、`5cc0b7cb`。[E 专项](e-acceptance-check.md)通过 36 项。`v1.0.0` 已在主线完成全量离线门禁回归（2,470 通过 / 0 失败 / 41 环境跳过）并归档全部送审材料；同一提交上的真实付费模型完整 Unity 重跑与新版分片审查降本对照仍如实记为未验证（历史五版游戏与五项跨栈交付证据分别绑定各自原运行编号与提交）。

| 版本 | 状态 | 触发条件 | 已登记 / 待登记证据 |
| --- | --- | --- | --- |
| v0.3.0 | **已发布（2026-12-09）** | F 质量门禁 + A1–A7 重构合入 `main` 且全门禁通过 | 合入 PR #22–#26、#28–#29（`64d0bbf`..`c1691b8`）与 PR #31（`908da0f` + 收口 `d752709`）；`npm run check` / `npm run lint` 通过；`npm test` 140 项（128 通过 / 0 失败 / 12 环境跳过）；详见 [CHANGELOG](../../CHANGELOG.md) 与 [integration-log.md](integration-log.md) |
| v1.0.0 | **已发布（2027-01-02，课程送审基线）** | 六模块集成完毕、送审与安全/口径自查收口、主线全量自动化门禁 0 失败 | `npm run check`（1,061 脚本、132 MD / 1,375 路径 0 断链）、`npm run lint`（1,097 文件、改动 0 警告）、`npm run postcheck`、`npm run demo` 通过；`npm test` 2,511 项（2,470 通过 / 0 失败 / 41 环境跳过，含 39 项 MXC 沙盒 + 2 项 macOS 专属）；GitHub Actions（Windows + macOS）通过；主案例 V1–V2.3 证据 109/109 SHA-256 校验通过（V2.3 运行 `9c9954c4`，`Windows.zip` `9b4f12ce...`）；跨栈 5 项目交付索引见 [跨栈复杂项目交付索引](../../送审/跨栈复杂项目交付索引.md)；详见 [CHANGELOG](../../CHANGELOG.md)（注：当前提交尚未重跑真实模型 Unity 完整交付） |

发布标签可通过 `git show v0.3.0` 与 `git show v1.0.0` 核实。B 集成时的历史回归见 [`c602b71` 的 CI](https://github.com/Peanora/HANSER/actions/runs/48245393385)。该次结果为 145 通过、0 失败、12 环境跳过。

最终贡献统计使用本机核实过的 A–F 成员映射、冲刺开始与结束时间和最终发布提交。用 `node scripts/contrib-report.mjs <仓库> <开始ISO时间> <结束ISO时间> <本地成员映射.json> <发布提交>` 生成数据。按角色归档输出，账号与提交邮箱映射保存在本地。
