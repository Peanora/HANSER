# V2.2 测试证据索引

适用提交 `58260a98`。以下是交付后按场景整理的相关证据，保留原平台结论，不新增通过判定。

平台记录的设计与源码映射均为 11/11。原矩阵给 17 项都指定了 browser 证据通道，逐项匹配结果为 0/17，需求验证为 0/11。另有 113 个 Unity 用例在同一次执行中通过。两种统计口径不能互换。

可先按下方编号查用例，再用全名搜索 [EditMode 结果](23052-EditMode.xml) 或 [PlayMode 结果](39132-PlayMode.xml)。编号 1 至 81 对应 EditMode，82 至 113 对应 PlayMode。

| 矩阵 | 需求与场景 | 相关用例编号 | 可核验内容与局限 |
|---|---|---|---|
| TM-001 | REQ-001 连续输入待机、走、跑、转向、跳跃、落地、持枪及恢复，记录角色位移与骨骼姿态。 | 86、56、57 | 动作自然度需人工评判。 |
| TM-002 | REQ-001 检查零时间步、静止、空握点及动作连续切换。 | 48、55、63 | 缺失握点和无效采样有测试。未核实全部零步长情形。 |
| TM-003 | REQ-002 以可用武器通过真实输入完成持枪、瞄准、射击、命中和恢复。 | 84、86、94 | 包含武器切换、障碍物与有效命中。 |
| TM-004 | REQ-002 分别在原规则禁止开火和允许开火但未命中的条件下操作。 | 84、94、95 | 有遮挡与无效命中反例，具体禁射状态仍需逐项核对。 |
| TM-005 | REQ-003 通过实际移动和视角输入执行起停、转向、跑走切换、自由观察、跳跃及瞄准。 | 55、83、86 | 包含移动、观察、跟随和跳跃。 |
| TM-006 | REQ-004 从正常出生开始记录首个 30 秒内的状态理解、移动、地标、车辆可见性和提示，继续操作至上车。 | 83、85、90 | 自动输入下看到出库、靠近和上车。未做首次玩家 30 秒理解度测试。 |
| TM-007 | REQ-004 从有效交互范围外逐步接近车辆，并检查无效或原规则禁止使用的目标。 | 61、90、102 | 接近与拒绝路径有测试，未逐项核对距离边界。 |
| TM-008 | REQ-005 真实上车后持续加速、转向、制动、停车、下车，再徒步移动或按规则战斗。 | 88、90、102 | 留存的版本对照使用相同输入。旧版同一输入序列未完成上车。 |
| TM-009 | REQ-005 在经核实的交互冷却或禁止切换条件下连续输入上下车操作。 | 85、90、102 | 未单独确认每个冷却边界和连续按键组合。 |
| TM-010 | REQ-006 对照原有道路、建筑、地标及交互点，检查视觉优化重复应用和缺失依赖的处理。 | 68、70、71、77、81 | 涉及街区锚点、重复应用和缺失依赖。未消除全部建筑脚本警告。 |
| TM-011 | REQ-007 在徒步、战斗、车辆接近及驾驶状态核对提示，通过鼠标设备事件点击现有界面控件并返回游戏。 | 85、87、107、108 | 覆盖鼠标点击和焦点恢复，界面美观度仍需人工评判。 |
| TM-012 | REQ-008 核对实际资源引用、禁用目录、重量级网格策略、贴图配置及烘焙前后写入清单。 | 49、62、74、103 | 可核对导入审计和资源目录。未证明所有源素材均被使用。 |
| TM-013 | REQ-008 依据核实后的 V2.1 功能清单核对原有测试及角色、战斗、车辆、任务、经济和界面关联规则。 | 9、14、16、41、91、92、93、96、100、105、109 | 涵盖幂等、账本守恒、车辆占位、任务与通缉等回归。 |
| TM-014 | REQ-009 通过正式读档入口加载 V2.1 正常生成且包含可识别进度的存档副本。 | 88、89 | 原档主菜单续玩由 Unity 跨进程测试补充。Windows 仅验证主菜单识别双档。 |
| TM-015 | REQ-009 依据现有存储实现构造其已支持的异常档、回滚或迁移情形，核对序列化字段。 | 25、26、27、28、29、37、38 | 包括损坏主档、备份、跨槽、旧格式与篡改。 |
| TM-016 | REQ-010 核对既有构建入口、资源完整性检查、实际入口场景及 Windows 程序目录。 | 1、67、99 | 由 Windows 回执、启动画面和 194 个文件的哈希补充。 |
| TM-017 | REQ-011 逐项核对两个版本的人物、战斗、镜头、车辆、城市和界面记录。 | 86、88、90、97 | 本机另存版本对照。两版同输入，非同机位逐点像素比较。 |

## 执行记录

1. `BootstrapEditMode.HasBuildScene`
2. `NeonDistrict.Core.Tests.CityAlertAndGarageHeistTests.CityAlertService_EscalationMonotonicMetricsRestrictionDecayAndRestore`
3. `NeonDistrict.Core.Tests.CityAlertAndGarageHeistTests.GarageHeist_AbortAndVehicleDestroyedFailureBranches_ReuseEscrowRepVehiclePenaltiesIdempotently`
4. `NeonDistrict.Core.Tests.CityAlertAndGarageHeistTests.GarageHeist_FourStageSequentialProgression_AndInvalidJumpRejected`
5. `NeonDistrict.Core.Tests.CombatAndAmmoConservationTests.PlayerCombatModel_ReloadStrictlyConservesAmmoAcrossEdgeCases`
6. `NeonDistrict.Core.Tests.CombatAndAmmoConservationTests.PlayerCombatModel_StrictlyClampsHealthArmorAmmoAndWantedBounds`
7. `NeonDistrict.Core.Tests.CombatAndAmmoConservationTests.PlayerCombatModel_WantedHeatAndCooldown_DecayOnlyOutOfSightAndLogEvents`
8. `NeonDistrict.Core.Tests.ContractStateMachineTests.ContractStateMachine_AbortAndFail_PerformAtomicCleanupWithoutDeadlock`
9. `NeonDistrict.Core.Tests.ContractStateMachineTests.ContractStateMachine_FullSuccessLifecycle_EnforcesTransitionsAndIdempotentReward`
10. `NeonDistrict.Core.Tests.DeterministicReplayAndSessionTests.DeterministicReplayEngine_DetectsAccountVehicleFactionAndSequenceMismatches`
11. `NeonDistrict.Core.Tests.DeterministicReplayAndSessionTests.GameDomainSession_FullCrossDomainFlow_AuditSummaryAndReplayAllPass`
12. `NeonDistrict.Core.Tests.DeterministicReplayAndSessionTests.GameDomainSession_SaveAndReloadMidContract_PreservesReplayConsistencyAfterMoreActions`
13. `NeonDistrict.Core.Tests.LedgerAndConfigTests.AccountLedger_CalculateLaunderFee_ScalesWithWantedLevelAndCapsAtMaxRate`
14. `NeonDistrict.Core.Tests.LedgerAndConfigTests.AccountLedger_ConservationAndEventLogReplay_StayExactAcrossFullFlow`
15. `NeonDistrict.Core.Tests.LedgerAndConfigTests.AccountLedger_EnforcesErrorCodes_ForInvalidAmountInsufficientFundsAndDirtyMoney`
16. `NeonDistrict.Core.Tests.LedgerAndConfigTests.AccountLedger_EnforcesIdempotency_WithoutDoubleCharge`
17. `NeonDistrict.Core.Tests.LedgerAndConfigTests.DomainEventLog_RejectsNonMonotonicSequenceOnLoad`
18. `NeonDistrict.Core.Tests.LedgerAndConfigTests.ExternalConfigCatalog_LoadsGameCatalogJson_WithAllRequiredSections`
19. `NeonDistrict.Core.Tests.LedgerAndConfigTests.ExternalConfigCatalog_RejectsMalformedOrInvalidConfig`
20. `NeonDistrict.Core.Tests.LedgerAndConfigTests.ExternalConfigCatalog_SupportsHotReloadFromDisk`
21. `NeonDistrict.Core.Tests.SaveTamperRollbackAndMigrationTests.AtomicSaveSlotStore_CorruptedPrimaryAndBackup_RejectsLoadWithoutMutatingSession`
22. `NeonDistrict.Core.Tests.SaveTamperRollbackAndMigrationTests.AtomicSaveSlotStore_MultiSlotSaveAndBackupRotation_MaintainsIsolation`
23. `NeonDistrict.Core.Tests.SaveTamperRollbackAndMigrationTests.AtomicSaveSlotStore_TamperedOrTruncatedPrimary_RollsBackToHealthyBackup`
24. `NeonDistrict.Core.Tests.SaveTamperRollbackAndMigrationTests.SaveSlotEnvelope_MigratesValidV1SaveToV2_AndRejectsTamperedV1Save`
25. `NeonDistrict.Core.Tests.V22SaveContinuityEditModeTests.FailedLoadLeavesSessionIntactAndRepairKeepsHealthyBackup`
26. `NeonDistrict.Core.Tests.V22SaveContinuityEditModeTests.MissingTimerKeepsLegacyContractActiveButZeroSettlesFailureOnce`
27. `NeonDistrict.Core.Tests.V22SaveContinuityEditModeTests.OverwriteAndTimerTamperingRestoreTheSelectedGeneration`
28. `NeonDistrict.Core.Tests.V22SaveContinuityEditModeTests.SameRunRestoresEachSlotInBothOrdersAndAfterRestart`
29. `NeonDistrict.Core.Tests.V22SaveContinuityEditModeTests.SchemaTwoProgressSurvivesPlaySaveAndFreshSession`
30. `NeonDistrict.Core.Tests.V2FoundationAndLedgerTests.AccountLedger_ForbidsDirtyMoneyForVehicleUpgradeAndInsurancePremium`
31. `NeonDistrict.Core.Tests.V2FoundationAndLedgerTests.AccountLedger_LaunderWithAlertFeeSurcharge_ClampsToChannelBoundsAndConserves`
32. `NeonDistrict.Core.Tests.V2FoundationAndLedgerTests.CoreEnums_HaveExpectedV2DomainEventValues`
33. `NeonDistrict.Core.Tests.V2FoundationAndLedgerTests.ExternalConfigCatalog_LoadsV2SectionsAndGarageHeistContract`
34. `NeonDistrict.Core.Tests.V2FoundationAndLedgerTests.ExternalConfigCatalog_V1JsonWithoutV2Sections_FallsBackToDefaults`
35. `NeonDistrict.Core.Tests.V2SaveMigrationAndAuditTests.GameDomainSession_HighAlertRestrictsStoreEquipment_AndAppliesDynamicBlackMarketFee`
36. `NeonDistrict.Core.Tests.V2SaveMigrationAndAuditTests.GameDomainSession_V2FullFlowSaveReloadAndContinue_PassesAllAudits`
37. `NeonDistrict.Core.Tests.V2SaveMigrationAndAuditTests.V1FormatSchema2SaveWithoutV2Fields_MigratesCleanlyPassesFullAudit_AndRejectsTampering`
38. `NeonDistrict.Core.Tests.V2SaveMigrationAndAuditTests.V1Schema1Save_MigratesLosslesslyToV2_AndRejectsTamperedPayloadWithChineseReason`
39. `NeonDistrict.Core.Tests.VehicleAndFactionTests.FactionReputationService_ClampsBoundsRecalculatesPricingHostilityUnlocksAndReplays`
40. `NeonDistrict.Core.Tests.VehicleAndFactionTests.VehicleRegistry_FourStateLifecycle_BlocksDrivingUntilRepairedOrRedeemed`
41. `NeonDistrict.Core.Tests.VehicleAndFactionTests.VehicleRegistry_PurchaseAndSell_EnforcesUniquenessIdempotencyAndCleanFunds`
42. `NeonDistrict.Core.Tests.VehicleUpgradeAndInsuranceTests.DeterministicReplayEngine_ReplaysV2Events_AndDetectsUpgradeAlertWeatherDrift`
43. `NeonDistrict.Core.Tests.VehicleUpgradeAndInsuranceTests.PurchaseUpgrade_AllThreeUpgrades_EnforcesCleanFundsIdempotencyAndNoDuplicates`
44. `NeonDistrict.Core.Tests.VehicleUpgradeAndInsuranceTests.RepairAndRedeem_WithoutInsurance_ChargesFullCostWithZeroDiscount`
45. `NeonDistrict.Core.Tests.VehicleUpgradeAndInsuranceTests.RepairAndRedeem_WithVehicleInsurance_AppliesClaimDiscountRecordsLedgerAndPreservesConservation`
46. `NeonDistrict.Tests.Experience.ChineseUiStyleEditModeTests.ReadableFontIsReusableAndCoversMenuAndTerminalLabels`
47. `NeonDistrict.Tests.Experience.EntryExperienceEditModeTests.BakeEntrypointsProtectCatalogSceneAndMetadata`
48. `NeonDistrict.Tests.Experience.EntryExperienceEditModeTests.MissingHandDoesNotCreateAnArtificialMount`
49. `NeonDistrict.Tests.Experience.EntryExperienceEditModeTests.PersistentCatalogRejectsPopulationBeforeMutatingTemplates`
50. `NeonDistrict.Tests.Experience.GameplayHintsEditModeTests.DrivingExcludesFootActionsAndUsesFiniteSpeed(32.5f,32.5f)`
51. `NeonDistrict.Tests.Experience.GameplayHintsEditModeTests.DrivingExcludesFootActionsAndUsesFiniteSpeed(-1.0f,0.0f)`
52. `NeonDistrict.Tests.Experience.GameplayHintsEditModeTests.DrivingExcludesFootActionsAndUsesFiniteSpeed(float.NaN,0.0f)`
53. `NeonDistrict.Tests.Experience.GameplayHintsEditModeTests.DrivingExcludesFootActionsAndUsesFiniteSpeed(float.PositiveInfinity,0.0f)`
54. `NeonDistrict.Tests.Experience.GameplayHintsEditModeTests.FootHintsDiscardStaleSpeedAndBlankText`
55. `NeonDistrict.Tests.Experience.PlayerMotionEditModeTests.FollowIgnoresInvalidSamplesAndSettlesAfterOneLookDelta`
56. `NeonDistrict.Tests.Experience.PlayerMotionEditModeTests.PosePreservesSkeletonAndSolvesEachHandIndependently`
57. `NeonDistrict.Tests.Experience.PlayerMotionEditModeTests.SideStepPlantsTheStanceFootAndReleasesItInAir`
58. `NeonDistrict.Tests.Experience.VehicleResponseEditModeTests.DashboardUsesHorizontalSpeedInEitherDirection(0.0f,7.0f,0.0f,0.0f)`
59. `NeonDistrict.Tests.Experience.VehicleResponseEditModeTests.DashboardUsesHorizontalSpeedInEitherDirection(3.0f,-5.0f,4.0f,18.0f)`
60. `NeonDistrict.Tests.Experience.VehicleResponseEditModeTests.DashboardUsesHorizontalSpeedInEitherDirection(0.0f,0.0f,-10.0f,36.0f)`
61. `NeonDistrict.Tests.Experience.VehicleResponseEditModeTests.UnboundMountHasNoTargetAndDoesNotConsumeInteraction`
62. `NeonDistrict.Tests.Experience.WeaponPresentationEditModeTests.CatalogWeaponsHaveTheMeshesAndMaterialsUsedForAlignment`
63. `NeonDistrict.Tests.Experience.WeaponPresentationEditModeTests.MissingWeaponReturnsNoPoseAndCreatesNoAnchors`
64. `NeonDistrict.Tests.Experience.WindowsEntryEditModeTests.ExplicitOutputIsRequiredBeforeAnyBuildWork(null)`
65. `NeonDistrict.Tests.Experience.WindowsEntryEditModeTests.ExplicitOutputIsRequiredBeforeAnyBuildWork("")`
66. `NeonDistrict.Tests.Experience.WindowsEntryEditModeTests.ExplicitOutputIsRequiredBeforeAnyBuildWork("  ")`
67. `NeonDistrict.Tests.Experience.WindowsEntryEditModeTests.WindowsPreflightUsesOnlyTheVerifiedDistrictAndPreservesBuildSettings`
68. `NeonDistrict.World.Tests.BakedDistrictEditModeTests.SavedDistrictContainsCameraGradingWeatherAndStreetGeometry`
69. `NeonDistrict.World.Tests.DistrictLayoutEditModeTests.InvalidArgumentsAndIncompleteProbesAreRejected`
70. `NeonDistrict.World.Tests.DistrictLayoutEditModeTests.LotsKeepRoadsGarageAndAnchorsClearAndLampsStandOnPavement`
71. `NeonDistrict.World.Tests.DistrictRefinementEditModeTests.MissingInputsAreReportedWithoutChangingTheRoot`
72. `NeonDistrict.World.Tests.DistrictRefinementEditModeTests.UnsafeSharedMapsAreReplacedOnceWithoutEditingTheSource("asphalt_05_diff_2k",16)`
73. `NeonDistrict.World.Tests.DistrictRefinementEditModeTests.UnsafeSharedMapsAreReplacedOnceWithoutEditingTheSource("Oversized",2049)`
74. `NeonDistrict.World.Tests.VisualSetupEditModeTests.AuditImportedStreetCandidates`
75. `NeonDistrict.World.Tests.VisualSetupEditModeTests.CameraReusesOnlyTheTargetWorldGlobalVolume`
76. `NeonDistrict.World.Tests.VisualSetupEditModeTests.ExistingRegionWithoutProbeGetsComponentInPlace`
77. `NeonDistrict.World.Tests.VisualSetupEditModeTests.InvalidProbesLeaveWorldUntouched`
78. `NeonDistrict.World.Tests.VisualSetupEditModeTests.PcPipelineAndProfileHaveActiveOverrides`
79. `NeonDistrict.World.Tests.VisualSetupEditModeTests.ProbesAreUpdatedByRegion`
80. `NeonDistrict.World.Tests.WeatherEnvironmentEditModeTests.GradingAndSkyFollowBlendAcrossRebindReversalAndImmediateChange`
81. `NeonDistrict.World.Tests.WeatherEnvironmentEditModeTests.RejectsMissingInputsDuplicateRegionsAndIncompleteProfile`
82. `BootstrapPlayMode.LoadsEntryScene`
83. `NeonDistrict.Tests.Experience.EntryExperiencePlayModeTests.ProductionEntryAcceptsPointerMovementLookAndVehicleInput`
84. `NeonDistrict.Tests.Experience.OnboardingHudPlayModeTests.AimAndFeedbackDistinguishObstacleFromTarget`
85. `NeonDistrict.Tests.Experience.OnboardingHudPlayModeTests.GuideTracksLookApproachDrivingAndExit`
86. `NeonDistrict.Tests.Experience.PlayerMotionExperiencePlayModeTests.WalkSprintJumpLookAndFireMoveTheProductionSkeleton`
87. `NeonDistrict.Tests.Experience.UiInteractionExperiencePlayModeTests.PointerCommandsAndNestedAuditRestoreGameplayFocus`
88. `NeonDistrict.Tests.Experience.V22EndToEndExperiencePlayModeTests.ContinueDriveFightSaveAndReloadFromProductionMenu`
89. `NeonDistrict.Tests.Experience.V22EndToEndExperiencePlayModeTests.SameVersionSuccessCannotCertifyMissingV21Capture`
90. `NeonDistrict.Tests.Experience.VehicleExperiencePlayModeTests.StreetPickupDriveBrakeReverseAndReturnToFoot`
91. `NeonDistrict.Tests.Experience.VehicleParkingPlayModeTests.ArrivalsRespectLaterOccupantsAndReuseOnlyVacatedBays(GarageParked)`
92. `NeonDistrict.Tests.Experience.VehicleParkingPlayModeTests.ArrivalsRespectLaterOccupantsAndReuseOnlyVacatedBays(PoliceImpounded)`
93. `NeonDistrict.Tests.Experience.VehicleParkingPlayModeTests.ReplayedWreckKeepsShowroomBayThroughPurchaseAndRepair`
94. `NeonDistrict.Tests.Experience.WeaponFeedbackPlayModeTests.AimFireAndSwitchReflectOnlyAcceptedShotsAndTargetHits`
95. `NeonDistrict.Tests.Experience.WeaponFeedbackPlayModeTests.ManagedVehicleBlocksFireAndOnlyLethalShotConfirmsOnRetainedCollider`
96. `NeonDistrict.Tests.PlayMode.CombatWantedAndContractPlayModeTests.CombatWantedContractsAndTerminals_EndToEnd`
97. `NeonDistrict.Tests.PlayMode.DynamicWeatherVisualPlayModeTests.WeatherTransition_ClearDuskToNeonRainyNight_UpdatesLightingSkyboxNeonRainWetnessAudioAndScreenshots`
98. `NeonDistrict.Tests.PlayMode.DynamicWeatherVisualPlayModeTests.WeatherTransition_MidTransitionInterruption_ReversesSmoothlyWithoutSnapping`
99. `NeonDistrict.Tests.PlayMode.GarageHeistContractPlayModeTests.ColdStartBootstrap_DisableSceneReloadIdempotent_AssemblesV2SystemsAndRendersReadableFrame`
100. `NeonDistrict.Tests.PlayMode.GarageHeistContractPlayModeTests.GarageHeist_FourStagesSuccess_VehicleDestroyedFailure_AndMidMissionAbort_EndToEnd`
101. `NeonDistrict.Tests.PlayMode.RoadblockAndVehicleUpgradePlayModeTests.RoadblocksPatrolDensityAndVehicleUpgrades_EndToEnd`
102. `NeonDistrict.Tests.PlayMode.VehicleAndTrafficPlayModeTests.VehiclesMountDriveDamageRejectAndUrbanAiEcosystem_EndToEnd`
103. `NeonDistrict.Tests.PlayMode.WalkingSkeletonPlayModeTests.ResourcesLoad_BakedRealisticAssetCatalog_IsPopulatedWithCompleteTemplatesWithoutEditorFallback`
104. `NeonDistrict.Tests.PlayMode.WalkingSkeletonPlayModeTests.WalkingSkeleton_EndToEnd_WorldPlayerCameraFocusAudioAndScreenshots`
105. `NeonDistrict.Tests.PlayMode.UI.FullEndToEndLoopPlayModeTests.FullEndToEndLoop_ColdStartToF9Audit_AllSystemsIntegrated`
106. `NeonDistrict.Tests.PlayMode.UI.TerminalsAndF9AuditPlayModeTests.FourTerminals_AndF9AuditInspector_FullDomainIntegration_EndToEnd`
107. `NeonDistrict.Tests.PlayMode.UI.UiFocusAndHudPlayModeTests.GameplayHud_ContextPromptDynamicLayout_AndFourQuadrantDistrictMapping`
108. `NeonDistrict.Tests.PlayMode.UI.UiFocusAndHudPlayModeTests.SevenStates_F9AuditOverlay_FocusSync_AndHudTelemetry_EndToEnd`
109. `NeonDistrict.Tests.PlayMode.UI.V2EndToEndLoopPlayModeTests.V2EndToEndLoop_AllExperienceCriteria_WeatherCompare_V1Migration_AndF9Audit`
110. `NeonDistrict.Tests.PlayMode.UI.V2UiTerminalsAndWeatherControlsTests.V2Ui_AlertTaxRestriction_GarageUpgradesInsurance_SafehouseRest_AndGarageHeist`
111. `NeonDistrict.Tests.PlayMode.UI.V2UiTerminalsAndWeatherControlsTests.V2Ui_F6WeatherToggle_PauseWeatherButtons_FocusLockSync_AndDefaultCollapsedF9`
112. `NeonDistrict.Tests.PlayMode.DistrictRefinementPlayModeTests.StreetAndGarageStayRegisteredThroughWeatherInput`
113. `NeonDistrict.Tests.PlayMode.VisualDistrictRuntimeTests.ProductionSceneReusesWorldAndRespondsToMovementLookAndWeatherInput`
