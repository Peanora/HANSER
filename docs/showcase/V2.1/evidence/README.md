# V2.1 · 测试与发布记录

**工程验证通过**　EditMode 51/51 · PlayMode 18/18 · MCP 3/3 · 代码审查无阻塞项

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

## 同版核对

- 运行 `340d76bf-8686-42c3-ab2e-e202bc9b32b4`
- 原始候选 `e8b52dd8739bf5c01d1493fe872da8532231d34e`
- [公开快照](https://github.com/Peanora/Neon-District-Outlaw-Ledger/commit/d584632b5833584d27f123511ebd36345d8ec0b9) 与原始候选对应的 Git 文件树均为 `41944b5746a00c1df1fc56251dbe179d9e5495b3`。
- 测试输出、测试计划、审查报告、验收附录、发布回执取自该运行的归档文件。体验及构建记录的本机目录替换为 `<delivery>`。引擎日志按原行号摘录，完整日志的 SHA-256 附在摘录中。
- [文件校验清单](SHA256SUMS.txt)按仓库中保存的字节计算。

## 运行台账

[审计记录](audit.json)保留本次运行的 89 条事件与 29 条节点执行记录，按字段导出时间、状态、序号和合入提交，省略自由文本与本机环境信息。[候选测试历程](candidate-tests.txt)按时间列出 4 份日志中的命令、版本、退出码与测试计数。中间候选的结果仅用于追踪版本变化。

[截图目录](visual-qa/)包含该版一并归档的画面，流程对应关系以运行时报告列出的截图为准。审查报告中的“源码摘要”字段由平台标注为 SHA-256，但其值与 Git 文件树对象 ID 相同，核对源码时请以 Git 文件树为准。
