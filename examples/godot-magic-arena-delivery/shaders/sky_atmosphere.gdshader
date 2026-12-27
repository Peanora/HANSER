shader_type sky;

uniform vec3 zenith_color : source_color = vec3(0.06, 0.10, 0.22);
uniform vec3 mid_sky_color : source_color = vec3(0.14, 0.23, 0.39);
uniform vec3 horizon_color : source_color = vec3(0.36, 0.45, 0.58);
uniform vec3 horizon_warm : source_color = vec3(0.68, 0.48, 0.34);
uniform vec3 nadir_color : source_color = vec3(0.08, 0.11, 0.17);
uniform vec3 aurora_tint : source_color = vec3(0.24, 0.56, 0.78);
uniform vec3 sun_direction = vec3(-0.52, 0.38, -0.76);

float hash21(vec2 p) {
	p = fract(p * vec2(123.34, 456.21));
	p += dot(p, p + 45.32);
	return fract(p.x * p.y);
}

float value_noise(vec2 p) {
	vec2 i = floor(p);
	vec2 f = fract(p);
	f = f * f * (3.0 - 2.0 * f);
	float a = hash21(i);
	float b = hash21(i + vec2(1.0, 0.0));
	float c = hash21(i + vec2(0.0, 1.0));
	float d = hash21(i + vec2(1.0, 1.0));
	return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm(vec2 p) {
	float v = 0.0;
	float amp = 0.5;
	for (int i = 0; i < 4; i++) {
		v += amp * value_noise(p);
		p = p * 2.03 + vec2(11.3, 7.1);
		amp *= 0.5;
	}
	return v;
}

void sky() {
	vec3 dir = normalize(EYEDIR);
	float up = clamp(dir.y, -1.0, 1.0);

	// Upper sky smooth multi-band gradient (never pitch-black #000)
	float t_mid = smoothstep(0.0, 0.32, max(up, 0.0));
	float t_zenith = smoothstep(0.22, 0.88, max(up, 0.0));
	vec3 upper = mix(horizon_color, mid_sky_color, t_mid);
	upper = mix(upper, zenith_color, t_zenith);

	// Lower hemisphere misty slate gradient
	float t_ground = smoothstep(0.0, -0.45, up);
	vec3 sky_col = mix(upper, nadir_color, t_ground);

	// Soft twilight warm band near sun azimuth on horizon
	vec3 sun_dir = normalize(sun_direction);
	float sun_dot = max(dot(dir, sun_dir), 0.0);
	float horizon_band = exp(-abs(up) * 7.5);
	sky_col += horizon_warm * horizon_band * (0.28 + 0.42 * pow(sun_dot, 3.0));

	// Subtle celestial moon/sun disc + atmospheric halo (controlled HDR ceiling)
	float sun_halo = pow(sun_dot, 22.0) * 0.38;
	float sun_disc = smoothstep(0.9965, 0.9992, sun_dot) * 0.85;
	sky_col += vec3(0.95, 0.88, 0.78) * (sun_halo + sun_disc);

	// Subtle drifting arcane clouds / aurora wisps above horizon
	if (up > 0.02) {
		vec2 dome_uv = dir.xz / (up + 0.28);
		float wisp1 = fbm(dome_uv * 1.15 + vec2(TIME * 0.015, -TIME * 0.010));
		float wisp2 = fbm(dome_uv * 2.35 - vec2(TIME * 0.012, TIME * 0.018));
		float cloud_mask = smoothstep(0.46, 0.78, wisp1 * 0.65 + wisp2 * 0.35);
		float height_fade = smoothstep(0.03, 0.25, up) * (1.0 - smoothstep(0.75, 0.98, up));
		sky_col += aurora_tint * cloud_mask * height_fade * 0.22;

		// Faint distant stars in upper zenith
		vec2 star_cell = floor(dome_uv * 48.0);
		float star_rnd = hash21(star_cell);
		if (star_rnd > 0.992) {
			vec2 cell_uv = fract(dome_uv * 48.0) - vec2(0.5);
			float star_dist = length(cell_uv);
			float twinkle = 0.65 + 0.35 * sin(TIME * 2.5 + star_rnd * 90.0);
			float star_val = smoothstep(0.18, 0.02, star_dist) * twinkle * smoothstep(0.2, 0.65, up);
			sky_col += vec3(0.75, 0.85, 1.0) * star_val * 0.55;
		}
	}

	// Clamp radiance to prevent overexposed Bloom washout
	COLOR = clamp(sky_col, vec3(0.04, 0.06, 0.11), vec3(1.55));
}
