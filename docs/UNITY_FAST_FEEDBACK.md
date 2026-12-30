# Unity 返工与验证

平台保留现有仓库的完整验收脚本。日常修复先把反馈缩到变更涉及的程序集和失败用例，再对合并后的候选版本做完整回归。

## 一次修复如何流转

1. 规划时为容易失败的阶段保留独立测试名。无引擎依赖的规则优先写纯 C# 或 EditMode 测试。跨场景操作保留真实输入的端到端覆盖。
2. Worker 可先编译，再按类名或方法名试跑。原生修复如触发自动纠错，会复编一次。引用不足会返回跳过原因，不能按编译通过处理。
3. 合并后按已有失败记录分组。明确的失败会结束本轮预检。最后一张卡独自负责且仍有重试额度时，由原 Worker 再修。其他失败交回宿主定位责任卡。多卡汇合时复用同一提交的预检，避免在收尾时再跑一遍。
4. 准备交付时，宿主在独立目录对最终提交执行无过滤的 EditMode 与 PlayMode。定向全绿、运行零条、诊断超时、仅有编译结果都不能替代这一步。失败记录不可用或依赖层覆盖不确定时，允许回退完整测试。
5. `api_test` 校验当前提交、树、环境和完整验证凭据。首次独立 Unity 宿主检查仍在干净目录执行。命中刚发布的同版本热缓存时省去第二次保存。仅同一运行内、完整凭据仍有效且宿主配置及资源指纹未变时，重复进入可复用已成功的宿主结果。显式重验、恢复、失效凭据和宿主失败均需重新检查。

## Worker 入口

Codex 和支持函数工具的执行器使用 `unity_quick_check`。其他可写原生 CLI 在 Windows 上通过当前临时工作区的助手回调宿主。下面两条命令仅在该会话中有效。

```powershell
node .hanser-tmp/unity-check.cjs compile
node .hanser-tmp/unity-check.cjs test EditMode Game.InventoryTests.Sell
```

测试需指定类或方法，支持 EditMode 和 PlayMode。命令不可指定项目目录、可执行文件或自定义脚本。最小原型仅开放编译。若沙箱无法访问宿主，记录未验证并交回宿主处理。

修复卡在首次试跑时才启动私有 Unity Editor。会话中修改已有 C# 文件时增量刷新。结构变化会重建，取消、空闲或结束时回收。热会话不会发布验收缓存。首次启动、大资源导入和用例自身等待仍可能较慢。

| 设置或记录 | 含义 |
| --- | --- |
| `HANSER_UNITY_HOT_RUNNER` | 默认仅修复卡启用。设为 `0` 关闭，`1` 允许普通卡启用。 |
| `HANSER_UNITY_QUICK_CHECK=0` | 禁用 Worker 自测，保留宿主门禁。 |
| `diagnosticOnly`、`probeMode`、`sessionReused`、`refreshedFiles` | 区分诊断结果、运行方式、会话复用和本次刷新的文件数。 |
| `verificationReused`、`mcpHostReused`、`mcpUnityBootMs` | 分开判断完整测试与独立宿主检查是否复用，以及实际启动耗时。 |

## 失败排查

- 已执行的 Unity 测试出现进程超时，主管先诊断。优先检查对应进程和时间范围内的日志尾部。缓存锁等基础设施问题仍可重验。
- 同名方法前缀、缺少部分通过用例及零命中均不能证明局部修复已通过。修改项目设置或测试程序集后，应预期一次重建。
- 复现逻辑见[编译及证据](../tests/unity-worker-feedback.test.mjs)、[多卡修复](../tests/unity-local-repair.test.mjs)、[原生 CLI](../tests/unity-native-diagnostics.test.mjs)和[热会话](../tests/unity-probe-session.test.mjs)。这些测试使用临时仓库、替身或本机子进程，真实 Unity 编辑器需单独验证。
