shader_type spatial;
render_mode cull_back, diffuse_burley, specular_schlick_ggx;

// 0 = Arena Stone Floor, 1 = Carved Stone Guardrail/Pillar, 2 = Training Dummy (Wood/Iron + States), 3 = Player Mage
uniform int surface_mode = 0;
uniform vec3 base_color : source_color = vec3(0.32, 0.35, 0.40);
uniform vec3 secondary_color : source_color = vec3(0.20, 0.23, 0.28);
uniform vec3 accent_color : source_color = vec3(0.28, 0.62, 0.88);
uniform float base_roughness : hint_range(0.05, 1.0) = 0.72;
uniform float base_metallic : hint_range(0.0, 1.0) = 0.08;

// Training dummy dynamic feedback uniforms (surface_mode == 2)
uniform float flash_weight : hint_range(0.0, 1.0) = 0.0;
uniform float shock_weight : hint_range(0.0, 1.0) = 0.0;
uniform float frost_weight : hint_range(0.0, 1.0) = 0.0;
uniform vec3 flash_color : source_color = vec3(0.78, 0.92, 1.0);
uniform float max_emission : hint_range(0.1, 3.0) = 1.75;

varying vec3 v_world_pos;
varying vec3 v_local_pos;
varying vec3 v_world_normal;

float hash21(vec2 p) {
	p = fract(p * vec2(127.1, 311.7));
	p += dot(p, p + 34.12);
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

float fbm2d(vec2 p) {
	float v = 0.0;
	float amp = 0.5;
	for (int i = 0; i < 4; i++) {
		v += amp * noise2d(p);
		p = p * 2.05 + vec2(5.7, 9.2);
		amp *= 0.5;
	}
	return v;
}

void vertex() {
	v_local_pos = VERTEX;
	v_world_pos = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
	v_world_normal = normalize((MODEL_MATRIX * vec4(NORMAL, 0.0)).xyz);
}

void fragment() {
	vec3 col = base_color;
	float rough = base_roughness;
	float metal = base_metallic;
	vec3 emit = vec3(0.0);
	float fresnel = pow(1.0 - clamp(dot(normalize(NORMAL), normalize(VIEW)), 0.0, 1.0), 3.0);

	if (surface_mode == 0) {
		// Arena Stone Floor: concentric circular flagstones + radial rune inlays
		vec2 xz = v_world_pos.xz;
		float rad = length(xz);
		float ang = atan(xz.y, xz.x);

		float grain = fbm2d(xz * 1.45);
		float fine = noise2d(xz * 8.5);

		// Concentric stone rings & radial joints
		float ring_idx = floor(rad * 0.72);
		float ring_frac = fract(rad * 0.72);
		float radial_segs = max(8.0, floor(6.0 + ring_idx * 4.0));
		float ang_norm = (ang + PI) / (2.0 * PI);
		float seg_frac = fract(ang_norm * radial_segs + ring_idx * 0.37);

		float ring_seam = smoothstep(0.032, 0.0, ring_frac) + smoothstep(0.968, 1.0, ring_frac);
		float seg_seam = smoothstep(0.025, 0.0, seg_frac) + smoothstep(0.975, 1.0, seg_frac);
		float mortar = clamp(max(ring_seam, seg_seam), 0.0, 1.0);

		// Per-tile stone hue variation
		float tile_seed = hash21(vec2(ring_idx, floor(ang_norm * radial_segs)));
		vec3 stone_col = mix(secondary_color, base_color, 0.42 + grain * 0.45 + (tile_seed - 0.5) * 0.16);
		stone_col *= (0.94 + fine * 0.12);
		stone_col = mix(stone_col, secondary_color * 0.55, mortar * 0.85);

		// Carved glowing arcane sanctuary rings (center & outer boundary ring)
		float inner_rune_ring = smoothstep(0.11, 0.02, abs(rad - 3.35));
		float outer_rune_ring = smoothstep(0.14, 0.03, abs(rad - 10.65));
		float dash_mask = smoothstep(0.25, 0.42, sin(ang * 16.0 + TIME * 0.35) * 0.5 + 0.5);
		float rune_glow = (inner_rune_ring * 0.7 + outer_rune_ring * 0.85) * (0.45 + 0.55 * dash_mask);

		// Subtle radial cardinal lines
		float cardinal = smoothstep(0.055, 0.01, abs(sin(ang * 4.0))) * smoothstep(2.0, 3.6, rad) * (1.0 - smoothstep(10.2, 10.9, rad));
		rune_glow = clamp(rune_glow + cardinal * 0.32, 0.0, 1.0);

		col = mix(stone_col, accent_color * 0.72, rune_glow * 0.45);
		rough = clamp(0.62 + mortar * 0.32 + (1.0 - grain) * 0.18 - rune_glow * 0.25, 0.25, 0.95);
		metal = 0.06 + rune_glow * 0.22;
		emit = accent_color * rune_glow * 0.48;
	} else if (surface_mode == 1) {
		// Carved stone pillars, guardrails & plinths with subtle metallic trim
		vec2 tri_uv = vec2(v_world_pos.x + v_world_pos.z, v_world_pos.y) * 1.8;
		float strata = fbm2d(vec2(tri_uv.x * 0.65, tri_uv.y * 2.1));
		float chip = noise2d(tri_uv * 5.2);
		float up_mask = clamp(v_world_normal.y, 0.0, 1.0);

		col = mix(secondary_color, base_color, 0.35 + strata * 0.55);
		col = mix(col, base_color * 1.18, up_mask * 0.25);
		col *= (0.90 + chip * 0.16);

		// Horizontal bronze band near top of guardrail / pillar collars
		float trim_band = smoothstep(0.06, 0.01, abs(fract(v_world_pos.y * 0.65) - 0.82));
		col = mix(col, vec3(0.58, 0.48, 0.32), trim_band * 0.65);
		metal = mix(0.06, 0.65, trim_band);
		rough = mix(0.76 - strata * 0.16, 0.34, trim_band);
	} else if (surface_mode == 2) {
		// Training Dummy: procedural timber grain + iron/rope bands + Shock/Frost/Flash feedback
		float angle = atan(v_local_pos.z, v_local_pos.x);
		float grain = fbm2d(vec2(angle * 3.2, v_local_pos.y * 5.5));
		float fine_wood = noise2d(vec2(angle * 16.0, v_local_pos.y * 24.0));
		col = mix(secondary_color, base_color, 0.35 + grain * 0.55);
		col *= (0.90 + fine_wood * 0.14);

		// Subtle iron/rope strapping band around torso
		float strap = smoothstep(0.08, 0.02, abs(v_local_pos.y - 0.12)) + smoothstep(0.07, 0.02, abs(v_local_pos.y + 0.22));
		strap = clamp(strap, 0.0, 1.0);
		col = mix(col, vec3(0.24, 0.22, 0.21), strap * 0.55);
		rough = mix(0.78 - grain * 0.14, 0.42, strap);
		metal = mix(0.04, 0.55, strap);

		// SHOCKED state: animated electric arcs & cyan-white rim
		if (shock_weight > 0.001) {
			float arc_n = noise2d(vec2(angle * 5.5 + TIME * 9.5, v_local_pos.y * 8.0 - TIME * 13.0));
			float arc_line = smoothstep(0.72, 0.90, arc_n);
			float pulse = 0.70 + 0.30 * sin(TIME * 28.0 + v_local_pos.y * 12.0);
			vec3 shock_col = vec3(0.42, 0.78, 1.0);
			col = mix(col, vec3(0.65, 0.88, 1.0), shock_weight * 0.32);
			emit += shock_col * shock_weight * (fresnel * 1.15 + arc_line * 1.35 * pulse);
		}

		// FROZEN state: glacial ice coating + glassy roughness + faceted frost veins
		if (frost_weight > 0.001) {
			float ice_pat = fbm2d(vec2(angle * 4.2, v_local_pos.y * 6.0));
			float crystal_vein = smoothstep(0.56, 0.80, noise2d(vec2(angle * 11.0, v_local_pos.y * 14.0)));
			vec3 ice_albedo = mix(vec3(0.45, 0.78, 0.96), vec3(0.84, 0.96, 1.0), ice_pat * 0.65 + crystal_vein * 0.35);
			col = mix(col, ice_albedo, frost_weight * 0.82);
			rough = mix(rough, 0.14, frost_weight * 0.88);
			metal = mix(metal, 0.18, frost_weight * 0.5);
			emit += vec3(0.26, 0.68, 0.95) * frost_weight * (0.28 + fresnel * 0.95 + crystal_vein * 0.35);
		}

		// Hit-impact flash (brief crisp peak, strictly clamped)
		if (flash_weight > 0.001) {
			col = mix(col, flash_color, flash_weight * 0.72);
			emit += flash_color * flash_weight * (1.05 + fresnel * 0.75);
		}
	} else {
		// Player Mage robe & subtle arcane rim highlight
		float weave = noise2d(v_local_pos.xz * 22.0 + vec2(v_local_pos.y * 14.0));
		col = mix(secondary_color, base_color, 0.62 + weave * 0.38);
		rough = clamp(base_roughness - weave * 0.08, 0.12, 0.92);
		metal = base_metallic;
		emit = accent_color * (0.14 + fresnel * 0.55);
	}

	ALBEDO = col;
	ROUGHNESS = rough;
	METALLIC = metal;
	EMISSION = clamp(emit, vec3(0.0), vec3(max_emission));
}
