> Taskflow 是 HANSER 当时的名称。

# P3 / P4 压测记录与阻塞复现

**两题都在编码阶段因模型用量达到上限而停止，正式交付 0/2。** 两个原运行均为 `failed / coding`，没有冻结候选、正式 ZIP 或可下载的发布版本。以下实测来自各自最后保留的源码草稿。

| 题目 | 最后进度 | 独立验收结果 | 未解决的问题 |
| --- | --- | --- | --- |
| P3 会议室与实验设备排期 | 9 项任务中完成 4 项，TASK-005 留有界面草稿 | 6 组中 5 组通过、1 组失败。10 个会话抢订只有 1 笔成功 | 首页和静态资源返回 500，两个 Edge 视口均无法登录 |
| P4 费用报销多级审批 | 10 项任务中完成 4 项，TASK-005 的 HTTP 入口未导入 | 6 组核心规则在模块层均得到验证。Web 端到端 6 组均未验证 | 无法验证 HTTP 状态码、浏览器与导出下载。零金额、负金额和空标题仍可提交 |

公开范围仅含报告和可独立重现的最小示例。草稿源码、项目数据库、原始日志、模型输入输出和凭据均留在本地。没有将部分任务的 Git 提交当作整体验收候选。

## 测试对象与版本

2026-12-26 至 12-27，UTC+8。Codex 代测，用户确认 PRD。按《Taskflow 复杂非游戏压测项目总文档》的 P3、P4 原题创建项目，提前留出每题 6 组独立判据。两题均使用桌面端共用的本机 HTTP 控制器，手动指定 `node-zero-dep-web`，新建项目标准流程，开启 PRD 审批、E2E、Review 和自动返工。未操作 Electron 窗口，未加测备选技术栈和可选 V2。下方复现命令均在 PowerShell 7 中验证。

| 版本 | 提交 | 用途 |
| --- | --- | --- |
| 题卡基线 | `a3ea6185f5a445ad7601861bf61b72ed2bd1afb3` | 12-25 15:22 的 main |
| 实际压测基线 | `c79fd0507a0eb35beebc0a6569819c412532d02a` | 12-26 开测时与 origin/main 一致。全部原运行及接续都使用该版本 |
| 报告分支基线 | `7a531ae4eb50d73661a10a232e3954db3a3b2b60` | 汇总时的 origin/main，较实测基线多 48 个提交。未将新版本的执行逻辑混入压测 |

`git rev-list --left-right --count a3ea6185...c79fd050` 得到 0 / 16。实测基线比题卡**新增 16 个提交，改动 50 个文件，增加 2584 行、删除 217 行**。变更包括精简编码前流程与推理档位（ffa9629）、中断后的并行集成恢复（349f6ed）和保留审查返工意见（faffbe0）。未在旧版重跑两题，不能据此断定某个新增提交引入了下列问题。

- 运行环境从 Windows 11 Build 22631、Edge 126.0.2592.102 升级到 Build 26300、Edge 159.0.4402.78。最初使用 Node.js 24.19.0，12-27 接续和最终复验使用本机 Node.js 24.22.3。npm 12.0.2，未检测到 Docker 命令。Windows MXC 始终开启。
- 原生 Codex，`codex-local / native / gpt-6.3-astra / medium`。medium 是所选档位，平台会对部分前置调用限档。两题各有一个项目和一个运行 ID，接续使用同一数据库、相同模型和原审批。迁移后重新核对了两份检查点 SHA-256。
- 规格、计划与前置设计评审已完成。P3 有 23 条规格、7 层任务图，P4 有 20 条规格、6 层任务图。两题前置评审均给出 pass，检查清单分别为 4/6、5/6。每题规划了 39 项测试矩阵，实际未进入平台的 api_test、e2e_test、review 和 release。

## 正式运行、用量与产物

| 指标 | P3 | P4 |
| --- | --- | --- |
| runId | `d7701f0a-2332-4dcb-9f92-a75c830272dc` | `b3687dac-5b81-4097-b7f0-e2e7241b30d6` |
| 最后更新与终态 | 12-27 08:22:23，failed / coding | 12-27 08:22:28，failed / coding |
| 平台调用次数 / 原生回合 | 26 / 26 | 24 / 24 |
| 已记录底层模型请求 modelRequests | 95 | 76 |
| 会议、规格、规划、设计评审、编码回合 | 10、1、2、2、11 | 10、1、2、5、6 |
| 未知用量调用 | 2，规划和编码各 1 | 1，设计评审 |
| 已记录输入 / 输出 token | 2735744 / 110494 | 2229964 / 132265 |
| 其中缓存输入 token | 2150064 | 1678317 |
| 平台计时 durationMs | 2678457 ms | 2768000 ms |
| 从创建到最后更新，含等待与系统升级 | 22:41:36.629 | 22:41:41.841 |
| 人工介入 | 6 次，5 次节点接续、1 次 PRD 审批 | 5 次，4 次节点接续、1 次 PRD 审批 |
| PRD 修订 / 自动设计返工 / 整轮编码返工 | 0 / 0 / 0 | 0 / 1 / 0 |
| 正式候选提交 / ZIP SHA-256 | 未生成 / 未生成 | 未生成 / 未生成 |
| 独立 Web 验收通过 / 失败 / 跳过 / 未验证 | 5 / 1 / 0 / 0 | 0 / 0 / 0 / 6 |
| 草稿随附单测通过 / 失败 / 跳过 | 21 / 1 / 0 | 20 / 0 / 0 |

合计 **50 个原生回合、171 次已记录底层请求**。两种口径有重叠，不能相加。逐条回执合计已知输入 4965708、输出 242759 token，缓存输入已经计入，3 次未知未折算为零。没有可核对的货币账单。整轮编码返工按进入下一轮 attempt 统计。P3 在 12-26 的同一轮内修订两次后仍未通过，另触发过一次上下文重建。P4 编码未触发整轮自动返工。

| 版本凭据 | P3 | P4 |
| --- | --- | --- |
| 最后完成的增量提交 | TASK-004，`6d95c928e754886ad6116d94f237d1e2bb774ca2` | TASK-003，`977a4bbc610507041c9a98f6199092e7ea2b1272` |
| 最终草稿 | 14 个文件，含 TASK-005 未通过自检的 3 个前端文件 | 9 个文件，与最后增量内容一致，缺少应用入口 |
| 草稿 SHA-256 | `d6bd8b851ffc8da41d75557c462ddd10134378539610de054647a91c480f7154` | `2433bff6af5786346c3ccb44563aa7a667dc4e4ac5fcec41a40b30b2e37536f1` |
| spec.json SHA-256 | `0236cdee15918e1890f0eff50a228b3bc346ea2ebbcf375e3b5b5a277138de33` | `a2c8b2dbf723fa5bf70b01af82af330ccb615c7b18d8123ef1453d6e73ea62d1` |
| test-plan.md SHA-256 | `e92b32bb77dc929a3c91b510bad2812c8c36806ae9dbf63f3c5968460c2c958b` | `ada0c226db423aea439cac276c1abc39ccaaec823da86ef7b51944b37349610e` |

草稿取自对应运行的 `greenfieldSnapshot.codingDraft.files`，用 [computeSourceHash](../../lib/agentic/coder/workspace.mjs#L15) 核对规范化源码内容。独立测试在空目录复制该版本并使用隔离临时数据库，结束后核对源码未变。增量提交属于临时目标仓库，平台主仓库不含这些提交。规格及测试计划按原始 UTF-8 内容重算哈希。

## A. 生成项目的业务结果与缺陷

### P3 · 周期排期与候补

在 [受控 Web 运行器](../../lib/runtime/web-runtime.mjs) 上发送 121 次真实 HTTP 请求，含 5 个静态资源探针。另对时间边界执行固定时钟的处理器测试，使用真实 Edge 检查两个视口。以下是最终 14 文件草稿的结果。

| 组别 | 复验方法与实际结果 | 判定 |
| --- | --- | --- |
| 1 半开区间 | 09:00–10:00 和 10:00–11:00 分别 201，09:59–10:30 与 09:30–10:30 均 409。倒置、零长、10 和 14 分钟均 400，15 分钟 201。空串、空格和超长时间值被拒绝。 | 通过 |
| 2 周期单次例外 | 连续四周周一，取消第 2 周后他人重新预订成功。第 3 周改到已占用时段返回 409，整组重读无变化。另改到空闲时段成功，其他实例不变。 | 通过 |
| 3 日期与时区 | 2024-02-29 → 03-07、2026-01-31 → 02-07 均以 UTC+8 00:30 创建并读回，逐一比对本地日期和时间戳。草稿 `src/calendar.mjs:21–23` 用 UTC 日历游标生成日期，再按业务时区换算。 | 接口通过，界面回显受第 6 组阻塞 |
| 4 候补跳过 | 队首 9 人超过 8 人容量，下一人同时占有另一资源，第三人合格。取消后依次得到 capacity、conflict、promoted，胜者与唯一有效占用的 ID 相同。过期队列另测，无人获位。 | 通过 |
| 5 取消边界 | 固定时钟通过原 `createApp().handle` 测到恰好 120 分钟为 normal、0 分，119 分钟为 late、1 分，开始时 409。管理员空白理由 400，有理由 200。真实 HTTP 另测 121、119 分钟和已开始。 | 通过 |
| 6 并发和窄屏 | 5 个普通成员各用 2 个独立会话，Promise.all 同时抢同一时段。1 个 201、9 个 409，最终 1 笔有效占用。Edge 1280×800 和 390×844 均因首页 500 无法登录。 | **失败**，并发部分通过 |

**阻塞缺陷 P3-A1 · 首页与资源请求全部返回 500。** 在 MXC 内访问 `/`、`/styles.css`、`/api.js`、`/missing.js` 和 `/app.js`，预期前三项 200、后两项 404，实测五项都是 500。两个视口均找不到登录表单，不能用错误页的宽度证明界面合格。

- 草稿 `src/app.mjs:39–45` 先对静态目录和文件调用 realpath。独立探针直接读取 index.html 成功，目录和文件的 realpath 都抛出 EPERM。该错误未被本地分支处理，落到第 119 行统一返回 500。下文给出无业务数据的复现。
- 平台自检已在 `tests/app.test.mjs:158` 发现 500 与预期 404 不符。独立复验确认已有文件同样失败。代码 Review 尚未开始。
- 真实重启时等待旧进程确认退出，使用同库启动新进程，重读 5 名成员的预订、候补和违约分并深比较，再抢原时段仍为 409。首次编写脚本时没有沿用受控运行器的 Cookie 作用域，重启后 401。按[同一工作区复用作用域的约定](../../lib/runtime/web-runtime.mjs#L53)修正复验脚本，未改变源码、身份或断言。

### P4 · 多级审批

最后的草稿只有领域模块和单测，没有 `src/app.mjs`、REST 接口或前端。下表均为独立调用模块、在 MXC 中读写真实 SQLite 得到的结果。403、409 为模块抛出的状态值，**没有测到 HTTP 响应**。

| 组别 | 输入与可观察结果 | 模块判定 |
| --- | --- | --- |
| 1 或签并发 | 两个独立进程分别登录，读到同一节点两份待办后一起释放，分别同意和驳回。共 6 次独立竞争，4 次同意胜、2 次驳回胜。每次一人成功、另一人 409，第三个进程读取恰好一条决定。同意只创建一个后继节点，驳回无后继。 | 通过 |
| 2 会签驳回 | 第 1 人同意仍在原节点，撤回 409。第 2 人驳回后申请立即退回，第 3 人再同意为 409。另测全体同意才推进。 | 通过 |
| 3 模板冻结 | S1 停在 A，发布新版后提交 S2，分别走完 A→B 和 X→Y→Z。新进程读回两份历史模板、节点序列和 2、3 条审批决定。 | 通过 |
| 4 转交成环 | 自转交、A→B→A、A→B→C→A 均 409。转出人失去处理权，成环失败后 C 仍能审批，最终只保留两次成功转交。 | 通过 |
| 5 代理与审计 | 用不同待办测生效前 60 秒、起点、窗内、终点、过期后 1 秒，依次为 403、成功、成功、403、403。成功决定保留实际人、被代理人和代理规则 ID，重启后复核规则、待办与审计。 | 通过 |
| 6 条件边界 | 499999 分在主管审批后完成，500000 分仍待财务总监审批，实际分别经过 1 和 2 个节点。 | 通过 |

另测加签后原任务仍在，原审批人同意后仍待加签人同意。未处理的申请可撤回。对另一名员工的记录进行查询、搜索、统计及 CSV 导出，篡改申请人参数未读到对方记录。管理员可查询，两位员工的数据范围分离。

**待确认风险 P4-A1 · 金额和标题校验。** 额外负向测试预期非法输入被拒绝，实测 −1 分、0 分和空标题均生成 pending 记录，重启后仍存在。纯空格标题、超长标题、非整数分和超出安全整数范围被拒绝。草稿 `src/db.mjs:37–38` 仅约束安全整数，`src/templates.mjs:185–188` 允许空标题。题卡及确认规格没有规定金额下限或标题必填，保留三项失败观察，不据此否定 5000 元分流结果。平台随附单测未拦截，独立 Review 未开始。

## B. Taskflow 平台问题与执行过程

### 运行时间线与停止原因

| 时间 | 观察与处置 |
| --- | --- |
| 12-26 09:40–09:52 | 默认环境缺少密钥，首次启动均为 0 次调用。经授权在原 ID 改用已登录的 Codex。两题各召开三席需求会议并获 PRD 批准。 |
| 12-26 09:56–12:14 | P3 规划、P4 设计评审遇到用量限制。12:03 在对应节点接续。P4 的 NFR-009 只有 API 证据，自动修订计划一次，增加 TM-038-BROWSER 后通过前置评审。两题随后在 Windows MXC 隔离自检停止。 |
| 12-26 23:35–23:50 | 系统升级后真实隔离自检通过。两题各接续一次，P3 第 193 行、P4 第 73 行疑似宿主路径，整批未导入。23:43 只接续 P3，导入成功，但连续三次分层检查报 spawn ENOENT。自动修复后触发一次上下文重建，再遇用量限制。 |
| 12-27 08:08–08:22 | 选用通过正反对照的 Node 环境，两题从原 coding 节点各接续一次。P3 修正测试临时目录后推进到 TASK-005，静态资源测试失败。P4 完成 4 项任务，正在编写 TASK-005，未完成导入。两个原生执行均返回已达到模型用量限制，停止进一步调用。 |

**已解除的环境阻塞。** Build 22631 上 [真实 MXC 自检](../../tests/windows-sandbox.test.mjs#L102) 报 native MXC is unavailable。升级到 26300 后，相同 SHA-256 的 Codex 程序通过原测试，验证输入、只读源码、超时和取消。HTTP、SQLite 重启、CSV 及会话隔离等四项运行器回归也通过。

**可复现的子进程问题。** 在压测基线的 MXC 内，原 Node 24.19.0 可启动，但子进程看不到其可执行路径，正确和错误的算术测试都报 ENOENT。换成本机另一个可见的 Node 24.22.3 后正确断言通过，错误断言按预期失败。二者的版本和安装位置都不同，未将原因只归于盘符。P3 原样重跑得到 4 通过、2 失败，均因在只读 tests 下创建临时目录而触发 EPERM。隔离副本仅改为 os.tmpdir() 后 6/6 通过，正式任务也完成同一修正。汇总基线另已包含 [35968e0d](https://github.com/Peanora/SE-group1/commit/35968e0df4b6158723f1eae28bd5e6f34026af27) 的 Windows 单测执行调整，原运行未套用该补丁。

### 主要 · P4 已批准的决定仍被规格列为待定

PRD-008 有三席反对，PRD-017 有一席反对。审批记录已明确当前审批人有权加签、保留原任务且加签人必须同意。员工仅看本人，审批人仅看经办范围，代理限有效期，管理员看全部。

- REQ-008 仍将原任务状态与完成条件列为待确认，TM-010 明确不强制验证。REQ-017 仍称完整可见范围待确认。仅凭这些计划可能放过无需加签人同意就推进的实现。
- [规格提示](../../lib/agentic/prompts/spec.mjs#L115) 设有审批备注字段。复核了下游产物和审批记录的差异，未定位偏差发生在提示组装、生成还是校验。后续在编码节点重申原决定，模块级加签检查通过。

**P4 是否被当作简单项目。** [新建项目会议](../../lib/agentic/prompts/meeting.mjs#L130) 只输入原文时，两题均得到 medium / layered。单独调用题卡提到的 [task-difficulty](../../lib/agentic/workflow/task-difficulty.mjs#L30) 离线回退得到 P3 simple、P4 complex，该调用路径用于[存量项目](../../lib/agentic/workflow/brownfield-nodes.mjs#L221)。本次 P4 实际在 Layer 1 并行开发模板与查询两条任务，合并 2/2 路（`1303f96b`），集成检查 13 项通过，之后接入审批状态流转。没有观察到 P4 被误派成简单单人任务。

### 主要 · 需求证据检查误报

用两题各自的原始 SRC-01 和会议条目离线调用 [evaluateItemEvidenceSupport](../../lib/agentic/evidence-grounding.mjs#L948)。42 条状态全部复现。P3 23 条中有 7 条告警，P4 19 条中有 12 条告警。告警包含需要真实裁决的事项，不能全部计为缺陷。

| 位置 | 核对结果 |
| --- | --- |
| P3 PRD-015 | 临期取消被拿去和无损取消的 ≥120 分钟比较。仅交换原文两条规则顺序，结果从 conflicted 变为 verified。 |
| P3 PRD-022 | 正文保留了窄屏不得溢出或遮挡，检查却将布局标题视为允许违规。 |
| P4 PRD-001 | 两侧都保留小于 5000 和大于等于 5000 两个分支。交换分支后仍报数值冲突，匹配的原文分支发生变化。 |
| P4 PRD-018 | 完整条款明确禁止导出他人单据，检查仅依据前半句“普通员工即使修改查询参数”报允许越权。 |

[数值匹配](../../lib/agentic/evidence-grounding.mjs#L604) 取首个数值相同的参照，再比较边界方向。以下最小复现可在仓库根目录用 PowerShell 7 运行，使用合成片段，不读取运行库。本版输出依次为 `conflicted [ 'quantity_conflict' ]` 和 `verified []`。期望两次均识别为原文支持。

```powershell
@'
import {evaluateItemEvidenceSupport as evaluate} from './lib/agentic/evidence-grounding.mjs';
const a='距离开始时间 >= 120 分钟可无损取消',b='< 120 分钟且 > 0 分钟取消时仍允许释放时段，但须标记为“临期取消”并记 1 次违约分';
const item={title:'临期取消与违约计分',requirement:'距离开始时间小于 120 分钟且大于 0 分钟时仍允许取消并释放时段，须标记为“临期取消”并记 1 次违约分。'};
for(const text of [a+'；'+b,b+'；'+a]){
 const r=evaluate({item,citedSegments:[{id:'SRC-01',text}]});
 console.log(r.status,r.reasons.map(x=>x.kind));
}
'@ | node --input-type=module
```

### 主要 · 原生文件导入的路径识别误报

[导入逻辑](../../lib/agentic/coder/native-stage.mjs#L23) 先校验整批源码，再写入工作区。两题第一次原生编辑均被拒，平台只保留错误行号，没有该批文件内容。以下单独证明 [machinePath](../../lib/runtime/web-delivery.mjs#L284) 能误判常见时间正则，不能断定两题的原始拒绝都由此触发。

在仓库根目录运行，第一条被判疑似宿主路径，等价的第二条通过。另测真实盘符路径和 Unix 临时路径，两者都被拒绝。

```powershell
@'
import { validateWebDeliverySources } from './lib/runtime/web-delivery.mjs';
for (const pattern of [/^\d\d:\d\d$/, /^\d{2}:\d{2}$/]) {
  try {
    validateWebDeliverySources([{path:'src/app.mjs',content:'const time = '+pattern+';'}]);
    console.log('accepted');
  } catch (err) { console.log(err.message); }
}
'@ | node --input-type=module
```

### P3 静态资源问题的最小环境复现

在 Windows 的 PowerShell 7 中从项目根目录运行。需要支持 MXC 的 Codex CLI 和符合仓库要求的 Node.js。只创建临时夹具，不加载项目数据，不调用模型。

```powershell
$env:EXECUTION_SANDBOX_EXE = (Get-Command codex.exe).Source
@'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createWindowsSandbox } from './lib/runtime/windows-sandbox.mjs';

const workspace = await mkdtemp(join(tmpdir(), 'p3-static-check-'));
const sandbox = createWindowsSandbox();
await sandbox.preflight({ workspace });
await mkdir(join(workspace, 'public'));
await writeFile(join(workspace, 'public', 'index.html'), 'fixture');
await mkdir(join(workspace, '.platform'), { recursive: true });
const runnerFile = join(workspace, '.platform', 'runner.cjs');
await writeFile(runnerFile, `
  const fs = require('node:fs/promises');
  const path = require('node:path');
  (async () => {
    console.log('read', await fs.readFile('public/index.html', 'utf8'));
    for (const name of ['public', 'public/index.html']) {
      try { await fs.realpath(path.resolve(name)); console.log(name, 'ok'); }
      catch (err) { console.log(name, err.code); }
    }
  })().catch(() => { process.exitCode = 1; });
`);
const r = await sandbox.run({ workspace, runnerFile });
if (!r.terminationConfirmed || r.exitCode !== 0) throw Error('probe failed');
console.log(r.stdout);
await rm(workspace, { recursive: true, force: true });
'@ | node --input-type=module
```

在本机 Build 26300、Node 24.22.3，实测基线和报告分支基线均输出 `read fixture`、`public EPERM`、`public/index.html EPERM`。此处只测受控文件访问语义。完整应用的 500 另由上面的真实 HTTP 与 Edge 实验确认。修复需同时验证允许的静态资源可读、未知文件 404、目录边界仍受保护。

## C. 未验证、跳过与复验边界

- P3 未能操作周视图、列表、候补或弹窗，也未验证按钮遮挡、日期回显和窄屏溢出。桌面与移动端均实际尝试，归入第 6 组失败。
- P4 的 6 组业务规则均实测了模块行为。因缺少 `src/app.mjs`，未验证真实 HTTP 并发、HTTP 错误映射、跨会话 Cookie、浏览器行为或下载内容。实际运行过的数据库进程重启不能证明完整服务重启。
- 两题均未提供正式包，无法在空目录解压、冷启动及复验 ZIP。没有把矩阵条数、模块通过、未执行或跳过计作正式验收通过。
- 辅助回归最初受回环连接权限等因素影响，27 通过、19 失败。相同命令在可用环境复跑 46 通过、0 失败、0 跳过。它们覆盖难度、审批及浏览器运行器，不计入两题。
- 报告分支基线的全仓测试在新增报告前执行，1841 项中 1797 通过、2 失败、42 跳过。单独复跑 `tests/supervisor-recovery.test.mjs` 得到 20 通过、2 失败，同为第 87 行 NUnit 诊断文本和第 151 行 Unity 编译错误归属。未改平台代码或测试断言。

AI 使用说明：Codex 执行流程、独立测试和整理报告。独立验收角色在开跑前复核判据。流程中的模型自述未作为通过证据。组织方式参考 [P5](https://github.com/Peanora/SE-group1/pull/63) 与 [P7/P8](https://github.com/Peanora/SE-group1/pull/64)。
