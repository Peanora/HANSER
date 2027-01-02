# Unity 返工与验证

平台保留现有仓库的完整验收脚本。日常修复先把反馈缩到变更涉及的程序集和失败用例，再对合并后的候选版本做完整回归。

## 一次修复如何流转

1. 规划时为容易失败的阶段保留独立测试名。无引擎依赖的规则优先写纯 C# 或 EditMode 测试。跨场景操作保留真实输入的端到端覆盖。
2. Worker 可先编译，再按类名或方法名试跑。原生修复如触发自动纠错，会复编一次。引用不足会返回跳过原因，不能按编译通过处理。
3. 合并后按已有失败记录分组。明确的失败会结束本轮预检。最后一张卡独自负责且仍有重试额度时，由原 Worker 再修。其他失败交回宿主定位责任卡。多卡汇合时复用同一提交的预检，避免在收尾时再跑一遍。
4. 准备交付时，宿主在独立目录对最终提交执行无过滤的 EditMode 与 PlayMode。定向全绿、运行零条、诊断超时、仅有编译结果都不能替代这一步。失败记录不可用或依赖层覆盖不确定时，允许回退完整测试。
5. `api_test` 校验当前提交、树、环境和完整验证凭据。首次独立 Unity 宿主检查仍在干净目录执行。命中刚发布的同版本热缓存时省去第二次保存。仅同一运行内、完整凭据仍有效且宿主配置及资源指纹未变时，重复进入可复用已成功的宿主结果。显式重验、恢复、失效凭据和宿主失败均需重新检查。

## Worker 入口

Codex 和支持函数工具的执行器使用 `unity_quick_check`。其他可写原生 CLI 通过当前临时工作区的助手回调宿主。助手与宿主用 `.hanser-tmp/unity-check/` 下的文件传递请求和结果，不使用套接字或命名管道，因为 agy 的沙箱会以 `EPERM` 拒绝本机连接。下面两条命令仅在该会话中有效。

```powershell
node .hanser-tmp/unity-check.cjs compile
node .hanser-tmp/unity-check.cjs test EditMode Game.InventoryTests.Sell
```

测试需指定类或方法，支持 EditMode 和 PlayMode。命令不可指定项目目录、可执行文件或自定义脚本。最小原型仅开放编译。新增或改动测试的 Worker 应在交付前按名称试跑一次。若沙箱无法访问宿主，记录未验证并交回宿主处理。

修复卡在首次试跑时才启动私有 Unity Editor。会话中修改已有 C# 文件时增量刷新。结构变化会重建，取消、空闲或结束时回收。热会话不会发布验收缓存。首次启动、大资源导入和用例自身等待仍可能较慢。

| 设置或记录 | 含义 |
| --- | --- |
| `HANSER_UNITY_HOT_RUNNER` | 默认仅修复卡启用。设为 `0` 关闭，`1` 允许普通卡启用。 |
| `HANSER_UNITY_QUICK_CHECK=0` | 禁用 Worker 自测，保留宿主门禁。 |
| `diagnosticOnly`、`probeMode`、`sessionReused`、`refreshedFiles` | 区分诊断结果、运行方式、会话复用和本次刷新的文件数。 |
| `verificationReused`、`mcpHostReused`、`mcpUnityBootMs` | 分开判断完整测试与独立宿主检查是否复用，以及实际启动耗时。 |

## 最终验证前补齐新增脚本的元数据

采用 `node scripts/run-unity-tests.mjs` 的 Unity 仓库，在串行编码、并行集成和恢复集成候选时，由宿主比较基线和已提交候选。只有新增 C# 脚本或其新父目录缺少配套文件时才启动一次隔离 Unity 批处理导入。中间 Worker 和延后测试的里程碑不执行这一步。

- [规划与收集](../lib/agentic/brownfield/unity-meta-plan.mjs)仅接受对应新增脚本和目录的标准 `.meta`，核对来源内容、路径权限、文件类型、GUID 格式和唯一性。保留已有文件，历史缺口不批量补写。改名时须保留原 GUID。受保护路径、链接、忽略规则和未跟踪的同名文件会阻止自动写入。
- [提交](../lib/agentic/brownfield/unity-meta-commit.mjs)前核对工作区、暂存区和候选版本，提交内容只允许是本次新增的配套文件。宿主记录 `unity-metadata.json`，可查原提交、新提交、文件清单及耗时。元数据写入失败会停止，避免派发模型重试。
- [隔离导入](../lib/agentic/brownfield/unity-metadata.mjs)只获取 Unity 生成的文件。正式测试随后在新的隔离目录中验证新提交，沿用原有快检与全量验收策略。再次处理同一已补齐提交时不会重启导入。独立验收、同提交重验、回滚和审查环节无权补交。

首次导入会增加一次编辑器启动和资源导入耗时。V2.3 实测见[验证记录](VERIFICATION.md)。自定义验证命令、非 C# 资源、非默认导入设置及历史缺失的 GUID 仍需单独处理。

## 失败排查

- 已执行的 Unity 测试出现进程超时，主管先诊断。优先检查对应进程和时间范围内的日志尾部。缓存锁等基础设施问题仍可重验。
- 同名方法前缀、缺少部分通过用例及零命中均不能证明局部修复已通过。修改项目设置或测试程序集后，应预期一次重建。
- 复现逻辑见[编译及证据](../tests/unity-worker-feedback.test.mjs)、[多卡修复](../tests/unity-local-repair.test.mjs)、[原生 CLI](../tests/unity-native-diagnostics.test.mjs)和[热会话](../tests/unity-probe-session.test.mjs)。这些测试使用临时仓库、替身或本机子进程，真实 Unity 编辑器需单独验证。
