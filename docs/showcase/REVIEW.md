# 《霓虹街区：法外账本》送审核对表

[五版迭代](README.md) · [自动返工实例](REPLAY.md) · [工程笔记](../engineering/HANSER-工程笔记.md) · [返回 HANSER](../../README.md)

## 最终候选的 Unity 测试

| 版本 | 测试候选 → 公开快照 | EditMode 通过 | PlayMode 通过 | 测试日志 | 交付证据 |
| --- | --- | ---: | ---: | --- | --- |
| [V1](V1/README.md) | 86b96ef1 → c046588f | 24 | 9 | [33 项通过](V1/evidence/brownfield-test.log.txt) | [终审](V1/evidence/review-report-r1.md) · [回执](V1/evidence/RELEASE-RECEIPT.json) · [体验](V1/evidence/release-unity-experience.json) |
| [V2](V2/README.md) | 8474d5e2 → b9f56bae | 40 | 17 | [57 项通过](V2/evidence/brownfield-test.log.txt) | [终审](V2/evidence/review-report-r1.md) · [回执](V2/evidence/RELEASE-RECEIPT.json) · [体验](V2/evidence/release-unity-experience.json) |
| [V2.1](V2.1/README.md) | e8b52dd8 → d584632b | 51 | 18 | [69 项通过](V2.1/evidence/brownfield-test.log.txt) | [终审](V2.1/evidence/review-report-r1.md) · [回执](V2.1/evidence/RELEASE-RECEIPT.json) · [体验](V2.1/evidence/release-unity-experience.json) |
| [V2.2](V2.2/README.md) | 58260a98 → 0c9152c9 | 81 | 32 | [113 项通过](V2.2/evidence/cases.md) | [核对](V2.2/evidence/checks.json) · [回执](V2.2/evidence/RELEASE-RECEIPT.json) · [体验](V2.2/evidence/release-unity-experience.json) |
| [V2.3](V2.3/README.md) | cf8e96f8 → 3ffcf98f | 90 | 52 | [142 项通过](V2.3/evidence/brownfield-test.log.txt) | [终审](V2.3/evidence/review-report-r1.md) · [核对](V2.3/evidence/checks.json) · [回执](V2.3/evidence/RELEASE-RECEIPT.json) · [体验](V2.3/evidence/release-unity-experience.json) |

每版只统计最终候选。五版最终复验的 Unity 测试均无失败或跳过，终审均无开放阻塞项，且全程未由人工改写候选游戏源码或放宽测试断言；同时五版均经历过多轮自动返工、阶段重试或平台/宿主排障后的受控检查点续跑，不属于单次零中断跑通，过程记录见各版 `record.json` 与 `evidence/`。体验报告单独记录仍需人工核验的项目。

**附录与平台报告里的“0/17”“0/11”“0/15”不是测试失败。** 它们表示自动需求矩阵没有逐项对上 Unity 测试记录，实际测试结果以上表为准。

原始需求追踪矩阵按测试编号核对证据。当时的[已有工程发布流程](../../lib/agentic/workflow/brownfield-nodes.mjs#L1640-L1651)只向矩阵传入整轮测试结果，缺少逐项映射。因此 V2.2 与 V2.3 报告中的零值表示未匹配到逐项通过记录，无法用来计算需求通过率。

## 如何复核 V2.3

1. 对照[版本记录](V2.3/record.json)、[核对记录](V2.3/evidence/checks.json)与[发布回执](V2.3/evidence/RELEASE-RECEIPT.json)，核验同一运行号 `9c9954c4`、执行号 `9cf94f34`、候选提交 `cf8e96f8` 与公开快照 `3ffcf98f` 的 `sourceTree`（`3c269aa1`）完全一致。
2. 对照[测试输出](V2.3/evidence/brownfield-test.log.txt)、[运行时证明](V2.3/evidence/v23-runtime-proof.json)与[审查报告](V2.3/evidence/review-report-r1.md)，核验 EditMode 90/90、PlayMode 52/52、5 条体验流程（`EXP-01`–`EXP-05`）及 4 席零阻塞结论与 6 条非阻塞建议。
3. 对照[耗时统计](V2.3/evidence/run-timing.json)、[任务与检查点](V2.3/evidence/progress.json)与 [Windows 构建记录](V2.3/evidence/receipt.json)，复核 11 轮自动修复、检查点续跑轨迹以及独立包 `Windows.zip` / `.exe` / `first-frame.png` 校验值。

## 如何复核 V2.2

1. 对照[测试矩阵](V2.2/evidence/appendix-verification-rtm.md)和[用例索引](V2.2/evidence/cases.md)。矩阵 17 项都按浏览器测试登记，而游戏用的是 Unity 测试，所以自动匹配为 0/17、需求验证为 0/11。索引只供人工查阅。
2. 对照[早期 PlayMode](V2.2/evidence/33492-PlayMode.xml)与[最终 PlayMode](V2.2/evidence/39132-PlayMode.xml)，搜索 `ContinueDriveFightSaveAndReloadFromProductionMenu` 核对续玩用例的结果。独立进程复验另计。
3. 对照[版本记录](V2.2/record.json)与 [Windows 构建记录](V2.2/evidence/receipt.json)。再看[驾驶交易演示](V2.2/README.md)约第 17 秒的总账，核对银行、现金和购车支出。

## 如何复核 V2.1

1. 从[需求](V2.1/requirements.md)和[测试计划](V2.1/evidence/test-plan.md)定位测试目标，再对照[测试文件](V2.1/evidence/test-files.md)与[最终输出](V2.1/evidence/brownfield-test.log.txt)。
2. 用[版本记录](V2.1/record.json)里的运行编号核对[审计事件](V2.1/evidence/audit.json)、[候选测试](V2.1/evidence/candidate-tests.txt)和[发布回执](V2.1/evidence/RELEASE-RECEIPT.json)。
3. 对照[Windows 构建记录](V2.1/evidence/windows-player.json)、[运行时流程](V2.1/evidence/runtime-proof.json)与[体验报告](V2.1/evidence/release-unity-experience.json)，分别核验构建、交互和视觉表现。

## 复核源码与文件

在游戏仓库中执行以下命令，可核对导入提交说明中的原始候选和运行编号，并与 [V2.3 版本记录](V2.3/record.json)的 `sourceTree` 对照。

```powershell
git show -s --format="%H%n%T%n%B" v2.3.0
```

在 HANSER 仓库根目录执行以下命令，按各版 `SHA256SUMS.txt` 校验 Git 中保存的证据。读取已提交的字节可避免 Windows 检出时自动转换换行符造成误报。

```powershell
@'
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
let count = 0;
for (const v of ['V1', 'V2', 'V2.1', 'V2.2', 'V2.3']) {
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
