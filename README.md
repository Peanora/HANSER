<p align="center">
  <img src="./public/hanser-icon.png" width="112" height="112" alt="HANSER" />
</p>

<h1 align="center">HANSER</h1>

<p align="center"><sub>Harness for Agent-Native Software Engineering &amp; Release</sub></p>

<p align="center">
  <img src="https://img.shields.io/badge/Windows-0078D4?style=flat-square" alt="Windows" />
  <img src="https://img.shields.io/badge/Node-%3E%3D22.21-339933?style=flat-square" alt="Node.js 22.21+" />
  <img src="https://img.shields.io/badge/Electron-47848F?style=flat-square" alt="Electron" />
  <img src="https://img.shields.io/badge/Architecture-Local--First-111111?style=flat-square" alt="Local-First" />
  <a href="#本机-cli"><img src="https://img.shields.io/badge/CLI-37-635BFF?style=flat-square" alt="37 款 CLI" /></a>
  <a href="#api-服务"><img src="https://img.shields.io/badge/API-20-E97722?style=flat-square" alt="20 个 API 预设" /></a>
</p>

<p align="center"><strong>在本机组织多 Agent 开发，从一句需求到可复验的交付。</strong></p>

<p align="center">
  <a href="#送审"><strong>送审</strong></a> · <a href="#快速启动">快速启动</a> · <a href="#本机-cli">本机 CLI</a> · <a href="#api-服务">API 服务</a> · <a href="docs/GUIDE.md">使用手册</a>
</p>

## 送审

《软件工程与项目实践》第 1 组。评审老师可以从这里开始看。

### 预答辩 PPT

**[HANSER 预答辩 PPT](送审/HANSER_预答辩.pptx)**（12 页，讲稿在每页备注里）

### 案例项目：《霓虹街区：法外账本》

**[案例仓库](https://github.com/Peanora/Neon-District-Outlaw-Ledger)**　一款 Unity 第三人称都市游戏，可以接合约、战斗、驾驶、买车、尾随调查与应对警方追捕，并在总账里核对每笔收支。HANSER 在同一份工程上连续做了五版，每一版都接着前一版的代码改。

| [▶ 人物战斗 · 14.5 秒](https://github.com/Peanora/Neon-District-Outlaw-Ledger/releases/download/v2.2.0/V2.2-combat.mp4) | [▶ 驾驶交易 · 21.4 秒](https://github.com/Peanora/Neon-District-Outlaw-Ledger/releases/download/v2.2.0/V2.2-driving.mp4) |
| --- | --- |
| [![冲刺、起跳与射击](https://raw.githubusercontent.com/Peanora/Neon-District-Outlaw-Ledger/6e999a2107ef974104a00cf4991cb410badf1e46/docs/combat.gif)](https://github.com/Peanora/Neon-District-Outlaw-Ledger/releases/download/v2.2.0/V2.2-combat.mp4) | [![轿车驶入雨夜街区](https://raw.githubusercontent.com/Peanora/Neon-District-Outlaw-Ledger/6e999a2107ef974104a00cf4991cb410badf1e46/docs/driving.gif)](https://github.com/Peanora/Neon-District-Outlaw-Ledger/releases/download/v2.2.0/V2.2-driving.mp4) |

| 版本 | 新增内容 | 通过的 Unity 测试 |
| --- | --- | ---: |
| [V1](docs/showcase/V1/README.md) | 港湾到街区的路线，合约、驾驶和总账 | 33 |
| [V2](docs/showcase/V2/README.md) | 警戒等级、路障和车库劫案 | 57 |
| [V2.1](docs/showcase/V2.1/README.md) | 沿街建筑、天际线，黄昏与雨夜切换 | 69 |
| [V2.2](docs/showcase/V2.2/README.md) | 人物动作、驾驶手感和旧存档兼容 | 113 |
| [V2.3](docs/showcase/V2.3/README.md) | 城市动态生态、分支合约「暗线追踪」、定向警方追捕与自适应战术小地图 | 142 |

测试数只统计各版最终候选，均无失败或跳过；五版均由 HANSER 在隔离工作树中自主编码并通过 4 席独立审查与 Windows 独立包首帧渲染（游戏源码零人工改写、零放宽测试断言），同时如实保留了多轮自动返工、额度暂停或平台排障后从检查点续跑的真实工程过程，并非单次零中断跑通。画面和手感仍需人工试玩评价，Windows 版尚未完整人工通关。

### 我们走过的弯路

- **流程太重**　12 月 3 日做一个四则计算器，调用模型 49 次，还没开始写代码。之后改成让一个开发边写边跑，再独立测试和审查。
- **测试全过，仍有漏洞**　V2.2 有一版 109 项测试全部通过，独立审查又发现车位可能重复分配。主管派人修复，并补了三条测试。
- **失败照实保留**　用公开题库测自己的找错能力，结果是 0/15。原因和改法都写进了工程笔记。

[完整过程见工程笔记](docs/engineering/HANSER-工程笔记.md)

### 辅助材料

[送审目录](送审/README.md) · [五版对照](docs/showcase/README.md) · [V2.3 验收记录](docs/showcase/V2.3/evidence/README.md) · [13 个自动返工实例](docs/showcase/REPLAY.md) · [送审核对表](docs/showcase/REVIEW.md) · [Git 历史](docs/engineering/HANSER-Git历史索引.md) · [分支与合并](docs/engineering/HANSER-分支与合并索引.md) · [任务台账复现](docs/engineering/task-ledger/README.md)

## 工作台能做什么

![HANSER 运行画布：从需求、会议、开发，到测试审查和交付](docs/images/hanser-canvas.jpg)

<sub>真实运行画面：给一个成绩小工具增加打分功能，8 次模型调用，2 分 29 秒完成。</sub>

- **从需求新建应用**　和 Agent 确认业务规则，预览任务依赖和测试计划，再开始开发。[规格评审](docs/SPECIFICATION_MEETING.md)
- **在已有仓库继续开发**　从指定提交创建独立工作树，分配任务、并行修改、核对每次提交的文件范围。[桌面工作流](docs/DESKTOP.md)
- **跟进一次失败**　在「运行与版本」查看失败步骤、测试脚本和候选提交，安排修复后对照同一用例。[运行与版本](docs/PROJECT_SPACE.md)
- **复验交付包**　默认 Web 流程在干净目录解压 ZIP，重新启动应用并执行原验收用例。[交付流程](docs/UNIVERSAL_DELIVERY_ARCHITECTURE.md)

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

### 一分钟离线演示

在仓库根目录运行 `npm run demo`。脚本会在内存中修改[期刊投稿示例](examples/periodical.srs.json)，显示回执规则影响的场景，无需模型密钥。

```diff
- 生成回执  提交初稿
+ 生成回执  提交初稿 / 提交修改稿
```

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

[文档导航](docs/README.md) · [项目状态](docs/STATUS.md) · [实现架构](docs/PROTOTYPE_DESIGN.md) · [接口](docs/API.md) · [协作约定](AGENTS.md)
