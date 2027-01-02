# HANSER 文档导航

## 评审老师

- [项目首页送审章节](../README.md#送审)汇集预答辩 PPT、产品宣传视频、《霓虹街区》V1–V2.3 核心案例与全部辅助材料。
- [一眼看懂现状](STATUS.md)区分已验证能力和待验证项。
- 从[五版对照](showcase/README.md)进入 [V2.3 暗线追踪](showcase/V2.3/README.md)与 [V2.2 实机演示](showcase/V2.2/README.md)，按[送审核对表](showcase/REVIEW.md)查验交付证据。
- [工程笔记](engineering/HANSER-工程笔记.md)记录设计取舍、失败案例和主线变化。
- 对照[分工方案](team/team_division_plan.md)和[团队流程](team/team-process.md)，查看各模块的职责和评审规则。
- [集成测试报告](team/integration-test-report.md)记录冲刺阶段的回归结果，[发布说明](team/release-notes.md)列出标签和待验证项。
- [E 验收核对表](team/e-acceptance-check.md)逐条列出代码、测试命令和实测结果。

## 想试用的人

- 从[项目首页](../README.md)安装启动，按[使用手册](GUIDE.md)完成首次交付。
- [桌面端指南](DESKTOP.md)说明如何检测本机工具和分配角色。
- 在[通用会话](UNIFIED_AGENT.md)里提出任务，用[资料工具](WORKSPACE_AGENTS.md)补充项目背景。
- [运行与版本](PROJECT_SPACE.md)说明如何找回历史记录并继续迭代。
- [分阶段交付](STAGE_COORDINATION.md)和 [Factory 工作台](FACTORY_WORKBENCH.md)说明如何拆分任务与交接成果。

## 开发者

- 从[产品需求](PRODUCT_REQUIREMENTS.md)、[设计](DESIGN.md)和[规格评审](SPECIFICATION_MEETING.md)了解需求如何变成开发计划。
- 查阅[实现结构](PROTOTYPE_DESIGN.md)和[接口](API.md)，定位服务入口与运行数据。
- [执行与验收](AGENT_CORE.md)说明任务如何执行，[评测方法](BENCHMARK-EVALUATION.md)说明如何检查结果。
- 对照[历次验证](VERIFICATION.md)与[更新日志](../CHANGELOG.md)，确认每次测试对应的版本。

### 存量项目演示

[Unity 示例需求](../examples/aegis-bastion-unity-requirements.md)给出了四轮迭代目标和项目清单。示例需要自备 Unity 工程。若要在没有 Unity 的机器上演示任务调度，可在仓库根目录运行以下测试。

```powershell
node --test tests/brownfield-dynamic-incremental.test.mjs
```

测试使用临时 Git 仓库和模拟模型。观察上游验证失败时能否阻止下游派发、返工后能否继续、合并冲突能否转为串行重试。显式指定的整体测试命令默认留给最终集成，自动识别到任务对应测试时才在依赖放行前验证。独立验收仍需执行。

### 如何引用结果

报告中的测试数、模型用量和交付包哈希只适用于各条记录标注的版本。讲解一次实际交付时，用同一次运行的候选提交、验收报告和交付包相互核对。未跑的真实模型或平台专项单独说明。

早期任务卡、阶段汇报、旧接口快照与历史评测附件可从[整理前的版本](https://github.com/Peanora/HANSER/tree/12f40a8d0300260b1239120216e4b52f275ac343/docs)查阅。
