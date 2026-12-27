<h1 align="center">HANSER</h1>

<p align="center">
  <strong>从需求到交付的本地多 Agent 开发工作台</strong>
</p>

<p align="center">
  <a href="#本机-cli"><kbd>37 款 CLI</kbd></a>
  <a href="#api-服务"><kbd>20 个 API 预设</kbd></a>
  <a href="#从需求到交付"><kbd>5 个研发角色</kbd></a>
  <a href="docs/showcase/README.md"><kbd>Unity 四版实测</kbd></a>
</p>

你可以从一句话新建应用，也可以打开已有 Git 仓库继续修改。HANSER 把需求、任务、候选提交、测试结果和交付包放在同一次运行中，方便回答三个问题——改了什么、谁验证过、交付的是哪一版？

[快速启动](#快速启动) · [CLI 与 API](#cli-与-api) · [一分钟离线演示](#一分钟离线演示) · [从需求到交付](#从需求到交付) · [运行与版本](#运行与版本) · [Unity 四版案例](#游戏交付案例) · [代码与验证](#代码与验证)

![HANSER 工作台的需求输入与示例入口](docs/images/hanser-workbench.png)

| 你想做什么 | 建议入口 | 第一个可检查的结果 |
| --- | --- | --- |
| 不配置模型，先了解工作原理 | [离线演示](#一分钟离线演示) | 一条需求变更影响了哪些场景 |
| 从需求开始做应用 | 网页工作台，或桌面「软件开发」 | 在流程预览中检查规格、技术栈和验收安排 |
| 处理文件或修复已有项目 | 桌面[通用会话](docs/UNIFIED_AGENT.md)，拖入文件或打开目录 | 在「执行与验收」对照修改前后的结果 |
| 复盘已交付版本 | [运行与版本](docs/PROJECT_SPACE.md) | 按运行查看候选提交、测试记录和交付凭据 |

## 快速启动

在 Windows 上准备 Git、Node.js 22.21.0 或更高版本和 npm。首次安装需要联网下载依赖和 Electron。已有仓库可直接进入根目录，从 `npm ci` 开始。

```powershell
git clone https://github.com/Peanora/HANSER.git
cd HANSER
npm ci
npm start
```

### 选择启动方式

- **网页**　`npm start` 构建界面并启动本地控制器。打开 [127.0.0.1:4317](http://127.0.0.1:4317)，点「填入示例」查看活动报名系统的需求。在终端按 Ctrl+C 停止服务。
- **桌面**　在仓库根目录运行 `npm run desktop`。需要拖入附件、使用本机 CLI 或继续桌面会话时选这个入口。在「本轮设置」点击「检查运行环境」可以先检查本机条件。
- **仅看案例**　直接阅读[《霓虹街区：法外账本》四版交付记录](docs/showcase/README.md)，无需安装游戏引擎或配置密钥。

### 模型、用量和数据

启动界面和下方离线演示都不需要 API 密钥。开始真实开发前，请按[模型与 CLI 指南](docs/GUIDE.md#模型与-cli)选择服务、角色和用量范围。本地运行的控制器仍可能向所选服务发送任务内容并消耗额度。只提供本次任务需要的资料。

| 入口 | 配置方法 | 默认数据位置 |
| --- | --- | --- |
| 网页 | 参考 [.env.example](.env.example) 创建本地 `.env`。使用 API 时配置 `LLM_BASE_URL`、`LLM_MODEL`、`LLM_API_KEY`，基础地址省略 `/chat/completions` | 仓库下的 `data/`，可通过 `DATA_DIR` 指定 |
| 桌面 | 在界面选择 API 或已安装并登录的 CLI，例如 Codex 或 Antigravity。桌面端不读取仓库的 `.env` | `%APPDATA%\HANSER Desktop` |

桌面端按顺序读取 `HANSER_DESKTOP_HOME`、旧变量 `TASKFLOW_DESKTOP_HOME`，两者都指向含 `projects/` 的上一级目录。未设置时，若新版目录没有 `desktop.json` 和项目记录，且旧版有历史，则继续使用 `%APPDATA%\Taskflow Desktop`。项目目录内优先使用已有的 `hanser.sqlite`，仅有 `taskflow.sqlite` 时沿用旧台账。不会自动合并两套记录。

两个入口默认分别保存数据。切换目录前先退出正在使用该目录的控制器。请勿提交本机凭据、会话数据和用户交付文件。

## 一分钟离线演示

编辑部要求作者提交退修稿后也收到回执。怎样确认这条规则已经关联到第二个业务场景？

```powershell
npm run demo
```

脚本在内存中调整[期刊投稿规格](examples/periodical.srs.json)，用同一个[设计生成器](lib/agentic/spec/requirements.mjs)比较修改前后的结果。终端应显示以下差异。

```diff
- 生成回执  提交初稿
+ 生成回执  提交初稿 / 提交修改稿
```

这里验证的是需求与设计的关联，脚本不会调用模型或生成应用。要验证业务行为，可以在「软件开发」中试用下面的需求，先打开「流程预览」检查范围。

> 作者提交初稿后生成带稿件编号和版本号的回执。编辑退回后，作者可以提交修改稿。两次回执都能按版本查询，重新启动服务后仍可读取。未退回的稿件不能直接提交修改稿。

## CLI 与 API

桌面端和网页端都可以保存多个 API 服务，为需求分析、工程设计、测试设计、编码和代码审查分别选择模型。桌面端还可以把本机 CLI 分配给角色，或直接在项目目录打开交互终端。

### 本机 CLI

**7 款支持托管角色和交互终端**　点击名称查看安装说明。

<a href="https://github.com/openai/codex"><kbd>Codex</kbd></a>
<a href="https://code.claude.com/docs/en/overview"><kbd>Claude Code</kbd></a>
<a href="https://pi.dev/"><kbd>Pi</kbd></a>
<a href="https://opencode.ai/docs/cli/"><kbd>OpenCode</kbd></a>
<a href="https://github.com/google-gemini/gemini-cli"><kbd>Gemini CLI</kbd></a>
<a href="https://antigravity.google/docs/getting-started/?tab=cli"><kbd>Antigravity</kbd></a>
<a href="https://moonshotai.github.io/kimi-cli/en/reference/kimi-command.html"><kbd>Kimi Code CLI</kbd></a>

1. 安装所需工具，在它自己的终端中登录并选好模型。进入桌面「本机 CLI」，点击「重新检测」。
2. 点击「分配角色」，给需要的角色选择 CLI 并保存。例如需求和设计用 API，代码审查用 Kimi。开始任务时选「按角色分别使用模型」。
3. 查看运行中的角色分工和用量。托管模式由 HANSER 检查工具请求，Kimi 使用无工具的临时 Agent，整条回复完成后显示。原生编码权限另见[桌面执行方式](docs/DESKTOP.md)。

**另外 30 款提供交互终端**　选择项目和工具，点击「启动」，核对目录后操作。完整命令、别名和手动指定路径的方法见[本机 CLI 对照表](docs/DESKTOP.md#本机-cli)。

| 工具 | 交互终端入口 |
| --- | --- |
| A – C | Aider、Amp、Auggie、Autohand Code、Cline、CodeBuddy、Codebuff、Continue、Crush、Cursor Agent |
| D – K | Deep Agents Code、Factory Droid、GitHub Copilot、Goose、gptme、Hermes Agent、Junie CLI、Kilo Code、Kiro CLI |
| L – T | Letta Code、mini-SWE-agent、Mistral Vibe、nanobot、oh-my-pi、Open Interpreter、OpenClaw、Qoder CLI、Qwen Code、Rovo Dev、TRAE CLI |

> 交互终端按工具自身的权限直接操作目录，可能写文件、联网和消耗额度。HANSER 不会把终端输出自动计为验收结果。自动发现只说明找到了程序入口，登录和工具版本仍需核对。

### API 服务

网页端打开 [API 服务](http://127.0.0.1:4317/api-settings.html)，桌面端进入「模型设置 → API 服务」。从下列 20 个预设选择入口，也可以手动填写其他兼容服务。

| 类型 | 预设 |
| --- | --- |
| 云端模型 | OpenAI GPT、Google Gemini、Anthropic Claude、DeepSeek、智谱 GLM、通义千问、Moonshot Kimi、MiniMax 国际、Mistral、xAI Grok、Cohere |
| 平台与推理服务 | OpenRouter、硅基流动、百度千帆、Groq、Together AI、Fireworks AI |
| 本机推理 | Ollama、LM Studio、vLLM |

1. **核对地址和模型。** 预设使用 OpenAI Chat Completions 兼容路径。模型 ID 以账号或本机实际可用列表为准。LM Studio 默认填入 `http://127.0.0.1:1234/v1`，vLLM 默认填入 `http://127.0.0.1:8000/v1`，两者都需填写已加载模型的 ID。
2. **填写凭据。** 远程服务需要对应的 API Key。切换预设时核对目标地址，跨来源修改服务时需重新填写密钥。不要把密钥放进 URL、需求或截图。
3. **测试并分配。** 「测试连通」会发出一次可能计费的短请求。确认后点「保存并应用」，进入 [Agent 角色](http://127.0.0.1:4317/agent-settings.html) 分配。需要函数调用或 JSON 输出时，先确认所选模型支持对应能力。

<details>
<summary>查看 API 配置界面</summary>

![API 服务页，展示 20 个厂商与本机推理预设](docs/images/hanser-api-services.png)

</details>

[预设地址与模型示例](frontend/settings/presets.ts) · [CLI 发现](desktop/cli/catalog.mjs) · [托管调用](desktop/cli/model.mjs) · [离线接入测试](tests/provider-catalog.test.mjs)

离线测试检查程序发现、Kimi 模拟进程、请求格式和凭据隔离。各家服务的实时可用性、账号权限、原生协议、工具调用和费用需要分别确认。

## 从需求到交付

以默认的 Node.js + SQLite Web 应用为例，沿用上面的投稿需求。其他技术栈和自定义工作流会改变执行节点，详见[工作流注册表](lib/agentic/workflow/node-registry.mjs)。

| 环节 | 在这个例子中检查什么 | 去哪里核对 |
| --- | --- | --- |
| 需求确认 | 明确谁能退回稿件，何时允许重投 | [规格评审](docs/SPECIFICATION_MEETING.md)、PRD 与 `srs.json` |
| 设计与规划 | 稿件、版本和回执如何关联，哪些任务能并行 | `spec.json`、任务依赖图与 `schedule-plan.md` |
| 设计评审 | 测试计划是否同时覆盖正常重投、非法重投和重启后的查询 | `test-plan.md` 与风险登记表 |
| 编码与集成 | 实际修改了哪些文件，用哪个提交执行自测 | 任务卡、提交记录与候选源码 |
| 独立验收 | 分别查回两份回执，核对原文和版本，再检查界面的完整操作路径 | [HTTP 与浏览器验收](lib/agentic/acceptance/engines/index.mjs)、失败步骤与脚本 |
| 审查与返工 | 区分旧稿被覆盖、测试没有查询旧稿、证据属于其他版本等情况 | [审查逻辑](lib/agentic/design-review.mjs)与[逐卡验证](lib/agentic/workflow/repair-proof.mjs) |
| 封包复验 | 将 ZIP 解压到干净目录，重新启动应用，重跑原验收用例 | [封包逻辑](lib/agentic/delivery/archive.mjs)、`DELIVERY-SUMMARY.md`、追踪矩阵和包的 SHA-256 |

**已有仓库如何返工？** 工作流保留[已集成任务](lib/agentic/workflow/task-ledger.mjs)的提交和写入范围，另开修复卡跟踪问题。复审会检查相邻快照、候选代码树和修改范围，条件不足时恢复完整审查。阅读[复审范围校验](lib/agentic/review/revision-scope.mjs)可了解具体判定。

### 项目类型与运行条件

- **Web、API 与前端**　默认 Web 使用 Node.js 和 SQLite。浏览器场景需要相应浏览器和 Playwright 环境。部分前后端组合需要 Docker。
- **CLI、数据管道、SDK 与 Bot**　按项目选择命令行输入输出、包接口或 HTTP 验收。可在[应用目录](lib/stacks/archetypes.mjs)和[技术栈配置](lib/stacks/catalog.mjs)核对运行器及命令。
- **游戏**　Canvas 走浏览器路径。Godot 4 有[程序化素材工具](lib/runtime/godot-craft-kit.mjs)、无头玩法测试和画面检查，渲染取证需要可用的图形环境。Unity 工程需本机编辑器，按运行记录区分编译、EditMode、PlayMode、独立程序启动与体验验收。

新建标准 Node Web 项目还可选[分阶段交付](docs/STAGE_COORDINATION.md)，默认关闭。先在「运行环境」检查所需工具，再按本次运行实际执行的节点判断覆盖范围。

## 运行与版本

从主流程图或桌面侧栏打开「运行与版本」。下列直达链接适用于已启动的默认端口网页控制器。

| 入口 | 适用场景 |
| --- | --- |
| [我的项目](http://127.0.0.1:4317/?space=works) | 选定一次运行，查看交付、代码、测试与版本差异。同一提交可以对应多次运行 |
| [实时协作](http://127.0.0.1:4317/?space=live) | 并排查看角色活动、任务依赖与实际文件，登记阻塞或决定 |
| [实测记录](http://127.0.0.1:4317/?space=cases) | 查看仓库收录的历史案例，或找回自己标记的版本 |
| [本机核对](http://127.0.0.1:4317/?space=imports) | 核对已有发布目录里的清单、文件与记录，比较不同版本 |

**遇到失败时**，先在「我的项目」选中出错的运行，打开「测试验收」，展开失败项并查看测试文件。记录操作、实际现象和预期，再用「安排修复」指定问题。修复后对照新旧候选的同一用例。若要持续跟踪，在[验收与自动回归](docs/PROJECT_SPACE.md#验收与自动回归)中固定基线。

核对摘要可以确认文件是否一致。要证明程序仍能运行，需要查看同版的执行结果或发起受控复验。缺失的凭据、跳过的测试和人工意见分别保留。

## 游戏交付案例

[《霓虹街区：法外账本》](docs/showcase/README.md)记录了同一份 Unity 工程的四次交付。从 [V1 的合约与结算](docs/showcase/V1/README.md)，到 [V2 的警戒路障](docs/showcase/V2/README.md)、[V2.1 的天气与街景](docs/showcase/V2.1/README.md)，再到 [V2.2 的驾驶反馈与引导](docs/showcase/V2.2/README.md)，每版均可对照需求、源码和运行记录。

[![V2.2 雨夜驾驶，点击查看四版对照](docs/showcase/V2.2/scene.png)](docs/showcase/README.md)

例如，V2.2 的[原始测试日志](docs/showcase/V2.2/evidence/brownfield-test.log.txt)记录了 71 项 EditMode 和 34 项 PlayMode 通过。判断玩家实际体验时，还应查看[画面与体验记录](docs/showcase/V2.2/evidence/README.md)中的未核验项。这些结果只对应归档的游戏版本。

## 代码与验证

| 你要查的内容 | 代码和文档 |
| --- | --- |
| 浏览器与桌面界面 | [React 前端](frontend/) · [页面入口](public/) · [Electron](desktop/) |
| 控制器与数据 | [服务装配](server.mjs) · [路由](lib/server/) · [本地存储](lib/core/store.mjs) · [SQLite 台账](lib/core/sqlite-store.mjs) |
| 开发、执行与交付 | [Agent 编排](lib/agentic/) · [候选运行环境](lib/runtime/) · [运行与版本](lib/project-space/) |
| 本地验证 | [示例](examples/) · [自动化用例](tests/) · [脚本](scripts/) · [CI 工作流](.github/workflows/quality.yml) |

在仓库根目录执行以下命令。完整测试会先构建前端，耗时随浏览器、沙箱和本机环境而变化。

```powershell
npm run check
npm run lint
npm test
```

`check` 检查前后端类型、脚本语法和文档链接。定位问题时可单独运行 `npm run test:unit`、`npm run test:integration` 或 `npm run test:e2e`。验证桌面项目空间可用 `npm run desktop:test:space`。

## 验证记录

按提交查看 [main 自动化检查](https://github.com/Peanora/HANSER/actions/workflows/quality.yml?query=branch%3Amain)和[基准巡检](https://github.com/Peanora/HANSER/actions/workflows/benchmark-patrol.yml)。推送到 main 时巡检采用离线模式。真实模型的调用、用量与交付结果需另查对应运行记录。

## 常见问题

| 现象 | 先检查什么 |
| --- | --- |
| 找不到 `node:sqlite` 或启动失败 | 运行 `node -v` 和 `npm start -- --check-runtime`，核对启动脚本实际选择的 Node.js |
| 4317 端口被占用 | 在 PowerShell 中先执行 `$env:PORT = "4318"`，再执行 `npm start`，将上方本机链接的端口也改为 4318 |
| 看不到旧项目或模型设置 | 核对网页与桌面数据目录、`DATA_DIR`、`HANSER_*` 配置和项目的 `.hanser/project.json`，旧配置与会话不会自动迁移 |
| 浏览器、沙箱或模型检查失败 | 先查看[排障指南](docs/GUIDE.md#排查问题)，记录运行编号、候选提交、失败节点与首条错误，分享前移除密钥和私人路径 |

[使用手册](docs/GUIDE.md) · [文档导航](docs/README.md) · [当前状态](docs/STATUS.md) · [架构](docs/PROTOTYPE_DESIGN.md) · [接口](docs/API.md) · [分工与验收](docs/team/team_division_plan.md) · [协作约定](AGENTS.md)
