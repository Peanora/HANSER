import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { resolveProjectProfile } from '../lib/stacks/registry.mjs';
import { validateProjectFiles } from '../lib/runtime/project-files.mjs';
import { getGodotCraftKitFiles } from '../lib/runtime/godot-craft-kit.mjs';
import { auditGodotAesthetics } from '../lib/agentic/acceptance/godot-aesthetic-audit.mjs';
import { evaluateDesignEvidenceFeasibility } from '../lib/agentic/design-review.mjs';

describe('Godot 4 Opus-grade SDF craft kit and 3D aesthetic audit', () => {
  const godotProfile = resolveProjectProfile({ archetypeId: 'web-game', stackId: 'godot4-3d-game' });

  it('does not falsely demand a desktop browser channel for native Godot 4 NFRs in design_review', () => {
    const spec = {
      requirements: [{ id: 'REQ-001', title: '3D 魔法演武场' }],
      nonFunctionalRequirements: [{ id: 'NFR-003', category: 'usability', requirement: '点击施法与界面清晰不遮挡', testableClause: '1280x800 下点击施法正常' }],
    };
    const testPlan = {
      testMatrix: [
        { id: 'TM-001', reqId: 'REQ-001', viewport: 'api', title: '无头逻辑自测' },
        { id: 'TM-002', reqId: 'NFR-003', viewport: 'api', title: 'Godot 实机与无头交互检查' },
      ],
    };
    const res = evaluateDesignEvidenceFeasibility({ stackProfile: godotProfile, spec, testPlan });
    assert.equal(res.ok, true, `unexpected findings: ${JSON.stringify(res.findings)}`);
  });

  it('provides valid Godot craft kit files accepted by GODOT_GAME_FILE_POLICY', () => {
    const kit = getGodotCraftKitFiles();
    assert.equal(kit.length, 2);
    const validated = validateProjectFiles(kit, godotProfile.filePolicy);
    assert.equal(validated.length, 2);
    assert.match(validated[0].content, /class_name SdfSculpt/u);
    assert.match(validated[1].content, /class_name TexBaker/u);
  });

  it('rejects lazy primitive-stacking 3D Godot projects lacking SDF/ArrayMesh sculpting, shaders, and ACES', () => {
    const primitiveGame = [
      ...getGodotCraftKitFiles(),
      {
        path: 'scripts/main.gd',
        content: [
          'extends Node3D',
          'func _ready():',
          '  var m = MeshInstance3D.new()',
          '  m.mesh = CylinderMesh.new()',
          '  var h = SphereMesh.new()',
          '  var p = GPUParticles3D.new()',
        ].join('\n'),
      },
      { path: 'shaders/flat.gdshader', content: 'shader_type spatial; void fragment() { ALBEDO = vec3(0.5); }' },
    ];
    const res = auditGodotAesthetics(primitiveGame);
    assert.equal(res.is3d, true);
    assert.equal(res.ok, false);
    assert.ok(res.issues.some(i => i.includes('3D 造型未达标')));
    assert.ok(res.issues.some(i => i.includes('着色器分工不足')));
    assert.ok(res.issues.some(i => i.includes('材质表面肌理缺失')));
    assert.ok(res.issues.some(i => i.includes('ACES')));
    assert.ok(res.issues.some(i => i.includes('粒子柔边护栏')));
  });

  it('passes sculpted modular 3D Godot projects using SdfSculpt, TexBaker, vertex AO shaders, and ACES', () => {
    const craftedGame = [
      ...getGodotCraftKitFiles(),
      {
        path: 'scripts/models.gd',
        content: 'extends RefCounted\nstatic func hero(): return SdfSculpt.bake_mesh(func(p): return SdfSculpt.sphere(p, Vector3.ZERO, 0.5), Callable(), Vector3(-1,-1,-1), Vector3(1,1,1), 0.04)\nstatic func ice(): return SdfSculpt.crystal_cluster(RandomNumberGenerator.new())',
      },
      {
        path: 'scripts/arena.gd',
        content: 'extends Node3D\nfunc build():\n  var maps = TexBaker.stone_pbr_maps(256, 7)\n  var env = Environment.new()\n  env.tonemap_mode = Environment.TONE_MAPPER_ACES',
      },
      {
        path: 'scripts/main.gd',
        content: 'extends Node3D\nvar p := GPUParticles3D.new()\nvar tex := TexBaker.radial_particle_tex(64)',
      },
      { path: 'shaders/floor.gdshader', content: 'shader_type spatial; uniform sampler2D nrm; void fragment() { NORMAL_MAP = texture(nrm, UV).rgb; }' },
      { path: 'shaders/sculpt_bronze.gdshader', content: 'shader_type spatial; void fragment() { ALBEDO = mix(vec3(0.1), vec3(0.8), COLOR.g) * COLOR.r; }' },
      { path: 'shaders/crystal_vfx.gdshader', content: 'shader_type spatial; void fragment() { ALPHA *= smoothstep(0.5, 0.1, length(UV - vec2(0.5))); }' },
    ];
    const res = auditGodotAesthetics(craftedGame);
    assert.equal(res.is3d, true);
    assert.equal(res.ok, true, `unexpected issues: ${res.issues.join(' | ')}`);
  });

  it('allows clean 2D Godot projects without false-positive 3D sculpting errors', () => {
    const game2d = [
      ...getGodotCraftKitFiles(),
      { path: 'scripts/main.gd', content: 'extends Node2D\nfunc _ready(): pass' },
      { path: 'shaders/sky.gdshader', content: 'shader_type canvas_item; void fragment() { COLOR = vec4(0.2, 0.3, 0.5, 1.0); }' },
    ];
    const res = auditGodotAesthetics(game2d);
    assert.equal(res.is3d, false);
    assert.equal(res.ok, true);
  });
});
