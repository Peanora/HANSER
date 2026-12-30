import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { resolveProjectProfile } from '../lib/stacks/registry.mjs';
import { inferAppProfile } from '../lib/stacks/infer-profile.mjs';
import { validateProjectFiles } from '../lib/runtime/project-files.mjs';
import { captureGodotVisualShots } from '../lib/runtime/blender-godot.mjs';
import { getGodotCraftKitFiles } from '../lib/runtime/godot-craft-kit.mjs';
import { inspectLocalGitRepo } from '../lib/runtime/git-worktree.mjs';
import { auditGodotAesthetics } from '../lib/agentic/acceptance/godot-aesthetic-audit.mjs';
import { evaluateDesignEvidenceFeasibility } from '../lib/agentic/design-review.mjs';
import { parseModelPlanCandidate } from '../lib/agentic/planning/model-plan.mjs';
import { buildRepositoryProfile } from '../lib/agentic/workflow/repository-profile.mjs';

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
    assert.equal(kit.length, 5);
    const validated = validateProjectFiles(kit, godotProfile.filePolicy);
    assert.equal(validated.length, 5);
    assert.match(validated[0].content, /class_name SdfSculpt/u);
    assert.match(validated[1].content, /class_name TexBaker/u);
    assert.ok(validated.some(f => f.path === 'shaders/craft/ghibli_painterly.gdshader'));
    assert.ok(validated.some(f => f.path === 'shaders/craft/cinema_water.gdshader'));
    assert.ok(validated.some(f => f.path === 'shaders/craft/cinema_sky.gdshader'));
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

  it('auto-infers godot4-3d-game for Godot 4 prompts, allows visual-qa shots, and allows 14-file single-dev Godot plans', () => {
    const inferred = inferAppProfile('《晴空小帆船》：帮我用 Godot 4 纯代码做一个 3D 海洋帆船游戏');
    assert.equal(inferred?.archetypeId, 'web-game');
    assert.equal(inferred?.stackId, 'godot4-3d-game');

    assert.match(godotProfile.stack.promptContract, /msaa_3d = 2/u);
    assert.match(godotProfile.stack.promptContract, /ssao_enabled = true/u);
    assert.match(godotProfile.stack.promptContract, /NEVER launch non-headless GUI `godot --script res:\/\/tests\/shot_probe\.gd`/u);
    assert.doesNotMatch(godotProfile.stack.promptContract, /60-FPS Mac\/Laptop/u);
    assert.doesNotMatch(godotProfile.stack.promptContract, /msaa_3d = 1/u);
    const validatedShot = validateProjectFiles(
      [{ path: 'visual-qa/01_overview.png', content: 'png-placeholder' }],
      godotProfile.filePolicy,
    );
    assert.equal(validatedShot.length, 1);

    const spec = {
      requirements: [{ id: 'REQ-001', title: '3D 帆船航行与海水着色器' }],
    };
    const planJson = JSON.stringify({
      executionMode: 'single_dev',
      tasks: [{
        id: 'TASK-001',
        title: '完整交付 3D 晴空小帆船',
        description: '编写主场景、脚本、5 套着色器与测试',
        requirementIds: ['REQ-001'],
        dependsOn: [],
        writePaths: [
          'project.godot', 'scenes/Main.tscn',
          'scripts/models.gd', 'scripts/arena.gd', 'scripts/vfx.gd', 'scripts/main.gd',
          'shaders/ocean_water.gdshader', 'shaders/boat_wake.gdshader', 'shaders/sail_cloth.gdshader',
          'shaders/sky_ghibli.gdshader', 'shaders/sculpt_craft.gdshader',
          'tests/bot_playtest.gd', 'tests/shot_probe.gd', '交付说明.md',
        ],
      }],
    });
    const parsed = parseModelPlanCandidate(planJson, spec, null, godotProfile, null);
    assert.ok(parsed, 'expected single-dev 14-file Godot 3D plan to parse');
    assert.equal(parsed.structure.maxWritePathsPerTask, 24);
    assert.equal(parsed.structure.oversizedTaskIds.length, 0);
    assert.ok(!godotProfile.verificationEngines.includes('browser'), 'native Godot 4 must not advertise browser E2E engine');
  });
});

describe('Godot 4 visual QA shot probe defaults', () => {
  it('defaults captureGodotVisualShots timeout to 45_000 ms', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'hanser-godot-shot-timeout-'));
    const savedEnv = { CI: process.env.CI, GITHUB_ACTIONS: process.env.GITHUB_ACTIONS, DISPLAY: process.env.DISPLAY };
    let capturedTimeout = null;
    try {
      await fs.mkdir(path.join(tmpDir, 'tests'), { recursive: true });
      await fs.writeFile(path.join(tmpDir, 'tests', 'shot_probe.gd'), 'extends SceneTree\n', 'utf8');
      delete process.env.CI;
      delete process.env.GITHUB_ACTIONS;
      process.env.DISPLAY = ':99';
      const res = await captureGodotVisualShots({
        projectDir: tmpDir,
        godotPath: '/fake/godot',
        exec: async (_bin, _args, opts) => {
          capturedTimeout = opts?.timeout ?? null;
          return { stdout: 'ok', stderr: '' };
        },
      });
      assert.equal(res.ran, true);
      assert.equal(res.ok, true);
      assert.equal(capturedTimeout, 45_000);
    } finally {
      for (const [key, val] of Object.entries(savedEnv)) {
        if (val === undefined) delete process.env[key];
        else process.env[key] = val;
      }
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('Godot 4 brownfield incremental repository detection', () => {
  it('detects existing local Godot 4 Git repositories for brownfield incremental development', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'hanser-godot-bf-'));
    try {
      await fs.mkdir(path.join(tmpDir, 'tests'), { recursive: true });
      await fs.writeFile(path.join(tmpDir, 'project.godot'), 'config_version=5\n', 'utf8');
      await fs.writeFile(path.join(tmpDir, 'tests', 'bot_playtest.gd'), 'extends SceneTree\n', 'utf8');
      await fs.writeFile(path.join(tmpDir, 'tests', 'shot_probe.gd'), 'extends SceneTree\n', 'utf8');
      execFileSync('git', ['init', '-b', 'main'], { cwd: tmpDir, stdio: 'ignore' });
      execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: tmpDir, stdio: 'ignore' });
      execFileSync('git', ['config', 'user.name', 'Test'], { cwd: tmpDir, stdio: 'ignore' });
      execFileSync('git', ['add', '.'], { cwd: tmpDir, stdio: 'ignore' });
      execFileSync('git', ['commit', '-m', 'init godot'], { cwd: tmpDir, stdio: 'ignore' });

      const inspection = await inspectLocalGitRepo({ repoPath: tmpDir });
      assert.equal(inspection.techStack, 'godot');
      assert.equal(inspection.testCommands[0]?.source, 'project.godot');
      assert.match(inspection.testCommands[0]?.command || '', /godot --headless --script res:\/\/tests\/bot_playtest\.gd/u);

      const repoProfile = buildRepositoryProfile({
        existingPaths: inspection.existingPaths,
        requirements: '在现有晴空小帆船里增加海鸥盘旋和暴风雨天气',
        techStack: inspection.techStack,
        testCommands: inspection.testCommands,
      });
      assert.equal(repoProfile.engine, 'godot');
      assert.equal(repoProfile.verificationCapabilities.testCommands, true);
      assert.equal(repoProfile.verificationCapabilities.graphicsCapture, true);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
