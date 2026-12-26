import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import test from 'node:test';
import { operateTeam } from '../lib/agentic/workflow/company-supervisor.mjs';
import { selectReworkTasks } from '../lib/agentic/workflow/unity-failure-context.mjs';
import { workerWriteScope } from '../lib/agentic/workflow/unity-write-scope.mjs';

const tasks = Array.from({length:8}, (_, i) => ({
  id:'TASK-00'+(i+1), owner:'Dev'+(i+1), dependsOn:i ? ['TASK-001'] : [],
  writePaths:['Assets/V22/Dev'+(i+1)+'.cs','Assets/V22/Other'+(i+1)+'.cs'],
}));
const legacy = ['Assets/Tests/BakedDistrictEditModeTests.cs','Assets/Editor/RealisticAssetCatalogBaker.cs'];
const evidence = 'BakedDistrictEditModeTests.cs:56 calling RealisticAssetCatalogBaker.cs:314';

async function fixture(t) {
  const worktreePath = await mkdtemp(path.join(os.tmpdir(), 'tf-unity-routing-'));
  t.after(() => rm(worktreePath, {recursive:true,force:true}));
  const state = {repositoryProfile:{engine:'unity'},brownfield:{worktreePath,headCommitSha:'abc'}};
  const put = async file => {
    await mkdir(path.dirname(path.join(worktreePath,file)),{recursive:true});
    await writeFile(path.join(worktreePath,file),'// test');
  };
  for (const file of [...legacy,'Assets/Editor/Legacy.asmdef']) await put(file);
  const ctx = {state,run:{}};
  return {put,ctx,worktreePath,select:text=>selectReworkTasks(tasks,text,'abc',ctx)};
}

test('legacy Unity stack authorizes just two source files for one actual worker', async t => {
  const {ctx,select} = await fixture(t);
  ctx.state.directorSpecialists = ['Catalog'];
  const cards = select(evidence+'\r\n at scripts/run-unity-tests.mjs:23');
  assert.equal(cards.length,1);
  assert.deepEqual(cards[0].writePaths,legacy);
  const runs = [];
  await operateTeam({
    tasks:cards,width:1,state:{workers:[],receipts:[],fallbackIds:[],completedTaskIds:new Set()},
    select:xs=>xs,conflict:()=>false,dispatch(){},save(){},summary:w=>w,cleanup(){},merge:()=>[],head:()=>'fixed',
    run:task=>{runs.push(task);return {taskId:task.id,status:'passed',receipts:[]};},
  });
  assert.equal(runs.length,1);
  assert.equal(runs[0].owner,'Catalog');
  assert.deepEqual(runs[0].dependsOn,[]);
  const scope = workerWriteScope({engine:'unity',existingPaths:legacy},runs[0],runs[0].writePaths);
  for (const file of legacy) assert.ok(scope.isAllowed(file));
  const partial = workerWriteScope({engine:'unity',existingPaths:[]},runs[0],runs[0].writePaths);
  assert.equal(partial.isAllowed(legacy[1]+'.meta'),false);
  assert.equal(partial.isAllowed('Assets/Editor.meta'),false);
  for (const file of ['scripts/run-unity-tests.mjs','Assets/Editor/Other.cs',legacy[0]+'.meta',
    legacy[0]+'/nested.cs',tasks[0].writePaths[0]]) assert.equal(scope.isAllowed(file),false,file);
});

test('rejects protected, ambiguous, linked, traversing and missing files without replaying the pool', async t => {
  const {put,ctx,worktreePath,select} = await fixture(t);
  const blocked = ['Assets/Frozen.cs','Assets/Mounted/External.cs','Assets/Tests/Verification.asmdef',
    'Assets/.taskflow/Private.cs','Assets/ExternalAssets/Copy.cs','Assets/Sub/Independent.cs',
    'Assets/X/Duplicate.cs','Assets/Y/Duplicate.cs','Assets/_taskflow_verify/Probe.cs'];
  for (const file of blocked) await put(file);
  await symlink(path.join(worktreePath,'Assets/Editor'),path.join(worktreePath,'Assets/Linked'),'junction');
  ctx.state.frozenTestPaths = ['Assets/Frozen.cs'];
  ctx.state.verificationPaths = ['Assets/Tests/Verification.asmdef'];
  ctx.run.independentTestPaths = ['Assets/Sub/Independent.cs'];
  ctx.state.onboarding = {manifest:{externalAssets:[{mount:'Assets/Mounted'}]}};
  const unsafe = [...blocked.slice(0,6),blocked.at(-1),'Duplicate.cs','scripts/run-unity-tests.mjs',
    'Assets/Linked/Legacy.asmdef','../Assets/Editor/Legacy.asmdef','Assets/../Editor/Legacy.asmdef',
    'Packages/Legacy.asmdef','ProjectSettings/Legacy.asmdef','ExternalAssets/Legacy.asmdef',
    'Assets/Editor/Legacy.asmdef.meta','Assets/Editor/Nonexistent.cs'];
  const selected = select([legacy[0],...unsafe].join('\n'));
  assert.deepEqual(selected.map(c=>c.writePaths),[[legacy[0]]]);
  assert.throws(()=>select(unsafe.join('\n')), {code:'team_blocked'});
  assert.deepEqual(select('Assets\\Editor\\Legacy.asmdef(2,4)')[0].writePaths,['Assets/Editor/Legacy.asmdef']);
});

test('explicit card and specialist routing is local to repairs, including stale runner frames',async t=>{
  const {ctx,select,put} = await fixture(t);
  assert.equal(select('opaque crash'),tasks);
  assert.equal(selectReworkTasks(tasks,evidence,null,ctx),tasks);
  assert.deepEqual(select('TASK-005').map(c=>c.id),['TASK-005']);
  ctx.state.directorSpecialists = ['Dev3'];
  assert.deepEqual(select('investigate').map(c=>c.id),['TASK-003']);
  assert.deepEqual(select('TASK-005 and TASK-006').map(c=>c.id),['TASK-005','TASK-006']);
  await put(tasks[4].writePaths[0]);
  const [owned] = select('TASK-005: Assets/V22/Dev5.cs:56');
  assert.equal(owned.id,'TASK-005');
  assert.deepEqual(owned.writePaths,['Assets/V22/Dev5.cs']);
  assert.deepEqual(select('TASK-005 Assets/V22/Dev5.cs:56 '+evidence).map(c=>c.writePaths),[['Assets/V22/Dev5.cs',...legacy]]);
  assert.deepEqual(select('- FAIL Game.BakedDistrictEditModeTests.Check: failed').map(c=>c.writePaths),[[legacy[0]]]);
});

test('a shared Assets directory cannot fan a legacy repair out to the whole roster',async t=>{
  const {ctx}=await fixture(t);
  const shared=tasks.map(task=>({...task,writePaths:['Assets/']}));
  ctx.state.directorSpecialists=['Dev5'];
  const selected=selectReworkTasks(shared,evidence,'abc',ctx);
  assert.equal(selected.length,1);
  assert.equal(selected[0].owner,'Dev5');
  assert.deepEqual(selected[0].writePaths,legacy);
});

test('director evidence and structured choices apply only to the diagnosed commit, without overriding a locked owner',async t=>{
  const {ctx,select} = await fixture(t);
  ctx.state.directorLog = [
    {action:'repair',head:'abc',specialists:['Catalog'],instruction:evidence,taskIds:['TASK-005']},
    {action:'coding',head:'abc'},
  ];
  const [chosen] = select('assertion');
  assert.equal(chosen.id,'TASK-005');
  assert.equal(chosen.owner,'Catalog');
  assert.deepEqual(chosen.writePaths,legacy);
  const locked = tasks.map(task=>({...task,fixedOwner:true}));
  assert.equal(selectReworkTasks(locked,'assertion','abc',ctx)[0].owner,'Dev5');
  ctx.state.brownfield.headCommitSha = 'def';
  assert.equal(select('opaque crash'),tasks);
  ctx.state.repositoryProfile.engine = 'unreal';
  assert.equal(select(evidence),tasks);
});
