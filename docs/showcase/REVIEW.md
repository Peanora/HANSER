# 《霓虹街区：法外账本》送审核对表

[游戏仓库](https://github.com/Peanora/Neon-District-Outlaw-Ledger) · [四版迭代与实测数据](README.md) · [平台工程笔记](../engineering/HANSER-工程笔记.md) · [返回 HANSER](../../README.md)

**现有材料能支持四次工程交付的复核。** 评审可以从原始需求追到公开源码、Unity 测试汇总、代码审查和 Windows 构建记录。逐条需求的验收结论、独立体验判定和外部素材齐备时的重建仍需补证。以下按现有材料核对，课程评分以正式要求为准。

## 建议先看 V2.2

1. 阅读[原始需求](V2.2/requirements.md)，打开[游戏源码标签](https://github.com/Peanora/Neon-District-Outlaw-Ledger/tree/v2.2.0)。[版本记录](V2.2/record.json)里的 `publicSnapshot` 对应公开导入提交，`candidateCommit` 对应实际测试的候选。两个提交保留的源码树均为 `9214842e…`。
2. 用运行编号 `9cf3e2eb-42c3-4097-958a-703619652070` 核对[审计事件](V2.2/evidence/audit.json)、[候选测试历程](V2.2/evidence/candidate-tests.txt)和[发布回执](V2.2/evidence/RELEASE-RECEIPT.json)。九份候选日志中只取最终候选的结果，避免重复统计。
3. [原始测试输出](V2.2/evidence/brownfield-test.log.txt)记录了 EditMode 71 项和 PlayMode 34 项通过。[工程检查](V2.2/evidence/checks.json)另有三项 MCP 检查。[代码审查](V2.2/evidence/review-report-r1.md)无开放阻塞项。
4. 对照[Windows 构建记录](V2.2/evidence/windows-player.json)、[引擎日志摘录](V2.2/evidence/unity-log-excerpts.txt)、[运行时流程](V2.2/evidence/runtime-proof.json)与[独立体验报告](V2.2/evidence/release-unity-experience.json)。窗口首帧能证明启动渲染，交互体验还需要操作和判定记录。

## 四版证据对照

| 版本与归档 | 测试候选 → 公开快照 | Unity 通过数 | 矩阵中有通过记录的测试项 | 体验报告未核验项 |
| --- | --- | ---: | --- | --- |
| [V1](V1/evidence/README.md) | `86b96ef1` → `c046588f` | [33](V1/evidence/brownfield-test.log.txt) | [0/28](V1/evidence/appendix-verification-rtm.md) | [画面与场景可读性](V1/evidence/release-unity-experience.json) |
| [V2](V2/evidence/README.md) | `8474d5e2` → `b9f56bae` | [57](V2/evidence/brownfield-test.log.txt) | [0/16](V2/evidence/appendix-verification-rtm.md) | [视觉可读性](V2/evidence/release-unity-experience.json) |
| [V2.1](V2.1/evidence/README.md) | `e8b52dd8` → `d584632b` | [69](V2.1/evidence/brownfield-test.log.txt) | [0/19](V2.1/evidence/appendix-verification-rtm.md) | [光影天气、街区与天际线、独立实机](V2.1/evidence/release-unity-experience.json) |
| [V2.2](V2.2/evidence/README.md) | `0b14cddc` → `7b5fb7c3` | [105](V2.2/evidence/brownfield-test.log.txt) | [0/19](V2.2/evidence/appendix-verification-rtm.md) | [中文引导、输入焦点与控制恢复](V2.2/evidence/release-unity-experience.json) |

Unity 通过数按各版最终日志的 EditMode 与 PlayMode 相加。矩阵统计能关联到具体测试编号的执行结果。矩阵的零值表示缺少关联证据，不能据此认定游戏用例全部失败。

## 送审前优先补充

| 优先级 | 缺口与实际影响 | 建议补交材料 |
| --- | --- | --- |
| 1 | 四版归档中未找到逐用例 NUnit XML。评审能查到[测试代码](V2.2/evidence/test-files.md)，但无法仅凭汇总确认某条需求执行了哪些断言。 | 先覆盖 V2.2 的 19 个矩阵项，逐项列出需求编号、测试编号、测试全名、结果和日志位置。找不到原始记录时，在同一源码树重新运行并单列复验日期、引擎版本和结果。 |
| 2 | V2.2 的 13 条规格之外还有 18 个未关联的 PRD 行，报告按 31 行统计。例如 PRD-002 和 REQ-002 都提到头身对齐与动画循环，却没有建立对应关系。 | 逐条核对重叠、拆分和遗漏，保留原报告并另附映射说明。不能将 13/31 直接解释为功能完成率。 |
| 3 | V2.2 的运行时 EXP-01 记录天气与路障，体验报告的 EXP-01 检查中文菜单、引导和输入焦点。相同编号不足以证明场景相同。 | 对照[焦点测试](https://github.com/Peanora/Neon-District-Outlaw-Ledger/blob/7b5fb7c32142a8e53d43d395b616165e35776adb/Assets/Tests/PlayMode/NeonDistrictV22Tests/V22EntryAndFocusTests.cs)和运行时 EXP-04、EXP-06，补一段从新游戏到驾驶、打开界面再返回的连续操作记录，逐步注明预期、实际和判定人。 |
| 4 | 公开仓库依赖单独挂载的外部素材，仅凭源码无法完整复现画面。发布回执中 `reverified` 为 false，原始包的摘要不能证明已独立复验。 | 在获准范围内提供可访问的包或现场演示，附版本、摘要、环境、操作和已知限制。源码复建另列[素材清单](https://github.com/Peanora/Neon-District-Outlaw-Ledger/blob/main/docs/ASSET_GUIDE.md)、挂载路径和缺项。 |

## 复核源码与文件

在游戏仓库中执行以下命令，可核对导入提交说明中的原始候选和运行编号，并与 [V2.2 版本记录](V2.2/record.json)的 `sourceTree` 对照。

```powershell
git show -s --format="%H%n%T%n%B" v2.2.0
```

在 HANSER 仓库根目录执行以下命令，按各版 `SHA256SUMS.txt` 校验 Git 中保存的证据。读取已提交的字节可避免 Windows 检出时自动转换换行符造成误报。

```powershell
@'
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
let count = 0;
for (const v of ['V1', 'V2', 'V2.1', 'V2.2']) {
  const read = name => execFileSync('git', ['show', 'HEAD:docs/showcase/' + v + '/evidence/' + name], { maxBuffer: 20000000 });
  for (const line of read('SHA256SUMS.txt').toString().trim().split(/\r?\n/)) {
    const [hash, file] = line.split('  ');
    if (createHash('sha256').update(read(file)).digest('hex') !== hash) throw Error(v + '/' + file);
    count++;
  }
}
console.log(count + ' files verified');
'@ | node
```

## 工程过程辅助材料

[工程笔记](../engineering/HANSER-工程笔记.md)整理 2026 年 11 月 10 日至 12 月 26 日的架构演进、故障复盘和实验口径。[提交索引](../engineering/HANSER-Git历史索引.md)与[分支索引](../engineering/HANSER-分支与合并索引.md)记录采样时的历史，部分本地对象可能无法从公开仓库访问。[任务台账复现工程](../engineering/task-ledger/README.md)用于演示一次需求迭代，13 项复验单独统计，不计入游戏的 Unity 结果。
