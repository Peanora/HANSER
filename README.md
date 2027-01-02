<p align="center">
  <img src="./public/hanser-icon.png" width="112" height="112" alt="HANSER" />
</p>

<h1 align="center">HANSER</h1>

<p align="center"><sub>Harness for Agent-Native Software Engineering &amp; Release</sub></p>

<p align="center">
  <img src="https://img.shields.io/badge/Windows%20%7C%20macOS-0078D4?style=flat-square" alt="Windows | macOS" />
  <img src="https://img.shields.io/badge/Node-%3E%3D22.21-339933?style=flat-square" alt="Node.js 22.21+" />
  <img src="https://img.shields.io/badge/Electron-47848F?style=flat-square" alt="Electron" />
  <img src="https://img.shields.io/badge/Architecture-Local--First-111111?style=flat-square" alt="Local-First" />
  <a href="#本机-cli"><img src="https://img.shields.io/badge/CLI-37-635BFF?style=flat-square" alt="37 款 CLI" /></a>
  <a href="#api-服务"><img src="https://img.shields.io/badge/API-20-E97722?style=flat-square" alt="20 个 API 预设" /></a>
</p>

<h3 align="center">在本机组织多 Agent 软件工程：从一句需求到可独立复验的源码与成品交付。</h3>

<p align="center">
  接入你自己的本机原生 CLI（Codex、Claude Code、Antigravity、Gemini CLI 等）与 20 组云端/本地 API。通过三方需求圆桌、动态主管调度、隔离 <code>git worktree</code> 并行编码、四席独立审查与真实环境验收，把“生成代码”推进为“有据可查、可复验的工程交付”。
</p>

<p align="center">
  <a href="#送审"><strong>送审</strong></a> &middot;
  <a href="#产品宣传视频">宣传视频</a> &middot;
  <a href="#核心能力">核心能力</a> &middot;
  <a href="#工作台实机画面">实机画面</a> &middot;
  <a href="#案例五版连续演进">案例演进</a> &middot;
  <a href="#本机-cli">本机 CLI</a> &middot;
  <a href="#api-服务">API 服务</a> &middot;
  <a href="#快速启动">快速启动</a> &middot;
  <a href="#开发文档">开发文档</a>
</p>

---

## 送审

本章节汇总《软件工程与项目实践》课程团队项目（第 1 组 · **HANSER**）的全部送审核心材料，所有答辩与辅助文件均位于本仓库 [`./送审/`](./送审/) 目录下（详见 [送审目录导读](./送审/README.md)）。

### 1. 预答辩 PPT 与产品宣传视频

- **预答辩 PPT（26 页，备注栏已完整内嵌逐页口语化讲稿）**：[`./送审/HANSER_软件工程答辩.pptx`](./送审/HANSER_软件工程答辩.pptx)（在线阅读 PDF 版：[`./送审/HANSER_软件工程答辩.pdf`](./送审/HANSER_软件工程答辩.pdf)）
- **产品宣传视频（02:00，1080p，带底部简明字幕）**：[`./送审/HANSER_宣传视频.mp4`](./送审/HANSER_宣传视频.mp4)

### 2. 案例项目短介及库链接

1. **《霓虹街区：法外账本》（Unity 6 第三人称都市游戏 · V1 → V2.3 五版连续演进案例）**
   - **项目短介**：同一份 Unity 6 3D 工程从 V1 的港湾合约与复式总账起步，连续 5 轮在隔离 `git worktree` 中由 HANSER 自主完成规划、并发编码、自动返工与受控验收，一路演进至 V2.3 的城市动态生态（行人受惊避障与社会车流）、多阶段分支合约「暗线追踪」、警车定向追捕与三途径脱战、步行/驾驶自适应战术小地图及 V2.2 旧档兼容。最终 V2.3 候选通过 **142/142 项 Unity 自动化测试**（EditMode 90/90 + PlayMode 52/52，0 失败 0 跳过）、**3/3 MCP 宿主检查**、**4 席独立审查零阻塞**与 **Windows x64 独立包首帧渲染**（较 V2.2 归档历时从 10h55m 降至 3h25m，模型调用从 114 次降至 61 次，宿主故障归零）。
   - **真实过程口径**：五版全程**未由人工手写修改候选游戏源码或人工放宽测试断言**；同时如实保留多轮自动返工（V2.3 含 11 轮自动修复、24 张封账任务卡）、额度暂停或平台排障后的受控检查点续跑（非单次零中断跑通），以及 V2.3 终审席如实指出的 3 处 AI 编写 PlayMode 测试步进/瞬移加速捷径（非阻塞建议 `BUG-R1-04..06`）。
   - **案例项目仓库链接**：[`https://github.com/Peanora/Neon-District-Outlaw-Ledger`](https://github.com/Peanora/Neon-District-Outlaw-Ledger)（V2.3 正式快照：[`v2.3.0`](https://github.com/Peanora/Neon-District-Outlaw-Ledger/tree/v2.3.0) · [V1 → V2.3 源码对比](https://github.com/Peanora/Neon-District-Outlaw-Ledger/compare/v1.0.0...v2.3.0)）
   - **实机与证据直达**：[五版演进对照](docs/showcase/README.md) · [V2.3 的 142 项测试与发布回执](docs/showcase/V2.3/evidence/README.md) · [V2.2 实机战斗（14.5s）](https://github.com/Peanora/Neon-District-Outlaw-Ledger/releases/download/v2.2.0/V2.2-combat.mp4) · [V2.2 驾驶交易（21.4s）](https://github.com/Peanora/Neon-District-Outlaw-Ledger/releases/download/v2.2.0/V2.2-driving.mp4) · [13 个自动返工实例](docs/showcase/REPLAY.md) · [送审核对表与 SHA-256 校验](docs/showcase/REVIEW.md)
2. **《任务台账迭代复现工程（V1 → V2）》（零依赖离线可复验案例）**
   - **项目短介**：按 2026-12-18 真实多轮增量实验重建的 Node.js 任务台账核心库（V1 基础建单与筛选 → V2 兼容原接口并新增聚合统计 `listWithMeta()`），无需模型密钥与第三方依赖，本机 10 秒运行 `node demo.mjs` 与 `node --test tests/store.test.mjs` 即可复验 13 项跨版本兼容回归测试。
   - **复现工程链接**：[`./送审/task-ledger/`](./送审/task-ledger/README.md)（[仓内同步镜像](docs/engineering/task-ledger/README.md)）

### 3. 各辅助材料链接

- **送审目录导读**：[`./送审/README.md`](./送审/README.md)
- **HANSER 工程笔记（11.10–01.02 五阶段演进、故障复盘与送审体检）**：[`./送审/HANSER-工程笔记.md`](./送审/HANSER-工程笔记.md)（[正文镜像](docs/engineering/HANSER-工程笔记.md)）
- **Git 历史索引与分支合并索引（1,825 个提交对象）**：[`./送审/HANSER-Git历史索引.md`](./送审/HANSER-Git历史索引.md) · [`./送审/HANSER-分支与合并索引.md`](./送审/HANSER-分支与合并索引.md)
- **自动返工交互式回放**：[13 个自动返工实例](docs/showcase/REPLAY.md) · [离线 HTML 回放页](docs/showcase/replay.html)（下载后浏览器打开）
- **项目现状、团队分工与质量核对**：[一眼看懂现状与待验证项](docs/STATUS.md) · [团队分工与验收方案](docs/team/team_division_plan.md) · [集成测试报告](docs/team/integration-test-report.md) · [模块 E 验收核对（36/36）](docs/team/e-acceptance-check.md) · [团队贡献分配表](./送审/贡献分配表.csv)

---

## 产品宣传视频

<p align="center">
  <a href="./送审/HANSER_宣传视频.mp4">
    <img src="./docs/readme/hanser-film-poster.jpg" width="960" alt="HANSER 产品宣传视频封面 — 点击观看（02:00）" />
  </a>
</p>

<p align="center">
  点击封面观看 2 分钟产品宣传片（<a href="./送审/HANSER_宣传视频.mp4"><code>送审/HANSER_宣传视频.mp4</code></a>）：展示从一句需求出发，经三方圆桌共识、多阶段 DAG 与 CPM 关键路径编排、隔离 Worktree 并行编码，到四层独立验收与干净目录交付总览的全流程设计理念（下方「工作台实机画面」与「案例五版连续演进」均取自真实运行界面与 Unity 6 实机交付）。
</p>

---

## 核心能力

<p align="center">
  <img src="./docs/readme/architecture-flow.png" width="960" alt="HANSER 全局调度与五阶段软件工程闭环架构图" />
</p>

<table>
<tr>
<td width="50%" valign="top">

### 三方规格圆桌与 Fail-Closed 原文核验

需求进入编码前，按**需求清晰度**与**实现难度**解耦调度：存在歧义时启动产品、架构、测试三方圆桌交叉质疑，逐条核对原文冲突、否定句与数值边界，锁死需求基线后再进入设计与排期。

[规格评审机制 →](docs/SPECIFICATION_MEETING.md)

</td>
<td width="50%" valign="top">

### 动态主管与多轮定点返工

动态主管（Director）与主路由（Router）实时跟踪各分支进展：遇失败时分页查证故障断言与源码快照，按文件归属定向召回原责任卡或拆卡补位，基于可比测试进展决定续跑或熔断，支持检查点断点续跑。

[动态主管运行时 →](docs/DYNAMIC_SUPERVISOR_RUNTIME.md)

</td>
</tr>
<tr>
<td width="50%" valign="top">

### 隔离 Worktree 并行与写入白名单

每个开发任务运行在独立 `git worktree` 中，严格限定单卡允许修改的文件白名单并冻结跨模块公共契约；未授权越界写入直接拦截，逐分支合入并复核依赖补位，保护平台源码与独立测试脚本不被篡改。

[分阶段并行协作 →](docs/STAGE_COORDINATION.md)

</td>
<td width="50%" valign="top">

### 独立验收、四席代码审查与干净目录复验

编码与测试/审查角色严格隔离：默认 Web 流程导出源码 ZIP 后在**干净临时目录**冷启复验（HTTP + SQLite 重启持久化 + 真实 Edge 交互）；Unity / Godot 工程执行自动化测试、MCP 宿主检查、Visual QA 视觉验收、四席独立审查与 Windows 独立包首帧渲染检查。

[通用交付与验收架构 →](docs/UNIVERSAL_DELIVERY_ARCHITECTURE.md)

</td>
</tr>
<tr>
<td width="50%" valign="top">

### 本机原生 CLI 与 20 组 API 双轨混编

同时支持 **7 款托管 CLI + 30 款交互终端** 与 **20 个云端/推理平台/本机 API 预设**。可按研发角色（需求、架构、测试、编码、审查）或按工作流步骤自由混用不同模型，原生会话与托管执行统一纳入台账审计与用量透明统计。

[桌面工作流与按步骤配置 →](docs/DESKTOP.md)

</td>
<td width="50%" valign="top">

### 常驻 Bot 班底与本地 SQLite 台账

桌面端提供 5 席常驻项目班底（架构、后端、前端、独立测试、主管），支持群聊协作室 `@mention` 讨论与 SQLite ↔ `.hanser/bots/*.SOUL.md` / `*.MEMORY.md` 三路同步；所有运行记录、审批票据、审查报告与交付哈希均留在本地，可随时追溯复核。

[运行与版本空间 →](docs/PROJECT_SPACE.md)

</td>
</tr>
</table>

---

## 工作台实机画面

以下截图均取自 HANSER Electron 桌面端与 Studio 工作台在真实工程（含《霓虹街区》）上的实机界面：

<table>
<tr>
<td width="50%" valign="top">
  <img src="./docs/readme/workbench-roundtable.png" alt="三方需求圆桌会议与 Fail-Closed 原文证据核验" />
  <br />
  <strong>三方需求圆桌与 Fail-Closed 原文核验</strong> — 产品、架构、测试三席并行提案与 21 条交叉质疑，右侧自动执行原文冲突检测与基线指纹锁定。
</td>
<td width="50%" valign="top">
  <img src="./docs/readme/workbench-dag-unity.png" alt="全流程任务编排 DAG 与《霓虹街区》V2.3 实机交付" />
  <br />
  <strong>全流程任务编排 DAG 与实机交付</strong> — 可视化展示多阶段并行任务、关键路径与依赖关系，串联需求、隔离编码、返工收敛到 Unity V2.3 142/142 实机交付。
</td>
</tr>
<tr>
<td width="50%" valign="top">
  <img src="./docs/readme/workbench-visual-qa.png" alt="独立测试报告与实机渲染视觉验收（Visual QA）" />
  <br />
  <strong>仓库测试报告与实机渲染视觉验收</strong> — 同提交展示自动化测试明细与多视角实机画面亮度/标准差视觉检查，跳过与未执行项如实显露、绝不伪装通过。
</td>
<td width="50%" valign="top">
  <img src="./docs/readme/workbench-bots.png" alt="桌面端多 Agent 群聊协作室与 5 席常驻 SOUL / MEMORY" />
  <br />
  <strong>多 Agent 群聊协作室与常驻记忆</strong> — 5 席常驻角色按需 `@mention` 接力讨论，默认仅记录发言、显式勾选才调用模型，并支持 Markdown 记忆三路同步。
</td>
</tr>
</table>

---

## 案例五版连续演进

以 [《霓虹街区：法外账本》](docs/showcase/README.md) 为例，同一份 Unity 6 工程经 HANSER 连续迭代五版，从基础港湾骨架演进为包含动态市民车流生态、分支合约、定向追捕与战术小地图的完整 3D 都市可玩版本：

<table>
<tr>
<td width="33%" valign="top">
  <img src="./docs/showcase/V1/scene.png" alt="V1 港湾起点" />
  <br />
  <strong>V1 · 港湾骨架与复式总账</strong><br />
  EditMode 24/24 · PlayMode 9/9 · 4 席审查 0 阻塞
</td>
<td width="33%" valign="top">
  <img src="./docs/showcase/V2/scene.png" alt="V2 黑市劫案与警戒路障" />
  <br />
  <strong>V2 · 黑市劫案与警戒路障</strong><br />
  EditMode 40/40 · PlayMode 17/17 · 4 席审查 0 阻塞
</td>
<td width="33%" valign="top">
  <img src="./docs/showcase/V2.1/scene.png" alt="V2.1 霓虹雨夜街区与天际线" />
  <br />
  <strong>V2.1 · 夜间街区与双天气光照</strong><br />
  EditMode 51/51 · PlayMode 18/18 · 4 席审查 0 阻塞
</td>
</tr>
<tr>
<td width="33%" valign="top">
  <img src="./docs/showcase/V2.2/scene.jpg" alt="V2.2 雨夜驾驶与动作手感" />
  <br />
  <strong>V2.2 · 步态驾驶与旧档复验</strong><br />
  EditMode 81/81 · PlayMode 32/32 · 含实机演示视频
</td>
<td width="33%" valign="top">
  <img src="./docs/showcase/V2.3/scene.png" alt="V2.3 暗线追踪与街道动态生态" />
  <br />
  <strong>V2.3 · 暗线追踪与城市生态</strong><br />
  EditMode 90/90 · PlayMode 52/52 · 1 轮审查即过
</td>
<td width="33%" valign="top">
  <img src="./docs/showcase/V2.3/pursuit.png" alt="V2.3 定向警方追捕与自适应战术小地图" />
  <br />
  <strong>V2.3 · 定向追捕与战术小地图</strong><br />
  宿主故障 0 次 · Windows 独立包首帧渲染通过
</td>
</tr>
</table>

| 版本 | EditMode | PlayMode | MCP 宿主 | 归档历时 | 模型调用 | 独立审查 | 核验入口 |
| --- | ---: | ---: | ---: | ---: | ---: | --- | --- |
| [V1](docs/showcase/V1/README.md) | 24/24 | 9/9 | 3/3 | 7 小时 15 分 | 129（未知 1） | 0 阻塞 | [证据](docs/showcase/V1/evidence/README.md) · [`v1.0.0`](https://github.com/Peanora/Neon-District-Outlaw-Ledger/tree/v1.0.0) |
| [V2](docs/showcase/V2/README.md) | 40/40 | 17/17 | 3/3 | 3 小时 44 分 | 68 | 0 阻塞 | [证据](docs/showcase/V2/evidence/README.md) · [`v2.0.0`](https://github.com/Peanora/Neon-District-Outlaw-Ledger/tree/v2.0.0) |
| [V2.1](docs/showcase/V2.1/README.md) | 51/51 | 18/18 | 3/3 | 3 小时 43 分 | 66 | 0 阻塞 | [证据](docs/showcase/V2.1/evidence/README.md) · [`v2.1.0`](https://github.com/Peanora/Neon-District-Outlaw-Ledger/tree/v2.1.0) |
| [V2.2](docs/showcase/V2.2/README.md) | 81/81 | 32/32 | 3/3 | 10 小时 55 分 | 114（未知 1） | 0 阻塞 | [证据](docs/showcase/V2.2/evidence/README.md) · [`v2.2.0`](https://github.com/Peanora/Neon-District-Outlaw-Ledger/tree/v2.2.0) |
| **[V2.3](docs/showcase/V2.3/README.md)** | **90/90** | **52/52** | **3/3** | **3 小时 25 分** | **61（未知 2）** | **1 轮 0 阻塞（6 建议）** | **[证据](docs/showcase/V2.3/evidence/README.md) · [`v2.3.0`](https://github.com/Peanora/Neon-District-Outlaw-Ledger/tree/v2.3.0)** |

> 完整哈希校验命令与过程边界说明见 [《霓虹街区》送审核对表](docs/showcase/REVIEW.md) 与 [五版对照总览](docs/showcase/README.md)。

---

## 本机 CLI

**7 款支持托管角色与原生执行**　点击图标或名称查看官方安装说明。

<p>
  <a href="https://github.com/openai/codex"><kbd><img src="./docs/icons/cli/codex-color.svg" width="16" height="16" valign="middle" alt="" /> Codex</kbd></a> &nbsp;
  <a href="https://code.claude.com/docs/en/overview"><kbd><img src="./docs/icons/cli/claude-color.svg" width="16" height="16" valign="middle" alt="" /> Claude Code</kbd></a> &nbsp;
  <a href="https://pi.dev/"><kbd><img src="./docs/icons/cli/pi.svg" width="16" height="16" valign="middle" alt="" /> Pi</kbd></a> &nbsp;
  <a href="https://opencode.ai/docs/cli/"><kbd><img src="./docs/icons/cli/opencode.svg" width="16" height="16" valign="middle" alt="" /> OpenCode</kbd></a> &nbsp;
  <a href="https://github.com/google-gemini/gemini-cli"><kbd><img src="./docs/icons/cli/gemini-color.svg" width="16" height="16" valign="middle" alt="" /> Gemini CLI</kbd></a> &nbsp;
  <a href="https://antigravity.google/docs/getting-started/?tab=cli"><kbd><img src="./docs/icons/cli/antigravity-color.svg" width="16" height="16" valign="middle" alt="" /> Antigravity</kbd></a> &nbsp;
  <a href="https://moonshotai.github.io/kimi-cli/en/reference/kimi-command.html"><kbd><img src="./docs/icons/cli/kimi-color.svg" width="16" height="16" valign="middle" alt="" /> Kimi Code CLI</kbd></a>
</p>

安装并登录后，打开桌面端「本机 CLI → 重新检测 → 分配角色」。可以混用不同 CLI 与 API，分别承担需求分析、工程设计、测试设计、编码和代码审查。

**另有 30 款支持交互终端**，包括 Cursor Agent、GitHub Copilot、Qwen Code、Hermes Agent、OpenClaw 和 TRAE CLI。终端按工具自身权限直接操作所选目录，可能修改文件、联网或消耗额度。

<p align="center">
  <img src="./docs/readme/workbench-cli-api.png" width="880" alt="HANSER Electron 桌面端本机 CLI 自动发现与 20 个 API 预设配置界面" />
</p>

[全部启动命令与路径配置](docs/DESKTOP.md#本机-cli) · [托管与原生执行方式](docs/GUIDE.md#模型与-cli) · [图标来源](https://github.com/lobehub/lobe-icons)与[许可](docs/icons/cli/LICENSE)

---

## API 服务

在 [API 服务](http://127.0.0.1:4317/api-settings.html) 选择预设，核对地址和模型 ID，填写所需凭据，保存后前往 [Agent 角色](http://127.0.0.1:4317/agent-settings.html) 分配。连通测试会发出一次可能计费的短请求。

- **云端模型**　OpenAI GPT、Google Gemini、Anthropic Claude、DeepSeek、智谱 GLM、通义千问、Moonshot Kimi、MiniMax 国际、Mistral、xAI Grok、Cohere
- **推理平台**　OpenRouter、硅基流动、百度千帆、Groq、Together AI、Fireworks AI
- **本机推理**　Ollama、LM Studio、vLLM

也支持填写其他兼容 OpenAI Chat Completions 的基础地址（省略 `/chat/completions`）。模型与工具调用能力以服务实际支持为准。[配置说明](docs/GUIDE.md#使用-api) · [预设清单](frontend/settings/presets.ts)

---

## 快速启动

准备 Git、Node.js 22.21.0 或更高版本与 npm（首次安装需联网，支持 Windows 主平台及 macOS 兼容运行）。

```powershell
git clone https://github.com/Peanora/HANSER.git
cd HANSER
npm ci
npm run desktop
```

- **桌面端**：可直接打开目录、拖入需求文档或选择「软件开发」。
- **网页工作台**：在仓库根目录运行 `npm start`，打开 [本地工作台](http://127.0.0.1:4317)，点击「填入示例」体验。

### 一分钟离线演示（无需模型密钥）

在仓库根目录运行 `npm run demo`。脚本会在内存中修改[期刊投稿示例](examples/periodical.srs.json)，实时演示业务规则变更对验收场景的影响：

```diff
- 生成回执  提交初稿
+ 生成回执  提交初稿 / 提交修改稿
```

### 常用质量门禁与校验命令

```powershell
npm run check      # TypeScript 前后端类型检查 + 语法校验
npm run lint       # ESLint 代码规范检查
npm test           # 全量分层自动化回归测试
npm run postcheck  # 全仓 Markdown 本地链接与路径卫生校验
```

<details>
<summary>数据目录与旧版本环境变量兼容说明</summary>

桌面端与网页端默认分别保存会话：桌面端使用 `%APPDATA%\HANSER Desktop`，网页端使用仓库下的 `data/`。[数据目录与排障](docs/GUIDE.md#排查问题)

桌面端优先使用 `HANSER_DESKTOP_HOME`，其次使用旧变量 `TASKFLOW_DESKTOP_HOME`。两者均未设置且新版目录没有 `desktop.json` 和项目记录时，如旧目录 `%APPDATA%\Taskflow Desktop` 有历史，会继续使用该目录。已有的 `hanser.sqlite` 优先，仅有 `taskflow.sqlite` 时沿用旧台账。两套记录不会自动合并。

</details>

---

## 开发文档

- **评审与现状**：[送审目录导读](./送审/README.md) · [项目状态与能力边界](docs/STATUS.md) · [工程笔记](./送审/HANSER-工程笔记.md) · [团队分工与验收](docs/team/team_division_plan.md)
- **使用手册**：[快速上手指南](docs/GUIDE.md) · [桌面端指南](docs/DESKTOP.md) · [通用会话](docs/UNIFIED_AGENT.md) · [运行与版本](docs/PROJECT_SPACE.md)
- **架构与契约**：[文档总导航](docs/README.md) · [实现架构](docs/PROTOTYPE_DESIGN.md) · [接口说明](docs/API.md) · [协作约定](AGENTS.md) · [更新日志](CHANGELOG.md)
