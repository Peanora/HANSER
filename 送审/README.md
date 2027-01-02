# HANSER 送审材料导读

本目录汇集《软件工程与项目实践》课程团队项目（第 1 组 · **HANSER**）的全部送审核心材料，便于评审专家按顺序快速查阅预答辩演示、产品视频、工程复盘与可离线复现的证据工程。

[返回项目首页 README](../README.md) · [项目现状与能力边界](../docs/STATUS.md) · [《霓虹街区》五版对照](../docs/showcase/README.md) · [送审核对表](../docs/showcase/REVIEW.md)

---

## 一、核心答辩材料

| 材料 | 文件路径 | 说明 |
| --- | --- | --- |
| **预答辩 PPT（26 页）** | [`HANSER_软件工程答辩.pptx`](HANSER_软件工程答辩.pptx) | 备注栏已完整内嵌逐页口语化讲稿；保留全流程交互跳转、实机录屏与《霓虹街区》V1 → V2.3 交付对比；GitHub 在线阅览 PDF 版见 [`HANSER_软件工程答辩.pdf`](HANSER_软件工程答辩.pdf) |
| **产品宣传视频（02:00）** | [`HANSER_宣传视频.mp4`](HANSER_宣传视频.mp4) | 1080p 30fps（带底部字幕与配音），完整演示 HANSER 从需求输入、三方圆桌评审、多分支 DAG / CPM 编排到四层独立验收的研发工作流 |
| **团队贡献分配表** | [`贡献分配表.csv`](贡献分配表.csv) | 第 1 组 6 名成员分工、核心交付与贡献百分比（合计 100%） |

---

## 二、案例项目与复核入口

### 1. 主案例：《霓虹街区：法外账本》（Unity 6 第三人称都市游戏 V1 → V2.3 五版连续演进）

- **案例项目仓库**：[`https://github.com/Peanora/Neon-District-Outlaw-Ledger`](https://github.com/Peanora/Neon-District-Outlaw-Ledger)（V2.3 公开快照 [`v2.3.0`](https://github.com/Peanora/Neon-District-Outlaw-Ledger/tree/v2.3.0)）
- **核心实证**：同一份 Unity 6 工程由 HANSER 在隔离 `git worktree` 中连续演进 5 个版本（V1 → V2 → V2.1 → V2.2 → V2.3），V2.3 最终候选通过 **142/142 项 Unity 测试**（90 EditMode + 52 PlayMode，0 失败 0 跳过）、**3/3 MCP 宿主检查**、**4 席独立审查零阻塞**与 **Windows x64 独立包首帧渲染**。
- **真实过程口径**：五版全程未由人工手写修改候选游戏源码或人工放宽断言，同时如实保留多轮自动返工、受控检查点续跑（非单次零中断跑通）及 V2.3 终审席指出的 3 处 AI 测试加速捷径（`BUG-R1-04..06`）。
- **快速核验入口**：
  - [五版演进对照与实机截图](../docs/showcase/README.md)
  - [V2.3 暗线追踪交付证据（运行 `9c9954c4`）](../docs/showcase/V2.3/evidence/README.md)
  - [V2.2 实机演示视频（战斗 14.5s / 驾驶 21.4s）与复验](../docs/showcase/V2.2/README.md)
  - [13 个真实自动返工实例](../docs/showcase/REPLAY.md)（含可下载浏览器打开的 [离线交互回放](../docs/showcase/replay.html)）
  - [送审核对表与 SHA-256 一键校验脚本](../docs/showcase/REVIEW.md)

### 2. 轻量离线复现案例：《任务台账迭代工程（V1 → V2）》

- **本仓目录**：[`./task-ledger/`](task-ledger/README.md)
- **核心实证**：按 2026-12-18 真实多轮增量实验重建的零依赖 Node.js 任务台账核心库（V1 基础筛选 → V2 兼容原接口并新增聚合统计），无需安装依赖或配置模型密钥，本机 10 秒即可运行 13 项回归复验：

```powershell
cd 送审/task-ledger
node demo.mjs
node --test tests/store.test.mjs
```

---

## 三、工程过程辅助材料

| 材料 | 文件路径 | 涵盖内容 |
| --- | --- | --- |
| **HANSER 工程笔记** | [`HANSER-工程笔记.md`](HANSER-工程笔记.md) | 2026-11-10 至 2027-01-02 五阶段架构演进、成本与执行范式转向、典型故障复盘、V2.3 实战交付与 `33a192a8` 送审前体检（与 [docs/engineering/HANSER-工程笔记.md](../docs/engineering/HANSER-工程笔记.md) 同步） |
| **逐提交 Git 历史索引** | [`HANSER-Git历史索引.md`](HANSER-Git历史索引.md) | 截至 2026-12-26 快照（`5cb01554`）全仓 1,825 个去重提交对象的时间线索引 |
| **分支与合并索引** | [`HANSER-分支与合并索引.md`](HANSER-分支与合并索引.md) | 截至 2026-12-26 快照的团队分支协作、PR 合并与工作树演化记录 |
| **平台团队工程化材料** | [`docs/team/`](../docs/team/team_division_plan.md) | [分工与验收方案](../docs/team/team_division_plan.md) · [团队协作流程](../docs/team/team-process.md) · [集成测试报告](../docs/team/integration-test-report.md) · [模块 E 验收核对（36/36）](../docs/team/e-acceptance-check.md) |

---

## 四、推荐评审核验命令（仓库根目录执行）

```powershell
# 1. 一分钟离线演示（无需模型密钥，展示需求规则变更影响）
npm run demo

# 2. 平台代码静态检查与文档链接零死链核验
npm run check
npm run postcheck

# 3. 平台代码规范与全量自动化测试
npm run lint
npm test
```
