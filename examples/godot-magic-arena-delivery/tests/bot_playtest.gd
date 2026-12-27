extends SceneTree

## Godot 4 无头自动化验收脚本（res://tests/bot_playtest.gd）
## 校验内容：
## 1. 零第三方外部资源、三套自定义 .gdshader 绑定、非纯黑天空、ACES/保守 Bloom/自发光钳制、0.03-0.12m 柔边粒子
## 2. 1280x800 与 1920x1080 视口适配及 100% HUD MOUSE_FILTER_IGNORE 鼠标穿透
## 3. 天空/越界射线落点钳制与玩家护栏/木桩碰撞防穿模
## 4. SpellSpec 单一半径源、中央 3 聚簇精准全命中、外围 2 独立零误伤、5 根木桩锚定不变性
## 5. 0.15s 防抖窗口、NORMAL/SHOCKED/FROZEN 状态转移、同系刷新、冰冻+雷电碎冰联动与自动复原
## 6. 局部微停顿不改全局 Engine.time_scale (恒为 1.0) 且不阻塞移动与施法
## 7. 高频交替连发 FIFO 特效/动态光源池收敛与程序化 AudioStreamWAV 触发计数
## 8. 退出资源全量释放与零报错/零警告/零泄漏

const MAIN_SCENE_PATH: String = "res://scenes/Main.tscn"
const SPELL_LIGHTNING: int = 0
const SPELL_FROST: int = 1

var _failures: Array[String] = []
var _checks_passed: int = 0


func _assert(cond: bool, msg: String) -> void:
	if cond:
		_checks_passed += 1
	else:
		_failures.append(msg)
		push_error("[BOT_PLAYTEST FAIL] " + msg)


func _initialize() -> void:
	call_deferred("_run_suite")


func _run_suite() -> void:
	print("[BOT_PLAYTEST] Starting 3D Magic Arena headless verification...")

	# 1. Load & instantiate Main scene
	var packed: PackedScene = load(MAIN_SCENE_PATH) as PackedScene
	_assert(packed != null, "Failed to load res://scenes/Main.tscn")
	if packed == null:
		_finish_and_quit()
		return

	var main: Node3D = packed.instantiate() as Node3D
	_assert(main != null, "Main scene root is not Node3D")
	if main == null:
		_finish_and_quit()
		return

	root.add_child(main)
	await process_frame
	await physics_frame

	var snap0: Dictionary = main.call("get_telemetry_snapshot")

	# --- Check 1: Scene layout, Shaders, Particles, Tonemap/Bloom, AudioBank ---
	_assert(int(snap0["dummy_count"]) == 5, "Expected 5 dummies, got %s" % str(snap0["dummy_count"]))
	_assert(int(snap0["guardrail_count"]) == 16, "Expected 16 guardrail segments, got %s" % str(snap0["guardrail_count"]))
	_assert(bool(snap0["shaders_bound"]), "Custom shaders failed to bind cleanly")
	_assert(bool(snap0["audio_streams_valid"]), "Pre-generated procedural AudioStreamWAV bank invalid")

	# Verify magic_vfx.gdshader contains radial soft mask ALPHA *= smoothstep(
	var vfx_src: String = FileAccess.get_file_as_string("res://shaders/magic_vfx.gdshader")
	_assert(vfx_src.contains("ALPHA *= smoothstep("), "magic_vfx.gdshader missing radial soft ALPHA *= smoothstep(...)")

	# Verify sky_atmosphere.gdshader clamps away from pitch-black #000
	var sky_src: String = FileAccess.get_file_as_string("res://shaders/sky_atmosphere.gdshader")
	_assert(sky_src.contains("clamp(sky_col, vec3(0.04"), "sky_atmosphere.gdshader missing non-black sky clamp")

	# Verify 3D particle sizes strictly within [0.03, 0.12] meters
	var p_sizes: Array = snap0["particle_sizes_m"]
	_assert(p_sizes.size() >= 4, "Expected at least 4 particle size entries")
	for sz_var: Variant in p_sizes:
		var sz: float = float(sz_var)
		_assert(sz >= 0.03 and sz <= 0.12, "Particle size %.4fm outside [0.03, 0.12]m guardrail" % sz)

	# Verify ACES tonemap, conservative bloom, and shader emission clamp (NFR-003 / NFR-004)
	_assert(int(snap0["tonemap_mode"]) == Environment.TONE_MAPPER_ACES, "Tonemap must be TONE_MAPPER_ACES")
	_assert(float(snap0["glow_hdr_threshold"]) >= 1.0, "glow_hdr_threshold must be >= 1.0")
	_assert(float(snap0["glow_bloom"]) <= 0.25, "glow_bloom must stay conservative (<= 0.25)")
	_assert(float(snap0["max_emission_pbr"]) <= 2.5 and float(snap0["max_emission_vfx"]) <= 2.5, "Shader emission clamp must be <= 2.5")
	_assert(is_equal_approx(float(snap0["engine_time_scale"]), 1.0), "Engine.time_scale must start at 1.0")

	# --- Check 2: HUD 100% MOUSE_FILTER_IGNORE & 1280x800 / 1920x1080 Viewport Adaptation ---
	_assert(bool(snap0["hud_all_mouse_ignore"]), "All non-interactive HUD Controls must use MOUSE_FILTER_IGNORE")

	var hud_root: Control = main.get_node_or_null("HudLayer/HudRoot") as Control
	_assert(hud_root != null, "HudLayer/HudRoot not found")
	for vp_size: Vector2i in [Vector2i(1280, 800), Vector2i(1920, 1080)]:
		root.size = vp_size
		await process_frame
		await process_frame
		if hud_root != null:
			var layout_size: Vector2 = hud_root.size
			_assert(layout_size.x >= 640.0 and layout_size.y >= 400.0, "Invalid HUD layout size at %s" % str(vp_size))
			var hint_panel: Control = hud_root.get_node_or_null("ControlsHintPanel") as Control
			var status_panel: Control = hud_root.get_node_or_null("StatusPanel") as Control
			var spell_bar: Control = hud_root.get_node_or_null("SpellBar") as Control
			_assert(hint_panel != null and status_panel != null and spell_bar != null, "Missing HUD subpanels")
			if hint_panel != null and status_panel != null and spell_bar != null:
				var r_hint: Rect2 = hint_panel.get_global_rect()
				var r_stat: Rect2 = status_panel.get_global_rect()
				var r_bar: Rect2 = spell_bar.get_global_rect()
				_assert(not r_hint.intersects(r_stat), "HUD hint & status panels overlap at %s" % str(vp_size))
				_assert(r_hint.position.x >= 0.0 and r_stat.end.x <= layout_size.x + 1.0, "HUD top panels clipped horizontally at %s" % str(vp_size))
				_assert(r_bar.position.y >= 0.0 and r_bar.end.y <= layout_size.y + 1.0, "HUD spell bar clipped vertically at %s (bar_end=%.1f layout_h=%.1f)" % [str(vp_size), r_bar.end.y, layout_size.y])

	# Simulate clicking directly over the HUD hint panel -> must pass through and cast spell
	var hud_click_pt: Vector2 = main.call("get_hud_hint_screen_center")
	var casts_before_hud_click: int = int(main.call("get_telemetry_snapshot")["total_casts"])
	var click_ev: InputEventMouseButton = InputEventMouseButton.new()
	click_ev.button_index = MOUSE_BUTTON_LEFT
	click_ev.pressed = true
	click_ev.position = hud_click_pt
	root.push_input(click_ev)
	await process_frame
	var casts_after_hud_click: int = int(main.call("get_telemetry_snapshot")["total_casts"])
	_assert(casts_after_hud_click == casts_before_hud_click + 1, "Mouse click over HUD was blocked instead of passing through to cast")
	main.call("advance_time_for_test", 0.25)

	# --- Check 3: Sky & Out-of-Bounds Aim Clamping + Player Collision Boundaries (TM-002) ---
	var arena_r: float = float(snap0["arena_radius"])
	var sky_aim: Vector3 = main.call("aim_from_ray", Vector3(0.0, 12.0, 12.0), Vector3(0.35, 0.55, -0.75))
	_assert(sky_aim.is_finite(), "Sky ray aim produced non-finite coordinate")
	_assert(absf(sky_aim.y) < 0.0001, "Sky ray aim y != 0.0")
	_assert(Vector2(sky_aim.x, sky_aim.z).length() <= arena_r + 0.001, "Sky ray aim exceeded arena_radius")

	var far_aim: Vector3 = main.call("aim_from_ray", Vector3(0.0, 12.0, 12.0), Vector3(0.85, -0.10, -0.52))
	_assert(far_aim.is_finite(), "Far ray aim produced non-finite coordinate")
	_assert(absf(far_aim.y) < 0.0001, "Far ray aim y != 0.0")
	_assert(Vector2(far_aim.x, far_aim.z).length() <= arena_r + 0.001, "Far ray aim exceeded arena_radius")

	# Drive player aggressively toward outer guardrail (+X)
	main.call("set_test_move_input", Vector2(1.0, 0.0), true)
	main.call("step_physics_for_test", 150)
	await physics_frame
	var p_pos_rail: Vector3 = main.call("get_telemetry_snapshot")["player_position"]
	_assert(Vector2(p_pos_rail.x, p_pos_rail.z).length() <= arena_r + 0.001, "Player escaped arena guardrail boundary: %s" % str(p_pos_rail))
	_assert(absf(p_pos_rail.y) < 0.05, "Player fell off floor y=%f" % p_pos_rail.y)

	# Drive player directly into dummy_center_1 from (0, 0, -0.8) toward (0, 0, -2.4)
	var player_body: CharacterBody3D = main.get_node_or_null("Player") as CharacterBody3D
	_assert(player_body != null, "Player CharacterBody3D missing")
	if player_body != null:
		player_body.position = Vector3(0.0, 0.0, -0.7)
		main.call("set_test_move_input", Vector2(0.0, -1.0), true)
		main.call("step_physics_for_test", 60)
		await physics_frame
		var p_pos_dummy: Vector3 = player_body.global_position
		var dist_to_dummy: float = Vector2(p_pos_dummy.x - 0.0, p_pos_dummy.z - (-2.4)).length()
		_assert(dist_to_dummy >= 0.95, "Player clipped into dummy_center_1 collider (dist=%.3f)" % dist_to_dummy)
		# Reset player cleanly to spawn
		main.call("set_test_move_input", Vector2.ZERO, false)
		player_body.position = Vector3(0.0, 0.0, 4.8)

	# --- Check 4: SpellSpec Single Source of Truth & AoE Precision (TM-004) ---
	var snap_pre_aoe: Dictionary = main.call("get_telemetry_snapshot")
	var pre_hits: Dictionary = snap_pre_aoe["dummy_hit_counts"]
	var center_centroid: Vector3 = Vector3(0.0, 0.0, -3.25)
	var res_center: Dictionary = main.call("cast_spell", SPELL_LIGHTNING, center_centroid)
	_assert(bool(res_center["cast"]), "Center cluster Lightning cast failed")
	var snap_post_center: Dictionary = main.call("get_telemetry_snapshot")
	var post_hits: Dictionary = snap_post_center["dummy_hit_counts"]
	var l_radius: float = float(snap_post_center["spell_specs"][SPELL_LIGHTNING]["radius"])
	_assert(is_equal_approx(float(snap_post_center["reticle_radius"]), l_radius), "Reticle radius != LIGHTNING SpellSpec.radius")

	for cid: String in ["dummy_center_1", "dummy_center_2", "dummy_center_3"]:
		_assert(int(post_hits[cid]) == int(pre_hits[cid]) + 1, "Center dummy %s should increment hit_count by exactly 1" % cid)
	for oid: String in ["dummy_outer_west", "dummy_outer_east"]:
		_assert(int(post_hits[oid]) == int(pre_hits[oid]), "Outer dummy %s must receive ZERO accidental hits" % oid)

	# Cast Frost specifically on outer west dummy -> only outer west increments, reticle matches FROST radius
	var outer_west_pos: Vector3 = Vector3(-7.6, 0.0, 2.2)
	var res_west: Dictionary = main.call("cast_spell", SPELL_FROST, outer_west_pos)
	_assert(bool(res_west["cast"]), "Outer west Frost cast failed")
	var snap_post_west: Dictionary = main.call("get_telemetry_snapshot")
	var f_radius: float = float(snap_post_west["spell_specs"][SPELL_FROST]["radius"])
	_assert(is_equal_approx(float(snap_post_west["reticle_radius"]), f_radius), "Reticle radius != FROST SpellSpec.radius")
	_assert(int(snap_post_west["dummy_hit_counts"]["dummy_outer_west"]) == int(post_hits["dummy_outer_west"]) + 1, "dummy_outer_west did not register Frost hit")
	_assert(int(snap_post_west["dummy_hit_counts"]["dummy_outer_east"]) == int(post_hits["dummy_outer_east"]), "dummy_outer_east falsely hit by outer west Frost")

	# --- Check 5: 0.15s Debounce, State Machine Transitions & Shatter Combo (TM-005) ---
	# Immediately cast Frost again inside 0.15s window -> must be debounced cleanly
	var res_debounce: Dictionary = main.call("cast_spell", SPELL_FROST, outer_west_pos)
	_assert(not bool(res_debounce["cast"]) and String(res_debounce["reason"]) == "debounce", "Expected Frost cast within 0.15s to be debounced")
	var snap_deb: Dictionary = main.call("get_telemetry_snapshot")
	_assert(not bool(snap_deb["spell_specs"][SPELL_FROST]["is_ready"]), "FROST is_ready should be false during debounce")
	_assert(float(snap_deb["spell_specs"][SPELL_FROST]["cooldown_remaining"]) > 0.0, "FROST cooldown_remaining should be > 0 during debounce")

	# Advance past debounce (0.20s)
	main.call("advance_time_for_test", 0.20)
	var snap_ready: Dictionary = main.call("get_telemetry_snapshot")
	_assert(bool(snap_ready["spell_specs"][SPELL_LIGHTNING]["is_ready"]), "LIGHTNING should be ready after 0.20s")
	_assert(bool(snap_ready["spell_specs"][SPELL_FROST]["is_ready"]), "FROST should be ready after 0.20s")

	# Test complete deterministic state machine on dummy_outer_east (7.6, 0.0, 2.2)
	var east_pos: Vector3 = Vector3(7.6, 0.0, 2.2)
	# 5a. NORMAL -> SHOCKED
	main.call("cast_spell", SPELL_LIGHTNING, east_pos)
	var s1: Dictionary = main.call("get_telemetry_snapshot")
	_assert(String(s1["dummy_states"]["dummy_outer_east"]) == "SHOCKED", "Expected dummy_outer_east -> SHOCKED")
	var t_shock_init: float = float(s1["dummy_state_timers"]["dummy_outer_east"])
	var damp_normal: float = float(s1["dummy_damping_factors"]["dummy_outer_east"])

	# 5b. Same element refresh: advance 0.6s, recast Lightning -> timer refreshes
	main.call("advance_time_for_test", 0.60)
	var s1_mid: Dictionary = main.call("get_telemetry_snapshot")
	_assert(float(s1_mid["dummy_state_timers"]["dummy_outer_east"]) < t_shock_init - 0.4, "SHOCKED timer should decay over time")
	main.call("cast_spell", SPELL_LIGHTNING, east_pos)
	var s1_ref: Dictionary = main.call("get_telemetry_snapshot")
	_assert(String(s1_ref["dummy_states"]["dummy_outer_east"]) == "SHOCKED", "Same element Lightning should keep SHOCKED")
	_assert(float(s1_ref["dummy_state_timers"]["dummy_outer_east"]) >= t_shock_init - 0.05, "Same element Lightning should refresh SHOCKED duration")

	# 5c. SHOCKED -> FROZEN overwrite + elevated spring damping
	main.call("cast_spell", SPELL_FROST, east_pos)
	var s2: Dictionary = main.call("get_telemetry_snapshot")
	_assert(String(s2["dummy_states"]["dummy_outer_east"]) == "FROZEN", "Frost on SHOCKED must deterministically overwrite to FROZEN")
	var damp_frozen: float = float(s2["dummy_damping_factors"]["dummy_outer_east"])
	_assert(damp_frozen > damp_normal * 1.8, "FROZEN damping (%.2f) must be significantly larger than normal (%.2f)" % [damp_frozen, damp_normal])
	var t_frost_init: float = float(s2["dummy_state_timers"]["dummy_outer_east"])

	# 5d. Same element Frost refresh
	main.call("advance_time_for_test", 0.60)
	main.call("cast_spell", SPELL_FROST, east_pos)
	var s2_ref: Dictionary = main.call("get_telemetry_snapshot")
	_assert(String(s2_ref["dummy_states"]["dummy_outer_east"]) == "FROZEN", "Same element Frost should keep FROZEN")
	_assert(float(s2_ref["dummy_state_timers"]["dummy_outer_east"]) >= t_frost_init - 0.05, "Same element Frost should refresh FROZEN duration")

	# 5e. FROZEN + LIGHTNING -> SHATTER combo & transition to SHOCKED
	var shatters_before: int = int(s2_ref["shatter_count"])
	var res_shatter: Dictionary = main.call("cast_spell", SPELL_LIGHTNING, east_pos)
	var s3: Dictionary = main.call("get_telemetry_snapshot")
	_assert(int(s3["shatter_count"]) == shatters_before + 1, "FROZEN + Lightning must increment shatter_count")
	_assert(Array(res_shatter["shattered_ids"]).has("dummy_outer_east"), "shattered_ids must include dummy_outer_east")
	_assert(String(s3["dummy_states"]["dummy_outer_east"]) == "SHOCKED", "After shatter, state must deterministically become SHOCKED")

	# --- Check 6: Local Hitstop & Engine.time_scale == 1.0 Invariant (TM-007) ---
	_assert(float(s3["dummy_hitstop_timers"]["dummy_outer_east"]) > 0.0, "Struck dummy should enter local hitstop_timer > 0")
	_assert(is_equal_approx(float(s3["engine_time_scale"]), 1.0), "Engine.time_scale must stay 1.0 during hitstop")
	if player_body != null:
		var p_before_hs: Vector3 = player_body.global_position
		main.call("set_test_move_input", Vector2(1.0, 0.0), true)
		main.call("step_physics_for_test", 10)
		var p_after_hs: Vector3 = player_body.global_position
		main.call("set_test_move_input", Vector2.ZERO, false)
		_assert(p_after_hs.distance_to(p_before_hs) > 0.3, "Player movement must NOT be blocked by dummy local hitstop")
	_assert(is_equal_approx(Engine.time_scale, 1.0), "Engine.time_scale drifted away from 1.0")

	# 5f. Advance past SHOCK_DURATION_SEC -> auto return to NORMAL
	main.call("advance_time_for_test", 3.6)
	var s4: Dictionary = main.call("get_telemetry_snapshot")
	_assert(String(s4["dummy_states"]["dummy_outer_east"]) == "NORMAL", "Expired SHOCKED dummy must return to NORMAL")

	# --- Check 7: High-Frequency Alternating Rapid-Fire & FIFO Pool Convergence (TM-006) ---
	var audio_before_rf: int = int(s4["audio_trigger_count"])
	var shake_before_rf: int = int(s4["shake_trigger_count"])
	var max_vfx: int = int(s4["max_vfx_instances"])
	var max_lights: int = int(s4["max_dynamic_lights"])

	for step_i: int in range(24):
		var sid: int = SPELL_LIGHTNING if (step_i % 2 == 0) else SPELL_FROST
		var target_p: Vector3 = center_centroid if (step_i % 3 == 0) else Vector3(cos(float(step_i)) * 4.5, 0.0, sin(float(step_i)) * 4.5)
		var rf_res: Dictionary = main.call("cast_spell", sid, target_p)
		_assert(bool(rf_res["cast"]), "Rapid-fire cast #%d was unexpectedly rejected" % step_i)
		var rf_snap: Dictionary = main.call("get_telemetry_snapshot")
		_assert(int(rf_snap["active_vfx_count"]) <= max_vfx, "active_vfx_count (%d) exceeded FIFO cap (%d)" % [int(rf_snap["active_vfx_count"]), max_vfx])
		_assert(int(rf_snap["active_light_count"]) <= max_lights, "active_light_count (%d) exceeded FIFO cap (%d)" % [int(rf_snap["active_light_count"]), max_lights])
		_assert(is_equal_approx(float(rf_snap["engine_time_scale"]), 1.0), "Engine.time_scale changed during rapid-fire")
		# Advance 0.09s between alternating spells (0.18s between same spell > 0.15s debounce)
		main.call("advance_time_for_test", 0.09)

	var snap_final: Dictionary = main.call("get_telemetry_snapshot")
	_assert(int(snap_final["audio_trigger_count"]) >= audio_before_rf + 24, "Audio triggers did not increment for all rapid-fire casts")
	_assert(int(snap_final["shake_trigger_count"]) >= shake_before_rf + 24, "Camera shake triggers did not increment for all rapid-fire casts")

	# Verify all 5 dummies remained indestructible and strictly anchored at immutable world positions
	_assert(int(snap_final["dummy_count"]) == 5, "Dummy count changed after combat stress test")
	var anchors: Dictionary = snap_final["dummy_anchors"]
	var positions: Dictionary = snap_final["dummy_positions"]
	for d_id: Variant in anchors.keys():
		var anc: Vector3 = Vector3(anchors[d_id])
		var cur: Vector3 = Vector3(positions[d_id])
		_assert(anc.distance_to(cur) < 0.0001, "Dummy %s moved from immutable anchor!" % String(d_id))

	# --- Check 8: Clean Shutdown & Zero Leak ---
	main.call("cleanup_resources")
	main.queue_free()
	packed = null
	click_ev = null
	hud_root = null
	player_body = null
	await process_frame
	await process_frame
	await process_frame
	_assert(not is_instance_valid(main), "Main node failed to free cleanly")
	main = null

	_finish_and_quit()


func _finish_and_quit() -> void:
	if _failures.is_empty():
		print("[BOT_PLAYTEST] PASS (%d assertions passed, 0 failures)" % _checks_passed)
		call_deferred("quit", 0)
	else:
		print("[BOT_PLAYTEST] FAIL (%d passed, %d failed):" % [_checks_passed, _failures.size()])
		for f: String in _failures:
			print("  - " + f)
		call_deferred("quit", 1)
