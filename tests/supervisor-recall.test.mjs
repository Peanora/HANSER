import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { planRepairCards } from '../lib/agentic/workflow/company-routing.mjs';
import { diagnose } from '../lib/agentic/workflow/supervisor-diagnosis.mjs';
import { reserveModelCall } from '../lib/agentic/workflow/repair-budget.mjs';
import { workerWriteScope } from '../lib/agentic/workflow/unity-write-scope.mjs';

const file='src/gate.js';
const testFile='tests/gate.test.js';
const tasks=[
  {id:'QA',owner:'Lin',writePaths:[testFile],dependsOn:['Gate']},
  {id:'Gate',owner:'Chen',fixedOwner:true,writePaths:[file,'src/other.js'],dependsOn:[]},
];
const recall={action:'recall',files:[file],reason:'the candidate resets input before the frame ends'};
const repair={action:'repair',reason:'trace the frame',taskIds:['Gate'],assignments:[{taskId:'Gate',writePaths:[file]}]};
const answer=value=>({content:JSON.stringify(value)});

function fixture(t) {
  const cwd=mkdtempSync(join(tmpdir(),'supervisor-recall-'));
  t.after(()=>rmSync(cwd,{recursive:true,force:true}));
  const git=(...args)=>execFileSync('git',['-c','user.name=test','-c','user.email=test@example.invalid',...args],
    {cwd,windowsHide:true,encoding:'utf8'}).trim();
  git('init','-q');
  for(const folder of ['src','tests']) mkdirSync(join(cwd,folder));
  writeFileSync(join(cwd,testFile),'assert(gate.active);');
  writeFileSync(join(cwd,file),'gate.reset();');
  git('add','.');
  git('commit','-qm','candidate');
  const head=git('rev-parse','HEAD');
  const run={dispatchPolicy:'supervisor-v1'};
  const state={brownfield:{worktreePath:cwd,headCommitSha:head},taskPlan:{tasks},taskLedger:structuredClone(tasks),
    pendingRecovery:{action:'diagnose',head,key:'focus'},recoveryLog:[{key:'focus',head}],
    reworkConvergence:{current:{head,repeatCount:1,narrowedTasks:['QA'],targets:[testFile]}}};
  return {run,state,ac:new AbortController(),graph:{targetRepoPath:cwd},tracer:{log(){}}};
}

test('a repeated failure narrowed to QA can recall the exact implementation owner after inspecting the candidate',async t=>{
  const ctx=fixture(t);
  const {state}=ctx;
  const ledger=structuredClone(state.taskLedger);
  const events=[];
  ctx.tracer.log=(_node,_level,event)=>events.push(event);
  ctx.resolveSupervisor=()=>({chat:async({messages})=>{
    reserveModelCall(ctx.run,state);
    const data=JSON.parse(messages.at(-1).content);
    if (state.modelStarts===1) return answer({action:'repair',reason:'only the test location is known'});
    assert.match(data.handoffRejection.message,/责任任务/u);
    assert.ok(data.recallRoster.some(row=>row.id==='Gate' && row.writePaths.includes(file)));
    if (state.modelStarts===2) return answer({tools:[{name:'read',file}]});
    assert.match(JSON.stringify(data.observations),/gate\.reset/u);
    return answer(recall);
  }});
  const cards=await planRepairCards(ctx,tasks,testFile+' failed',state.brownfield.headCommitSha);
  assert.equal(state.modelStarts,3);
  assert.ok(events.includes('supervisor_handoff_rejected'));
  assert.equal(cards.length,1);
  assert.equal(cards[0].id,'R1-T1');
  assert.deepEqual(cards[0].sourceTaskIds,['Gate']);
  assert.deepEqual(cards[0].writePaths,[file]);
  assert.equal(cards[0].exactWrites,true);
  assert.equal(cards[0].owner,'Chen');
  assert.deepEqual(state.recoveryLog[0].assignments[0].writePaths,[file]);
  assert.deepEqual(state.taskLedger,ledger);
});

test('recall cannot claim unobserved, ambiguous, frozen, retired or test sources, or override ownership',async t=>{
  const ctx=fixture(t);
  const head=ctx.state.brownfield.headCommitSha;
  const rejects=async (message,rows=tasks,request=recall)=>{
    ctx.resolveSupervisor=()=>({chat:async()=>answer(request)});
    await assert.rejects(planRepairCards(ctx,rows,testFile+' failed',head),message);
    assert.equal(ctx.state.repairSequence,undefined);
    assert.equal(ctx.state.recoveryLog[0].assignments,undefined);
  };
  ctx.state.supervisorMemory={sources:[{file,commit:'old'}]};
  await rejects(/查证/u);
  ctx.state.supervisorMemory.sources=[{file,commit:head},{file:testFile,commit:head}];
  await rejects(/归属/u,[...tasks,{...tasks[1],id:'Another'}]);
  await rejects(/测试/u,tasks,{...recall,files:[testFile]});
  await rejects(/负责人/u,tasks,{...recall,owner:'Bob'});
  ctx.state.retiredTaskIds=['Gate'];
  await rejects(/归属/u);
  ctx.state.retiredTaskIds=[];
  ctx.run.frozenTestPaths=[file];
  await rejects(/受保护/u);
});

test('recall allows newly added candidate test files when baseline inventory proves they are not baseline or frozen tests', async t => {
  const ctx = fixture(t);
  const head = ctx.state.brownfield.headCommitSha;
  ctx.state.repositoryProfile = { engine: 'unity', existingPaths: ['Assets/Tests/EditMode/BaselineEnvironmentTests.cs'] };
  ctx.state.supervisorMemory = { sources: [{ file: testFile, commit: head }] };
  ctx.resolveSupervisor = () => ({ chat: async () => answer({ action: 'recall', files: [testFile], reason: '补齐新建 PlayMode 用例的 runtime-proof 导出' }) });
  const cards = await planRepairCards(ctx, tasks, 'runtime-proof missing', head);
  assert.equal(cards.length, 1);
  assert.deepEqual(cards[0].sourceTaskIds, ['QA']);
  assert.deepEqual(cards[0].writePaths, [testFile]);
});

test('an independent opinion can be requested during diagnosis without an extra repair round',async()=>{
  const ctx={state:{brownfield:{headCommitSha:'abc'}},run:{dispatchPolicy:'supervisor-v1'},resolveDiagnosticReview(){}};
  const calls=[];
  const result=await diagnose(ctx,tasks,'failed',async(_,prompt,input,peer)=>{
    calls.push(Boolean(peer));
    if (calls.length===1) return {action:'consult',question:'which module owns the event?'};
    if (peer) {
      assert.match(input.consultQuestion,/owns the event/u);
      return {action:'advise',reason:'check the event producer'};
    }
    assert.match(input.independentAdvice,/event producer/u);
    return repair;
  });
  assert.deepEqual(calls,[false,true,false]);
  assert.deepEqual(result.selected[0].repairPaths,[file]);
  assert.match(result.reason,/event producer/u);
});

test('Unity joint diagnosis keeps the inspected assertion across an empty write request and a second inspection',async t=>{
  const ctx=fixture(t);
  const {state}=ctx;
  const cwd=state.brownfield.worktreePath;
  const check='Assets/Tests/PlayMode/FrameTests.cs',source='Assets/Scripts/Input.cs';
  mkdirSync(join(cwd,'Assets/Tests/PlayMode'),{recursive:true});
  mkdirSync(join(cwd,'Assets/Scripts'));
  writeFileSync(join(cwd,check),'// fixture\n'.repeat(154)+'Assert.IsTrue(Ready());\n'+'// detail\n'.repeat(44)+'bool Ready()=>input.Enabled;');
  writeFileSync(join(cwd,source),'bool Enabled => frame != resume;');
  const git=(...args)=>execFileSync('git',args,{cwd,windowsHide:true,encoding:'utf8'}).trim();
  git('add','Assets');
  git('-c','user.name=test','-c','user.email=test@example.invalid','commit','-qm','input');
  const head=git('rev-parse','HEAD');
  const rows=[{...tasks[0],writePaths:[check]},{...tasks[1],writePaths:[source]}];
  state.repositoryProfile={engine:'unity'};
  state.taskPlan.tasks=rows;
  state.taskLedger=structuredClone(rows);
  state.pendingRecovery={...state.pendingRecovery,head,joint:true};
  state.recoveryLog[0].head=state.brownfield.headCommitSha=head;
  state.reworkConvergence.current={head,repeatCount:1,narrowedTasks:['QA'],targets:[check]};
  let peers=0,turn=0;
  ctx.resolveDiagnosticReview=()=>({chat:async()=>{
    peers++;
    return answer({action:'advise',reason:'check the resume frame'});
  }});
  ctx.resolveSupervisor=()=>({chat:async({messages})=>{
    const input=JSON.parse(messages.at(-1).content);
    assert.match(input.independentAdvice,/resume frame/u);
    if (++turn===1) return answer({action:'inspect',paths:[check]});
    assert.match(input.more.find(s=>s.file===check).text,/input.Enabled/u);
    if (turn===2) return answer({action:'repair',taskIds:['QA'],reason:'investigate only',assignments:[
      {taskId:'QA',writePaths:[]},{taskId:'QA',writePaths:[]}]});
    if (turn===3) return answer({action:'inspect',paths:[check,source]});
    assert.match(input.more.find(s=>s.file===source).text,/frame != resume/u);
    return answer({...recall,files:[source]});
  }});
  const [card]=await planRepairCards(ctx,rows,check+':155 failed',head);
  assert.equal(peers,1);
  assert.equal(turn,4);
  assert.deepEqual(card.writePaths,[source]);
  assert.equal(card.exactWrites,true);
  const scope=workerWriteScope({engine:'unity',existingPaths:[]},card,card.writePaths);
  assert.equal(scope.isAllowed(source),true);
  assert.equal(scope.isAllowed(source+'.meta'),false);
  assert.equal(scope.isAllowed('Assets/Scripts.meta'),false);
  assert.equal(card.owner,'Chen');
  assert.equal(card.baseCommit,head);
  assert.equal(state.taskLedger.length,2);
});

test('a targeted consultation after inspection shares evidence and cannot request another peer',async t=>{
  const ctx=fixture(t);
  ctx.resolveDiagnosticReview=()=>{};
  let calls=0;
  const run=()=>diagnose(ctx,tasks,'failed',async(_,prompt,input,peer)=>{
    if (++calls===1) return {action:'inspect',paths:[file]};
    if (calls===2) return {action:'consult',question:'why reset?'};
    if (peer) {
      assert.match(input.more[0].text,/gate.reset/u);
      return {action:'advise',reason:'check reset'};
    }
    return {action:'consult',question:'repeat'};
  });
  await assert.rejects(run(),/暂停|独立/u);
  assert.equal(calls,4);
});

test('the restricted roster cannot grant a hidden owner path as an amendment or cross a frozen baseline',async t=>{
  const ctx=fixture(t);
  const head=ctx.state.brownfield.headCommitSha;
  const run=()=>planRepairCards(ctx,tasks,testFile+' failed',head);
  ctx.resolveSupervisor=()=>({chat:async()=>answer({action:'repair',reason:'transfer',taskIds:['QA'],
    scopeAmendments:[{taskId:'QA',addPaths:[file],rationale:'take over',evidence:'trace'}]})});
  await assert.rejects(run(),/归属/u);
  assert.equal(ctx.state.scopeAmendments.at(-1).approved,false);
  ctx.state.supervisorMemory={sources:[{file,commit:head}]};
  ctx.requirements='不得修改 src/gate.js';
  ctx.resolveSupervisor=()=>({chat:async()=>answer(recall)});
  await assert.rejects(run(),/受保护/u);
  assert.equal(ctx.state.repairSequence,undefined);
});

test('a narrowed repair cannot take another card via a subdirectory assignment',async t=>{
  const ctx=fixture(t);
  const path='src/internal/owned.js';
  const rows=[tasks[1],{id:'Hidden',owner:'other',fixedOwner:true,writePaths:[path]}];
  ctx.state.reworkConvergence.current.narrowedTasks=['Gate'];
  ctx.state.reworkConvergence.current.targets=[file];
  ctx.state.taskPlan.tasks=rows;
  ctx.resolveSupervisor=()=>({chat:async()=>answer({...repair,assignments:[{taskId:'Gate',writePaths:[path]}]})});
  await assert.rejects(planRepairCards(ctx,rows,file+' failed',ctx.state.brownfield.headCommitSha),/归属/u);
  assert.equal(ctx.state.repairSequence,undefined);
});

test('one correction shared with scope rejection, no forced retry on hold, cancellation or budget exhaustion',async()=>{
  const ctx={state:{brownfield:{headCommitSha:'abc'}},run:{dispatchPolicy:'supervisor-v1'},ac:new AbortController()};
  const broken={...repair,taskIds:['unknown']};
  let count=0;
  await assert.rejects(diagnose(ctx,tasks,'failed',async()=>++count===1?broken:
    {...repair,assignments:[{taskId:'Gate',writePaths:['../outside']}]}),/写入范围/u);
  assert.equal(count,2);
  await assert.rejects(diagnose(ctx,tasks,'failed',async()=>{count++;return {action:'hold',reason:'need approval'};}),/need approval/u);
  assert.equal(count,3);
  ctx.run.repairLimits={maxModelCalls:1};
  await assert.rejects(diagnose(ctx,tasks,'failed',async()=>{
    reserveModelCall(ctx.run,ctx.state);
    return broken;
  }),{code:'repair_budget_exhausted'});
  assert.equal(ctx.state.modelStarts,1);
  await assert.rejects(diagnose(ctx,tasks,'failed',async()=>{count++;ctx.ac.abort();return broken;}),{name:'AbortError'});
  assert.equal(count,4);
});
