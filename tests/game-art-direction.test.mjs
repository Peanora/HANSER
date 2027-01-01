import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildSpecMessages } from '../lib/agentic/prompts/spec.mjs';
import { deriveVisualAssetManifest, formatGeneratedAssetsPromptBlock, runArtAssetPipeline } from '../lib/agentic/workflow/art-asset-pipeline.mjs';
import { select3dCatalogEntries } from '../lib/agentic/workflow/asset-catalog-3d.mjs';
import { evaluateVisualPolishGate, formatVisualQaReviewBlock } from '../lib/agentic/workflow/visual-qa-loop.mjs';

const repositoryProfile = { engine: 'unity', productKind: 'interactive_game' };
const visualSystem = { direction: '水彩森林塔防', hierarchy: '先看路径转角', tokens: { palette: { target: '#A14B26' } },
  references: [{ source: 'Art/approved.png', learn: '斑驳纸纹' }], consistencyRules: ['硬边仅留给单位'] };
const spec = { presentationSpec: { profile: 'rich', visualSystem } };
const evidence = { screenshots: [{ path: 'shot.png' }], blockingIssues: [] };

for (const [requirements, wanted] of [
  ['Unity 2D 水彩森林塔防', /林地|林间/], ['Unity 3D 温馨手绘农场经营游戏', /田垄|耕地/],
  ['Unity 3D 老上海街区驾驶游戏', /石库门/], ['pixel art 2D tower defense', /路径/],
]) test('avoid unrelated neon assets and 3D packs for ' + requirements, () => {
  const options = { requirements, repositoryProfile };
  const items = deriveVisualAssetManifest(options);
  assert.match(JSON.stringify(items), wanted);
  assert.doesNotMatch(JSON.stringify(items), /neon|scifi|cyberpunk|通缉/i);
  assert.deepEqual(select3dCatalogEntries(options), []);
});

test('art guidance is game specific, with alternative concepts only for uncommitted styles', () => {
  const prompt = (requirements, profile) => buildSpecMessages({ requirements, repositoryProfile: profile })[0].content;
  assert.match(prompt('Unity 森林塔防游戏', repositoryProfile), /美术指导.*三种.*M1/s);
  const locked = prompt('Unity 2D 水彩森林塔防', repositoryProfile);
  assert.match(locked, /水彩/);
  assert.doesNotMatch(locked, /free-look camera|三种/);
  assert.doesNotMatch(prompt('一个后台管理网站', { productKind:'web_app' }), /美术指导/);
  assert.doesNotMatch(prompt('Unity 3D 游戏', { ...repositoryProfile, minimalPrototype:true }), /美术指导/);
});

test('review and polishing use the same hierarchy, palette and reference without imposing urban realism', () => {
  const review = formatVisualQaReviewBlock(evidence, repositoryProfile, spec.presentationSpec);
  for (const item of ['路径转角', '#A14B26', 'Art/approved.png', '斑驳纸纹', '同机位']) assert.ok(review.includes(item), item);
  const gate = evaluateVisualPolishGate(evidence, { polishConfig: { enabled:true, minPasses:2 }, presentationSpec:spec.presentationSpec });
  assert.match(gate.polishFeedback, /水彩森林/);
  assert.doesNotMatch(review + gate.polishFeedback, /街景|PBR 材质|建筑外墙|街灯/);
});

test('an explicit manifest retains its paths and creative direction through a provider outage', async t => {
  const worktreePath = await mkdtemp(path.join(os.tmpdir(), 'art-guide-'));
  t.after(() => rm(worktreePath, { recursive:true, force:true }));
  const inputs = [];
  const result = await runArtAssetPipeline({ repositoryProfile, requirements:'Unity 塔防', worktreePath,
    spec:{ ...spec, assetManifest:[{ id:'plant', path:'leaf.png', prompt:'一枚树叶' }] },
    llm:{ nativeAgent:true, async chat(input) { inputs.push(input); throw Error('offline'); } },
    modelFetchImpl:async () => { throw Error('unexpected download'); } });
  assert.equal(inputs.length, 1);
  assert.deepEqual(inputs[0].nativeTask.writePaths, ['Assets/Art/Generated/leaf.png']);
  const prompt = inputs[0].messages[1].content;
  for (const item of ['一枚树叶', '纸纹', '#A14B26', '水彩森林', '硬边仅留给单位']) assert.ok(prompt.includes(item), item);
  assert.equal(result.report.assets[0].source, 'skipped_procedural_fallback');
  assert.equal(result.models3d, null);
  const handoff = formatGeneratedAssetsPromptBlock(result, repositoryProfile);
  assert.match(handoff, /水彩森林/);
  assert.match(handoff, /未生成/);
  assert.doesNotMatch(handoff, /霓虹招牌|已就绪/);
});

test('the approved production brief survives normalization, alternate palettes never become worker instructions', async () => {
  const { normalizeSpec } = await import('../lib/agentic/planning/spec.mjs');
  const { workerExperience } = await import('../lib/agentic/workflow/worker-context.mjs');
  const { presentationReviewBrief } = await import('../lib/agentic/review/seats.mjs');
  const { spec:normalized } = normalizeSpec({ presentationSpec:{ profile:'rich', visualSystem:{
    ...visualSystem, tokens:{ ...visualSystem.tokens, concepts:[{ name:'弃选', brief:'未选构图', palette:['#DADADA'] }] },
  } } });
  const handoff = workerExperience(normalized, { tasks:[{ id:'art' }] });
  assert.ok(normalized.presentationSpec.visualSystem.tokens.concepts.length);
  assert.doesNotMatch(JSON.stringify(handoff), /未选构图/);
  const review = presentationReviewBrief({ spec:normalized, repositoryProfile });
  assert.match(review, /斑驳纸纹/);
  assert.doesNotMatch(review, /未选构图/);
});

test('spec assets drive production after normalization without treating paths as generation permissions', async () => {
  const { normalizeSpec } = await import('../lib/agentic/planning/spec.mjs');
  const assets = [{ id:'cone', sourceRef:'generate:icon', intendedUse:'松果种子', preserve:['保留三瓣轮廓'] },
    { id:'other', sourceRef:'Art/map.png', intendedUse:'已有地图' },
    { id:'../wrong', sourceRef:'generate:surface', intendedUse:'越界路径' }];
  const { spec:normalized } = normalizeSpec({ presentationSpec:{ profile:'rich', visualSystem, renderingAndAssetIdiom:{ assets } } });
  const items = deriveVisualAssetManifest({ repositoryProfile, requirements:'Unity 2D 塔防', spec:normalized });
  assert.deepEqual(items.map(a => a.path), ['Assets/Art/Generated/game_cone.png']);
  assert.match(items[0].prompt, /松果种子.*三瓣轮廓/);
});

test('a negative style instruction and a 2D game dimension prevent unwanted packs', () => {
  const requirements = '现代城市街区，不要霓虹，不要科幻';
  const options = { repositoryProfile:{ ...repositoryProfile, gameDimension:'2D' }, requirements };
  assert.deepEqual(select3dCatalogEntries(options), []);
  assert.doesNotMatch(JSON.stringify(deriveVisualAssetManifest(options)), /neon|scifi|cyberpunk/i);
});
