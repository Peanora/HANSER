import test from 'node:test';
import assert from 'node:assert/strict';
import * as routing from '../lib/agentic/workflow/company-routing.mjs';
import {executeMilestoneWithAutoRepair} from '../lib/agentic/workflow/auto-milestone.mjs';
import {validateFollowUpTasks} from '../lib/agentic/workflow/follow-up-waves.mjs';

const shared='Assets/Runtime/Coordinator.cs';
const fault='- FAIL Driver.Straight(2): drift';
const head='a'.repeat(40),next='b'.repeat(40);
function setup() {
  const tasks=Array.from({length:8},(_,i)=>({
    id:'TASK-00'+(i+1),owner:'Dev'+i,dependsOn:[],title:'build',
    writePaths:['Assets/Runtime/File'+i+'.cs',...[0,4,6].includes(i)?[shared]:[]],
  }));
  const brownfield={headCommitSha:head,worktreePath:process.cwd()};
  const run={id:'run',tasks,taskStatuses:{}};
  const state={repositoryProfile:{engine:'unity'},brownfield,taskPlan:{tasks},team:{tasks,statuses:run.taskStatuses}};
  return {state,run,graph:{maxDevelopers:4},tracer:{log(){},registerArtifact(){}},ac:new AbortController()};
}
async function plan(ctx,feedback) {
  const fn=routing.planRepairCards || routing.planRepair;
  return fn(ctx,ctx.state.taskPlan.tasks,feedback,ctx.state.brownfield.headCommitSha);
}
async function integrate(ctx,tasks,commit,base) {
  const statuses=Object.fromEntries(tasks.map(t=>[t.id,{status:'passed',owner:t.owner,commitSha:commit,writtenFiles:[t.writePaths.at(-1)]}]));
  await routing.teamOptions(ctx,tasks,{startPoint:base}).onLayerProgress({
    cards:tasks,statuses,headCommitSha:commit,baseCommitSha:base,completedTaskIds:tasks.map(t=>t.id),
  });
  delete ctx.state.brownfieldLayerProgress;
  ctx.state.brownfield.headCommitSha=commit;
}
test('three exact owners produce one new card for one file and preserve the sealed source',async()=>{
  const ctx=setup();
  const original=ctx.run.tasks[0];
  await integrate(ctx,[original],head,'base');
  const first=structuredClone(ctx.run.taskStatuses[original.id]);
  const cards=await plan(ctx,shared+':56\n'+fault);
  assert.equal(cards.length,1);
  const [card]=cards;
  assert.match(card.id,/^R1-T1$/u);
  assert.deepEqual(card.writePaths,[shared]);
  assert.ok(card.sourceTaskIds.includes(original.id));
  assert.equal(card.baseCommit,head);
  assert.ok(card.acceptance.length);
  await integrate(ctx,cards,next,head);
  assert.deepEqual(ctx.run.taskStatuses[original.id],first);
  assert.equal(ctx.run.taskStatuses[card.id].verificationStatus,'pending');
  const [again]=await plan(ctx,shared+':60\n'+fault);
  assert.equal(again.id,'R2-T1');
  assert.notEqual(again.id,card.id);
  assert.ok(again.sourceTaskIds.includes(card.id));
  assert.ok(!routing.teamOptions(ctx,[again],{}).roster.some(t=>t.id===original.id));
});
test('an unresolved eight-owner milestone cannot silently rerun every card',async()=>{
  const ctx=setup();
  ctx.state.autoMilestone={deferIntermediateVerify:true};
  const tasks=ctx.run.tasks;
  const batches=[];
  const result=await executeMilestoneWithAutoRepair({ctx,allTasks:tasks,total:2,
    milestone:{id:'M2',index:2,tasks:tasks.slice(-1)},integrationWt:ctx.state.brownfield,currentHead:head,
    runPass:async({tasks:batch})=>{
      batches.push(batch);
      return {headCommitSha:next,checkpoint:{commitSha:next},ok:false,testResult:{ok:false,stderr:'only a summary'}};
    }});
  assert.equal(batches.length,1);
  assert.equal(result.summaryRow.milestoneGateStatus,'blocked');
});
test('a failing assertion alone cannot grant a test-only Unity patch',async()=>{
  const ctx=setup();
  const testPath='Assets/Tests/DriverTests.cs';
  ctx.run.tasks[0].writePaths=[testPath];
  await assert.rejects(plan(ctx,testPath+':14\n'+fault),{code:'team_blocked'});
});
test('legacy zero budget is ignored and in-place milestone repairs remain available',async()=>{
  const ctx=setup();
  ctx.run.maxAutoReworkRounds=0;
  let calls=0;
  await executeMilestoneWithAutoRepair({ctx,total:2,milestone:{id:'M1',index:1,tasks:ctx.run.tasks},
    integrationWt:ctx.state.brownfield,currentHead:head,
    runPass:async()=>{
      calls++;
      return {headCommitSha:next,ok:false,testResult:{ok:false,stderr:shared+':12'}};
    }});
  assert.equal(calls,2);
});
test('conflicting and duplicate dispatch of an already integrated id fails closed',async()=>{
  const ctx=setup();
  await integrate(ctx,[ctx.run.tasks[0]],head,'base');
  const opts=routing.teamOptions(ctx,ctx.run.tasks,{startPoint:head});
  assert.throws(()=>opts.onDispatch({completed:0,taskIds:['TASK-001'],active:['TASK-001'],width:1}),/已封存/u);
});

test('a batch assigns named failures per source file and retains unlocalized failures on all cards',async()=>{
  const ctx=setup();
  const stderr=['- FAIL Game.Driver("left:right"): wrong angle','Assets/Runtime/File0.cs:45',
    '- FAIL Game.Camera: offset','Assets/Runtime/File1.cs:56','- FAIL Game.Smoke: no location'].join('\n');
  ctx.state.brownfield.testResult={ok:false,commitSha:head,stderr};
  const cards=await plan(ctx,'两项实现需要修复');
  assert.equal(cards.length,2);
  const driver=cards.find(t=>t.writePaths.includes('Assets/Runtime/File0.cs'));
  const camera=cards.find(t=>t.writePaths.includes('Assets/Runtime/File1.cs'));
  assert.deepEqual(driver.caseNames,['Game.Driver("left:right")','Game.Smoke']);
  assert.deepEqual(camera.caseNames,['Game.Camera','Game.Smoke']);
  assert.doesNotMatch(camera.goal,/Game\.Driver/u);
  assert.doesNotMatch(driver.acceptance.join('\n'),/Game\.Camera/u);
  assert.equal(driver.faultKeys.filter(k=>camera.faultKeys.includes(k)).length,1);
});

test('an integrated legacy wave remains sealed and is attributed without a new-style ledger',async()=>{
  const ctx=setup();
  const task={...ctx.run.tasks[0],id:'W1-T1',writePaths:[shared,'Assets/Tests/DriverTests.cs']};
  ctx.state.followUpWaves=[{id:'W1',status:'completed',resultCommit:head,tasks:[task]}];
  const dispatch=routing.teamOptions(ctx,[task],{}).onDispatch;
  assert.throws(()=>dispatch({taskIds:[task.id]}),/已封存/u);
  const [card]=await plan(ctx,shared+':55\nAssets/Tests/DriverTests.cs:14\n'+fault);
  assert.ok(card.sourceTaskIds.includes(task.id));
  assert.deepEqual(card.writePaths,[shared]);
  assert.notEqual(card.id,task.id);
});

test('a compiler error names a test source explicitly but an unrelated one cannot grant it',async()=>{
  const ctx=setup();
  const file='Assets/Tests/DriverTests.cs';
  ctx.run.tasks[0].writePaths=[file];
  const [card]=await plan(ctx,file+'(14,7): error CS1525: syntax');
  assert.deepEqual(card.writePaths,[file]);
  const [other]=await plan(ctx,file+':14\n'+fault+'\nAssets/Runtime/File1.cs(3,1): error CS0103: undefined');
  assert.deepEqual(other.writePaths,['Assets/Runtime/File1.cs']);
});

test('test frames cannot expand an implementation fix or silently grant test-only writes',async()=>{
  const ctx=setup();
  ctx.state.repositoryProfile={engine:'node'};
  ctx.state.taskPlan.tasks=[{id:'TASK-001',writePaths:['src/math.js','src/b.mjs','tests/math.js','math.test.mjs']}];
  const [card]=await plan(ctx,'not ok 1 - adds\n at tests/math.js:12\n at math.test.mjs:3\n at src/math.js:14');
  assert.deepEqual(card.writePaths,['src/math.js']);
  await assert.rejects(plan(ctx,'not ok 1 - adds\n at math.test.mjs:3'),{code:'team_blocked'});
});

test('new wave cards cannot edit verification entrypoints recorded during intake',()=>{
  const ctx=setup();
  const file='scripts/check-real-host.mjs';
  ctx.state.verificationPaths=[file];
  const card={owner:'Dev0',title:'check',description:'add diagnostics',acceptance:['passes'],writePaths:[file]};
  assert.throws(()=>validateFollowUpTasks(ctx,[card]),/受保护/u);
});

test('a single milestone owner can fix the unique changed implementation while the failing test stays read-only',async()=>{
  const ctx=setup();
  const file='Assets/Tests/DriverTests.cs',implementation='Assets/Runtime/Drive.cs';
  const tasks=[{id:'TASK-001',writePaths:[implementation,file]}];
  ctx.run.tasks=ctx.state.taskPlan.tasks=tasks;
  const stderr=file+'(14): NullReferenceException';
  const cards=await routing.planRepairCards({...ctx,currentPassFiles:[implementation]},tasks,stderr,head);
  assert.equal(cards.length,1);
  assert.equal(cards[0].id,'R1-T1');
  assert.deepEqual(cards[0].writePaths,[implementation]);
  await assert.rejects(routing.planRepairCards({...ctx,currentPassFiles:[file]},tasks,stderr,head),{code:'team_blocked'});
});
