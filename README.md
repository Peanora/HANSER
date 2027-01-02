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
  <a href="#送审">送审</a> · <a href="#快速启动">快速启动</a> · <a href="#本机-cli">本机 CLI</a> · <a href="#api-服务">API 服务</a> · <a href="docs/GUIDE.md">使用手册</a>
</p>

## 工作台能做什么

- **从需求新建应用**　和 Agent 确认业务规则，预览任务依赖和测试计划，再开始开发。[规格评审](docs/SPECIFICATION_MEETING.md)
- **在已有仓库继续开发**　从指定提交创建独立工作树，分配任务、并行修改、核对每次提交的文件范围。[桌面工作流](docs/DESKTOP.md)
- **跟进一次失败**　在「运行与版本」查看失败步骤、测试脚本和候选提交，安排修复后对照同一用例。[运行与版本](docs/PROJECT_SPACE.md)
- **复验交付包**　默认 Web 流程在干净目录解压 ZIP，重新启动应用并执行原验收用例；Unity 工程在隔离工作区完成测试、独立审查与独立包首帧渲染检查。[交付流程](docs/UNIVERSAL_DELIVERY_ARCHITECTURE.md)

![HANSER 全局调度与五阶段闭环架构](docs/readme/architecture-flow.png)

## 送审

第 1 组《软件工程与项目实践》送审材料统一归档在 [`送审/`](送审/README.md) 目录，以下为预答辩演示、案例项目库与工程过程复核入口。

| 类别 | 材料与链接 | 说明 |
| --- | --- | --- |
| **预答辩 PPT** | [HANSER_软件工程答辩.pptx](送审/HANSER_软件工程答辩.pptx) · [PDF 在线阅览](送审/HANSER_软件工程答辩.pdf) | 26 页原生可编辑，备注栏已完整写入逐页口语化讲稿 |
| **产品宣传视频** | [HANSER_宣传视频.mp4](送审/HANSER_宣传视频.mp4) | 2 分钟 1080p 演示全流程设计理念，含字幕与配音 |
| **工程过程材料** | [工程笔记](送审/HANSER-工程笔记.md) · [Git 历史索引](送审/HANSER-Git历史索引.md) · [分支与合并索引](送审/HANSER-分支与合并索引.md) | 覆盖 2026-11-10 至 2027-01-02 五阶段演进、故障复盘与送审前体检 |
| **团队与质量核对** | [送审导读](送审/README.md) · [分工与验收](docs/team/team_division_plan.md) · [模块 E 核对（36/36）](docs/team/e-acceptance-check.md) · [贡献分配表](送审/贡献分配表.csv) | 分工边界、集成测试报告、能力现状与成员贡献比例 |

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

## 本机 CLI

**7 款支持托管角色和交互终端**　点击图标或名称查看安装说明。

<a href="https://github.com/openai/codex"><kbd><img src="./docs/icons/cli/codex-color.svg" width="16" height="16" valign="middle" alt="" /> Codex</kbd></a> &nbsp;
<a href="https://code.claude.com/docs/en/overview"><kbd><img src="./docs/icons/cli/claude-color.svg" width="16" height="16" valign="middle" alt="" /> Claude Code</kbd></a> &nbsp;
<a href="https://pi.dev/"><kbd><img src="./docs/icons/cli/pi.svg" width="16" height="16" valign="middle" alt="" /> Pi</kbd></a> &nbsp;
<a href="https://opencode.ai/docs/cli/"><kbd><img src="./docs/icons/cli/opencode.svg" width="16" height="16" valign="middle" alt="" /> OpenCode</kbd></a> &nbsp;
<a href="https://github.com/google-gemini/gemini-cli"><kbd><img src="./docs/icons/cli/gemini-color.svg" width="16" height="16" valign="middle" alt="" /> Gemini CLI</kbd></a> &nbsp;
<a href="https://antigravity.google/docs/getting-started/?tab=cli"><kbd><img src="./docs/icons/cli/antigravity-color.svg" width="16" height="16" valign="middle" alt="" /> Antigravity</kbd></a> &nbsp;
<a href="https://moonshotai.github.io/kimi-cli/en/reference/kimi-command.html"><kbd><img src="./docs/icons/cli/kimi-color.svg" width="16" height="16" valign="middle" alt="" /> Kimi Code CLI</kbd></a>

安装并登录后，打开桌面端「本机 CLI → 重新检测 → 分配角色」。可以混用不同 CLI 和 API，分别承担需求分析、工程设计、测试设计、编码和代码审查。

**另有 30 款支持交互终端**，包括 Cursor Agent、GitHub Copilot、Qwen Code、Hermes Agent、OpenClaw 和 TRAE CLI。终端按工具自身权限直接操作所选目录，可能修改文件、联网或消耗额度。

[全部启动命令与路径配置](docs/DESKTOP.md#本机-cli) · [托管与原生执行方式](docs/GUIDE.md#模型与-cli) · [图标来源](https://github.com/lobehub/lobe-icons)与[许可](docs/icons/cli/LICENSE)

## API 服务

在 [API 服务](http://127.0.0.1:4317/api-settings.html) 选择预设，核对地址和模型 ID，填写所需凭据，保存后前往 [Agent 角色](http://127.0.0.1:4317/agent-settings.html) 分配。连通测试会发出一次可能计费的短请求。

- **云端模型**　OpenAI GPT、Google Gemini、Anthropic Claude、DeepSeek、智谱 GLM、通义千问、Moonshot Kimi、MiniMax 国际、Mistral、xAI Grok、Cohere
- **推理平台**　OpenRouter、硅基流动、百度千帆、Groq、Together AI、Fireworks AI
- **本机推理**　Ollama、LM Studio、vLLM

也可以填写其他兼容 OpenAI Chat Completions 的基础地址，省略 `/chat/completions`。模型与工具调用能力以服务实际支持为准。[配置说明](docs/GUIDE.md#使用-api) · [预设地址](frontend/settings/presets.ts)

## 开发文档

[文档导航](docs/README.md) · [项目状态](docs/STATUS.md) · [实现架构](docs/PROTOTYPE_DESIGN.md) · [接口](docs/API.md) · [协作约定](AGENTS.md) · [送审导读](送审/README.md)
