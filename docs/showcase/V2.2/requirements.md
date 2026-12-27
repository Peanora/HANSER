# 《霓虹街区：法外账本》V2.2 角色动画、持枪打击感、即刻驾驶、夜景建筑与中文 UI 专项打磨需求单

> 适用前提：基于 V2.1（`v2.1.0`）增量精修，严禁修改 `ProjectSettings/`、`Packages/`、`Assets/ExternalAssets/` 或削弱 V1/V2/V2.1 既有核心玩法与回归测试；不改动 `RealisticAssetCatalogBaker.cs` 与 `BakedDistrictEditModeTests.cs` 场景烘焙链；若更新 `visual-qa/runtime-proof.json` 须无损保留 `EXP-01..EXP-06` 与 `commitSha`/`executionId`，测试 `finally` 块内严禁写 `Assert.*`。

## 一、角色动画循环、头身对齐与右手精准持枪打击感
1. **头身无缝对齐与全状态流畅循环动画**（`ThirdPersonPlayerRig.cs`、`CityPedestrianManager.cs`、`WantedPursuitDirector.cs`）：
   - 实例化 `swat@T-Pose.fbx` 时保留模型自身 Humanoid `Avatar`（禁止用 `Armature.fbx` 覆盖有效 `Avatar`），启用所有 `SkinnedMeshRenderer.updateWhenOffscreen = true` 与 `Animator.cullingMode = AnimatorCullingMode.AlwaysAnimate`、`applyRootMotion = false`，确保 `Soldier_head` 与 `Soldier_body` 在所有姿态下无缝贴合无分离（`Head` 到 `Neck` 距离 `< 0.25m`、包围盒垂直无间隙、水平中心偏差 `< 0.15m`）。
   - 因只读 FBX 动作默认 `loopTime = 0`，`PlayableGraph` 必须在运行时对循环动作（`Idle`、`Walk`、`Run`、`CrouchIdle`、`CrouchWalk`、`RifleAimIdle`、`PistolIdle`、`DrivingLoop`）及路人/特警行走按 `clip.length` 持续循环推进，避免播完一遍定格；同时接入 `RifleAimIdle`/`RifleFire`/`PistolIdle`/`PistolShoot`/`PistolReload`/`DrivingLoop` 完整战斗与驾驶动画。
2. **右手骨骼持枪校准、开火换弹联动与浮动伤害跳字**（`WeaponCombatController.cs` 及新增反馈呈现组件）：
   - 将武器挂载到 `Animator.GetBoneTransform(HumanBodyBones.RightHand)`（回退 `swat:RightHand`），按步枪/手枪/球棒分别校准局部偏移与旋转，使武器紧握掌心（距右手 `< 0.35m`）且枪口明确朝前（与角色/瞄准前向点积 `> 0.65`），彻底消除悬空与拿枪反向。
   - 开火与按 `R` 换弹实时触发角色对应动画、短时枪口火光、高速弹道线（`LineRenderer`）、受击火花及准星红色命中标记 `×`；命中敌人造成伤害时在命中点屏幕投影生成带阴影描边的醒目浮动伤害跳字（如 `-28`、击倒高亮红金），向上飘移淡出并对象池复用。

## 二、出生点即刻上车驾驶与路边车辆接管
1. **出生点路边起始座驾与街头车辆按 `E` 驾驶**（`VehicleWorldSpawner.cs`、`PlayerVehicleMountController.cs`、`CityTrafficManager.cs`）：
   - 初始拥有的 `veh_sedan_01` 开局默认停放在玩家出生点旁主干道路边（约 `(4.6f, 0.06f, -10.5f)`，距出生点 5~7m 可直接看到并上车），同时保留安全屋车库入库/出库/维修/改装/赎回完整契约。
   - 玩家步行靠近起始车或任意街头 `CityTrafficManager` 交通车（`<= 5.5m`）时，屏幕底部中央显示醒目 `[E] 驾驶 <车型名>` 提示，按 `E` 即可直接上车接管驾驶（不被远处终端误抢键），`W/S/A/D/Shift/Space/E` 操控顺畅无异常碰撞卡阻。

## 三、全套高清无裁切中文 UI 重做
1. **根治布局裁切重叠并升级高清晰度中文战术 UI**（`ChineseUiStyleFactory.cs` 及 `Assets/Scripts/UI/Screens/*.cs`）：
   - 修复 `ChineseUiStyleFactory.AddVerticalLayout` 将 `childControlHeight = false` 导致卡片文本按默认 100px 撑爆裁切的根因，统一开启 `childControlHeight = true` 并为所有文本/按钮/卡片配置准确 `LayoutElement` 高度，超长列表（合约、车库、军火库、总账）接入 `ScrollRect` + `RectMask2D`，确保在 `1280×720` 与 `1920×1080` 下全屏零裁切零重叠。
   - 将动态 OS 中文字体基字号提升至 `32` 以上，正文 `>= 16px`、按钮/栏目标题 `>= 18px`、主标题 `24~40px`，统一为文本添加柔和深色 `Shadow` 阴影与高对比深曜石半透明面板底板（`alpha 0.93~0.96`），并将 HUD 中心点升级为带后坐力扩散与命中变红 `×` 的 4 向战术十字准星。

## 四、大楼实心接地防镂空与霓虹雨夜画质重做
1. **根治沿街与天际线大楼底部悬空与侧面镂空**（`NeonDistrictStreetLayout.cs`）：
   - 在 `FitBlock` 中为每栋沿街建筑与外围天际线大楼统一内嵌不透明实心砖石/混凝土内核与接地基座（底部深入地面 `min.y <= 0.0f`、略微内收包裹内部防止单面壳体透视），对底部倾斜的 WindridgeCity 坡地预制体适当下沉贴合人行道与基座，彻底消除建筑悬空与镂空穿帮，且不侵入车道与安全屋净空。
2. **重做霓虹雨夜画质：丝滑反射、可读建筑暗部、多彩霓虹与柔和雨丝**（`DynamicWeatherLightingController.cs`、`NeonDistrictStreetLayout.cs`、`NeonDistrictStreetProps.cs`）：
   - 雨夜模式（`NeonRainyNight`）中将沥青 `_Smoothness` 调至 `0.72~0.82`、底色适度压暗并同步将 `_BumpScale` 从 `1.0` 压低至 `0.20~0.28`，彻底消除路面白色高光雪花噪点，呈现丝滑柔和倒影。
   - 抬升雨夜环境光（`ambientIntensity 1.15~1.35`）与冷蓝月光补光（强度 `0.65~0.85`），为沿街路灯补足暖琥珀照明光池、为大楼增补错落夜间亮窗与高饱和青/品红/暖橙霓虹灯箱，消除大片死黑建筑；同时将雨滴粒子优化为低透明度（`alpha 0.14~0.24`）纤细均匀的柔和雨丝。

## 五、全量回归、多模态实机截图与独立包交付
1. 保留 V1/V2/V2.1 全量 EditMode/PlayMode 100% 通过，新增断言验证头身对齐、行走骨骼循环变化、右手持枪与枪口朝前、伤害跳字触发、出生点路边上车驾驶、UI 无裁切溢出及建筑实心接地。
2. 更新 `visual-qa/` 既有双天气对比图并新采集 **8 张 V2.2 实机图**供多模态审查：`v22_shot_street_grounding.png`（大楼接地无镂空）、`v22_shot_player_closeup.png`（头身无缝与右手朝前持枪）、`v22_shot_player_walk_a.png` / `v22_shot_player_walk_b.png`（行走双帧步态变化）、`v22_shot_combat_damage.png`（开火命中与伤害跳字）、`v22_shot_driving.png`（出生点路边上车驾驶）、`v22_shot_ui_mainmenu.png` / `v22_shot_ui_hud.png` / `v22_shot_ui_tactical.png`（三套核心中文 UI 无裁切清晰度），最终构建并冷启动验证 Windows x64 `Game.exe`。