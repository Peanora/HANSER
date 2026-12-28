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
  <a href="#快速启动">快速启动</a> · <a href="#本机-cli">本机 CLI</a> · <a href="#api-服务">API 服务</a> · <a href="docs/GUIDE.md">使用手册</a> · <a href="#送审与验收">V2.2 实机演示与验收</a>
</p>

## 工作台能做什么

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

## 送审与验收

### 《霓虹街区：法外账本》V2.2

同一份 Unity 工程从 V1 的合约和总账，迭代到 V2.2 的人物动作、驾驶与旧档兼容。想看业务规则如何落到游戏里，可从第二段的 **第 17 秒** 看 F9 如何核对购车支出。

| [▶ 人物战斗 · 14.5 秒](https://github.com/Peanora/Neon-District-Outlaw-Ledger/releases/download/v2.2.0/V2.2-combat.mp4) | [▶ 驾驶交易 · 21.4 秒](https://github.com/Peanora/Neon-District-Outlaw-Ledger/releases/download/v2.2.0/V2.2-driving.mp4) |
| --- | --- |
| [![冲刺、起跳与射击](https://raw.githubusercontent.com/Peanora/Neon-District-Outlaw-Ledger/6e999a2107ef974104a00cf4991cb410badf1e46/docs/combat.gif)](https://github.com/Peanora/Neon-District-Outlaw-Ledger/releases/download/v2.2.0/V2.2-combat.mp4) | [![轿车驶入雨夜街区](https://raw.githubusercontent.com/Peanora/Neon-District-Outlaw-Ledger/6e999a2107ef974104a00cf4991cb410badf1e46/docs/driving.gif)](https://github.com/Peanora/Neon-District-Outlaw-Ledger/releases/download/v2.2.0/V2.2-driving.mp4) |
| 冲刺起跳、横移射击，弹匣从 30 发降到 18 发，换弹后回到 30 发。 | 购车出库、雨夜驾驶、刹停后按 F9，核对购车款和余额。 |

点击动图下载完整 MP4。两段均在 Unity PlayMode 中运行正式版场景，通过模拟键鼠输入录制。视频为 1080p、30 帧、无声，顶部操作提示和金额标注为后期添加。

**[游戏源码](https://github.com/Peanora/Neon-District-Outlaw-Ledger/tree/v2.2.0)** · [V2.2 的 113 项 Unity 测试与验收范围](docs/showcase/V2.2/evidence/README.md) · [四版对照](docs/showcase/README.md) · [自动返工实例](docs/showcase/REPLAY.md) · [送审核对表](docs/showcase/REVIEW.md)

**辅助材料**　[工程笔记](docs/engineering/HANSER-工程笔记.md) · [Git 历史](docs/engineering/HANSER-Git历史索引.md) · [分支与合并](docs/engineering/HANSER-分支与合并索引.md) · [任务台账复现](docs/engineering/task-ledger/README.md)

## 开发文档

[文档导航](docs/README.md) · [项目状态](docs/STATUS.md) · [实现架构](docs/PROTOTYPE_DESIGN.md) · [接口](docs/API.md) · [协作约定](AGENTS.md)
