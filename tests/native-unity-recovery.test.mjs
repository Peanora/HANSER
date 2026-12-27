import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile,mkdir,readFile,readdir} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
import {createNativeCoder,createNativeSessions} from '../desktop/cli/native-coder.mjs';
import {withNativeCopy} from '../desktop/cli/native-workspace.mjs';
import {scanExternalAssetCatalog,formatExternalAssetCatalogPrompt} from '../lib/runtime/external-asset-pool.mjs';
import {runFilteredUnityTest} from '../lib/runtime/unity-quick-check.mjs';
import {designSnapshot} from '../lib/agentic/workflow/brownfield-nodes.mjs';
import {validateTaskExecutionContracts} from '../lib/agentic/planning.mjs';

async function fixture(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(),'hf-recovery-'));
  t.after(()=>rm(dir,{recursive:true,force:true,maxRetries:5}));
  const workspace = path.join(dir,'repo');
  await mkdir(workspace);
  await writeFile(path.join(workspace,'a.cs'),'before');
  const task = {workspace,taskId:'TASK-001',writePaths:['a.cs'],canWrite:f=>f==='a.cs',hostDataDir:dir,
    checkpoint:{projectId:'p',runId:'r',sourceCommit:'abc'}};
  return {dir,workspace,task};
}

test('coding adapter forwards the configured model clock without changing read-only deadlines',async t=>{
  const {dir,task} = await fixture(t);
  const old = process.env.HANSER_NATIVE_CODER_TIMEOUT_MS;
  t.after(()=>{if (old===undefined) delete process.env.HANSER_NATIVE_CODER_TIMEOUT_MS; else process.env.HANSER_NATIVE_CODER_TIMEOUT_MS=old;});
  process.env.HANSER_NATIVE_CODER_TIMEOUT_MS='1800000';
  const coder = createNativeCoder({run:{projectId:'p',id:'r'},launch:{key:'codex'},model:'fixture',
    nativeSessions:createNativeSessions({dataDir:dir}),execute:async opts=>{
      assert.equal(opts.timeoutMs,1800000);
      assert.ok(opts.hardTimeoutMs>opts.timeoutMs);
      assert.ok(opts.idleTimeoutMs>0);
      return {text:'ok'};
    }});
  await coder.chat({nativeTask:task,messages:[],purpose:'brownfield_native_coding'});
});

test('diagnostics suspend active time only; total, inactivity and cancellation remain bounded',async()=>{
  const {codingBudget,codingClock}=await import('../lib/runtime/native-budget.mjs');
  assert.equal(codingBudget({}).timeoutMs,2700000);
  assert.equal(codingBudget({HANSER_NATIVE_CODER_TIMEOUT_MS:'Infinity'}).timeoutMs,2700000);
  const opts={timeoutMs:100,hardTimeoutMs:1500,idleTimeoutMs:900};
  const clock=codingClock(null,opts);
  await Promise.race([clock.diagnostic(()=>delay(165)),clock.promise]);
  await assert.rejects(clock.promise,/执行超时/u);
  const capped=codingClock(null,{...opts,hardTimeoutMs:70});
  await assert.rejects(Promise.race([capped.diagnostic(()=>delay(160)),capped.promise]),/总时限/u);
  await assert.rejects(codingClock(null,{...opts,idleTimeoutMs:20}).promise,/无活动/u);
  const ac=new AbortController(), cancelled=codingClock(ac.signal,opts);
  ac.abort(Error('stop now'));
  await assert.rejects(cancelled.promise,/stop now/u);
});

test('failure saves scoped draft before cleanup and a matching retry still returns the full diff',async t=>{
  const {workspace,task}=await fixture(t);
  const events=[];
  task.checkpoint.notify=s=>events.push(s);
  await assert.rejects(withNativeCopy(task,undefined,async(cwd,meta)=>{
    await writeFile(path.join(cwd,'a.cs'),'draft');
    await meta.saveDraft();
    assert.equal(events.at(-1).status,'saved');
    await writeFile(path.join(cwd,'a.cs'),'corrected');
    throw Error('deadline');
  }),/deadline/u);
  assert.equal(await readFile(path.join(workspace,'a.cs'),'utf8'),'before');
  const retry = await withNativeCopy(task,undefined,async(cwd,meta)=>{
    assert.equal(meta.restored,1);
    assert.equal(await readFile(path.join(cwd,'a.cs'),'utf8'),'corrected');
    return {};
  });
  assert.deepEqual(retry.changes,[{path:'a.cs',content:'corrected'}]);
  await withNativeCopy(task,undefined,async(cwd,meta)=>{assert.equal(meta.restored,0);return {};});
});

test('draft cannot cross a source, run, scope or task boundary or import forbidden writes',async t=>{
  const {workspace,task}=await fixture(t);
  const fail=async(cwd)=>{await writeFile(path.join(cwd,'a.cs'),'draft');throw Error('stop');};
  await assert.rejects(withNativeCopy(task,undefined,fail),/stop/u);
  const clean=async(cwd,meta)=>{assert.equal(meta.restored,0);return {};};
  for(const override of [{taskId:'second'},{checkpoint:{...task.checkpoint,runId:'other'}},
    {writePaths:['a.cs','b.cs']},{canWrite:()=>false}]) await withNativeCopy({...task,...override},undefined,clean);
  await writeFile(path.join(workspace,'b.cs'),'drift');
  await withNativeCopy(task,undefined,clean);
  await assert.rejects(withNativeCopy(task,undefined,async cwd=>{
    await writeFile(path.join(cwd,'b.cs'),'forbidden');
    await fail(cwd);
  }),/stop/u);
  await withNativeCopy(task,undefined,clean);
});

test('tampering with a draft cannot introduce traversal or override working files',async t=>{
  const {dir,task}=await fixture(t);
  await assert.rejects(withNativeCopy(task,undefined,async cwd=>{
    await writeFile(path.join(cwd,'a.cs'),'draft'); throw Error('stop');
  }));
  const root=path.join(dir,'hanser-native-drafts');
  const file=path.join(root,(await readdir(root,{recursive:true})).find(f=>f.endsWith('.json')));
  const data=JSON.parse(await readFile(file,'utf8'));
  data.changes[0].path='../escape.cs';
  await writeFile(file,JSON.stringify(data));
  await withNativeCopy({...task,canWrite:()=>true},undefined,async(cwd,m)=>{
    assert.equal(m.restored,0);assert.equal(await readFile(path.join(cwd,'a.cs'),'utf8'),'before');return {};
  });
});

test('isolated check caches valid imports on clean failures and still executes every assertion',async t=>{
  const {workspace:cwd,dir}=await fixture(t);
  for(const [name,content] of [['ProjectSettings/ProjectVersion.txt','m_EditorVersion: 6000.6.5f1'],['Packages/packages-lock.json','{}']]){
    await mkdir(path.join(cwd,path.dirname(name)));await writeFile(path.join(cwd,name),content);
  }
  let calls=0;
  const run=()=>runFilteredUnityTest({cwd,repoPath:cwd,dataDir:dir,isolateWorkspace:true,platform:'PlayMode',
    testFilter:'Actor.Motion',launch:async({cwd:probe})=>{
      calls++;
      for(const file of ['ArtifactDB','SourceAssetDB','DataStore/blob']){
        const target=path.join(probe,'Library',file);
        await mkdir(path.dirname(target),{recursive:true});await writeFile(target,'data');
      }
      return {ok:false,cleanTestFailure:true,terminationConfirmed:true};
    }});
  const first=await run(),second=await run();
  assert.equal(first.ok,false); assert.equal(second.ok,false);
  assert.equal(first.unityCache.saved,true);assert.equal(second.libraryCacheHit,true);
  await writeFile(path.join(cwd,'Packages/packages-lock.json'),'{"changed":true}');
  assert.equal((await run()).libraryCacheHit,false);
  assert.equal(calls,3);
});

test('cache fingerprints change for nested asset updates and reject unsafe roots',async t=>{
  const {probeCacheRoot}=await import('../lib/runtime/unity-probe-cache.mjs');
  const {dir,workspace:source}=await fixture(t);
  const roots=[{mount:'Assets/ExternalAssets',source}];
  const before=await probeCacheRoot(roots,dir);
  await writeFile(path.join(source,'a.cs'),'asset changed');
  assert.notEqual(await probeCacheRoot(roots,dir),before);
  assert.equal(await probeCacheRoot([{source:path.join(dir,'missing')}],dir),null);
});

test('asset sampling finds later motion loops, keeps props, excludes sidewalk from character list',async t=>{
  const {dir,workspace}=await fixture(t);
  const source=path.join(dir,'art');
  await mkdir(source);
  const names=['Sidewalk_Corner_BaseColor.jpg','Street_Lamp.fbx','Apartment.prefab','Walk_Loop_Rifle.FBX','Run_Loop_Rifle.FBX','Stand_Idle_Loop_Rifle.FBX'];
  for(let i=0;i<90;i++)names.push('A_Crouch_Turn_'+i+'_Pistol.FBX');
  await Promise.all(names.map(name=>writeFile(path.join(source,name),'asset')));
  const catalog=await scanExternalAssetCatalog(workspace,[{mount:'Assets/ExternalAssets',source,readOnly:true}],{query:'持枪角色',maxEntries:10});
  assert.equal(catalog.totalAssets,10);
  assert.equal(catalog.truncated,true);
  assert.ok(!catalog.categories.charactersAndAnimations.some(x=>/sidewalk/i.test(x.path)));
  const prompt=formatExternalAssetCatalogPrompt(catalog);
  for(const name of names.slice(0,6)) assert.ok(prompt.includes(name),name);
});

test('review preloads existing production sources and ignores untracked or external paths',async()=>{
  const {plannedSources,planningRepo}=await import('../lib/agentic/workflow/unity-plan-context.mjs');
  const file='Assets/Gameplay/Walk.cs', paths=[file,'Assets/ExternalAssets/Raw.cs','Assets/Tests/Foo.cs','Assets/secrets/key.cs'];
  const state={repositoryProfile:{engine:'unity'},unityAssetPaths:paths,taskPlan:{tasks:[{writePaths:[...paths,'Assets/New.cs']}]}};
  const graph={targetRepoPath:'test',sourceCommit:'123'};
  const ctx={graph,state,ac:new AbortController()};
  let count=0;
  const inspect=async()=>{count++;return {sourceCommit:graph.sourceCommit};};
  await planningRepo(ctx,inspect);await planningRepo(ctx,inspect);
  assert.equal(count,1);
  graph.sourceCommit='234';await planningRepo(ctx,inspect);assert.equal(count,2);
  assert.deepEqual(plannedSources(state),[file]);
  const snapshot=await designSnapshot(ctx,async({commit,include})=>{
    assert.equal(commit,'234'); assert.ok(include(file));
    return new Map([[file,Buffer.from('class Motion {}')]]);
  });
  assert.equal(JSON.parse(snapshot).files[0].content,'class Motion {}');
});

test('local plan repair preserves unrelated cards and cannot bypass Unity write policy',async()=>{
  const {rememberInvalidCard,takeRepair,applyRepair,repairMessages}=await import('../lib/agentic/workflow/unity-plan-context.mjs');
  const state={repositoryProfile:{engine:'unity'},specHash:'spec'};
  const raw={tasks:[{id:'TASK-001',writePaths:['Assets/Good.cs']},{id:'TASK-002',dependsOn:['TASK-001'],writePaths:['ProjectSettings/EditorBuildSettings.asset']}]};
  let failure;
  try{validateTaskExecutionContracts({tasks:raw.tasks,repositoryProfile:state.repositoryProfile});}catch(err){failure=err;}
  assert.equal(failure.code,'planning_contract_error');
  rememberInvalidCard(state,'abc',raw,failure);
  const r=takeRepair(state,'abc',[]);
  assert.ok(repairMessages(r,[])[1].content.includes('READ ONLY'));
  assert.throws(()=>applyRepair(r,raw),/TASK-002/u);
  const plan=applyRepair(r,{tasks:[{id:'TASK-002',writePaths:['Assets/Fix.cs'],dependsOn:[]}]});
  assert.deepEqual(plan.tasks[1].dependsOn,['TASK-001']);
  assert.deepEqual(plan.tasks[0],raw.tasks[0]);
  validateTaskExecutionContracts({tasks:plan.tasks,repositoryProfile:state.repositoryProfile});
  assert.equal(takeRepair(state,'abc',[]),null);
  rememberInvalidCard(state,'abc',raw,failure);
  assert.equal(takeRepair(state,'other',[]),null);
});

test('planning retry consumes one card only and keeps the other task and edges',async()=>{
  const {generatePmTaskPlan}=await import('../lib/agentic/planning.mjs');
  const {rememberInvalidCard,takeRepair}=await import('../lib/agentic/workflow/unity-plan-context.mjs');
  const state={repositoryProfile:{engine:'unity'},specHash:'abc'};
  const make=(id,file,dependsOn=[])=>({id,title:'Card '+id,description:'Thing '+id,writePaths:[file],dependsOn,requirementIds:['REQ-001']});
  const initial={tasks:[make('TASK-001','Assets/Player.cs'),make('TASK-002','ProjectSettings/EditorBuildSettings.asset',['TASK-001'])]};
  const fixed={tasks:[make('TASK-002','Assets/Camera.cs')]};
  const calls=[];
  const llm={chat:async options=>{
    calls.push(options);
    return {content:JSON.stringify(calls.length===1?initial:fixed),receipt:{model:'mock'}};
  }};
  const opts={llm,requirements:'人物与镜头',spec:{title:'Test',requirements:[{id:'REQ-001',title:'移动'}]},
    repositoryProfile:state.repositoryProfile,repository:{engine:'unity',techStack:'Unity',entryPoints:[],existingPaths:['Assets/Player.cs'],testCommands:[]},
    onScopeConflict:(raw,err)=>rememberInvalidCard(state,'c1',raw,err)};
  await assert.rejects(generatePmTaskPlan(opts),{code:'planning_contract_error'});
  const result=await generatePmTaskPlan({...opts,unityRepair:takeRepair(state,'c1',[])});
  assert.equal(calls.length,2);
  assert.match(calls[1].messages[0].content,/only the assigned/u);
  assert.equal(result.tasks.length,2);
  assert.deepEqual(result.tasks[0].writePaths,['Assets/Player.cs']);
  assert.deepEqual(result.tasks[1].writePaths,['Assets/Camera.cs']);
  assert.deepEqual(result.tasks[1].dependsOn,['TASK-001']);
});

test('failed native worker records a draft and restores it only on the next host invocation',async t=>{
  const {dir,task,workspace}=await fixture(t);
  const run={id:'recovery',projectId:'project',baseCommitSha:'a'};
  let count=0;
  const invoke=()=>createNativeCoder({run,launch:{key:'codex'},model:'stub',
    nativeSessions:createNativeSessions({dataDir:dir}),execute:async opts=>{
      count++;
      opts.onUsage({model:'stub',sent:true});
      const file=path.join(opts.cwd,'a.cs');
      if(count===1){await writeFile(file,'candidate');throw Error('late');}
      assert.match(opts.prompt,/unverified draft/u);
      assert.equal(await readFile(file,'utf8'),'candidate');
      return {text:'ok'};
    }}).chat({nativeTask:task,messages:[],purpose:'brownfield_native_coding'});
  await assert.rejects(invoke(),err=>err.receipt?.draft?.status==='saved');
  assert.equal(count,1);
  const out=await invoke();
  assert.equal(out.receipt.draft.status,'restored');
  assert.equal(out.changes[0].content,'candidate');
  assert.equal(await readFile(path.join(workspace,'a.cs'),'utf8'),'before');
});

test('external asset diagnostics get additional cold import time only when mounted',async t=>{
  const {workspace:cwd,dir} = await fixture(t);
  const source=path.join(dir,'assets');
  await mkdir(source);
  await mkdir(path.join(cwd,'.hanser'));
  const manifest={version:1,archetype:'unity-game',externalAssets:[{source,mount:'Assets/ExternalAssets/Art',readOnly:true}]};
  const times=[];
  const run=()=>runFilteredUnityTest({cwd,repoPath:cwd,dataDir:dir,isolateWorkspace:true,platform:'EditMode',
    testFilter:'Actor.Motion',launch:async({timeoutMs})=>{ times.push(timeoutMs);return {ok:true}; }});
  await run();
  await writeFile(path.join(cwd,'.hanser/project.json'),JSON.stringify(manifest));
  await run();
  assert.deepEqual(times,[420000,720000]);
});
