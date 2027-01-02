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

<p align="center"><strong>在本机组织多 Agent 开发，从一句需求到可复验的交付。</strong></p>

<p align="center">
  <a href="#送审">送审</a> · <a href="#产品宣传视频">宣传视频</a> · <a href="#平台特色与实机画面">平台特色</a> · <a href="#本机-cli">本机 CLI</a> · <a href="#api-服务">API 服务</a> · <a href="#快速启动">快速启动</a> · <a href="docs/GUIDE.md">使用手册</a>
</p>

## 送审

送审材料统一归档在 [`送审/`](送审/README.md) 目录，以下为预答辩演示、产品视频、案例项目库与工程过程复核入口。

| 类别 | 材料与链接 | 说明 |
| --- | --- | --- |
| **预答辩 PPT** | [HANSER_软件工程答辩.pptx](送审/HANSER_软件工程答辩.pptx) · [PDF 在线阅览](送审/HANSER_软件工程答辩.pdf) | 26 页原生可编辑，备注栏已完整写入逐页口语化讲稿 |
| **产品宣传视频** | [HANSER_宣传视频.mp4](送审/HANSER_宣传视频.mp4) | 2 分钟 1080p，含配音与底部字幕 |
| **工程过程材料** | [送审导读](送审/README.md) · [工程笔记](送审/HANSER-工程笔记.md) · [Git 历史索引](送审/HANSER-Git历史索引.md) · [分支与合并索引](送审/HANSER-分支与合并索引.md) | 2026-11-10 至 2027-01-02 五阶段演进、故障复盘与提交索引 |

### 案例一：《霓虹街区：法外账本》V1 → V2.3（Unity 6 第三人称都市游戏）

同一份 Unity 工程从 V1 的港湾合约与复式总账连续迭代到 V2.3 的城市动态生态、分支合约「暗线追踪」、定向警方追捕、自适应战术小地图与 V2.2 旧档兼容。五版均在隔离工作树中由 HANSER 自主编码并取得工程验收通过、4 席独立审查零阻塞与 Windows 独立包首帧渲染（全程未由人工改写候选游戏源码或人工放宽断言；V2.3 由 AI 编写的 PlayMode 测试中 3 处步进/瞬移加速捷径已由终审席如实记为非阻塞建议 `BUG-R1-04..06`），同时如实保留多轮自动返工、额度暂停或平台排障后检查点续跑的真实工程过程，而非单次零中断跑通。

**[案例仓库（Neon-District-Outlaw-Ledger / v2.3.0）](https://github.com/Peanora/Neon-District-Outlaw-Ledger/tree/v2.3.0)** · [V2.3 的 142 项 Unity 测试与证据](docs/showcase/V2.3/evidence/README.md) · [五版对照](docs/showcase/README.md) · [V2.2 实机演示视频](docs/showcase/V2.2/README.md) · [13 个自动返工实例](docs/showcase/REPLAY.md) · [送审核对表](docs/showcase/REVIEW.md)

| V1 · 港湾起点（33 项通过） | V2.2 · 雨夜驾驶（113 项通过） | V2.3 · 暗线追踪与动态追捕（142 项通过） |
| --- | --- | --- |
| ![V1 港湾起点](docs/showcase/V1/scene.png) | ![V2.2 雨夜驾驶](docs/showcase/V2.2/scene.jpg) | ![V2.3 动态追捕与战术小地图](docs/showcase/V2.3/pursuit.png) |

| 版本 | EditMode | PlayMode | MCP 宿主 | 归档历时 | 模型调用 | 独立审查 | 源码与证据 |
| --- | ---: | ---: | ---: | ---: | ---: | --- | --- |
| [V1](docs/showcase/V1/README.md) | 24/24 | 9/9 | 3/3 | 7 小时 15 分 | 129（未知 1） | 0 阻塞 | [`v1.0.0`](https://github.com/Peanora/Neon-District-Outlaw-Ledger/tree/v1.0.0) · [证据](docs/showcase/V1/evidence/README.md) |
| [V2](docs/showcase/V2/README.md) | 40/40 | 17/17 | 3/3 | 3 小时 44 分 | 68 | 0 阻塞 | [`v2.0.0`](https://github.com/Peanora/Neon-District-Outlaw-Ledger/tree/v2.0.0) · [证据](docs/showcase/V2/evidence/README.md) |
| [V2.1](docs/showcase/V2.1/README.md) | 51/51 | 18/18 | 3/3 | 3 小时 43 分 | 66 | 0 阻塞 | [`v2.1.0`](https://github.com/Peanora/Neon-District-Outlaw-Ledger/tree/v2.1.0) · [证据](docs/showcase/V2.1/evidence/README.md) |
| [V2.2](docs/showcase/V2.2/README.md) | 81/81 | 32/32 | 3/3 | 10 小时 55 分 | 114（未知 1） | 0 阻塞 | [`v2.2.0`](https://github.com/Peanora/Neon-District-Outlaw-Ledger/tree/v2.2.0) · [证据](docs/showcase/V2.2/evidence/README.md) |
| **[V2.3](docs/showcase/V2.3/README.md)** | **90/90** | **52/52** | **3/3** | **3 小时 25 分** | **61（未知 2）** | **1 轮 0 阻塞（6 建议）** | **[`v2.3.0`](https://github.com/Peanora/Neon-District-Outlaw-Ledger/tree/v2.3.0) · [证据](docs/showcase/V2.3/evidence/README.md)** |

### 案例二：《任务台账迭代工程》V1 → V2（零依赖离线复现）

按 2026-12-18 真实多轮增量实验重建的 Node.js 任务台账核心库：V1 实现建单、状态更新与条件筛选，V2 保持原查询接口兼容并新增带聚合统计的 `listWithMeta()`。无需模型密钥或第三方依赖，在 [`送审/task-ledger/`](送审/task-ledger/README.md) 下运行 `node demo.mjs` 与 `node --test tests/store.test.mjs` 即可复验 13 项跨版本回归测试。

## 产品宣传视频

<p align="center">
  <a href="./送审/HANSER_宣传视频.mp4">
    <img src="./docs/readme/hanser-film-poster.jpg" width="960" alt="HANSER 产品宣传视频封面 — 点击观看（02:00）" />
  </a>
</p>

<p align="center">
  点击封面观看 2 分钟产品宣传片（<a href="./送审/HANSER_宣传视频.mp4"><code>送审/HANSER_宣传视频.mp4</code></a>）：展示从一句需求到三方圆桌共识、多阶段 DAG / CPM 编排、隔离 Worktree 并行编码、四层独立验收与干净目录交付总览的完整研发流程。
</p>

## 平台特色与实机画面

- **从需求新建应用与三方规格圆桌**　按需求清晰度与实现难度解耦调度，有歧义时启动产品、架构、测试三席交叉质疑，自动核对原文冲突、否定句与数值边界，锁死基线后再开工。[规格评审](docs/SPECIFICATION_MEETING.md)
- **已有仓库多 Worktree 并行开发**　从指定提交创建独立工作树，按任务卡限定文件写入白名单并冻结跨模块契约，拦截越界修改，逐分支合入并核对提交范围。[桌面工作流](docs/DESKTOP.md)
- **动态主管分页查证与定点返工**　在「运行与版本」保留失败断言、测试脚本与候选提交快照；主管按故障归属召回原责任卡或拆卡补位，基于可比测试进展决定续跑或熔断，支持检查点断点续跑。[动态主管](docs/DYNAMIC_SUPERVISOR_RUNTIME.md)
- **独立验收与四席代码审查**　编码与验收/审查严格隔离。Web 流程导出源码 ZIP 后在干净目录冷启复验（HTTP + SQLite 重启持久化 + 真实 Edge 交互）；Unity / Godot 工程执行自动化测试、MCP 宿主检查、Visual QA 视觉验收、四席独立审查与 Windows 独立包首帧渲染检查。[交付流程](docs/UNIVERSAL_DELIVERY_ARCHITECTURE.md)
- **37 款本机 CLI 与 20 组 API 双轨混编**　可按研发角色（需求、架构、测试、编码、审查）或按步骤自由混用原生 CLI 与兼容 API，统一纳入本地 SQLite 台账与用量透明统计。[运行与版本](docs/PROJECT_SPACE.md)
- **5 席常驻 Bot 班底与本地记忆同步**　桌面端内置架构、后端、前端、独立测试、主管 5 席常驻角色，支持群聊协作室 `@mention` 讨论（默认仅记录发言，显式勾选才调用模型）及 SQLite ↔ `.hanser/bots/*.SOUL.md` / `*.MEMORY.md` 三路同步。

![HANSER 全局调度与五阶段闭环架构](docs/readme/architecture-flow.png)

### 工作台实机界面

| 三方需求圆桌与 Fail-Closed 原文核验 | 全流程任务编排 DAG 与《霓虹街区》V2.3 实机交付 |
| --- | --- |
| ![三方需求圆桌与原文核验](docs/readme/workbench-roundtable.png) | ![全流程任务编排 DAG 与 V2.3 实机交付](docs/readme/workbench-dag-unity.png) |
| **仓库自动化测试与 5 视角实机渲染视觉验收（Visual QA）** | **桌面端多 Agent 群聊协作室与 5 席常驻 SOUL / MEMORY** |
| ![测试报告与 Visual QA 视觉验收](docs/readme/workbench-visual-qa.png) | ![多 Agent 群聊协作室与常驻记忆](docs/readme/workbench-bots.png) |

## 本机 CLI

**7 款支持托管角色和交互终端**　安装并登录后，打开桌面端「本机 CLI → 重新检测 → 分配角色」，可混用不同 CLI 和 API 分别承担需求分析、工程设计、测试设计、编码和代码审查。

<p>
  <a href="https://github.com/openai/codex"><kbd><img src="./docs/icons/cli/codex-color.svg" width="16" height="16" valign="middle" alt="" /> Codex</kbd></a> &nbsp;
  <a href="https://code.claude.com/docs/en/overview"><kbd><img src="./docs/icons/cli/claude-color.svg" width="16" height="16" valign="middle" alt="" /> Claude Code</kbd></a> &nbsp;
  <a href="https://pi.dev/"><kbd><img src="./docs/icons/cli/pi.svg" width="16" height="16" valign="middle" alt="" /> Pi</kbd></a> &nbsp;
  <a href="https://opencode.ai/docs/cli/"><kbd><img src="./docs/icons/cli/opencode.svg" width="16" height="16" valign="middle" alt="" /> OpenCode</kbd></a> &nbsp;
  <a href="https://github.com/google-gemini/gemini-cli"><kbd><img src="./docs/icons/cli/gemini-color.svg" width="16" height="16" valign="middle" alt="" /> Gemini CLI</kbd></a> &nbsp;
  <a href="https://antigravity.google/docs/getting-started/?tab=cli"><kbd><img src="./docs/icons/cli/antigravity-color.svg" width="16" height="16" valign="middle" alt="" /> Antigravity</kbd></a> &nbsp;
  <a href="https://moonshotai.github.io/kimi-cli/en/reference/kimi-command.html"><kbd><img src="./docs/icons/cli/kimi-color.svg" width="16" height="16" valign="middle" alt="" /> Kimi Code CLI</kbd></a>
</p>

**30 款支持交互终端**　在项目目录中直接拉起交互会话，按工具自身权限运行（可能修改文件、联网或消耗额度）。点击徽章查看安装与使用说明。

<p>
  <a href="https://cursor.com/cli"><kbd><img src="./docs/icons/cli/cursor.svg" width="16" height="16" valign="middle" alt="" /> Cursor Agent</kbd></a> &nbsp;
  <a href="https://hermes-agent.nousresearch.com/docs/"><kbd><img src="./docs/icons/cli/hermesagent.svg" width="16" height="16" valign="middle" alt="" /> Hermes Agent</kbd></a> &nbsp;
  <a href="https://docs.github.com/en/copilot/how-tos/set-up/install-copilot-cli"><kbd><img src="./docs/icons/cli/githubcopilot.svg" width="16" height="16" valign="middle" alt="" /> GitHub Copilot</kbd></a> &nbsp;
  <a href="https://github.com/QwenLM/qwen-code"><kbd><img src="./docs/icons/cli/qwen-color.svg" width="16" height="16" valign="middle" alt="" /> Qwen Code</kbd></a> &nbsp;
  <a href="https://docs.factory.ai/cli/getting-started/quickstart"><kbd><img src="./docs/icons/cli/droid.png" width="16" height="16" valign="middle" alt="" /> Factory Droid</kbd></a> &nbsp;
  <a href="https://aider.chat/"><kbd><img src="./docs/icons/cli/aider.png" width="16" height="16" valign="middle" alt="" /> Aider</kbd></a> &nbsp;
  <a href="https://ampcode.com/manual#install"><kbd><img src="./docs/icons/cli/amp-color.svg" width="16" height="16" valign="middle" alt="" /> Amp</kbd></a> &nbsp;
  <a href="https://docs.cline.bot/cline-cli/overview"><kbd><img src="./docs/icons/cli/cline.svg" width="16" height="16" valign="middle" alt="" /> Cline</kbd></a> &nbsp;
  <a href="https://goose-docs.ai/docs/quickstart/"><kbd><img src="./docs/icons/cli/goose.svg" width="16" height="16" valign="middle" alt="" /> Goose</kbd></a> &nbsp;
  <a href="https://kiro.dev/docs/cli/"><kbd><img src="./docs/icons/cli/kiro-color.svg" width="16" height="16" valign="middle" alt="" /> Kiro CLI</kbd></a> &nbsp;
  <a href="https://docs.augmentcode.com/cli/overview"><kbd><img src="./docs/icons/cli/auggie.png" width="16" height="16" valign="middle" alt="" /> Auggie</kbd></a> &nbsp;
  <a href="https://github.com/autohandai/code-cli"><kbd><img src="./docs/icons/cli/autohand.png" width="16" height="16" valign="middle" alt="" /> Autohand Code</kbd></a> &nbsp;
  <a href="https://www.codebuddy.cn/cli/"><kbd><img src="./docs/icons/cli/codebuddy-color.svg" width="16" height="16" valign="middle" alt="" /> CodeBuddy</kbd></a> &nbsp;
  <a href="https://www.codebuff.com/docs/help/quick-start"><kbd><img src="./docs/icons/cli/codebuff.png" width="16" height="16" valign="middle" alt="" /> Codebuff</kbd></a> &nbsp;
  <a href="https://docs.continue.dev/cli/quickstart"><kbd><img src="./docs/icons/cli/continue.png" width="16" height="16" valign="middle" alt="" /> Continue</kbd></a> &nbsp;
  <a href="https://github.com/charmbracelet/crush"><kbd><img src="./docs/icons/cli/crush.png" width="16" height="16" valign="middle" alt="" /> Crush</kbd></a> &nbsp;
  <a href="https://docs.langchain.com/oss/deepagents/code/overview"><kbd><img src="./docs/icons/cli/deepagents.svg" width="16" height="16" valign="middle" alt="" /> Deep Agents Code</kbd></a> &nbsp;
  <a href="https://gptme.org/"><kbd><img src="./docs/icons/cli/gptme.png" width="16" height="16" valign="middle" alt="" /> gptme</kbd></a> &nbsp;
  <a href="https://junie.jetbrains.com/docs/junie-cli.html"><kbd><img src="./docs/icons/cli/junie-color.svg" width="16" height="16" valign="middle" alt="" /> Junie CLI</kbd></a> &nbsp;
  <a href="https://github.com/letta-ai/letta-code"><kbd><img src="./docs/icons/cli/letta.png" width="16" height="16" valign="middle" alt="" /> Letta Code</kbd></a> &nbsp;
  <a href="https://mini-swe-agent.com/latest/"><kbd><img src="./docs/icons/cli/mini-swe.png" width="16" height="16" valign="middle" alt="" /> mini-SWE-agent</kbd></a> &nbsp;
  <a href="https://github.com/mistralai/mistral-vibe"><kbd><img src="./docs/icons/cli/mistral-color.svg" width="16" height="16" valign="middle" alt="" /> Mistral Vibe</kbd></a> &nbsp;
  <a href="https://github.com/HKUDS/nanobot"><kbd><img src="./docs/icons/cli/nanobot.jpg" width="16" height="16" valign="middle" alt="" /> nanobot</kbd></a> &nbsp;
  <a href="https://omp.sh"><kbd><img src="./docs/icons/cli/oh-my-pi.svg" width="16" height="16" valign="middle" alt="" /> oh-my-pi</kbd></a> &nbsp;
  <a href="https://github.com/openinterpreter/openinterpreter"><kbd><img src="./docs/icons/cli/open-interpreter.svg" width="16" height="16" valign="middle" alt="" /> Open Interpreter</kbd></a> &nbsp;
  <a href="https://docs.openclaw.ai/cli/tui"><kbd><img src="./docs/icons/cli/openclaw-color.svg" width="16" height="16" valign="middle" alt="" /> OpenClaw</kbd></a> &nbsp;
  <a href="https://docs.qoder.com/cli/quickstart"><kbd><img src="./docs/icons/cli/qoder-color.svg" width="16" height="16" valign="middle" alt="" /> Qoder CLI</kbd></a> &nbsp;
  <a href="https://support.atlassian.com/rovo/docs/install-and-run-rovo-dev-cli-on-your-device/"><kbd><img src="./docs/icons/cli/rovo.png" width="16" height="16" valign="middle" alt="" /> Rovo Dev</kbd></a> &nbsp;
  <a href="https://kilo.ai/docs/cli"><kbd><img src="./docs/icons/cli/kilocode.svg" width="16" height="16" valign="middle" alt="" /> Kilo Code</kbd></a> &nbsp;
  <a href="https://www.trae.cn/download?product_type=cli"><kbd><img src="./docs/icons/cli/trae-color.svg" width="16" height="16" valign="middle" alt="" /> TRAE CLI</kbd></a>
</p>

[全部启动命令与路径配置](docs/DESKTOP.md#本机-cli) · [托管与原生执行方式](docs/GUIDE.md#模型与-cli) · [图标来源](https://github.com/lobehub/lobe-icons)与[许可](docs/icons/cli/LICENSE)

## API 服务

在 [API 服务](http://127.0.0.1:4317/api-settings.html) 选择预设，核对地址和模型 ID，填写所需凭据，保存后前往 [Agent 角色](http://127.0.0.1:4317/agent-settings.html) 分配。连通测试会发出一次可能计费的短请求。

**云端模型**

<p>
  <a href="https://platform.openai.com/docs"><kbd><img src="./docs/icons/api/openai.svg" width="16" height="16" valign="middle" alt="" /> OpenAI GPT</kbd></a> &nbsp;
  <a href="https://ai.google.dev/gemini-api/docs"><kbd><img src="./docs/icons/cli/gemini-color.svg" width="16" height="16" valign="middle" alt="" /> Google Gemini</kbd></a> &nbsp;
  <a href="https://docs.anthropic.com/"><kbd><img src="./docs/icons/cli/claude-color.svg" width="16" height="16" valign="middle" alt="" /> Anthropic Claude</kbd></a> &nbsp;
  <a href="https://api-docs.deepseek.com/"><kbd><img src="./docs/icons/api/deepseek-color.svg" width="16" height="16" valign="middle" alt="" /> DeepSeek</kbd></a> &nbsp;
  <a href="https://open.bigmodel.cn/dev/api"><kbd><img src="./docs/icons/api/zhipu-color.svg" width="16" height="16" valign="middle" alt="" /> 智谱 GLM</kbd></a> &nbsp;
  <a href="https://help.aliyun.com/zh/model-studio/"><kbd><img src="./docs/icons/api/qwen-color.svg" width="16" height="16" valign="middle" alt="" /> 通义千问 Qwen</kbd></a> &nbsp;
  <a href="https://platform.moonshot.cn/docs"><kbd><img src="./docs/icons/cli/kimi-color.svg" width="16" height="16" valign="middle" alt="" /> Moonshot Kimi</kbd></a> &nbsp;
  <a href="https://platform.minimax.io/docs"><kbd><img src="./docs/icons/api/minimax-color.svg" width="16" height="16" valign="middle" alt="" /> MiniMax 国际</kbd></a> &nbsp;
  <a href="https://docs.mistral.ai/"><kbd><img src="./docs/icons/api/mistral-color.svg" width="16" height="16" valign="middle" alt="" /> Mistral</kbd></a> &nbsp;
  <a href="https://docs.x.ai/"><kbd><img src="./docs/icons/api/grok.svg" width="16" height="16" valign="middle" alt="" /> xAI Grok</kbd></a> &nbsp;
  <a href="https://docs.cohere.com/"><kbd><img src="./docs/icons/api/cohere-color.svg" width="16" height="16" valign="middle" alt="" /> Cohere</kbd></a>
</p>

**推理平台**

<p>
  <a href="https://openrouter.ai/docs"><kbd><img src="./docs/icons/api/openrouter-color.svg" width="16" height="16" valign="middle" alt="" /> OpenRouter</kbd></a> &nbsp;
  <a href="https://docs.siliconflow.cn/"><kbd><img src="./docs/icons/api/siliconcloud-color.svg" width="16" height="16" valign="middle" alt="" /> 硅基流动</kbd></a> &nbsp;
  <a href="https://cloud.baidu.com/doc/WENXINWORKSHOP/"><kbd><img src="./docs/icons/api/baiducloud-color.svg" width="16" height="16" valign="middle" alt="" /> 百度千帆</kbd></a> &nbsp;
  <a href="https://console.groq.com/docs"><kbd><img src="./docs/icons/api/groq.svg" width="16" height="16" valign="middle" alt="" /> Groq</kbd></a> &nbsp;
  <a href="https://docs.together.ai/"><kbd><img src="./docs/icons/api/together-color.svg" width="16" height="16" valign="middle" alt="" /> Together AI</kbd></a> &nbsp;
  <a href="https://docs.fireworks.ai/"><kbd><img src="./docs/icons/api/fireworks-color.svg" width="16" height="16" valign="middle" alt="" /> Fireworks AI</kbd></a>
</p>

**本机推理**

<p>
  <a href="https://ollama.com/"><kbd><img src="./docs/icons/api/ollama.svg" width="16" height="16" valign="middle" alt="" /> Ollama</kbd></a> &nbsp;
  <a href="https://lmstudio.ai/docs"><kbd><img src="./docs/icons/api/lmstudio.svg" width="16" height="16" valign="middle" alt="" /> LM Studio</kbd></a> &nbsp;
  <a href="https://docs.vllm.ai/"><kbd><img src="./docs/icons/api/vllm-color.svg" width="16" height="16" valign="middle" alt="" /> vLLM</kbd></a>
</p>

也可以填写其他兼容 OpenAI Chat Completions 的基础地址，省略 `/chat/completions`。模型与工具调用能力以服务实际支持为准。[配置说明](docs/GUIDE.md#使用-api) · [预设地址](frontend/settings/presets.ts)

## 快速启动

Windows 上准备 Git、Node.js 22.21.0 或更高版本和 npm。首次安装需要联网。

```powershell
git clone https://github.com/Peanora/HANSER.git
cd HANSER
npm ci
npm run desktop
```

桌面端可直接打开目录、拖入文件或选择「软件开发」。使用网页版时，在仓库根目录运行 `npm start`，打开 [本地工作台](http://127.0.0.1:4317)，点击「填入示例」。

两个入口默认分别保存会话。桌面端使用 `%APPDATA%\HANSER Desktop`，网页端使用仓库下的 `data/`。[数据目录与排障](docs/GUIDE.md#排查问题)

桌面端优先使用 `HANSER_DESKTOP_HOME`，其次使用旧变量 `TASKFLOW_DESKTOP_HOME`。两者均未设置且新版目录没有 `desktop.json` 和项目记录时，如旧目录 `%APPDATA%\Taskflow Desktop` 有历史，会继续使用该目录。已有的 `hanser.sqlite` 优先，仅有 `taskflow.sqlite` 时沿用旧台账。两套记录不会自动合并。

### 一分钟离线演示与本地校验

在仓库根目录运行 `npm run demo`。脚本会在内存中修改[期刊投稿示例](examples/periodical.srs.json)，显示回执规则影响的场景，无需模型密钥。

```diff
- 生成回执  提交初稿
+ 生成回执  提交初稿 / 提交修改稿
```

复核平台代码与文档时，可在仓库根目录执行 `npm run check`、`npm run lint`、`npm test` 和 `npm run postcheck`。

## 开发文档

[文档导航](docs/README.md) · [项目状态](docs/STATUS.md) · [实现架构](docs/PROTOTYPE_DESIGN.md) · [接口](docs/API.md) · [协作约定](AGENTS.md) · [送审导读](送审/README.md)
