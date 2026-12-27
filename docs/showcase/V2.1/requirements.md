# 《霓虹街区：法外账本》V2.1 画质与街区饱满度专项打磨需求单

> 适用前提：在 V2（`v2.0.0`）既有版本上仅做**画面光影质感与街区场景密度专项升级**，**严禁破坏或改动 V1/V2 既有的任何核心玩法、复式总账、合约、载具操控、通缉、7 态中文 UI 或历史存档兼容逻辑**，既有 EditMode 与 PlayMode 测试必须继续 100% 通过。

## 一、URP 电影级渲染与光影后期升级
1. **抗锯齿与阴影精度升级**：
   - 更新 URP 管线资产 `Assets/Settings/PC_RPAsset.asset`：开启 `MSAA 4x`（`m_MSAA: 4`）、启用 HDR、将阴影距离 `m_ShadowDistance` 提升至 `120m`（配合软阴影与 4 级阴影级联），消除屋顶边缘、窗格与路灯杆的明显锯齿和远景失影。
2. **相机后处理与全局 Volume 调色**：
   - 在运行时与烘焙场景中确保主相机开启 `UniversalAdditionalCameraData.renderPostProcessing = true`、`allowHDR = true`；
   - 搭建并配置全局 `Volume`（电影级 `Tonemapping` ACES 模式 + 适度 HDR `Bloom` 使霓虹灯牌、路灯灯头、车灯与雨夜反射产生柔和自然光晕而非廉价刺眼过曝 + 轻微 `Vignette` 暗角与 `ColorAdjustments` 增强明暗层次与电影感）；
   - 将晴朗黄昏与霓虹雨夜两种天气的 `Bloom` 强度、色温滤镜、雾效浓度与 `DynamicWeatherLightingController` 联动平滑切换。
3. **写实环境光（IBL）与反射探针**：
   - 将环境光从平光 `AmbientMode.Trilight` 升级为基于 HDRI 天空盒的 `AmbientMode.Skybox`（切换天空盒时调用 `DynamicGI.UpdateEnvironment()`），并在主十字路口、商业广场及工业区布置 `ReflectionProbe`，让车身金属漆、玻璃幕墙和雨夜湿润沥青路面反射真实街景与霓虹色调。

## 二、高密度都市街区布景与天际线封口（彻底消除空旷感）
1. **沿街建筑密度翻倍（40+ 栋紧凑街区）**：
   - 收紧主干道两侧沿街建筑退线与楼间距（商业区、住宅区、工业区、安全屋周边沿街立面紧贴人行道布置，将建筑总量从当前 ~16 栋加密至 **40 栋以上**，形成真实连贯的都市峡谷街道感，避免 30 米级大片空地，同时确保建筑之间和载具车道无穿模、无阻挡主路通行与安全屋入口）。
2. **四条主路尽头高楼天际线封口**：
   - 在东南西北四条主干道尽头路障后方及街区外缘布置错落高层写实楼群，彻底遮挡直接望穿到空白地平线/水面的视觉漏空。
3. **街道生活细节与路面层次丰富化**：
   - 十字路口与主干道增补**人行横道斑马线、停止线、双黄中心线**，消除大面积纯平沥青单调感；
   - 沿主干道与四大街区加密布置**成排竖直路灯（间距更紧凑、灯头带真实自发光与柔光晕）、商业霓虹灯箱/招牌、沿街停放的静态车辆、消防栓、垃圾桶、配电箱、混凝土护栏、围栏及工业码头集装箱/军用箱堆场**（沿街道具总数显著充实且全部精确接地、无穿模或阻塞车道）。
   - 保持安全屋车库内部原有清晰构图、敞开入口与均衡曝光（避免重新过曝或死黑）。

## 三、烘焙、实机对比验收与独立包交付
1. 调用 `RealisticAssetCatalogBaker.BakeCatalogAndScene` 重新烘焙并保存 `Assets/Scenes/NeonDistrict.unity`（严禁修改 `ProjectSettings/`、`Packages/` 或 `Assets/ExternalAssets/`），保持 `RealisticAssetCatalog.asset` 中全部 14 个动画剪辑及模板材质引用完整非空。
2. 既有 V1/V2 全部 EditMode 与 PlayMode 测试 100% 回归通过，补充校验后处理 `Volume`（ACES + Bloom）、`ReflectionProbe`、沿街高密度建筑与路灯竖直接地的新增断言，并更新 `visual-qa/` 实机截图（含晴朗黄昏、霓虹雨夜、雨夜路障与第三人称街区视角），确保画面饱满、层次分明、无锯齿无穿模。
3. 重新构建并验证可冷启动运行的 Windows x64 独立 `.exe`（包含更新后的 `Assets/Scenes/NeonDistrict.unity`）。