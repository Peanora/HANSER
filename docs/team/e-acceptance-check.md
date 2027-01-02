# 模块 E 验收自查核对表

- 核对日期为 2027 年 1 月 1 日。依据是[分工方案](team_division_plan.md)第三节的模块 E。
- 工作树基线为 `d8447c45`。与本地 `origin/main`（`1065ea0f`）相比，代码和测试相同。
- 使用 Node.js `v22.23.1`。指定的 5 个文件共 36 项，36 项通过，失败、取消、跳过均为 0。
- 下表只判断各条验收条件。报告数字来自测试样例。本次未验证全量回归、真实浏览器或真实模型交付。

## 一、逐条验收条件核对

[报告入口](../../lib/agentic/reports.mjs)统一导出函数。具体逻辑在 [rtm.mjs](../../lib/agentic/reports/rtm.mjs) 和 [psp.mjs](../../lib/agentic/reports/psp.mjs)。表中“报告测试”指 [agentic-reports.test.mjs](../../tests/agentic-reports.test.mjs)，行号指向测试起点。命令见第二节。

| 编号 | 条件原文 | 对应代码 | 测试文件与命令 | 实际输出摘要 | 结论 |
| --- | --- | --- | --- | --- | --- |
| E-1 | `rg "slice\(0, 3\)\|prdItems\[0\]\|编码自检已通过" lib/agentic/reports.mjs` 无结果 | `rtm.mjs` 的 `buildRtmMatrix` 和 `buildIntegrationTestReport` | 报告测试第 274、310 行，甲、乙 | 入口和两份实现均无匹配。需求不再默认关联第一项。无自检数据时显示“无数据”。 | 达标 |
| E-2 | 浏览器测试跳过 → E2E 层为 `skipped`，准出条件不满足 | `rtm.mjs` 的 `buildE2eLayer` | 报告测试第 310 行，甲 | 端到端测试层为 `skipped`。`e2e_not_skipped` 和总通过标记均为 `false`。 | 达标 |
| E-3 | REQ-002 没有带编号的测试 → RTM 中该行为 `untested`，覆盖率相应下降 | `rtm.mjs` 的 `resolveRtmRowStatus` 和 `summarizeRtmRows` | 报告测试第 467、575 行，甲 | 需求追踪矩阵中 REQ-002 为 `untested`。样例有 3 条需求，1 条通过，核验通过率为 33.3%。 | 达标 |
| E-4 | 3 个因素各 3 个取值时，组合从 27 个降到 9–10 个，且覆盖所有两两组合 | `rtm.mjs` 的 `generatePairwiseMatrix` | 报告测试第 516 行，甲 | 数量落在 9–10 组。测试独立枚举结果，覆盖全部 27 对取值。 | 达标 |
| E-5 | 报告中有缺陷放大表和各阶段检出效率 | `psp.mjs` 的 `buildDefectAmplificationStats` 和 `renderDefectAmplificationSection` | 报告测试第 709 行，甲 | 样例报告中需求会议检出效率为 66.7%，设计评审为 33.3%。空样例显示“未提供”。 | 达标 |
| E-6 | 准出判定代码中没有正则匹配关键词 | `rtm.mjs` 的 `normalizeExitCriteriaList`、`evaluateSingleCriterion` 和 `evaluateStructuredExitCriteria` | 报告测试第 352 行，甲、丙 | 按条件键查布尔值。旧文本“P0 接口全部通过”得到 `unverified`，整体未通过。 | 达标 |
| E-7 | `rg "前置需求会议、设计评审与测试左移使本次实现一次性通过" lib/agentic/reports.mjs` 无结果；PIP 只输出基于真实指标的条目 | `psp.mjs` 的 `buildFactualPipRecommendations` 和 `buildReworkPipItems` | 报告测试第 408 行，甲、乙 | 固定句无匹配。有执行记录的样例显示返工 0 轮、测试代码比 0.3。无记录时不写返工 0 轮。 | 达标 |
| E-8 | 新增针对 `llm.mjs`、MCP 与 Factory 模块的单元测试文件并全部通过 | [模型请求](../../lib/agentic/llm.mjs)、[MCP 存储](../../lib/integrations/mcp-store.mjs)、[MCP 客户端](../../lib/integrations/mcp-client.mjs)、[Factory 工作台](../../lib/integrations/factory-workbench.mjs) | [模型](../../tests/agentic-llm.test.mjs)、[存储](../../tests/mcp-store.test.mjs)、[客户端](../../tests/mcp-client.test.mjs)、[工作台](../../tests/factory-workbench.test.mjs)，甲、丁 | 提交 `484869ea` 新增这 4 个文件。本次分别通过 5、3、7、3 项。 | 达标 |

## 二、实跑命令与输出

### 甲　指定文件测试

在仓库根目录执行。报告测试通过 18 项，E-8 的 4 个文件合计通过 18 项。

```sh
node --test --test-concurrency=2 tests/agentic-reports.test.mjs tests/agentic-llm.test.mjs tests/mcp-store.test.mjs tests/mcp-client.test.mjs tests/factory-workbench.test.mjs
```

```text
# tests 36
# pass 36
# fail 0
# cancelled 0
# skipped 0
```

### 乙　检查旧逻辑和固定句

以下命令均无匹配，退出码均为 1。最后一条同时检查拆分后的实现。

```sh
rg 'slice\(0, 3\)|prdItems\[0\]|编码自检已通过' lib/agentic/reports.mjs
rg '前置需求会议、设计评审与测试左移使本次实现一次性通过' lib/agentic/reports.mjs
rg '前置需求会议、设计评审与测试左移使本次实现一次性通过|编码自检已通过|prdItems\[0\]|slice\(0, 3\)' lib/agentic/reports/{psp,rtm}.mjs
```

### 丙　检查准出判定

```sh
sed -n '731,765p;903,923p' lib/agentic/reports/rtm.mjs | rg 'RegExp|\.test\(|\.match\('
```

无匹配，退出码为 1。逐行核对后确认，代码读取 `item.key`。没有结构化键的旧文本不能通过。

### 丁　核对新增文件

```sh
git show --stat 484869ea
```

提交列出 E-8 的 4 个测试文件，共新增 364 行。

## 三、验证边界

[集成测试计划](integration-test-plan.md)列出测试矩阵与发布条件。任务卡要求的全量 `npm test` 本次未运行。线上问题登记与关闭情况未验证。发布状态见[发布说明](release-notes.md)。
