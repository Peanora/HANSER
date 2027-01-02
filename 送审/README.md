# 送审材料

《软件工程与项目实践》第 1 组 · HANSER

建议先看 PPT，再看案例动图，最后按需核对测试和返工记录。

| 材料 | 说明 |
| --- | --- |
| [预答辩 PPT](HANSER_预答辩.pptx) | 12 页，逐页讲稿在备注里 |
| [案例游戏仓库](https://github.com/Peanora/Neon-District-Outlaw-Ledger) | 《霓虹街区：法外账本》源码和玩法说明 |
| [V2.3 暗线追踪交付](../docs/showcase/V2.3/README.md) | 142 项 Unity 测试、5 条运行时证明与 4 席独立审查记录 |
| [人物战斗视频](https://github.com/Peanora/Neon-District-Outlaw-Ledger/releases/download/v2.2.0/V2.2-combat.mp4) · [驾驶交易视频](https://github.com/Peanora/Neon-District-Outlaw-Ledger/releases/download/v2.2.0/V2.2-driving.mp4) | V2.2 实机录制，14.5 秒和 21.4 秒，1080p，无声 |
| [五版对照](../docs/showcase/README.md) | V1–V2.3 新增内容、测试数量、用量与如实过程口径 |
| [自动返工实例](../docs/showcase/REPLAY.md) | 13 个实例，附决策编号和复验依据 |
| [工程笔记](../docs/engineering/HANSER-工程笔记.md) | 六周的做法变化、失败记录和改进 |
| [送审核对表](../docs/showcase/REVIEW.md) | 逐项核对测试、版本和证据 |

## PPT 第 4、5 页的运行画面

2027 年 1 月 1 日在 macOS 上真实运行，给一个成绩小工具增加 `grade(score)`。模型为 Claude Haiku，共 8 次调用，未缓存输入 70,553、缓存输入 274,296、输出 17,339 Token，用时 2 分 29 秒。

运行时的平台版本包含当时尚未合并的 [#80](https://github.com/Peanora/HANSER/pull/80)、[#81](https://github.com/Peanora/HANSER/pull/81) 和 [#82](https://github.com/Peanora/HANSER/pull/82)。此前有三次运行没有完成，原因写在 #80 和 #82。

交付代码的 4 项测试通过。事后手工检查发现，遇到 `Symbol()` 这类少见输入时，报错类型仍不符合要求，独立审查没有发现。
