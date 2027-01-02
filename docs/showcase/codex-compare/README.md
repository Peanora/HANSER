# 《霓虹街区：法外账本》HANSER vs 纯 Codex 对照复算证据（V1 → V2）

[返回五版对照](../README.md) · [送审核对表](../REVIEW.md) · [V1 记录](../V1/record.json) · [V2 记录](../V2/record.json) · [Roslyn 解析脚本](CountTokens.cs) · [逐文件统计表](files.csv)

本目录归档 PPT 第 21–23 页引用的 **HANSER vs 纯 Codex（V1 → V2）** 工程量对照的统计脚本、逐文件语法单元数据与完整起点口径，供独立复算。

## 一、演进起点与版本绑定（严格区分共同起点与直接起点）

两组实验均使用**同一初始 Unity 6 基线**和**同一份 V1 / V2 原始需求**，各自先完成 V1，再沿本组 V1 增量迭代至 V2：

| 对照项 | HANSER 路线 | 纯 Codex 路线（单代理） |
| --- | --- | --- |
| **整条演进路线共同起点** | `fcdbca820c33f08ca261cda427607572c6e91dd1`（Tree `ca003202`） | `fcdbca820c33f08ca261cda427607572c6e91dd1`（Tree `ca003202`） |
| **V1 需求 SHA-256** | `0fbf2ac4c8d9a8beeb850398a0f32d7617d24b54345f1f35a2a7768db18cde5a` | 同左 |
| **V1 产出提交** | 候选 `86b96ef1` → 合并后 `964a6b9a`（公开快照 `c046588f`） | 提交 `84b84548807a7f908e8eb4581a16a9ca3ac927ca`（Tree `12841843`） |
| **V2 直接起点** | **`964a6b9ab494fc8fbe519bbbd16742532433fdef`**（HANSER V1 合并后） | **`84b84548807a7f908e8eb4581a16a9ca3ac927ca`**（纯 Codex V1） |
| **V2 需求 SHA-256** | `530839fabee461400fb0b5421337dead9622c14ec39017feb5b35ec062faec0c` | 同左 |
| **V2 产出提交** | 候选 `8474d5e2` → 公开快照 `b9f56bae`（Tree `8592d137`） | 提交 `00a3d453c15c85b0a156171c51553aa1c7d2d4ca`（Tree `ac8ed983`） |
| **模型与执行口径** | `gemini-4-neon-medium`，经多席会议/规格/设计评审/并行编码/独立验收/四席审查/发布封存 | `gpt-6.3-astra`（High），单代理直接开发（禁用联网/多代理/MCP/插件），无外部审查与平台封存 |
| **墙钟耗时（两轮）** | V1 `7h 15m` + V2 `3h 44m`（含中断、重试与等待） | V1 `27m 55s` + V2 `15m 53s`（合计 `43m 48s`，不含外层归档时间） |

> **可比性边界声明**：两边所使用的模型（Gemini Neon Medium vs GPT-6.3 Astra High）、验收流程、并行/审查门禁与缓存条件均不同，**墙钟耗时差异不能单独归因于平台**；语法单元和代码行数仅描述代码规模，**不能直接换算为功能完整度、视觉质量、投入成本或研发效率**。

## 二、V2 统计结果与复算公式

统计工具 [CountTokens.cs](CountTokens.cs) 使用 Microsoft Roslyn（`Microsoft.CodeAnalysis.CSharp`）解析各版本 `Assets/` 下全部 `.cs` 源文件（启用 `UNITY_EDITOR;UNITY_STANDALONE_WIN;UNITY_INCLUDE_TESTS;UNITY_6000_0_OR_NEWER;ENABLE_INPUT_SYSTEM` 预编译符号），统计非空行、有效语法单元（`DescendantTokens().Count(t => t.Span.Length > 0)`，不含空白、注释和停用条件分支）、方法数与非块语句数。全部 337 条文件明细见 [files.csv](files.csv)。

### 2.1 按模块拆解（纯 Codex V2 `P2` vs HANSER V2 `H2`）

| 模块分类（规则见下） | 纯 Codex V2（语法单元） | HANSER V2（语法单元） | 规模比（HANSER / 纯 Codex） |
| --- | ---: | ---: | ---: |
| 核心业务逻辑 | 6,170 | 53,255 | **8.63×**（约 8.6×） |
| UI 与交互管理 | 6,373 | 51,176 | **8.03×**（约 8.0×） |
| 测试与验收取证 | 8,408 | 64,814 | **7.71×**（约 7.7×） |
| 玩法 · 场景 · 编辑器 | 20,711 | 61,670 | **2.98×**（约 3.0×） |
| **总计（Roslyn 语法单元）** | **41,662** | **230,915** | **5.54×**（约为对方的 5.54 倍） |

### 2.2 其他统计单位分列（不可与语法单元混用）

| 统计单位 | 纯 Codex V2 (`P2`) | HANSER V2 (`H2`) | 比例 |
| --- | ---: | ---: | ---: |
| Roslyn 语法单元 | 41,662 | 230,915 | **5.54×** |
| 非空代码行（SLOC） | 2,223 | 33,041 | **14.86×** |
| C# 源文件数 | 21 | 66 | **3.14×** |
| V1 → V2 语法单元净增量 | +9,026（32,636 → 41,662） | +66,441（164,474 → 230,915） | 7.36× |

### 2.3 分类规则与一键复算命令

- **测试与验收取证**：`section == "test"`（`Assets/Tests/` 以及纯 Codex 侧的 `Checks.cs`、`ExpansionChecks.cs`、`Proof.cs`）。
- **核心业务逻辑**：HANSER 为 `Assets/Scripts/Core/`；纯 Codex 为 `Domain.cs`、`Expansion.cs`、`Vault.cs`。
- **UI 与交互管理**：HANSER 为 `Assets/Scripts/UI/`；纯 Codex 为 `Interface.cs`。
- **玩法 · 场景 · 编辑器**：其余全部运行时玩法、世界场景及 `Editor/` 文件。

在仓库根目录可直接运行以下 Node.js 一行命令，从 [files.csv](files.csv) 独立复算上述全部数字：

```powershell
node -e "const fs=require('fs'),rows=fs.readFileSync('docs/showcase/codex-compare/files.csv','utf8').trim().split(/\r?\n/).slice(1).map(l=>{const[v,s,f,ln,tk]=l.split(',');return{v,s,f,ln:+ln,tk:+tk};});const cat=r=>r.s==='test'?'test':r.v.startsWith('H')?(r.f.includes('/Scripts/Core/')?'core':r.f.includes('/Scripts/UI/')?'ui':'other'):(/\/(Domain|Expansion|Vault)\.cs$/.test(r.f)?'core':/\/Interface\.cs$/.test(r.f)?'ui':'other');for(const v of['P2','H2']){const sub=rows.filter(r=>r.v===v),b={core:0,ui:0,test:0,other:0};sub.forEach(r=>b[cat(r)]+=r.tk);console.log(v,{files:sub.length,lines:sub.reduce((a,r)=>a+r.ln,0),tokens:sub.reduce((a,r)=>a+r.tk,0),...b});}"
```

## 三、关于跨版本画面演示（PPT 第 22 页）的说明

PPT 第 22 页展示的实机循环对比画面为 **HANSER V2.2** 与 **纯 Codex V2**。该页用于直观呈现双方实机界面完备度与玩法闭环形态的跨版本演示，**不作为第 21 页 V2 对照中 5.54× 语法单元比例的直接证明**。纯 Codex 对照分支（`pure/v1` / `pure/v2`）保存在本地实验工程中，未随公开案例仓库分发。
