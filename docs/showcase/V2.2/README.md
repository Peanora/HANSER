# V2.2 · 让角色和车辆更好控制

[案例首页](../README.md) · [需求原文](requirements.md) · [源码快照](https://github.com/Peanora/Neon-District-Outlaw-Ledger/tree/v2.2.0) · [运行记录摘录](record.json) · **[测试与发布记录](evidence/README.md)**

围绕步行、持枪、上车和开车调整角色动作与反馈，同时整理中文菜单、引导和 HUD。

![V2.2 游戏画面](scene.png)

## 从需求到交付

归档记录显示，HANSER 在已有 Unity 工程上规划任务，集成候选代码后运行 `node scripts/run-unity-tests.mjs`（退出码 0），随后完成代码审查与版本归档。运行时报告有 6/6 条流程标记为通过。独立体验报告仍为 `unverified`，主观体验需另行试玩确认。

表中列出初始规划（TASK 编号）的分工与归档状态，不含后续调整工单。 TASK-006 在任务表中仍为 pending，持枪与命中反馈建议在试玩时单独检查。

| 规划编号 | 工作内容 | 负责角色 | 记录状态 |
| --- | --- | --- | --- |
| TASK-001 | 建立幂等启动、中文引导、焦点门控与可操控街区闭环 | Unity 中文 UI 与自动化工程师 | passed |
| TASK-002 | 修复原生骨架、持续动画、驾驶求值与第三人称观察 | Unity 角色动画与战斗工程师 | passed |
| TASK-003 | 实现起始车投放、交通车接管与乘员动画连续恢复 | Unity 中文 UI 与自动化工程师 | unchanged_ok |
| TASK-004 | 补齐新建和烘焙街区建筑接地并精修霓虹雨夜 | Unity 车辆与场景渲染工程师 | passed |
| TASK-005 | 统一高清中文布局、黑市声望归属与业务界面访问 | Unity 中文 UI 与自动化工程师 | unchanged_ok |
| TASK-006 | 校准右手武器、战斗动画与真实结算反馈 | Unity 角色动画与战斗工程师 | pending |
| TASK-007 | 集成战术准星、真实伤害跳字与统一驾驶提示 | Unity 中文 UI 与自动化工程师 | unchanged_ok |
| TASK-008 | 完成真实输入全链路回归、同步实机采集与 Windows 独立包交付 | Unity 中文 UI 与自动化工程师 | passed |

## 核对版本

- 运行编号 `9cf3e2eb-42c3-4097-958a-703619652070`
- 原始候选提交 `0b14cddc7d016c7e3e3a0dd3b491be0b1f7d0d92`
- [导入提交](https://github.com/Peanora/Neon-District-Outlaw-Ledger/commit/7b5fb7c32142a8e53d43d395b616165e35776adb) 与原始候选的 Git 文件树均为 `9214842ef5b33a009cea2da23bb3620e06871c76`
- Windows.zip SHA-256 为 `241c261bccb8953a4867951ecc8ed770b41cd398102cd964595a4d324305bc57`
