<p align="center">
  <img src="./public/hanser-icon.png" width="104" height="104" alt="HANSER" />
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

<p align="center"><strong>本地优先的多智能体软件工程编排与受控交付工作台。</strong></p>

<p align="center">
  <a href="#送审">送审</a> · <a href="#核心特色">核心特色</a> · <a href="#系统架构">系统架构</a> · <a href="#本机-cli">本机 CLI</a> · <a href="#api-服务">API 服务</a> · <a href="#快速启动">快速启动</a> · <a href="docs/GUIDE.md">使用手册</a>
</p>

## 送审

所有答辩与过程复核材料归档在 [`送审/`](送审/README.md) 目录，平台设计与接口文档一并列于下表供查阅：

| 类别 | 入口 | 说明 |
| --- | --- | --- |
| **预答辩 PPT** | [HANSER_软件工程答辩.pptx](送审/HANSER_软件工程答辩.pptx) · [PDF 在线看](送审/HANSER_软件工程答辩.pdf) | 26 页，备注栏已完整写入逐页答辩讲稿 |
| **产品宣传视频** | [HANSER_宣传视频.mp4](送审/HANSER_宣传视频.mp4) | 2 分钟 1080p，含配音与底部字幕 |
| **工程过程材料** | [送审导读](送审/README.md) · [跨栈 5 项目交付索引](送审/跨栈复杂项目交付索引.md) · [工程笔记](送审/HANSER-工程笔记.md) · [Git 历史索引](送审/HANSER-Git历史索引.md) · [分支与合并索引](送审/HANSER-分支与合并索引.md) | 7 周演进、跨栈交付运行与 SHA-256 索引、踩坑复盘与 1,825 个提交对象索引 |
| **设计与接口文档** | [文档总导航](docs/README.md) · [现状与能力边界](docs/STATUS.md) · [实现架构](docs/PROTOTYPE_DESIGN.md) · [接口说明](docs/API.md) · [协作约定](AGENTS.md) | 系统模块边界、接口契约、已验证与待验证清单 |

### 案例一：《霓虹街区：法外账本》（Unity 6 第三人称都市游戏，V1 → V2.3）

对同一份 Unity 6 工程连续完成 **5 个版本**的增量迭代：从 V1 的港湾骨架与复式总账，演进到 V2.3 的行人车流生态、分支合约「暗线追踪」、定向警方追捕、自适应战术小地图及旧存档兼容。

- **交付结果**：V2.3 最终候选通过 **142 项 Unity 自动化测试**（90 EditMode + 52 PlayMode，0 失败 0 跳过）、**4 席独立代码审查零阻塞**，并打出独立 Windows 可执行包通过首帧画面校验；较 V2.2 历时从 10h 55m 降至 3h 25m，模型调用从 114 次降至 61 次，宿主故障归零。
- **真实过程**：五版全程**未由人工修改候选游戏源码或放宽测试断言**；过程中包含多轮自动返工与断点续跑（并非单次零中断跑通），代表性返工证据可直接核对 [V1 首审拦截 15 阻塞原文](docs/showcase/V1/evidence/review-report-round1.md) 与 [V2.2 合约倒计时/车位返工记录](docs/showcase/V2.2/rework.json)（[图文摘要](docs/showcase/REPLAY.md#v22)）；终审席也如实记录了 AI 编写的 PlayMode 测试中 3 处步进/瞬移加速捷径（`BUG-R1-04..06`，[V2.3 需求与用例边界对照](docs/showcase/V2.3/evidence/cases.md)），尾随和脱战主要验证状态变化，连续驾驶体验仍需实机验证。

**[案例仓库（main）](https://github.com/Peanora/Neon-District-Outlaw-Ledger)** · [Release 版本页](https://github.com/Peanora/Neon-District-Outlaw-Ledger/releases) · [五版图文对照](docs/showcase/README.md) · [纯 Codex V2 复算证据](docs/showcase/codex-compare/README.md) · [V2.3 测试与用例对照](docs/showcase/V2.3/evidence/cases.md) · [V2.2 实机演示视频](docs/showcase/V2.2/README.md) · [13 个自动返工实例](docs/showcase/REPLAY.md) · [送审核对表](docs/showcase/REVIEW.md)

| V1 · 港湾起点（33 项测试通过） | V2.2 · 雨夜驾驶（113 项测试通过） | V2.3 · 暗线追踪与追捕（142 项测试通过） |
| --- | --- | --- |
| ![V1 港湾起点](docs/showcase/V1/scene.png) | ![V2.2 雨夜驾驶](docs/showcase/V2.2/scene.jpg) | ![V2.3 动态追捕与小地图](docs/showcase/V2.3/pursuit.png) |

| 版本 | 新增内容 | Unity 测试 | 历时 / 模型调用 | 审查与证据 |
| --- | --- | ---: | --- | --- |
| [V1](docs/showcase/V1/README.md) | 港湾街区骨架、接单驾驶与复式总账 | 33/33 | 7h 15m · 129 次 | 0 阻塞 · [证据](docs/showcase/V1/evidence/README.md) |
| [V2](docs/showcase/V2/README.md) | 黑市车库劫案、警戒路障与动态手续费 | 57/57 | 3h 44m · 68 次 | 0 阻塞 · [证据](docs/showcase/V2/evidence/README.md) |
| [V2.1](docs/showcase/V2.1/README.md) | 沿街建筑天际线、雨夜反光与黄昏天气切换 | 69/69 | 3h 43m · 66 次 | 0 阻塞 · [证据](docs/showcase/V2.1/evidence/README.md) |
| [V2.2](docs/showcase/V2.2/README.md) | 动作射击手感、驾驶镜头、车位修复与旧档复验 | 113/113 | 10h 55m · 114 次 | 0 阻塞 · [证据](docs/showcase/V2.2/evidence/README.md) |
| **[V2.3](docs/showcase/V2.3/README.md)** | **行人车流生态、暗线追踪、定向追捕与小地图** | **142/142** | **3h 25m · 61 次** | **1 轮 0 阻塞 · [证据](docs/showcase/V2.3/evidence/README.md)** |

### 案例二：跨栈复杂非游戏项目实测交付（Web / CLI / SPA / SDK / MCP）

除 3D 游戏外，HANSER 在 5 个真实跨栈非游戏复杂项目上均跑通全流程并产出通过干净目录冷启动复验、代码审查零阻塞的独立交付包（合计 **131 个文件 / 26,923 行代码**，对应答辩 PPT 第 25 页，完整运行编号、三类用量与 `delivery.zip` SHA-256 见 **[跨栈 5 项目交付索引](送审/跨栈复杂项目交付索引.md)**）：

| 编号 | 项目与技术栈 | 代码量（文件 / 行） | 独立验收结果 |
| --- | --- | ---: | --- |
| **P1** | 可审计多级审批工作流引擎（全栈 Web） | 48 / 6,483 | 单测 34/34 · HTTP 59/59 · Edge 6/6 · 0 阻塞 |
| **P2** | 脏数据账单清洗核销 CLI（TypeScript CLI） | 13 / 5,339 | 单测 43/43 · CLI 契约 20/20 · 0 阻塞 |
| **P3** | 离线排班与甘特图编辑器（离线重交互 SPA） | 37 / 5,783 | 单测 77/77 · HTTP 38/38 · Edge 26/26 + 对抗 6/6 · 0 阻塞 |
| **P4** | 多层促销与优惠券规则 SDK（TypeScript npm SDK） | 17 / 7,561 | 单测 35/35 · 装包消费契约 1/1 · 0 阻塞 |
| **P5** | 防重放鉴权 Webhook / MCP 服务（协议服务） | 16 / 1,757 | 单测 39/39 · HTTP 56/56 · 0 阻塞 |

## 核心特色

**需求与规格门禁**
- **三方圆桌与原文核验** — 需求清楚就直接进入开发；存在歧义或边界矛盾时，拉起产品、架构、测试三席交叉质询，自动检查原文冲突、否定条件和数值边界，锁定基线后再排期（[规格评审](docs/SPECIFICATION_MEETING.md)）。
- **可追溯基线指纹** — 需求原文、讨论纪要与基线指纹统一落盘，后续设计、编码与验收始终对照同一份版本，避免需求悄悄漂移。

**并行编码与自动排障**
- **Worktree 隔离与文件白名单** — 先冻结公共入口与模块接口，再给每张任务卡分配独立 `git worktree` 和允许修改的文件白名单；越界改动直接拦住，合并冲突时自动退回串行安全集成（[桌面工作流](docs/DESKTOP.md) · [分阶段并行](docs/STAGE_COORDINATION.md)）。
- **动态主管分页查证与定点返工** — 验收失败不推倒重来；主管按失败编号分页只读日志与对应源码，召回原责任卡定点修复，无实质测试进展自动熔断，支持检查点断点续跑（[动态主管](docs/DYNAMIC_SUPERVISOR_RUNTIME.md)）。

**独立验收与本地治理**
- **编码与四席审查隔离** — Web 交付打包成 ZIP 在干净空目录冷启复验（真实 HTTP、SQLite 重启与浏览器交互）；Unity / Godot 工程自动跑完测试、MCP 宿主检查、5 视角画面亮暗检测、四席独立审查与 Windows 独立包首帧校验（[交付架构](docs/UNIVERSAL_DELIVERY_ARCHITECTURE.md) · [审查降本](docs/REVIEW_COST_CONTROL.md)）。
- **本地 SQLite 台账与 5 席常驻班底** — 运行记录、审批票据、用量回执与交付哈希全部留在本地，可按角色自由混搭 37 款 CLI 与 20 组 API；桌面端同时内置 5 席常驻角色群聊协作与 `.hanser/bots/*.md` 记忆同步（[运行与版本](docs/PROJECT_SPACE.md)）。

## 系统架构

由本地确定性控制器统筹全局状态、权限与门禁，串联需求分析、设计与规划、多分支并行开发、阶段验收与最终交付五个闭环阶段：

<p align="center">
  <img src="./docs/readme/architecture-flow.png" width="960" alt="HANSER 全局调度与五阶段闭环架构图" />
</p>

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

需要 Git、Node.js 22.21+ 和 npm：

```powershell
git clone https://github.com/Peanora/HANSER.git
cd HANSER
npm ci
npm run desktop
```

- **网页版工作台**：运行 `npm start`，浏览器打开 [http://127.0.0.1:4317](http://127.0.0.1:4317)，点「填入示例」即可体验。
- **一分钟离线演示**（免模型密钥）：运行 `npm run demo`，演示需求规则变更如何联动验收场景。
- **质量与链接自检**：`npm run check` · `npm run lint` · `npm test` · `npm run postcheck`。

<details>
<summary>本地数据目录与旧版兼容说明</summary>

桌面端数据默认保存在 `%APPDATA%\HANSER Desktop`，网页端保存在仓库下的 `data/`（详见 [排障说明](docs/GUIDE.md#排查问题)）。桌面端优先读取 `HANSER_DESKTOP_HOME`，如未设置且新版目录为空，会自动兼容早期 `TASKFLOW_DESKTOP_HOME` / `%APPDATA%\Taskflow Desktop` 的历史记录（两套目录不会自动合并）。

</details>
