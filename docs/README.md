# HANSER 文档导航

[送审材料](../送审/README.md) · [《霓虹街区：法外账本》V2.2 实机演示](showcase/V2.2/README.md) · [四版对照](showcase/README.md) · [验收证据](showcase/REVIEW.md)

| 用途 | 阅读顺序 |
| --- | --- |
| 运行与演示 | [项目首页](../README.md) → [使用手册](GUIDE.md) → [桌面端](DESKTOP.md) |
| 复盘与迭代 | [运行与版本](PROJECT_SPACE.md) → [证据与接口](API.md#运行与版本) |
| 解释产品 | [需求](PRODUCT_REQUIREMENTS.md) → [设计](DESIGN.md) → [规格评审](SPECIFICATION_MEETING.md) |
| 追踪实现 | [实现结构](PROTOTYPE_DESIGN.md) → [API](API.md) → [执行与验收](AGENT_CORE.md) |
| 演示协作 | [通用会话](UNIFIED_AGENT.md) · [资料工具](WORKSPACE_AGENTS.md) · [分阶段交付](STAGE_COORDINATION.md) · [Factory](FACTORY_WORKBENCH.md) |
| 课程答辩 | [分工](team/team_division_plan.md) · [团队流程](team/team-process.md) · [集成测试报告](team/integration-test-report.md) · [评测方法](BENCHMARK-EVALUATION.md) |
| 查验证据 | [状态记录](STATUS.md) · [历次验证](VERIFICATION.md) · [更新日志](../CHANGELOG.md) |

## 存量项目演示

[Unity 示例需求](../examples/aegis-bastion-unity-requirements.md)给出了四轮迭代目标和项目清单。示例需要自备 Unity 工程。若要在没有 Unity 的机器上演示任务调度，可在仓库根目录运行以下测试。

```powershell
node --test tests/brownfield-dynamic-incremental.test.mjs
```

测试使用临时 Git 仓库和模拟模型。观察上游验证失败时能否阻止下游派发、返工后能否继续、合并冲突能否转为串行重试。显式指定的整体测试命令默认留给最终集成，自动识别到任务对应测试时才在依赖放行前验证。独立验收仍需执行。

## 如何引用结果

报告中的测试数、模型用量和交付包哈希只适用于各条记录标注的版本。讲解一次实际交付时，用同一次运行的候选提交、验收报告和交付包相互核对。未跑的真实模型或平台专项单独说明。

早期任务卡、阶段汇报、旧接口快照与历史评测附件可从[整理前的版本](https://github.com/Peanora/HANSER/tree/12f40a8d0300260b1239120216e4b52f275ac343/docs)查阅。
