extends Node2D

enum GameMode {
	PLAYING,
	DEMO,
	COMPLETED,
}

const DUSK_WORLD_SHADER_PATH: String = "res://shaders/dusk_world.gdshader"
const SOFT_PARTICLE_SHADER_PATH: String = "res://shaders/soft_particle.gdshader"
const MIN_PARTICLE_PX: float = 3.0
const MAX_PARTICLE_PX: float = 12.0
const GAMEPLAY_PARTICLE_POOL_SIZE: int = 48
const AMBIENT_PARTICLE_POOL_SIZE: int = 28


class PlatformDef extends RefCounted:
	var rect: Rect2 = Rect2()
	# Bitmask: 1 = left face climbable, 2 = right face climbable
	var climbable_sides: int = 0
	var highlight_top: bool = true

	static func create(r: Rect2, sides: int = 0, top_hl: bool = true) -> PlatformDef:
		var p: PlatformDef = PlatformDef.new()
		p.rect = r
		p.climbable_sides = sides
		p.highlight_top = top_hl
		return p


class CheckpointDef extends RefCounted:
	var index: int = 0
	var position: Vector2 = Vector2.ZERO
	var trigger_rect: Rect2 = Rect2()

	static func create(idx: int, pos: Vector2, trig: Rect2) -> CheckpointDef:
		var cp: CheckpointDef = CheckpointDef.new()
		cp.index = idx
		cp.position = pos
		cp.trigger_rect = trig
		return cp


class GoalDef extends RefCounted:
	var position: Vector2 = Vector2.ZERO
	var trigger_rect: Rect2 = Rect2()

	static func create(pos: Vector2, trig: Rect2) -> GoalDef:
		var g: GoalDef = GoalDef.new()
		g.position = pos
		g.trigger_rect = trig
		return g


class LevelDefinition extends RefCounted:
	var spawn_point: Vector2 = Vector2.ZERO
	var kill_y: float = 920.0
	var platforms: Array[PlatformDef] = []
	var checkpoints: Array[CheckpointDef] = []
	var goal_zone: GoalDef = null
	var shaft_left_x: float = 2644.0
	var shaft_right_x: float = 2800.0
	var shaft_inner_width: float = 156.0
	var shaft_floor_y: float = 450.0
	var shaft_summit_y: float = 110.0

	static func build_dusk_ruins_slice() -> LevelDefinition:
		var def: LevelDefinition = LevelDefinition.new()
		def.spawn_point = Vector2(180.0, 640.0)
		def.kill_y = 920.0

		# Section 1: Warm-up flat ruins courtyard
		def.platforms.append(PlatformDef.create(Rect2(80.0, 640.0, 420.0, 180.0), 0, true))
		def.platforms.append(PlatformDef.create(Rect2(610.0, 610.0, 240.0, 210.0), 0, true))
		def.platforms.append(PlatformDef.create(Rect2(995.0, 560.0, 240.0, 260.0), 0, true))

		# Section 2: Elevation stepping pillars & Checkpoint 0 sanctuary
		def.platforms.append(PlatformDef.create(Rect2(1395.0, 600.0, 200.0, 220.0), 0, true))
		def.platforms.append(PlatformDef.create(Rect2(1735.0, 515.0, 220.0, 305.0), 0, true))
		def.platforms.append(PlatformDef.create(Rect2(2100.0, 450.0, 320.0, 370.0), 0, true))

		# Section 3: Chimney base & double-wall climb shaft (inner width = 156px < stable reach ~226px)
		def.platforms.append(PlatformDef.create(Rect2(2540.0, 450.0, 360.0, 370.0), 0, true))
		# Left shaft wall: right face (bit 2) climbable at x = 2644, archway entrance below y = 360
		def.platforms.append(PlatformDef.create(Rect2(2564.0, -20.0, 80.0, 380.0), 2, false))
		# Right shaft wall + summit terrace: left face (bit 1) climbable at x = 2800, walkable top at y = 110
		def.platforms.append(PlatformDef.create(Rect2(2800.0, 110.0, 340.0, 340.0), 1, true))

		# Section 4: Sunset leap stone & ancient goal stele plateau
		def.platforms.append(PlatformDef.create(Rect2(3300.0, 130.0, 160.0, 120.0), 0, true))
		def.platforms.append(PlatformDef.create(Rect2(3610.0, 100.0, 360.0, 260.0), 0, true))

		def.shaft_left_x = 2564.0 + 80.0
		def.shaft_right_x = 2800.0
		def.shaft_inner_width = def.shaft_right_x - def.shaft_left_x
		def.shaft_floor_y = 450.0
		def.shaft_summit_y = 110.0

		def.checkpoints.append(
			CheckpointDef.create(0, Vector2(2260.0, 450.0), Rect2(2200.0, 330.0, 120.0, 120.0))
		)
		def.checkpoints.append(
			CheckpointDef.create(1, Vector2(3020.0, 110.0), Rect2(2960.0, -10.0, 120.0, 120.0))
		)
		def.goal_zone = GoalDef.create(Vector2(3820.0, 100.0), Rect2(3760.0, -50.0, 120.0, 150.0))
		return def


class GameSessionState extends RefCounted:
	var game_mode: int = GameMode.PLAYING
	var active_checkpoint_index: int = -1
	var respawn_position: Vector2 = Vector2.ZERO
	var demo_frame: int = 0


class SoftParticleItem extends RefCounted:
	var node: Polygon2D = null
	var active: bool = false
	var velocity: Vector2 = Vector2.ZERO
	var age: float = 0.0
	var lifetime: float = 0.4
	var base_color: Color = Color(0.95, 0.72, 0.44, 0.8)
	var gravity_scale: float = 0.1
	var is_ambient: bool = false
	var size_px: float = 6.0


class ProceduralAudio extends RefCounted:
	var is_bypassed: bool = true
	var _players: Array[AudioStreamPlayer] = []
	var _streams: Dictionary = {}
	var _next_idx: int = 0

	func setup(parent: Node) -> void:
		var display_name: String = DisplayServer.get_name().to_lower()
		var audio_driver: String = AudioServer.get_driver_name().to_lower()
		if display_name == "headless" or audio_driver == "dummy":
			is_bypassed = true
			return

		is_bypassed = false
		_streams["jump"] = _synth_tone(240.0, 420.0, 0.11, 0.28, false)
		_streams["wall_jump"] = _synth_tone(310.0, 560.0, 0.12, 0.30, false)
		_streams["land"] = _synth_tone(125.0, 62.0, 0.075, 0.24, true)
		_streams["checkpoint"] = _synth_chord(PackedFloat32Array([392.0, 587.33, 783.99]), 0.28, 0.22)
		_streams["goal"] = _synth_chord(PackedFloat32Array([329.63, 493.88, 659.25, 987.77]), 0.50, 0.24)

		for i: int in range(4):
			var p: AudioStreamPlayer = AudioStreamPlayer.new()
			p.name = "ProceduralSfx_%d" % i
			parent.add_child(p)
			_players.append(p)

	func play_sfx(key: String, volume_db: float = -8.0, pitch: float = 1.0) -> void:
		if is_bypassed or _players.is_empty() or not _streams.has(key):
			return
		var player: AudioStreamPlayer = _players[_next_idx]
		_next_idx = (_next_idx + 1) % _players.size()
		if not is_instance_valid(player):
			return
		player.stop()
		player.stream = _streams[key] as AudioStreamWAV
		player.volume_db = volume_db
		player.pitch_scale = pitch
		player.play()

	func cleanup() -> void:
		for p: AudioStreamPlayer in _players:
			if is_instance_valid(p):
				p.stop()
				p.stream = null
				p.queue_free()
		_players.clear()
		_streams.clear()
		is_bypassed = true

	func _synth_tone(
		freq_start: float,
		freq_end: float,
		duration: float,
		gain: float,
		with_noise: bool
	) -> AudioStreamWAV:
		var sample_rate: int = 22050
		var count: int = maxi(1, int(duration * float(sample_rate)))
		var data: PackedByteArray = PackedByteArray()
		data.resize(count * 2)
		var phase: float = 0.0
		var lcg: int = 1337
		for i: int in range(count):
			var t: float = float(i) / float(count)
			var freq: float = lerpf(freq_start, freq_end, t)
			phase += TAU * freq / float(sample_rate)
			var env: float = sin(minf(t * 8.0, 1.0) * PI * 0.5) * pow(1.0 - t, 1.6)
			var sample_val: float = sin(phase)
			if with_noise:
				lcg = (lcg * 1103515245 + 12345) & 0x7fffffff
				var n: float = (float(lcg) / 1073741824.0) - 1.0
				sample_val = sample_val * 0.65 + n * 0.35
			var s16: int = clampi(int(sample_val * env * gain * 32767.0), -32767, 32767)
			data.encode_s16(i * 2, s16)
		return _wrap_wav(data, sample_rate)

	func _synth_chord(freqs: PackedFloat32Array, duration: float, gain: float) -> AudioStreamWAV:
		var sample_rate: int = 22050
		var count: int = maxi(1, int(duration * float(sample_rate)))
		var data: PackedByteArray = PackedByteArray()
		data.resize(count * 2)
		var inv_n: float = 1.0 / maxf(float(freqs.size()), 1.0)
		for i: int in range(count):
			var t: float = float(i) / float(count)
			var time_s: float = float(i) / float(sample_rate)
			var env: float = minf(t * 14.0, 1.0) * pow(1.0 - t, 1.8)
			var acc: float = 0.0
			for f: float in freqs:
				acc += sin(TAU * f * time_s) * inv_n
			var s16: int = clampi(int(acc * env * gain * 32767.0), -32767, 32767)
			data.encode_s16(i * 2, s16)
		return _wrap_wav(data, sample_rate)

	func _wrap_wav(pcm_bytes: PackedByteArray, sample_rate: int) -> AudioStreamWAV:
		var wav: AudioStreamWAV = AudioStreamWAV.new()
		wav.format = AudioStreamWAV.FORMAT_16_BITS
		wav.mix_rate = sample_rate
		wav.stereo = false
		wav.data = pcm_bytes
		return wav


var level_def: LevelDefinition = null
var session: GameSessionState = GameSessionState.new()
var player: PlayerController = null
var camera: Camera2D = null
var audio_module: ProceduralAudio = ProceduralAudio.new()

var sky_shader: Shader = null
var particle_shader: Shader = null
var hud_layer: CanvasLayer = null
var sky_layer: CanvasLayer = null
var hud_root: Control = null

var _world_root: Node2D = null
var _parallax_layers: Array[Node2D] = []
var _parallax_factors: PackedFloat32Array = PackedFloat32Array([0.12, 0.28, 0.46])
var _level_root: Node2D = null
var _props_root: Node2D = null
var _particles_root: Node2D = null
var _particle_material: ShaderMaterial = null
var _particles: Array[SoftParticleItem] = []
var _checkpoint_materials: Array[ShaderMaterial] = []
var _goal_material: ShaderMaterial = null

var _status_label: Label = null
var _banner_panel: PanelContainer = null
var _banner_label: Label = null

# Deterministic input tracking
var _external_input_enabled: bool = false
var _external_input: PlayerController.InputState = PlayerController.InputState.new()
var _prev_jump_held: bool = false
var _suppress_jump_until_release: bool = false
var _pending_jump_pressed: bool = false
var _pending_r_pressed: bool = false
var _pending_f1_pressed: bool = false
var _pending_space_pressed: bool = false
var _pending_esc_pressed: bool = false
var _demo_prev_jump_held: bool = false
var _rng_state: int = 2463534242


func _ready() -> void:
	level_def = LevelDefinition.build_dusk_ruins_slice()
	session.game_mode = GameMode.PLAYING
	session.active_checkpoint_index = -1
	session.respawn_position = level_def.spawn_point
	session.demo_frame = 0

	sky_shader = load(DUSK_WORLD_SHADER_PATH) as Shader
	particle_shader = load(SOFT_PARTICLE_SHADER_PATH) as Shader

	_build_sky_layer()
	_build_world_hierarchy()
	_build_parallax_ruins()
	_build_level_geometry()
	_build_checkpoints_and_goal()
	_build_player_and_camera()
	_build_particle_pool()
	_build_hud()
	audio_module.setup(self)

	_snap_camera_to_player()
	_refresh_hud()


func _exit_tree() -> void:
	if player != null and is_instance_valid(player):
		if player.jumped.is_connected(_on_player_jumped):
			player.jumped.disconnect(_on_player_jumped)
		if player.landed.is_connected(_on_player_landed):
			player.landed.disconnect(_on_player_landed)
		if player.wall_sliding.is_connected(_on_player_wall_sliding):
			player.wall_sliding.disconnect(_on_player_wall_sliding)

	audio_module.cleanup()
	_particles.clear()
	_checkpoint_materials.clear()
	_parallax_layers.clear()
	_goal_material = null
	_particle_material = null
	sky_shader = null
	particle_shader = null
	level_def = null


func _input(event: InputEvent) -> void:
	if _external_input_enabled:
		return
	if event is InputEventKey:
		var key_event: InputEventKey = event as InputEventKey
		if key_event.pressed and not key_event.echo:
			var kc: int = key_event.keycode
			if kc == KEY_SPACE:
				_pending_space_pressed = true
				_pending_jump_pressed = true
			elif kc == KEY_Z or kc == KEY_W or kc == KEY_UP:
				_pending_jump_pressed = true
			elif kc == KEY_ESCAPE:
				_pending_esc_pressed = true
			elif kc == KEY_R:
				_pending_r_pressed = true
			elif kc == KEY_F1:
				_pending_f1_pressed = true


func _physics_process(delta: float) -> void:
	if player == null or level_def == null:
		return

	if not _external_input_enabled:
		_process_desktop_mode_keys()

	var step_input: PlayerController.InputState = PlayerController.InputState.new()
	if session.game_mode == GameMode.DEMO:
		step_input = _sample_demo_input(session.demo_frame)
		session.demo_frame += 1
	elif _external_input_enabled:
		step_input = _external_input
	else:
		step_input = _read_desktop_input_state()

	player.step_physics(step_input, delta)
	_evaluate_level_rules()
	_update_camera(delta)
	_update_parallax()
	_update_particles(delta)
	_update_monolith_visuals(delta)
	_refresh_hud()


# --- Public deterministic API for tests/bot_playtest.gd ---

func set_external_input_enabled(enabled: bool) -> void:
	_external_input_enabled = enabled
	_external_input = PlayerController.InputState.new()
	_clear_input_latches()


func set_external_input(input_state: PlayerController.InputState) -> void:
	_external_input = input_state if input_state != null else PlayerController.InputState.new()


func trigger_f1_demo() -> void:
	start_demo()


func trigger_skip_demo_key(is_space: bool) -> void:
	if session.game_mode == GameMode.DEMO:
		exit_demo_to_playing(is_space)


func trigger_restart_key() -> void:
	hard_restart()


func get_particle_sizes() -> PackedFloat32Array:
	var sizes: PackedFloat32Array = PackedFloat32Array()
	for item: SoftParticleItem in _particles:
		sizes.append(item.size_px)
	return sizes


func get_particle_shader_path() -> String:
	if _particle_material != null and _particle_material.shader != null:
		return _particle_material.shader.resource_path
	return ""


# --- Mode transitions & session rules ---

func start_demo() -> void:
	# Entering DEMO always isolates & hard-resets progress so player checkpoints/goal are never polluted
	_reset_level_state_internal(GameMode.DEMO)
	_demo_prev_jump_held = false
	_clear_input_latches()
	_refresh_hud()


func exit_demo_to_playing(consumed_space: bool) -> void:
	# Exiting DEMO hard-resets back to initial PLAYING state and consumes Space/Esc on the same frame
	_reset_level_state_internal(GameMode.PLAYING)
	player.clear_jump_buffer()
	_suppress_jump_until_release = consumed_space
	_prev_jump_held = consumed_space
	_clear_input_latches()
	_external_input = PlayerController.InputState.new()
	_refresh_hud()


func hard_restart() -> void:
	_reset_level_state_internal(GameMode.PLAYING)
	_suppress_jump_until_release = false
	_clear_input_latches()
	_refresh_hud()


func _reset_level_state_internal(target_mode: int) -> void:
	session.game_mode = target_mode
	session.active_checkpoint_index = -1
	session.respawn_position = level_def.spawn_point
	session.demo_frame = 0
	player.reset_atomically(level_def.spawn_point)
	_snap_camera_to_player()
	for mat: ShaderMaterial in _checkpoint_materials:
		mat.set_shader_parameter("activation", 0.0)
	if _goal_material != null:
		_goal_material.set_shader_parameter("activation", 0.35)


func _soft_respawn() -> void:
	player.reset_atomically(session.respawn_position)
	_snap_camera_to_player()
	_emit_burst(session.respawn_position + Vector2(0.0, -20.0), 10, Color(0.95, 0.72, 0.45, 0.85), 90.0)


func _evaluate_level_rules() -> void:
	var p_bounds: Rect2 = player.get_world_bounds()

	if session.game_mode == GameMode.DEMO:
		# Demo stays strictly isolated: fall or reaching goal loops the demo cleanly without setting COMPLETED/checkpoints
		if player.global_position.y > level_def.kill_y or p_bounds.intersects(level_def.goal_zone.trigger_rect) or session.demo_frame > 960:
			_reset_level_state_internal(GameMode.DEMO)
			_demo_prev_jump_held = false
		return

	if session.game_mode == GameMode.COMPLETED:
		# COMPLETED mode shields against kill_y soft respawn
		return

	# PLAYING mode: check strictly monotonic checkpoints
	for cp: CheckpointDef in level_def.checkpoints:
		if cp.index > session.active_checkpoint_index and p_bounds.intersects(cp.trigger_rect):
			session.active_checkpoint_index = cp.index
			session.respawn_position = cp.position
			_emit_burst(cp.position + Vector2(0.0, -48.0), 14, Color(0.98, 0.80, 0.44, 0.92), 125.0)
			audio_module.play_sfx("checkpoint", -7.0, 1.0)

	# Check goal stele
	if p_bounds.intersects(level_def.goal_zone.trigger_rect):
		session.game_mode = GameMode.COMPLETED
		_emit_burst(level_def.goal_zone.position + Vector2(0.0, -68.0), 20, Color(0.98, 0.82, 0.46, 0.95), 160.0)
		audio_module.play_sfx("goal", -6.0, 1.0)
		return

	# Check kill_y soft respawn
	if player.global_position.y > level_def.kill_y:
		_soft_respawn()


# --- Input sampling ---

func _clear_input_latches() -> void:
	_pending_jump_pressed = false
	_pending_r_pressed = false
	_pending_f1_pressed = false
	_pending_space_pressed = false
	_pending_esc_pressed = false


func _process_desktop_mode_keys() -> void:
	if _pending_f1_pressed:
		_pending_f1_pressed = false
		start_demo()
		return

	if session.game_mode == GameMode.DEMO:
		if _pending_space_pressed or _pending_esc_pressed:
			var used_space: bool = _pending_space_pressed
			_clear_input_latches()
			exit_demo_to_playing(used_space)
			return
		if _pending_r_pressed:
			_clear_input_latches()
			hard_restart()
			return
	else:
		if _pending_r_pressed:
			_clear_input_latches()
			hard_restart()
			return


func _read_desktop_input_state() -> PlayerController.InputState:
	var move_left: bool = Input.is_physical_key_pressed(KEY_A) or Input.is_physical_key_pressed(KEY_LEFT)
	var move_right: bool = Input.is_physical_key_pressed(KEY_D) or Input.is_physical_key_pressed(KEY_RIGHT)
	var move_x: float = float(int(move_right) - int(move_left))

	var jump_now: bool = (
		Input.is_physical_key_pressed(KEY_SPACE)
		or Input.is_physical_key_pressed(KEY_Z)
		or Input.is_physical_key_pressed(KEY_W)
		or Input.is_physical_key_pressed(KEY_UP)
	)

	if _suppress_jump_until_release:
		_pending_jump_pressed = false
		if not jump_now:
			_suppress_jump_until_release = false
		_prev_jump_held = jump_now
		return PlayerController.InputState.create(move_x, false, false, false)

	var jump_pressed: bool = _pending_jump_pressed or (jump_now and not _prev_jump_held)
	var jump_released: bool = (not jump_now) and _prev_jump_held
	_pending_jump_pressed = false
	_prev_jump_held = jump_now

	return PlayerController.InputState.create(move_x, jump_pressed, jump_now, jump_released)


func _sample_demo_input(frame: int) -> PlayerController.InputState:
	# Deterministic geometry-aware autopilot driving the exact same InputState contract
	var px: float = player.global_position.x
	var py: float = player.global_position.y
	var on_floor: bool = player.is_on_floor()

	var mx: float = 1.0
	var want_jump: bool = false

	if frame < 10:
		mx = 0.0
		want_jump = false
	elif px >= level_def.shaft_left_x - 8.0 and px <= level_def.shaft_right_x + 8.0 and py > level_def.shaft_summit_y + 12.0:
		# Inside double-wall chimney: alternate wall jumps up to the summit
		if on_floor:
			mx = 1.0
			want_jump = px > 2740.0
		elif player.state.wall_lock_timer > 0.0:
			mx = float(player.state.last_wall_normal_x)
			want_jump = true
		elif player.state.wall_coyote_timer > 0.0 and player.state.last_touch_wall_normal_x != 0:
			var normal_x: int = player.state.last_touch_wall_normal_x
			if player.state.last_wall_normal_x != normal_x:
				want_jump = not _demo_prev_jump_held
				mx = float(normal_x)
			else:
				mx = float(normal_x)
				want_jump = false
		else:
			# Steer toward the next target wall
			if player.state.last_wall_normal_x == -1:
				mx = -1.0
			else:
				mx = 1.0
			want_jump = player.velocity.y < -120.0
	else:
		# Horizontal platforming traversal
		mx = 1.0
		if on_floor:
			var near_ledge: bool = _is_near_right_ledge(px, py)
			want_jump = near_ledge
		else:
			want_jump = player.velocity.y < -60.0

	var jp: bool = want_jump and not _demo_prev_jump_held
	var jr: bool = (not want_jump) and _demo_prev_jump_held
	_demo_prev_jump_held = want_jump
	return PlayerController.InputState.create(mx, jp, want_jump, jr)


func _is_near_right_ledge(px: float, py: float) -> bool:
	for p: PlatformDef in level_def.platforms:
		if not p.highlight_top:
			continue
		var top_y: float = p.rect.position.y
		if absf(py - top_y) <= 10.0 and px >= p.rect.position.x and px <= p.rect.end.x:
			if p.rect.end.x - px <= 38.0 and p.rect.end.x < 3650.0:
				return true
	return false


# --- Scene & procedural visual builders ---

func _build_sky_layer() -> void:
	sky_layer = CanvasLayer.new()
	sky_layer.name = "SkyLayer"
	sky_layer.layer = -10
	add_child(sky_layer)

	var sky_rect: ColorRect = ColorRect.new()
	sky_rect.name = "DuskSky"
	sky_rect.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	sky_rect.mouse_filter = Control.MOUSE_FILTER_IGNORE
	var sky_mat: ShaderMaterial = ShaderMaterial.new()
	sky_mat.shader = sky_shader
	sky_mat.set_shader_parameter("surface_mode", 0)
	sky_rect.material = sky_mat
	sky_layer.add_child(sky_rect)


func _build_world_hierarchy() -> void:
	_world_root = Node2D.new()
	_world_root.name = "WorldRoot"
	add_child(_world_root)

	for i: int in range(3):
		var layer_node: Node2D = Node2D.new()
		layer_node.name = "ParallaxRuins_%d" % i
		layer_node.z_index = -30 + i * 10
		_world_root.add_child(layer_node)
		_parallax_layers.append(layer_node)

	_level_root = Node2D.new()
	_level_root.name = "LevelGeometry"
	_level_root.z_index = 0
	_world_root.add_child(_level_root)

	_props_root = Node2D.new()
	_props_root.name = "RuinsProps"
	_props_root.z_index = -2
	_world_root.add_child(_props_root)

	_particles_root = Node2D.new()
	_particles_root.name = "SoftParticles"
	_particles_root.z_index = 12
	_world_root.add_child(_particles_root)


func _build_parallax_ruins() -> void:
	var sil_colors: Array[Color] = [
		Color(0.34, 0.21, 0.34, 1.0),
		Color(0.26, 0.17, 0.29, 1.0),
		Color(0.21, 0.14, 0.25, 1.0),
	]
	var fog_strengths: PackedFloat32Array = PackedFloat32Array([0.62, 0.44, 0.28])

	for layer_idx: int in range(3):
		var mat: ShaderMaterial = ShaderMaterial.new()
		mat.shader = sky_shader
		mat.set_shader_parameter("surface_mode", 1)
		mat.set_shader_parameter("silhouette_color", sil_colors[layer_idx])
		mat.set_shader_parameter("fog_color", Color(0.76, 0.44, 0.36, 1.0))
		mat.set_shader_parameter("fog_strength", fog_strengths[layer_idx])

		var parent_layer: Node2D = _parallax_layers[layer_idx]
		var spacing: float = 290.0 - float(layer_idx) * 35.0
		var base_y: float = 820.0 + float(layer_idx) * 30.0
		for k: int in range(-2, 16):
			var x: float = float(k) * spacing + float(layer_idx * 85)
			var h: float = 240.0 + float((k * 73 + layer_idx * 41) % 210)
			var w: float = 52.0 + float((k * 37 + layer_idx * 19) % 44)
			var pillar: Polygon2D = _make_quad_polygon(Rect2(x, base_y - h, w, h + 220.0), mat)
			parent_layer.add_child(pillar)

			# Ruined arch lintel connecting alternating columns
			if (k + layer_idx) % 2 == 0:
				var lintel_h: float = 34.0 + float(layer_idx) * 8.0
				var lintel: Polygon2D = _make_quad_polygon(
					Rect2(x - 12.0, base_y - h - lintel_h * 0.6, spacing * 0.68, lintel_h),
					mat
				)
				parent_layer.add_child(lintel)


func _build_level_geometry() -> void:
	for idx: int in range(level_def.platforms.size()):
		var pdef: PlatformDef = level_def.platforms[idx]
		var body: StaticBody2D = StaticBody2D.new()
		body.name = "StoneBlock_%d" % idx
		body.position = pdef.rect.position
		body.set_meta("climbable_sides", pdef.climbable_sides)
		_level_root.add_child(body)

		var col: CollisionShape2D = CollisionShape2D.new()
		var rect_shape: RectangleShape2D = RectangleShape2D.new()
		rect_shape.size = pdef.rect.size
		col.shape = rect_shape
		col.position = pdef.rect.size * 0.5
		body.add_child(col)

		var mat: ShaderMaterial = ShaderMaterial.new()
		mat.shader = sky_shader
		mat.set_shader_parameter("surface_mode", 2)
		mat.set_shader_parameter("block_size", pdef.rect.size)
		mat.set_shader_parameter("highlight_top", 1.0 if pdef.highlight_top else 0.0)
		mat.set_shader_parameter("highlight_left_wall", 1.0 if (pdef.climbable_sides & 1) != 0 else 0.0)
		mat.set_shader_parameter("highlight_right_wall", 1.0 if (pdef.climbable_sides & 2) != 0 else 0.0)

		var visual: Polygon2D = _make_quad_polygon(Rect2(Vector2.ZERO, pdef.rect.size), mat)
		body.add_child(visual)


func _build_checkpoints_and_goal() -> void:
	for cp: CheckpointDef in level_def.checkpoints:
		var mat: ShaderMaterial = ShaderMaterial.new()
		mat.shader = sky_shader
		mat.set_shader_parameter("surface_mode", 3)
		mat.set_shader_parameter("activation", 0.0)
		mat.set_shader_parameter("rune_color", Color(0.98, 0.78, 0.42, 1.0))
		_checkpoint_materials.append(mat)

		var stele: Polygon2D = _make_quad_polygon(
			Rect2(cp.position.x - 19.0, cp.position.y - 92.0, 38.0, 92.0),
			mat
		)
		stele.name = "CheckpointStele_%d" % cp.index
		_props_root.add_child(stele)

	# Grand Goal Stele with twin framing pillars
	_goal_material = ShaderMaterial.new()
	_goal_material.shader = sky_shader
	_goal_material.set_shader_parameter("surface_mode", 3)
	_goal_material.set_shader_parameter("activation", 0.35)
	_goal_material.set_shader_parameter("rune_color", Color(0.98, 0.84, 0.48, 1.0))

	var gpos: Vector2 = level_def.goal_zone.position
	var goal_stele: Polygon2D = _make_quad_polygon(
		Rect2(gpos.x - 32.0, gpos.y - 144.0, 64.0, 144.0),
		_goal_material
	)
	goal_stele.name = "GoalStele"
	_props_root.add_child(goal_stele)


func _build_player_and_camera() -> void:
	player = PlayerController.new()
	player.name = "Player"
	player.z_index = 5
	_world_root.add_child(player)
	player.reset_atomically(level_def.spawn_point)

	player.jumped.connect(_on_player_jumped)
	player.landed.connect(_on_player_landed)
	player.wall_sliding.connect(_on_player_wall_sliding)

	camera = Camera2D.new()
	camera.name = "MainCamera"
	camera.zoom = Vector2(1.18, 1.18)
	camera.position_smoothing_enabled = true
	camera.position_smoothing_speed = 7.5
	camera.limit_left = -60
	camera.limit_right = 4160
	camera.limit_top = -340
	camera.limit_bottom = 860
	_world_root.add_child(camera)
	camera.make_current()


func _build_particle_pool() -> void:
	_particle_material = ShaderMaterial.new()
	_particle_material.shader = particle_shader
	_particle_material.set_shader_parameter("soft_edge", 0.84)
	_particle_material.set_shader_parameter("core_boost", 0.22)

	var total: int = GAMEPLAY_PARTICLE_POOL_SIZE + AMBIENT_PARTICLE_POOL_SIZE
	for i: int in range(total):
		var item: SoftParticleItem = SoftParticleItem.new()
		item.is_ambient = i >= GAMEPLAY_PARTICLE_POOL_SIZE
		var sz: float = clampf(4.0 + float(i % 7) * 1.1, MIN_PARTICLE_PX, MAX_PARTICLE_PX)
		item.size_px = sz
		var half: float = sz * 0.5
		var quad: Polygon2D = _make_quad_polygon(Rect2(-half, -half, sz, sz), _particle_material)
		quad.name = "SoftParticle_%d" % i
		_particles_root.add_child(quad)
		item.node = quad

		if item.is_ambient:
			item.active = true
			item.lifetime = 5.0 + _rand_unit() * 4.0
			item.age = _rand_unit() * item.lifetime
			item.base_color = Color(0.96, 0.74, 0.46, 0.42)
			item.velocity = Vector2(-12.0 - _rand_unit() * 14.0, -5.0 + _rand_unit() * 10.0)
			item.gravity_scale = 0.0
			quad.position = Vector2(
				level_def.spawn_point.x - 400.0 + _rand_unit() * 1800.0,
				-120.0 + _rand_unit() * 880.0
			)
			quad.visible = true
		else:
			item.active = false
			quad.visible = false

		_particles.append(item)


func _build_hud() -> void:
	hud_layer = CanvasLayer.new()
	hud_layer.name = "HudLayer"
	hud_layer.layer = 10
	add_child(hud_layer)

	hud_root = Control.new()
	hud_root.name = "HudRoot"
	hud_root.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	hud_layer.add_child(hud_root)

	# Top-left compact HUD badge
	var top_left_margin: MarginContainer = MarginContainer.new()
	top_left_margin.name = "TopLeftMargin"
	top_left_margin.set_anchors_preset(Control.PRESET_TOP_LEFT)
	top_left_margin.add_theme_constant_override("margin_left", 22)
	top_left_margin.add_theme_constant_override("margin_top", 18)
	hud_root.add_child(top_left_margin)

	var info_panel: PanelContainer = PanelContainer.new()
	info_panel.name = "InfoPanel"
	var panel_style: StyleBoxFlat = _make_hud_style(Color(0.15, 0.10, 0.21, 0.76), Color(0.90, 0.62, 0.36, 0.55))
	info_panel.add_theme_stylebox_override("panel", panel_style)
	top_left_margin.add_child(info_panel)

	var vbox: VBoxContainer = VBoxContainer.new()
	vbox.name = "InfoVBox"
	vbox.add_theme_constant_override("separation", 4)
	info_panel.add_child(vbox)

	var controls_label: Label = Label.new()
	controls_label.name = "ControlsLabel"
	controls_label.text = "DUSK RUINS  |  A/D · ←/→ 移动   Space/Z/W/↑ 跳跃·蹬墙   R 重开   F1 演示"
	controls_label.add_theme_font_size_override("font_size", 16)
	controls_label.add_theme_color_override("font_color", Color(0.97, 0.87, 0.74, 0.95))
	vbox.add_child(controls_label)

	_status_label = Label.new()
	_status_label.name = "StatusLabel"
	_status_label.text = "PLAYING  |  检查点: 0/2"
	_status_label.add_theme_font_size_override("font_size", 14)
	_status_label.add_theme_color_override("font_color", Color(0.92, 0.70, 0.48, 0.90))
	vbox.add_child(_status_label)

	# Top-center non-blocking mode / completion banner
	var center_box: HBoxContainer = HBoxContainer.new()
	center_box.name = "BannerAnchor"
	center_box.set_anchors_preset(Control.PRESET_TOP_WIDE)
	center_box.offset_top = 82.0
	center_box.alignment = BoxContainer.ALIGNMENT_CENTER
	hud_root.add_child(center_box)

	_banner_panel = PanelContainer.new()
	_banner_panel.name = "BannerPanel"
	var banner_style: StyleBoxFlat = _make_hud_style(Color(0.20, 0.12, 0.25, 0.86), Color(0.96, 0.74, 0.42, 0.80))
	_banner_panel.add_theme_stylebox_override("panel", banner_style)
	_banner_panel.visible = false
	center_box.add_child(_banner_panel)

	_banner_label = Label.new()
	_banner_label.name = "BannerLabel"
	_banner_label.add_theme_font_size_override("font_size", 20)
	_banner_label.add_theme_color_override("font_color", Color(0.98, 0.88, 0.70, 1.0))
	_banner_panel.add_child(_banner_label)

	_enforce_mouse_filter_ignore(sky_layer)
	_enforce_mouse_filter_ignore(hud_layer)


func _make_hud_style(bg: Color, border: Color) -> StyleBoxFlat:
	var st: StyleBoxFlat = StyleBoxFlat.new()
	st.bg_color = bg
	st.border_color = border
	st.set_border_width_all(1)
	st.set_corner_radius_all(6)
	st.content_margin_left = 14.0
	st.content_margin_right = 14.0
	st.content_margin_top = 8.0
	st.content_margin_bottom = 8.0
	return st


func _enforce_mouse_filter_ignore(root_node: Node) -> void:
	if root_node is Control:
		(root_node as Control).mouse_filter = Control.MOUSE_FILTER_IGNORE
	for child: Node in root_node.get_children():
		_enforce_mouse_filter_ignore(child)


func _make_quad_polygon(rect: Rect2, mat: ShaderMaterial) -> Polygon2D:
	var poly: Polygon2D = Polygon2D.new()
	poly.polygon = PackedVector2Array([
		rect.position,
		Vector2(rect.end.x, rect.position.y),
		rect.end,
		Vector2(rect.position.x, rect.end.y),
	])
	poly.uv = PackedVector2Array([
		Vector2(0.0, 0.0),
		Vector2(1.0, 0.0),
		Vector2(1.0, 1.0),
		Vector2(0.0, 1.0),
	])
	poly.color = Color.WHITE
	poly.material = mat
	return poly


# --- Particle, camera, parallax & feedback updates ---

func _on_player_jumped(world_pos: Vector2, is_wall_jump: bool, wall_normal_x: int) -> void:
	if is_wall_jump:
		_emit_burst(world_pos, 9, Color(0.97, 0.70, 0.42, 0.90), 110.0, Vector2(float(wall_normal_x) * 80.0, -45.0))
		audio_module.play_sfx("wall_jump", -7.0, 1.0)
	else:
		_emit_burst(world_pos, 7, Color(0.92, 0.74, 0.56, 0.82), 75.0, Vector2(0.0, -25.0))
		audio_module.play_sfx("jump", -8.0, 1.0)


func _on_player_landed(world_pos: Vector2, impact_speed: float) -> void:
	var count: int = 5 if impact_speed < 480.0 else 9
	_emit_burst(world_pos, count, Color(0.86, 0.66, 0.50, 0.78), 85.0, Vector2(0.0, -18.0))
	audio_module.play_sfx("land", -10.0, 0.95)


func _on_player_wall_sliding(world_pos: Vector2, wall_normal_x: int) -> void:
	_spawn_gameplay_particle(
		world_pos + Vector2(0.0, (_rand_unit() - 0.5) * 14.0),
		Vector2(float(wall_normal_x) * (18.0 + _rand_unit() * 24.0), -20.0 - _rand_unit() * 22.0),
		clampf(4.0 + _rand_unit() * 3.5, MIN_PARTICLE_PX, MAX_PARTICLE_PX),
		0.32 + _rand_unit() * 0.16,
		Color(0.95, 0.68, 0.44, 0.75),
		0.25
	)


func _emit_burst(
	origin: Vector2,
	count: int,
	color: Color,
	speed: float,
	bias_vel: Vector2 = Vector2.ZERO
) -> void:
	for _i: int in range(count):
		var angle: float = _rand_unit() * TAU
		var mag: float = (0.35 + _rand_unit() * 0.65) * speed
		var vel: Vector2 = Vector2(cos(angle) * mag, sin(angle) * mag * 0.65) + bias_vel
		var sz: float = clampf(4.5 + _rand_unit() * 6.5, MIN_PARTICLE_PX, MAX_PARTICLE_PX)
		_spawn_gameplay_particle(origin, vel, sz, 0.28 + _rand_unit() * 0.24, color, 0.20)


func _spawn_gameplay_particle(
	origin: Vector2,
	vel: Vector2,
	size_px: float,
	lifetime: float,
	color: Color,
	grav_scale: float
) -> void:
	var clamped_sz: float = clampf(size_px, MIN_PARTICLE_PX, MAX_PARTICLE_PX)
	for i: int in range(GAMEPLAY_PARTICLE_POOL_SIZE):
		var item: SoftParticleItem = _particles[i]
		if not item.active:
			item.active = true
			item.age = 0.0
			item.lifetime = maxf(0.08, lifetime)
			item.velocity = vel
			item.base_color = color
			item.gravity_scale = grav_scale
			item.size_px = clamped_sz
			var half: float = clamped_sz * 0.5
			item.node.polygon = PackedVector2Array([
				Vector2(-half, -half),
				Vector2(half, -half),
				Vector2(half, half),
				Vector2(-half, half),
			])
			item.node.position = origin
			item.node.color = color
			item.node.visible = true
			return


func _update_particles(delta: float) -> void:
	var cam_center: Vector2 = camera.global_position if camera != null else player.global_position
	for item: SoftParticleItem in _particles:
		if not item.active:
			continue
		item.age += delta
		if item.is_ambient:
			item.node.position += item.velocity * delta
			var phase: float = item.age / maxf(item.lifetime, 0.1)
			var alpha_wave: float = sin(phase * PI)
			item.node.color = Color(
				item.base_color.r,
				item.base_color.g,
				item.base_color.b,
				item.base_color.a * clampf(alpha_wave, 0.0, 1.0)
			)
			if item.age >= item.lifetime:
				item.age = 0.0
				item.node.position = cam_center + Vector2(
					(_rand_unit() - 0.5) * 1650.0,
					(_rand_unit() - 0.5) * 900.0
				)
		else:
			if item.age >= item.lifetime:
				item.active = false
				item.node.visible = false
				continue
			item.velocity.y += 420.0 * item.gravity_scale * delta
			item.velocity *= maxf(0.0, 1.0 - 2.6 * delta)
			item.node.position += item.velocity * delta
			var t: float = 1.0 - (item.age / item.lifetime)
			item.node.color = Color(
				item.base_color.r,
				item.base_color.g,
				item.base_color.b,
				item.base_color.a * t
			)


func _update_camera(delta: float) -> void:
	if camera == null:
		return
	var target: Vector2 = player.global_position + Vector2(float(player.state.facing) * 68.0, -56.0)
	camera.global_position = camera.global_position.lerp(target, clampf(8.5 * delta, 0.0, 1.0))


func _snap_camera_to_player() -> void:
	if camera == null or player == null:
		return
	camera.global_position = player.global_position + Vector2(68.0, -56.0)
	camera.reset_smoothing()


func _update_parallax() -> void:
	if camera == null:
		return
	var cam_x: float = camera.global_position.x
	var cam_y: float = camera.global_position.y
	for i: int in range(_parallax_layers.size()):
		var f: float = _parallax_factors[i]
		_parallax_layers[i].position = Vector2(cam_x * (1.0 - f) * 0.55, (cam_y - 460.0) * (1.0 - f) * 0.16)


func _update_monolith_visuals(delta: float) -> void:
	for i: int in range(_checkpoint_materials.size()):
		var mat: ShaderMaterial = _checkpoint_materials[i]
		var target_act: float = 1.0 if i <= session.active_checkpoint_index else 0.0
		var cur_act: float = float(mat.get_shader_parameter("activation"))
		mat.set_shader_parameter("activation", move_toward(cur_act, target_act, delta * 3.0))

	if _goal_material != null:
		var goal_target: float = 1.0 if session.game_mode == GameMode.COMPLETED else 0.35
		var cur_goal: float = float(_goal_material.get_shader_parameter("activation"))
		_goal_material.set_shader_parameter("activation", move_toward(cur_goal, goal_target, delta * 2.5))


func _refresh_hud() -> void:
	if _status_label == null or _banner_panel == null or _banner_label == null:
		return
	var cp_count: int = maxi(0, session.active_checkpoint_index + 1)
	var cp_total: int = level_def.checkpoints.size()
	if session.game_mode == GameMode.DEMO:
		_status_label.text = "DEMO 自动演示  |  按 Space / Esc 跳过回手操"
		_banner_label.text = "自动演示中  ·  按 Space / Esc 立即切回手操"
		_banner_panel.visible = true
	elif session.game_mode == GameMode.COMPLETED:
		_status_label.text = "COMPLETED 通关  |  检查点: %d/%d  |  按 R 重新挑战" % [cp_count, cp_total]
		_banner_label.text = "抵达黄昏石碑 · 通关达成  ·  按 R 重新挑战"
		_banner_panel.visible = true
	else:
		_status_label.text = "PLAYING 手动游玩  |  检查点: %d/%d" % [cp_count, cp_total]
		_banner_panel.visible = false


func _rand_unit() -> float:
	_rng_state = (_rng_state * 1664525 + 1013904223) & 0x7fffffff
	return float(_rng_state) / 2147483647.0
