# V2.2 · 人物战斗与驾驶交易

[五版对照](../README.md) · [需求原文](requirements.md) · [正式源码](https://github.com/Peanora/Neon-District-Outlaw-Ledger/tree/v2.2.0) · [版本记录](record.json) · [验收证据](evidence/README.md) · [三个返工实例](../REPLAY.md#v22)

玩家打开车库，花 ¥7,840 买车，驾车穿过雨夜街区。停车后，F9 总账会列出支出、四个账户的余额和交易重放结果。这段操作把驾驶手感和资金守恒放在同一个场景中。

| [▶ 人物战斗 · 14.5 秒](https://github.com/Peanora/Neon-District-Outlaw-Ledger/releases/download/v2.2.0/V2.2-combat.mp4) | [▶ 驾驶交易 · 21.4 秒](https://github.com/Peanora/Neon-District-Outlaw-Ledger/releases/download/v2.2.0/V2.2-driving.mp4) |
| --- | --- |
| [![冲刺、起跳与射击](https://raw.githubusercontent.com/Peanora/Neon-District-Outlaw-Ledger/6e999a2107ef974104a00cf4991cb410badf1e46/docs/combat.gif)](https://github.com/Peanora/Neon-District-Outlaw-Ledger/releases/download/v2.2.0/V2.2-combat.mp4) | [![轿车驶入雨夜街区](https://raw.githubusercontent.com/Peanora/Neon-District-Outlaw-Ledger/6e999a2107ef974104a00cf4991cb410badf1e46/docs/driving.gif)](https://github.com/Peanora/Neon-District-Outlaw-Ledger/releases/download/v2.2.0/V2.2-driving.mp4) |
| 冲刺起跳、横移射击，弹匣从 30 发降到 18 发，换弹后回到 30 发。 | 购车出库、雨夜驾驶、刹停后按 F9，核对购车款和余额。 |

点击动图下载完整 MP4。两段均在 Unity PlayMode 中运行正式版场景，通过模拟键鼠输入录制。视频为 1080p、30 帧、无声，顶部操作提示和金额标注为后期添加。

## 跟着画面复核

| 视频位置 | 观察点 | 相关证据 |
| --- | --- | --- |
| 人物战斗 00:05–00:09 | 瞄准后分两次开火，弹药减少，按 R 换弹。可以同时观察角色步态和镜头。 | [逐帧输入阶段与弹药](evidence/combat.csv) · [角色与武器用例](evidence/cases.md) |
| 驾驶交易 00:01–00:06 | 银行支付 ¥7,840，余额从 ¥12,000 变为 ¥4,160。 | [逐帧购车余额与乘车状态](evidence/driving.csv) |
| 驾驶交易 00:08–00:16 | 上车切换镜头，F6 转为雨夜。观察加速、变向、制动与停车。 | [驾驶用例 90](evidence/cases.md) |
| 驾驶交易 00:17–00:20 | F9 显示 1 笔支出。初始 ¥14,500 减去 ¥7,840 等于 ¥6,660，与现金 ¥2,500 加银行 ¥4,160 一致。 | [账本与交易用例 14、16、41](evidence/cases.md) |

视频采自候选 `58260a98` 的独立副本。录制脚本从主菜单新建游戏，通过 Unity Input System 提交键鼠事件，按 1/60 秒模拟，每两帧采一张游戏相机与界面合成画面。视频时间用于定位操作，不衡量设备帧率。录制用例不计入发布时的 113 项测试。

## 从 V2.1 继续开发

- **基线**　V2.1 的合入提交 `8a403144` 与公开快照 `d584632b` 文件树相同。正式版在此基础上变更 55 个文件。[比较源码](https://github.com/Peanora/Neon-District-Outlaw-Ledger/compare/v2.1.0...v2.2.0)
- **任务**　[24 张任务卡](evidence/progress.json)含最初 8 项和后续 16 项。任务覆盖程序化步态、武器反馈、车位占用、界面焦点、限时合约和旧档恢复。
- **过程**　北京时间 12 月 27 日 23:37 开始，28 日 10:32 交付，约 10 小时 55 分（多轮自动返工与受控断点续跑，非单次零中断跑通；游戏候选源码未由人工手写修改）。05:37 至 09:20 因额度暂停。其间修复宿主提供历史存档、处理未判定测试及识别 Windows 窗口的逻辑，再续跑原任务。平台修复提交见版本记录，当前仓库的主分支仅展示本次案例材料。
- **用量**　GPT-6.3 Astra High。平台记录 117 次模型启动、114 份调用回执，已知 1,177 次内部请求，1 份回执用量未知。由平台执行游戏修改，宿主修复、取证和录制另计。

[检查测试与发布范围](evidence/README.md) · [查看发布页](https://github.com/Peanora/Neon-District-Outlaw-Ledger/releases/tag/v2.2.0)
