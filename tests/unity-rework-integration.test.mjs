import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import test from 'node:test';

const legacy = ['Assets/Tests/BakedDistrictEditModeTests.cs','Assets/Editor/RealisticAssetCatalogBaker.cs'];
const evidence = 'BakedDistrictEditModeTests.cs:56 calls RealisticAssetCatalogBaker.cs:314';
const tasks = Array.from({length:8}, (_,i)=>({
  id:'TASK-00'+(i+1), owner:'Dev'+(i+1), dependsOn:[], writePaths:['Assets/V22/Task'+(i+1)+'.cs'],
}));

async function fixture(t) {
  const worktreePath = await mkdtemp(path.join(os.tmpdir(),'tf-unity-integration-'));
  t.after(()=>rm(worktreePath,{recursive:true,force:true}));
  for (const file of legacy) {
    await mkdir(path.dirname(path.join(worktreePath,file)),{recursive:true});
    await writeFile(path.join(worktreePath,file),'// test');
  }
  const state = {taskPlan:{tasks},repositoryProfile:{engine:'unity'},autoMilestone:{deferIntermediateVerify:true},
    brownfield:{worktreePath,headCommitSha:'abc'}};
  return {state,run:{tasks},graph:{},tracer:{log(){},registerArtifact(){}}};
}

test('deferred final milestone runs its new card then one legacy repair and forwards both failing case names',async t=>{
  const {executeMilestoneWithAutoRepair} = await import('../lib/agentic/workflow/auto-milestone.mjs');
  const ctx = await fixture(t);
  const calls = [];
  const out = await executeMilestoneWithAutoRepair({
    ctx,allTasks:tasks,milestone:{id:'M2',index:2,tasks:tasks.slice(-1)},total:2,
    integrationWt:ctx.state.brownfield,currentHead:'abc',
    runPass:async input=>{
      calls.push(input);
      if (calls.length===1) return {headCommitSha:'def',ok:false,testResult:{ok:false,
        stderr:'- FAIL BakedDistrictEditModeTests.Bake: failed',stdout:'- FAIL Play.Catalog: failed',diagnostics:evidence}};
      return {headCommitSha:'fixed',ok:true,testResult:{ok:true}};
    },
  });
  assert.equal(out.head,'fixed');
  assert.equal(calls.length,2);
  assert.deepEqual(calls[0].tasks.map(t=>t.id),['TASK-008']);
  assert.deepEqual(calls[1].tasks.map(t=>t.writePaths),[legacy]);
  assert.match(calls[1].priorFailureText,/BakedDistrictEditModeTests\.Bake/u);
  assert.match(calls[1].priorFailureText,/Play\.Catalog/u);
});

test('company repairs retain the original roster and use just the current scoped worker on repeat failure',async t=>{
  const {planRepair,teamOptions} = await import('../lib/agentic/workflow/company-routing.mjs');
  const ctx = await fixture(t);
  ctx.state.brownfield.testResult = {ok:false,diagnostics:evidence};
  const first = await planRepair(ctx,tasks,'test failed');
  assert.deepEqual(first.map(t=>t.writePaths),[legacy]);
  await teamOptions(ctx,first,{}).onLayerProgress({cards:first,statuses:{}});
  ctx.state.brownfield.testResult = {ok:false,diagnostics:legacy[1]+':314'};
  const second = await planRepair(ctx,ctx.state.team.tasks,'failed again');
  assert.deepEqual(second.map(t=>t.writePaths),[[legacy[1]]]);
  assert.equal(ctx.state.taskPlan.tasks.length,8);
});

test('cumulative supervision accepts scoped legacy paths and still denies runner and unrelated writes',async t=>{
  const {gatherEnforcedPaths,supervisedPaths} = await import('../lib/agentic/workflow/brownfield-nodes.mjs');
  const {planRepair} = await import('../lib/agentic/workflow/company-routing.mjs');
  const ctx = await fixture(t);
  const workers = await planRepair(ctx,tasks,evidence);
  const bf = {...ctx.state.brownfield,parallelSummary:{workers}};
  const paths = gatherEnforcedPaths(ctx.state,bf);
  for (const file of legacy) assert.ok(paths.includes(file));
  assert.doesNotThrow(()=>supervisedPaths(ctx.state,bf,[tasks[0].writePaths[0],...legacy]));
  for (const bad of ['Assets/Other.cs','scripts/run-unity-tests.mjs','.taskflow/X.cs']) {
    assert.throws(()=>supervisedPaths(ctx.state,bf,[bad]),{code:'worker_supervision_blocked'});
  }
});

test('milestone preserves pass-1 legacy repair writePaths when pass-2 in-place repair overwrites workers',async t=>{
  const {executeMilestoneWithAutoRepair} = await import('../lib/agentic/workflow/auto-milestone.mjs');
  const ctx = await fixture(t);
  let call = 0;
  const out = await executeMilestoneWithAutoRepair({
    ctx,allTasks:tasks,milestone:{id:'M2',index:2,tasks:tasks.slice(-1)},total:2,
    integrationWt:ctx.state.brownfield,currentHead:'abc',repairNote:evidence,
    runPass:async input=>{
      call++;
      return call===1
        ? {headCommitSha:'p1',ok:false,parallelSummary:{workers:input.tasks},testResult:{ok:false,diagnostics:tasks[3].writePaths[0]+':12'}}
        : {headCommitSha:'p2',ok:true,parallelSummary:{workers:input.tasks},testResult:{ok:true}};
    },
  });
  assert.equal(call,2);
  for (const file of legacy) assert.ok(out.enforcedPaths.includes(file), 'missing pass-1 legacy path '+file);
  assert.ok(out.enforcedPaths.includes(tasks[3].writePaths[0]));
});
