extends SceneTree

const MAIN_SCENE_PATH: String = "res://scenes/Main.tscn"
const DUSK_SHADER_PATH: String = "res://shaders/dusk_world.gdshader"
const PARTICLE_SHADER_PATH: String = "res://shaders/soft_particle.gdshader"

var _failures: Array[String] = []
var _passes: Array[String] = []
var _main: Node2D = null


func _initialize() -> void:
	call_deferred("_run_all_tests")


func _assert_true(condition: bool, label: String, detail: String = "") -> void:
	if condition:
		_passes.append(label)
		print("[PASS] %s" % label)
	else:
		var msg: String = "%s%s" % [label, (" :: " + detail) if detail != "" else ""]
		_failures.append(msg)
		push_error("[FAIL] %s" % msg)


func _step_frames(count: int, input_state: PlayerController.InputState = null) -> void:
	var st: PlayerController.InputState = (
		input_state if input_state != null else PlayerController.InputState.new()
	)
	_main.call("set_external_input", st)
	for _i: int in range(count):
		await physics_frame


func _settle_at(pos: Vector2, frames: int = 4) -> void:
	var p: PlayerController = _main.get("player") as PlayerController
	p.reset_atomically(pos)
	await _step_frames(frames, PlayerController.InputState.create(0.0, false, false, false))


func _collect_controls(node: Node, out_list: Array[Control]) -> void:
	if node is Control:
		out_list.append(node as Control)
	for child: Node in node.get_children():
		_collect_controls(child, out_list)


func _run_all_tests() -> void:
	print("=== Dusk Ruins Platformer: Headless Playtest Bot ===")

	# 1. Project & viewport settings assertions (TM-010)
	var main_scene_cfg: String = str(ProjectSettings.get_setting("application/run/main_scene"))
	var vp_w: int = int(ProjectSettings.get_setting("display/window/size/viewport_width"))
	var vp_h: int = int(ProjectSettings.get_setting("display/window/size/viewport_height"))
	var renderer_cfg: String = str(ProjectSettings.get_setting("rendering/renderer/rendering_method"))
	var stretch_mode: String = str(ProjectSettings.get_setting("display/window/stretch/mode"))
	_assert_true(
		main_scene_cfg == MAIN_SCENE_PATH and vp_w == 1920 and vp_h == 1080 and renderer_cfg == "forward_plus",
		"TM-010 Project contract (Forward+, 1920x1080, Main.tscn)",
		"got main=%s size=%dx%d renderer=%s" % [main_scene_cfg, vp_w, vp_h, renderer_cfg]
	)
	_assert_true(
		stretch_mode == "canvas_items",
		"TM-010 Adaptive desktop stretch mode (canvas_items)",
		"got stretch_mode=%s" % stretch_mode
	)

	# Load and mount Main.tscn
	var packed: PackedScene = load(MAIN_SCENE_PATH) as PackedScene
	_assert_true(packed != null, "Load res://scenes/Main.tscn")
	if packed == null:
		_finish()
		return

	_main = packed.instantiate() as Node2D
	root.add_child(_main)
	await process_frame
	await physics_frame

	_main.call("set_external_input_enabled", true)

	# Test both 1920x1080 and 1280x800 viewport sizing on root window
	var win: Window = root
	win.size = Vector2i(1280, 800)
	await process_frame
	var size_1280: Vector2i = win.size
	win.size = Vector2i(1920, 1080)
	await process_frame
	var size_1920: Vector2i = win.size
	_assert_true(
		size_1280 == Vector2i(1280, 800) and size_1920 == Vector2i(1920, 1080),
		"TM-010 Dual desktop viewport adaptation (1280x800 & 1920x1080)",
		"got 1280=%s 1920=%s" % [str(size_1280), str(size_1920)]
	)

	var p: PlayerController = _main.get("player") as PlayerController
	var cfg: PlayerController.MovementConfig = p.config
	var level_def: Object = _main.get("level_def") as Object
	var session: Object = _main.get("session") as Object

	# 2. Direct-playable start & HUD MOUSE_FILTER_IGNORE (TM-007, TM-013)
	_assert_true(
		int(session.get("game_mode")) == 0,
		"TM-007 Direct-playable launch into PLAYING mode",
		"got mode=%d" % int(session.get("game_mode"))
	)

	var hud_controls: Array[Control] = []
	_collect_controls(_main.get("sky_layer") as Node, hud_controls)
	_collect_controls(_main.get("hud_layer") as Node, hud_controls)
	var all_ignore: bool = hud_controls.size() > 0
	for ctrl: Control in hud_controls:
		if ctrl.mouse_filter != Control.MOUSE_FILTER_IGNORE:
			all_ignore = false
			break
	_assert_true(
		all_ignore,
		"TM-007/TM-013 All non-interactive HUD & sky Controls use MOUSE_FILTER_IGNORE (%d nodes)" % hud_controls.size()
	)

	# 3. Shaders, soft particles 3-12px & headless audio bypass (TM-004, TM-013)
	var dusk_shader: Shader = load(DUSK_SHADER_PATH) as Shader
	var part_shader: Shader = load(PARTICLE_SHADER_PATH) as Shader
	var has_smoothstep: bool = part_shader != null and part_shader.code.contains("ALPHA *= smoothstep(")
	_assert_true(
		dusk_shader != null and dusk_shader.code.length() > 100 and part_shader != null and has_smoothstep,
		"TM-004 Shaders loaded & soft_particle.gdshader contains ALPHA *= smoothstep(...)"
	)

	var p_sizes: PackedFloat32Array = _main.call("get_particle_sizes") as PackedFloat32Array
	var p_shader_path: String = str(_main.call("get_particle_shader_path"))
	var sizes_ok: bool = p_sizes.size() > 0 and p_shader_path == PARTICLE_SHADER_PATH
	for sz: float in p_sizes:
		if sz < 3.0 or sz > 12.0:
			sizes_ok = false
			break
	_assert_true(
		sizes_ok,
		"TM-004/TM-013 All %d radial soft particles strictly within 3-12px" % p_sizes.size(),
		"shader=%s count=%d" % [p_shader_path, p_sizes.size()]
	)

	var audio_mod: Object = _main.get("audio_module") as Object
	_assert_true(
		bool(audio_mod.get("is_bypassed")),
		"TM-004 Headless procedural audio automatically bypassed"
	)

	# 4. MovementConfig invariants & player bottom-edge alignment (TM-001, TM-003)
	var shaft_w: float = float(level_def.get("shaft_inner_width"))
	var stable_reach: float = cfg.get_stable_wall_jump_reach_x()
	_assert_true(
		cfg.fall_gravity > cfg.rise_gravity and cfg.rise_gravity > 0.0
		and cfg.max_fall_speed > cfg.wall_slide_max_speed and cfg.wall_slide_max_speed > 0.0
		and shaft_w < stable_reach,
		"TM-001/TM-003 MovementConfig & shaft-width physics invariants",
		"fall=%.1f rise=%.1f max_fall=%.1f slide=%.1f shaft=%.1f reach=%.1f" % [
			cfg.fall_gravity, cfg.rise_gravity, cfg.max_fall_speed, cfg.wall_slide_max_speed, shaft_w, stable_reach
		]
	)

	var bottom_err: float = absf(p.get_visual_bottom_local_y() - p.get_collision_bottom_local_y())
	_assert_true(
		bottom_err == 0.0,
		"TM-003 Player visual bottom aligns strictly with CollisionShape2D bottom (err=0.0)",
		"err=%.4f" % bottom_err
	)

	# 5. TM-001: Variable jump height (short hop vs full jump) + apex low gravity + asymmetric fall gravity
	var spawn_pt: Vector2 = level_def.get("spawn_point") as Vector2
	await _settle_at(spawn_pt, 5)
	var start_y: float = p.global_position.y

	# Short hop: press jump 1 frame, release immediately on frame 2
	await _step_frames(1, PlayerController.InputState.create(0.0, true, true, false))
	await _step_frames(1, PlayerController.InputState.create(0.0, false, false, true))
	var short_min_y: float = p.global_position.y
	for _i: int in range(45):
		await _step_frames(1, PlayerController.InputState.create(0.0, false, false, false))
		short_min_y = minf(short_min_y, p.global_position.y)
		if p.is_on_floor() and _i > 4:
			break
	var short_height: float = start_y - short_min_y

	# Full jump: hold jump throughout rise and observe apex low gravity + fall gravity
	await _settle_at(spawn_pt, 5)
	await _step_frames(1, PlayerController.InputState.create(0.0, true, true, false))
	var full_min_y: float = p.global_position.y
	var saw_apex_low_grav: bool = false
	var saw_fall_grav: bool = false
	for _i: int in range(70):
		await _step_frames(1, PlayerController.InputState.create(0.0, false, true, false))
		full_min_y = minf(full_min_y, p.global_position.y)
		if p.state.in_apex_window and p.state.last_applied_gravity < cfg.rise_gravity:
			saw_apex_low_grav = true
		if p.velocity.y > cfg.apex_velocity_threshold + 10.0 and absf(p.state.last_applied_gravity - cfg.fall_gravity) < 1.0:
			saw_fall_grav = true
		if p.is_on_floor() and _i > 10:
			break
	var full_height: float = start_y - full_min_y

	_assert_true(
		short_height > 20.0 and full_height > 105.0 and short_height < full_height * 0.72,
		"TM-001 Variable jump height (short=%.1fpx < full=%.1fpx)" % [short_height, full_height],
		"short=%.1f full=%.1f" % [short_height, full_height]
	)
	_assert_true(
		saw_apex_low_grav and saw_fall_grav,
		"TM-001 Apex low-gravity window & asymmetric fall gravity verified",
		"apex=%s fall=%s" % [str(saw_apex_low_grav), str(saw_fall_grav)]
	)

	# 6. TM-002: Coyote time jump + no mid-air double jump + pre-landing jump buffer
	# Place right near P0 right edge (x = 500) and walk off
	await _settle_at(Vector2(492.0, 640.0), 4)
	var off_frames: int = 0
	for _i: int in range(15):
		await _step_frames(1, PlayerController.InputState.create(1.0, false, false, false))
		if not p.is_on_floor():
			off_frames += 1
			if off_frames == 3:
				break
	# 3 frames off ledge (~0.05s < 0.12s coyote_time): trigger jump
	await _step_frames(1, PlayerController.InputState.create(1.0, true, true, false))
	var coyote_jumped: bool = p.velocity.y < -450.0
	# Attempt illegal mid-air double jump 2 frames later
	await _step_frames(2, PlayerController.InputState.create(0.0, false, false, false))
	var vy_before_double: float = p.velocity.y
	await _step_frames(1, PlayerController.InputState.create(0.0, true, true, false))
	var prevented_double_jump: bool = p.velocity.y > vy_before_double - 20.0
	_assert_true(
		coyote_jumped and prevented_double_jump,
		"TM-002 Coyote-time jump triggers once & prevents mid-air double jump",
		"coyote=%s no_double=%s" % [str(coyote_jumped), str(prevented_double_jump)]
	)

	# Jump buffer test: drop from 55px above P0, press jump 3 frames before touchdown
	p.reset_atomically(Vector2(260.0, 560.0))
	var buffered_triggered: bool = false
	var pressed_in_air: bool = false
	for _i: int in range(35):
		var dist_to_floor: float = 640.0 - p.global_position.y
		if (not pressed_in_air) and dist_to_floor <= 28.0 and dist_to_floor > 4.0:
			pressed_in_air = true
			await _step_frames(1, PlayerController.InputState.create(0.0, true, true, false))
		else:
			await _step_frames(1, PlayerController.InputState.create(0.0, false, pressed_in_air, false))
		if pressed_in_air and p.velocity.y < -450.0:
			buffered_triggered = true
			break
	_assert_true(
		buffered_triggered,
		"TM-002 Pre-landing jump buffer triggers jump immediately on touchdown"
	)

	# 7. TM-003: Wall slide speed cap, single-wall climb suppression & alternating double-wall ascent
	# 7a. Wall slide speed cap on Right Shaft Wall (x = 2800)
	p.reset_atomically(Vector2(2785.0, 220.0))
	var saw_wall_slide: bool = false
	var max_slide_vy: float = 0.0
	for _i: int in range(32):
		await _step_frames(1, PlayerController.InputState.create(1.0, false, false, false))
		if p.state.mode == PlayerController.Mode.WALL_SLIDE:
			saw_wall_slide = true
			max_slide_vy = maxf(max_slide_vy, p.velocity.y)
	_assert_true(
		saw_wall_slide and max_slide_vy <= cfg.wall_slide_max_speed + 0.05,
		"TM-003 Wall slide caps fall speed (max_vy=%.1f <= %.1f)" % [max_slide_vy, cfg.wall_slide_max_speed],
		"saw=%s max_vy=%.2f" % [str(saw_wall_slide), max_slide_vy]
	)

	# 7b. Single-wall climb suppression (hold jump on kick, steer back into SAME right wall repeatedly)
	p.reset_atomically(Vector2(2785.0, 290.0))
	var single_wall_min_y: float = 290.0
	var penalty_seen: bool = false
	var prev_jump_sw: bool = false
	var saw_first_kick: bool = false
	var y_after_first_kick_min: float = 9999.0
	var y_after_penalty_min: float = 9999.0
	for _i: int in range(160):
		var can_kick_right_wall: bool = (
			p.state.wall_coyote_timer > 0.0
			and p.state.last_touch_wall_normal_x == -1
			and p.state.wall_lock_timer <= 0.0
		)
		var jp: bool = can_kick_right_wall and not prev_jump_sw
		var jh: bool = jp or (prev_jump_sw and p.velocity.y < -40.0)
		var jr: bool = (not jh) and prev_jump_sw
		await _step_frames(1, PlayerController.InputState.create(1.0, jp, jh, jr))
		prev_jump_sw = jh
		if p.state.last_wall_normal_x == -1:
			saw_first_kick = true
		if p.state.same_wall_penalty_triggered:
			penalty_seen = true
		if saw_first_kick and not penalty_seen:
			y_after_first_kick_min = minf(y_after_first_kick_min, p.global_position.y)
		if penalty_seen:
			y_after_penalty_min = minf(y_after_penalty_min, p.global_position.y)
		single_wall_min_y = minf(single_wall_min_y, p.global_position.y)
	# Must trigger same-wall penalty and post-penalty attempts must NOT climb higher than the initial kick
	_assert_true(
		penalty_seen and single_wall_min_y > 140.0 and y_after_penalty_min > y_after_first_kick_min,
		"TM-003 Same-wall climb penalty blocks infinite single-wall climbing (min_y=%.1f, post_penalty=%.1f)" % [
			single_wall_min_y, y_after_penalty_min
		],
		"penalty=%s min_y=%.1f first_min=%.1f pen_min=%.1f" % [
			str(penalty_seen), single_wall_min_y, y_after_first_kick_min, y_after_penalty_min
		]
	)

	# 7c. Alternating double-wall jump climb from shaft base (y = 450) to summit (y = 110)
	await _settle_at(Vector2(2750.0, 450.0), 4)
	# Initial jump toward right wall
	await _step_frames(1, PlayerController.InputState.create(1.0, true, true, false))
	var reached_summit: bool = false
	var prev_alt_j: bool = true
	for _i: int in range(200):
		var mx: float = 1.0
		var wj: bool = false
		if p.global_position.y <= 112.0 and p.global_position.x >= 2808.0 and p.is_on_floor():
			reached_summit = true
			break
		if p.state.wall_lock_timer > 0.0:
			mx = float(p.state.last_wall_normal_x)
			wj = true
		elif p.state.wall_coyote_timer > 0.0 and p.state.last_touch_wall_normal_x != 0 and p.state.last_wall_normal_x != p.state.last_touch_wall_normal_x:
			mx = float(p.state.last_touch_wall_normal_x)
			wj = not prev_alt_j
		else:
			if p.global_position.y < 145.0 and p.state.last_wall_normal_x == 1:
				mx = 1.0
			elif p.state.last_wall_normal_x == -1:
				mx = -1.0
			else:
				mx = 1.0
			wj = p.velocity.y < -120.0
		var jp: bool = wj and not prev_alt_j
		var jr: bool = (not wj) and prev_alt_j
		await _step_frames(1, PlayerController.InputState.create(mx, jp, wj, jr))
		prev_alt_j = wj
		if p.global_position.y <= 112.0 and p.global_position.x >= 2808.0 and p.is_on_floor():
			reached_summit = true
			break
	_assert_true(
		reached_summit,
		"TM-003 Alternating double-wall jump reliably climbs chimney to summit (y=%.1f)" % p.global_position.y,
		"final_pos=%s on_floor=%s" % [str(p.global_position), str(p.is_on_floor())]
	)

	# 7d. High-speed terminal fall & diagonal wall-corner collision anti-tunneling
	p.reset_atomically(Vector2(280.0, 60.0))
	p.velocity = Vector2(220.0, cfg.max_fall_speed)
	var max_obs_fall: float = 0.0
	for _i: int in range(60):
		await _step_frames(1, PlayerController.InputState.create(0.5, false, false, false))
		max_obs_fall = maxf(max_obs_fall, p.velocity.y)
		if p.is_on_floor():
			break
	var no_tunnel: bool = p.is_on_floor() and absf(p.global_position.y - 640.0) <= 2.0 and max_obs_fall <= cfg.max_fall_speed + 0.05
	# Diagonal impact into P1 corner (x = 610, y = 610)
	p.reset_atomically(Vector2(575.0, 585.0))
	p.velocity = Vector2(340.0, 420.0)
	await _step_frames(15, PlayerController.InputState.create(1.0, false, false, false))
	var not_stuck: bool = not is_nan(p.global_position.x) and not is_nan(p.global_position.y)
	_assert_true(
		no_tunnel and not_stuck,
		"NFR-003 High-speed fall terminal cap & diagonal corner anti-tunneling",
		"pos=%s max_fall=%.1f on_floor=%s" % [str(p.global_position), max_obs_fall, str(p.is_on_floor())]
	)

	# 8. TM-005: Monotonic checkpoints & kill_y soft respawn atomic reset
	_main.call("trigger_restart_key")
	await _step_frames(2)
	await _settle_at(Vector2(2260.0, 450.0), 3)
	var cp0_idx: int = int(session.get("active_checkpoint_index"))
	await _settle_at(Vector2(3020.0, 110.0), 3)
	var cp1_idx: int = int(session.get("active_checkpoint_index"))
	# Return to checkpoint 0 -> must NOT regress from 1 to 0
	await _settle_at(Vector2(2260.0, 450.0), 3)
	var cp_after_backtrack: int = int(session.get("active_checkpoint_index"))
	_assert_true(
		cp0_idx == 0 and cp1_idx == 1 and cp_after_backtrack == 1,
		"TM-005 Checkpoints activate monotonically and never regress (0 -> 1 -> stays 1)",
		"got %d -> %d -> %d" % [cp0_idx, cp1_idx, cp_after_backtrack]
	)

	# Trigger kill_y fall with non-zero velocity & active timers -> verify atomic soft respawn at CP1
	p.global_position = Vector2(2260.0, float(level_def.get("kill_y")) + 40.0)
	p.velocity = Vector2(250.0, 700.0)
	p.state.coyote_timer = 0.08
	p.state.jump_buffer_timer = 0.09
	p.state.wall_coyote_timer = 0.07
	p.state.wall_lock_timer = 0.05
	p.state.last_wall_normal_x = -1
	await _step_frames(1, PlayerController.InputState.create(0.0, false, false, false))
	var respawn_ok: bool = (
		p.global_position.distance_to(Vector2(3020.0, 110.0)) < 2.0
		and int(session.get("active_checkpoint_index")) == 1
		and p.velocity == Vector2.ZERO
		and p.state.coyote_timer == 0.0
		and p.state.jump_buffer_timer == 0.0
		and p.state.wall_coyote_timer == 0.0
		and p.state.wall_lock_timer == 0.0
		and p.state.last_wall_normal_x == 0
	)
	_assert_true(
		respawn_ok,
		"TM-005 kill_y soft respawn restores CP1 & atomically zeroes velocity/timers/wall_normal",
		"pos=%s cp=%d vel=%s timers=(%.2f,%.2f,%.2f,%.2f) wall=%d" % [
			str(p.global_position), int(session.get("active_checkpoint_index")), str(p.velocity),
			p.state.coyote_timer, p.state.jump_buffer_timer, p.state.wall_coyote_timer,
			p.state.wall_lock_timer, p.state.last_wall_normal_x
		]
	)

	# 9. TM-006: Goal COMPLETED shields against kill_y & R hard restart clears everything
	await _settle_at(Vector2(3820.0, 100.0), 3)
	var entered_completed: bool = int(session.get("game_mode")) == 2
	p.global_position = Vector2(4050.0, float(level_def.get("kill_y")) + 120.0)
	await _step_frames(5, PlayerController.InputState.create(0.0, false, false, false))
	var shielded_in_completed: bool = (
		int(session.get("game_mode")) == 2
		and p.global_position.y > float(level_def.get("kill_y"))
	)
	_main.call("trigger_restart_key")
	await _step_frames(1, PlayerController.InputState.create(0.0, false, false, false))
	var hard_reset_ok: bool = (
		int(session.get("game_mode")) == 0
		and int(session.get("active_checkpoint_index")) == -1
		and p.global_position.distance_to(spawn_pt) < 2.0
		and p.velocity == Vector2.ZERO
		and p.state.jump_buffer_timer == 0.0
		and p.state.last_wall_normal_x == 0
	)
	_assert_true(
		entered_completed and shielded_in_completed and hard_reset_ok,
		"TM-006 COMPLETED shields kill_y respawn & R hard restart resets all state",
		"comp=%s shield=%s reset=%s" % [str(entered_completed), str(shielded_in_completed), str(hard_reset_ok)]
	)

	# 10. TM-008: F1 DEMO isolation & Space/Esc non-penetrating skip (zero accidental jump)
	await _settle_at(Vector2(2260.0, 450.0), 3)
	_assert_true(int(session.get("active_checkpoint_index")) == 0, "TM-008 Pre-DEMO checkpoint active")
	_main.call("trigger_f1_demo")
	var demo_isolated: bool = (
		int(session.get("game_mode")) == 1
		and int(session.get("active_checkpoint_index")) == -1
		and p.global_position.distance_to(spawn_pt) < 2.0
	)
	await _step_frames(50)
	var demo_moved: bool = p.global_position.x > spawn_pt.x + 80.0
	# Skip demo via Space -> must reset to spawn, clear jump_buffer_timer, and NOT jump
	_main.call("trigger_skip_demo_key", true)
	var space_skip_immediate: bool = (
		int(session.get("game_mode")) == 0
		and int(session.get("active_checkpoint_index")) == -1
		and p.global_position.distance_to(spawn_pt) < 2.0
		and p.state.jump_buffer_timer == 0.0
	)
	await _step_frames(6, PlayerController.InputState.create(0.0, false, false, false))
	var no_accidental_jump: bool = p.is_on_floor() and absf(p.velocity.y) < 0.01

	# Also test Esc skip
	_main.call("trigger_f1_demo")
	await _step_frames(20)
	_main.call("trigger_skip_demo_key", false)
	await _step_frames(4, PlayerController.InputState.create(0.0, false, false, false))
	var esc_skip_ok: bool = (
		int(session.get("game_mode")) == 0
		and p.is_on_floor()
		and absf(p.velocity.y) < 0.01
	)
	_assert_true(
		demo_isolated and demo_moved and space_skip_immediate and no_accidental_jump and esc_skip_ok,
		"TM-008 F1 DEMO isolates progress & Space/Esc skip causes zero accidental jump",
		"iso=%s moved=%s imm=%s nojump=%s esc=%s" % [
			str(demo_isolated), str(demo_moved), str(space_skip_immediate), str(no_accidental_jump), str(esc_skip_ok)
		]
	)

	_finish()


func _finish() -> void:
	if _main != null and is_instance_valid(_main):
		_main.queue_free()
		_main = null
	await process_frame
	await process_frame

	print("=== Playtest Summary: %d PASSED, %d FAILED ===" % [_passes.size(), _failures.size()])
	if _failures.is_empty():
		quit(0)
	else:
		for f: String in _failures:
			printerr("FAILURE: %s" % f)
		quit(1)
