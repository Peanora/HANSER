shader_type spatial;
render_mode blend_mix, depth_draw_never, cull_disabled, unshaded;

// 0 = Radial Soft Particle (Spark/Ember/Frost/Shatter — circular alpha mask)
// 1 = Ground Spell Aim Reticle / Arcane Magic Circle
// 2 = Ground Electric Shockwave Ring
// 3 = Ground Frost Expanding Nova Ring
// 4 = 3D Lightning Bolt / Vertical Beam / Electric Arc
// 5 = 3D Translucent Crystalline Ice Spike / Ice Shell / Shatter Prism
uniform int vfx_mode = 0;
uniform vec3 primary_color : source_color = vec3(0.45, 0.82, 1.0);
uniform vec3 core_color : source_color = vec3(0.92, 0.97, 1.0);
uniform float intensity : hint_range(0.0, 3.0) = 1.45;
uniform float max_emission : hint_range(0.2, 3.0) = 1.95;
uniform float fade_alpha : hint_range(0.0, 1.0) = 1.0;
uniform float progress : hint_range(0.0, 1.0) = 0.0;
uniform float ready_weight : hint_range(0.0, 1.0) = 1.0;
uniform float use_billboard : hint_range(0.0, 1.0) = 0.0;

float hash21(vec2 p) {
	p = fract(p * vec2(123.34, 456.21));
	p += dot(p, p + 45.32);
	return fract(p.x * p.y);
}

float noise2d(vec2 p) {
	vec2 i = floor(p);
	vec2 f = fract(p);
	f = f * f * (3.0 - 2.0 * f);
	float a = hash21(i);
	float b = hash21(i + vec2(1.0, 0.0));
	float c = hash21(i + vec2(0.0, 1.0));
	float d = hash21(i + vec2(1.0, 1.0));
	return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

void vertex() {
	if (use_billboard > 0.5) {
		mat4 mat_world = mat4(
			normalize(INV_VIEW_MATRIX[0]),
			normalize(INV_VIEW_MATRIX[1]),
			normalize(INV_VIEW_MATRIX[2]),
			MODEL_MATRIX[3]
		);
		mat_world = mat_world * mat4(
			vec4(length(MODEL_MATRIX[0].xyz), 0.0, 0.0, 0.0),
			vec4(0.0, length(MODEL_MATRIX[1].xyz), 0.0, 0.0),
			vec4(0.0, 0.0, length(MODEL_MATRIX[2].xyz), 0.0),
			vec4(0.0, 0.0, 0.0, 1.0)
		);
		MODELVIEW_MATRIX = VIEW_MATRIX * mat_world;
	}
}

void fragment() {
	vec2 centered = UV * 2.0 - vec2(1.0);
	float r = length(centered);
	float ang = atan(centered.y, centered.x);
	float fresnel = pow(1.0 - clamp(abs(dot(normalize(NORMAL), normalize(VIEW))), 0.0, 1.0), 2.2);

	vec3 final_col = primary_color;
	float alpha = fade_alpha * COLOR.a;

	if (vfx_mode == 0) {
		// Radial soft-edged 3D particle (NEVER opaque square quad!)
		float soft_core = smoothstep(0.62, 0.0, r);
		final_col = mix(primary_color, core_color, soft_core * 0.78) * COLOR.rgb;
		alpha *= smoothstep(1.0, 0.14, r);
	} else if (vfx_mode == 1) {
		// Ground Spell Aim Magic Circle (exact radius boundary at r = 1.0)
		float outer_ring = smoothstep(0.052, 0.010, abs(r - 0.96));
		float mid_ring = smoothstep(0.030, 0.008, abs(r - 0.76));
		float inner_ring = smoothstep(0.025, 0.006, abs(r - 0.34));

		float rot_runes = smoothstep(0.15, 0.55, sin(ang * 12.0 + TIME * 2.4));
		float counter_runes = smoothstep(0.25, 0.65, sin(ang * 8.0 - TIME * 1.8));
		float spokes = smoothstep(0.048, 0.012, abs(sin(ang * 4.0 + TIME * 0.6)))
			* smoothstep(0.32, 0.42, r) * smoothstep(0.96, 0.88, r);

		float ring_pattern = outer_ring * (0.74 + 0.26 * rot_runes)
			+ mid_ring * (0.45 + 0.55 * counter_runes)
			+ inner_ring * 0.65
			+ spokes * 0.42;

		float fill_glow = (1.0 - smoothstep(0.0, 1.0, r)) * 0.15 + smoothstep(0.76, 0.98, r) * 0.16;
		float pulse = mix(0.55, 1.0, ready_weight) * (0.90 + 0.10 * sin(TIME * 6.0));

		final_col = mix(primary_color, core_color, clamp(outer_ring + inner_ring * 0.6, 0.0, 1.0));
		alpha *= clamp(ring_pattern + fill_glow, 0.0, 0.92) * pulse;
		alpha *= smoothstep(1.0, 0.965, r);
	} else if (vfx_mode == 2) {
		// Ground Electric Shockwave Ring
		float crackle = noise2d(vec2(ang * 5.0 + TIME * 14.0, r * 9.0 - TIME * 18.0));
		float ring_wave = smoothstep(0.18, 0.02, abs(r - mix(0.16, 0.95, progress)));
		float inner_scorch = smoothstep(0.75, 0.0, r) * (0.28 + crackle * 0.38) * (1.0 - progress);
		float energy = clamp(ring_wave * 1.15 + inner_scorch, 0.0, 1.0);

		final_col = mix(primary_color, core_color, smoothstep(0.40, 0.90, energy));
		alpha *= energy;
		alpha *= smoothstep(1.0, 0.88, r);
	} else if (vfx_mode == 3) {
		// Ground Frost Expanding Nova Ring
		float frost_noise = noise2d(vec2(ang * 4.0 + progress * 2.0, r * 7.0 - TIME * 2.0));
		float shock_ring = smoothstep(0.18, 0.02, abs(r - mix(0.14, 0.94, progress)));
		float crystal_petals = smoothstep(0.32, 0.84, cos(ang * 6.0) * 0.5 + 0.5) * smoothstep(0.95, 0.20, r);
		float frost_body = clamp(shock_ring * 1.08 + crystal_petals * (0.28 + frost_noise * 0.42) + smoothstep(0.85, 0.15, r) * 0.24, 0.0, 1.0);

		final_col = mix(primary_color, core_color, clamp(shock_ring * 0.75 + frost_noise * 0.35, 0.0, 1.0));
		alpha *= frost_body;
		alpha *= smoothstep(1.0, 0.86, r);
	} else if (vfx_mode == 4) {
		// 3D Lightning Bolt / Vertical Plasma Beam
		float arc = noise2d(vec2(UV.x * 8.0, UV.y * 16.0 - TIME * 26.0));
		float core = clamp(0.55 + (1.0 - fresnel) * 0.45 + arc * 0.35, 0.0, 1.0);
		final_col = mix(primary_color, core_color, smoothstep(0.45, 0.92, core));
		alpha *= clamp(0.45 + core * 0.55, 0.0, 1.0);
	} else {
		// 3D Translucent Crystalline Ice Spike / Frozen Shell / Shatter Prism
		float facet = noise2d(UV * 7.5 + vec2(progress * 1.5, -TIME * 0.8));
		float rim = clamp(0.28 + fresnel * 0.82 + facet * 0.22, 0.0, 1.0);
		final_col = mix(primary_color, core_color, clamp(fresnel * 0.72 + facet * 0.32, 0.0, 1.0));
		alpha *= clamp(0.32 + rim * 0.58, 0.0, 0.88);
	}

	ALPHA = clamp(alpha, 0.0, 1.0);
	if (vfx_mode <= 3) {
		ALPHA *= smoothstep(1.01, 0.92, r);
	}
	ALBEDO = clamp(final_col * intensity, vec3(0.0), vec3(max_emission));
}
