# HANSER 送审材料导读

本目录存放 **HANSER** 项目的全部送审材料，按“先看答辩和视频 → 再查真实案例 → 最后核对工程过程”的顺序整理，方便评委老师快速查阅。

[返回项目首页](../README.md) · [项目现状与未验证边界](../docs/STATUS.md) · [《霓虹街区》五版对照](../docs/showcase/README.md) · [送审核对表](../docs/showcase/REVIEW.md)

---

## 一、答辩演示与视频

| 材料 | 文件 | 说明 |
| --- | --- | --- |
| **预答辩 PPT（26 页）** | [`HANSER_软件工程答辩.pptx`](HANSER_软件工程答辩.pptx) | 备注栏已完整写入逐页口语化讲稿；保留交互跳转、工作台录屏与 V1 → V2.3 交付对比；浏览器在线阅览见 [PDF 版](HANSER_软件工程答辩.pdf) |
| **产品宣传视频（2 分钟）** | [`HANSER_宣传视频.mp4`](HANSER_宣传视频.mp4) | 1080p，含配音与底部字幕，完整演示需求讨论、任务编排、并行编码与独立验收流程 |

---

## 二、案例项目与复核入口

### 1. 主案例：《霓虹街区：法外账本》（Unity 6 3D 都市游戏，V1 → V2.3）

- **案例仓库（`main`）**：[`https://github.com/Peanora/Neon-District-Outlaw-Ledger`](https://github.com/Peanora/Neon-District-Outlaw-Ledger) · [Release 版本页](https://github.com/Peanora/Neon-District-Outlaw-Ledger/releases)
- **做了什么**：用 HANSER 对同一份 Unity 6 游戏工程连续迭代 5 个版本，从最初的港湾骨架和总账，演进到带行人车流、分支合约「暗线追踪」、警车定向追捕和自适应小地图的完整可玩版本，并兼容 V2.2 旧存档。
- **验收结果**：V2.3 最终版通过 **142 项 Unity 测试**（90 EditMode + 52 PlayMode，0 失败 0 跳过）、**4 席独立审查零阻塞**，并打出独立 Windows 可执行包通过首帧渲染检查。
- **真实过程**：五个版本全程**没有人工手改一行游戏代码，也没有放宽任何测试标准**；中间包含多轮自动返工与断点续跑（并非单次零中断跑完），终审席也如实记下了 AI 写的 3 处测试加速捷径（`BUG-R1-04..06`），全部保留供复核。
- **复核直达**：
  - [五版演进对照与实机画面](../docs/showcase/README.md)
  - [V2.3 测试日志、审查报告与回执](../docs/showcase/V2.3/evidence/README.md)
  - [V2.2 实机演示视频（战斗 14.5 秒 / 驾驶 21.4 秒）](../docs/showcase/V2.2/README.md)
  - [13 个自动返工真实案例](../docs/showcase/REPLAY.md)（含下载后可用浏览器打开的 [离线回放页](../docs/showcase/replay.html)）
  - [送审核对表与文件哈希校验命令](../docs/showcase/REVIEW.md)

### 2. 轻量离线复现案例：《任务台账》V1 → V2

- **目录入口**：[`./task-ledger/`](task-ledger/README.md)
- **说明**：按真实多轮增量实验重建的零依赖 Node.js 任务台账核心库（V1 基础筛选 → V2 兼容旧接口并新增筛选统计）。无需配置任何模型密钥，10 秒即可在本机跑完 13 项跨版本兼容测试：

```powershell
cd 送审/task-ledger
node demo.mjs
node --test tests/store.test.mjs
```

---

## 三、工程过程记录

| 材料 | 文件 | 内容 |
| --- | --- | --- |
| **HANSER 工程笔记** | [`HANSER-工程笔记.md`](HANSER-工程笔记.md) | 2026-11-10 至 2027-01-02 五阶段演进、踩坑复盘、V2.3 实战交付与送审前自查（与 [docs/engineering/HANSER-工程笔记.md](../docs/engineering/HANSER-工程笔记.md) 同步） |
| **Git 提交历史索引** | [`HANSER-Git历史索引.md`](HANSER-Git历史索引.md) | 截至 2026-12-26 快照（`5cb01554`）全仓 1,825 个提交对象的时间线索引 |
| **分支与合并索引** | [`HANSER-分支与合并索引.md`](HANSER-分支与合并索引.md) | 截至 2026-12-26 快照的分支、PR 合并与工作树演化记录 |
| **设计与接口文档** | [文档总导航](../docs/README.md) · [现状与能力边界](../docs/STATUS.md) · [实现架构](../docs/PROTOTYPE_DESIGN.md) · [接口说明](../docs/API.md) · [协作约定](../AGENTS.md) | 系统模块结构、接口契约及已验证/待验证范围说明 |

---

## 四、本机一键核验命令（仓库根目录执行）

```powershell
npm run demo       # 一分钟离线体验（免密钥，演示需求变更影响）
npm run check      # 前后端类型检查 + 语法校验
npm run postcheck  # 全仓 Markdown 本地链接零死链核验
npm run lint       # 代码规范检查
npm test           # 全量自动化测试
```
