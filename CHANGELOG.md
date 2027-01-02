# 版本变更记录

## [v1.0.0] - 2027-01-02

课程送审正式发布版本：完成全部六模块（A–F）集成、跨栈与跨引擎受控交付、动态主管排障与审查降本加固、送审材料归档与全量质量门禁核验。

- **六模块集成与协作治理**：
  - B 的代码审查子系统随 `c602b71` 合入 `main`（四席证据审查、缺陷状态机、编码自检清单与回归夹具；[历史 CI](https://github.com/Peanora/HANSER/actions/runs/48245393385) 145 通过 / 0 失败 / 12 环境跳过）。
  - C 需求与设计评审（`b26a89fe`）、D 估算与风险管理（`3465ca87`）、E 验收与度量报告（`5cc0b7cb`，报告与追踪矩阵 36/36 达标，见 [e-acceptance-check.md](docs/team/e-acceptance-check.md)）均已合入主线，详见[阶段集成报告](docs/team/integration-test-report.md)。
- **多生态底座与桌面协作工作台**：
  - 本机 CLI 目录扩展至 **37 款**（7 款支持托管/原生角色分配 + 30 款支持交互终端），内置 **20 个 API 预设**（云端 / 推理平台 / 本机 Ollama·LM Studio·vLLM，按角色混搭与本地加密存储，`56d3685a`）。
  - 新增 5 席项目常驻班底、群聊协作室（`@单席` / `@全体`）、SQLite 与 `.hanser/bots/*.SOUL.md` / `*.MEMORY.md` 双向同步及换班蒸馏（`5a9fe534`）。
- **动态主管、跨栈引擎与审查降本加固**：
  - 新增主管分页查证、可比进展判据、按风险分片代码审查与断点续审、Unity 送审前自动补齐 `.meta` 与引擎暖库复用、游戏美术指导工作流、Godot 4 独立验收门禁与 macOS 伪终端/进程清理修复。
  - 送审前全仓可靠性与安全收口（`33a192a8`、`05e7a5fd`、`4eaa1b4e`）：封堵删库确认、跨项目队列越权与凭据边界，移除工作台前端推算字段，强化冷启动跳过阻断与存量 RTM 用例映射，清理私有路径并锁入 `npm run postcheck`。
- **案例实证与送审材料**：
  - 主案例《霓虹街区：法外账本》（Unity 6，V1 → V2.3）连续 5 版增量交付归档，V2.3 最终候选 `cf8e96f8`（公开快照 `v2.3.0` / `3ffcf98f`）通过 142 项 Unity 测试（90 EditMode + 52 PlayMode，0 失败 0 跳过）、4 席独立审查 0 阻塞与 Windows 独立包首帧校验（详见 [送审/README.md](送审/README.md) 与 [docs/showcase/REVIEW.md](docs/showcase/REVIEW.md)）。
  - 跨栈 5 个复杂非游戏项目（Web / CLI / SPA / SDK / MCP，合计 131 文件 / 26,923 行）完整运行编号、三类用量与 64 位 `delivery.zip` SHA-256 归档于 [送审/跨栈复杂项目交付索引.md](送审/跨栈复杂项目交付索引.md)。
  - 26 页预答辩 PPT（含逐页口语讲稿备注与同步 PDF）、2 分钟 1080p 宣传视频与工程笔记归档于 [`送审/`](送审/README.md)。
- **同版验证摘要与未验证边界（2027-01-02）**：
  - `npm run check`（前后端类型检查 + 1,061 脚本语法检查 + 132 份 Markdown / 1,375 本地路径 0 断链）、`npm run lint`（1,097 文件，12 基线警告，改动 0 警告）、`npm run postcheck`、`npm run demo` 全部通过；
  - `npm test`（含 `vite build`）：372 个测试文件、2,511 项测试 —— **2,470 通过 / 0 失败 / 0 取消 / 41 环境跳过**（39 项需 Windows MXC 沙盒环境变量、2 项 macOS 专属）；GitHub Actions（Windows + macOS）绿灯通过；
  - 109 份 V1–V2.3 归档证据按 `SHA256SUMS.txt` 逐字节校验 109/109 通过；
  - **未验证项**：当前 `v1.0.0` 提交尚未重跑真实付费模型 Unity 完整交付与新版风险分片审查耗时/费用对照，历史交付记录仅归属其各自标注版本（详见 [docs/STATUS.md](docs/STATUS.md)）。

## [v0.3.0] - 2026-12-09

冲刺里程碑版本：完成阶段 1（F 质量门禁与文档治理）与阶段 2（A1–A7 编排核心重构、共享拓扑 DAG 调度、SQLite 关闭排空、自检修真与前后端契约/前端拆分），并完成 B 复验阻塞收口。

- **工程化与门禁（角色 F，PR #22–#26、#28–#29，合入 `64d0bbf`..`c1691b8`）**：
  - 接入 GitHub Actions 质量门禁（`.github/workflows/quality.yml`）、ESLint 9.39.5 + Prettier（`npm run lint` 基线只降不升）、后端 `tsconfig.server.json` `checkJs` 类型检查（`npm run check`）与 Markdown 断链检查（`scripts/check-doc-links.mjs`）；
  - 建立 `CODEOWNERS`、PR 模板、语义化版本说明、贡献统计脚本（`scripts/contrib-report.mjs`），归档 `examples/quality-benchmarks/` 并移除 `store.mjs` 废弃方法，重写诚实口径的 `AGENTS.md` / `STATUS.md`；
  - 提交 `c1691b8` 清零 `server:typecheck` 65 处既有后端类型诊断并收紧基线警告。
- **编排核心重构与集成（角色 A，PR #31 `908da0f` + 收口 `d752709`）**：
  - A1/A3/A6：`delivery.mjs` 节点化重构（`lib/agentic/nodes/*`）、`delivery/service.mjs` 拆分、`coder.mjs` 与 `workflow-engine.mjs` 模块化拆分并修复无单元测试时自检 `tests.ok` 假通过；
  - A2：绿地与存量共用 `lib/agentic/workflow/scheduler.mjs` 拓扑调度循环，消除 `typeof agenticDelivery.`，补充绿地跨阶段依赖校验与反例回归；
  - A5/A7：修复关闭时 `persistQueues` 排空防止 SQLite `EBUSY`，对齐前后端契约并拆分 `TaskDagView.tsx` 与 `studio.css`，修复弹窗首帧 `useAgentic` 竞态与源码查看器等待；
  - 本地历史 214 个分支已完整归档至 `docs/team/branch-archive.md` 并清理至 ≤ 20 个。
- **验证摘要（基线 `d752709`）**：`npm run check`（128 脚本、0 断链）通过，`npm run lint`（135 文件、108 基线警告、改动 0 警告）通过，`npm test` 140 项（128 通过 / 0 失败 / 12 环境跳过）。
