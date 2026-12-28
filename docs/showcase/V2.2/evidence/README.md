# V2.2 · 测试与发布记录

[返回演示](../README.md) · [版本记录](../record.json) · [平台报告](DELIVERY-SUMMARY.md) · [文件校验值](SHA256SUMS.txt)

最终候选 `58260a98` 的 Unity 测试通过 **113 项**，无失败、跳过或未判定项。发布回执为 `passed`。测试数量、需求映射和人工体验分开核对。

| 要复核的问题 | 记录 | 观察结果 |
| --- | --- | --- |
| 代码与业务规则是否通过 | [EditMode](23052-EditMode.xml) · [PlayMode](39132-PlayMode.xml) · [用例索引](cases.md) | 81/81 和 32/32。用例 91–93 检查扣押、损毁和修复时不能重复分配车位。 |
| 宿主是否就绪 | [MCP 检查](mcp.json) | 编辑器、编译、控制台 3/3。 |
| 测试、审查和发布是否为同一版 | [任务与检查点](progress.json) · [核对记录](checks.json) · [回执](RELEASE-RECEIPT.json) | 4 个评审席位通过，保留 5 条提示。8 个运行时流程共享候选提交和执行号。 |
| Windows 包能否启动 | [构建记录](receipt.json) · [首帧](first-frame.png) · [文件清单](windows-files.sha256) | 以无边框窗口进入主菜单。汇总回执中的包哈希及冷启动字段为空，包与窗口信息见构建记录。 |
| 画面和交互验证到哪一步 | [体验记录](release-unity-experience.json) · [双槽画面](slots.png) | 体验报告为结构性通过。Windows 副本识别两个存档，视频使用 PlayMode，尚未人工通关 Windows 版。 |

## 为什么早期检查点仍有 FAIL

[需求追踪矩阵](appendix-verification-rtm.md)保留了 L0 失败记录。[早期 PlayMode](33492-PlayMode.xml) 的 32 项中有 31 项通过。续玩用例 `ContinueDriveFightSaveAndReloadFromProductionMenu` 缺少 V2.1 原档或采集凭据，标记为 `Inconclusive`。宿主补齐旧版游戏实际生成的存档副本、清单及独立校验值，同一候选的[最终 PlayMode](39132-PlayMode.xml) 32 项通过。可在两份 XML 内搜索该用例，也可对照 [progress.json](progress.json) 的 `layerCheckpoints` 与 `lastTestedCandidate`。

另一个问题涉及报告映射。平台把 17 个矩阵项都指定给 browser 通道，未逐项关联 Unity 结果，自动报告显示矩阵 0/17、需求验证 0/11，整套测试栏显示未执行。[人工整理的对照表](cases.md)保留这些缺口，只帮助定位相关用例。113 项通过不能据此换算为需求覆盖率。

## 跨进程复验

第一份 PlayMode 进程从主菜单加载 V2.1 槽 1。原档含轿车和合约，银行 ¥2,660、现金 ¥2,500、托管 ¥1,500。开一枪后另存槽 2。第二份进程重启读回 29 发，合约、车辆和账户一致。两次均为额外复验，使用的存档与视频中的新档不同。

[首次读档与另存](restart1.xml) · [重启读回](restart2.xml) · [两次状态摘录](actions.txt)

## 发布边界

普通窗口首次启动检查未通过，改用无边框参数后捕获了游戏窗口。日志仍有分辨率切换、部分建筑预制体脚本引用和后处理着色器警告。人物采用程序化步态，动作自然度和驾驶手感仍需要试玩评价。

公开材料从运行归档摘录，XML 和报告中的本机路径已替换，保留测试结果。平台报告提及的内部设计、评审附录及历史存档不在公开目录中。校验清单覆盖本目录内除清单自身外的公开文件。视频、源码树与 Windows 压缩包的校验值见[版本记录](../record.json)。
