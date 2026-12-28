/**
 * Deterministic Craft & Aesthetic Quality Gate for Godot 4 projects.
 * Prevents lazy primitive-stacking (raw Cylinder/Cone/Sphere/Box figures) in 3D games
 * and verifies sculpted geometry, dedicated shaders, surface normal/AO detail,
 * soft-radial particle masks, and modular script organization.
 */

const CRAFT_KIT_PREFIX = 'scripts/craft/';
const CRAFT_SHADER_PREFIX = 'shaders/craft/';
const RE_3D_PROJECT = /\b(?:Node3D|MeshInstance3D|Camera3D|WorldEnvironment|CharacterBody3D|RigidBody3D)\b/u;
const RE_SCULPT_API = /\b(?:SdfSculpt\.(?:bake_mesh|lathe|crystal_cluster|ribbon_bolt)|SurfaceTool\.new|ArrayMesh\.new|MeshDataTool\.new)\b|\.glb\b/u;
const RE_RAW_PRIMITIVE = /\b(?:CylinderMesh|SphereMesh|CapsuleMesh|BoxMesh|PrismMesh)\.new\s*\(/gu;
const RE_SURFACE_CRAFT = /\b(?:TexBaker\.(?:stone_pbr_maps|wood_pbr_maps|roof_shingle_maps|rune_circle_tex|branch_crack_tex)|NORMAL_MAP|NoiseTexture2D|FastNoiseLite|Image\.create|COLOR\.r|COLOR\.g)\b/u;
const RE_PARTICLES = /\b(?:GPUParticles3D|CPUParticles3D|GPUParticles2D|CPUParticles2D)\b/u;
const RE_RADIAL_MASK = /smoothstep\s*\(|radial_particle_tex|length\s*\(\s*UV\s*-\s*vec2\s*\(\s*0\.5/u;
const RE_ACES = /TONE_MAPPER_ACES|tonemap_mode\s*=\s*3/u;

function isGameScript(file) {
  return /\.gd$/iu.test(file.path)
    && !file.path.startsWith(CRAFT_KIT_PREFIX)
    && !file.path.startsWith('tests/')
    && !file.path.startsWith('qa/');
}

function isActiveShader(file, hostCode) {
  if (!/\.gdshader$/iu.test(file.path)) return false;
  if (!file.path.startsWith(CRAFT_SHADER_PREFIX)) return true;
  return hostCode.includes(file.path);
}

function collectGodotMetrics(files) {
  const gameScripts = files.filter(isGameScript);
  const sceneFiles = files.filter(f => /\.tscn$/iu.test(f.path));
  const scriptCode = gameScripts.map(f => String(f.content || '')).join('\n');
  const hostCode = [...gameScripts, ...sceneFiles].map(f => String(f.content || '')).join('\n');
  const shaders = files.filter(f => isActiveShader(f, hostCode));
  const allCode = [...gameScripts, ...shaders, ...sceneFiles]
    .map(f => String(f.content || ''))
    .join('\n');
  const shaderCode = shaders.map(f => String(f.content || '')).join('\n');
  const rawPrimitiveMatches = scriptCode.match(RE_RAW_PRIMITIVE) || [];
  const maxScriptLines = gameScripts.reduce(
    (max, f) => Math.max(max, String(f.content || '').split(/\r?\n/u).length),
    0,
  );
  return {
    is3d: RE_3D_PROJECT.test(allCode),
    gameScriptCount: gameScripts.length,
    shaderCount: shaders.length,
    hasSculptedGeometry: RE_SCULPT_API.test(scriptCode) || files.some(f => /\.glb$/iu.test(f.path)),
    hasSurfaceCraft: RE_SURFACE_CRAFT.test(scriptCode) || RE_SURFACE_CRAFT.test(shaderCode),
    hasParticles: RE_PARTICLES.test(scriptCode),
    hasRadialParticleMask: RE_RADIAL_MASK.test(scriptCode) || RE_RADIAL_MASK.test(shaderCode),
    hasAcesTonemap: RE_ACES.test(allCode),
    rawPrimitiveCount: rawPrimitiveMatches.length,
    maxScriptLines,
  };
}

function collect3dAestheticIssues(metrics) {
  const issues = [];
  if (!metrics.hasSculptedGeometry) {
    issues.push(
      '3D 造型未达标：当前仅使用基础几何体拼接，请使用预置的 SdfSculpt.bake_mesh / SdfSculpt.lathe / SdfSculpt.crystal_cluster / SdfSculpt.ribbon_bolt 或 SurfaceTool/ArrayMesh 雕刻角色、敌人与关键地标，拒绝纯圆柱/圆锥/球体拼装。',
    );
  }
  if (metrics.shaderCount < 3) {
    issues.push(
      `3D 着色器分工不足（当前 ${metrics.shaderCount} 个，要求 >= 3 个）：请按材质职责拆分为独立 .gdshader（例如：潮湿石板/地面 PBR、读取顶点 COLOR.r(AO)/COLOR.g(曲率) 的雕塑材质、以及菲涅尔冰晶/雷电光效与大气天空）。`,
    );
  }
  if (!metrics.hasSurfaceCraft) {
    issues.push(
      '材质表面肌理缺失：请结合 TexBaker.stone_pbr_maps / rune_circle_tex / branch_crack_tex 生成法线与粗糙度贴图，并在雕塑着色器中读取烘焙顶点色 COLOR.r(AO) 与 COLOR.g(边缘曲率) 增强层次，禁止纯色塑料白模。',
    );
  }
  if (!metrics.hasAcesTonemap) {
    issues.push('缺少 ACES 色调映射（Environment.TONE_MAPPER_ACES）：请配置 ACES 色调映射与克制辉光阈值以防爆发帧过曝死白。');
  }
  if (metrics.gameScriptCount === 1 && metrics.maxScriptLines > 1800) {
    issues.push(
      `3D 逻辑过度塞入单文件（${metrics.maxScriptLines} 行）：请拆分为清晰模块（如 scripts/models.gd 雕塑建模、scripts/arena.gd 场景光照、scripts/vfx.gd 特效与 scripts/main.gd 主循环）。`,
    );
  }
  return issues;
}

export function auditGodotAesthetics(files = []) {
  const metrics = collectGodotMetrics(files);
  const issues = metrics.is3d ? collect3dAestheticIssues(metrics) : [];
  if (metrics.hasParticles && !metrics.hasRadialParticleMask) {
    issues.push(
      '粒子柔边护栏未通过：检测到粒子节点但未见径向柔边遮罩，请使用 TexBaker.radial_particle_tex() 或在粒子着色器中加入 ALPHA *= smoothstep(...)，严禁裸露不透明大方块粒子。',
    );
  }
  return {
    ok: issues.length === 0,
    is3d: metrics.is3d,
    issues,
    metrics,
  };
}
