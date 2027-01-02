# 任务台账迭代工程　V1 → V2

[返回 HANSER 工程笔记](../HANSER-工程笔记.md)

**工程说明**
本目录按 2026 年 12 月 18 日的任务要求重建了两个版本的任务台账核心库。原试验在临时仓库中进行，脚本结束时清理该目录。这里的代码用于复现功能变化，历史结果以原始运行记录为准。

## 这次改了什么

V1 的查询只返回任务列表。V2 保留了这个入口，增加一个新入口，同时返回筛选后的列表、任务总数和各状态数量。两种查询共用同一个筛选方法。

- [V1 任务台账](v1/src/store.mjs) 支持新建任务、更新状态、按状态和优先级筛选。
- [V2 任务台账](v2/src/store.mjs) 新增 `listWithMeta()`，原有的 `list()` 仍然返回数组。
- [对照演示](demo.mjs) 使用两条相同的任务分别运行两个版本。[回归测试](tests/store.test.mjs) 用同一组旧用例检查两个版本，再验证 V2 的统计功能。

## 如何复验

在本目录打开终端，用 Node.js 运行以下两条命令。复验使用 Node.js 22，无需安装第三方依赖或调用模型。

```powershell
node demo.mjs
node --test tests/store.test.mjs
```

演示将 Alpha 标记为已完成，Beta 保持待办。两个版本的原查询都返回 Alpha 和 Beta。新查询的结果如下。

|筛选条件|任务|总数|待办|进行中|已完成|
|---|---|---:|---:|---:|---:|
|全部任务|Alpha、Beta|2|1|0|1|
|只看已完成|Alpha|1|0|0|1|
|只看进行中|无|0|0|0|0|

本次复现工程的 13 项测试全部通过，覆盖旧接口兼容、统计范围、空列表和状态变更等情况。

## 历史依据

[原始需求与工单](https://github.com/Peanora/HANSER/blob/9579152a13ec5692af027d9b116d3ca1ebd557bf/scripts/run-p3-benchmark.mjs#L588-L621)说明了旧功能和新增统计规则。试验脚本预先写入了主管对接口方案的决定，真实模型随后依据该约定完成开发和审查。

[历史运行记录](https://github.com/Peanora/HANSER/blob/9579152a13ec5692af027d9b116d3ca1ebd557bf/docs/STATUS.md#L3-L10)记载了三轮开发结果。这里选取前两轮之间的一次迭代。原试验在第三轮结束后统一执行[跨版本回归检查](https://github.com/Peanora/HANSER/blob/9579152a13ec5692af027d9b116d3ca1ebd557bf/scripts/run-p3-benchmark.mjs#L638-L662)，和本目录的 13 项复验分开统计。

|版本|运行编号|当时的台账提交|任务|
|---|---|---|---|
|V1|`ae699acc`|`460d37a3`|建立台账和筛选功能|
|V2|`51ba1807`|`86e2d43c`|保留原查询，增加列表统计|

表中的提交号属于当次试验的临时工程。仓库中的[运行入口和清理逻辑](https://github.com/Peanora/HANSER/blob/9579152a13ec5692af027d9b116d3ca1ebd557bf/scripts/run-p3-benchmark.mjs#L704-L771)可用于核对试验范围。查阅 GitHub 历史文件需要对应仓库的访问权限。
