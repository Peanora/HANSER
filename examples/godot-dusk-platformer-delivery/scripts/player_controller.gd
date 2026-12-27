class_name PlayerController
extends CharacterBody2D

signal jumped(world_pos: Vector2, is_wall_jump: bool, wall_normal_x: int)
signal landed(world_pos: Vector2, impact_speed: float)
signal wall_sliding(world_pos: Vector2, wall_normal_x: int)

enum Mode {
	IDLE,
	RUN,
	RISE,
	FALL,
	WALL_SLIDE,
	WALL_JUMP_LOCK,
}

const COLLIDER_WIDTH: float = 28.0
const COLLIDER_HEIGHT: float = 44.0
const WALL_SLIDE_EMIT_INTERVAL: float = 0.065


class MovementConfig extends RefCounted:
	var move_speed: float = 340.0
	var ground_accel: float = 2800.0
	var ground_decel: float = 3200.0
	var air_accel: float = 2100.0
	var air_decel: float = 1200.0
	var jump_velocity: float = -620.0
	var jump_cut_multiplier: float = 0.45
	var rise_gravity: float = 1520.0
	var fall_gravity: float = 2350.0
	var max_fall_speed: float = 880.0
	var apex_velocity_threshold: float = 95.0
	var apex_gravity_multiplier: float = 0.55
	var coyote_time: float = 0.12
	var jump_buffer_time: float = 0.12
	var wall_slide_max_speed: float = 165.0
	var wall_coyote_time: float = 0.13
	var wall_check_margin: float = 6.0
	var wall_jump_velocity_x: float = 420.0
	var wall_jump_velocity_y: float = -595.0
	var wall_jump_lock_time: float = 0.15
	var same_wall_penalty_factor: float = 0.36

	func get_stable_wall_jump_reach_x() -> float:
		var rise_time: float = absf(wall_jump_velocity_y) / maxf(rise_gravity, 1.0)
		var post_lock_rise: float = maxf(0.0, rise_time - wall_jump_lock_time)
		return wall_jump_velocity_x * wall_jump_lock_time + move_speed * (post_lock_rise + 0.18)


class InputState extends RefCounted:
	var move_x: float = 0.0
	var jump_pressed: bool = false
	var jump_held: bool = false
	var jump_released: bool = false

	static func create(
		mx: float = 0.0,
		jp: bool = false,
		jh: bool = false,
		jr: bool = false
	) -> InputState:
		var st: InputState = InputState.new()
		st.move_x = clampf(mx, -1.0, 1.0)
		st.jump_pressed = jp
		st.jump_held = jh
		st.jump_released = jr
		return st

	func clear() -> void:
		move_x = 0.0
		jump_pressed = false
		jump_held = false
		jump_released = false


class PlayerRuntimeState extends RefCounted:
	var mode: int = Mode.IDLE
	var velocity: Vector2 = Vector2.ZERO
	var coyote_timer: float = 0.0
	var jump_buffer_timer: float = 0.0
	var wall_coyote_timer: float = 0.0
	var wall_lock_timer: float = 0.0
	var last_wall_normal_x: int = 0
	var last_touch_wall_normal_x: int = 0
	var visual_scale: Vector2 = Vector2.ONE
	var facing: int = 1
	var in_apex_window: bool = false
	var same_wall_penalty_triggered: bool = false
	var last_applied_gravity: float = 0.0

	func reset_atomically() -> void:
		mode = Mode.IDLE
		velocity = Vector2.ZERO
		coyote_timer = 0.0
		jump_buffer_timer = 0.0
		wall_coyote_timer = 0.0
		wall_lock_timer = 0.0
		last_wall_normal_x = 0
		last_touch_wall_normal_x = 0
		visual_scale = Vector2.ONE
		facing = 1
		in_apex_window = false
		same_wall_penalty_triggered = false
		last_applied_gravity = 0.0


class PlayerVisual extends Node2D:
	var facing: int = 1
	var current_mode: int = Mode.IDLE
	var current_velocity: Vector2 = Vector2.ZERO
	var run_phase: float = 0.0
	var wall_normal_x: int = 0

	func get_bottom_local_y() -> float:
		return 0.0

	func _draw() -> void:
		var dir: float = float(facing)
		var lean: float = 0.0
		if current_mode == Mode.RUN:
			lean = clampf(current_velocity.x / 340.0, -1.0, 1.0) * 2.5
		elif current_mode == Mode.WALL_SLIDE:
			lean = -float(wall_normal_x) * 2.0

		var stride: float = 0.0
		if current_mode == Mode.RUN:
			stride = sin(run_phase) * 4.0

		# Flowing twilight scarf trailing behind movement
		var scarf_anchor: Vector2 = Vector2(-dir * 5.0 + lean * 0.4, -30.0)
		var scarf_drag_x: float = clampf(-current_velocity.x * 0.045, -16.0, 16.0) - dir * 7.0
		var scarf_drag_y: float = clampf(-current_velocity.y * 0.018, -8.0, 10.0)
		var scarf_wave: float = sin(run_phase * 1.4) * 2.2
		var scarf_pts: PackedVector2Array = PackedVector2Array([
			scarf_anchor + Vector2(0.0, -2.5),
			scarf_anchor + Vector2(scarf_drag_x * 0.55, scarf_drag_y * 0.5 + scarf_wave - 2.0),
			scarf_anchor + Vector2(scarf_drag_x, scarf_drag_y + scarf_wave + 2.5),
			scarf_anchor + Vector2(scarf_drag_x * 0.5, scarf_drag_y * 0.65 + 4.5),
			scarf_anchor + Vector2(0.0, 3.0),
		])
		draw_colored_polygon(scarf_pts, Color(0.88, 0.44, 0.28, 0.95))

		# Boots (strictly flush with y = 0.0 at bottom)
		var boot_color: Color = Color(0.16, 0.12, 0.19, 1.0)
		var left_foot_x: float = -7.0 + stride
		var right_foot_x: float = 2.0 - stride
		draw_rect(Rect2(left_foot_x, -6.0, 6.0, 6.0), boot_color)
		draw_rect(Rect2(right_foot_x, -6.0, 6.0, 6.0), boot_color)

		# Traveler cloak / torso (bottom hovers at y = -4, legs connect cleanly to y = 0)
		var cloak_pts: PackedVector2Array = PackedVector2Array([
			Vector2(-10.0 + lean * 0.2, -5.0),
			Vector2(10.0 + lean * 0.2, -5.0),
			Vector2(11.0 + lean * 0.7, -28.0),
			Vector2(-11.0 + lean * 0.7, -28.0),
		])
		draw_colored_polygon(cloak_pts, Color(0.24, 0.18, 0.30, 1.0))

		# Warm dusk mantle trim across shoulders
		var mantle_pts: PackedVector2Array = PackedVector2Array([
			Vector2(-11.5 + lean * 0.7, -27.0),
			Vector2(11.5 + lean * 0.7, -27.0),
			Vector2(9.0 + lean * 0.85, -33.0),
			Vector2(-9.0 + lean * 0.85, -33.0),
		])
		draw_colored_polygon(mantle_pts, Color(0.84, 0.49, 0.32, 1.0))

		# Hooded head (top at y = -44.0, matching COLLIDER_HEIGHT = 44.0)
		var head_center: Vector2 = Vector2(lean, -37.0)
		draw_circle(head_center, 7.2, Color(0.21, 0.15, 0.27, 1.0))
		# Sunlit hood crown rim
		draw_arc(head_center, 7.0, -PI * 0.92, -PI * 0.12, 12, Color(0.95, 0.72, 0.44, 0.9), 1.8)

		# Visor shadow & glowing amber eyes
		var look_dir: float = dir
		if current_mode == Mode.WALL_SLIDE and wall_normal_x != 0:
			look_dir = float(wall_normal_x)
		var visor_rect: Rect2 = Rect2(head_center.x + look_dir * 1.0 - 3.5, head_center.y - 2.2, 7.0, 4.4)
		draw_rect(visor_rect, Color(0.11, 0.08, 0.15, 1.0))
		draw_rect(
			Rect2(head_center.x + look_dir * 2.4 - 1.2, head_center.y - 1.0, 2.4, 2.0),
			Color(0.98, 0.82, 0.48, 1.0)
		)


var config: MovementConfig = MovementConfig.new()
var state: PlayerRuntimeState = PlayerRuntimeState.new()

var _collision_shape: CollisionShape2D = null
var _rect_shape: RectangleShape2D = null
var _visual_root: Node2D = null
var _visual_drawer: PlayerVisual = null
var _wall_slide_emit_timer: float = 0.0


func _init() -> void:
	floor_max_angle = deg_to_rad(46.0)
	floor_snap_length = 4.0
	safe_margin = 0.08
	motion_mode = CharacterBody2D.MOTION_MODE_GROUNDED


func _ready() -> void:
	_ensure_components()


func _ensure_components() -> void:
	if _collision_shape == null:
		_collision_shape = CollisionShape2D.new()
		_collision_shape.name = "CollisionShape2D"
		_rect_shape = RectangleShape2D.new()
		_rect_shape.size = Vector2(COLLIDER_WIDTH, COLLIDER_HEIGHT)
		_collision_shape.shape = _rect_shape
		# Bottom edge aligns strictly to local y = 0.0
		_collision_shape.position = Vector2(0.0, -COLLIDER_HEIGHT * 0.5)
		add_child(_collision_shape)

	if _visual_root == null:
		_visual_root = Node2D.new()
		_visual_root.name = "VisualRoot"
		_visual_root.position = Vector2.ZERO
		add_child(_visual_root)

		_visual_drawer = PlayerVisual.new()
		_visual_drawer.name = "ProceduralSprite"
		_visual_drawer.position = Vector2.ZERO
		_visual_root.add_child(_visual_drawer)


func get_collision_bottom_local_y() -> float:
	_ensure_components()
	return _collision_shape.position.y + _rect_shape.size.y * 0.5


func get_visual_bottom_local_y() -> float:
	_ensure_components()
	return _visual_root.position.y + _visual_drawer.get_bottom_local_y()


func get_world_bounds() -> Rect2:
	return Rect2(
		global_position.x - COLLIDER_WIDTH * 0.5,
		global_position.y - COLLIDER_HEIGHT,
		COLLIDER_WIDTH,
		COLLIDER_HEIGHT
	)


func reset_atomically(target_position: Vector2) -> void:
	_ensure_components()
	global_position = target_position
	velocity = Vector2.ZERO
	state.reset_atomically()
	_wall_slide_emit_timer = 0.0
	_visual_root.scale = Vector2.ONE
	_visual_drawer.facing = state.facing
	_visual_drawer.current_mode = state.mode
	_visual_drawer.current_velocity = Vector2.ZERO
	_visual_drawer.wall_normal_x = 0
	_visual_drawer.queue_redraw()


func clear_jump_buffer() -> void:
	state.jump_buffer_timer = 0.0


func step_physics(input: InputState, delta: float) -> void:
	_ensure_components()
	if delta <= 0.0:
		return

	var safe_input: InputState = input if input != null else InputState.new()
	var move_dir: float = clampf(safe_input.move_x, -1.0, 1.0)
	var on_floor_before: bool = is_on_floor()

	# 1. Ground & coyote timers
	if on_floor_before:
		state.coyote_timer = config.coyote_time
		state.last_wall_normal_x = 0
		state.same_wall_penalty_triggered = false
	else:
		state.coyote_timer = maxf(0.0, state.coyote_timer - delta)

	# 2. Jump pre-input buffer
	if safe_input.jump_pressed:
		state.jump_buffer_timer = config.jump_buffer_time
	else:
		state.jump_buffer_timer = maxf(0.0, state.jump_buffer_timer - delta)

	# 3. Forgiving climbable wall detection & wall coyote timer
	var wall_normal_x: int = 0
	if not on_floor_before:
		wall_normal_x = _detect_climbable_wall_normal()

	if wall_normal_x != 0:
		state.wall_coyote_timer = config.wall_coyote_time
		state.last_touch_wall_normal_x = wall_normal_x
	else:
		state.wall_coyote_timer = maxf(0.0, state.wall_coyote_timer - delta)
		if state.wall_coyote_timer <= 0.0:
			state.last_touch_wall_normal_x = 0

	if state.wall_lock_timer > 0.0:
		state.wall_lock_timer = maxf(0.0, state.wall_lock_timer - delta)

	# 4. Jump / Wall-jump execution (strictly single-consumption, no double-jump)
	var jumped_this_frame: bool = false
	if state.jump_buffer_timer > 0.0 and state.coyote_timer > 0.0:
		velocity.y = config.jump_velocity
		state.coyote_timer = 0.0
		state.jump_buffer_timer = 0.0
		state.wall_coyote_timer = 0.0
		state.wall_lock_timer = 0.0
		state.last_wall_normal_x = 0
		state.same_wall_penalty_triggered = false
		state.visual_scale = Vector2(0.76, 1.28)
		jumped_this_frame = true
		jumped.emit(global_position, false, 0)
	elif (
		state.jump_buffer_timer > 0.0
		and state.wall_coyote_timer > 0.0
		and state.last_touch_wall_normal_x != 0
	):
		var kick_normal: int = state.last_touch_wall_normal_x
		var is_same_wall: bool = (
			state.last_wall_normal_x != 0
			and state.last_wall_normal_x == kick_normal
		)
		var vertical_impulse: float = config.wall_jump_velocity_y
		if is_same_wall:
			vertical_impulse = config.wall_jump_velocity_y * config.same_wall_penalty_factor
			state.same_wall_penalty_triggered = true
		else:
			state.same_wall_penalty_triggered = false

		velocity.x = float(kick_normal) * config.wall_jump_velocity_x
		velocity.y = vertical_impulse
		state.last_wall_normal_x = kick_normal
		state.jump_buffer_timer = 0.0
		state.wall_coyote_timer = 0.0
		state.coyote_timer = 0.0
		state.wall_lock_timer = config.wall_jump_lock_time
		state.facing = kick_normal
		state.visual_scale = Vector2(0.78, 1.24)
		jumped_this_frame = true
		jumped.emit(
			global_position + Vector2(-float(kick_normal) * COLLIDER_WIDTH * 0.5, -COLLIDER_HEIGHT * 0.5),
			true,
			kick_normal
		)

	# 5. Variable jump height cut when jump is released while rising
	if safe_input.jump_released and velocity.y < 0.0:
		velocity.y *= config.jump_cut_multiplier

	# 6. Horizontal movement with wall-jump control lock and smooth handoff
	if state.wall_lock_timer > 0.0:
		# Protect launch push-off during brief control lock; allow reinforcing push direction
		var push_dir: float = float(state.last_wall_normal_x)
		if move_dir * push_dir > 0.1:
			var boosted: float = push_dir * maxf(config.move_speed, absf(velocity.x))
			velocity.x = move_toward(velocity.x, boosted, config.air_accel * 0.5 * delta)
	else:
		var target_vx: float = move_dir * config.move_speed
		var accel: float = 0.0
		if on_floor_before and not jumped_this_frame:
			accel = config.ground_accel if absf(move_dir) > 0.01 else config.ground_decel
		else:
			accel = config.air_accel if absf(move_dir) > 0.01 else config.air_decel
		velocity.x = move_toward(velocity.x, target_vx, accel * delta)
		if absf(move_dir) > 0.05:
			state.facing = 1 if move_dir > 0.0 else -1

	# 7. Asymmetric gravity, apex hang-time window, and wall-slide speed cap
	var pushing_away_from_wall: bool = (wall_normal_x != 0) and (move_dir * float(wall_normal_x) > 0.35)
	var is_wall_sliding: bool = (
		(not on_floor_before)
		and (not jumped_this_frame)
		and (wall_normal_x != 0)
		and (velocity.y > 0.0)
		and (state.wall_lock_timer <= 0.0)
		and (not pushing_away_from_wall)
	)

	var grav: float = config.rise_gravity if velocity.y < 0.0 else config.fall_gravity
	state.in_apex_window = (
		(not on_floor_before)
		and (not is_wall_sliding)
		and (absf(velocity.y) <= config.apex_velocity_threshold)
	)
	if state.in_apex_window:
		grav *= config.apex_gravity_multiplier

	state.last_applied_gravity = grav
	velocity.y += grav * delta

	if is_wall_sliding:
		velocity.y = minf(velocity.y, config.wall_slide_max_speed)
	else:
		velocity.y = minf(velocity.y, config.max_fall_speed)

	# 8. Move & resolve collisions
	var pre_move_vy: float = velocity.y
	floor_snap_length = 0.0 if (jumped_this_frame or velocity.y < 0.0) else 4.0
	move_and_slide()

	var on_floor_after: bool = is_on_floor()
	if on_floor_after and not on_floor_before:
		var impact: float = clampf(pre_move_vy / config.max_fall_speed, 0.20, 1.0)
		state.visual_scale = Vector2(1.0 + 0.28 * impact, 1.0 - 0.24 * impact)
		state.last_wall_normal_x = 0
		state.same_wall_penalty_triggered = false
		landed.emit(global_position, pre_move_vy)

	if on_floor_after:
		is_wall_sliding = false

	# Re-verify wall contact post-slide for crisp wall-slide feedback
	if is_wall_sliding:
		_wall_slide_emit_timer += delta
		if _wall_slide_emit_timer >= WALL_SLIDE_EMIT_INTERVAL:
			_wall_slide_emit_timer = 0.0
			wall_sliding.emit(
				global_position + Vector2(-float(wall_normal_x) * COLLIDER_WIDTH * 0.5, -COLLIDER_HEIGHT * 0.45),
				wall_normal_x
			)
	else:
		_wall_slide_emit_timer = WALL_SLIDE_EMIT_INTERVAL

	# 9. Update runtime state mode & visual squash-stretch recovery
	if state.wall_lock_timer > 0.0:
		state.mode = Mode.WALL_JUMP_LOCK
	elif is_wall_sliding:
		state.mode = Mode.WALL_SLIDE
	elif not on_floor_after:
		state.mode = Mode.RISE if velocity.y < 0.0 else Mode.FALL
	elif absf(velocity.x) > 15.0:
		state.mode = Mode.RUN
	else:
		state.mode = Mode.IDLE

	state.visual_scale = state.visual_scale.lerp(Vector2.ONE, clampf(14.0 * delta, 0.0, 1.0))
	state.velocity = velocity

	_visual_root.scale = state.visual_scale
	_visual_drawer.facing = state.facing
	_visual_drawer.current_mode = state.mode
	_visual_drawer.current_velocity = velocity
	_visual_drawer.wall_normal_x = wall_normal_x
	if state.mode == Mode.RUN:
		_visual_drawer.run_phase += delta * 15.0
	else:
		_visual_drawer.run_phase += delta * 4.5
	_visual_drawer.queue_redraw()


func _detect_climbable_wall_normal() -> int:
	var space_state: PhysicsDirectSpaceState2D = get_world_2d().direct_space_state
	if space_state == null:
		return 0

	var half_w: float = COLLIDER_WIDTH * 0.5
	var reach: float = half_w + config.wall_check_margin
	var probe_heights: PackedFloat32Array = PackedFloat32Array([-32.0, -14.0])
	var exclude_rids: Array[RID] = [get_rid()]

	# Probe right side (wall normal points left: -1; block's left face must be climbable -> bit 1)
	for y_off: float in probe_heights:
		var from_pt: Vector2 = global_position + Vector2(0.0, y_off)
		var to_right: Vector2 = from_pt + Vector2(reach, 0.0)
		var q_right: PhysicsRayQueryParameters2D = PhysicsRayQueryParameters2D.create(from_pt, to_right)
		q_right.exclude = exclude_rids
		var hit_right: Dictionary = space_state.intersect_ray(q_right)
		if not hit_right.is_empty():
			var n_right: Vector2 = hit_right["normal"] as Vector2
			if n_right.x < -0.7 and _is_collider_side_climbable(hit_right["collider"], 1):
				return -1

	# Probe left side (wall normal points right: +1; block's right face must be climbable -> bit 2)
	for y_off: float in probe_heights:
		var from_pt: Vector2 = global_position + Vector2(0.0, y_off)
		var to_left: Vector2 = from_pt + Vector2(-reach, 0.0)
		var q_left: PhysicsRayQueryParameters2D = PhysicsRayQueryParameters2D.create(from_pt, to_left)
		q_left.exclude = exclude_rids
		var hit_left: Dictionary = space_state.intersect_ray(q_left)
		if not hit_left.is_empty():
			var n_left: Vector2 = hit_left["normal"] as Vector2
			if n_left.x > 0.7 and _is_collider_side_climbable(hit_left["collider"], 2):
				return 1

	# Fallback to engine slide collision if touching a climbable wall face
	if is_on_wall():
		for i: int in range(get_slide_collision_count()):
			var col: KinematicCollision2D = get_slide_collision(i)
			if col == null:
				continue
			var wn: Vector2 = col.get_normal()
			if wn.x < -0.7 and _is_collider_side_climbable(col.get_collider(), 1):
				return -1
			if wn.x > 0.7 and _is_collider_side_climbable(col.get_collider(), 2):
				return 1

	return 0


func _is_collider_side_climbable(collider: Variant, side_bit: int) -> bool:
	if collider is Node:
		var node: Node = collider as Node
		if node.has_meta("climbable_sides"):
			var sides: int = int(node.get_meta("climbable_sides"))
			return (sides & side_bit) != 0
	return false
