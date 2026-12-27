shader_type canvas_item;

uniform float soft_edge : hint_range(0.15, 0.98) = 0.82;
uniform float core_boost : hint_range(0.0, 0.45) = 0.20;

void fragment() {
	float dist = length(UV - vec2(0.5)) * 2.0;
	float radial_falloff = clamp(1.0 - dist, 0.0, 1.0);
	float core = smoothstep(0.35, 1.0, radial_falloff) * core_boost;
	float ALPHA = COLOR.a;
	ALPHA *= smoothstep(0.0, soft_edge, radial_falloff);
	COLOR = vec4(clamp(COLOR.rgb + vec3(core), vec3(0.0), vec3(0.96)), ALPHA);
}
