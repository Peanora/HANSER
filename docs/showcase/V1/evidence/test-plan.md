# 前置测试计划与测试矩阵（Test Plan · 测试左移）：《霓虹街区：法外账本》技术规格说明书（V1）

## 一、分层测试策略（Test Strategy）

- **单元测试（Unit）**：在 Assets/Tests/EditMode/NeonDistrictCoreTests/（独立 .asmdef）通过 node scripts/run-unity-tests.mjs 运行无头 EditMode 测试，覆盖外部 JSON 配置热加载与非法拦截、复式总账零误差守恒、高频幂等防重、唯一载具四态、三势力声望动态定价、合约阶段机与失败清算、数值上下限与换弹守恒、防篡改原子存档/备份回滚/版本迁移及确定性事件重演。
- **接口与持久化测试（API / SQLite）**：不适用独立 HTTP/REST 服务；以纯 C# 领域服务接口（AccountLedger、VehicleRegistry、FactionReputationService、ContractStateMachine、PlayerCombatModel、AtomicSaveSlotStore、GameDomainSession）及 RealisticAssetRegistry 契约测试替代，验证正常、非法与边界返回码及状态不变式。
- **端到端浏览器测试（Desktop Edge E2E）**：在 Assets/Tests/PlayMode/NeonDistrictPlayModeTests/ 与 NeonDistrictUiIntegrationTests/ 通过 EditorSceneManager.LoadSceneInPlayMode("Assets/Scenes/NeonDistrict.unity") 运行真实 InputSystem 输入链测试（Soft Assert 汇总 failures，使用同步 RenderTexture.ReadPixels 采集截图），并通过 NeonDistrictBuildTool.BuildWindows64 输出 E 盘 Windows x64 独立 .exe 完成冷启动实机主循环与多槽位存读档验收。

## 二、需求驱动测试矩阵（Test Matrix）

| 用例编号 | 关联需求 | 测试维度 | 输入类型 | 执行视口 | 场景说明 | 预期结果 |
| --- | --- | --- | --- | --- | --- | --- |
| TM-001 | `REQ-001` | 工程约束与写实资产只读复用 | `positive` | `editmode` | 校验 RealisticAssetCatalog 全部引用指向 Assets/ExternalAssets/Realistic/ 合法写实资产，排除残缺套件 PBR_Materials/asphalt_05 且场景无纯色方块/低模占位 | 资产目录无缺失引用、未包含 asphalt_05，且建筑/载具/角色/枪械均为外部写实网格与多材质 |
| TM-002 | `REQ-002` | 200m×200m 四大功能街区与可步入安全屋 | `positive` | `playmode` | PlayMode 加载 NeonDistrict.unity 并巡视商业中心广场、公寓巷道区、工业码头区与可步入室内安全屋/地下车库，使用同步 RenderTexture.ReadPixels 采样验证 | 四大功能区地标齐全、四周建筑与路障自然围合无虚空穿帮，角色可步行进入室内安全屋并查看停放载具 |
| TM-003 | `REQ-003` | URP 光照材质保真与分层音效 | `positive` | `playmode` | 在白天/夜间及交互节点触发脚步、引擎、刹车漂移、撞击、枪声、换弹、警笛、警报与界面音效事件并检查 URP 天空盒与光源配置 | HDRI 天空光照、软阴影与路灯/车灯/警灯生效，外部多材质贴图完整，全部音频通道触发对应写实音效剪辑无空引用 |
| TM-004 | `REQ-004` | 第三人称操控与贴地物理 | `positive` | `playmode` | 通过真实 InputSystem 发送 WASD 移动、冲刺、下蹲与跳跃输入并持续采样角色姿态与离地高度 | 角色产生预期位移并直立贴地，无平躺、浮空、陷地或夸张滞空僵直，游玩态逻辑光标锁为 Locked |
| TM-005 | `REQ-004` | 避障镜头防穿模边界 | `boundary` | `playmode` | 操控角色贴近商业区高楼外墙及安全屋室内墙体旋转镜头视角 | 第三人称镜头平滑前推避开墙体碰撞体，相机位置始终位于角色与墙体之间不穿模 |
| TM-006 | `REQ-005` | 三类写实载具差异化驾驶与生态 | `positive` | `playmode` | 依次上车驾驶日常轿车、高速跑车、重装警车执行加速、手刹漂移、氮气加速、撞击车损与下车切换，同时校验道路 AI 交通车与行人巡航 | 三类载具加速度/极速/操控参数符合配置差异，车损耐久扣减并触发视觉/音效反馈，AI 交通车与行人正常移动无卡死 |
| TM-007 | `REQ-005` | 损毁与扣押载具禁驾拦截 | `negative` | `editmode` | 尝试对处于 Damaged 或 Impounded 状态的载具执行出库调度或上车驾驶，并在付费修车/合法资金交罚金赎回后再次尝试 | 未修复或未赎回前严格拦截并拒绝状态切入 StreetActive；完成修车/赎回回到 GarageParked 后可正常出库驾驶 |
| TM-008 | `REQ-006` | 多武器枪战、通缉升级与脱逃消星 | `positive` | `playmode` | 切换步枪/手枪/近战进行越肩瞄准射击并触发工业区安保警报累积 1~5 星通缉，随后驾车脱离警方视线并等待消星倒计时 | 射速/后坐力/准星扩散与护甲生命受击反馈正常，按星级刷出警车与特警围堵，脱战倒计时归零后通缉恢复 0 星 |
| TM-009 | `REQ-007` | 黑钱清洗费率受通缉热度影响 | `positive` | `editmode` | 分别在 0 星与 4 星通缉状态下通过洗钱通道将黑钱折算入账，校验手续费率、冷却时间及三轨账户变动 | 高通缉星级抬高洗钱手续费率，手续费单独记入流水，合法入账金额精确且冷却期内禁止重复提交同一通道 |
| TM-010 | `REQ-007` | 黑钱禁止直接购车或赎车 | `negative` | `editmode` | 在合法银行与随身现金为 0、未清洗黑钱充足的情况下尝试正规购车或缴纳警方扣押罚金 | 交易被原子拒绝并返回明确中文提示，四账户余额与载具状态零变更 |
| TM-011 | `REQ-007` | 三势力声望联动定价与权限 | `positive` | `editmode` | 通过完成合约、违约放弃与攻击势力目标改变街区商会、地下车队、工业武装声望值 | 军械库商店折扣、黑市物价倍率、合约解锁权限与据点敌意等级随声望实时联动更新 |
| TM-012 | `REQ-008` | 三类多阶段分支合约完整闭环 | `positive` | `editmode` | 分别接取加密车队抢运、工业区据点潜入/强攻、高通缉重围突破三类合约，沿准备→执行(潜入/强攻)→撤离→结算完整推进 | 接取时锁定保证金，潜入与强攻分支按规则触发不同警报与收益，结算时退还保证金并发放奖励，合约进入 Completed |
| TM-013 | `REQ-008` | 合约中途放弃、超时与失败原子清算 | `negative` | `playmode` | 在合约执行/撤离阶段分别触发主动中止、倒计时归零超时与玩家失败事件 | 一次性原子完成保证金没收或部分退还、涉案载具转入扣押或损毁、相关势力声望下调并彻底销毁场景目标与路点，无悬挂任务 |
| TM-014 | `REQ-009` | 七态中文 UI 切换与焦点状态机同步 | `positive` | `playmode` | 通过真实输入链依次在主菜单、实机 HUD、大地图合约板、车库终端、军械库、银行洗钱终端、ESC 暂停菜单与 F9 核查面板间切换并执行嵌套 ESC 返回 | F9 默认收起；任意终端打开时按 ESC 先关闭当前终端而非叠加暂停菜单；DesiredCursorLockMode、Cursor.visible、Time.timeScale 严格同步且零面板重叠或软锁 |
| TM-015 | `REQ-009` | 驾驶态与终端切换仪表同步 | `positive` | `playmode` | 玩家上车进入驾驶态后验证 HUD 速度表/氮气/车损浮现，触发暂停或下车返回步行态 | 驾驶仪表仅在驾驶态显示，下车后自动隐藏，上下文键帽提示与焦点状态无串键 |
| TM-016 | `REQ-010` | 外部 JSON 配置热扩展驱动 | `positive` | `editmode` | 修改 Assets/StreamingAssets/Config/game_catalog.json 中的武器射速/载具价格并新增一条合约模板后重新加载 ExternalConfigCatalog | 无需改动核心代码即可生效新参数与新合约条目 |
| TM-017 | `REQ-010` | 缺失或非法外部配置防御 | `negative` | `editmode` | 传入字段缺失、负价格或损坏 JSON 的配置文件调用 ExternalConfigCatalog 加载器 | 加载器明确返回校验失败错误并拒绝污染内存配置，不抛出未捕获崩溃 |
| TM-018 | `REQ-011` | 复式总账恒等式千笔混合流水守恒 | `positive` | `editmode` | 连续执行 1000 笔涵盖赏金、黑钱、洗钱手续费、保证金托管/退还/没收、购车、修车、赎车、买装备与 ATM 存取的混合交易 | 每笔及最终 VerifyConservation() 误差严格为 0，满足 初始总资产 + 全部收入 - 全部支出与手续费/没收 == 现金 + 银行 + 黑钱 + 托管保证金 |
| TM-019 | `REQ-011` | 账户余额不足与负值防御 | `boundary` | `editmode` | 发起超过当前可用现金/银行/黑钱/保证金余额的购车、买装备、取款或托管扣划请求 | 整笔交易原子回滚拒绝，四账户任意时刻均 >= 0 且不产生脏流水 |
| TM-020 | `REQ-011` | 高频连点幂等与重复领奖/购车拦截 | `negative` | `editmode` | 使用相同 IdempotencyKey 高频重复提交合约领奖、购车、洗钱及 ATM 存取请求，并尝试重复购买同一 VehicleId | 仅首笔请求生效，后续重复请求幂等拦截无副作用，总账守恒不受破坏 |
| TM-021 | `REQ-012` | 载具唯一编号与场景防重复刷出 | `negative` | `playmode` | 对已处于 StreetActive 的同一 VehicleId 在车库终端再次触发出库调度，并检测场景中该编号的物理实例数 | 调度被拦截或复用唯一实体，场景中同一 VehicleId 实例数严格 <= 1 |
| TM-022 | `REQ-012` | 合约非法状态跳步与终态复用拦截 | `negative` | `editmode` | 尝试从 Preparation 直接跳至 Settlement 或对已 Completed/Aborted 的合约实例再次推进阶段或领奖 | 状态机拒绝所有非法转移并保持原状态与资金不变 |
| TM-023 | `REQ-013` | 核心数值上下限严格钳制 | `boundary` | `editmode` | 向生命、护甲、通缉星级(0~5)、势力声望、弹匣与备弹施加超上限正值与负值变更 | 所有核心数值被严格钳制在合法配置区间内，无负值或越界溢出 |
| TM-024 | `REQ-013` | 换弹弹药守恒边界测试 | `boundary` | `editmode` | 在弹匣满载、备弹为 0、备弹少于弹匣缺口（如缺 18 仅剩 7）、备弹充足四种情况下执行换弹 | 每次换弹严格满足 LoadedIntoMag == DeductedFromReserve，满弹匣或零备弹时变动量为 0 |
| TM-025 | `REQ-014` | 多槽位原子存档与冷启动完整恢复 | `persistence` | `editmode` | 分别向 3 个独立存档槽位写入不同进度的角色、三轨账户、流水、事件日志、声望、载具、弹药与合约状态后重新加载 | 各槽位数据互不串扰，重读后全部状态与总账/事件日志完整还原 |
| TM-026 | `REQ-014` | 存档截断与人工篡改拦截回滚 | `security` | `editmode` | 手动截断主存档 JSON 或篡改其中 CashBalance/Reputation 数值后执行读档，同时保留上一份健康 .bak 备份；另测主档与 .bak 均损坏场景 | SHA-256 校验拦截并拒绝加载脏数据，自动提示并安全回退至健康 .bak；双档均损坏时安全报错不崩溃 |
| TM-027 | `REQ-014` | 旧版 Schema 迁移与确定性事件重演及 F9 展示 | `persistence` | `playmode` | 加载低 SchemaVersion 合法存档触发迁移管道；对完整跨模块事件日志执行 DeterministicReplayEngine 重演并在 F9 核查面板核对 | 旧版存档平滑迁移为当前 schema 合法态；事件重演所得三轨余额、载具四态与势力声望与内存态差异为 0，F9 面板全绿展示 |
| TM-028 | `REQ-015` | 独立 Windows x64 .exe 冷启动与主循环验收 | `positive` | `player` | 在 E: 盘构建 Windows x64 独立 .exe 后冷启动执行主菜单新建游戏、安全屋出库驾驶、合约推进、多终端切换与多槽位存读档重启验证 | 构建零错误，独立 .exe 冷启动进入主菜单流畅，写实场景/载具/角色/中文 UI 渲染完整，存读档重启持久化正常 |
| TM-029 | `NFR-001` | 1080p 写实街区性能与画质预算检查 | `boundary` | `player` | 在 1080p 分辨率下于 200m×200m 全街区巡视、高速驾驶与高星通缉交火，监测帧率与资源预算（LOD/距离剔除/贴图上限） | RTX 4060 级别独显 1080p 流畅运行无明显卡顿或掉帧，无边缘虚空穿帮 |
| TM-030 | `NFR-002` | 只读外部资产目录完整性校验 | `security` | `editmode` | 全链路构建与自动化测试完成后检查 Assets/ExternalAssets/Realistic/ 目录变更记录 | Assets/ExternalAssets/Realistic/ 零新增、零修改、零删除 |
| TM-031 | `NFR-003` | 高并发连点与重启一致性可靠性 | `persistence` | `player` | 执行高频连点交易、合约清算与多槽位写盘后重启应用重新加载并核验 F9 面板指标 | 总账误差 == 0，事件重演与内存差异项 == 0，重启后进度完整恢复 |
| TM-032 | `NFR-004` | 中文无缺字与七态 UI 零冲突可用性 | `positive` | `playmode` | 检查全部 7 个界面/终端态及 F9 面板中文渲染、默认收起状态与反复切换后的焦点/光标/时间缩放一致性 | 无缺字乱码，F9 默认关闭，7 态切换冲突、串键与遮挡次数均为 0 |
| TM-033 | `NFR-005` | Unity 6000.6.5f1、EnterPlayModeOptions=3 与 batchmode 兼容性 | `positive` | `playmode` | 在 EnterPlayModeOptions=3 与 -batchmode 下执行 `node scripts/run-unity-tests.mjs` 并校验编译日志与 E: 盘产物路径 | 零 CS0619 等编译错误，无黑屏，无 WaitForEndOfFrame 卡死，EditMode/PlayMode 全绿且构建产物位于 E: 盘 |

## 三、测试准出标准（Exit Criteria）

1. 设计评审结论为 pass，且全仓库未修改 ProjectSettings/EditorBuildSettings.asset、其他 ProjectSettings/*、Packages/*、starter 测试文件及 Assets/ExternalAssets/Realistic/ 只读目录。
2. node scripts/run-unity-tests.mjs 中全部 EditMode 测试（含 BootstrapEditMode 与 NeonDistrictCoreTests）100% 通过且零编译错误。
3. 全部 PlayMode 测试（含 BootstrapPlayMode、NeonDistrictPlayModeTests、NeonDistrictUiIntegrationTests 及 FullEndToEndLoopPlayModeTests）零跳过 100% 通过。
4. E 盘构建的 Windows x64 独立 .exe 冷启动验证通过，覆盖四大街区与安全屋写实资产零裁剪、步行/驾驶/枪战通缉、7 态中文终端、合约清算、洗钱购车、多槽位防篡改存读档及 F9 全绿核查。
