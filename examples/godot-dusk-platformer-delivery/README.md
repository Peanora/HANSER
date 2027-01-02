> Taskflow 是 HANSER 当时的名称。

# 黄昏遗迹 · 2D 横版平台跳跃手感切片（Godot 4）

由 Taskflow 标准工作流（`godot4-3d-game` 栈 + `Gemini Neon (High)`）仅依据 **52 字简短需求**自动讨论收敛、编码并验收生成的纯代码 Godot 4 游戏垂直切片，零第三方素材、零手工改码。

[原始需求](requirements.md) · [交付与操作说明](交付说明.md)

## 本地复验

在安装有 Godot 4（本案实测环境为 macOS Apple M3 + Godot 4.8 Forward+ Metal）的环境中，从仓库根目录执行：

~~~sh
godot --headless --path examples/godot-dusk-platformer-delivery --import --quit
godot --headless --path examples/godot-dusk-platformer-delivery --script res://tests/bot_playtest.gd
godot --headless --path examples/godot-dusk-platformer-delivery --quit-after 10
~~~

桌面实机试玩：

~~~sh
godot --path examples/godot-dusk-platformer-delivery --resolution 1280x800
~~~

## 交付与实测记录

- **Taskflow 运行 ID**：`d471e57e-79d8-4bf8-a773-c7c3d3eb7c15`
- **流水线节点结果**：`intake` → `meeting`（三席讨论与共识放行）→ `spec` → `planning` → `design_review` → `coding` → `api_test (2/2)` → `e2e_test (2/2)` → `review (3/3)` 全绿；归档复验 `releaseVerification: checks_passed`，ZIP SHA-256 为 `e03fd4a80fb3a0726d0d147b499401c16f748101c5d07f54a9ef40b0b654e1ea`。
- **源码规模**：8 个受控源码/配置/着色器/文档文件（含 `shaders/dusk_world.gdshader` 与 `shaders/soft_particle.gdshader`）。

| 验收项 | 实测结果 |
| --- | --- |
| 无头资源导入 (`--import --quit`) | 0 Error / 0 Warning |
| 无头自动化试玩 (`tests/bot_playtest.gd`) | **24/24 PASS**（覆盖土狼时间、预输入缓冲、可变跳高、顶角修正、贴墙缓滑、交替蹬墙跳、登顶与一键重置） |
| 实机桌面渲染（macOS Metal 4.0 Forward+） | 首帧直达可操控关卡，支持 `F1` 演示与手动试玩，无黑屏/无大方块粒子/退出零报错 |
