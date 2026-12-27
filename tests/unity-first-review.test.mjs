import test from 'node:test';
import assert from 'node:assert/strict';
import { verificationEvidencePaths } from '../lib/agentic/workflow/referenced-evidence.mjs';
import { collectSnapshot } from '../lib/agentic/workflow/snapshot-evidence.mjs';
import { buildPmPlanMessages } from '../lib/agentic/prompts/planning.mjs';
import { buildReviewSystemPrompt } from '../lib/agentic/prompts/review.mjs';

const assembly='Assets/Tests/PlayMode/BootstrapPlayMode.asmdef';
const settings='ProjectSettings/ProjectSettings.asset';
const build='ProjectSettings/EditorBuildSettings.asset';
const scene='Assets/Scenes/Entry.unity';
const entry='Assets/Tests/PlayMode/BootstrapPlayMode.cs';
const edit='Assets/Tests/EditMode/BootstrapEditMode.cs';
const files={
  'scripts/run-unity-tests.mjs':'verify()', 'Packages/manifest.json':'{}','ProjectSettings/ProjectVersion.txt':'m_EditorVersion: 6000.6.5f1',
  [settings]:'PlayerSettings:\n  apiKey: hidden\n  activeInputHandler: 1\n  secret: private\n',
  [build]:'  m_Scenes:\n  - enabled: 0\n    path: Assets/Disabled.unity\n  - enabled: 1\n    path: '+scene+'\n    guid: abc\n',
  [scene]:'--- !u!1 &1\nGameObject:\n  m_Name: MainCamera\n--- !u!4 &2\nTransform:\n  m_GameObject: {fileID: 1}\n  m_Father: {fileID: 0}\n',
  [entry]:'class BootstrapPlayMode { void LoadsEntryScene(){} }',[edit]:'class BootstrapEditMode { void HasBuildScene(){} }',
  [assembly]:'{"references":["Unity.InputSystem"]}', 'Assets/Tests/PlayMode/HANSERBatchInput.cs':'class HANSERBatchInput {}',
  'Assets/Other.unity':'unrelated', 'Assets/Disabled.unity':'disabled', 'Assets/Tests/Secrets.cs':'unrelated',
};
async function snapshot(source=files,requestedSources=[]) {
  const existingPaths=Object.keys(source);
  const verificationPaths=verificationEvidencePaths({existingPaths});
  const ctx={graph:{targetRepoPath:'repo',sourceCommit:'a'.repeat(40)},ac:new AbortController(),requestedSources,
    state:{repositoryProfile:{engine:'unity'},verificationPaths,unityAssetPaths:existingPaths.filter(p=>p.startsWith('Assets/'))}};
  const calls=[];
  const snapshot=await collectSnapshot(ctx,async({commit,include,maxFiles})=>{
    assert.equal(commit,ctx.graph.sourceCommit);
    const names=existingPaths.filter(include);
    calls.push(names);
    assert.ok(names.length<=maxFiles);
    return new Map(names.map(p=>[p,Buffer.from(source[p])]));
  });
  const data=JSON.parse(snapshot);
  return {paths:data.files.map(f=>f.path),data,calls};
}

test('first Unity design review includes actual enabled scene, input backend and starter assertions',async()=>{
  const {paths,data}=await snapshot();
  for (const name of [build,scene,settings,entry,edit,assembly,'Assets/Tests/PlayMode/HANSERBatchInput.cs']) assert.ok(paths.includes(name),name);
  assert.ok(!paths.includes('Assets/Disabled.unity') && !paths.includes('Assets/Other.unity'));
  assert.match(data.files.find(f=>f.path===settings).content,/activeInputHandler: 1/u);
  assert.doesNotMatch(JSON.stringify(data),/hidden|private|unrelated/u);
  assert.match(data.files.find(f=>f.path===entry).content,/LoadsEntryScene/u);
  assert.notEqual(data.evidenceHash,(await snapshot({...files,[scene]:files[scene].replace('MainCamera','Changed')})).data.evidenceHash);
});

test('auto discovery never loads an untracked path, external mount or path traversal from settings',async()=>{
  for (const value of ['../peer.unity','Assets/../../peer.unity','Assets/ExternalAssets/world.unity','Assets/not-tracked.unity']) {
    const input={...files,[build]:files[build].replace(scene,value)};
    if (!value.includes('not-tracked')) input[value]='disallowed';
    const {paths,data}=await snapshot(input);
    assert.ok(!paths.includes(value) && !paths.includes('Assets/Disabled.unity'));
    assert.doesNotMatch(JSON.stringify(data),/disallowed/u);
  }
});

test('explicit evidence takes priority, automatic disclosures stay bounded',async()=>{
  const requested=Array.from({length:8},(_,i)=>'Assets/Test'+i+'.cs');
  const {paths}=await snapshot({...files,...Object.fromEntries(requested.map(f=>[f,'test']))},requested);
  assert.deepEqual(paths.slice(0,8),requested);
  assert.ok(paths.length<=16);
});

test('short Unity planning and review do not add unrelated 3D features to a bounded request',()=>{
  const repositoryProfile={engine:'unity',productKind:'interactive_game',minimalPrototype:true};
  const messages=buildPmPlanMessages({repositoryProfile,requirements:'最小验证',spec:{title:'示例',requirements:[]},
    taskDifficulty:{difficulty:'simple'},compact:true,repository:{existingPaths:[assembly]}});
  const planning=messages[0].content;
  const review=buildReviewSystemPrompt(null,{repositoryProfile});
  assert.match(planning,/Assembly-CSharp/u);
  assert.match(planning,/PlayMode/u);
  for (const prompt of [planning,review]) {
    assert.doesNotMatch(prompt,/free-look camera|landmarks and combat feedback|点击建造|入门引导/u);
    assert.match(prompt,/scope|范围/u);
  }
});
