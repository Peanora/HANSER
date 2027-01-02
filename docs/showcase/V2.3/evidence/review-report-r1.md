# 独立代码审查报告（第 1 轮候选 · 第 1 次审查）

- **审查架构模式**：多 Agent 并行独立审查（4 席并发）
- **候选提交（Git Commit）**：`cf8e96f8a7013789cc79105bbdab6097d445813c`
- **源码摘要（SHA-256）**：`3c269aa108424db4fe0b0733d6fced49b70963ab`
- **实际审查范围**：full；基线 未提供；变更文件 未提供
- 本轮预估首批请求 6 次，输入约 584866 tokens。恢复 0 个已核验分片。
- 本轮计入 6 次请求，运行累计 6 次（未设上限）。输入 621034 tokens（未设上限），输出 56091 tokens（未设上限）。用量未完整返回 0 次。
- **跨运行清单保存**：saved（未提供运行绑定时不猜测归属）
- **目标仓库自有测试（`node scripts/run-unity-tests.mjs`）**：通过（exit 0）
- **最终审查裁决**：`pass` → **通过并放行封包（accepted）**
- **历史阻塞缺陷待验证**：无（缺关联测试或同版关闭证据时不能放行；应补验，不应无依据改写业务代码）
- **开放阻塞项**：0 项（代码缺陷 0 / 测试缺口 0），非阻塞建议 6 项

## 一、FTR 评审质量度量（WPS & 缺陷密度 DD）

| 指标 | 数值 | 说明 |
| --- | --- | --- |
| 工作产品规模（WPS） | `21384 SLOC (21.384 KLOC)` | 业务源码有效代码行数 |
| Errmajor / Errminor / 待分类 | 0 / 0 / 6 | 按返工轮次或改动行数分类；缺数据不按严重性代填 |
| Ep / Ea / Er / Ereview | 975 / 458871 / 未提供 / 未提供 | Agent毫秒，不是人时；Ea为并行席位耗时之和，Ereview = Ep + Ea + Er，任一未知则总量未知 |
| 缺陷密度（DD = Err_tot / KLOC） | **`0.28 缺陷/KLOC`** | 仅计算有源码证据的问题；无源码规模则未知 |
| 跨运行基线 | 未提供，样本 0 | 只使用已记录且完整的审查，不混入未知或未完成记录 |
| 密度核对提示 | 无提示或数据不足 | 不能以偏低密度直接证明审查有遗漏 |

## 二、各席位正式检查清单汇总（FTR Checklist）

| 审查席位 | 检查项 | 结果 | 核验说明 |
| --- | --- | --- | --- |
| 代码规范与可维护性审查 Agent | 纯 Core 程序集引擎隔离 | `PASS` | NeonDistrict.Core.asmdef 启用 noEngineReferences=true 且无外部引用；CoreTypes.cs 仅依赖 System 与 System.Collections.Generic。 |
| 代码规范与可维护性审查 Agent | MonoBehaviour 生命周期与静态状态重置 | `PASS` | NeonDistrictBootstrap 通过 SubsystemRegistration 重置静态单例并注销 SceneManager.sceneLoaded；RuntimeFocusState.OnDestroy 恢复 Cursor 与 Time.timeScale；ContractWorldOrchestrator 在 OnEnable/OnDisable 维护 ActiveOrchestrators 并在 OnDestroy 清理合约实体与 PlayableGraph。 |
| 代码规范与可维护性审查 Agent | 编辑器烘焙与构建资源释放 | `PASS` | RealisticAssetCatalogBaker 在 finally 中销毁临时 ScriptableObject/AnimationClip 并关闭附加打开的场景，SerializedObject 均使用 using 释放；NeonDistrictBuildTool 严格校验产物并禁止包含测试程序集。 |
| 代码规范与可维护性审查 Agent | 测试程序集隔离 | `PASS` | NeonDistrictExperienceTests.asmdef 仅包含 Editor 平台、设置 autoReferenced=false 与 TestAssemblies，不会泄漏至播放器构建。 |
| 代码规范与可维护性审查 Agent | 运行时对象与材质内存卫生 | `PASS` | 主流程对象与 PlayableGraph 清理完整；存在两处非阻塞的渐进内存增长点（动态 Material 未显式 Destroy、音效记录列表无上限），已记为 advisory。 |
| 业务与需求一致性审查 Agent | EXP-01 城市动态生态体验（Shard 1：警戒联动、行人避障与受惊逃离、社会车辆避让与绕行） | `PASS` | CityAlertService 提供各警戒等级的行人/车流/巡逻倍率；CityEcologyDirector 周期同步并驱动 CityPedestrianManager、CityTrafficManager 与警方巡逻频率，同时监听枪击与高速车辆威胁广播；行人具备避障、让行与受惊逃离恢复，社会车辆具备行人/路障让行与路障绕行。 |
| 业务与需求一致性审查 Agent | EXP-02 「暗线追踪」合约体验（Shard 1：状态机、尾随控距模型与双分支报酬/声望/价格结算） | `PASS` | ContractStateMachine 与 ShadowTrailContractModel 完整实现 Accepted→Tailing→StealthInvestigate→IntelAcquired→ChoicePending→Extracting→Completed 状态流转、近距怀疑（Suspicious/Rerouting/Fleeing）与远距跟丢判定；SettleShadowTrail 对 DeliverToEmployer/SellToRival 分别结算黑钱/合法奖金、双势力声望及 TradePriceModifierService 价格修正，并具备 runId 与幂等键防重发。 |
| 业务与需求一致性审查 Agent | EXP-03 动态追捕与脱战体验（Shard 1 协作接口） | `NA` | 追捕拦截、掩体与换车控制主逻辑位于 Shard 2；Shard 1 中 CityTrafficManager 已提供可换乘社会车辆标记与最近可换乘车辆查询（TryFindNearestSwappableVehicle），CityEcologyDirector 已向追捕系统同步警戒与巡逻倍率。 |
| 业务与需求一致性审查 Agent | EXP-04 战术地图信息可读性 | `NA` | 小地图与 HUD 渲染脚本不在 Shard 1 分配范围内，由其他分片审查。 |
| 业务与需求一致性审查 Agent | EXP-05 兼容性、账本准确性与交付质量（Shard 1：V2.2/V1 存档兼容、幂等与总账守恒） | `PASS` | SaveSlotEnvelope 保留 SHA-256 校验与 V1→V2 迁移，对 V2.2 历史存档缺失的 V2.3 字段（行人/车流倍率、暗线追踪状态、交易价格修正）安全补齐默认值；GameDomainSession 完整快照与恢复合同历史、已结算 runId、总账与事件日志。Windows x64 独立打包按规则于 release 阶段执行。 |
| 业务与需求一致性审查 Agent | EXP-01 城市动态生态体验 | `PASS` | GameRuntimeCoordinator 正确初始化并绑定 CityPedestrianManager、CityTrafficManager、CityEcologyDirector 与 WeaponCombat/VehicleMount/CityAlert，CityRoadblockDirector 与 WantedPursuitDirector 均随警戒等级同步巡逻与路障密度。 |
| 业务与需求一致性审查 Agent | EXP-02 「暗线追踪」合约体验 | `PASS` | ShadowTrailWorldController 与 ShadowTrailTargetVehicle 完整实现接取→近距怀疑/远距跟丢/目标变道与逃离/按 R 重试→隐蔽掩体或蹲伏调查→[1]/[2] 或战术面板双分支交付（出售敌对触发通缉热度）→撤离结算全流程。 |
| 业务与需求一致性审查 Agent | EXP-03 动态追捕与脱战体验 | `PASS` | WantedPursuitDirector 实现基于玩家速度的方向预判拦截（ComputeInterceptPoint）、脱离视野后的末次位置区域搜索，以及换车伪装（VehicleSignatureId 变更降视野与加速脱战）、掩体隐蔽（WorldCoverSpot.ConcealsFrom）与绕行耗尽搜索三种稳定脱战路径。 |
| 业务与需求一致性审查 Agent | EXP-04 战术地图信息可读性 | `PASS` | GameRuntimeCoordinator 在 SyncHudSnapshot 中完整填充步行/驾驶状态、动态导航路径点、已发现警车/SWAT 位置、搜索区域圆心/半径/倒计时、活跃道路封锁点及暗线追踪目标与合约阶段提示。 |
| 业务与需求一致性审查 Agent | EXP-05 兼容性、账本准确性与交付质量 | `PASS` | GameRuntimeCoordinator 的存档/读档与重绑流程完整恢复合约进度、警戒等级、天气、掩体注册与载具状态，EditMode 90/90 与 PlayMode 52/52 全部通过，独立构建按 SRC-39 归属 release 阶段验收。 |
| 安全与工程架构审查 Agent | 程序集边界与 Editor/Runtime 隔离 | `PASS` | NeonDistrictExperienceTests.asmdef 仅包含 Editor 平台并设置 autoReferenced=false 与 TestAssemblies；Core 层 ExternalConfigCatalog 与 SaveSlotEnvelope 保持纯 C# 无 UnityEngine/UnityEditor 依赖；NeonDistrictBuildTool 明确校验独立构建不包含 IncludeTestAssemblies。 |
| 安全与工程架构审查 Agent | 序列化与存档完整性及 V2.2 兼容性 | `PASS` | SaveSlotEnvelope 使用键排序规范化 JSON 计算 SHA-256 并在反序列化前强制校验槽位与摘要，拒绝负数余额/异常剩余时间/非有限浮点；对 V2.2 缺失的 tradePriceModifiers、shadowTrail 与城市警戒行人/车流密度倍率均提供安全回退默认值。 |
| 安全与工程架构审查 Agent | 独立构建 Shader、资产保留与构建安全 | `PASS` | NeonDistrictBuildTool 与 RealisticAssetCatalogBaker（含 BuildPlayerProcessor 预处理）强制校验 bakedWorld 绑定、非空壳目录、14 个动画片段、4 个内嵌 URP/Skybox/Particle 模板材质及着色器，防止独立构建裁剪；PrepareIsolatedProject 限制仅在隔离工程写入并拒绝 ReparsePoint 链接写入。 |
| 安全与工程架构审查 Agent | 输入安全、配置校验与运行时边界 | `PASS` | ExternalConfigCatalog 与 game_catalog.json 校验了核心经济、警戒档位密度倍率及暗线追踪距离/计时/报酬边界；GameRuntimeCoordinator 在 OnApplicationFocus(false) 时清除载具输入，复用接单幂等键，并在 SubsystemRegistration 重置静态钩子。 |
| 测试充分性与 UX 验收审查 Agent | PlayMode 真实输入链与交互覆盖 | `PASS` | V23EndToEndExperiencePlayModeTests 通过 ExperienceInputProbe 覆盖主菜单点击、鼠标环视、左键开火、M/ESC/R/1/2/E/F9 与 W 移动/驾驶及暂停菜单存读档；仅暗线尾随距离段采用 PositionPlayer + StepSimulation 加速，已列为建议项。 |
| 测试充分性与 UX 验收审查 Agent | 美术轮廓、角色可见性与镜头稳定 | `PASS` | EXP-01 PlayMode 验证 SwatOperator_Model 视锥可见、人形骨骼直立落地、鼠标环视转角与阻尼收敛，并同步截取非空白 PIE 截图（本只读快照不含 PNG 文件，仅核对代码与测试断言）。 |
| 测试充分性与 UX 验收审查 Agent | HUD 可读性、中文语言与战术地图信息 | `PASS` | GameplayHudPanel 与三大终端面板均使用规范中文文本，验证了 pixelPerfect 与动态中文字体；小地图支持步行 55m / 驾驶 115m 平滑缩放、动态导航折线、警车/路障标记与区域搜索圈高亮。 |
| 测试充分性与 UX 验收审查 Agent | 点击操作、入门引导与无盲记热键 | `PASS` | GameRuntimeCoordinator 与 GameplayHudPanel 提供动态操作引导、底部快捷键栏与情境按键提示（E/R/1-2），TacticalMapContractPanel 同时提供暗线双分支对比卡片与可点击按钮，不依赖盲记热键。 |
| 测试充分性与 UX 验收审查 Agent | 战斗反馈与生态/警戒联动 | `PASS` | 开火/近战/命中均通过 HandleShotAccepted/HandleHitConfirmed 触发准星下方反馈并驱动行人惊慌逃离；V23CityEcologyPlayModeTests 与 E2E 验证了行人避障、车流路障绕行及警戒等级密度联动。 |
| 测试充分性与 UX 验收审查 Agent | PlayMode 真实输入链（生态、追捕、地图与热键） | `PASS` | V23TacticalMapAndPursuitUiPlayModeTests 与 V23DynamicPursuitPlayModeTests 已通过 InputSystem 验证左键开火触发惊慌、E 键上下车与换车伪装、W 键直行拦截、M/ESC 战术地图、F9 审计面板及 1/2/R 合约交互，仅尾随控距与绕行脱战段存在瞬移/步进捷径（记为 advisory）。 |
| 测试充分性与 UX 验收审查 Agent | HUD 可读性、中文文案与焦点/光标稳定 | `PASS` | V23TacticalMapAndPursuitUiPlayModeTests 校验了步行/驾驶小地图中文标签、警戒路障/警车/搜索区雷达标记，以及 MainMenu、GameplayHud、TacticalMap、F9 面板切换时的 CursorLockMode、Cursor.visible 与 Time.timeScale 一致性。 |
| 测试充分性与 UX 验收审查 Agent | V2.2 存档兼容、经济账本守恒与核心回归测试 | `PASS` | 7 个 EditMode 测试与 V22LegacySaveAndV23RoundTripPersistence_InProductionScene 充分覆盖了 V1/V2.2 存档兼容、篡改回滚、双账本守恒、确定性事件重放与 F9 全绿校验。 |
| 测试充分性与 UX 验收审查 Agent | 美术轮廓、镜头稳定与战斗视觉表现 | `NA` | 本分片仅包含自动化测试脚本，未覆盖运行时渲染、UI 布局与角色/场景实现文件，相关核查由其他分片负责。 |

## 三、独立审查结论

### 代码规范与可维护性审查 Agent（`pass` · 75524ms）

所分配分片（构建工具、目录烘焙器、核心数据模型、合约世界编排器、场景引导器及 EditMode 体验测试程序集）整体可维护性与生命周期管理良好：Core 程序集保持严格引擎隔离（noEngineReferences=true），静态状态与场景事件在关闭域重载场景下具备清理机制，PlayableGraph 与临时编辑器资源均在清理路径或 finally 中释放，未发现阻塞性代码缺陷；仅记录两项低优先级资源/内存卫生建议。

- **[BUG-R1-01 · minor/code_defect] `contract_orchestrator_runtime_material_cleanup` ContractWorldOrchestrator 动态创建的 Material 未随合约清理显式销毁**（`Assets/Scripts/Gameplay/Contracts/ContractWorldOrchestrator.cs`，已核对 Assets/Scripts/Gameplay/Contracts/ContractWorldOrchestrator.cs:1151） SpawnObjectiveMarker、SpawnGarageHeistPowerBox、SpawnGarageHeistRollerDoor、SpawnHeistTargetVehicle 与 SpawnBreachBurstVfx 每次生成均通过 RealisticAssetCatalog.CreateEmissiveMaterial/CreateUrpPbrMaterial 实例化新的 Material，但 CleanupAllWorldContractObjects 仅销毁 GameObject，未追踪并销毁这些动态 Material 实例；长时间反复接取/放弃合约会导致原生 Material 滞留至场景卸载或 Resources.UnloadUnusedAssets。
- **[BUG-R1-02 · minor/code_defect] `urban_audio_records_unbounded_growth` UrbanAudioController 音效触发记录列表无上限增长**（`Assets/Scripts/Gameplay/Core/NeonDistrictBootstrap.cs`，已核对 Assets/Scripts/Gameplay/Core/NeonDistrictBootstrap.cs:250） UrbanAudioController.Record 每次播放脚步声、交互音或 UI 切换音都会向 _records 追加 AudioTriggerRecord 且无容量上限或清理接口。在长时间实机游玩中列表会持续增长，建议保留分类计数或改为定长环形缓冲以兼顾测试查询与内存卫生。

### 业务与需求一致性审查 Agent（`pass` · 151396ms）

[分片 1/2] Shard 1（12 个核心领域与街区生态脚本）审查通过：城市动态生态、暗线追踪合约状态机与双分支结算、声望与后续交易价格修正、以及 V1/V2.2 存档兼容与总账守恒逻辑均与需求及 experienceContract 一致，未发现阻塞性业务缺陷。；[分片 2/2] 本分片（Shard 2/2）涵盖「暗线追踪」世界运行时、动态追捕与掩体脱战、路障联动、载具上下车与签名追踪、世界掩体地标及运行时协调器。经逐文件核对，核心玩法循环、双分支交付、三种追捕脱战手段、战术小地图态势数据同步及存档重绑逻辑均与 V2.3 需求及 EXP-01 至 EXP-05 一致，未发现阻塞性业务或一致性缺陷。

- 本次未报告阻塞或建议项。

### 安全与工程架构审查 Agent（`pass` · 70849ms）

安全与工程架构审查通过：程序集边界隔离清晰（Editor 测试程序集仅限 Editor 平台且独立构建禁止包含测试程序集）；存档信封坚持规范化 JSON 与 SHA-256 摘要先验校验并完整兼容 V2.2 历史存档与 V2.3 新增字段；独立构建流水线与资产烘焙预处理强制校验烘焙场景绑定、14 个动画片段、URP/Skybox/Particles 模板材质与着色器保留，并阻断符号链接写入；运行时协调器具备失焦清输入、幂等键复用与域重载静态状态重置。发现 1 项非阻塞建议项（协调器销毁时未退订外部挂载的 ContractOrchestrator 匿名委托）。

- **[BUG-R1-01 · minor/code_defect] `coordinator-unsubscribed-contract-orchestrator-lambdas` GameRuntimeCoordinator 销毁时未退订 ContractOrchestrator 匿名事件监听**（`Assets/Scripts/UI/Core/GameRuntimeCoordinator.cs`，已核对 Assets/Scripts/UI/Core/GameRuntimeCoordinator.cs:562） GameRuntimeCoordinator 在 WireCrossSystemEvents 中使用匿名委托订阅 ContractOrchestrator 的事件，而 ContractOrchestrator 可能复用自生命周期更长的 Bootstrap.ContractOrchestrator；在 OnDestroy 中未退订这些回调，若在测试或场景切换期间单独销毁协调器实例，可能产生悬空委托回调。

### 测试充分性与 UX 验收审查 Agent（`pass` · 161102ms）

[分片 1/2] 本分片覆盖 UI 运行时协调器、HUD/战术地图/军械库/银行洗钱面板及 V2.3 体验与生态测试。PlayMode 端到端测试通过真实 InputSystem 输入链验证了主菜单开局、鼠标环视与镜头阻尼、左键开火惊慌、载具上下车与行驶、合约接取/重试/双分支交付/撤离结算、F9 审计与 V2.2 存档兼容；HUD 全中文排版清晰、无强迫盲记热键，动态小地图缩放与追捕/尾随预警信息完整，未发现阻塞性代码缺陷或 UX 硬伤。；[分片 2/2] 分片 2/2 覆盖的 3 个 V2.3 PlayMode 测试与 7 个 EditMode 核心回归测试全部通过（EditMode 90/90、PlayMode 52/52），真实输入链覆盖了鼠标开火触发行人惊慌、E 键上下车与换车伪装、W 键驾驶与步行进掩体、M/ESC/F9/1/2/R 键位及焦点/光标/时间缩放状态；未发现阻断性缺陷，仅存在 2 项建议级 PlayMode 测试验证缺口（尾随与绕行脱战段使用瞬移/步进仿真替代连续驾车操作）。

- **[BUG-R1-01 · minor/verification_gap] `v23-e2e-shadowtrail-tailing-teleport-sim` EXP-02 端到端测试中尾随控距段未以真实驾车输入驱动**（`Assets/Tests/PlayMode/NeonDistrictExperienceRuntimeTests/V23EndToEndExperiencePlayModeTests.cs`，已核对 Assets/Tests/PlayMode/NeonDistrictExperienceRuntimeTests/V23EndToEndExperiencePlayModeTests.cs:494） V23EndToEndExperiencePlayModeTests.RunShadowTrailBranchesStage 在近距怀疑、目标变道逃离和隐蔽调查阶段通过 PositionPlayer 瞬移步行位置并循环调用 st.StepSimulation(0.1f) 推进状态，而非上车通过真实驾驶输入尾随目标车辆。鉴于 EXP-03/EXP-04 已覆盖真实上车与 W 键驾驶，且 EXP-02 已覆盖真实 M/ESC/R/1/2/E 输入与双分支结算，此项不构成阻塞，建议后续补充一段真实驾车尾随控距的回归断言。
- **[BUG-R1-01 · minor/verification_gap] `v23-shadow-trail-playmode-tailing-bypass` 「暗线追踪」PlayMode 尾随与潜行调查测试绕过驾车输入与逐帧 Update 驱动**（`Assets/Tests/PlayMode/NeonDistrictPlayModeTests/V23ShadowTrailContractPlayModeTests.cs`，已核对 Assets/Tests/PlayMode/NeonDistrictPlayModeTests/V23ShadowTrailContractPlayModeTests.cs:161） V23ShadowTrailContractPlayModeTests 在近距怀疑/变线/逃离及双分支端到端用例中未通过真实输入驾驶载具尾随目标，而是在同步循环中反复调用 PositionPlayer 与 ShadowTrailWorldController.StepSimulation，并通过 ForceArriveAtDealSiteAndStartInvestigation 跳过实际尾随到达流程；虽已通过真实 R/1/2/E 键验证重试、分支选择与结算，但 EXP-02 的连续驾车控距链路仍缺乏端到端输入实测覆盖。
- **[BUG-R1-02 · minor/verification_gap] `v23-dynamic-pursuit-detour-teleport-shortcut` 动态追捕换车与绕行街区脱战测试通过瞬移脱离搜索区而非连续驾车绕行**（`Assets/Tests/PlayMode/NeonDistrictPlayModeTests/V23DynamicPursuitPlayModeTests.cs`，已核对 Assets/Tests/PlayMode/NeonDistrictPlayModeTests/V23DynamicPursuitPlayModeTests.cs:449） V23DynamicPursuitPlayModeTests 的 Stage3 与 Stage5 虽使用了真实 E 键上/下车和 W 键短距行驶，但脱离警方视野与驶出搜索区的位移均通过 sedan.TeleportAndReset 直接瞬移完成，且配合 SetDecaySpeedMultiplier(45f/60f) 加速冷却，未覆盖玩家在街区道路上连续转向驾驶摆脱追捕的物理与避障表现。

## 四、标准 Bug 清单（三要素：Symptom / Fault / Root Cause）

| Bug ID | 严重度 | 分类 | 目标位置 | 症状（Symptom） | 错误定位（Fault） | 根本原因（Root Cause） |
| --- | --- | --- | --- | --- | --- | --- |
| `BUG-R1-01` | `Sev3` | `code_defect` | `Assets/Scripts/Gameplay/Contracts/ContractWorldOrchestrator.cs` | 多次执行或重开合约后，动态创建的自发光/PBR Material 未在合约清理阶段立即释放。 | 动态实例化的 Material 未加入托管列表在 ClearCurrentObjectiveVisual/CleanupAllWorldContractObjects 中销毁或按色值缓存复用。 | Unity 销毁 GameObject 不会自动释放通过 new Material 创建的材质实例，当前类仅追踪 _spawnedObjects 与 _guardGraphs。 |
| `BUG-R1-02` | `Sev3` | `code_defect` | `Assets/Scripts/Gameplay/Core/NeonDistrictBootstrap.cs` | 持续移动和交互时 _records 列表容量单调递增。 | Record 方法无界追加元素，缺少容量上限控制。 | 为测试断言记录全部触发事件而使用无上限 List<AudioTriggerRecord>。 |
| `BUG-R1-03` | `Sev3` | `code_defect` | `Assets/Scripts/UI/Core/GameRuntimeCoordinator.cs` | 协调器销毁后若 Bootstrap.ContractOrchestrator 仍触发阶段更新或结束事件，可能调用已销毁协调器的 RefreshAllPanels。 | WireCrossSystemEvents 使用无法退订的匿名委托注册 ContractOrchestrator 事件，且 OnDestroy 缺少对应退订逻辑。 | 事件注册采用了内联 lambda 而非具名方法，导致 OnDestroy 无法对称移除订阅。 |
| `BUG-R1-04` | `Sev3` | `verification_gap` | `Assets/Tests/PlayMode/NeonDistrictExperienceRuntimeTests/V23EndToEndExperiencePlayModeTests.cs` | EXP-02 尾随阶段测试绕过了玩家实际驾驶载具跟踪目标车辆的物理移动链路。 | 测试在循环中直接调用 PositionPlayer 与 ShadowTrailWorldController.StepSimulation 推进近距怀疑与逃离状态。 | 为缩短 PlayMode 端到端测试耗时并确保确定性，测试对尾随控距段采用了显式步进仿真。 |
| `BUG-R1-05` | `Sev3` | `verification_gap` | `Assets/Tests/PlayMode/NeonDistrictPlayModeTests/V23ShadowTrailContractPlayModeTests.cs` | EXP-02 合约尾随控距与潜行调查阶段的 PlayMode 测试未经过载具驾驶物理与 MonoBehaviour 逐帧驱动链路。 | 测试在同步循环内直接调用 PositionPlayer 瞬移玩家并显式调用 st.StepSimulation(0.1f) 推进怀疑度与变线状态，端到端用例还调用了 ForceArriveAtDealSiteAndStartInvestigation 跳过尾随路程。 | 为保证 PlayMode 自动化测试的确定性并缩短执行时间，测试对尾随控距与潜行进度采用了显式步进仿真和瞬移定位。 |
| `BUG-R1-06` | `Sev3` | `verification_gap` | `Assets/Tests/PlayMode/NeonDistrictPlayModeTests/V23DynamicPursuitPlayModeTests.cs` | EXP-03 绕行街区与换车脱战的 PlayMode 测试未验证玩家实际驾车绕出警方搜索圈的物理行驶过程。 | 测试在触发追捕后调用 sedan.TeleportAndReset 将载具和玩家直接传送至搜索区外并大幅调高衰减倍率，绕过了真实驾驶脱战路径。 | 为避免自动化测试在复杂街区长时间寻路驾驶导致超时或不稳定，测试使用瞬移与倍率加速替代实际绕行行驶。 |

## 五、跨轮次 Bug 生命周期追踪（Open → Resolved → Closed）

| Bug ID | 键名 | 严重度 | 当前状态 | 状态轨迹 |
| --- | --- | --- | --- | --- |
| `BUG-R1-01` | `contract_orchestrator_runtime_material_cleanup` | `Sev3` | **`OPEN`** | R1:open |
| `BUG-R1-02` | `urban_audio_records_unbounded_growth` | `Sev3` | **`OPEN`** | R1:open |
| `BUG-R1-03` | `coordinator-unsubscribed-contract-orchestrator-lambdas` | `Sev3` | **`OPEN`** | R1:open |
| `BUG-R1-04` | `v23-e2e-shadowtrail-tailing-teleport-sim` | `Sev3` | **`OPEN`** | R1:open |
| `BUG-R1-05` | `v23-shadow-trail-playmode-tailing-bypass` | `Sev3` | **`OPEN`** | R1:open |
| `BUG-R1-06` | `v23-dynamic-pursuit-detour-teleport-shortcut` | `Sev3` | **`OPEN`** | R1:open |

## 六、审查总结

[代码规范与可维护性审查 Agent] 所分配分片（构建工具、目录烘焙器、核心数据模型、合约世界编排器、场景引导器及 EditMode 体验测试程序集）整体可维护性与生命周期管理良好：Core 程序集保持严格引擎隔离（noEngineReferences=true），静态状态与场景事件在关闭域重载场景下具备清理机制，PlayableGraph 与临时编辑器资源均在清理路径或 finally 中释放，未发现阻塞性代码缺陷；仅记录两项低优先级资源/内存卫生建议。 | [业务与需求一致性审查 Agent] [分片 1/2] Shard 1（12 个核心领域与街区生态脚本）审查通过：城市动态生态、暗线追踪合约状态机与双分支结算、声望与后续交易价格修正、以及 V1/V2.2 存档兼容与总账守恒逻辑均与需求及 experienceContract 一致，未发现阻塞性业务缺陷。；[分片 2/2] 本分片（Shard 2/2）涵盖「暗线追踪」世界运行时、动态追捕与掩体脱战、路障联动、载具上下车与签名追踪、世界掩体地标及运行时协调器。经逐文件核对，核心玩法循环、双分支交付、三种追捕脱战手段、战术小地图态势数据同步及存档重绑逻辑均与 V2.3 需求及 EXP-01 至 EXP-05 一致，未发现阻塞性业务或一致性缺陷。 | [安全与工程架构审查 Agent] 安全与工程架构审查通过：程序集边界隔离清晰（Editor 测试程序集仅限 Editor 平台且独立构建禁止包含测试程序集）；存档信封坚持规范化 JSON 与 SHA-256 摘要先验校验并完整兼容 V2.2 历史存档与 V2.3 新增字段；独立构建流水线与资产烘焙预处理强制校验烘焙场景绑定、14 个动画片段、URP/Skybox/Particles 模板材质与着色器保留，并阻断符号链接写入；运行时协调器具备失焦清输入、幂等键复用与域重载静态状态重置。发现 1 项非阻塞建议项（协调器销毁时未退订外部挂载的 ContractOrchestrator 匿名委托）。 | [测试充分性与 UX 验收审查 Agent] [分片 1/2] 本分片覆盖 UI 运行时协调器、HUD/战术地图/军械库/银行洗钱面板及 V2.3 体验与生态测试。PlayMode 端到端测试通过真实 InputSystem 输入链验证了主菜单开局、鼠标环视与镜头阻尼、左键开火惊慌、载具上下车与行驶、合约接取/重试/双分支交付/撤离结算、F9 审计与 V2.2 存档兼容；HUD 全中文排版清晰、无强迫盲记热键，动态小地图缩放与追捕/尾随预警信息完整，未发现阻塞性代码缺陷或 UX 硬伤。；[分片 2/2] 分片 2/2 覆盖的 3 个 V2.3 PlayMode 测试与 7 个 EditMode 核心回归测试全部通过（EditMode 90/90、PlayMode 52/52），真实输入链覆盖了鼠标开火触发行人惊慌、E 键上下车与换车伪装、W 键驾驶与步行进掩体、M/ESC/F9/1/2/R 键位及焦点/光标/时间缩放状态；未发现阻断性缺陷，仅存在 2 项建议级 PlayMode 测试验证缺口（尾随与绕行脱战段使用瞬移/步进仿真替代连续驾车操作）。
