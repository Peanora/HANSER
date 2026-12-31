import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createApp } from '../server.mjs';
import { mkdir, mkdtemp, readFile, readdir, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { captureRequirements } from '../lib/agentic/spec/intake.mjs';
import { recordUnityBaseline } from '../lib/runtime/unity-baseline.mjs';
import * as preparation from '../lib/agentic/workflow/repository-profile.mjs';
import { createUnityQuickCheckBridge } from '../lib/runtime/unity-quick-check.mjs';
import * as library from '../lib/runtime/unity-library-cache.mjs';
import * as ledger from '../lib/agentic/workflow/task-ledger.mjs';
import { writeUnityTests } from '../lib/runtime/unity-bootstrap.mjs';

const goal='用 Unity 3D 做最小可玩验证。只有一个 2×2 米的水平平台和一个人，W、S、A、D 分别前、后、左、右移动，空格跳跃。人物用简单人形即可。除此以外不要做任何功能或内容。';
const existingPaths=['ProjectSettings/ProjectVersion.txt','Assets/Scenes/SampleScene.unity',
  'Assets/Tests/PlayMode/BootstrapPlayMode.cs','Assets/Tests/EditMode/BootstrapEditMode.cs'];
const repoProfile=preparation.buildRepositoryProfile({requirements:goal,existingPaths});

test('the 3D prototype template checks opening Play before a test forces scene reload',async t=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'prototype-entry-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const script=path.join(root,'Assets/Tests/EditMode/HANSEREditorEntry.cs');
  await writeUnityTests(root,{});
  await assert.rejects(readFile(script),{code:'ENOENT'});
  await writeUnityTests(root,{},{prototype3d:true});
  const source=(await readFile(script,'utf8')).replace(/\/\/[^\n]*/gu,'');
  assert.match(source,/new EnterPlayMode/u);
  assert.match(source,/SceneManager\.LoadSceneAsync\(0\)/u);
  assert.ok(source.indexOf('new EnterPlayMode') < source.indexOf('SceneManager.LoadSceneAsync'));
  assert.match(source,/new ExitPlayMode/u);
  assert.match(source,/Assert\.IsFalse\(!direct && reloaded/u);
  assert.match(source,/Universal Render Pipeline\/Lit/u);
  assert.match(source,/Assets\/Resources\/MinimalSurface\.mat/u);
});

test('standard controller plans the verified request first and schedules independent design review',async t=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'prototype-flow-')),repo=path.join(root,'repo');
  let app;
  t.after(async()=>{
    await app?.close();
    await rm(root,{recursive:true,force:true,maxRetries:4});
  });
  const files=[...existingPaths,'Packages/manifest.json','ProjectSettings/EditorBuildSettings.asset','Assets/Resources/MinimalSurface.mat'];
  for (const file of files) {
    await mkdir(path.dirname(path.join(repo,file)),{recursive:true});
    await writeFile(path.join(repo,file),file.endsWith('.json') ? '{}' : 'fixture\n');
  }
  const git=(...args)=>execFileSync('git',args,{cwd:repo,encoding:'utf8',windowsHide:true}).trim();
  git('init','-q','-b','main');
  git('-c','core.autocrlf=false','add','-A');
  git('-c','user.name=fixture','-c','user.email=test@localhost','commit','--no-gpg-sign','-qm','Template');
  const sourceCommit=git('rev-parse','HEAD');
  const calls=[];
  let planInput;
  const chat=async ({purpose,messages})=>{
    calls.push(purpose);
    if (!planInput) planInput=JSON.stringify(messages);
    throw Error('Stop at first offline request');
  };
  app=await createApp({dataDir:path.join(root,'data'),loadEnv:false,teamEnabled:false,desktopToken:'test',
    desktopWorkflowModels:()=>({resolve:role=>({nativeAgent:role==='coding',model:'offline',chat})})});
  const project=await app.store.create({name:'Prototype',source:{content:goal}});
  await recordUnityBaseline(app.store.directory,repo,sourceCommit,repo);
  const run=await app.workflowEngine.startBrownfieldRun(project.id,{
    targetRepoPath:repo,sourceCommit,workflowTemplate:'standard',requirePrdApproval:false,awaitCompletion:true,
    modelSelection:{executor:'native',model:'offline',targetId:'codex-local'},repairLimits:{maxModelCalls:1}});
  assert.deepEqual(calls,['pm_task_plan','director_next'],JSON.stringify(run.automaticDelivery?.error));
  assert.match(planInput,/AfterSceneLoad/u);
  assert.match(planInput,/Physics\.SyncTransforms/u);
  assert.match(planInput,/Renderer\.sharedMaterial/u);
  const state=run.brownfieldState;
  assert.equal(state.spec.summary,goal);
  assert.equal(state.meeting.mode,'source');
  assert.ok(state.preparationPolicy.requiredStages.includes('design_review'));
  assert.equal(run.nodeTraces.spec.status,'passed');
  assert.notEqual(run.status,'completed');
});

test('one prototype repair uses the integrated suites only when all prior failures are tracked by name',()=>{
  const head='c'.repeat(40);
  const test={command:'node scripts/run-unity-tests.mjs',ok:false,commitSha:head,cleanTestFailure:true,actualExecuted:true,
    isolatedWorkspace:true,stderr:'- FAIL Scene.Size(1): wrong width\n- FAIL Scene.Height: wrong height',
    stdout:'[unity-tests] EditMode total=2 passed=2 failed=0 skipped=0\n[unity-tests] PlayMode total=3 passed=1 failed=2 skipped=0'};
  const profile={engine:'unity',minimalPrototype:true};
  const card={baseCommit:head,repairCard:true,caseNames:['Scene.Size(1)','Scene.Height']};
  const check=(change={},cards=[card],repositoryProfile=profile)=>ledger.useIntegratedRepairTests({
    repositoryProfile,brownfield:{headCommitSha:head,testResult:{...test,...change}},
  },cards);
  assert.equal(check(),true);
  assert.equal(check({},[card],{engine:'unity'}),false);
  assert.equal(check({},[]),false);
  assert.equal(check({},[card,card]),false);
  assert.equal(check({},[{...card,caseNames:['Scene.Size(2)','Scene.Height']}]),false);
  assert.equal(check({},[{...card,caseNames:['Scene.Size(1)']}]),false);
  for (const change of [{commitSha:'d'.repeat(40)},{actualExecuted:false},{cleanTestFailure:false},
    {isolatedWorkspace:false},{command:'other'},{stderr:''},{stdout:test.stdout.replace('failed=2','failed=3')}])
    assert.equal(check(change),false);
});

test('cold prototype diagnostic can use only compatible package references from the pristine import',async t=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'prototype-refs-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const seed=path.join(dir,'seed'), repo=path.join(dir,'repo'), project=path.join(dir,'candidate');
  const files=['ProjectSettings/ProjectVersion.txt','Packages/manifest.json','Packages/packages-lock.json'];
  for (const root of [seed,project]) for (const file of files) {
    await mkdir(path.dirname(path.join(root,file)),{recursive:true});
    await writeFile(path.join(root,file),file);
  }
  const source=path.join(seed,'Library','ScriptAssemblies');
  await mkdir(source,{recursive:true});
  for (const name of ['Unity.InputSystem.dll','Assembly-CSharp.dll','MyGame.dll','Unity.Foo.ref.dll'])
    await writeFile(path.join(source,name),'stub');
  await library.saveBootstrapReferences(seed,repo,dir);
  const refs=await library.bootstrapReferences(project,repo);
  assert.deepEqual(await readdir(refs),['ReferenceAssemblies']);
  assert.deepEqual(await readdir(path.join(refs,'ReferenceAssemblies')),['Unity.InputSystem.dll']);
  assert.equal(await library.bootstrapReferences(project,seed),null);
  for (const file of files) {
    await writeFile(path.join(project,file),'changed');
    assert.equal(await library.bootstrapReferences(project,repo),null);
    await writeFile(path.join(project,file),file);
  }
  let received;
  const bridge=createUnityQuickCheckBridge({cwd:project,repoPath:repo,compileOnly:true,
    runCompile:async opts=>{received=opts.bootstrapRefs;assert.equal(opts.includePredefined,true);return {ok:true,checkedAssemblies:3};}});
  assert.equal((await bridge.invoke({mode:'compile'})).checkedAssemblies,3);
  assert.equal(received,refs);
});

test('bounded original requirement retains the complete exclusion in the source audit',()=>{
  const meeting=captureRequirements(goal,{preserveSourceTitles:true});
  assert.equal(meeting.prd.inScope[0].requirement,goal);
  assert.equal(meeting.prd.inScope[0].evidenceVerified,true);
  assert.equal(meeting.evidenceAudit.unverifiedItems,0);
  assert.equal(meeting.receipts.length,0);
});

test('only explicit small work on a pristine managed template gets direct scope',async t=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'prototype-scope-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const root=await mkdtemp(path.join(dir,'repo-'));
  const file=path.join(root,'initial.txt');
  await writeFile(file,'clean');
  const commit='a'.repeat(40);
  const input={directory:dir,repoPath:root,sourceCommit:commit,existingPaths,repoProfile,requirements:goal};
  const check=opts=>preparation.permitsUnityPrototype({...input,...opts});
  assert.equal(await check({}),false);
  await recordUnityBaseline(dir,root,commit,root);
  assert.equal(await check({}),true);
  assert.equal(await check({requirements:'只做一个 Unity 单场景小原型，按键让小球改变颜色，不要其他内容。'}),true);
  for (const requirements of ['Unity 完整塔防游戏','用 Unity 做最小开放世界原型，多区域探索、存档迁移',
    'Unity 最小原型，需求冲突，按键待定','Unity 最小验证，需要 Windows 独立程序和 EXE',
    'Unity 最小可玩联机验证，接入外部服务','Unity 最小可玩验证，复杂多模块，交易和并发控制',
    'Unity 最小可玩验证，启动前请组织需求会议和人工评审','Unity '.repeat(65)+'最小可玩验证'])
    assert.equal(await check({requirements}),false,requirements);
  assert.equal(await check({repoProfile:{engine:'other'}}),false);
  assert.equal(await check({existingPaths:[]}),false);
  assert.equal(await check({sourceCommit:'b'.repeat(40)}),false);
  await writeFile(file,'dirty');
  assert.equal(await check({}),false);
});

test('prototype diagnostic bridge cannot cold launch template suites and never marks a missing compile as passed',async()=>{
  let tests=0;
  const bridge=createUnityQuickCheckBridge({compileOnly:true,runCompile:async()=>({skipped:true,reason:'cold',durationMs:2}),
    runFilteredTest:async()=>{tests++;return {ok:true}}});
  assert.deepEqual(bridge.tool.inputSchema.properties.mode.enum,['compile']);
  const check=await bridge.invoke({mode:'compile'});
  assert.equal(check.ok,false);
  assert.equal(check.skipped,true);
  const result=await bridge.invoke({mode:'test',testPlatform:'EditMode',testFilter:'BootstrapEditMode.HasBuildScene'});
  assert.equal(result.ok,false);
  assert.equal(result.diagnosticOnly,true);
  assert.equal(tests,0);
  const regular=createUnityQuickCheckBridge({runFilteredTest:async()=>{tests++;return {ok:true}}});
  assert.equal((await regular.invoke({mode:'test',testPlatform:'EditMode',testFilter:'ExistingFixture'})).ok,true);
  assert.equal(tests,1);
});
