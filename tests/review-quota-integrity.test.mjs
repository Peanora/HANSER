import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createCliConfig } from '../desktop/cli/model.mjs';
import { createAgenticLlm } from '../lib/agentic/llm.mjs';
import { classifyFailure } from '../lib/agentic/workflow/failure-policy.mjs';
import { evaluatePreReviewGate } from '../lib/agentic/workflow/review-gate.mjs';
import { handleBrownfieldRunError, initBrownfieldExecutionState } from '../lib/agentic/workflow/brownfield-runner/state.mjs';
import { createWorkflowControlHandlers } from '../lib/agentic/workflow/controls.mjs';

const exhausted = 'RESOURCE_EXHAUSTED (code 429): Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 25m58s.';
const messages = [{ role: 'user', content: 'Review this candidate.' }];

test('Gemini personal quota exhaustion is distinct from a transient 429', () => {
  for (const message of [exhausted,'You have exhausted your personal quota for this model.','Individual quota reached.']) {
    const verdict = classifyFailure({ error: Error(message), nodeId:'review' });
    assert.equal(verdict.failureClass,'quota_rate_limit');
    assert.equal(verdict.quotaExhausted,true);
    assert.equal(verdict.retryAfterMs,0);
    assert.equal(verdict.autoAction,'pause_for_human');
  }
  const temporary = classifyFailure({ error:Error('RESOURCE_EXHAUSTED (code 429): Requests per minute exceeded') });
  assert.equal(temporary.autoAction,'global_backoff');
  assert.equal(temporary.quotaExhausted,false);
  assert.equal(classifyFailure({code:'quota_exhausted', message:'HTTP 429'}).quotaExhausted,true);
});

test('transport retains a structured exhaustion signal without replaying or exposing the provider message', async () => {
  let attempts = 0;
  const llm = createAgenticLlm({
    config:{ baseUrl:'https://example.invalid/v1', model:'gemini-test' },
    fetchImpl:async () => {
      attempts++;
      return new Response(JSON.stringify({error:{code:429,status:'RESOURCE_EXHAUSTED',message:exhausted+' private-detail'}}),
        {status:429,headers:{'retry-after':'0'}});
    },
  });
  await assert.rejects(llm.chat({ messages }), error => {
    assert.equal(error.httpStatus,429);
    assert.doesNotMatch(error.message,/private-detail/u);
    assert.equal(classifyFailure({error}).quotaExhausted,true);
    return true;
  });
  assert.equal(attempts,1);
});

test('CLI token counts over the requested output budget do not assert truncation of a complete reply', async () => {
  const reply=JSON.stringify({verdict:'pass',issues:[]});
  const config=createCliConfig({key:'gemini',name:'Gemini',model:'gemini-test',command:process.execPath,prefix:[]},async()=>({
    exitCode:0,terminationConfirmed:true,stdout:JSON.stringify({
      response:reply,stats:{models:{gemini:{tokens:{prompt:101,candidates:9001}}}},
    }),
  }));
  const llm=createAgenticLlm({config});
  const res=await llm.chat({messages,role:'review',maxOutputTokens:6144});
  assert.equal(res.finishReason,'stop');
  assert.equal(res.receipt.outputTokens,9001);
  assert.equal(res.receipt.outputBudgetExceeded,true);
  assert.equal(res.content,reply);
});

test('complete Codex text is distinct from an over-budget action or a truncated API reply',async()=>{
  const response = '{"verdict":"pass","issues":[]}';
  const config = createCliConfig({key:'codex',name:'Codex',model:'fixture',command:process.execPath,prefix:[]},
    async (_file,args)=>({
      exitCode:0,terminationConfirmed:true,truncated:false,stderr:'',
      stdout:args[0]==='login' ? 'Logged in using ChatGPT' : [
        {type:'thread.started',thread_id:'x'},{type:'turn.started'},
        {type:'item.completed',item:{type:'agent_message',text:response}},
        {type:'turn.completed',usage:{input_tokens:100,output_tokens:6200}},
      ].map(e=>JSON.stringify(e)).join('\n'),
    }));
  const res = await createAgenticLlm({config}).chat({messages,role:'review',maxOutputTokens:6144});
  assert.equal(res.content,response);
  assert.equal(res.finishReason,'stop');
  assert.equal(res.receipt.outputBudgetExceeded,true);
  const http = createAgenticLlm({config:{baseUrl:'https://example.invalid/v1',model:'api-fixture'},
    fetchImpl:async()=>Response.json({choices:[{finish_reason:'length',message:{content:'{"verdict":'}}],
      usage:{prompt_tokens:100,completion_tokens:8192}})});
  const partial = await http.chat({messages,role:'review',maxOutputTokens:8192});
  assert.equal(partial.finishReason,'length');
  assert.equal(partial.receipt.outputBudgetExceeded,undefined);
});

function fixture() {
  const run={id:'run-review',projectId:'project',createdAt:new Date().toISOString(),status:'running',currentNodeId:'review',
    brownfieldState:{},nodeTraces:{},artifacts:[],automaticDelivery:{}};
  const events=[];
  const engine={
    activeControllers:new Map(),pauseRequested:new Set(),
    store:{getRun:()=>({run}),listNodeAttempts:()=>[],appendAuditEvent() {}},
    persistRun:async(_projectId,_runId,update)=>update(run),
    emitSse:event=>events.push(event),
  };
  const tracer={snapshot:()=>({}),listArtifacts:()=>[],registerArtifact(){}};
  const pause=error=>handleBrownfieldRunError(engine,run.projectId,run.id,tracer,error);
  return {engine,run,events,pause};
}

test('personal quota exhaustion pauses the review, blocks other calls and leaves no automatic resume timer',async()=>{
  const {engine,run,events,pause}=fixture();
  let calls=0;
  engine.resolveLlm=()=>({async chat(){calls++;throw Error(exhausted);}});
  const {ctx}=initBrownfieldExecutionState(engine,{run,projectId:run.projectId,runId:run.id,project:{id:run.projectId}});
  const model=ctx.guardedResolveLlm('review',{nodeId:'review'});
  const failure=await model.chat({messages}).catch(e=>e);
  assert.equal(run.brownfieldState.rateLimitBackoff.quotaExhausted,true);
  await assert.rejects(model.chat({messages}),{code:'insufficient_quota'});
  assert.equal(calls,1);
  run.resumeAfter='stale';
  run.automaticDelivery.resumeAfter='stale';
  await pause(failure);
  assert.equal(run.status,'paused');
  assert.equal(run.pauseReason,'quota_exhausted');
  assert.equal(run.resumeAfter,undefined);
  assert.equal(run.automaticDelivery.resumeAfter,undefined);
  assert.equal(run.brownfieldState.rateLimitBackoff.quotaExhausted,true);
  assert.equal(events.at(-1).data.pauseReason,'quota_exhausted');
});

test('review budget exhaustion preserves the charged ledger without a provider retry or timer',async()=>{
  const {run,pause}=fixture();
  const ledger={calls:7};
  await pause(Object.assign(Error('review budget'),{code:'review_budget_exhausted',reviewBudgetLedger:ledger}));
  assert.equal(run.status,'paused');
  assert.equal(run.pauseReason,'review_budget_exhausted');
  assert.equal(run.automaticDelivery.pauseReason,run.pauseReason);
  assert.equal(run.resumeAfter,undefined);
  assert.deepEqual(run.brownfieldState.reviewBudgetLedger,ledger);
  assert.equal(run.brownfieldState.rateLimitBackoff,undefined);
});

test('explicit resume clears the provider stop without clearing spent review budget',async()=>{
  const {engine,run,pause}=fixture();
  const ledger={calls:20};
  run.brownfieldState.reviewBudgetLedger=ledger;
  await pause(Error(exhausted));
  // Stop the fixture at the persisted resume transition, before scheduling providers.
  engine.persistRun=async (_projectId,_runId,update)=>{
    update(run);
    throw Error('fixture-resume-persisted');
  };
  await assert.rejects(createWorkflowControlHandlers(engine).resumeRun(run.projectId,run.id),/fixture-resume-persisted/u);
  assert.equal(run.status,'running');
  assert.equal(run.pauseReason,undefined);
  assert.equal(run.brownfieldState.rateLimitBackoff,undefined);
  assert.deepEqual(run.brownfieldState.reviewBudgetLedger,ledger);
});

async function repository(t) {
  const root=await mkdtemp(path.join(os.tmpdir(),'review-assets-'));
  t.after(()=>rm(root,{force:true,recursive:true,maxRetries:3}));
  const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8',windowsHide:true}).trim();
  const write=(file,body)=>writeFile(path.join(root,file),body);
  const commit=()=>{
    git('add','-A');
    git('-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-qm','fixture');
    return git('rev-parse','HEAD');
  };
  git('init','-q');
  await mkdir(path.join(root,'Assets','Scripts'),{recursive:true});
  await write('.gitignore','*.meta\n');
  await write('Assets/Scripts/Old.cs','class Old {}');
  const baseCommitSha=commit();
  const gate=(headCommitSha,changedFiles)=>{
    const bf={worktreePath:root,baseCommitSha,headCommitSha,diff:{changedFiles}};
    const state={brownfield:bf,repositoryProfile:{engine:'unity'}};
    const ctx={runId:'fixture',run:{},graph:{nodes:[]},state};
    return evaluatePreReviewGate(ctx).checks.find(c=>c.id==='assets_and_meta');
  };
  return {git,write,commit,gate};
}

test('a web repository with a static assets folder needs no Unity metadata',()=>{
  const brownfield={diff:{changedFiles:['assets/favicon.svg']}};
  const state={brownfield,repositoryProfile:{engine:'other',productKind:'interactive_app'}};
  const gate=evaluatePreReviewGate({runId:'fixture',run:{},graph:{nodes:[]},state});
  assert.equal(gate.checks.find(c=>c.id==='assets_and_meta').status,'not_applicable');
});

test('review checks added Unity resources in the pinned Git tree even when legacy siblings and ignored disk metadata exist',async t=>{
  const {git,write,commit,gate}=await repository(t);
  const file='Assets/Scripts/New.cs';
  await write(file,'class New {}');
  const first=commit();
  const before=gate(first,[file]);
  assert.equal(before.status,'failed');
  assert.match(before.detail,/New\.cs/u);
  await write(file+'.meta','fileFormatVersion: 2\nguid: 1234\n');
  assert.deepEqual(gate(first,[file]),before);
  assert.equal(gate(first,[]).status,'failed');
  git('add','-f','--',file+'.meta');
  const second=commit();
  assert.equal(gate(second,[file,file+'.meta']).status,'passed');
  assert.deepEqual(gate(first,[file]),before);
  assert.equal(gate('0'.repeat(40),[file]).status,'failed');
});

test('an existing unpaired resource remains editable without exempting its whole directory',async t=>{
  const {write,commit,gate}=await repository(t);
  const file='Assets/Scripts/Old.cs';
  await write(file,'class Old { int field; }');
  assert.equal(gate(commit(),[file]).status,'passed');
});

test('frozen gate rejects metadata deletion while the asset remains and accepts paired deletion',async t=>{
  const {git,write,commit,gate}=await repository(t);
  const name='Assets/Scripts/角色.cs';
  await write(name,'class Character {}');
  await write(name+'.meta','fileFormatVersion: 2\nguid: 1234\n');
  git('add','-f','--',name+'.meta');
  const paired=commit();
  assert.equal(gate(paired,[name]).status,'passed');
  git('rm','-q','--',name+'.meta');
  assert.equal(gate(commit(),[name+'.meta']).status,'failed');
  git('rm','-q','--',name);
  assert.equal(gate(commit(),[name,name+'.meta']).status,'passed');
});
