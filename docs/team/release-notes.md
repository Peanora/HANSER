# 冲刺发布说明

2026-12-09 发布阶段里程碑 `v0.3.0`，标签指向 `5bb2ac3`。截至 2027 年 1 月 1 日，本地 `git tag` 仅列出 `v0.3.0`。未见 `v1.0.0` 标签。

[六个模块已集成](integration-test-report.md)。B、C、D、E 的对应提交为 `c602b71`、`b26a89fe`、`3465ca87`、`5cc0b7cb`。本地保存的 `origin/main` 为 `1065ea0f`。[E 专项](e-acceptance-check.md)通过 36 项。同版全量回归与真实模型交付未验证。

| 版本 | 状态 | 触发条件 | 已登记 / 待登记证据 |
| --- | --- | --- | --- |
| v0.3.0 | **已发布（2026-12-09）** | F 质量门禁 + A1–A7 重构合入 `main` 且全门禁通过 | 合入 PR #22–#26、#28–#29（`64d0bbf`..`c1691b8`）与 PR #31（`908da0f` + 收口 `d752709`）；`npm run check` / `npm run lint` 通过；`npm test` 140 项（128 通过 / 0 失败 / 12 环境跳过）；详见 [CHANGELOG](../../CHANGELOG.md) 与 [integration-log.md](integration-log.md) |
| v1.0.0 | 待发布 | 全部模块集成，`main` 全量回归 0 失败，真实模型完整交付并复核最终清单 | 提交号、CI 链接、跳过原因、六模块核对表、运行编号、耗时、调用次数、交付 ZIP 的 SHA-256、实际标签与发布日期 |

发布标签可通过 `git show v0.3.0` 核实。B 集成时的历史回归见 [`c602b71` 的 CI](https://github.com/Peanora/HANSER/actions/runs/48245393385)。该次结果为 145 通过、0 失败、12 环境跳过。

最终贡献统计使用本机核实过的 A–F 成员映射、冲刺开始与结束时间和最终发布提交。用 `node scripts/contrib-report.mjs <仓库> <开始ISO时间> <结束ISO时间> <本地成员映射.json> <发布提交>` 生成数据。按角色归档输出，账号与提交邮箱映射保存在本地。
