# 独立代码审查报告（第 2 轮候选 · 第 2 次审查）

- **审查架构模式**：多 Agent 并行独立审查（4 席并发）
- **候选提交（Git Commit）**：`e8b52dd8739bf5c01d1493fe872da8532231d34e`
- **源码摘要（SHA-256）**：`41944b5746a00c1df1fc56251dbe179d9e5495b3`
- **实际审查范围**：incremental；基线 eb4ab44877e90b0be3414b4aa81e9a8275660a9f；基线来源 persisted_run；变更文件 Assets/Scripts/Gameplay/Core/NeonDistrictBootstrap.cs、Assets/Scripts/World/NeonDistrictVisualSetup.cs、Assets/Tests/PlayMode/NeonDistrictVisualRuntimeTests/VisualDistrictRuntimeTests.cs、brownfield-diff.patch
- **跨运行清单保存**：saved（未提供运行绑定时不猜测归属）
- **目标仓库自有测试（`node scripts/run-unity-tests.mjs`）**：通过（exit 0）
- **最终审查裁决**：`pass` → **通过并放行封包（accepted）**
- **历史阻塞缺陷待验证**：无（缺关联测试或同版关闭证据时不能放行；应补验，不应无依据改写业务代码）
- **开放阻塞项**：0 项（代码缺陷 0 / 测试缺口 0），非阻塞建议 3 项

## 一、FTR 评审质量度量（WPS & 缺陷密度 DD）

| 指标 | 数值 | 说明 |
| --- | --- | --- |
| 工作产品规模（WPS） | `2597 SLOC (2.597 KLOC)` | 业务源码有效代码行数 |
| Errmajor / Errminor / 待分类 | 0 / 0 / 3 | 按返工轮次或改动行数分类；缺数据不按严重性代填 |
| Ep / Ea / Er / Ereview | 1271 / 105659 / 未提供 / 未提供 | Agent毫秒，不是人时；Ea为并行席位耗时之和，Ereview = Ep + Ea + Er，任一未知则总量未知 |
| 缺陷密度（DD = Err_tot / KLOC） | **`1.16 缺陷/KLOC`** | 仅计算有源码证据的问题；无源码规模则未知 |
| 跨运行基线 | 4.65，样本 1 | 只使用已记录且完整的审查，不混入未知或未完成记录 |
| 密度核对提示 | 审查可能不够彻底；密度偏低仅作核对提示，不证明存在遗漏。 | 不能以偏低密度直接证明审查有遗漏 |

## 二、各席位正式检查清单汇总（FTR Checklist）

| 审查席位 | 检查项 | 结果 | 核验说明 |
| --- | --- | --- | --- |
| 代码规范与可维护性审查 Agent | C# 可维护性与初始化入口 | `PASS` | 移除反射调用，烘焙世界和运行时生成世界复用公开的 PrepareCamera 方法。 |
| 代码规范与可维护性审查 Agent | MonoBehaviour 生命周期与重复初始化 | `PASS` | 保留初始化保护，渲染回调注册前先解除同一订阅，测试检查世界实例复用及组件数量。 |
| 代码规范与可维护性审查 Agent | 资源释放与对象池 | `NA` | 本轮增量未涉及对象池实现，未发现可确认的新增资源泄漏。 |
| 代码规范与可维护性审查 Agent | 生产场景输入与测试质量 | `PASS` | 新增 Input System 鼠标点击、步行进出车库、E 上车和 W/A/D 驾驶断言。车辆通过测试会话预置，驾驶操控经过生产输入处理。 |
| 代码规范与可维护性审查 Agent | 反射探针运行时验证 | `PASS` | 新增双天气下的刷新方式与时间切片断言，仍可加强区域身份和覆盖范围验证。 |
| 代码规范与可维护性审查 Agent | 纯 Core 程序集引擎隔离 | `NA` | 增量未涉及纯 Core 程序集定义，所附材料不足以独立核实其完整依赖。 |
| 代码规范与可维护性审查 Agent | 实机视觉与独立运行 | `NA` | 未提供可直接检查的实机截图，无法确认画面质量及操作舒适度。Windows 独立构建按约定留至 release 阶段。 |
| 业务与需求一致性审查 Agent | EXP-01 核心体验与操控 | `PASS` | 生产场景测试通过 Input System 注入鼠标点击和键盘输入，检查菜单与 HUD 焦点切换、角色位移、相机旋转、E 上车、W 行驶及 A/D 转向。车辆由测试预置，未证明获取车辆的完整业务流程。首30秒画面、角色可见性与中文可读性仍待实机核验。 |
| 业务与需求一致性审查 Agent | EXP-02 光影与天气 | `NA` | 管线资产具备4倍 MSAA、HDR、120米阴影距离、软阴影及四级级联。运行时配置三个反射探针，测试检查 F6 切换结果、HDRI 与探针刷新模式。未提供可直接检查的双天气画面及过渡过程证据。 |
| 业务与需求一致性审查 Agent | EXP-03 街区饱满度与天际线 | `NA` | 生产场景测试保留至少40栋建筑的断言，布局源码包含四向外围楼群。现有证据无法确认实际立面连续性、四向遮挡效果及穿模情况。 |
| 业务与需求一致性审查 Agent | EXP-04 道路与街道生活细节 | `NA` | 源码包含斑马线、停止线、双黄线、自发光路灯及多类沿街道具。缺少同版实机画面，无法确认实际接地、光晕、间距改善及全部车道占用情况。 |
| 业务与需求一致性审查 Agent | EXP-05 安全屋视觉保护 | `NA` | 新增测试通过 WASD 步行往返车库，检查角色碰撞启用、室内目标距离及返回主路位置。双天气下的入口构图和曝光尚未核验。 |
| 业务与需求一致性审查 Agent | EXP-06 独立运行与实机验收 | `NA` | 测试包含生产场景自动启动及烘焙世界复用检查。未提供可直接检查的四类实机截图。Windows x64 独立包与冷启动按约定留至 release 阶段，不构成本轮阻塞。 |
| 业务与需求一致性审查 Agent | V1/V2 核心玩法、胜负、经济、战斗及存档兼容 | `PASS` | 本轮生产代码增量集中于相机和反射探针初始化，保留角色初始化、天气系统、路障与合约绑定。未见修改胜负、复式总账、战斗、通缉或存档规则的增量。所附回归报告全部通过，未在本轮重新审查未变更的规则实现。 |
| 业务与需求一致性审查 Agent | 烘焙与资产引用保护 | `NA` | 所附补丁包含14个动画剪辑及模板检查、场景保存与重新打开校验。未提供完整候选目录资产及逐项烘焙执行记录，无法独立确认全部引用。 |
| 安全与工程架构审查 Agent | 程序集边界 | `PASS` | Gameplay 通过公开的 PrepareCamera(Camera) 调用 World 层，移除了原有反射调用，渲染上下文留在 World 层。 |
| 安全与工程架构审查 Agent | 场景序列化与存档完整性 | `PASS` | 本轮未见存档格式或读写逻辑变更。生产场景测试检查烘焙世界引用复用，并使用独立临时存档目录。 |
| 安全与工程架构审查 Agent | 反射探针与参数边界 | `PASS` | 新增区域白名单、位置有限性与覆盖尺寸校验，统一主路口探针名称，并保持运行时脚本刷新模式。 |
| 安全与工程架构审查 Agent | 生产场景输入覆盖 | `PASS` | 测试通过 Input System 注入鼠标点击、移动、观察、天气切换、上车和驾驶事件，并检查焦点、位移及转向结果。车辆由测试预置，未覆盖车辆取得流程。 |
| 安全与工程架构审查 Agent | Shader 与资产保留 | `NA` | 所附烘焙代码包含全景天空盒材质绑定、模板及 14 个动画剪辑检查。未提供独立包资源清单，无法确认最终构建保留情况，按约定留至 release 阶段验证。 |
| 安全与工程架构审查 Agent | 实机渲染与体验证据 | `NA` | 所附证据等级为 L1_PROGRAMMATIC，未提供可直接检查的实机 PNG，无法确认双天气画质、实际反射、穿模及操作舒适度。 |
| 测试充分性与 UX 验收审查 Agent | 生产场景启动与烘焙世界复用 | `PASS` | 测试在创建协调器前检查自动启动结果，随后核对烘焙世界实例、天气控制器、探针及建筑数量。 |
| 测试充分性与 UX 验收审查 Agent | 主菜单点击与输入焦点 | `PASS` | 新增鼠标按下和释放事件，检查新游戏请求次数、HUD 切换、光标可见性及时间缩放。 |
| 测试充分性与 UX 验收审查 Agent | 移动、自由观察与安全屋通行 | `PASS` | 保留键盘移动和鼠标转向检查，新增通过键盘步行进出车库及碰撞状态检查。 |
| 测试充分性与 UX 验收审查 Agent | 载具操控 | `PASS` | 测试预置已拥有车辆，随后通过 E 上车、W 前进及 A/D 转向，检查驾驶面板、位移和转向响应。车辆获取流程不在该测试覆盖范围内。 |
| 测试充分性与 UX 验收审查 Agent | 天气输入与反射探针 | `PASS` | 保留 F6 天气切换和 HDRI 绑定检查，新增两种天气下的探针刷新模式断言。实际反射内容尚未核验。 |
| 测试充分性与 UX 验收审查 Agent | 角色轮廓、中文 HUD、引导与镜头稳定 | `NA` | 所附增量可确认界面状态和相机转向响应，未提供可直接查看的同版画面或连续帧证据，无法判断角色可见性、文字清晰度、引导表现及镜头舒适性。 |
| 测试充分性与 UX 验收审查 Agent | 双天气画质、天际线及安全屋曝光 | `NA` | 当前体验证据为 L1，所附快照未包含可供目检的 PNG，无法确认穿模、曝光、光晕和远景遮挡效果。 |
| 测试充分性与 UX 验收审查 Agent | 点击建造与战斗反馈 | `NA` | 本次视觉专项未要求新增建造功能，增量未涉及战斗反馈逻辑。 |
| 测试充分性与 UX 验收审查 Agent | 既有回归与独立构建 | `PASS` | 所附回归报告显示 69 项测试全部通过。Windows x64 构建与冷启动按约定留至 release 阶段。 |

## 三、独立审查结论

### 代码规范与可维护性审查 Agent（`pass` · 33972ms）

本轮增量审查未发现阻塞性代码缺陷。生产场景已改为直接调用相机配置入口，PlayMode 测试补充了菜单点击、车库步行往返及载具操控。仍有两项非阻塞改进建议。所附执行摘要报告 EditMode 51/51、PlayMode 18/18 通过，实机画面效果尚未核验。

- **[BUG-R2-01 · minor/verification_gap] `PROBE_REGION_ASSERTIONS` 新增探针测试未校验三个区域的身份及覆盖范围**（`Assets/Tests/PlayMode/NeonDistrictVisualRuntimeTests/VisualDistrictRuntimeTests.cs`，已核对 Assets/Tests/PlayMode/NeonDistrictVisualRuntimeTests/VisualDistrictRuntimeTests.cs:175） 现有数量断言要求三个探针，新增 CheckProbes 仅比较刷新方式和时间切片。建议分别核对主路口、商业广场、工业码头的唯一探针、启用状态及预期空间覆盖，并在天气切换后复查。
- **[BUG-R2-02 · detail/code_defect] `PROBE_INVALID_POSITION_DIAGNOSTIC` 探针位置参数异常被错误归因于覆盖尺寸**（`Assets/Scripts/World/NeonDistrictVisualSetup.cs`，已核对 Assets/Scripts/World/NeonDistrictVisualSetup.cs:74） 新增位置有限性检查与尺寸检查共用异常。建议分开校验，使非法 position 抛出对应参数名和错误说明。

### 业务与需求一致性审查 Agent（`pass` · 24482ms）

本轮增量审查未发现阻塞性业务缺陷。生产场景已统一调用相机配置，新增 PlayMode 用例覆盖菜单点击、步行进出安全屋、上车驾驶、自由观察与天气切换。所附执行报告显示 EditMode 51/51、PlayMode 18/18 通过。实机画质及完整体验仍缺少可直接核验的证据，本结论仅适用于本轮增量审查。

- 本次未报告阻塞或建议项。

### 安全与工程架构审查 Agent（`pass` · 19760ms）

本轮增量审查未发现阻塞性安全或架构缺陷。生产场景已改为直接调用相机配置入口，PlayMode 补充了菜单点击、车库往返及驾驶输入验证。现有执行摘要报告 EditMode 51/51、PlayMode 18/18 通过。独立包资源保留与实机画面仍待同版验收。

- 本次未报告阻塞或建议项。

### 测试充分性与 UX 验收审查 Agent（`pass` · 27445ms）

本轮增量审查未发现可确认的阻塞缺陷。PlayMode 新增了主菜单点击、步行进出车库、上车和驾驶转向的真实输入覆盖。所附回归报告显示 EditMode 51/51、PlayMode 18/18 通过。反射探针实际刷新、中文 HUD 可读性及实机画面仍需独立核验。

- **[BUG-R2-01 · minor/verification_gap] `UX-PROBE-REFRESH-01` 探针检查尚不能识别天气切换后反射内容未更新**（`Assets/Tests/PlayMode/NeonDistrictVisualRuntimeTests/VisualDistrictRuntimeTests.cs`，已核对 Assets/Tests/PlayMode/NeonDistrictVisualRuntimeTests/VisualDistrictRuntimeTests.cs:173） 新增 CheckProbes 在黄昏和雨夜分别检查刷新模式与时间切片配置。即使探针未完成实际渲染，这些配置仍可能满足断言。建议在有图形设备的同版运行中核对三个区域的探针刷新完成情况，并对照双天气反射画面。

## 四、标准 Bug 清单（三要素：Symptom / Fault / Root Cause）

| Bug ID | 严重度 | 分类 | 目标位置 | 症状（Symptom） | 错误定位（Fault） | 根本原因（Root Cause） |
| --- | --- | --- | --- | --- | --- | --- |
| `BUG-R2-01` | `Sev3` | `verification_gap` | `Assets/Tests/PlayMode/NeonDistrictVisualRuntimeTests/VisualDistrictRuntimeTests.cs` | 三个探针即使集中在同一区域，只要数量和刷新参数符合要求，现有这组断言仍可通过。 | 测试没有将每个探针与指定街区及空间范围关联。 | CheckProbes 遍历组件时仅检查两个枚举属性。 |
| `BUG-R2-02` | `Sev3` | `code_defect` | `Assets/Scripts/World/NeonDistrictVisualSetup.cs` | 传入合法覆盖尺寸及包含 NaN 或 Infinity 的位置时，异常仍指向 coverage，增加调用方排查成本。 | 异常参数名和错误消息无法区分位置异常与尺寸异常。 | 两个参数的校验条件共用固定的 nameof(coverage) 异常。 |
| `BUG-R2-03` | `Sev3` | `verification_gap` | `Assets/Tests/PlayMode/NeonDistrictVisualRuntimeTests/VisualDistrictRuntimeTests.cs` | 现有断言无法区分探针配置正确与反射内容已随天气更新。 | 检查仅覆盖 refreshMode 和 timeSlicingMode。 | 测试没有观察实际渲染完成状态或刷新后的反射内容。 |

## 五、跨轮次 Bug 生命周期追踪（Open → Resolved → Closed）

| Bug ID | 键名 | 严重度 | 当前状态 | 状态轨迹 |
| --- | --- | --- | --- | --- |
| `BUG-R2-01` | `PROBE_REGION_ASSERTIONS` | `Sev3` | **`OPEN`** | R2:open |
| `BUG-R2-02` | `PROBE_INVALID_POSITION_DIAGNOSTIC` | `Sev3` | **`OPEN`** | R2:open |
| `BUG-R2-03` | `UX-PROBE-REFRESH-01` | `Sev3` | **`OPEN`** | R2:open |

## 六、审查总结

[代码规范与可维护性审查 Agent] 本轮增量审查未发现阻塞性代码缺陷。生产场景已改为直接调用相机配置入口，PlayMode 测试补充了菜单点击、车库步行往返及载具操控。仍有两项非阻塞改进建议。所附执行摘要报告 EditMode 51/51、PlayMode 18/18 通过，实机画面效果尚未核验。 | [业务与需求一致性审查 Agent] 本轮增量审查未发现阻塞性业务缺陷。生产场景已统一调用相机配置，新增 PlayMode 用例覆盖菜单点击、步行进出安全屋、上车驾驶、自由观察与天气切换。所附执行报告显示 EditMode 51/51、PlayMode 18/18 通过。实机画质及完整体验仍缺少可直接核验的证据，本结论仅适用于本轮增量审查。 | [安全与工程架构审查 Agent] 本轮增量审查未发现阻塞性安全或架构缺陷。生产场景已改为直接调用相机配置入口，PlayMode 补充了菜单点击、车库往返及驾驶输入验证。现有执行摘要报告 EditMode 51/51、PlayMode 18/18 通过。独立包资源保留与实机画面仍待同版验收。 | [测试充分性与 UX 验收审查 Agent] 本轮增量审查未发现可确认的阻塞缺陷。PlayMode 新增了主菜单点击、步行进出车库、上车和驾驶转向的真实输入覆盖。所附回归报告显示 EditMode 51/51、PlayMode 18/18 通过。反射探针实际刷新、中文 HUD 可读性及实机画面仍需独立核验。
