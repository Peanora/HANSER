import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { withReadOnlyCopy } from '../../../desktop/cli/native-workspace.mjs';
import { synthesizeProceduralPng } from '../../../lib/runtime/binary-assets.mjs';
import { normalizeProjectManifest } from '../../../lib/runtime/project-manifest.mjs';
import { applyUnityArtDirectorReview } from '../../../lib/agentic/workflow/brownfield-nodes/visual-review.mjs';
import {
  buildUnityArtDirectorMessages,
  normalizeArtDirectorReport,
  runUnityArtDirectorReview,
  shouldRunUnityArtDirector,
} from '../../../lib/agentic/workflow/unity-art-director.mjs';

const HEAD = 'a'.repeat(40);

function makeVisualEvidence(paths = ['visual-qa/mars_day.png', 'visual-qa/mars_night.png']) {
  return {
    ok: true,
    blockingIssues: [],
    screenshots: paths.map(p => ({
      path: p,
      width: 1280,
      height: 720,
      meanLuma: 78.4,
      lumaStdDev: 42.1,
      crushedBlackRatio: 0.08,
      clippedWhiteRatio: 0.01,
      hyperSatRatio: 0.02,
      valid: true,
      isBlankOrUniform: false,
    })),
  };
}

test('shouldRunUnityArtDirector activates only for non-minimal Unity projects with visual screenshots and art/polish config', () => {
  const visualEvidence = makeVisualEvidence();
  const baseCtx = {
    resolveArtDirector: () => ({ chat: async () => ({ content: '{}' }) }),
    state: {
      repositoryProfile: { engine: 'unity', minimalPrototype: false },
      onboarding: { manifest: { visualPolish: { enabled: true } } },
    },
  };
  assert.equal(shouldRunUnityArtDirector(baseCtx, { stage: 'review', visualEvidence }), true);
  assert.equal(shouldRunUnityArtDirector(baseCtx, { stage: 'milestone', visualEvidence }), true);

  assert.equal(shouldRunUnityArtDirector({
    ...baseCtx,
    state: { ...baseCtx.state, repositoryProfile: { engine: 'unity', minimalPrototype: true } },
  }, { stage: 'review', visualEvidence }), false);

  assert.equal(shouldRunUnityArtDirector({
    ...baseCtx,
    state: { ...baseCtx.state, onboarding: { manifest: { artDirector: { enabled: false }, visualPolish: { enabled: true } } } },
  }, { stage: 'review', visualEvidence }), false);

  assert.equal(shouldRunUnityArtDirector({
    ...baseCtx,
    state: { ...baseCtx.state, onboarding: { manifest: {} } },
  }, { stage: 'review', visualEvidence }), false);
});

test('normalizeArtDirectorReport computes weighted scores and enforces threshold and blocking defects', () => {
  const passed = normalizeArtDirectorReport({
    verdict: 'pass',
    inspectedScreenshots: ['visual-qa/mars_day.png', 'visual-qa/nonexistent.png'],
    dimensions: {
      lighting_atmosphere: 8.5,
      asset_scale_grounding: 8.0,
      materials_pbr: 8.0,
      world_composition_depth: 7.5,
      hud_typography_clarity: 8.0,
    },
    summary: '火星昼夜光照与 70m 深空天线地标构图清晰。',
    blockingDefects: [],
    advisories: ['可轻微增加漫游车尾尘颗粒对比度'],
  }, { availableScreenshots: ['visual-qa/mars_day.png', 'visual-qa/mars_night.png'], minScore: 7.0 });
  assert.equal(passed.verdict, 'pass');
  assert.equal(passed.overallScore, 8.1);
  assert.deepEqual(passed.inspectedScreenshots, ['visual-qa/mars_day.png']);

  const failedByScore = normalizeArtDirectorReport({
    verdict: 'pass',
    inspectedScreenshots: ['visual-qa/mars_day.png'],
    dimensions: {
      lighting_atmosphere: 5.0,
      asset_scale_grounding: 5.5,
      materials_pbr: 6.0,
      world_composition_depth: 6.0,
      hud_typography_clarity: 6.5,
    },
    summary: '整体偏灰且悬崖浮空。',
    blockingDefects: [],
  }, { availableScreenshots: ['visual-qa/mars_day.png'], minScore: 7.0 });
  assert.equal(failedByScore.verdict, 'fail');
  assert.ok(failedByScore.overallScore < 7.0);
});

test('applyUnityArtDirectorReview blocks review on real visual defects and caps rework after maxRounds', async () => {
  const artifacts = [];
  const logs = [];
  const ctx = {
    requirements: '2km 火星峡谷写实开放世界',
    ac: new AbortController(),
    receipts: [],
    tracer: {
      log: (...args) => logs.push(args),
      registerArtifact: a => artifacts.push(a),
    },
    state: {
      repositoryProfile: { engine: 'unity', minimalPrototype: false },
      onboarding: { manifest: { artDirector: { enabled: true, minScore: 7.5, maxRounds: 1 } } },
      brownfield: { worktreePath: 'E:/repo', headCommitSha: HEAD, diff: { changedFiles: ['Assets/Scripts/MarsLighting.cs'] } },
    },
    resolveArtDirector: (_head, _repoPath, shotPaths) => {
      assert.deepEqual(shotPaths, ['visual-qa/mars_day.png', 'visual-qa/mars_night.png']);
      return {
        chat: async ({ messages }) => {
          assert.match(messages[0].content, /read_file/u);
          return {
            content: JSON.stringify({
              verdict: 'fail',
              inspectedScreenshots: ['visual-qa/mars_day.png'],
              dimensions: {
                lighting_atmosphere: 5.5,
                asset_scale_grounding: 5.0,
                materials_pbr: 6.0,
                world_composition_depth: 6.5,
                hud_typography_clarity: 7.0,
              },
              summary: '火星居住舱底部存在明显浮空与太阳曝光过灰。',
              blockingDefects: [{
                title: '居住舱悬空未贴地',
                screenshot: 'visual-qa/mars_day.png',
                region: '中景右侧',
                targetFile: 'Assets/Scripts/OutpostPlacer.cs',
                symptom: 'NASA Habitat Dome 底座悬空约 0.8m 且缺少基座阴影',
                fixDirective: '按 Terrain.SampleHeight 对齐基座底部并下沉 0.15m 后同机位复拍',
              }],
              advisories: [],
            }),
            receipt: { purpose: 'unity_art_director_review', inputTokens: 1000, outputTokens: 200 },
          };
        },
      };
    },
  };

  const reviewOut1 = { verdict: 'pass', routing: 'accepted', openBlockingIssues: 0, blockingCodeDefects: [], reportMarkdown: '# Code Review' };
  const report1 = await applyUnityArtDirectorReview(ctx, reviewOut1, makeVisualEvidence(), ctx.state.brownfield, HEAD);
  assert.equal(report1.verdict, 'fail');
  assert.equal(reviewOut1.verdict, 'fail');
  assert.equal(reviewOut1.routing, 'rework_code');
  assert.equal(reviewOut1.openBlockingIssues, 1);
  assert.equal(reviewOut1.blockingCodeDefects[0].category, 'visual_art_director');
  assert.equal(reviewOut1.blockingCodeDefects[0].target, 'Assets/Scripts/OutpostPlacer.cs');
  assert.match(reviewOut1.reportMarkdown, /美术总监多模态实机审查报告/u);
  assert.equal(artifacts.length, 1);
  assert.equal(ctx.receipts.length, 1);

  // Second consecutive failure hits maxRounds=1 -> converts to advisory and allows pass so pipeline never loops forever.
  const reviewOut2 = { verdict: 'pass', routing: 'accepted', openBlockingIssues: 0, blockingCodeDefects: [], reportMarkdown: '# Code Review 2' };
  const report2 = await applyUnityArtDirectorReview(ctx, reviewOut2, makeVisualEvidence(), ctx.state.brownfield, HEAD);
  assert.equal(report2.verdict, 'pass');
  assert.equal(report2.budgetCapped, true);
  assert.equal(reviewOut2.verdict, 'pass');
  assert.equal(reviewOut2.openBlockingIssues, 0);
  assert.ok(report2.advisories.some(a => a.includes('已达美术返工上限转建议')));
});

test('buildUnityArtDirectorMessages adapts guidance for early milestone vs final review', () => {
  const m1 = buildUnityArtDirectorMessages({ stage: 'milestone', milestoneId: 'M1', visualEvidence: makeVisualEvidence(), minScore: 6.0 });
  assert.match(m1[0].content, /早期里程碑（M1）/u);
  assert.match(m1[0].content, /view_image/u);
  const fin = buildUnityArtDirectorMessages({ stage: 'review', visualEvidence: makeVisualEvidence(), minScore: 7.5 });
  assert.match(fin[0].content, /交付前终审美术验收/u);
});

test('withReadOnlyCopy prioritizes explicit visualQaPaths and newest PNGs up to 12 files', async t => {
  const repo = await mkdtemp(path.join(os.tmpdir(), 'hanser-visual-overlay-'));
  t.after(() => rm(repo, { recursive: true, force: true, maxRetries: 4 }));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=t@local.invalid', ...args], {
    cwd: repo,
    encoding: 'utf8',
    windowsHide: true,
  }).trim();
  git('init', '-q');
  await writeFile(path.join(repo, 'README.md'), 'mars');
  git('add', '.');
  git('commit', '-qm', 'init');
  const commit = git('rev-parse', 'HEAD');

  const qaDir = path.join(repo, 'visual-qa');
  await mkdir(qaDir, { recursive: true });
  const png = synthesizeProceduralPng({ width: 16, height: 16, kind: 'hud_icon' });
  const baseTime = Date.now() / 1000 - 100;
  for (let i = 0; i < 15; i += 1) {
    const file = path.join(qaDir, `shot_${String(i).padStart(2, '0')}.png`);
    await writeFile(file, png);
    await utimes(file, baseTime + i, baseTime + i);
  }

  let overlaid = [];
  await withReadOnlyCopy({ repoPath: repo, commit, visualQaPaths: ['visual-qa/shot_00.png'] }, undefined, async (_cwd, files) => {
    overlaid = [...files.keys()].filter(k => k.startsWith('visual-qa/'));
  });
  assert.equal(overlaid.length, 12);
  assert.ok(overlaid.includes('visual-qa/shot_00.png'), 'explicit priority screenshot must be included');
  assert.ok(overlaid.includes('visual-qa/shot_14.png'), 'newest screenshot must be included');
  assert.ok(!overlaid.includes('visual-qa/shot_01.png'), 'oldest non-priority screenshots should be dropped when > 12');
});

test('runUnityArtDirectorReview degrades gracefully without crashing on LLM failure', async () => {
  const ctx = {
    ac: new AbortController(),
    tracer: { log() {} },
    state: {
      repositoryProfile: { engine: 'unity', minimalPrototype: false },
      onboarding: { manifest: { artDirector: { enabled: true } } },
    },
    resolveArtDirector: () => ({
      chat: async () => { throw new Error('temporary network hiccup'); },
    }),
  };
  const res = await runUnityArtDirectorReview(ctx, { stage: 'review', visualEvidence: makeVisualEvidence() });
  assert.equal(res.status, 'error');
  assert.equal(res.verdict, 'pass');
});

test('normalizeProjectManifest preserves explicit artDirector configuration', () => {
  const withoutArt = normalizeProjectManifest({ name: 'plain' });
  assert.equal('artDirector' in withoutArt, false);

  const withArt = normalizeProjectManifest({
    name: 'RedHorizon',
    artDirector: {
      enabled: true,
      milestoneCheck: true,
      minScore: 7.2,
      minMilestoneScore: 6.2,
      maxRounds: 2,
      maxMilestoneRounds: 1,
      targetStyle: 'photorealistic Mars open-world (Unity 6 URP)',
    },
  });
  assert.deepEqual(withArt.artDirector, {
    enabled: true,
    milestoneCheck: true,
    minScore: 7.2,
    minMilestoneScore: 6.2,
    maxRounds: 2,
    maxMilestoneRounds: 1,
    targetStyle: 'photorealistic Mars open-world (Unity 6 URP)',
  });
});
