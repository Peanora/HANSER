extends Node3D

## Godot 4 Forward+ 纯代码 3D 魔法演武场核心控制器
## 全静态类型模块化实现：场地构建、角色移动与碰撞、鼠标射线钳制、双系 AoE 技能、
## 5 根锚定弹性复原木桩状态机、FIFO 特效/动态点光源对象池、程序化合成音效与非阻塞 HUD。

enum SpellId {
	LIGHTNING = 0,
	FROST = 1,
}

enum DummyGroup {
	CENTER_CLUSTER = 0,
	OUTER_SOLO = 1,
}

enum DummyState {
	NORMAL = 0,
	SHOCKED = 1,
	FROZEN = 2,
}

enum VfxKind {
	LIGHTNING = 0,
	FROST = 1,
	SHATTER = 2,
}

const ARENA_RADIUS: float = 11.5
const FLOOR_MESH_RADIUS: float = 12.6
const GROUND_Y: float = 0.0
const GUARDRAIL_SEGMENTS: int = 16

const PLAYER_MOVE_SPEED: float = 7.4
const PLAYER_ACCEL: float = 18.0
const PLAYER_RADIUS: float = 0.55
const PLAYER_SPAWN_POS: Vector3 = Vector3(0.0, 0.0, 4.8)

const LIGHTNING_RADIUS: float = 3.2
const FROST_RADIUS: float = 3.6
const SPELL_DEBOUNCE_SEC: float = 0.15
const SHOCK_DURATION_SEC: float = 3.2
const FROST_DURATION_SEC: float = 4.2
const HITSTOP_DURATION_SEC: float = 0.055

const DUMMY_SPRING_STIFFNESS_NORMAL: float = 48.0
const DUMMY_SPRING_DAMPING_NORMAL: float = 5.4
const DUMMY_SPRING_STIFFNESS_FROZEN: float = 19.0
const DUMMY_SPRING_DAMPING_FROZEN: float = 13.5
const DUMMY_MAX_TILT_RAD: float = 0.58

const MAX_VFX_INSTANCES: int = 12
const MAX_DYNAMIC_LIGHTS: int = 4
const AUDIO_PLAYER_POOL_SIZE: int = 6

const PARTICLE_SIZE_SPARK_M: float = 0.06
const PARTICLE_SIZE_FROST_M: float = 0.09
const PARTICLE_SIZE_SHATTER_M: float = 0.11
const PARTICLE_SIZE_AMBIENT_M: float = 0.05

const MAX_EMISSION_PBR: float = 1.75
const MAX_EMISSION_VFX: float = 1.95

const SHADER_SKY_PATH: String = "res://shaders/sky_atmosphere.gdshader"
const SHADER_PBR_PATH: String = "res://shaders/arena_pbr.gdshader"
const SHADER_VFX_PATH: String = "res://shaders/magic_vfx.gdshader"


class ArenaBounds:
	var arena_radius: float = ARENA_RADIUS
	var ground_y: float = GROUND_Y
	var guardrail_colliders: Array[StaticBody3D] = []


class SpellSpec:
	var spell_id: int = SpellId.LIGHTNING
	var display_name: String = ""
	var radius: float = LIGHTNING_RADIUS
	var debounce_sec: float = SPELL_DEBOUNCE_SEC
	var status_duration_sec: float = SHOCK_DURATION_SEC
	var cooldown_remaining: float = 0.0
	var is_ready: bool = true
	var primary_color: Color = Color(0.42, 0.78, 1.0)
	var core_color: Color = Color(0.92, 0.97, 1.0)

	func _init(
		p_id: int,
		p_name: String,
		p_radius: float,
		p_debounce: float,
		p_duration: float,
		p_primary: Color,
		p_core: Color
	) -> void:
		spell_id = p_id
		display_name = p_name
		radius = p_radius
		debounce_sec = p_debounce
		status_duration_sec = p_duration
		primary_color = p_primary
		core_color = p_core
		cooldown_remaining = 0.0
		is_ready = true

	func tick(delta: float) -> void:
		if cooldown_remaining > 0.0:
			cooldown_remaining = maxf(0.0, cooldown_remaining - delta)
		is_ready = cooldown_remaining <= 0.0001

	func trigger_debounce() -> void:
		cooldown_remaining = debounce_sec
		is_ready = false


class DummyTarget:
	var dummy_id: String = ""
	var anchor_position: Vector3 = Vector3.ZERO
	var group: int = DummyGroup.CENTER_CLUSTER
	var state: int = DummyState.NORMAL
	var state_timer: float = 0.0
	var tilt_angle: Vector2 = Vector2.ZERO
	var angular_velocity: Vector2 = Vector2.ZERO
	var damping_factor: float = DUMMY_SPRING_DAMPING_NORMAL
	var stiffness: float = DUMMY_SPRING_STIFFNESS_NORMAL
	var hitstop_timer: float = 0.0
	var flash_weight: float = 0.0
	var shock_weight: float = 0.0
	var frost_weight: float = 0.0
	var flash_color: Color = Color(0.85, 0.94, 1.0)
	var tremor_timer: float = 0.0
	var tremor_amp: float = 0.0
	var squash_weight: float = 0.0
	var hit_count: int = 0

	var root_node: Node3D = null
	var pivot_node: Node3D = null
	var collider_body: StaticBody3D = null
	var body_material: ShaderMaterial = null
	var ice_shell_root: Node3D = null
	var ice_shell_mat: ShaderMaterial = null
	var shock_aura_mesh: MeshInstance3D = null
	var shock_aura_mat: ShaderMaterial = null

	func state_name() -> String:
		match state:
			DummyState.SHOCKED:
				return "SHOCKED"
			DummyState.FROZEN:
				return "FROZEN"
			_:
				return "NORMAL"


class PooledLight:
	var light: OmniLight3D = null
	var active: bool = false
	var elapsed: float = 0.0
	var duration: float = 0.3
	var peak_energy: float = 3.0
	var hitstop_timer: float = 0.0


class PooledVfxSlot:
	var root: Node3D = null
	var active: bool = false
	var kind: int = VfxKind.LIGHTNING
	var elapsed: float = 0.0
	var duration: float = 0.5
	var hitstop_timer: float = 0.0
	var radius: float = LIGHTNING_RADIUS

	var ring_mesh: MeshInstance3D = null
	var ring_mat: ShaderMaterial = null
	var bolt_root: Node3D = null
	var bolt_mat: ShaderMaterial = null
	var spike_root: Node3D = null
	var spike_nodes: Array[Node3D] = []
	var spike_base_pos: Array[Vector3] = []
	var spike_target_scale: Array[Vector3] = []
	var spike_mat: ShaderMaterial = null
	var shard_root: Node3D = null
	var shard_nodes: Array[Node3D] = []
	var shard_vel: Array[Vector3] = []
	var shard_rot_vel: Array[Vector3] = []
	var shard_mat: ShaderMaterial = null
	var particles: CPUParticles3D = null
	var particle_mat: ShaderMaterial = null


class AudioBank:
	var lightning_wav: AudioStreamWAV = null
	var frost_wav: AudioStreamWAV = null
	var shatter_wav: AudioStreamWAV = null
	var players: Array[AudioStreamPlayer] = []
	var next_player_idx: int = 0

	func build(parent: Node) -> void:
		lightning_wav = _synth_lightning_wav()
		frost_wav = _synth_frost_wav()
		shatter_wav = _synth_shatter_wav()
		for i: int in range(AUDIO_PLAYER_POOL_SIZE):
			var player: AudioStreamPlayer = AudioStreamPlayer.new()
			player.name = "SfxPlayer_%d" % i
			player.volume_db = -5.5
			parent.add_child(player)
			players.append(player)

	func play_kind(kind: int) -> bool:
		var stream: AudioStreamWAV = null
		var vol_db: float = -5.5
		match kind:
			VfxKind.LIGHTNING:
				stream = lightning_wav
				vol_db = -4.5
			VfxKind.FROST:
				stream = frost_wav
				vol_db = -5.5
			VfxKind.SHATTER:
				stream = shatter_wav
				vol_db = -3.0
		if stream == null or players.is_empty():
			return false
		var chosen: AudioStreamPlayer = null
		for p: AudioStreamPlayer in players:
			if not p.playing:
				chosen = p
				break
		if chosen == null:
			chosen = players[next_player_idx]
			next_player_idx = (next_player_idx + 1) % players.size()
			chosen.stop()
		chosen.stream = stream
		chosen.volume_db = vol_db
		chosen.pitch_scale = randf_range(0.94, 1.07)
		if AudioServer.get_driver_name() != "Dummy":
			chosen.play()
		return true

	func is_valid() -> bool:
		return (
			lightning_wav != null and lightning_wav.data.size() > 100
			and frost_wav != null and frost_wav.data.size() > 100
			and shatter_wav != null and shatter_wav.data.size() > 100
			and players.size() == AUDIO_PLAYER_POOL_SIZE
		)

	func stop_and_release() -> void:
		for p: AudioStreamPlayer in players:
			if is_instance_valid(p):
				p.stop()
				p.stream = null
		players.clear()
		lightning_wav = null
		frost_wav = null
		shatter_wav = null

	func _make_wav(samples: PackedFloat32Array, mix_rate: int) -> AudioStreamWAV:
		var bytes: PackedByteArray = PackedByteArray()
		bytes.resize(samples.size() * 2)
		for i: int in range(samples.size()):
			var clamped: float = clampf(samples[i], -0.98, 0.98)
			var val: int = int(roundf(clamped * 32767.0))
			bytes[i * 2] = val & 0xFF
			bytes[i * 2 + 1] = (val >> 8) & 0xFF
		var wav: AudioStreamWAV = AudioStreamWAV.new()
		wav.format = AudioStreamWAV.FORMAT_16_BITS
		wav.mix_rate = mix_rate
		wav.stereo = false
		wav.data = bytes
		return wav

	func _synth_lightning_wav() -> AudioStreamWAV:
		var mix_rate: int = 22050
		var dur: float = 0.48
		var count: int = int(dur * float(mix_rate))
		var buf: PackedFloat32Array = PackedFloat32Array()
		buf.resize(count)
		var rng_state: int = 133791
		var lp: float = 0.0
		var phase: float = 0.0
		for i: int in range(count):
			var t: float = float(i) / float(mix_rate)
			rng_state = (rng_state * 1664525 + 1013904223) & 0x7FFFFFFF
			var white: float = (float(rng_state) / 1073741824.0) - 1.0
			lp = lerpf(lp, white, 0.14)
			var freq: float = lerpf(1180.0, 72.0, minf(t * 7.5, 1.0))
			phase += TAU * freq / float(mix_rate)
			var zap: float = sin(phase) * exp(-t * 15.0) * 0.55
			var crack: float = white * exp(-t * 28.0) * 0.72
			var thunder: float = (lp * 0.65 + sin(TAU * 58.0 * t) * 0.35) * exp(-t * 5.2) * 0.68
			var env_attack: float = minf(t / 0.004, 1.0)
			buf[i] = clampf((zap + crack + thunder) * env_attack, -0.95, 0.95)
		return _make_wav(buf, mix_rate)

	func _synth_frost_wav() -> AudioStreamWAV:
		var mix_rate: int = 22050
		var dur: float = 0.56
		var count: int = int(dur * float(mix_rate))
		var buf: PackedFloat32Array = PackedFloat32Array()
		buf.resize(count)
		var rng_state: int = 842107
		var bp: float = 0.0
		for i: int in range(count):
			var t: float = float(i) / float(mix_rate)
			rng_state = (rng_state * 1664525 + 1013904223) & 0x7FFFFFFF
			var white: float = (float(rng_state) / 1073741824.0) - 1.0
			bp = lerpf(bp, white, 0.22)
			var wind: float = (white - bp) * exp(-t * 5.0) * 0.34
			var shimmer: float = 0.7 + 0.3 * sin(TAU * 18.0 * t)
			var chime: float = (
				sin(TAU * 1318.5 * t) * 0.36
				+ sin(TAU * 1975.5 * t) * 0.28
				+ sin(TAU * 2793.8 * t) * 0.22
				+ sin(TAU * 3520.0 * t) * 0.14
			) * exp(-t * 6.8) * shimmer * 0.62
			var sub_freeze: float = sin(TAU * 146.8 * t) * exp(-t * 7.5) * 0.22
			var env_attack: float = minf(t / 0.012, 1.0)
			buf[i] = clampf((wind + chime + sub_freeze) * env_attack, -0.95, 0.95)
		return _make_wav(buf, mix_rate)

	func _synth_shatter_wav() -> AudioStreamWAV:
		var mix_rate: int = 22050
		var dur: float = 0.44
		var count: int = int(dur * float(mix_rate))
		var buf: PackedFloat32Array = PackedFloat32Array()
		buf.resize(count)
		var rng_state: int = 551923
		var tap_times: PackedFloat32Array = PackedFloat32Array([0.0, 0.018, 0.042, 0.078, 0.115])
		var tap_freqs: PackedFloat32Array = PackedFloat32Array([2680.0, 3420.0, 4180.0, 3120.0, 4760.0])
		for i: int in range(count):
			var t: float = float(i) / float(mix_rate)
			rng_state = (rng_state * 1664525 + 1013904223) & 0x7FFFFFFF
			var white: float = (float(rng_state) / 1073741824.0) - 1.0
			var sample: float = white * exp(-t * 24.0) * 0.55
			for k: int in range(tap_times.size()):
				var dt: float = t - tap_times[k]
				if dt >= 0.0:
					sample += sin(TAU * tap_freqs[k] * dt) * exp(-dt * 26.0) * 0.28
			sample += sin(TAU * 210.0 * t) * exp(-t * 16.0) * 0.25
			buf[i] = clampf(sample, -0.95, 0.95)
		return _make_wav(buf, mix_rate)


# --- Loaded Shaders ---
var _sky_shader: Shader = null
var _pbr_shader: Shader = null
var _vfx_shader: Shader = null

# --- World & Arena Nodes ---
var _world_env: WorldEnvironment = null
var _env_resource: Environment = null
var _arena_root: Node3D = null
var _arena_bounds: ArenaBounds = ArenaBounds.new()
var _ambient_particles: CPUParticles3D = null

# --- Player & Camera ---
var _player_body: CharacterBody3D = null
var _player_visual: Node3D = null
var _staff_tip_mesh: MeshInstance3D = null
var _staff_tip_mat: ShaderMaterial = null
var _camera_rig: Node3D = null
var _camera: Camera3D = null
var _camera_follow_target: Vector3 = Vector3(0.0, 0.0, 1.0)
var _camera_shake_trauma: float = 0.0
var _camera_shake_time: float = 0.0
var _player_cast_anim: float = 0.0
var _player_walk_phase: float = 0.0
var _test_move_input: Vector2 = Vector2.ZERO
var _use_test_move_input: bool = false

# --- Aiming & Spell Reticle ---
var _aim_world_pos: Vector3 = Vector3(0.0, 0.0, -3.25)
var _active_preview_spell: int = SpellId.LIGHTNING
var _reticle_mesh: MeshInstance3D = null
var _reticle_quad: QuadMesh = null
var _reticle_mat: ShaderMaterial = null

# --- Spells, Dummies, Pools & Audio ---
var _spell_specs: Dictionary = {}
var _dummies: Array[DummyTarget] = []
var _vfx_container: Node3D = null
var _vfx_slots: Array[PooledVfxSlot] = []
var _active_vfx_fifo: Array[PooledVfxSlot] = []
var _light_container: Node3D = null
var _light_pool: Array[PooledLight] = []
var _active_lights_fifo: Array[PooledLight] = []
var _audio_bank: AudioBank = AudioBank.new()

# --- HUD ---
var _hud_layer: CanvasLayer = null
var _hud_root: Control = null
var _hud_hint_panel: PanelContainer = null
var _hud_lightning_pill: PanelContainer = null
var _hud_frost_pill: PanelContainer = null
var _hud_lightning_label: Label = null
var _hud_frost_label: Label = null
var _hud_stats_label: Label = null
var _hud_shatter_callout: Label = null
var _shatter_callout_timer: float = 0.0

# --- Telemetry Counters ---
var _total_casts: int = 0
var _shatter_count: int = 0
var _shake_trigger_count: int = 0
var _audio_trigger_count: int = 0
var _cleaned_up: bool = false


func _ready() -> void:
	Engine.time_scale = 1.0
	_load_shaders()
	_init_spell_specs()
	_build_environment_and_lights()
	_build_arena_geometry()
	_build_dummies()
	_build_player_and_camera()
	_build_reticle()
	_build_vfx_and_light_pools()
	_audio_bank.build(self)
	_build_hud()
	_update_reticle_visual(0.0)
	_update_hud()


func _exit_tree() -> void:
	cleanup_resources()


func cleanup_resources() -> void:
	if _cleaned_up:
		return
	_cleaned_up = true
	Engine.time_scale = 1.0
	_audio_bank.stop_and_release()
	for slot: PooledVfxSlot in _vfx_slots:
		if is_instance_valid(slot.particles):
			slot.particles.emitting = false
		if is_instance_valid(slot.root):
			slot.root.visible = false
		slot.active = false
	_active_vfx_fifo.clear()
	_vfx_slots.clear()
	for pl: PooledLight in _light_pool:
		if is_instance_valid(pl.light):
			pl.light.visible = false
			pl.light.light_energy = 0.0
		pl.active = false
	_active_lights_fifo.clear()
	_light_pool.clear()
	if is_instance_valid(_ambient_particles):
		_ambient_particles.emitting = false
	_dummies.clear()
	_arena_bounds.guardrail_colliders.clear()
	_spell_specs.clear()


func _load_shaders() -> void:
	_sky_shader = load(SHADER_SKY_PATH) as Shader
	_pbr_shader = load(SHADER_PBR_PATH) as Shader
	_vfx_shader = load(SHADER_VFX_PATH) as Shader


func _init_spell_specs() -> void:
	_spell_specs[SpellId.LIGHTNING] = SpellSpec.new(
		SpellId.LIGHTNING,
		"雷电",
		LIGHTNING_RADIUS,
		SPELL_DEBOUNCE_SEC,
		SHOCK_DURATION_SEC,
		Color(0.38, 0.76, 1.0),
		Color(0.95, 0.98, 1.0)
	)
	_spell_specs[SpellId.FROST] = SpellSpec.new(
		SpellId.FROST,
		"寒冰",
		FROST_RADIUS,
		SPELL_DEBOUNCE_SEC,
		FROST_DURATION_SEC,
		Color(0.28, 0.86, 0.98),
		Color(0.88, 0.98, 1.0)
	)


func _build_environment_and_lights() -> void:
	_world_env = WorldEnvironment.new()
	_world_env.name = "WorldEnvironment"
	_env_resource = Environment.new()
	_env_resource.background_mode = Environment.BG_SKY

	var sky: Sky = Sky.new()
	var sky_mat: ShaderMaterial = ShaderMaterial.new()
	sky_mat.shader = _sky_shader
	sky.sky_material = sky_mat
	_env_resource.sky = sky

	# ACES Filmic Tonemap & Conservative Bloom Guardrail (zero whiteout!)
	_env_resource.tonemap_mode = Environment.TONE_MAPPER_ACES
	_env_resource.tonemap_exposure = 1.04
	_env_resource.tonemap_white = 6.0

	_env_resource.glow_enabled = true
	_env_resource.glow_normalized = true
	_env_resource.glow_intensity = 0.42
	_env_resource.glow_strength = 0.68
	_env_resource.glow_bloom = 0.10
	_env_resource.glow_hdr_threshold = 1.18
	_env_resource.glow_hdr_scale = 1.5
	_env_resource.glow_blend_mode = Environment.GLOW_BLEND_MODE_SCREEN

	_env_resource.ambient_light_source = Environment.AMBIENT_SOURCE_SKY
	_env_resource.ambient_light_energy = 0.56
	_env_resource.ambient_light_sky_contribution = 0.78

	_env_resource.fog_enabled = true
	_env_resource.fog_light_color = Color(0.16, 0.23, 0.36)
	_env_resource.fog_density = 0.0065
	_env_resource.fog_sky_affect = 0.25

	_world_env.environment = _env_resource
	add_child(_world_env)

	# Key Directional Light (crisp twilight moonlight/sunlight with soft shadows)
	var key_light: DirectionalLight3D = DirectionalLight3D.new()
	key_light.name = "KeySunLight"
	key_light.light_color = Color(0.92, 0.89, 0.98)
	key_light.light_energy = 1.32
	key_light.shadow_enabled = true
	key_light.directional_shadow_mode = DirectionalLight3D.SHADOW_PARALLEL_2_SPLITS
	key_light.shadow_blur = 1.4
	key_light.rotation_degrees = Vector3(-42.0, -34.0, 0.0)
	add_child(key_light)

	# Cool Arcane Rim Fill Light (prevents pitch-black shadow faces)
	var fill_light: DirectionalLight3D = DirectionalLight3D.new()
	fill_light.name = "ArcaneFillLight"
	fill_light.light_color = Color(0.45, 0.65, 0.92)
	fill_light.light_energy = 0.40
	fill_light.shadow_enabled = false
	fill_light.rotation_degrees = Vector3(-28.0, 146.0, 0.0)
	add_child(fill_light)


func _build_arena_geometry() -> void:
	_arena_root = Node3D.new()
	_arena_root.name = "Arena"
	add_child(_arena_root)

	# Floor Mesh + StaticBody3D Collider (top flush at y = 0.0)
	var floor_body: StaticBody3D = StaticBody3D.new()
	floor_body.name = "ArenaFloor"
	_arena_root.add_child(floor_body)

	var floor_shape: CollisionShape3D = CollisionShape3D.new()
	var cyl_shape: CylinderShape3D = CylinderShape3D.new()
	cyl_shape.radius = FLOOR_MESH_RADIUS + 0.5
	cyl_shape.height = 1.2
	floor_shape.shape = cyl_shape
	floor_shape.position = Vector3(0.0, -0.6, 0.0)
	floor_body.add_child(floor_shape)

	var floor_mesh_inst: MeshInstance3D = MeshInstance3D.new()
	floor_mesh_inst.name = "FloorMesh"
	var floor_mesh: CylinderMesh = CylinderMesh.new()
	floor_mesh.top_radius = FLOOR_MESH_RADIUS
	floor_mesh.bottom_radius = FLOOR_MESH_RADIUS + 0.75
	floor_mesh.height = 1.2
	floor_mesh.radial_segments = 48
	floor_mesh_inst.mesh = floor_mesh
	floor_mesh_inst.position = Vector3(0.0, -0.6, 0.0)

	var floor_mat: ShaderMaterial = ShaderMaterial.new()
	floor_mat.shader = _pbr_shader
	floor_mat.set_shader_parameter("surface_mode", 0)
	floor_mat.set_shader_parameter("base_color", Color(0.30, 0.34, 0.40))
	floor_mat.set_shader_parameter("secondary_color", Color(0.18, 0.21, 0.27))
	floor_mat.set_shader_parameter("accent_color", Color(0.32, 0.68, 0.95))
	floor_mat.set_shader_parameter("base_roughness", 0.68)
	floor_mat.set_shader_parameter("max_emission", MAX_EMISSION_PBR)
	floor_mesh_inst.material_override = floor_mat
	floor_body.add_child(floor_mesh_inst)

	# Sub-tier stone base below the platform for grounded depth
	var under_tier: MeshInstance3D = MeshInstance3D.new()
	under_tier.name = "UnderPlatform"
	var under_cyl: CylinderMesh = CylinderMesh.new()
	under_cyl.top_radius = FLOOR_MESH_RADIUS + 1.15
	under_cyl.bottom_radius = FLOOR_MESH_RADIUS + 2.2
	under_cyl.height = 1.8
	under_cyl.radial_segments = 32
	under_tier.mesh = under_cyl
	under_tier.position = Vector3(0.0, -2.0, 0.0)
	var stone_mat: ShaderMaterial = _create_stone_pbr_material()
	under_tier.material_override = stone_mat
	_arena_root.add_child(under_tier)

	# Guardrail 16-sided perimeter (visual parapet + co-located StaticBody3D colliders)
	# Exact inner face apothem == ARENA_RADIUS (11.5m)
	var half_thick: float = 0.42
	var seg_angle: float = TAU / float(GUARDRAIL_SEGMENTS)
	var chord_len: float = 2.0 * (ARENA_RADIUS + half_thick) * tan(seg_angle * 0.5) + 0.16

	var crystal_mat: ShaderMaterial = ShaderMaterial.new()
	crystal_mat.shader = _vfx_shader
	crystal_mat.set_shader_parameter("vfx_mode", 5)
	crystal_mat.set_shader_parameter("primary_color", Color(0.32, 0.74, 0.98))
	crystal_mat.set_shader_parameter("core_color", Color(0.86, 0.96, 1.0))
	crystal_mat.set_shader_parameter("intensity", 1.25)
	crystal_mat.set_shader_parameter("max_emission", 1.55)
	crystal_mat.set_shader_parameter("fade_alpha", 0.88)

	for i: int in range(GUARDRAIL_SEGMENTS):
		var angle: float = (float(i) + 0.5) * seg_angle
		var outward: Vector3 = Vector3(cos(angle), 0.0, sin(angle))
		var center_pos: Vector3 = outward * (ARENA_RADIUS + half_thick)

		var rail_body: StaticBody3D = StaticBody3D.new()
		rail_body.name = "Guardrail_%02d" % i
		rail_body.position = Vector3(center_pos.x, 0.0, center_pos.z)
		rail_body.rotation.y = -angle + PI * 0.5
		_arena_root.add_child(rail_body)
		_arena_bounds.guardrail_colliders.append(rail_body)

		# Collider tall enough to strictly block player movement
		var col_shape: CollisionShape3D = CollisionShape3D.new()
		var box_col: BoxShape3D = BoxShape3D.new()
		box_col.size = Vector3(chord_len, 2.6, half_thick * 2.0)
		col_shape.shape = box_col
		col_shape.position = Vector3(0.0, 1.3, 0.0)
		rail_body.add_child(col_shape)

		# Visual low carved parapet wall so camera sightlines stay open
		var wall_mesh_inst: MeshInstance3D = MeshInstance3D.new()
		var wall_box: BoxMesh = BoxMesh.new()
		wall_box.size = Vector3(chord_len, 0.78, half_thick * 1.9)
		wall_mesh_inst.mesh = wall_box
		wall_mesh_inst.position = Vector3(0.0, 0.39, 0.0)
		wall_mesh_inst.material_override = stone_mat
		rail_body.add_child(wall_mesh_inst)

		# Carved top coping ledge
		var cap_inst: MeshInstance3D = MeshInstance3D.new()
		var cap_box: BoxMesh = BoxMesh.new()
		cap_box.size = Vector3(chord_len + 0.06, 0.14, half_thick * 2.25)
		cap_inst.mesh = cap_box
		cap_inst.position = Vector3(0.0, 0.84, 0.0)
		cap_inst.material_override = stone_mat
		rail_body.add_child(cap_inst)

		# Every 2nd vertex gets a stylized runic pillar with a hovering arcane crystal brazier
		if i % 2 == 0:
			var pillar_angle: float = float(i) * seg_angle
			var pillar_pos: Vector3 = Vector3(cos(pillar_angle), 0.0, sin(pillar_angle)) * (ARENA_RADIUS + 0.58)
			var pillar_root: Node3D = Node3D.new()
			pillar_root.name = "RunePillar_%d" % (i / 2)
			pillar_root.position = pillar_pos
			_arena_root.add_child(pillar_root)

			var shaft_inst: MeshInstance3D = MeshInstance3D.new()
			var shaft: CylinderMesh = CylinderMesh.new()
			shaft.top_radius = 0.34
			shaft.bottom_radius = 0.46
			shaft.height = 3.1
			shaft.radial_segments = 8
			shaft_inst.mesh = shaft
			shaft_inst.position = Vector3(0.0, 1.55, 0.0)
			shaft_inst.material_override = stone_mat
			pillar_root.add_child(shaft_inst)

			var crown_inst: MeshInstance3D = MeshInstance3D.new()
			var crown: CylinderMesh = CylinderMesh.new()
			crown.top_radius = 0.52
			crown.bottom_radius = 0.36
			crown.height = 0.32
			crown.radial_segments = 8
			crown_inst.mesh = crown
			crown_inst.position = Vector3(0.0, 3.18, 0.0)
			crown_inst.material_override = stone_mat
			pillar_root.add_child(crown_inst)

			var crystal_inst: MeshInstance3D = MeshInstance3D.new()
			var crystal: PrismMesh = PrismMesh.new()
			crystal.size = Vector3(0.36, 0.68, 0.36)
			crystal_inst.mesh = crystal
			crystal_inst.position = Vector3(0.0, 3.72, 0.0)
			crystal_inst.material_override = crystal_mat
			pillar_root.add_child(crystal_inst)

	# Ambient drifting arcane motes (soft radial 0.05m particles)
	_ambient_particles = CPUParticles3D.new()
	_ambient_particles.name = "AmbientArcaneMotes"
	_ambient_particles.amount = 42
	_ambient_particles.lifetime = 5.5
	_ambient_particles.preprocess = 2.0
	_ambient_particles.emission_shape = CPUParticles3D.EMISSION_SHAPE_RING
	_ambient_particles.emission_ring_radius = ARENA_RADIUS - 0.8
	_ambient_particles.emission_ring_inner_radius = 2.5
	_ambient_particles.emission_ring_height = 2.2
	_ambient_particles.emission_ring_axis = Vector3.UP
	_ambient_particles.direction = Vector3.UP
	_ambient_particles.spread = 22.0
	_ambient_particles.gravity = Vector3(0.0, 0.06, 0.0)
	_ambient_particles.initial_velocity_min = 0.15
	_ambient_particles.initial_velocity_max = 0.42
	_ambient_particles.position = Vector3(0.0, 1.4, 0.0)

	var mote_quad: QuadMesh = QuadMesh.new()
	mote_quad.size = Vector2(PARTICLE_SIZE_AMBIENT_M, PARTICLE_SIZE_AMBIENT_M)
	_ambient_particles.mesh = mote_quad

	var mote_mat: ShaderMaterial = _create_particle_material(
		Color(0.45, 0.78, 1.0),
		Color(0.88, 0.96, 1.0),
		1.15
	)
	_ambient_particles.material_override = mote_mat
	_ambient_particles.color_ramp = _create_fade_gradient(Color(0.55, 0.82, 1.0, 0.65))
	_arena_root.add_child(_ambient_particles)


func _create_stone_pbr_material() -> ShaderMaterial:
	var mat: ShaderMaterial = ShaderMaterial.new()
	mat.shader = _pbr_shader
	mat.set_shader_parameter("surface_mode", 1)
	mat.set_shader_parameter("base_color", Color(0.36, 0.39, 0.44))
	mat.set_shader_parameter("secondary_color", Color(0.20, 0.23, 0.29))
	mat.set_shader_parameter("base_roughness", 0.76)
	mat.set_shader_parameter("max_emission", MAX_EMISSION_PBR)
	return mat


func _build_dummies() -> void:
	var dummy_defs: Array[Dictionary] = [
		{"id": "dummy_center_1", "pos": Vector3(0.0, 0.0, -2.4), "group": DummyGroup.CENTER_CLUSTER},
		{"id": "dummy_center_2", "pos": Vector3(-1.55, 0.0, -3.7), "group": DummyGroup.CENTER_CLUSTER},
		{"id": "dummy_center_3", "pos": Vector3(1.55, 0.0, -3.7), "group": DummyGroup.CENTER_CLUSTER},
		{"id": "dummy_outer_west", "pos": Vector3(-7.6, 0.0, 2.2), "group": DummyGroup.OUTER_SOLO},
		{"id": "dummy_outer_east", "pos": Vector3(7.6, 0.0, 2.2), "group": DummyGroup.OUTER_SOLO},
	]
	var plinth_mat: ShaderMaterial = _create_stone_pbr_material()

	for def: Dictionary in dummy_defs:
		var d: DummyTarget = DummyTarget.new()
		d.dummy_id = String(def["id"])
		d.anchor_position = Vector3(def["pos"])
		d.group = int(def["group"])

		var root: Node3D = Node3D.new()
		root.name = d.dummy_id
		root.position = d.anchor_position
		_arena_root.add_child(root)
		d.root_node = root

		# Anchored StaticBody3D collider (never moves, blocks player cleanly)
		var col_body: StaticBody3D = StaticBody3D.new()
		col_body.name = "DummyCollider"
		var col_shape: CollisionShape3D = CollisionShape3D.new()
		var cyl: CylinderShape3D = CylinderShape3D.new()
		cyl.radius = 0.56
		cyl.height = 2.35
		col_shape.shape = cyl
		col_shape.position = Vector3(0.0, 1.175, 0.0)
		col_body.add_child(col_shape)
		root.add_child(col_body)
		d.collider_body = col_body

		# Fixed anchored stone plinth base
		var plinth_inst: MeshInstance3D = MeshInstance3D.new()
		var plinth: CylinderMesh = CylinderMesh.new()
		plinth.top_radius = 0.50
		plinth.bottom_radius = 0.60
		plinth.height = 0.28
		plinth.radial_segments = 12
		plinth_inst.mesh = plinth
		plinth_inst.position = Vector3(0.0, 0.14, 0.0)
		plinth_inst.material_override = plinth_mat
		root.add_child(plinth_inst)

		# Spring-hinged Pivot Node (tilts, quivers & squashes on hit, then elastically recovers)
		var pivot: Node3D = Node3D.new()
		pivot.name = "SpringPivot"
		pivot.position = Vector3(0.0, 0.26, 0.0)
		root.add_child(pivot)
		d.pivot_node = pivot

		# Dedicated per-dummy ShaderMaterial (mode 2: wood + flash + shock + frost)
		var mat: ShaderMaterial = ShaderMaterial.new()
		mat.shader = _pbr_shader
		mat.set_shader_parameter("surface_mode", 2)
		mat.set_shader_parameter("base_color", Color(0.56, 0.42, 0.28))
		mat.set_shader_parameter("secondary_color", Color(0.32, 0.22, 0.14))
		mat.set_shader_parameter("base_roughness", 0.78)
		mat.set_shader_parameter("flash_weight", 0.0)
		mat.set_shader_parameter("shock_weight", 0.0)
		mat.set_shader_parameter("frost_weight", 0.0)
		mat.set_shader_parameter("max_emission", MAX_EMISSION_PBR)
		d.body_material = mat

		# Central wooden spine post
		var post_inst: MeshInstance3D = MeshInstance3D.new()
		var post_mesh: CylinderMesh = CylinderMesh.new()
		post_mesh.top_radius = 0.11
		post_mesh.bottom_radius = 0.14
		post_mesh.height = 1.85
		post_mesh.radial_segments = 12
		post_inst.mesh = post_mesh
		post_inst.position = Vector3(0.0, 0.92, 0.0)
		post_inst.material_override = mat
		pivot.add_child(post_inst)

		# Armored straw/timber torso cylinder
		var torso_inst: MeshInstance3D = MeshInstance3D.new()
		var torso_mesh: CylinderMesh = CylinderMesh.new()
		torso_mesh.top_radius = 0.34
		torso_mesh.bottom_radius = 0.28
		torso_mesh.height = 0.92
		torso_mesh.radial_segments = 14
		torso_inst.mesh = torso_mesh
		torso_inst.position = Vector3(0.0, 1.06, 0.0)
		torso_inst.material_override = mat
		pivot.add_child(torso_inst)

		# Horizontal wooden crossbeam arms
		var arms_inst: MeshInstance3D = MeshInstance3D.new()
		var arms_mesh: CylinderMesh = CylinderMesh.new()
		arms_mesh.top_radius = 0.08
		arms_mesh.bottom_radius = 0.08
		arms_mesh.height = 1.24
		arms_mesh.radial_segments = 10
		arms_inst.mesh = arms_mesh
		arms_inst.position = Vector3(0.0, 1.32, 0.0)
		arms_inst.rotation_degrees = Vector3(0.0, 0.0, 90.0)
		arms_inst.material_override = mat
		pivot.add_child(arms_inst)

		# Carved wooden head + iron helm cap
		var head_inst: MeshInstance3D = MeshInstance3D.new()
		var head_mesh: SphereMesh = SphereMesh.new()
		head_mesh.radius = 0.24
		head_mesh.height = 0.48
		head_mesh.radial_segments = 14
		head_mesh.rings = 8
		head_inst.mesh = head_mesh
		head_inst.position = Vector3(0.0, 1.82, 0.0)
		head_inst.material_override = mat
		pivot.add_child(head_inst)

		# Translucent crystalline ice shell (scales up when FROZEN, shatters on Lightning!)
		var ice_root: Node3D = Node3D.new()
		ice_root.name = "IceShell"
		ice_root.position = Vector3(0.0, 0.95, 0.0)
		ice_root.scale = Vector3.ONE * 0.001
		ice_root.visible = false
		pivot.add_child(ice_root)
		d.ice_shell_root = ice_root

		var ice_mat: ShaderMaterial = ShaderMaterial.new()
		ice_mat.shader = _vfx_shader
		ice_mat.set_shader_parameter("vfx_mode", 5)
		ice_mat.set_shader_parameter("primary_color", Color(0.32, 0.82, 1.0))
		ice_mat.set_shader_parameter("core_color", Color(0.90, 0.98, 1.0))
		ice_mat.set_shader_parameter("intensity", 1.28)
		ice_mat.set_shader_parameter("max_emission", 1.65)
		ice_mat.set_shader_parameter("fade_alpha", 0.0)
		d.ice_shell_mat = ice_mat

		for s_idx: int in range(5):
			var shard_inst: MeshInstance3D = MeshInstance3D.new()
			var shard_cyl: CylinderMesh = CylinderMesh.new()
			shard_cyl.top_radius = 0.04
			shard_cyl.bottom_radius = 0.28 if s_idx == 0 else 0.19
			shard_cyl.height = 1.48 if s_idx == 0 else 0.95
			shard_cyl.radial_segments = 5
			shard_inst.mesh = shard_cyl
			if s_idx > 0:
				var a: float = float(s_idx - 1) * (TAU * 0.25) + 0.4
				shard_inst.position = Vector3(cos(a) * 0.28, -0.18, sin(a) * 0.28)
				shard_inst.rotation = Vector3(sin(a) * 0.34, a, -cos(a) * 0.34)
			shard_inst.material_override = ice_mat
			ice_root.add_child(shard_inst)

		# Shocked electric aura ring around torso
		var aura_inst: MeshInstance3D = MeshInstance3D.new()
		aura_inst.name = "ShockAura"
		var aura_quad: QuadMesh = QuadMesh.new()
		aura_quad.size = Vector2(1.45, 1.45)
		aura_inst.mesh = aura_quad
		aura_inst.rotation_degrees = Vector3(-90.0, 0.0, 0.0)
		aura_inst.position = Vector3(0.0, 0.12, 0.0)
		aura_inst.visible = false
		var aura_mat: ShaderMaterial = ShaderMaterial.new()
		aura_mat.shader = _vfx_shader
		aura_mat.set_shader_parameter("vfx_mode", 2)
		aura_mat.set_shader_parameter("primary_color", Color(0.38, 0.78, 1.0))
		aura_mat.set_shader_parameter("core_color", Color(0.92, 0.98, 1.0))
		aura_mat.set_shader_parameter("intensity", 1.35)
		aura_mat.set_shader_parameter("max_emission", 1.75)
		aura_mat.set_shader_parameter("fade_alpha", 0.0)
		aura_mat.set_shader_parameter("progress", 0.65)
		aura_inst.material_override = aura_mat
		root.add_child(aura_inst)
		d.shock_aura_mesh = aura_inst
		d.shock_aura_mat = aura_mat

		_dummies.append(d)


func _build_player_and_camera() -> void:
	_player_body = CharacterBody3D.new()
	_player_body.name = "Player"
	_player_body.position = PLAYER_SPAWN_POS
	add_child(_player_body)

	var col_shape: CollisionShape3D = CollisionShape3D.new()
	var cap: CapsuleShape3D = CapsuleShape3D.new()
	cap.radius = PLAYER_RADIUS
	cap.height = 1.8
	col_shape.shape = cap
	col_shape.position = Vector3(0.0, 0.9, 0.0)
	_player_body.add_child(col_shape)

	_player_visual = Node3D.new()
	_player_visual.name = "MageVisual"
	_player_body.add_child(_player_visual)

	var robe_mat: ShaderMaterial = ShaderMaterial.new()
	robe_mat.shader = _pbr_shader
	robe_mat.set_shader_parameter("surface_mode", 3)
	robe_mat.set_shader_parameter("base_color", Color(0.16, 0.22, 0.42))
	robe_mat.set_shader_parameter("secondary_color", Color(0.09, 0.12, 0.24))
	robe_mat.set_shader_parameter("accent_color", Color(0.32, 0.68, 0.98))
	robe_mat.set_shader_parameter("base_roughness", 0.56)
	robe_mat.set_shader_parameter("base_metallic", 0.15)
	robe_mat.set_shader_parameter("max_emission", MAX_EMISSION_PBR)

	var trim_mat: ShaderMaterial = ShaderMaterial.new()
	trim_mat.shader = _pbr_shader
	trim_mat.set_shader_parameter("surface_mode", 3)
	trim_mat.set_shader_parameter("base_color", Color(0.76, 0.62, 0.34))
	trim_mat.set_shader_parameter("secondary_color", Color(0.48, 0.36, 0.18))
	trim_mat.set_shader_parameter("accent_color", Color(0.92, 0.78, 0.45))
	trim_mat.set_shader_parameter("base_roughness", 0.32)
	trim_mat.set_shader_parameter("base_metallic", 0.72)
	trim_mat.set_shader_parameter("max_emission", MAX_EMISSION_PBR)

	# Stylized Mage Robe
	var cloak_inst: MeshInstance3D = MeshInstance3D.new()
	var cloak: CylinderMesh = CylinderMesh.new()
	cloak.top_radius = 0.26
	cloak.bottom_radius = 0.48
	cloak.height = 1.24
	cloak.radial_segments = 14
	cloak_inst.mesh = cloak
	cloak_inst.position = Vector3(0.0, 0.64, 0.0)
	cloak_inst.material_override = robe_mat
	_player_visual.add_child(cloak_inst)

	# Shoulder mantle
	var mantle_inst: MeshInstance3D = MeshInstance3D.new()
	var mantle: CylinderMesh = CylinderMesh.new()
	mantle.top_radius = 0.20
	mantle.bottom_radius = 0.42
	mantle.height = 0.30
	mantle.radial_segments = 12
	mantle_inst.mesh = mantle
	mantle_inst.position = Vector3(0.0, 1.22, 0.0)
	mantle_inst.material_override = trim_mat
	_player_visual.add_child(mantle_inst)

	# Hooded Head & Pointed Arcane Hat
	var head_inst: MeshInstance3D = MeshInstance3D.new()
	var head_sphere: SphereMesh = SphereMesh.new()
	head_sphere.radius = 0.21
	head_sphere.height = 0.42
	head_inst.mesh = head_sphere
	head_inst.position = Vector3(0.0, 1.52, 0.0)
	head_inst.material_override = robe_mat
	_player_visual.add_child(head_inst)

	var hat_inst: MeshInstance3D = MeshInstance3D.new()
	var hat_cone: CylinderMesh = CylinderMesh.new()
	hat_cone.top_radius = 0.02
	hat_cone.bottom_radius = 0.38
	hat_cone.height = 0.48
	hat_cone.radial_segments = 12
	hat_inst.mesh = hat_cone
	hat_inst.position = Vector3(0.0, 1.84, 0.04)
	hat_inst.rotation_degrees = Vector3(-10.0, 0.0, 0.0)
	hat_inst.material_override = robe_mat
	_player_visual.add_child(hat_inst)

	# Levitating Arcane Staff
	var staff_root: Node3D = Node3D.new()
	staff_root.name = "ArcaneStaff"
	staff_root.position = Vector3(0.52, 1.05, -0.18)
	_player_visual.add_child(staff_root)

	var staff_rod_inst: MeshInstance3D = MeshInstance3D.new()
	var staff_rod: CylinderMesh = CylinderMesh.new()
	staff_rod.top_radius = 0.032
	staff_rod.bottom_radius = 0.028
	staff_rod.height = 1.65
	staff_rod_inst.mesh = staff_rod
	staff_rod_inst.material_override = trim_mat
	staff_root.add_child(staff_rod_inst)

	_staff_tip_mesh = MeshInstance3D.new()
	var tip_prism: PrismMesh = PrismMesh.new()
	tip_prism.size = Vector3(0.18, 0.34, 0.18)
	_staff_tip_mesh.mesh = tip_prism
	_staff_tip_mesh.position = Vector3(0.0, 0.98, 0.0)
	_staff_tip_mat = ShaderMaterial.new()
	_staff_tip_mat.shader = _vfx_shader
	_staff_tip_mat.set_shader_parameter("vfx_mode", 5)
	_staff_tip_mat.set_shader_parameter("primary_color", Color(0.40, 0.78, 1.0))
	_staff_tip_mat.set_shader_parameter("core_color", Color(0.94, 0.98, 1.0))
	_staff_tip_mat.set_shader_parameter("intensity", 1.45)
	_staff_tip_mat.set_shader_parameter("max_emission", 1.85)
	_staff_tip_mat.set_shader_parameter("fade_alpha", 0.95)
	_staff_tip_mesh.material_override = _staff_tip_mat
	staff_root.add_child(_staff_tip_mesh)

	# Fixed 3/4 Elevated Isometric-Style Gentle Follow Camera
	_camera_rig = Node3D.new()
	_camera_rig.name = "CameraRig"
	add_child(_camera_rig)

	_camera = Camera3D.new()
	_camera.name = "MainCamera"
	_camera.fov = 45.0
	_camera.near = 0.2
	_camera.far = 140.0
	_camera_rig.add_child(_camera)
	_camera_follow_target = Vector3(0.0, 0.0, 0.6)
	_update_camera_transform(1.0)
	_camera.make_current()


func _build_reticle() -> void:
	_reticle_mesh = MeshInstance3D.new()
	_reticle_mesh.name = "SpellAimReticle"
	_reticle_quad = QuadMesh.new()
	var init_spec: SpellSpec = _spell_specs[SpellId.LIGHTNING]
	_reticle_quad.size = Vector2(init_spec.radius * 2.0, init_spec.radius * 2.0)
	_reticle_mesh.mesh = _reticle_quad
	_reticle_mesh.rotation_degrees = Vector3(-90.0, 0.0, 0.0)
	_reticle_mesh.position = Vector3(_aim_world_pos.x, 0.035, _aim_world_pos.z)

	_reticle_mat = ShaderMaterial.new()
	_reticle_mat.shader = _vfx_shader
	_reticle_mat.set_shader_parameter("vfx_mode", 1)
	_reticle_mat.set_shader_parameter("primary_color", init_spec.primary_color)
	_reticle_mat.set_shader_parameter("core_color", init_spec.core_color)
	_reticle_mat.set_shader_parameter("intensity", 1.35)
	_reticle_mat.set_shader_parameter("max_emission", 1.70)
	_reticle_mat.set_shader_parameter("fade_alpha", 0.88)
	_reticle_mat.set_shader_parameter("ready_weight", 1.0)
	_reticle_mesh.material_override = _reticle_mat
	add_child(_reticle_mesh)


func _build_vfx_and_light_pools() -> void:
	_vfx_container = Node3D.new()
	_vfx_container.name = "VfxPool"
	add_child(_vfx_container)

	for i: int in range(MAX_VFX_INSTANCES):
		var slot: PooledVfxSlot = _create_vfx_slot(i)
		_vfx_slots.append(slot)

	_light_container = Node3D.new()
	_light_container.name = "DynamicLightPool"
	add_child(_light_container)

	for i: int in range(MAX_DYNAMIC_LIGHTS):
		var pl: PooledLight = PooledLight.new()
		var light: OmniLight3D = OmniLight3D.new()
		light.name = "PooledOmniLight_%d" % i
		light.visible = false
		light.light_energy = 0.0
		light.omni_range = 9.0
		light.omni_attenuation = 1.6
		light.shadow_enabled = false
		_light_container.add_child(light)
		pl.light = light
		_light_pool.append(pl)


func _create_vfx_slot(idx: int) -> PooledVfxSlot:
	var slot: PooledVfxSlot = PooledVfxSlot.new()
	var root: Node3D = Node3D.new()
	root.name = "VfxSlot_%02d" % idx
	root.visible = false
	_vfx_container.add_child(root)
	slot.root = root

	# 1. Ground shockwave / frost nova disc
	var ring_inst: MeshInstance3D = MeshInstance3D.new()
	var ring_quad: QuadMesh = QuadMesh.new()
	ring_quad.size = Vector2(2.0, 2.0)
	ring_inst.mesh = ring_quad
	ring_inst.rotation_degrees = Vector3(-90.0, 0.0, 0.0)
	ring_inst.position = Vector3(0.0, 0.055, 0.0)
	var ring_mat: ShaderMaterial = ShaderMaterial.new()
	ring_mat.shader = _vfx_shader
	ring_mat.set_shader_parameter("vfx_mode", 2)
	ring_mat.set_shader_parameter("intensity", 1.55)
	ring_mat.set_shader_parameter("max_emission", MAX_EMISSION_VFX)
	ring_mat.set_shader_parameter("fade_alpha", 0.0)
	ring_inst.material_override = ring_mat
	root.add_child(ring_inst)
	slot.ring_mesh = ring_inst
	slot.ring_mat = ring_mat

	# 2. Procedural Jagged Lightning Bolt + Fork Branches
	var bolt_root: Node3D = Node3D.new()
	bolt_root.name = "LightningBolts"
	bolt_root.visible = false
	root.add_child(bolt_root)
	slot.bolt_root = bolt_root

	var bolt_mat: ShaderMaterial = ShaderMaterial.new()
	bolt_mat.shader = _vfx_shader
	bolt_mat.set_shader_parameter("vfx_mode", 4)
	bolt_mat.set_shader_parameter("primary_color", Color(0.42, 0.78, 1.0))
	bolt_mat.set_shader_parameter("core_color", Color(0.96, 0.99, 1.0))
	bolt_mat.set_shader_parameter("intensity", 1.75)
	bolt_mat.set_shader_parameter("max_emission", MAX_EMISSION_VFX)
	bolt_mat.set_shader_parameter("fade_alpha", 1.0)
	slot.bolt_mat = bolt_mat

	# Main jagged bolt from y = 12.8 down to y = 0.0
	var main_pts: PackedVector3Array = PackedVector3Array([
		Vector3(0.25, 12.8, -0.20),
		Vector3(-0.35, 10.6, 0.22),
		Vector3(0.42, 8.5, -0.30),
		Vector3(-0.28, 6.4, 0.34),
		Vector3(0.32, 4.3, -0.18),
		Vector3(-0.22, 2.2, 0.16),
		Vector3(0.0, 0.0, 0.0),
	])
	_add_bolt_polyline(bolt_root, main_pts, 0.13, bolt_mat)

	# Fork 1
	var fork1_pts: PackedVector3Array = PackedVector3Array([
		main_pts[2],
		Vector3(1.15, 6.2, -0.95),
		Vector3(1.65, 3.8, -1.35),
	])
	_add_bolt_polyline(bolt_root, fork1_pts, 0.065, bolt_mat)

	# Fork 2
	var fork2_pts: PackedVector3Array = PackedVector3Array([
		main_pts[3],
		Vector3(-1.10, 4.1, 0.92),
		Vector3(-1.55, 1.9, 1.25),
	])
	_add_bolt_polyline(bolt_root, fork2_pts, 0.06, bolt_mat)

	# Vertical translucent impact core glow cylinder
	var beam_inst: MeshInstance3D = MeshInstance3D.new()
	var beam_cyl: CylinderMesh = CylinderMesh.new()
	beam_cyl.top_radius = 0.32
	beam_cyl.bottom_radius = 0.55
	beam_cyl.height = 11.5
	beam_cyl.radial_segments = 10
	beam_inst.mesh = beam_cyl
	beam_inst.position = Vector3(0.0, 5.75, 0.0)
	beam_inst.material_override = bolt_mat
	bolt_root.add_child(beam_inst)

	# 3. Procedural Crystalline Frost Ice Spikes (10 tilted faceted prisms)
	var spike_root: Node3D = Node3D.new()
	spike_root.name = "FrostSpikes"
	spike_root.visible = false
	root.add_child(spike_root)
	slot.spike_root = spike_root

	var spike_mat: ShaderMaterial = ShaderMaterial.new()
	spike_mat.shader = _vfx_shader
	spike_mat.set_shader_parameter("vfx_mode", 5)
	spike_mat.set_shader_parameter("primary_color", Color(0.28, 0.84, 0.98))
	spike_mat.set_shader_parameter("core_color", Color(0.90, 0.98, 1.0))
	spike_mat.set_shader_parameter("intensity", 1.38)
	spike_mat.set_shader_parameter("max_emission", 1.78)
	spike_mat.set_shader_parameter("fade_alpha", 0.85)
	slot.spike_mat = spike_mat

	for s_i: int in range(10):
		var is_inner: bool = s_i < 4
		var ring_idx: int = s_i if is_inner else (s_i - 4)
		var ring_total: float = 4.0 if is_inner else 6.0
		var ang: float = (float(ring_idx) / ring_total) * TAU + (0.25 if is_inner else 0.6)
		var dist_r: float = (1.15 if is_inner else 2.55)
		var base_p: Vector3 = Vector3(cos(ang) * dist_r, 0.0, sin(ang) * dist_r)
		var spike_holder: Node3D = Node3D.new()
		spike_holder.position = base_p
		spike_holder.rotation = Vector3(sin(ang) * 0.28, -ang, -cos(ang) * 0.28)
		spike_root.add_child(spike_holder)

		var sp_inst: MeshInstance3D = MeshInstance3D.new()
		var sp_cyl: CylinderMesh = CylinderMesh.new()
		sp_cyl.top_radius = 0.025
		sp_cyl.bottom_radius = 0.23 if is_inner else 0.19
		sp_cyl.height = 1.55 if is_inner else 1.18
		sp_cyl.radial_segments = 5
		sp_inst.mesh = sp_cyl
		sp_inst.position = Vector3(0.0, sp_cyl.height * 0.45, 0.0)
		sp_inst.material_override = spike_mat
		spike_holder.add_child(sp_inst)

		slot.spike_nodes.append(spike_holder)
		slot.spike_base_pos.append(base_p)
		slot.spike_target_scale.append(Vector3.ONE * (1.05 if is_inner else 0.92))

	# 4. Flying Crystalline Shatter Shards (for Frozen + Lightning combo)
	var shard_root: Node3D = Node3D.new()
	shard_root.name = "ShatterShards"
	shard_root.visible = false
	root.add_child(shard_root)
	slot.shard_root = shard_root

	var shard_mat: ShaderMaterial = ShaderMaterial.new()
	shard_mat.shader = _vfx_shader
	shard_mat.set_shader_parameter("vfx_mode", 5)
	shard_mat.set_shader_parameter("primary_color", Color(0.55, 0.92, 1.0))
	shard_mat.set_shader_parameter("core_color", Color(0.96, 0.99, 1.0))
	shard_mat.set_shader_parameter("intensity", 1.58)
	shard_mat.set_shader_parameter("max_emission", MAX_EMISSION_VFX)
	shard_mat.set_shader_parameter("fade_alpha", 0.92)
	slot.shard_mat = shard_mat

	for sh_i: int in range(8):
		var sh_node: MeshInstance3D = MeshInstance3D.new()
		var sh_prism: PrismMesh = PrismMesh.new()
		sh_prism.size = Vector3(0.16, 0.34, 0.12)
		sh_node.mesh = sh_prism
		sh_node.material_override = shard_mat
		shard_root.add_child(sh_node)
		slot.shard_nodes.append(sh_node)
		slot.shard_vel.append(Vector3.ZERO)
		slot.shard_rot_vel.append(Vector3.ZERO)

	# 5. Radial Soft-Masked 3D Particle Burst (0.03-0.12m scale strictly enforced)
	var p: CPUParticles3D = CPUParticles3D.new()
	p.name = "BurstParticles"
	p.one_shot = true
	p.explosiveness = 0.90
	p.emitting = false
	p.amount = 28
	p.lifetime = 0.55
	p.direction = Vector3.UP
	p.spread = 82.0
	p.gravity = Vector3(0.0, -7.5, 0.0)
	p.initial_velocity_min = 2.6
	p.initial_velocity_max = 6.4
	p.position = Vector3(0.0, 0.45, 0.0)
	var p_quad: QuadMesh = QuadMesh.new()
	p_quad.size = Vector2(PARTICLE_SIZE_SPARK_M, PARTICLE_SIZE_SPARK_M)
	p.mesh = p_quad
	var p_mat: ShaderMaterial = _create_particle_material(
		Color(0.45, 0.84, 1.0),
		Color(0.95, 0.99, 1.0),
		1.55
	)
	p.material_override = p_mat
	p.color_ramp = _create_fade_gradient(Color(1.0, 1.0, 1.0, 1.0))
	root.add_child(p)
	slot.particles = p
	slot.particle_mat = p_mat

	return slot


func _add_bolt_polyline(
	parent: Node3D,
	points: PackedVector3Array,
	radius: float,
	mat: ShaderMaterial
) -> void:
	for i: int in range(points.size() - 1):
		var a: Vector3 = points[i]
		var b: Vector3 = points[i + 1]
		var seg_vec: Vector3 = b - a
		var seg_len: float = seg_vec.length()
		if seg_len <= 0.001:
			continue
		var seg_inst: MeshInstance3D = MeshInstance3D.new()
		var cyl: CylinderMesh = CylinderMesh.new()
		cyl.top_radius = radius * 0.85
		cyl.bottom_radius = radius
		cyl.height = seg_len + 0.06
		cyl.radial_segments = 6
		seg_inst.mesh = cyl
		seg_inst.material_override = mat
		var mid: Vector3 = (a + b) * 0.5
		var up_axis: Vector3 = seg_vec.normalized()
		var ref_vec: Vector3 = Vector3.RIGHT if absf(up_axis.x) < 0.9 else Vector3.FORWARD
		var x_axis: Vector3 = up_axis.cross(ref_vec).normalized()
		var z_axis: Vector3 = x_axis.cross(up_axis).normalized()
		seg_inst.transform = Transform3D(Basis(x_axis, up_axis, z_axis), mid)
		parent.add_child(seg_inst)


func _create_particle_material(
	primary: Color,
	core: Color,
	inten: float
) -> ShaderMaterial:
	var mat: ShaderMaterial = ShaderMaterial.new()
	mat.shader = _vfx_shader
	mat.set_shader_parameter("vfx_mode", 0)
	mat.set_shader_parameter("use_billboard", 1.0)
	mat.set_shader_parameter("primary_color", primary)
	mat.set_shader_parameter("core_color", core)
	mat.set_shader_parameter("intensity", inten)
	mat.set_shader_parameter("max_emission", MAX_EMISSION_VFX)
	mat.set_shader_parameter("fade_alpha", 1.0)
	return mat


func _create_fade_gradient(tint: Color) -> Gradient:
	var g: Gradient = Gradient.new()
	g.offsets = PackedFloat32Array([0.0, 0.25, 0.72, 1.0])
	g.colors = PackedColorArray([
		Color(tint.r, tint.g, tint.b, 0.0),
		Color(tint.r, tint.g, tint.b, tint.a),
		Color(tint.r, tint.g, tint.b, tint.a * 0.65),
		Color(tint.r, tint.g, tint.b, 0.0),
	])
	return g


func _build_hud() -> void:
	_hud_layer = CanvasLayer.new()
	_hud_layer.name = "HudLayer"
	_hud_layer.layer = 10
	add_child(_hud_layer)

	_hud_root = Control.new()
	_hud_root.name = "HudRoot"
	_hud_root.set_anchors_preset(Control.PRESET_FULL_RECT)
	_hud_root.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_hud_layer.add_child(_hud_root)

	# Top-Left Compact Controls Hint Card
	_hud_hint_panel = _make_hud_panel(Color(0.06, 0.09, 0.16, 0.72), Color(0.36, 0.68, 0.95, 0.45))
	_hud_hint_panel.name = "ControlsHintPanel"
	_hud_hint_panel.anchor_left = 0.0
	_hud_hint_panel.anchor_top = 0.0
	_hud_hint_panel.offset_left = 20.0
	_hud_hint_panel.offset_top = 18.0
	_hud_hint_panel.offset_right = 460.0
	_hud_hint_panel.offset_bottom = 96.0
	_hud_root.add_child(_hud_hint_panel)

	var hint_vbox: VBoxContainer = VBoxContainer.new()
	hint_vbox.add_theme_constant_override("separation", 4)
	_hud_hint_panel.add_child(hint_vbox)

	var title_lbl: Label = Label.new()
	title_lbl.text = "魔法演武场 · 雷电 / 寒冰实训"
	title_lbl.add_theme_font_size_override("font_size", 18)
	title_lbl.add_theme_color_override("font_color", Color(0.90, 0.95, 1.0))
	hint_vbox.add_child(title_lbl)

	var keys_lbl: Label = Label.new()
	keys_lbl.text = "WASD 移动   |   左键 / 1 雷电   |   右键 / 2 寒冰   |   冰冻+雷电=碎冰"
	keys_lbl.add_theme_font_size_override("font_size", 13)
	keys_lbl.add_theme_color_override("font_color", Color(0.70, 0.82, 0.96))
	hint_vbox.add_child(keys_lbl)

	# Top-Right Compact Telemetry / Combo Status Badge
	var stats_panel: PanelContainer = _make_hud_panel(Color(0.06, 0.09, 0.16, 0.72), Color(0.36, 0.68, 0.95, 0.40))
	stats_panel.name = "StatusPanel"
	stats_panel.anchor_left = 1.0
	stats_panel.anchor_right = 1.0
	stats_panel.anchor_top = 0.0
	stats_panel.offset_left = -360.0
	stats_panel.offset_right = -20.0
	stats_panel.offset_top = 18.0
	stats_panel.offset_bottom = 78.0
	_hud_root.add_child(stats_panel)

	_hud_stats_label = Label.new()
	_hud_stats_label.text = "命中 0   |   碎冰 0   |   感电 0   冰冻 0"
	_hud_stats_label.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
	_hud_stats_label.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	_hud_stats_label.add_theme_font_size_override("font_size", 15)
	_hud_stats_label.add_theme_color_override("font_color", Color(0.86, 0.93, 1.0))
	stats_panel.add_child(_hud_stats_label)

	# Center-Upper Floating Shatter Callout (hidden when idle)
	_hud_shatter_callout = Label.new()
	_hud_shatter_callout.name = "ShatterCallout"
	_hud_shatter_callout.anchor_left = 0.5
	_hud_shatter_callout.anchor_right = 0.5
	_hud_shatter_callout.anchor_top = 0.14
	_hud_shatter_callout.offset_left = -160.0
	_hud_shatter_callout.offset_right = 160.0
	_hud_shatter_callout.offset_bottom = 44.0
	_hud_shatter_callout.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_hud_shatter_callout.text = "碎冰连携!"
	_hud_shatter_callout.add_theme_font_size_override("font_size", 28)
	_hud_shatter_callout.add_theme_color_override("font_color", Color(0.66, 0.95, 1.0))
	_hud_shatter_callout.modulate = Color(1.0, 1.0, 1.0, 0.0)
	_hud_root.add_child(_hud_shatter_callout)

	# Bottom-Center Compact Dual Spell Readiness Pills
	var bar_hbox: HBoxContainer = HBoxContainer.new()
	bar_hbox.name = "SpellBar"
	bar_hbox.anchor_left = 0.5
	bar_hbox.anchor_right = 0.5
	bar_hbox.anchor_top = 1.0
	bar_hbox.anchor_bottom = 1.0
	bar_hbox.offset_left = -220.0
	bar_hbox.offset_right = 220.0
	bar_hbox.offset_top = -74.0
	bar_hbox.offset_bottom = -20.0
	bar_hbox.alignment = BoxContainer.ALIGNMENT_CENTER
	bar_hbox.add_theme_constant_override("separation", 14)
	_hud_root.add_child(bar_hbox)

	_hud_lightning_pill = _make_hud_panel(Color(0.08, 0.14, 0.28, 0.78), Color(0.45, 0.80, 1.0, 0.82))
	_hud_lightning_pill.custom_minimum_size = Vector2(204.0, 48.0)
	bar_hbox.add_child(_hud_lightning_pill)

	_hud_lightning_label = Label.new()
	_hud_lightning_label.text = "[左键 / 1] 雷电 · 就绪"
	_hud_lightning_label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_hud_lightning_label.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	_hud_lightning_label.add_theme_font_size_override("font_size", 15)
	_hud_lightning_label.add_theme_color_override("font_color", Color(0.86, 0.95, 1.0))
	_hud_lightning_pill.add_child(_hud_lightning_label)

	_hud_frost_pill = _make_hud_panel(Color(0.06, 0.17, 0.24, 0.78), Color(0.32, 0.88, 0.98, 0.78))
	_hud_frost_pill.custom_minimum_size = Vector2(204.0, 48.0)
	bar_hbox.add_child(_hud_frost_pill)

	_hud_frost_label = Label.new()
	_hud_frost_label.text = "[右键 / 2] 寒冰 · 就绪"
	_hud_frost_label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_hud_frost_label.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	_hud_frost_label.add_theme_font_size_override("font_size", 15)
	_hud_frost_label.add_theme_color_override("font_color", Color(0.84, 0.98, 1.0))
	_hud_frost_pill.add_child(_hud_frost_label)

	# Enforce 100% MOUSE_FILTER_IGNORE recursively on every HUD Control node
	_enforce_mouse_filter_ignore(_hud_root)


func _make_hud_panel(bg_color: Color, border_color: Color) -> PanelContainer:
	var panel: PanelContainer = PanelContainer.new()
	var style: StyleBoxFlat = StyleBoxFlat.new()
	style.bg_color = bg_color
	style.border_color = border_color
	style.set_border_width_all(1)
	style.set_corner_radius_all(8)
	style.content_margin_left = 14.0
	style.content_margin_right = 14.0
	style.content_margin_top = 8.0
	style.content_margin_bottom = 8.0
	panel.add_theme_stylebox_override("panel", style)
	return panel


func _enforce_mouse_filter_ignore(node: Node) -> void:
	if node is Control:
		(node as Control).mouse_filter = Control.MOUSE_FILTER_IGNORE
	for child: Node in node.get_children():
		_enforce_mouse_filter_ignore(child)


func _unhandled_input(event: InputEvent) -> void:
	if event is InputEventMouseButton:
		var mb: InputEventMouseButton = event as InputEventMouseButton
		if mb.pressed and not mb.is_echo():
			_aim_world_pos = aim_from_screen_point(mb.position)
			if mb.button_index == MOUSE_BUTTON_LEFT:
				_active_preview_spell = SpellId.LIGHTNING
				cast_spell(SpellId.LIGHTNING, _aim_world_pos)
			elif mb.button_index == MOUSE_BUTTON_RIGHT:
				_active_preview_spell = SpellId.FROST
				cast_spell(SpellId.FROST, _aim_world_pos)
	elif event is InputEventKey:
		var key_ev: InputEventKey = event as InputEventKey
		if key_ev.pressed and not key_ev.echo:
			if key_ev.keycode == KEY_1 or key_ev.physical_keycode == KEY_1:
				_active_preview_spell = SpellId.LIGHTNING
				cast_spell(SpellId.LIGHTNING, _aim_world_pos)
			elif key_ev.keycode == KEY_2 or key_ev.physical_keycode == KEY_2:
				_active_preview_spell = SpellId.FROST
				cast_spell(SpellId.FROST, _aim_world_pos)


func _physics_process(delta: float) -> void:
	if _player_body == null:
		return
	var input_vec: Vector2 = _read_move_input()
	var move_dir: Vector3 = Vector3(input_vec.x, 0.0, input_vec.y)
	if move_dir.length_squared() > 1.0:
		move_dir = move_dir.normalized()

	var target_vel: Vector3 = move_dir * PLAYER_MOVE_SPEED
	_player_body.velocity.x = lerpf(_player_body.velocity.x, target_vel.x, clampf(delta * PLAYER_ACCEL, 0.0, 1.0))
	_player_body.velocity.z = lerpf(_player_body.velocity.z, target_vel.z, clampf(delta * PLAYER_ACCEL, 0.0, 1.0))
	_player_body.velocity.y = 0.0
	_player_body.move_and_slide()
	_player_body.position.y = GROUND_Y

	# Hard safety radial clamp matching guardrail inner apothem (never falls or clips out)
	var flat_pos: Vector2 = Vector2(_player_body.position.x, _player_body.position.z)
	var max_player_r: float = ARENA_RADIUS - PLAYER_RADIUS
	if flat_pos.length() > max_player_r:
		flat_pos = flat_pos.normalized() * max_player_r
		_player_body.position.x = flat_pos.x
		_player_body.position.z = flat_pos.y

	# Walk bobbing & smooth facing toward aim point
	var speed_xz: float = Vector2(_player_body.velocity.x, _player_body.velocity.z).length()
	if speed_xz > 0.2:
		_player_walk_phase += delta * speed_xz * 1.9
		_player_visual.position.y = absf(sin(_player_walk_phase)) * 0.06
	else:
		_player_visual.position.y = lerpf(_player_visual.position.y, 0.0, clampf(delta * 10.0, 0.0, 1.0))

	var look_delta: Vector3 = _aim_world_pos - _player_body.position
	look_delta.y = 0.0
	if look_delta.length_squared() > 0.04:
		var target_yaw: float = atan2(look_delta.x, look_delta.z) + PI
		_player_visual.rotation.y = lerp_angle(_player_visual.rotation.y, target_yaw, clampf(delta * 14.0, 0.0, 1.0))


func _process(delta: float) -> void:
	# Tick spell debounce timers (never blocked by dummy hitstop)
	for spec_var: Variant in _spell_specs.values():
		var spec: SpellSpec = spec_var as SpellSpec
		spec.tick(delta)

	# Update mouse aim from viewport when running interactively
	if not DisplayServer.get_name().to_lower().contains("headless"):
		var mouse_pos: Vector2 = get_viewport().get_mouse_position()
		_aim_world_pos = aim_from_screen_point(mouse_pos)

	# Update cast animation recoil on player visual
	if _player_cast_anim > 0.0:
		_player_cast_anim = maxf(0.0, _player_cast_anim - delta * 4.5)
		_player_visual.scale = Vector3(1.0 + _player_cast_anim * 0.06, 1.0 - _player_cast_anim * 0.05, 1.0 + _player_cast_anim * 0.06)
	else:
		_player_visual.scale = Vector3.ONE

	_update_reticle_visual(delta)
	_update_dummies(delta)
	_update_vfx_slots(delta)
	_update_dynamic_lights(delta)
	_update_camera_transform(delta)
	_update_hud_callout(delta)
	_update_hud()


func _read_move_input() -> Vector2:
	if _use_test_move_input:
		return _test_move_input
	var v: Vector2 = Vector2.ZERO
	if Input.is_action_pressed("move_right") or Input.is_key_pressed(KEY_D):
		v.x += 1.0
	if Input.is_action_pressed("move_left") or Input.is_key_pressed(KEY_A):
		v.x -= 1.0
	if Input.is_action_pressed("move_back") or Input.is_key_pressed(KEY_S):
		v.y += 1.0
	if Input.is_action_pressed("move_forward") or Input.is_key_pressed(KEY_W):
		v.y -= 1.0
	return v


## Deterministic movement injection for headless collision verification
func set_test_move_input(dir: Vector2, enabled: bool = true) -> void:
	_test_move_input = dir
	_use_test_move_input = enabled


## Deterministic simulation time advancement for headless playtest verification
func advance_time_for_test(seconds: float, step: float = 0.02) -> void:
	var remaining: float = maxf(0.0, seconds)
	while remaining > 0.0001:
		var dt: float = minf(step, remaining)
		_process(dt)
		remaining -= dt


## Deterministic physics tick advancement for headless collision verification
func step_physics_for_test(steps: int, dt: float = 1.0 / 60.0) -> void:
	for _i: int in range(steps):
		_physics_process(dt)


## Intersect screen point with y=0 ground plane and clamp cleanly inside ArenaBounds.arena_radius
func aim_from_screen_point(screen_pos: Vector2) -> Vector3:
	if _camera == null:
		return clamp_world_pos(_aim_world_pos)
	var ray_origin: Vector3 = _camera.project_ray_origin(screen_pos)
	var ray_dir: Vector3 = _camera.project_ray_normal(screen_pos)
	return aim_from_ray(ray_origin, ray_dir)


## Deterministic ray -> y=0 plane intersection with sky/out-of-bounds smooth clamping
func aim_from_ray(ray_origin: Vector3, ray_dir: Vector3) -> Vector3:
	if not ray_origin.is_finite() or not ray_dir.is_finite() or ray_dir.length_squared() < 0.000001:
		return Vector3.ZERO
	var dir_n: Vector3 = ray_dir.normalized()
	if absf(dir_n.y) > 0.001:
		var t: float = (GROUND_Y - ray_origin.y) / dir_n.y
		if t > 0.0 and is_finite(t):
			var hit: Vector3 = ray_origin + dir_n * t
			return clamp_world_pos(hit)
	# Ray points at or above horizon (sky): smoothly project horizontal ray direction onto arena perimeter
	var horiz: Vector2 = Vector2(dir_n.x, dir_n.z)
	if horiz.length_squared() < 0.0001:
		horiz = Vector2(0.0, -1.0)
	else:
		horiz = horiz.normalized()
	var edge_pos: Vector3 = Vector3(horiz.x * ARENA_RADIUS, GROUND_Y, horiz.y * ARENA_RADIUS)
	return clamp_world_pos(edge_pos)


func clamp_world_pos(world_pos: Vector3) -> Vector3:
	if not world_pos.is_finite():
		return Vector3.ZERO
	var flat: Vector2 = Vector2(world_pos.x, world_pos.z)
	var dist: float = flat.length()
	if dist > ARENA_RADIUS:
		flat = flat / dist * ARENA_RADIUS
	return Vector3(flat.x, GROUND_Y, flat.y)


## Public deterministic spell casting API (used by live input and tests/bot_playtest.gd)
func cast_spell(spell_id: int, world_pos: Vector3) -> Dictionary:
	if not _spell_specs.has(spell_id):
		return {"cast": false, "reason": "invalid_spell"}

	var spec: SpellSpec = _spell_specs[spell_id]
	var clamped_pos: Vector3 = clamp_world_pos(world_pos)
	_aim_world_pos = clamped_pos
	_active_preview_spell = spell_id

	# Respect 0.15s debounce window without locking input
	if not spec.is_ready:
		return {
			"cast": false,
			"reason": "debounce",
			"spell_id": spell_id,
			"cooldown_remaining": spec.cooldown_remaining,
			"clamped_pos": clamped_pos,
			"hit_ids": [],
			"shattered_ids": [],
		}

	spec.trigger_debounce()
	_total_casts += 1
	_player_cast_anim = 1.0

	if _staff_tip_mat != null:
		_staff_tip_mat.set_shader_parameter("primary_color", spec.primary_color)
		_staff_tip_mat.set_shader_parameter("core_color", spec.core_color)

	# Single-pass AoE hit detection driven strictly by SpellSpec.radius
	var hit_ids: Array[String] = []
	var shattered_ids: Array[String] = []
	for d: DummyTarget in _dummies:
		var flat_dist: float = Vector2(
			d.anchor_position.x - clamped_pos.x,
			d.anchor_position.z - clamped_pos.z
		).length()
		if flat_dist <= spec.radius:
			hit_ids.append(d.dummy_id)
			var did_shatter: bool = _apply_spell_to_dummy(d, spell_id, clamped_pos, spec)
			if did_shatter:
				shattered_ids.append(d.dummy_id)

	var any_hit: bool = not hit_ids.is_empty()
	var any_shatter: bool = not shattered_ids.is_empty()

	# Spawn main AoE VFX + Pooled Dynamic Light (FIFO recycled, never dropped)
	var vfx_kind: int = VfxKind.LIGHTNING if spell_id == SpellId.LIGHTNING else VfxKind.FROST
	_spawn_vfx_fifo(vfx_kind, clamped_pos, spec.radius, any_hit)
	_spawn_light_fifo(
		clamped_pos + Vector3(0.0, 2.2, 0.0),
		spec.primary_color,
		4.4 if spell_id == SpellId.LIGHTNING else 3.2,
		0.30 if spell_id == SpellId.LIGHTNING else 0.56,
		9.5 if spell_id == SpellId.LIGHTNING else 8.5,
		any_hit
	)

	# Trigger AudioBank pre-generated procedural WAV
	if _audio_bank.play_kind(vfx_kind):
		_audio_trigger_count += 1

	# Camera shake feedback
	var shake_amt: float = 0.28 if spell_id == SpellId.LIGHTNING else 0.20
	if any_hit:
		shake_amt += 0.16
	if any_shatter:
		shake_amt += 0.30
	_trigger_camera_shake(shake_amt)

	# Trigger Shatter combo VFX & audio for each frozen dummy struck by lightning
	if any_shatter:
		if _audio_bank.play_kind(VfxKind.SHATTER):
			_audio_trigger_count += 1
		_shatter_callout_timer = 1.05
		for s_id: String in shattered_ids:
			var shattered_dummy: DummyTarget = _find_dummy_by_id(s_id)
			if shattered_dummy != null:
				_spawn_vfx_fifo(
					VfxKind.SHATTER,
					shattered_dummy.anchor_position + Vector3(0.0, 1.05, 0.0),
					1.6,
					true
				)
				_spawn_light_fifo(
					shattered_dummy.anchor_position + Vector3(0.0, 1.5, 0.0),
					Color(0.60, 0.94, 1.0),
					3.8,
					0.36,
					7.5,
					true
				)

	_update_reticle_visual(0.0)
	return {
		"cast": true,
		"reason": "ok",
		"spell_id": spell_id,
		"clamped_pos": clamped_pos,
		"hit_ids": hit_ids,
		"shattered_ids": shattered_ids,
	}


func _apply_spell_to_dummy(
	d: DummyTarget,
	spell_id: int,
	impact_pos: Vector3,
	spec: SpellSpec
) -> bool:
	d.hit_count += 1
	d.hitstop_timer = HITSTOP_DURATION_SEC
	d.flash_weight = 1.0
	d.squash_weight = 1.0

	# Directional spring impulse away from spell impact center
	var away: Vector2 = Vector2(d.anchor_position.x - impact_pos.x, d.anchor_position.z - impact_pos.z)
	if away.length_squared() < 0.01:
		away = Vector2(d.anchor_position.x - _player_body.position.x, d.anchor_position.z - _player_body.position.z)
	if away.length_squared() < 0.01:
		away = Vector2(0.0, -1.0)
	away = away.normalized()

	var did_shatter: bool = false
	var impulse_strength: float = 7.8 if spell_id == SpellId.LIGHTNING else 5.2

	if spell_id == SpellId.LIGHTNING:
		d.flash_color = Color(0.86, 0.94, 1.0)
		d.tremor_timer = 0.28
		d.tremor_amp = 0.085
		if d.state == DummyState.FROZEN:
			# Deterministic Shatter Combo: FROZEN + LIGHTNING -> SHATTER + SHOCKED
			did_shatter = true
			_shatter_count += 1
			impulse_strength = 10.6
			d.tremor_timer = 0.36
			d.tremor_amp = 0.115
			d.frost_weight = 0.0
		d.state = DummyState.SHOCKED
		d.state_timer = spec.status_duration_sec
		d.stiffness = DUMMY_SPRING_STIFFNESS_NORMAL
		d.damping_factor = DUMMY_SPRING_DAMPING_NORMAL
		d.shock_weight = 1.0
		if d.ice_shell_root != null:
			d.ice_shell_root.visible = false
			d.ice_shell_root.scale = Vector3.ONE * 0.001
	else:
		# FROST: NORMAL/SHOCKED -> FROZEN, or FROZEN refreshes duration
		d.flash_color = Color(0.68, 0.95, 1.0)
		d.tremor_timer = 0.14
		d.tremor_amp = 0.038
		d.state = DummyState.FROZEN
		d.state_timer = spec.status_duration_sec
		d.stiffness = DUMMY_SPRING_STIFFNESS_FROZEN
		d.damping_factor = DUMMY_SPRING_DAMPING_FROZEN
		d.shock_weight = 0.0
		d.frost_weight = 1.0
		if d.ice_shell_root != null:
			d.ice_shell_root.visible = true

	# Rotate dummy pivot away from blast vector (tilt_angle.x = pitch around X, tilt_angle.y = roll around Z)
	d.angular_velocity.x += away.y * impulse_strength
	d.angular_velocity.y += -away.x * impulse_strength
	return did_shatter


func _find_dummy_by_id(dummy_id: String) -> DummyTarget:
	for d: DummyTarget in _dummies:
		if d.dummy_id == dummy_id:
			return d
	return null


func _update_dummies(delta: float) -> void:
	for d: DummyTarget in _dummies:
		# Strictly preserve immutable anchor_position
		if d.root_node != null:
			d.root_node.position = d.anchor_position

		# Status timer always advances even during brief local hitstop
		if d.state != DummyState.NORMAL:
			d.state_timer = maxf(0.0, d.state_timer - delta)
			if d.state_timer <= 0.0:
				d.state = DummyState.NORMAL
				d.stiffness = DUMMY_SPRING_STIFFNESS_NORMAL
				d.damping_factor = DUMMY_SPRING_DAMPING_NORMAL

		# Local micro-hitstop ONLY freezes dummy spring/squash animation (never Engine.time_scale!)
		if d.hitstop_timer > 0.0:
			d.hitstop_timer = maxf(0.0, d.hitstop_timer - delta)
			# Subtle micro-vibration during hitstop
			if d.pivot_node != null:
				var jitter_x: float = sin(Time.get_ticks_msec() * 0.09) * 0.035
				var jitter_z: float = cos(Time.get_ticks_msec() * 0.11) * 0.035
				d.pivot_node.position = Vector3(jitter_x, 0.26, jitter_z)
		else:
			# Damped spring pendulum recovery
			var accel_x: float = -d.stiffness * d.tilt_angle.x - d.damping_factor * d.angular_velocity.x
			var accel_y: float = -d.stiffness * d.tilt_angle.y - d.damping_factor * d.angular_velocity.y
			d.angular_velocity.x += accel_x * delta
			d.angular_velocity.y += accel_y * delta
			d.tilt_angle.x = clampf(d.tilt_angle.x + d.angular_velocity.x * delta, -DUMMY_MAX_TILT_RAD, DUMMY_MAX_TILT_RAD)
			d.tilt_angle.y = clampf(d.tilt_angle.y + d.angular_velocity.y * delta, -DUMMY_MAX_TILT_RAD, DUMMY_MAX_TILT_RAD)

			# High-frequency tremor + squash recovery
			var tremor_offset: Vector3 = Vector3.ZERO
			if d.tremor_timer > 0.0:
				d.tremor_timer = maxf(0.0, d.tremor_timer - delta)
				var phase: float = float(Time.get_ticks_msec()) * 0.075
				var amp: float = d.tremor_amp * minf(d.tremor_timer * 4.0, 1.0)
				tremor_offset = Vector3(sin(phase * 1.3) * amp, 0.0, cos(phase * 1.7) * amp)

			d.squash_weight = maxf(0.0, d.squash_weight - delta * 6.5)

			if d.pivot_node != null:
				d.pivot_node.position = Vector3(0.0, 0.26, 0.0) + tremor_offset
				d.pivot_node.rotation = Vector3(d.tilt_angle.x, 0.0, d.tilt_angle.y)
				var sq: float = d.squash_weight * 0.11
				d.pivot_node.scale = Vector3(1.0 + sq, 1.0 - sq * 0.85, 1.0 + sq)

		# Smooth material feedback weights
		d.flash_weight = maxf(0.0, d.flash_weight - delta * 6.8)
		var target_shock: float = 1.0 if d.state == DummyState.SHOCKED else 0.0
		var target_frost: float = 1.0 if d.state == DummyState.FROZEN else 0.0
		d.shock_weight = lerpf(d.shock_weight, target_shock, clampf(delta * 8.0, 0.0, 1.0))
		d.frost_weight = lerpf(d.frost_weight, target_frost, clampf(delta * 7.5, 0.0, 1.0))

		if d.body_material != null:
			d.body_material.set_shader_parameter("flash_weight", d.flash_weight)
			d.body_material.set_shader_parameter("shock_weight", d.shock_weight)
			d.body_material.set_shader_parameter("frost_weight", d.frost_weight)
			d.body_material.set_shader_parameter("flash_color", d.flash_color)

		# Ice crystal shell overlay scale & fade
		if d.ice_shell_root != null and d.ice_shell_mat != null:
			if d.frost_weight > 0.02:
				d.ice_shell_root.visible = true
				var s: float = lerpf(0.25, 1.0, d.frost_weight)
				d.ice_shell_root.scale = Vector3(s, s, s)
				d.ice_shell_mat.set_shader_parameter("fade_alpha", d.frost_weight * 0.78)
			else:
				d.ice_shell_root.visible = false
				d.ice_shell_root.scale = Vector3.ONE * 0.001

		# Shocked electric ground aura
		if d.shock_aura_mesh != null and d.shock_aura_mat != null:
			if d.shock_weight > 0.03:
				d.shock_aura_mesh.visible = true
				d.shock_aura_mat.set_shader_parameter("fade_alpha", d.shock_weight * 0.62)
				d.shock_aura_mat.set_shader_parameter("progress", fmod(float(Time.get_ticks_msec()) * 0.0022, 1.0))
			else:
				d.shock_aura_mesh.visible = false


func _spawn_vfx_fifo(kind: int, world_pos: Vector3, radius: float, hit_target: bool) -> void:
	var slot: PooledVfxSlot = null
	for candidate: PooledVfxSlot in _vfx_slots:
		if not candidate.active:
			slot = candidate
			break
	if slot == null:
		# FIFO eviction: recycle oldest active VFX slot cleanly so new cast NEVER drops!
		slot = _active_vfx_fifo.pop_front() as PooledVfxSlot
		if slot == null:
			return
	else:
		# Ensure not already queued
		var existing_idx: int = _active_vfx_fifo.find(slot)
		if existing_idx != -1:
			_active_vfx_fifo.remove_at(existing_idx)

	slot.active = true
	slot.kind = kind
	slot.elapsed = 0.0
	slot.radius = radius
	slot.hitstop_timer = HITSTOP_DURATION_SEC * 0.85 if hit_target else 0.0
	slot.root.position = world_pos
	slot.root.visible = true

	var ring_quad: QuadMesh = slot.ring_mesh.mesh as QuadMesh
	ring_quad.size = Vector2(radius * 2.0, radius * 2.0)

	var p_quad: QuadMesh = slot.particles.mesh as QuadMesh
	slot.particles.emitting = false
	slot.particles.restart()

	if kind == VfxKind.LIGHTNING:
		slot.duration = 0.56
		slot.ring_mesh.visible = true
		slot.ring_mat.set_shader_parameter("vfx_mode", 2)
		slot.ring_mat.set_shader_parameter("primary_color", Color(0.38, 0.78, 1.0))
		slot.ring_mat.set_shader_parameter("core_color", Color(0.95, 0.99, 1.0))
		slot.ring_mat.set_shader_parameter("intensity", 1.60)
		slot.ring_mat.set_shader_parameter("progress", 0.0)
		slot.ring_mat.set_shader_parameter("fade_alpha", 1.0)

		slot.bolt_root.visible = true
		slot.bolt_root.rotation.y = randf_range(0.0, TAU)
		slot.bolt_root.scale = Vector3.ONE
		slot.bolt_mat.set_shader_parameter("fade_alpha", 1.0)

		slot.spike_root.visible = false
		slot.shard_root.visible = false

		p_quad.size = Vector2(PARTICLE_SIZE_SPARK_M, PARTICLE_SIZE_SPARK_M)
		slot.particle_mat.set_shader_parameter("primary_color", Color(0.45, 0.82, 1.0))
		slot.particle_mat.set_shader_parameter("core_color", Color(0.96, 0.99, 1.0))
		slot.particle_mat.set_shader_parameter("intensity", 1.65)
		slot.particles.position = Vector3(0.0, 0.55, 0.0)
		slot.particles.initial_velocity_min = 3.2
		slot.particles.initial_velocity_max = 7.4
		slot.particles.gravity = Vector3(0.0, -9.5, 0.0)
		slot.particles.emitting = true
	elif kind == VfxKind.FROST:
		slot.duration = 0.88
		slot.ring_mesh.visible = true
		slot.ring_mat.set_shader_parameter("vfx_mode", 3)
		slot.ring_mat.set_shader_parameter("primary_color", Color(0.26, 0.84, 0.98))
		slot.ring_mat.set_shader_parameter("core_color", Color(0.88, 0.98, 1.0))
		slot.ring_mat.set_shader_parameter("intensity", 1.42)
		slot.ring_mat.set_shader_parameter("progress", 0.0)
		slot.ring_mat.set_shader_parameter("fade_alpha", 1.0)

		slot.bolt_root.visible = false
		slot.shard_root.visible = false

		slot.spike_root.visible = true
		slot.spike_root.rotation.y = randf_range(0.0, TAU)
		slot.spike_mat.set_shader_parameter("fade_alpha", 0.88)
		for idx_s: int in range(slot.spike_nodes.size()):
			slot.spike_nodes[idx_s].scale = Vector3(1.0, 0.01, 1.0)

		p_quad.size = Vector2(PARTICLE_SIZE_FROST_M, PARTICLE_SIZE_FROST_M)
		slot.particle_mat.set_shader_parameter("primary_color", Color(0.32, 0.88, 1.0))
		slot.particle_mat.set_shader_parameter("core_color", Color(0.92, 0.99, 1.0))
		slot.particle_mat.set_shader_parameter("intensity", 1.38)
		slot.particles.position = Vector3(0.0, 0.35, 0.0)
		slot.particles.initial_velocity_min = 1.8
		slot.particles.initial_velocity_max = 4.6
		slot.particles.gravity = Vector3(0.0, -2.2, 0.0)
		slot.particles.emitting = true
	else:
		# VfxKind.SHATTER
		slot.duration = 0.65
		slot.ring_mesh.visible = false
		slot.bolt_root.visible = false
		slot.spike_root.visible = false
		slot.shard_root.visible = true
		slot.shard_mat.set_shader_parameter("fade_alpha", 0.95)
		for sh_i: int in range(slot.shard_nodes.size()):
			var a: float = (float(sh_i) / float(slot.shard_nodes.size())) * TAU + randf_range(-0.25, 0.25)
			var spd: float = randf_range(3.2, 5.8)
			slot.shard_nodes[sh_i].position = Vector3(cos(a) * 0.22, randf_range(-0.15, 0.35), sin(a) * 0.22)
			slot.shard_nodes[sh_i].rotation = Vector3(randf_range(0.0, TAU), randf_range(0.0, TAU), 0.0)
			slot.shard_nodes[sh_i].scale = Vector3.ONE
			slot.shard_vel[sh_i] = Vector3(cos(a) * spd, randf_range(2.6, 5.2), sin(a) * spd)
			slot.shard_rot_vel[sh_i] = Vector3(randf_range(-9.0, 9.0), randf_range(-9.0, 9.0), randf_range(-9.0, 9.0))

		p_quad.size = Vector2(PARTICLE_SIZE_SHATTER_M, PARTICLE_SIZE_SHATTER_M)
		slot.particle_mat.set_shader_parameter("primary_color", Color(0.58, 0.94, 1.0))
		slot.particle_mat.set_shader_parameter("core_color", Color(0.98, 1.0, 1.0))
		slot.particle_mat.set_shader_parameter("intensity", 1.72)
		slot.particles.position = Vector3.ZERO
		slot.particles.initial_velocity_min = 3.5
		slot.particles.initial_velocity_max = 7.2
		slot.particles.gravity = Vector3(0.0, -8.5, 0.0)
		slot.particles.emitting = true

	_active_vfx_fifo.append(slot)


func _update_vfx_slots(delta: float) -> void:
	var finished: Array[PooledVfxSlot] = []
	for slot: PooledVfxSlot in _active_vfx_fifo:
		if not slot.active:
			finished.append(slot)
			continue
		if slot.hitstop_timer > 0.0:
			slot.hitstop_timer = maxf(0.0, slot.hitstop_timer - delta)
			continue

		slot.elapsed += delta
		var t: float = clampf(slot.elapsed / slot.duration, 0.0, 1.0)

		if slot.kind == VfxKind.LIGHTNING:
			slot.ring_mat.set_shader_parameter("progress", clampf(t * 1.35, 0.0, 1.0))
			slot.ring_mat.set_shader_parameter("fade_alpha", pow(1.0 - t, 1.4))
			var bolt_fade: float = clampf(1.0 - t * 2.8, 0.0, 1.0)
			slot.bolt_mat.set_shader_parameter("fade_alpha", bolt_fade)
			slot.bolt_root.visible = bolt_fade > 0.01
			slot.bolt_root.scale = Vector3(1.0 + t * 0.45, 1.0, 1.0 + t * 0.45)
		elif slot.kind == VfxKind.FROST:
			slot.ring_mat.set_shader_parameter("progress", clampf(t * 1.15, 0.0, 1.0))
			var ring_fade: float = 1.0 - smoothstep(0.45, 1.0, t)
			slot.ring_mat.set_shader_parameter("fade_alpha", ring_fade)
			var rise: float = clampf(t / 0.14, 0.0, 1.0)
			var overshoot: float = 1.0 + sin(rise * PI) * 0.14 if t < 0.18 else 1.0
			var retract: float = 1.0 - smoothstep(0.62, 1.0, t)
			var y_scale: float = maxf(0.01, rise * overshoot * retract)
			for idx_s: int in range(slot.spike_nodes.size()):
				var target_s: Vector3 = slot.spike_target_scale[idx_s]
				slot.spike_nodes[idx_s].scale = Vector3(target_s.x, target_s.y * y_scale, target_s.z)
			slot.spike_mat.set_shader_parameter("fade_alpha", retract * 0.88)
			slot.spike_mat.set_shader_parameter("progress", t)
		else:
			# Shatter prisms flying outward with gravity and smooth fade
			var shard_fade: float = 1.0 - smoothstep(0.42, 1.0, t)
			slot.shard_mat.set_shader_parameter("fade_alpha", shard_fade * 0.95)
			for sh_i: int in range(slot.shard_nodes.size()):
				slot.shard_vel[sh_i].y -= 13.5 * delta
				slot.shard_nodes[sh_i].position += slot.shard_vel[sh_i] * delta
				slot.shard_nodes[sh_i].rotation += slot.shard_rot_vel[sh_i] * delta
				var shrink: float = maxf(0.05, 1.0 - t * 0.72)
				slot.shard_nodes[sh_i].scale = Vector3.ONE * shrink

		if t >= 1.0:
			slot.active = false
			slot.root.visible = false
			slot.particles.emitting = false
			finished.append(slot)

	for done_slot: PooledVfxSlot in finished:
		var idx: int = _active_vfx_fifo.find(done_slot)
		if idx != -1:
			_active_vfx_fifo.remove_at(idx)


func _spawn_light_fifo(
	world_pos: Vector3,
	color: Color,
	peak_energy: float,
	duration: float,
	light_range: float,
	hit_target: bool
) -> void:
	var pl: PooledLight = null
	for candidate: PooledLight in _light_pool:
		if not candidate.active:
			pl = candidate
			break
	if pl == null:
		# FIFO eviction: recycle oldest active dynamic light smoothly
		pl = _active_lights_fifo.pop_front() as PooledLight
		if pl == null:
			return
	else:
		var idx: int = _active_lights_fifo.find(pl)
		if idx != -1:
			_active_lights_fifo.remove_at(idx)

	pl.active = true
	pl.elapsed = 0.0
	pl.duration = duration
	pl.peak_energy = peak_energy
	pl.hitstop_timer = HITSTOP_DURATION_SEC * 0.8 if hit_target else 0.0
	pl.light.position = world_pos
	pl.light.light_color = color
	pl.light.omni_range = light_range
	pl.light.light_energy = peak_energy
	pl.light.visible = true
	_active_lights_fifo.append(pl)


func _update_dynamic_lights(delta: float) -> void:
	var finished: Array[PooledLight] = []
	for pl: PooledLight in _active_lights_fifo:
		if not pl.active:
			finished.append(pl)
			continue
		if pl.hitstop_timer > 0.0:
			pl.hitstop_timer = maxf(0.0, pl.hitstop_timer - delta)
			continue
		pl.elapsed += delta
		var t: float = clampf(pl.elapsed / pl.duration, 0.0, 1.0)
		pl.light.light_energy = pl.peak_energy * pow(1.0 - t, 1.85)
		if t >= 1.0:
			pl.active = false
			pl.light.visible = false
			pl.light.light_energy = 0.0
			finished.append(pl)

	for done_pl: PooledLight in finished:
		var idx: int = _active_lights_fifo.find(done_pl)
		if idx != -1:
			_active_lights_fifo.remove_at(idx)


func _trigger_camera_shake(trauma: float) -> void:
	_camera_shake_trauma = minf(1.0, _camera_shake_trauma + trauma)
	_shake_trigger_count += 1


func _update_camera_transform(delta: float) -> void:
	if _camera == null or _player_body == null:
		return
	# Gentle follow centered around arena so all 5 dummies stay comfortably readable
	var desired_target: Vector3 = Vector3(
		clampf(_player_body.position.x * 0.36, -3.8, 3.8),
		0.0,
		clampf(_player_body.position.z * 0.36 - 0.65, -3.5, 2.8)
	)
	_camera_follow_target = _camera_follow_target.lerp(desired_target, clampf(delta * 5.2, 0.0, 1.0))

	var shake_offset: Vector3 = Vector3.ZERO
	if _camera_shake_trauma > 0.001:
		_camera_shake_time += delta * 46.0
		var mag: float = _camera_shake_trauma * _camera_shake_trauma * 0.34
		shake_offset = Vector3(
			sin(_camera_shake_time * 1.37) * mag,
			cos(_camera_shake_time * 1.91) * mag * 0.72,
			sin(_camera_shake_time * 0.89) * mag * 0.45
		)
		_camera_shake_trauma = maxf(0.0, _camera_shake_trauma - delta * 2.65)

	var cam_pos: Vector3 = _camera_follow_target + Vector3(0.0, 13.2, 12.6) + shake_offset
	var look_pos: Vector3 = _camera_follow_target + Vector3(0.0, 0.55, -0.5)
	_camera.position = cam_pos
	_camera.look_at(look_pos, Vector3.UP)


func _update_reticle_visual(_delta: float) -> void:
	if _reticle_mesh == null or _reticle_quad == null or _reticle_mat == null:
		return
	var spec: SpellSpec = _spell_specs[_active_preview_spell]
	var desired_size: Vector2 = Vector2(spec.radius * 2.0, spec.radius * 2.0)
	if not _reticle_quad.size.is_equal_approx(desired_size):
		_reticle_quad.size = desired_size
	_reticle_mesh.position = Vector3(_aim_world_pos.x, 0.035, _aim_world_pos.z)
	_reticle_mat.set_shader_parameter("primary_color", spec.primary_color)
	_reticle_mat.set_shader_parameter("core_color", spec.core_color)
	_reticle_mat.set_shader_parameter("ready_weight", 1.0 if spec.is_ready else 0.35)


func _update_hud_callout(delta: float) -> void:
	if _hud_shatter_callout == null:
		return
	if _shatter_callout_timer > 0.0:
		_shatter_callout_timer = maxf(0.0, _shatter_callout_timer - delta)
		var alpha: float = clampf(_shatter_callout_timer / 0.45, 0.0, 1.0)
		_hud_shatter_callout.modulate = Color(1.0, 1.0, 1.0, alpha)
	else:
		_hud_shatter_callout.modulate = Color(1.0, 1.0, 1.0, 0.0)


func _update_hud() -> void:
	if _hud_lightning_label == null or _hud_frost_label == null or _hud_stats_label == null:
		return
	var l_spec: SpellSpec = _spell_specs[SpellId.LIGHTNING]
	var f_spec: SpellSpec = _spell_specs[SpellId.FROST]

	if l_spec.is_ready:
		_hud_lightning_label.text = "[左键 / 1] 雷电 · 就绪"
	else:
		_hud_lightning_label.text = "[左键 / 1] 雷电 · %.2fs" % l_spec.cooldown_remaining

	if f_spec.is_ready:
		_hud_frost_label.text = "[右键 / 2] 寒冰 · 就绪"
	else:
		_hud_frost_label.text = "[右键 / 2] 寒冰 · %.2fs" % f_spec.cooldown_remaining

	var total_hits: int = 0
	var shocked_cnt: int = 0
	var frozen_cnt: int = 0
	for d: DummyTarget in _dummies:
		total_hits += d.hit_count
		if d.state == DummyState.SHOCKED:
			shocked_cnt += 1
		elif d.state == DummyState.FROZEN:
			frozen_cnt += 1

	_hud_stats_label.text = "命中 %d   |   碎冰 %d   |   感电 %d   冰冻 %d" % [
		total_hits,
		_shatter_count,
		shocked_cnt,
		frozen_cnt,
	]


## Returns true only if 100% of Control nodes under the HUD have MOUSE_FILTER_IGNORE
func verify_hud_mouse_ignore() -> bool:
	if _hud_root == null:
		return false
	return _check_control_ignore_recursive(_hud_root)


func _check_control_ignore_recursive(node: Node) -> bool:
	if node is Control:
		if (node as Control).mouse_filter != Control.MOUSE_FILTER_IGNORE:
			return false
	for child: Node in node.get_children():
		if not _check_control_ignore_recursive(child):
			return false
	return true


func get_hud_hint_screen_center() -> Vector2:
	if _hud_hint_panel == null:
		return Vector2(120.0, 48.0)
	var rect: Rect2 = _hud_hint_panel.get_global_rect()
	if rect.size.x > 1.0 and rect.size.y > 1.0:
		return rect.position + rect.size * 0.5
	return Vector2(160.0, 56.0)


func get_particle_sizes_m() -> Array[float]:
	var sizes: Array[float] = [
		PARTICLE_SIZE_SPARK_M,
		PARTICLE_SIZE_FROST_M,
		PARTICLE_SIZE_SHATTER_M,
		PARTICLE_SIZE_AMBIENT_M,
	]
	if _ambient_particles != null and _ambient_particles.mesh is QuadMesh:
		var qm: QuadMesh = _ambient_particles.mesh as QuadMesh
		sizes.append(qm.size.x)
		sizes.append(qm.size.y)
	for slot: PooledVfxSlot in _vfx_slots:
		if slot.particles != null and slot.particles.mesh is QuadMesh:
			var pm: QuadMesh = slot.particles.mesh as QuadMesh
			sizes.append(pm.size.x)
			sizes.append(pm.size.y)
	return sizes


## Read-only TelemetrySnapshot for deterministic verification by tests/bot_playtest.gd
func get_telemetry_snapshot() -> Dictionary:
	var dummy_hits: Dictionary = {}
	var dummy_states: Dictionary = {}
	var dummy_positions: Dictionary = {}
	var dummy_anchors: Dictionary = {}
	var dummy_state_timers: Dictionary = {}
	var dummy_hitstop_timers: Dictionary = {}
	var dummy_damping: Dictionary = {}
	var dummy_groups: Dictionary = {}

	for d: DummyTarget in _dummies:
		dummy_hits[d.dummy_id] = d.hit_count
		dummy_states[d.dummy_id] = d.state_name()
		dummy_positions[d.dummy_id] = d.root_node.global_position if d.root_node != null else d.anchor_position
		dummy_anchors[d.dummy_id] = d.anchor_position
		dummy_state_timers[d.dummy_id] = d.state_timer
		dummy_hitstop_timers[d.dummy_id] = d.hitstop_timer
		dummy_damping[d.dummy_id] = d.damping_factor
		dummy_groups[d.dummy_id] = "CENTER_CLUSTER" if d.group == DummyGroup.CENTER_CLUSTER else "OUTER_SOLO"

	var specs_info: Dictionary = {}
	for sid: int in _spell_specs.keys():
		var sp: SpellSpec = _spell_specs[sid]
		specs_info[sid] = {
			"name": sp.display_name,
			"radius": sp.radius,
			"debounce_sec": sp.debounce_sec,
			"status_duration_sec": sp.status_duration_sec,
			"cooldown_remaining": sp.cooldown_remaining,
			"is_ready": sp.is_ready,
		}

	var shaders_ok: bool = (
		_sky_shader != null
		and _pbr_shader != null
		and _vfx_shader != null
		and _env_resource != null
		and _env_resource.sky != null
		and _env_resource.sky.sky_material is ShaderMaterial
		and (_env_resource.sky.sky_material as ShaderMaterial).shader == _sky_shader
		and _reticle_mat != null
		and _reticle_mat.shader == _vfx_shader
		and not _dummies.is_empty()
		and _dummies[0].body_material != null
		and _dummies[0].body_material.shader == _pbr_shader
	)

	var reticle_r: float = (_reticle_quad.size.x * 0.5) if _reticle_quad != null else 0.0

	return {
		"total_casts": _total_casts,
		"dummy_count": _dummies.size(),
		"dummy_hit_counts": dummy_hits,
		"dummy_states": dummy_states,
		"dummy_positions": dummy_positions,
		"dummy_anchors": dummy_anchors,
		"dummy_state_timers": dummy_state_timers,
		"dummy_hitstop_timers": dummy_hitstop_timers,
		"dummy_damping_factors": dummy_damping,
		"dummy_groups": dummy_groups,
		"shatter_count": _shatter_count,
		"shake_trigger_count": _shake_trigger_count,
		"audio_trigger_count": _audio_trigger_count,
		"active_vfx_count": _active_vfx_fifo.size(),
		"max_vfx_instances": MAX_VFX_INSTANCES,
		"active_light_count": _active_lights_fifo.size(),
		"max_dynamic_lights": MAX_DYNAMIC_LIGHTS,
		"engine_time_scale": Engine.time_scale,
		"shaders_bound": shaders_ok,
		"shader_paths": [SHADER_SKY_PATH, SHADER_PBR_PATH, SHADER_VFX_PATH],
		"particle_sizes_m": get_particle_sizes_m(),
		"spell_specs": specs_info,
		"active_preview_spell": _active_preview_spell,
		"reticle_radius": reticle_r,
		"aim_world_pos": _aim_world_pos,
		"arena_radius": _arena_bounds.arena_radius,
		"guardrail_count": _arena_bounds.guardrail_colliders.size(),
		"player_position": _player_body.global_position if _player_body != null else Vector3.ZERO,
		"hud_all_mouse_ignore": verify_hud_mouse_ignore(),
		"tonemap_mode": _env_resource.tonemap_mode if _env_resource != null else -1,
		"glow_hdr_threshold": _env_resource.glow_hdr_threshold if _env_resource != null else 0.0,
		"glow_bloom": _env_resource.glow_bloom if _env_resource != null else 0.0,
		"max_emission_pbr": MAX_EMISSION_PBR,
		"max_emission_vfx": MAX_EMISSION_VFX,
		"audio_streams_valid": _audio_bank.is_valid(),
	}
