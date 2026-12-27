# 自动返工实例 · 霓虹街区：法外账本

[案例首页](README.md) · [离线回放](replay.html)（在 GitHub 下载原文件后用浏览器打开）

当测试卡住时，HANSER 的主管会根据失败记录决定下一步。以下两次，主管都选择了 `repair`，把任务交回编码节点，再对新提交运行同一套测试。两段审计中间都没有整次运行停止再恢复的事件。这里只核对这两个片段，不能据此推断整版全程无人干预。

## V2

**游戏逻辑 · 警车为什么停在原地？**

高警戒下连续观察 20 帧，巡逻车最大位移为 0 米，PlayMode 只通过 16/17。

主管判断警车的障碍探测球碰到了地面。返工修改了 WantedPursuitDirector.cs，把探测高度从固定 0.95 米改为探测半径加 0.25 米，并过滤低矮的地面和路缘碰撞体。

原测试再次执行，PlayMode 通过 17/17，EditMode 通过 40/40。

主管决策 21 → 22 → 23，候选提交 `ea612c4f` → `bc4ec2e8`。查看[审计事件 703–708](V2/evidence/audit.json)和[前后两份测试记录](V2/evidence/candidate-tests.txt)。

## V2.1

**测试代码 · 测试程序集找不到 Newtonsoft**

VisualDistrictRuntimeTests.cs 引用了当前程序集无法解析的 Newtonsoft 命名空间。编译器报告 CS0246，测试还没开始执行。

主管把编译阻塞退回编码节点。测试代码移除了 Newtonsoft 引用，改用 Unity 自带的 JsonUtility 读写运行记录。

编译恢复，EditMode 通过 51/51，PlayMode 通过 18/18。此次修复针对测试代码。

主管决策 31 → 32 → 33，候选提交 `de6a2596` → `89a741d9`。查看[审计事件 792–797](V2.1/evidence/audit.json)和[前后两份测试记录](V2.1/evidence/candidate-tests.txt)。

[主管决策记录的生成位置](../../lib/agentic/workflow/director.mjs#L140-L148)。离线回放内含每步的时间、动作、提交和原始决策文件 SHA-256。复测结论只对应当次候选，最终交付见[三版对照](README.md)。
