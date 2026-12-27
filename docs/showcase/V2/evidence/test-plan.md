# 前置测试计划与测试矩阵（Test Plan · 测试左移）：《霓虹街区：法外账本》V2 增量迭代设计规格说明

## 一、分层测试策略（Test Strategy）

- **单元测试（Unit）**：在 Unity EditMode（Assets/Tests/EditMode/NeonDistrictCoreTests）中验证 V2 数据契约、外部配置兼容回退、复式总账动态税率与黑钱禁令、四档街区警戒状态机、黑市车库劫案状态跃迁与失败分支、载具改装/保险理赔与确定性事件重放，以及 V1→V2 无损迁移与防篡改校验。
- **接口与持久化测试（API / SQLite）**：本仓库为 Unity 单机互动游戏，无外部 HTTP 服务；领域服务边界测试对应 GameDomainSession、CityAlertService、ContractStateMachine、VehicleRegistry 与 SaveSlotEnvelope 的公开方法契约与幂等性校验。
- **端到端浏览器测试（Desktop Edge E2E）**：在 Unity PlayMode（NeonDistrictPlayModeTests / NeonDistrictUiIntegrationTests）中通过真实输入链与 Soft Assert 验证动态天气平滑切换及同步 RenderTexture 昼夜对比截图、高警戒主干道路障与载具改装物理同步、黑市车库劫案 3D 四阶段与失败分支、全中文终端/HUD/快捷键交互及 DisableSceneReload 幂等冷启动，并在最终阶段执行 Windows x64 独立 .exe 构建与冷启动验收。

## 二、需求驱动测试矩阵（Test Matrix）

| 用例编号 | 关联需求 | 测试维度 | 输入类型 | 执行视口 | 场景说明 | 预期结果 |
| --- | --- | --- | --- | --- | --- | --- |
| TM-001 | `REQ-001` | V1配置与核心玩法兼容 | `positive` | `editmode` | 加载 V2 game_catalog.json 与缺省 V2 字段的 V1 精简 JSON，并运行 V1 既有全量 EditMode/PlayMode 测试 | 两类配置均成功加载无报错，V1 既有核心玩法与自动化测试 100% 通过零回归 |
| TM-002 | `REQ-002` | 街区四档警戒跃迁与衰减 | `positive` | `editmode` | 连续上报犯罪频次与通缉峰值触发 Low→Medium→High→Lockdown 跃迁，随后推进时间衰减回落 | 警戒等级按四档单调跃迁并在无新犯罪后按规则平滑回落，黑市附加费率、路障与巡逻密度同步变化 |
| TM-003 | `REQ-002` | 黑市动态税率上限边界 | `boundary` | `editmode` | 在最高通缉与戒严（Lockdown）叠加下调用 AccountLedger.LaunderDirtyMoney | 洗钱手续费随警戒档位单调上浮且严格不超过渠道 MaxFeeRate，总账恒等式误差为 0 |
| TM-004 | `REQ-002` | 高警戒正规商店限购拦截 | `negative` | `playmode` | 在 High/Lockdown 警戒下尝试于正规商店购买高危装备（如 wpn_ak47、armor_heavy），并在回落至 Low/Medium 后重购 | 高警戒/戒严期间明确展示中文限购提示并拦截扣款，警戒回落后恢复正常可购 |
| TM-005 | `REQ-002` | 主干道警方路障与巡逻联动 | `positive` | `playmode` | 警戒升至 High/Lockdown 时刷新主干道临时路障与巡逻密度，随后降至 Low 清理 | 高警戒时主干道可见实体路障且不阻塞安全屋入口与玩家出生点，降级后路障清理归零 |
| TM-006 | `REQ-003` | 黑市车库劫案四阶段正常结算 | `positive` | `playmode` | 接取 contract_garage_heist 托管保证金，依次完成断电干扰→破拆卷帘门→驾驶目标载具冲卡→安全屋交车结算 | 四阶段按序推进，破拆与冲卡触发视听反馈，结算后退还保证金、发放奖励、更新势力声望且总账守恒 |
| TM-007 | `REQ-003` | 车库劫案非法跳阶段拒绝 | `negative` | `editmode` | 在断电干扰阶段直接尝试推进至安全屋交车或结算 | 状态机返回 ContractErrors.InvalidStageTransition，合约阶段与账本余额保持不变 |
| TM-008 | `REQ-003` | 车库劫案中途放弃与载具损毁失败分支 | `negative` | `playmode` | 分别在执行/冲卡阶段触发中途放弃与目标载具耐久归零，并重复提交同一幂等键 | 两条失败分支均按规则罚没保证金、扣减声望并联动载具扣押/损毁，残留实体归零，幂等重试不重复扣费 |
| TM-009 | `REQ-004` | 载具改装购买与运行时物理同步 | `positive` | `playmode` | 在安全屋车库终端购买强化装甲、氮气扩容与车辆保险，并部署载具验证属性 | 合法资金正确扣款并入复式总账，载具 MaxDurability 与 NitroCapacity 即时提升，保险状态生效 |
| TM-010 | `REQ-004` | 改装与投保非法支付/重复购买拦截 | `negative` | `editmode` | 尝试使用黑钱（AccountType.Dirty）购买改装或保险，以及对已拥有升级重复购买 | 黑钱支付返回 LedgerErrors.DirtyMoneyForbidden，重复购买被拒绝，账本与载具状态无污染 |
| TM-011 | `REQ-004` | 投保与未投保车辆修车/赎回理赔对照 | `positive` | `playmode` | 对比投保车辆与未投保车辆在街头损毁修车及警方扣押赎回时的费用结算、UI 明细与事件重放 | 投保车辆按条款减免部分修车费/赎回罚金并展示原价/减免/净额，未投保全额支付，总账守恒且重放一致 |
| TM-012 | `REQ-005` | 晴朗黄昏与霓虹雨夜平滑切换及截屏对比 | `positive` | `playmode` | 在安全屋休息、暂停设置及按 F6 快捷键触发天气切换，使用同步相机 RenderTexture 截取两态画面 | HDRI 天空、方向光色温/强度、霓虹与路灯自发光、雨滴粒子、湿润路面反光与雨夜音效同步生效，两帧色温/亮度差异可量化且场景清晰无黑屏 |
| TM-013 | `REQ-005` | 高频连续切换天气幂等边界 | `boundary` | `playmode` | 在过渡未完成时连续多次触发 F6 与设置切换按钮 | 插值平滑反向收敛至最新目标状态，无闪烁、无空引用异常或音效叠加失控 |
| TM-014 | `REQ-006` | V1历史存档无损迁移至V2 | `persistence` | `editmode` | 加载 schemaVersion=1 与缺失 V2 字段的 V1 版 schemaVersion=2 合法存档，检验恢复后数据与审计汇总 | 自动补齐默认警戒等级（Low）及载具改装/保险字段，原有余额、流水、声望、载具与事件日志 100% 保留且总账与重放审计通过 |
| TM-015 | `REQ-006` | 被篡改V1存档拦截拒绝 | `security` | `editmode` | 篡改 V1 历史存档中的余额、流水或 SHA-256 摘要后尝试加载 | 迁移前即被完整性校验拒绝，返回明确错误提示且不破坏当前有效内存会话 |
| TM-016 | `REQ-007` | V1+V2全量自动化回归与独立构建冷启动 | `positive` | `player` | 执行 `node scripts/run-unity-tests.mjs` 并通过 NeonDistrictBuildTool 输出 Windows x64 独立 .exe 后冷启动验证 | EditMode 与 PlayMode 测试 100% 通过，独立 .exe 构建 errors==0 且可冷启动进入可玩场景无崩溃 |
| TM-017 | `NFR-001` | Unity 6000.6 API 兼容性与迁移成功率 | `positive` | `editmode` | 全工程编译检查与多样本 V1 存档迁移测试 | 零 CS0619 等 Unity 6000.6 废弃 API 编译错误，合法 V1 存档迁移成功率 100% |
| TM-018 | `NFR-002` | V1/V2存档防篡改校验 | `security` | `editmode` | 分别对 V1 旧存档与 V2 新存档执行单字节篡改并尝试加载 | 被篡改 V1/V2 存档拦截率 100%，无脏数据加载 |
| TM-019 | `NFR-003` | 全链路复式总账零误差与重启读档一致 | `persistence` | `playmode` | 连续执行动态税率洗钱、车库劫案多分支、改装投保与保险理赔后保存，新建会话读档并核查审计汇总 | LedgerReport.Discrepancy==0，ReplayReport.IsConsistent==true，重启读档后余额与流水完全一致 |
| TM-020 | `NFR-004` | 1080p动态天气性能与3D场景可读性 | `boundary` | `playmode` | 在 1080p 下切换晴朗黄昏与霓虹雨夜并移动/驾驶，采样帧率与同步 RenderTexture 画面 | 切换流畅无卡死或黑屏，角色轮廓、目标载具、路障与安全屋地标在两种天气下均清晰可辨 |
| TM-021 | `NFR-005` | DisableSceneReload冷启动、输入链与F9默认收起 | `positive` | `playmode` | 重复触发 AfterSceneLoad 幂等引导，实机输入链切换 ESC/终端验证锁定状态并检查 F9 面板初始状态 | 幂等初始化无黑屏，DesiredCursorLockMode/IsCursorLocked 与 Cursor.visible 及 Time.timeScale 严格一致，F9 调试面板默认收起 |

## 三、测试准出标准（Exit Criteria）

1. REQ-001..REQ-007、NFR-001..NFR-005 及 EXP-01..EXP-05 对应的全部核心验收场景均已实测通过且无降级绕过。
2. 通过 `node scripts/run-unity-tests.mjs` 执行的 V1 既有与 V2 新增 EditMode 单元测试 100% 通过，复式总账守恒误差为 0。
3. 全部 PlayMode 实机测试（含 Soft Assert 端到端闭环、同步 RenderTexture 昼夜/雨夜截图对比、真实输入链与 DisableSceneReload 验证）及 Windows x64 独立 .exe 冷启动验证均完整执行且无跳过。
4. 设计评审与代码/资产写范围复核零阻塞缺陷，未违规修改 ProjectSettings/、Packages/、Assets/ExternalAssets/ 或模板 starter 测试。
