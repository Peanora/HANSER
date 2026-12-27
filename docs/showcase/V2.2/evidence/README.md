# V2.2 · 测试与发布记录

**工程验证通过**　EditMode 71/71 · PlayMode 34/34 · MCP 3/3 · 代码审查无阻塞项

[返回版本介绍](../README.md) · [查看测试输出](brownfield-test.log.txt) · [核对发布回执](RELEASE-RECEIPT.json)

| 核对步骤 | 原始材料或记录摘录 |
| --- | --- |
| 需求与计划 | [需求](../requirements.md) · [测试计划](test-plan.md) · [需求追踪及自动化验收附录](appendix-verification-rtm.md) |
| 测试执行 | [全部测试文件与运行脚本](test-files.md) · [原始命令输出](brownfield-test.log.txt) · [里程碑与 MCP 检查](checks.json) |
| 独立审查 | [最终候选代码审查报告](review-report-r1.md) · [运行节点时间](../record.json) |
| 运行验证 | [运行时流程与观测值](runtime-proof.json) · [场景截图](visual-qa/) · [体验核验报告](release-unity-experience.json) |
| 构建发布 | [引擎日志摘录](unity-log-excerpts.txt) · [Windows 构建回执](windows-player.json) · [首帧](first-frame.png) · [发布回执](RELEASE-RECEIPT.json) |

## 结果如何解读

发布回执判定为 `passed`，工程验证等级为 `L2_ENGINEERING`。该运行未启用浏览器 E2E 节点，Unity PlayMode 的执行结果见原始输出。运行时记录中 6 条流程标记通过，独立体验报告为 `unverified`。可见窗口首帧只证明启动渲染。

原始输出保留测试总数、成功、失败和跳过数。归档中未找到逐用例 NUnit XML，因此文件索引仅定位代码，不为单个用例补写结果。

## 重点测试

- [从菜单进入驾驶并返回](https://github.com/Peanora/Neon-District-Outlaw-Ledger/blob/7b5fb7c32142a8e53d43d395b616165e35776adb/Assets/Tests/PlayMode/NeonDistrictV22Tests/V22EndToEndPlayModeTests.cs)覆盖上车、立即加速与车库焦点恢复。
- [武器反馈](https://github.com/Peanora/Neon-District-Outlaw-Ledger/blob/7b5fb7c32142a8e53d43d395b616165e35776adb/Assets/Tests/PlayMode/NeonDistrictV22Tests/V22WeaponFeedbackTests.cs)检查输入、持枪、伤害与换弹。
- [中文界面与焦点](https://github.com/Peanora/Neon-District-Outlaw-Ledger/blob/7b5fb7c32142a8e53d43d395b616165e35776adb/Assets/Tests/PlayMode/NeonDistrictV22Tests/V22EntryAndFocusTests.cs)可与体验报告中的 EXP-01 对照。

发布清单曾写 EditMode 70/70。原始日志记录了本次提交、文件树和 71/71，表中采用日志值。需求追踪矩阵的逐条验证计数为 0/31，不能从 105 项测试通过推导出 31 条需求均已核验。

## 同版核对

- 运行 `9cf3e2eb-42c3-4097-958a-703619652070`
- 原始候选 `0b14cddc7d016c7e3e3a0dd3b491be0b1f7d0d92`
- [公开快照](https://github.com/Peanora/Neon-District-Outlaw-Ledger/commit/7b5fb7c32142a8e53d43d395b616165e35776adb) 与原始候选对应的 Git 文件树均为 `9214842ef5b33a009cea2da23bb3620e06871c76`。
- 测试输出、测试计划、审查报告、验收附录、发布回执取自该运行的归档文件。体验及构建记录的本机目录替换为 `<delivery>`。引擎日志按原行号摘录，完整日志的 SHA-256 附在摘录中。
- [文件校验清单](SHA256SUMS.txt)按仓库中保存的字节计算。

## 运行台账

[审计记录](audit.json)保留本次运行的 178 条事件与 62 条节点执行记录，按字段导出时间、状态、序号和合入提交，省略自由文本与本机环境信息。[候选测试历程](candidate-tests.txt)按时间列出 9 份日志中的命令、版本、退出码与测试计数。中间候选的结果仅用于追踪版本变化。

[截图目录](visual-qa/)包含该版一并归档的画面，流程对应关系以运行时报告列出的截图为准。审查报告中的“源码摘要”字段由平台标注为 SHA-256，但其值与 Git 文件树对象 ID 相同，核对源码时请以 Git 文件树为准。
