import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareArtAssetsWorktree } from '../lib/agentic/workflow/auto-milestone.mjs';
import { shouldGenerateVisualAssets } from '../lib/agentic/workflow/art-asset-pipeline.mjs';
import { select3dCatalogEntries } from '../lib/agentic/workflow/asset-catalog-3d.mjs';
import { createHash } from 'node:crypto';
import { captureRequirements } from '../lib/agentic/spec/intake.mjs';
import * as preparation from '../lib/agentic/workflow/repository-profile.mjs';

const requirements='用 Unity 制作最小可玩原型，只有平台和简单人形，按空格跳跃。不要其他内容。';
const repositoryProfile={engine:'unity',productKind:'interactive_game',minimalPrototype:true};

test('minimal prototype never requests image models, a 3D catalog, auxiliary packages or an art checkpoint',async()=>{
  const state={repositoryProfile,spec:{}};
  const ctx={state,graph:{targetRepoPath:'unused'},requirements,resolveLlm:()=>assert.fail('asset provider must not run')};
  const extended=requirements+'\n测试规则中举例：长流程如载具和街区使用汇总断言。';
  assert.equal(shouldGenerateVisualAssets({requirements,repositoryProfile}),false);
  assert.deepEqual(select3dCatalogEntries({requirements:extended,repositoryProfile}),[]);
  const result=await prepareArtAssetsWorktree(ctx,{requirements:extended},null);
  assert.deepEqual(result,{worktree:null,startPoint:null,assetPromptBlock:''});
  assert.equal(state.artAssets,undefined);
});

test('explicit asset requests retain catalogs and short unrelated English terms cannot select a vehicle pack',()=>{
  const profile={engine:'unity',productKind:'interactive_game'};
  assert.ok(select3dCatalogEntries({requirements:'开放世界，城市载具',repositoryProfile:profile}).length);
  assert.ok(select3dCatalogEntries({requirements:'3D tower defense game',repositoryProfile:profile}).length);
  assert.deepEqual(select3dCatalogEntries({requirements:'Press Space to jump. Card with velocity and capacity.',repositoryProfile:profile}),[]);
});

test('source specification is derived only from intact, verified, unedited scope',()=>{
  const meeting=captureRequirements(requirements,{preserveSourceTitles:true});
  const state={repositoryProfile,meeting};
  const raw=preparation.prototypeSpecification(state,requirements);
  assert.equal(raw.requirements[0].description,requirements);
  assert.equal(raw.requirements[0].prdId,meeting.prd.inScope[0].id);
  assert.equal(raw.requirements[0].sourceQuote,requirements);
  assert.equal(meeting.baseline.sourceHash,createHash('sha256').update(requirements).digest('hex'));
  assert.equal(preparation.prototypeSpecification(state,'a different request'),null);
  assert.equal(preparation.prototypeSpecification({...state,repositoryProfile:{engine:'unity'}},requirements),null);
  meeting.prd.inScope[0].evidenceVerified=false;
  assert.equal(preparation.prototypeSpecification(state,requirements),null);
});
