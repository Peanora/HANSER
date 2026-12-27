# 交付现场 · 霓虹街区：法外账本

[案例首页](README.md) · [离线交互回放](replay.html)

在 GitHub 打开 HTML 文件后，点击 **Download raw file**，用浏览器打开下载的文件即可。回放内置三版的需求、任务依赖、逐次测试、代码审查、运行时间线和发布记录。仅访问游戏源码需要联网。

## 交付结果

| 版本 | 交付内容 | 终版 Unity 测试 | 运行时流程 |
| --- | --- | --- | --- |
| [V1](V1/README.md) | 合约、驾驶与总账结算 | [33/33](V1/evidence/brownfield-test.log.txt) | [4/4](V1/evidence/runtime-proof.json) |
| [V2](V2/README.md) | 警戒、路障与黑市交易 | [57/57](V2/evidence/brownfield-test.log.txt) | [5/5](V2/evidence/runtime-proof.json) |
| [V2.1](V2.1/README.md) | 街区密度与天气切换 | [69/69](V2.1/evidence/brownfield-test.log.txt) | [6/6](V2.1/evidence/runtime-proof.json) |

每版对应一个运行编号，期间有失败、恢复和复测。下文按版本各选一个问题，展示如何定位并验证改动。候选测试次数包含同一提交的重复测试，不能用于推算人工重启次数。

## V1

**角色直立测试为什么失败？**

第 1 次运行中，角色包围盒宽 1.96 米、高 1.81 米。旧测试要求高度同时超过两个水平方向，PlayMode 只通过了 6/7。

2857107e → e91554ad 只改了 FullEndToEndLoopPlayModeTests.cs。新判定允许宽度略大于高度，保留朝向和离地检查。能读取人形骨骼时，还要求头部高出髋部 20 厘米以上。

第 2 次运行退出码为 0。这次改动验证了判定逻辑，不能据此断言角色模型或动画发生了变化。

共运行 11 次候选测试，历次代码审查的开放阻塞数为 15 → 3 → 1 → 3 → 2 → 0。终版 EditMode 通过 24 项，PlayMode 通过 9 项。独立体验报告将 EXP-01 标为 `unverified`。角色轮廓、街区地标和环境光照仍需试玩确认。

[任务分工](V1/README.md) · [候选测试](V1/evidence/candidate-tests.txt) · [审计事件](V1/evidence/audit.json) · [终审报告](V1/evidence/review-report-r1.md) · [体验报告](V1/evidence/release-unity-experience.json)

## V2

**警戒拉满，警车却停在原地**

最初三次测试都通过了。首次代码审查提出警车贴地问题，返工后的第 4 次测试发现，高警戒下连续观察 20 帧，巡逻车最大位移仍为 0 米。

ea612c4f → bc4ec2e8 修改了 WantedPursuitDirector.cs。障碍探测高度从固定 0.95 米改为探测半径加 0.25 米，重叠检查也会跳过低矮的地面和路缘碰撞体。

第 5 次运行的 17 项 PlayMode 测试全部通过。第二次代码审查仍有 2 项阻塞，直到第 6 次测试后的终审才放行。

共运行 6 次候选测试，历次代码审查的开放阻塞数为 1 → 2 → 0。终版 EditMode 通过 40 项，PlayMode 通过 17 项。独立体验报告将 EXP-01 标为 `unverified`。黄昏和雨夜的视觉可读性仍需试玩。

[任务分工](V2/README.md) · [候选测试](V2/evidence/candidate-tests.txt) · [审计事件](V2/evidence/audit.json) · [终审报告](V2/evidence/review-report-r1.md) · [体验报告](V2/evidence/release-unity-experience.json)

## V2.1

**同一份测试，两次卡在编译**

VisualDistrictRuntimeTests.cs 第一次调用了已停用的 GetInstanceID()，触发 CS0619。第二次编译又因找不到 Newtonsoft 命名空间触发 CS0246。两次都没有有效的用例通过数。

fecf2f0b → de6a2596 → 89a741d9，测试改用 GetEntityId() 获取对象标识，并用 Unity 自带的 JsonUtility 读写证据。

第 3 次运行通过，代码审查仍指出 3 项代码缺陷和 6 项测试缺口。随后调整启动和场景逻辑，补测烘焙场景复用、上下车与天气切换，第 4 次运行及终审通过。

共运行 4 次候选测试，历次代码审查的开放阻塞数为 9 → 0。终版 EditMode 通过 51 项，PlayMode 通过 18 项。独立体验报告将 EXP-02、EXP-03、EXP-06 标为 `unverified`。光照天气、街区密度和独立运行体验仍需复核。

[任务分工](V2.1/README.md) · [候选测试](V2.1/evidence/candidate-tests.txt) · [审计事件](V2.1/evidence/audit.json) · [终审报告](V2.1/evidence/review-report-r1.md) · [体验报告](V2.1/evidence/release-unity-experience.json)

## 记录范围

以上为历史运行摘录。同一提交可能多次测试，测试次数按日志份数统计。短提交号指向当时的集成仓库，公开源码按各版标签查看。报错摘自对应候选日志，改动说明依据相邻候选的源码差异。回放保留各轮审查报告的文件名和 SHA-256，仓库仅附终审全文。
