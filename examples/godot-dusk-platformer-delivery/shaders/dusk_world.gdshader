shader_type canvas_item;

// Mode 0: Dusk gradient sky + setting sun + drifting twilight clouds
// Mode 1: Parallax distant ruins silhouette with warm atmospheric haze
// Mode 2: Foreground weathered stone bricks with sunlit top & climbable wall highlights
// Mode 3: Ancient checkpoint / goal monolith with glowing carved runes
uniform int surface_mode : hint_range(0, 3) = 0;

// Shared dusk palette uniforms (clamped HDR <= 1.0 to avoid overexposed bloom)
uniform vec4 color_zenith : source_color = vec4(0.16, 0.12, 0.28, 1.0);
uniform vec4 color_mid_sky : source_color = vec4(0.46, 0.22, 0.36, 1.0);
uniform vec4 color_horizon : source_color = vec4(0.92, 0.54, 0.31, 1.0);
uniform vec4 color_sun : source_color = vec4(0.98, 0.80, 0.50, 1.0);

// Mode 1 (Parallax ruins) uniforms
uniform vec4 silhouette_color : source_color = vec4(0.25, 0.16, 0.28, 1.0);
uniform vec4 fog_color : source_color = vec4(0.68, 0.38, 0.36, 1.0);
uniform float fog_strength : hint_range(0.0, 1.0) = 0.42;

// Mode 2 (Foreground stone brick) uniforms
uniform vec2 block_size = vec2(240.0, 120.0);
uniform vec4 stone_base : source_color = vec4(0.30, 0.24, 0.27, 1.0);
uniform vec4 stone_dark : source_color = vec4(0.19, 0.15, 0.19, 1.0);
uniform vec4 top_highlight_color : source_color = vec4(0.94, 0.72, 0.44, 1.0);
uniform vec4 wall_highlight_color : source_color = vec4(0.95, 0.62, 0.38, 1.0);
uniform float highlight_top : hint_range(0.0, 1.0) = 1.0;
uniform float highlight_left_wall : hint_range(0.0, 1.0) = 0.0;
uniform float highlight_right_wall : hint_range(0.0, 1.0) = 0.0;

// Mode 3 (Checkpoint / Goal monolith) uniforms
uniform float activation : hint_range(0.0, 1.0) = 0.0;
uniform vec4 rune_color : source_color = vec4(0.98, 0.76, 0.38, 1.0);

float hash21(vec2 p) {
	vec2 q = fract(p * vec2(123.34, 456.21));
	q += dot(q, q + 45.32);
	return fract(q.x * q.y);
}

float value_noise(vec2 p) {
	vec2 i = floor(p);
	vec2 f = fract(p);
	vec2 u = f * f * (3.0 - 2.0 * f);
	float a = hash21(i);
	float b = hash21(i + vec2(1.0, 0.0));
	float c = hash21(i + vec2(0.0, 1.0));
	float d = hash21(i + vec2(1.0, 1.0));
	return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm(vec2 p) {
	float v = 0.0;
	float amp = 0.5;
	for (int i = 0; i < 3; i++) {
		v += amp * value_noise(p);
		p *= 2.03;
		amp *= 0.5;
	}
	return v;
}

vec4 shade_sky(vec2 uv) {
	float y = clamp(uv.y, 0.0, 1.0);
	vec3 sky = mix(color_zenith.rgb, color_mid_sky.rgb, smoothstep(0.0, 0.55, y));
	sky = mix(sky, color_horizon.rgb, smoothstep(0.42, 0.96, y));

	// Setting sun low in the right-center sky with soft non-clipped atmospheric halo
	vec2 sun_pos = vec2(0.72, 0.62);
	vec2 aspect_diff = vec2((uv.x - sun_pos.x) * 1.777, uv.y - sun_pos.y);
	float sun_dist = length(aspect_diff);
	float sun_halo = exp(-sun_dist * 3.4) * 0.36;
	float sun_disc = 1.0 - smoothstep(0.085, 0.105, sun_dist);
	sky = mix(sky, color_sun.rgb, clamp(sun_halo + sun_disc * 0.82, 0.0, 0.92));

	// Subtle layered dusk clouds
	vec2 cloud_uv = vec2(uv.x * 4.5 + TIME * 0.012, uv.y * 8.5);
	float c1 = fbm(cloud_uv);
	float c2 = fbm(cloud_uv * 1.8 - vec2(TIME * 0.008, 0.3));
	float cloud_band = smoothstep(0.12, 0.35, y) * (1.0 - smoothstep(0.58, 0.85, y));
	float cloud_mask = smoothstep(0.50, 0.74, c1 * 0.65 + c2 * 0.35) * cloud_band;
	vec3 cloud_lit = mix(color_mid_sky.rgb * 0.85, color_sun.rgb * 0.92, smoothstep(0.25, 0.72, y));
	sky = mix(sky, cloud_lit, cloud_mask * 0.42);

	// Soft horizon mist
	float mist = smoothstep(0.75, 1.0, y) * 0.22;
	sky = mix(sky, color_horizon.rgb * 0.95, mist);

	return vec4(clamp(sky, vec3(0.08), vec3(0.97)), 1.0);
}

vec4 shade_parallax_ruin(vec2 uv) {
	float grain = value_noise(uv * 28.0);
	vec3 col = silhouette_color.rgb * (0.92 + 0.14 * grain);
	// Warm dusk atmospheric haze stronger toward base and top edges
	float haze = clamp(fog_strength * (0.55 + 0.45 * uv.y), 0.0, 0.85);
	col = mix(col, fog_color.rgb, haze);
	// Delicate sunset rim on top & right-facing edges
	float rim = (1.0 - smoothstep(0.0, 0.06, uv.y)) * 0.24;
	col = mix(col, color_horizon.rgb, rim);
	return vec4(clamp(col, vec3(0.10), vec3(0.95)), 1.0);
}

vec4 shade_stone_bricks(vec2 uv) {
	vec2 px = uv * max(block_size, vec2(16.0));
	float brick_w = 48.0;
	float brick_h = 24.0;
	float row = floor(px.y / brick_h);
	float offset_x = mod(row, 2.0) * (brick_w * 0.5);
	vec2 cell = vec2((px.x + offset_x) / brick_w, px.y / brick_h);
	vec2 cell_id = floor(cell);
	vec2 cell_f = fract(cell);

	float brick_var = hash21(cell_id);
	float weathering = fbm(px * 0.045);

	// Mortar seams
	float mortar_x = smoothstep(0.0, 0.055, cell_f.x) * (1.0 - smoothstep(0.945, 1.0, cell_f.x));
	float mortar_y = smoothstep(0.0, 0.10, cell_f.y) * (1.0 - smoothstep(0.90, 1.0, cell_f.y));
	float brick_mask = mortar_x * mortar_y;

	// Brick internal bevel shading (warm sunlit top-left, cool twilight bottom-right)
	float top_bevel = (1.0 - smoothstep(0.0, 0.22, cell_f.y)) * 0.14;
	float bottom_shade = smoothstep(0.75, 1.0, cell_f.y) * 0.16;

	vec3 col = mix(stone_dark.rgb, stone_base.rgb, 0.45 + 0.55 * brick_var);
	col *= (0.86 + 0.24 * weathering);
	col += vec3(0.07, 0.04, 0.02) * top_bevel;
	col -= vec3(0.06, 0.05, 0.06) * bottom_shade;
	col = mix(stone_dark.rgb * 0.72, col, brick_mask);

	// Subtle vertical depth darkening away from sunlit top
	float depth_fade = smoothstep(0.0, min(block_size.y, 180.0), px.y);
	col = mix(col, stone_dark.rgb * 0.85, depth_fade * 0.35);

	// Crisp platform top highlight for immediate platforming readability
	if (highlight_top > 0.5) {
		float dist_top = px.y;
		float rim = 1.0 - smoothstep(2.0, 9.0, dist_top);
		float cap_line = 1.0 - smoothstep(0.0, 3.0, dist_top);
		col = mix(col, top_highlight_color.rgb * 0.78, rim * 0.75);
		col = mix(col, top_highlight_color.rgb, cap_line * 0.92);
	}

	// Crisp climbable wall side highlights (carved gilded sandstone ledges + grip grooves)
	float groove = 0.5 + 0.5 * sin(px.y * 0.42);
	if (highlight_left_wall > 0.5) {
		float dist_left = px.x;
		float wall_band = 1.0 - smoothstep(2.0, 11.0, dist_left);
		float wall_edge = 1.0 - smoothstep(0.0, 3.5, dist_left);
		col = mix(col, wall_highlight_color.rgb * (0.76 + 0.16 * groove), wall_band * 0.82);
		col = mix(col, top_highlight_color.rgb, wall_edge * 0.94);
	}
	if (highlight_right_wall > 0.5) {
		float dist_right = block_size.x - px.x;
		float wall_band = 1.0 - smoothstep(2.0, 11.0, dist_right);
		float wall_edge = 1.0 - smoothstep(0.0, 3.5, dist_right);
		col = mix(col, wall_highlight_color.rgb * (0.76 + 0.16 * groove), wall_band * 0.82);
		col = mix(col, top_highlight_color.rgb, wall_edge * 0.94);
	}

	// Soft edge dark outline so blocks read clearly against bright sunset horizon
	float border_x = min(px.x, block_size.x - px.x);
	float border_y = min(px.y, block_size.y - px.y);
	float edge_frame = 1.0 - smoothstep(0.0, 2.0, min(border_x, border_y));
	col = mix(col, col * 0.72, edge_frame * 0.35);

	return vec4(clamp(col, vec3(0.08), vec3(0.96)), 1.0);
}

vec4 shade_monolith(vec2 uv) {
	float grain = fbm(uv * vec2(10.0, 22.0));
	vec3 col = mix(stone_dark.rgb, stone_base.rgb * 1.15, grain);
	// Tapered obelisk silhouette inside UV rect
	float center_x = abs(uv.x - 0.5) * 2.0;
	float width_limit = mix(0.32, 0.92, smoothstep(0.0, 0.25, uv.y));
	float shape_alpha = 1.0 - smoothstep(width_limit - 0.06, width_limit, center_x);

	// Carved central rune channel
	float rune_channel = 1.0 - smoothstep(0.05, 0.16, center_x);
	float rune_segments = smoothstep(0.18, 0.82, uv.y) * (0.45 + 0.55 * sin(uv.y * 28.0));
	float pulse = 0.78 + 0.22 * sin(TIME * 2.8);
	float glow = rune_channel * rune_segments * mix(0.22, 0.95 * pulse, activation);

	// Sunlit rim
	float rim = (1.0 - smoothstep(0.0, 0.18, width_limit - center_x)) * 0.28;
	col = mix(col, top_highlight_color.rgb, rim);
	col = mix(col, rune_color.rgb, clamp(glow, 0.0, 0.92));

	return vec4(clamp(col, vec3(0.10), vec3(0.96)), shape_alpha);
}

void fragment() {
	vec4 out_col;
	if (surface_mode == 0) {
		out_col = shade_sky(UV);
	} else if (surface_mode == 1) {
		out_col = shade_parallax_ruin(UV);
	} else if (surface_mode == 2) {
		out_col = shade_stone_bricks(UV);
	} else {
		out_col = shade_monolith(UV);
	}
	COLOR = vec4(out_col.rgb * COLOR.rgb, out_col.a * COLOR.a);
}
