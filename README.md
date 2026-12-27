# HANSER

**一款在本机运行的多 Agent 软件开发工作台。** 从一句需求或一个已有仓库出发，团队可以确认规格、分配任务、检查候选代码，最后根据验收记录决定能否交付。

[离线演示](#一分钟离线演示) · [使用手册](docs/GUIDE.md) · [运行与版本](docs/PROJECT_SPACE.md) · [文档导航](docs/README.md) · [架构](docs/PROTOTYPE_DESIGN.md) · [接口](docs/API.md) · [分工与验收](docs/team/team_division_plan.md)
**[查看游戏交付案例《霓虹街区：法外账本》](docs/showcase/README.md)**

![HANSER 工作台的需求输入与示例入口](docs/images/hanser-workbench.png)

## 快速启动

在 Windows 上安装 Git 和 Node.js 22.21.0 或更高版本。进入仓库根目录，首次安装需要联网下载依赖和 Electron。

```powershell
npm ci
npm start
```

浏览器打开 [127.0.0.1:4317](http://127.0.0.1:4317)，点「填入示例」即可查看一份活动报名系统需求。如需桌面会话、本机 CLI 或拖入文件，改用 `npm run desktop`。两个入口的数据目录各自独立。

开发过程中可从主流程图进入[运行与版本](http://127.0.0.1:4317/?space=works)，跟踪进度、处理阻塞、复核测试和对比不同版本。首次使用可先看[实测记录](http://127.0.0.1:4317/?space=cases)，也可在「本机核对」检查已有交付文件。详见[操作说明](docs/PROJECT_SPACE.md)。

## 一分钟离线演示

编辑部提出一个改动，作者提交退修稿后也要收到回执。如何知道这条需求影响了哪些流程？

```powershell
npm run demo
```

脚本在内存里调整[期刊投稿规格](examples/periodical.srs.json)，调用同一个[设计生成器](lib/agentic/spec/requirements.mjs)比较前后结果。预期输出如下。

```diff
- 生成回执  提交初稿
+ 生成回执  提交初稿 / 提交修改稿
```

这一步演示需求到设计的追踪，不调用模型，也不生成完整应用。继续演示时，在桌面端选择「软件开发」，输入需求并打开「流程预览」。真正开始开发前，先检查[模型配置和用量](docs/GUIDE.md#模型与-cli)。

## 从需求到交付

| 环节 | 答辩时可以展示的内容 | 实现入口 |
| --- | --- | --- |
| 确认需求 | 场景、业务规则和待确认问题怎样形成规格 | [规格评审](docs/SPECIFICATION_MEETING.md) |
| 编排任务 | 哪些任务可以并行，哪些需要先等依赖完成 | [工作流节点](lib/agentic/workflow/node-registry.mjs) |
| 独立验收 | 对照候选版本和测试结果，定位失败步骤并返工 | [验收引擎](lib/agentic/acceptance/engines/index.mjs) |
| 版本管理 | 查看实际运行、对照验收记录，从指定候选继续迭代 | [运行与版本](docs/PROJECT_SPACE.md) |
| 交付复验 | 默认 Web 流程把 ZIP 解压到干净目录，重新启动并执行验收，检查交付内容与受测版本是否一致 | [封包与复验](lib/agentic/delivery/archive.mjs) |

不同项目类型的验收能力有差异，详见[支持范围](docs/GUIDE.md#项目类型)。[分阶段交付](docs/STAGE_COORDINATION.md)默认关闭。历史运行记录仅说明对应版本的结果。

## 验证记录

[集成版本 3cc8d7d3](https://github.com/Peanora/HANSER/commit/3cc8d7d37640c0a9e71653b3df7d416f3a93a933) 在 Windows 和 Node.js 24 下完成[自动化检查](https://github.com/Peanora/HANSER/actions/runs/52071640159)，1854 项通过、0 项失败、42 项跳过。[离线基准巡检](https://github.com/Peanora/HANSER/actions/runs/52071640142)也已通过。两项检查均未验证付费模型的端到端交付效果。

## 代码与验证

- [frontend](frontend/) 和 [public](public/) 提供 React 界面与页面入口，[desktop](desktop/) 提供 Electron 客户端。
- [server.mjs](server.mjs) 装配本地控制器，[lib/core](lib/core/) 管理状态和存储，[lib/agentic](lib/agentic/) 编排开发，[lib/runtime](lib/runtime/) 执行候选程序。
- [examples](examples/) 存放示例，[tests](tests/) 存放自动化用例，[scripts](scripts/) 提供启动、构建与检查命令。

```powershell
npm run check
npm run lint
npm test
```

遇到启动、沙箱或模型问题时，先看[排障指南](docs/GUIDE.md#排查问题)。已有安装升级时，请对照 [.env.example](.env.example) 更新 `HANSER_*` 配置，核对桌面数据目录及项目的 `.hanser/project.json`。新版不会自动迁移旧配置和会话。
