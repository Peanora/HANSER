/**
 * Pre-seeded Cinema-Grade Pure-Code Shaders for Godot 4 Forward+ (`godot4-3d-game`).
 * Seeded into `shaders/craft/` so every generated 3D game starts with studio-quality
 * Ghibli stylized lighting (warm key + cool shadow + Fresnel rim + 2-octave brushstroke grain),
 * sparkling translucent ocean water, and atmospheric sunlit/sunset sky.
 */

export const GHIBLI_PAINTERLY_GDSHADER = `shader_type spatial;
render_mode blend_mix, depth_draw_opaque, cull_back, diffuse_toon, specular_schlick_ggx;

uniform vec3 base_color : source_color = vec3(0.78, 0.72, 0.62);
uniform vec3 shadow_tint : source_color = vec3(0.32, 0.44, 0.64);
uniform vec3 trim_color : source_color = vec3(0.92, 0.76, 0.36);
uniform vec3 emissive_color : source_color = vec3(1.0, 0.82, 0.42);
uniform vec3 rim_color : source_color = vec3(1.0, 0.96, 0.86);
uniform float rim_strength : hint_range(0.0, 1.5) = 0.42;
uniform float rim_power : hint_range(1.5, 6.0) = 3.2;
uniform float roughness_base : hint_range(0.05, 1.0) = 0.62;
uniform float metallic_trim : hint_range(0.0, 1.0) = 0.55;
uniform float grain_scale : hint_range(1.0, 32.0) = 9.0;
uniform float grain_strength : hint_range(0.0, 0.25) = 0.08;
uniform bool use_albedo_tex = false;
uniform sampler2D albedo_tex : source_color, filter_linear_mipmap, repeat_enable;
uniform bool use_normal_tex = false;
uniform sampler2D normal_tex : hint_normal, filter_linear_mipmap, repeat_enable;
uniform float uv_scale = 1.0;

varying vec3 v_world_pos;

float hash31(vec3 p) {
\tp = fract(p * 0.1031);
\tp += dot(p, p.yzx + 33.33);
\treturn fract((p.x + p.y) * p.z);
}

float value_noise(vec3 p) {
\tvec3 i = floor(p);
\tvec3 f = fract(p);
\tf = f * f * (3.0 - 2.0 * f);
\tfloat n000 = hash31(i + vec3(0.0, 0.0, 0.0));
\tfloat n100 = hash31(i + vec3(1.0, 0.0, 0.0));
\tfloat n010 = hash31(i + vec3(0.0, 1.0, 0.0));
\tfloat n110 = hash31(i + vec3(1.0, 1.0, 0.0));
\tfloat n001 = hash31(i + vec3(0.0, 0.0, 1.0));
\tfloat n101 = hash31(i + vec3(1.0, 0.0, 1.0));
\tfloat n011 = hash31(i + vec3(0.0, 1.0, 1.0));
\tfloat n111 = hash31(i + vec3(1.0, 1.0, 1.0));
\tfloat nx00 = mix(n000, n100, f.x);
\tfloat nx10 = mix(n010, n110, f.x);
\tfloat nx01 = mix(n001, n101, f.x);
\tfloat nx11 = mix(n011, n111, f.x);
\tfloat nxy0 = mix(nx00, nx10, f.y);
\tfloat nxy1 = mix(nx01, nx11, f.y);
\treturn mix(nxy0, nxy1, f.z);
}

void vertex() {
\tv_world_pos = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
}

void fragment() {
\tfloat ao = clamp(COLOR.r, 0.22, 1.0);
\tfloat curv = clamp(COLOR.g, 0.0, 1.0);
\tfloat trim_mask = clamp(COLOR.b, 0.0, 1.0);
\tfloat emis_mask = clamp(COLOR.a, 0.0, 1.0);

\tvec3 col = base_color;
\tif (use_albedo_tex) {
\t\tcol *= texture(albedo_tex, UV * uv_scale).rgb;
\t}
\tif (use_normal_tex) {
\t\tNORMAL_MAP = texture(normal_tex, UV * uv_scale).rgb;
\t\tNORMAL_MAP_DEPTH = 0.85;
\t}

\tfloat brush = (value_noise(v_world_pos * grain_scale) * 0.65 + value_noise(v_world_pos * (grain_scale * 2.3)) * 0.35) - 0.5;
\tcol = mix(col, trim_color, trim_mask);
\tcol *= (0.86 + 0.24 * curv + brush * grain_strength);
\tcol = mix(col * shadow_tint, col, smoothstep(0.22, 0.85, ao));

\tfloat fresnel = pow(1.0 - clamp(dot(normalize(NORMAL), normalize(VIEW)), 0.0, 1.0), rim_power);
\tALBEDO = clamp(col, 0.0, 1.0);
\tROUGHNESS = clamp(mix(roughness_base, 0.26, trim_mask) - brush * 0.08, 0.14, 0.96);
\tMETALLIC = trim_mask * metallic_trim;
\tAO = ao;
\tEMISSION = emissive_color * emis_mask * 1.45 + rim_color * fresnel * rim_strength * ao;
}

void light() {
\tfloat ndl = dot(NORMAL, LIGHT);
\tfloat band = smoothstep(-0.08, 0.28, ndl);
\tvec3 warm_lit = LIGHT_COLOR * ATTENUATION * (0.35 + 0.65 * band);
\tvec3 cool_bounce = shadow_tint * 0.24 * (1.0 - band);
\tDIFFUSE_LIGHT += (warm_lit + cool_bounce) / 3.14159;
\tvec3 h = LIGHT + VIEW;
\tvec3 half_v = h * inversesqrt(max(dot(h, h), 1e-8));
\tfloat gloss = 1.0 - ROUGHNESS;
\tfloat spec = pow(max(dot(NORMAL, half_v), 0.0), mix(18.0, 84.0, gloss));
\tSPECULAR_LIGHT += LIGHT_COLOR * ATTENUATION * spec * (0.34 * gloss * gloss) * band;
}
`;

export const CINEMA_WATER_GDSHADER = `shader_type spatial;
render_mode blend_mix, depth_draw_opaque, cull_back, specular_schlick_ggx;

uniform vec3 shallow_color : source_color = vec3(0.14, 0.68, 0.72);
uniform vec3 deep_color : source_color = vec3(0.05, 0.24, 0.48);
uniform vec3 sky_reflect_color : source_color = vec3(0.68, 0.86, 0.98);
uniform vec3 sunset_reflect_color : source_color = vec3(1.0, 0.56, 0.34);
uniform vec3 sun_dir = vec3(-0.45, 0.55, -0.70);
uniform float sunset_blend : hint_range(0.0, 1.0) = 0.0;
uniform float wave_amp : hint_range(0.0, 1.2) = 0.18;
uniform float wave_speed : hint_range(0.1, 3.0) = 0.85;
uniform float sparkle_strength : hint_range(0.0, 2.0) = 0.95;

varying vec3 v_world_pos;
varying float v_crest;

float hash21(vec2 p) {
\tp = fract(p * vec2(123.34, 456.21));
\tp += dot(p, p + 45.32);
\treturn fract(p.x * p.y);
}

float noise2(vec2 p) {
\tvec2 i = floor(p);
\tvec2 f = fract(p);
\tf = f * f * (3.0 - 2.0 * f);
\tfloat a = hash21(i);
\tfloat b = hash21(i + vec2(1.0, 0.0));
\tfloat c = hash21(i + vec2(0.0, 1.0));
\tfloat d = hash21(i + vec2(1.0, 1.0));
\treturn mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

void vertex() {
\tvec3 wp = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
\tfloat t = TIME * wave_speed;
\tfloat w1 = sin(wp.x * 0.22 + wp.z * 0.15 + t * 1.4);
\tfloat w2 = cos(wp.x * 0.13 - wp.z * 0.27 + t * 1.05);
\tfloat w3 = sin((wp.x - wp.z) * 0.42 + t * 2.1) * 0.35;
\tfloat h = (w1 * 0.52 + w2 * 0.36 + w3 * 0.12) * wave_amp;
\tVERTEX.y += h;
\tv_world_pos = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
\tv_crest = clamp((w1 + w2) * 0.35 + 0.5, 0.0, 1.0);
}

void fragment() {
\tfloat t = TIME * wave_speed;
\tvec2 p1 = v_world_pos.xz * 0.34 + vec2(t * 0.24, t * 0.17);
\tvec2 p2 = v_world_pos.xz * 0.78 - vec2(t * 0.19, -t * 0.28);
\tfloat n1 = noise2(p1);
\tfloat n2 = noise2(p2);
\tfloat nx = (noise2(p1 + vec2(0.18, 0.0)) - n1) + (noise2(p2 + vec2(0.14, 0.0)) - n2) * 0.7;
\tfloat nz = (noise2(p1 + vec2(0.0, 0.18)) - n1) + (noise2(p2 + vec2(0.0, 0.14)) - n2) * 0.7;
\tvec3 rip_n_world = normalize(vec3(-nx * 1.45, 1.0, -nz * 1.45));
\tvec3 rip_n_view = normalize(mat3(VIEW_MATRIX) * rip_n_world);
\tNORMAL = normalize(mix(NORMAL, rip_n_view, 0.55));

\tfloat dist_fade = clamp(length(v_world_pos.xz) / 140.0, 0.0, 1.0);
\tvec3 base_sea = mix(shallow_color, deep_color, smoothstep(0.05, 0.72, dist_fade * 0.75 + (1.0 - v_crest) * 0.35));
\tvec3 refl = mix(sky_reflect_color, sunset_reflect_color, sunset_blend);
\tfloat fresnel = pow(1.0 - clamp(dot(NORMAL, VIEW), 0.0, 1.0), 3.6);
\tvec3 sea = mix(base_sea, refl, clamp(fresnel * 0.78 + 0.08, 0.0, 0.86));

\tfloat foam_noise = noise2(v_world_pos.xz * 0.95 + vec2(t * 0.3, -t * 0.22));
\tfloat whitecap = smoothstep(0.76, 0.92, v_crest * 0.62 + foam_noise * 0.52);
\tsea = mix(sea, mix(vec3(0.95, 0.98, 1.0), vec3(1.0, 0.86, 0.76), sunset_blend), whitecap * 0.55);

\tfloat sun_len2 = dot(sun_dir, sun_dir);
\tvec3 sun_world = sun_len2 > 1e-8 ? sun_dir * inversesqrt(sun_len2) : normalize(vec3(-0.45, 0.55, -0.70));
\tvec3 ldir_view = normalize(mat3(VIEW_MATRIX) * sun_world);
\tvec3 h = ldir_view + VIEW;
\tvec3 half_v = h * inversesqrt(max(dot(h, h), 1e-8));
\tfloat glint = pow(max(dot(NORMAL, half_v), 0.0), 128.0) * smoothstep(0.45, 0.85, n2);
\tvec3 sun_col = mix(vec3(1.0, 0.96, 0.84), vec3(1.0, 0.68, 0.38), sunset_blend);

\tALBEDO = clamp(sea, 0.0, 1.0);
\tROUGHNESS = clamp(0.10 + whitecap * 0.35, 0.08, 0.55);
\tMETALLIC = 0.05;
\tSPECULAR = 0.65;
\tEMISSION = sun_col * glint * sparkle_strength;
}
`;

export const CINEMA_SKY_GDSHADER = `shader_type sky;

uniform vec3 day_zenith : source_color = vec3(0.18, 0.48, 0.84);
uniform vec3 day_horizon : source_color = vec3(0.74, 0.90, 0.98);
uniform vec3 sunset_zenith : source_color = vec3(0.18, 0.16, 0.38);
uniform vec3 sunset_horizon : source_color = vec3(0.98, 0.54, 0.32);
uniform vec3 sun_direction = vec3(-0.42, 0.42, -0.80);
uniform float sunset_blend : hint_range(0.0, 1.0) = 0.0;
uniform float cloud_coverage : hint_range(0.0, 1.0) = 0.46;

float hash21(vec2 p) {
\tp = fract(p * vec2(234.34, 435.345));
\tp += dot(p, p + 34.23);
\treturn fract(p.x * p.y);
}

float noise2(vec2 p) {
\tvec2 i = floor(p);
\tvec2 f = fract(p);
\tf = f * f * (3.0 - 2.0 * f);
\treturn mix(
\t\tmix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
\t\tmix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
\t\tf.y
\t);
}

float fbm(vec2 p) {
\tfloat v = 0.0;
\tfloat a = 0.52;
\tfor (int i = 0; i < 4; i++) {
\t\tv += a * noise2(p);
\t\tp = p * 2.04 + vec2(11.3, 7.1);
\t\ta *= 0.5;
\t}
\treturn v;
}

void sky() {
\tvec3 dir = normalize(EYEDIR);
\tfloat h = clamp(dir.y, 0.0, 1.0);
\tvec3 zen = mix(day_zenith, sunset_zenith, sunset_blend);
\tvec3 hor = mix(day_horizon, sunset_horizon, sunset_blend);
\tvec3 col = mix(hor, zen, pow(h, 0.55));

\tvec3 sdir = normalize(sun_direction);
\tfloat sdot = max(dot(dir, sdir), 0.0);
\tvec3 sun_col = mix(vec3(1.0, 0.96, 0.84), vec3(1.0, 0.68, 0.34), sunset_blend);
\tcol += sun_col * pow(sdot, 9.0) * (0.28 + 0.35 * sunset_blend);
\tcol += sun_col * smoothstep(0.9965, 0.9992, sdot) * 1.4;

\tif (dir.y > 0.03) {
\t\tvec2 cuv = dir.xz / (dir.y + 0.22) * 1.15 + vec2(TIME * 0.012, TIME * 0.005);
\t\tfloat c = fbm(cuv);
\t\tfloat mask = smoothstep(1.0 - cloud_coverage, 1.0 - cloud_coverage + 0.24, c) * smoothstep(0.03, 0.22, dir.y);
\t\tvec3 c_top = mix(vec3(0.99, 0.98, 0.96), vec3(1.0, 0.80, 0.62), sunset_blend);
\t\tvec3 c_bot = mix(vec3(0.68, 0.78, 0.90), vec3(0.56, 0.36, 0.48), sunset_blend);
\t\tvec3 c_col = mix(c_bot, c_top, smoothstep(0.45, 0.82, c + sdot * 0.25));
\t\tcol = mix(col, c_col, mask * 0.82);
\t}
\tCOLOR = col;
}
`;

export function getGodotCinemaShaderFiles() {
  return [
    { path: 'shaders/craft/ghibli_painterly.gdshader', content: GHIBLI_PAINTERLY_GDSHADER },
    { path: 'shaders/craft/cinema_water.gdshader', content: CINEMA_WATER_GDSHADER },
    { path: 'shaders/craft/cinema_sky.gdshader', content: CINEMA_SKY_GDSHADER },
  ];
}
