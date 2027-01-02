# V2.1 · 做密街区，区分昼夜

[案例首页](../README.md) · [自动返工实例](../REPLAY.md#v21) · [需求原文](requirements.md) · [源码快照](https://github.com/Peanora/Neon-District-Outlaw-Ledger/tree/v2.1.0) · [运行记录摘录](record.json) · **[测试与发布记录](evidence/README.md)**

补齐沿街建筑和远处天际线，调整雨夜反射与黄昏光照。可用 F6 在同一地点切换天气。

![V2.1 游戏画面](scene.png)

## 从需求到交付

归档记录显示，HANSER 在 V2 既有 Unity 工程上规划任务，在隔离工作树中完成多轮并发编码与自动返工（累计历时 3 小时 43 分、66 次模型调用，包含阶段重试与返工调整，非单次零中断跑通；全程未由人工改写候选游戏源码），集成候选代码后运行 `node scripts/run-unity-tests.mjs`（退出码 0，EditMode 51/51、PlayMode 18/18），随后完成代码审查与版本归档。运行时报告有 6/6 条流程标记为通过。独立体验报告仍为 `unverified`，主观体验需另行试玩确认。

表中列出初始规划（TASK 编号）的分工与归档状态，不含后续调整工单。

| 规划编号 | 工作内容 | 负责角色 | 记录状态 |
| --- | --- | --- | --- |
| TASK-001 | 建立可玩场景渲染基础、共享接口及写实资产准入条件 | Unity URP 渲染与天气工程师 | passed |
| TASK-002 | 沿用天气过渡链实现双天气调色、HDRI 与反射刷新 | Unity URP 渲染与天气工程师 | passed |
| TASK-003 | 升级四区沿街密度、四向天际线、道路细节及重资产优化 | Unity 城市场景与布景工程师 | passed |
| TASK-004 | 统一烘焙与启动复用，补齐生产场景输入回归及 Windows 交付 | Unity URP 渲染与天气工程师 | passed |

## 核对版本

- 运行编号 `340d76bf-8686-42c3-ab2e-e202bc9b32b4`
- 原始候选提交 `e8b52dd8739bf5c01d1493fe872da8532231d34e`
- [导入提交](https://github.com/Peanora/Neon-District-Outlaw-Ledger/commit/d584632b5833584d27f123511ebd36345d8ec0b9) 与原始候选的 Git 文件树均为 `41944b5746a00c1df1fc56251dbe179d9e5495b3`
- Windows.zip SHA-256 为 `7d903738373eda962bc5e170a10059d47797df6a1cb84a5b017e8194f3c4d042`
