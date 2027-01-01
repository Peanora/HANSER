# 动态主管运行时协议

## 目标

动态主管负责提出判断和调度建议。平台负责保存运行状态、校验证据、执行资源锁、处理恢复和决定是否允许进入下一阶段。模型输出不能改写平台预算、写入范围、重试策略、审批门禁或回滚策略。

## 何时继续返工

默认仓库工作流启用持续返工时，主管不会因先前其他缺陷用完固定轮数而失去派工资格。每次操作依然记入运行台账。用户设置的[累计、里程碑、单缺陷和审查限额](API.md)优先。禁用返工、快速失败、审批和宿主权限限制始终生效。

- 设计评审引用规格或任务字段时，按缺陷归属修订。显式文件路径和补快照请求仍走只读取证。
- 同一用例反复失败时，[进展判断](../lib/agentic/workflow/recovery-progress.mjs)只接受当前提交在干净隔离目录中的新执行。比较同一命令、基线、夹具和套件规模，失败数低于可比历史最佳，或同一组失败中主用例的明确 Unity 断言阶段超过旧记录，才允许继续诊断。定向快检、跳过用例、复用旧结果、重复提交和失败数来回波动均不能自动续跑。无进展时保留熔断。诊断本身不会把失败改为通过。
- 独立审查只剩已核实的 Unity 测试缺口时，[补测检查](../lib/agentic/workflow/review-test-repair.mjs)核对提交、树、完整测试结果、引文及原任务归属。只有本轮新增且原本获准写入的测试能定点派回原负责人。不得因此开放旧测试、正式代码或保护目录。新候选仍需重新验证和独立审查。

## 主管如何查证

主管开局按 4,200 字符预算组织[事实与待查项](../lib/agentic/workflow/supervisor-context.mjs)。先缩短静态分工，优先保留故障、来源和版本。查询先应用运行、任务、有效状态和指定的提交约束，再排序取页。没有匹配记录时返回 `missing_evidence`。

- [查事实](../lib/agentic/workflow/supervisor-fact-pages.mjs)可用 `{"name":"query_facts","mode":"index","kinds":["test_case"]}` 浏览目录，用 `ids` 读取原文或用 `testIds` 查关联用例。跟随 `nextCursor` 时将返回值作为下一次的 `cursor`。显式 `limit` 限制整个请求的记录数，省略时可继续读取所有匹配项。每页是至多 3,200 字符的完整 JSON。目录、未完整展示的长记录片段和发送失败的请求均不产生已读编号。
- [查看故障](../lib/agentic/workflow/supervisor-failure-snapshot.mjs)用 `inspect_failure` 汇总当前候选的失败断言、变更路径、任务归属和可定位的冻结源码。日志先脱敏。需要细节时用 `test_log` 或 `read`。诊断结果不能替代验收回执。
- [取回旧结果](../lib/agentic/workflow/supervisor-tool-context.mjs)时调用 `recall_observation` 并传入 `handle`。大段只读结果折叠后，句柄只在同一主管会话与候选有效。句柄移出可见历史后，可重新查询对应只读内容。执行命令与有副作用的操作保留重复调用保护。剩余工具轮数在用户消息末尾，耗尽后只接受最终交接。

## 统一协议

`lib/agentic/workflow/contracts/runtime-contracts.mjs` 提供版本化的纯校验器。

- `WorkflowDefinition` 描述节点、依赖、并行上限和失败策略
- `TaskContract` 描述负责人、写入范围、读取范围、依赖和验收条件
- `TaskContractSet` 计算文件主负责人，多个写入人必须明确串行交接策略
- `HandoffContract` 绑定来源席位、目标席位、任务、事实、证据和验收条件
- `EvidenceFrame` 绑定证据类型、版本、来源和摘要
- `BehaviorCheckpoint` 绑定同一行为用例、基线提交和候选提交
- `SupervisorDecision` 校验动作、事实、证据、前置条件、成功检查和理由

`typed-plan.mjs` 继续保留旧版 TypedPlan 字段，同时附加 `contractType` 和 `contractVersion`，所有主管计划都经过 `SupervisorDecision` 边界校验。

## 可恢复事件历史

`workflow-event-log.mjs` 为每次运行状态持久化生成事件。事件包含序号、前后状态、节点、状态指纹和上一个指纹。事件链损坏时，brownfield 运行会 fail closed，不会在未知状态上继续改代码。

事件指纹只覆盖有界状态摘要，任务状态最多保留 64 项。对外运行投影返回历史总数和最后一条事件，原始事件与遥测明细通过历史接口按需读取，避免每次状态刷新携带完整历史。

运行历史可以通过下面的接口读取。

```text
GET /api/projects/{projectId}/runs/{runId}/history?since=0&limit=200
```

返回事件、总数和链完整性结果。SQLite 审计台账也会保存状态转移摘要。

## 上下文检索边界

主管上下文使用事实台账的结构化检索。检索条件可以组合运行、任务、失败类别、文件、测试用例、版本和关键词，结果带来源、更新时间和检索审计信息，并受字符预算约束。`query_facts` 和自动构建的 `ContextBundle` 使用同一套筛选规则。

当前版本没有引入向量数据库或 embedding 相似度召回。原因是动态主管的关键判断必须能回指到具体运行、提交、测试和证据帧。后续如果出现大量自然语言设计资料，再增加可解释的语义召回层，并保留结构化过滤、版本绑定和证据门禁作为最终约束。

## 同用例行为基线

`behavior-checkpoint.mjs` 和 `independent-test.mjs` 共同保证独立行为检查按同一批用例执行。

1. 先在 base commit 执行基线
2. 保存用例摘要和每条结果
3. 确认基线确实复现待修复行为
4. 在 candidate commit 执行同一批用例
5. 将候选结果绑定到 candidate commit
6. 中断恢复时复用已保存的基线，不重复消耗基线执行

基线未复现、用例摘要变化、候选提交不一致和候选断言失败都会阻断“修复完成”结论。

影子任务队列只观察真实派工，不替代现有执行器。发生资源或写入冲突时会记录影子租约，真实任务结束后镜像任务也会落到 completed 或 failed，避免影子台账永久停在 ready。Unity 与长时间资源等待默认允许最多 15 分钟，可用 `HANSER_MAX_RESOURCE_WAIT_MS` 覆盖。

普通 429 会把运行持久化为可恢复的 paused，并保存 `resumeAfter` 与退避状态。`insufficient_quota` 仍然终止运行，不能通过等待自动绕过配额耗尽。

## 主管行为评测

`supervisor-evaluation.mjs` 提供零模型评测。固定场景可以检查动作、负责人、证据、前置条件、成功检查和基线引用。评测结果包含通过率、平均分和每个场景的失败原因，可用于比较不同主管策略。

## 验收命令

```powershell
node --test tests/unit/supervisor/runtime-contracts.test.mjs
node --test tests/behavior-checkpoint.test.mjs
node --test tests/unit/workflow-event-log.test.mjs tests/unit/supervisor-evaluation.test.mjs
npm run check
npm test
```

离线测试不能替代 HN23 Unity V2.3 的真实运行。真实回归仍需把同一行为用例绑定到 V2.2 基线和 V2.3 候选，并记录实际执行、耗时、模型调用和外部工具等待。
