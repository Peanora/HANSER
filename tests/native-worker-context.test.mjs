import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { createNativeCoder, createNativeReader, createNativeSessions } from '../desktop/cli/native-coder.mjs';
import { runAntigravity } from '../desktop/cli/antigravity.mjs';
import { allocateRepairCards, waveCards } from '../lib/agentic/workflow/task-ledger.mjs';
import { buildBrownfieldMessages } from '../lib/agentic/brownfield/messages.mjs';
import { runNativeBrownfield } from '../lib/agentic/brownfield/native.mjs';

const launch = { key:'agy', command:process.execPath, prefix:[] };
const model='test-neon';
const messages=[{role:'user',content:'check the button'}];
const run={projectId:'p',id:'r'};

async function fakeCli(t) {
  const root=await mkdtemp(path.join(tmpdir(),'worker-context-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const script=path.join(root,'fake.cjs');
  await writeFile(script, String.raw`
    const request=JSON.parse(require('node:fs').readFileSync(0,'utf8'));
    const resumed=process.argv.includes('--resume');
    const emit=event=>console.log(JSON.stringify({conversation_id:'local-context-seat',...event}));
    emit({event:'init',init:{permission_mode:'proceed-in-sandbox'}});
    emit({event:'result',result:{status:'SUCCESS',response:JSON.stringify({resumed,prompt:request.message.content}),usage:{input_tokens:1,output_tokens:1}}});
  `);
  return {...launch,prefix:[script]};
}

test('real Antigravity adapter chooses a fresh isolated worker or reader before prompt construction',async t=>{
  const cli=await fakeCli(t);
  const root=await mkdtemp(path.join(tmpdir(),'ctx-src-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  await writeFile(path.join(root,'button.js'),'before');
  const sessions=createNativeSessions();
  sessions.acquireSeat=()=>({conversationId:'old-seat',handoffSummary:'handoff-record',memoryContext:'remember-record',release(){}});
  const common={launch:cli,model,run,nativeSessions:sessions};
  const writer=createNativeCoder(common);
  const reader=createNativeReader({...common,role:'review',scope:{nodeId:'review',files:[{path:'button.js',content:'before'}]}});
  const writerResult=await writer.chat({purpose:'coding',messages,nativeTask:{taskId:'task',workspace:root,canWrite:()=>true}});
  const readerResult=await reader.chat({purpose:'review',messages,jsonMode:true});
  for (const result of [writerResult,readerResult]) {
    const data=JSON.parse(result.content);
    assert.equal(data.resumed,false);
    assert.doesNotMatch(data.prompt,/Session context: continuing/u);
    assert.match(data.prompt,/remember-record/u);
    assert.match(data.prompt,/handoff-record/u);
    assert.equal(result.receipt.sessionMode,'fresh_snapshot');
    assert.doesNotMatch(JSON.stringify(result.receipt),/old-seat|remember-record|handoff-record/u);
  }
  assert.match(JSON.parse(readerResult.content).prompt,/Read-only/u);
});

async function readWithCli(t,key,conversationId) {
  const root=await mkdtemp(path.join(tmpdir(),'ctx-cli-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const script=path.join(root,'fake.cjs');
  await writeFile(script, String.raw`
    const args=process.argv;
    const arg=name=>args.includes(name)?args[args.indexOf(name)+1]:null;
    const prompt=require('node:fs').readFileSync(0,'utf8');
    const text=JSON.stringify({prompt,session:arg('--session')||arg('--resume'),tools:arg('--tools'),
      policy:!!arg('--admin-policy'),auto:args.includes('--auto')});
    const emit=row=>console.log(JSON.stringify(row));
    switch(args[2]){
      case 'gemini':emit({type:'result',status:'success',response:text});break;
      case 'pi':emit({type:'agent_end',messages:[{role:'assistant',stopReason:'stop',content:[{type:'text',text}]}]});break;
      case 'opencode':
        if(args.includes('--auto')) emit({type:'error',message:'MALFORMED_TOOL_CALL'});
        else { emit({type:'text',part:{text}}); emit({type:'step_finish',part:{reason:'stop'}}); }
    }
  `);
  const sessions=createNativeSessions();
  let nextId;
  sessions.acquireSeat=()=>({conversationId,handoffSummary:'handoff-record',memoryContext:'remember-record',release(id){nextId=id;}});
  const reader=createNativeReader({launch:{...launch,key,prefix:[script,key]},model,run,nativeSessions:sessions,
    role:'review',scope:{nodeId:'review',files:[{path:'button.js',content:'before'}]}});
  const result=await reader.chat({purpose:'review',messages,jsonMode:true});
  return {...JSON.parse(result.content),nextId};
}

function assertFresh(data) {
  assert.doesNotMatch(data.prompt,/Session context: continuing/u);
  assert.match(data.prompt,/remember-record/u);
  assert.match(data.prompt,/handoff-record/u);
  assert.equal(data.session,null);
  assert.equal(data.nextId,null);
}

test('Gemini CLI ignores unsupported UUIDs without losing the handoff and still supports valid indices',async t=>{
  const data=await readWithCli(t,'gemini','8be816fa-9f30-45da-aa90-4202acba4d75');
  assertFresh(data);
  assert.equal(data.policy,true);
  const continued=await readWithCli(t,'gemini','2');
  assert.equal(continued.session,'2');
  assert.match(continued.prompt,/Session context: continuing/u);
});

test('Pi CLI rejects an invalid seat before omitting context and keeps read-only restrictions',async t=>{
  const data=await readWithCli(t,'pi','inside.jsonl');
  assertFresh(data);
  assert.equal(data.tools,'read,grep,find,ls');
});

test('OpenCode text-only recovery after a malformed tool call restores context and forgets the old ID',async t=>{
  const data=await readWithCli(t,'opencode','ses-old');
  assertFresh(data);
  assert.equal(data.auto,false);
  assert.match(data.prompt,/Text-only fallback/u);
});

function terminal(id='worker-context-sticky',response='ok'){
  const events=[
    {event:'init',conversation_id:id,init:{permission_mode:'proceed-in-sandbox'}},
    {event:'result',conversation_id:id,result:{status:'SUCCESS',response,usage:{input_tokens:1,output_tokens:1}}},
  ];
  return {terminationConfirmed:true,exitCode:0,stdout:events.map(e=>JSON.stringify(e)).join('\n')};
}

test('unbound, mismatched directories and startup retry never send the stale continuation prompt',async()=>{
  const seen=[];
  const invoke=(cwd,id)=>runAntigravity({launch,model,cwd:path.join(tmpdir(),cwd),native:true,
    prompt:'continued',freshPrompt:'fresh memory',resumeConversationId:id,env:process.env,
    run:async (_cmd,args,opts)=>{
      seen.push([args.includes('--resume'),JSON.parse(opts.input).message.content]);
      return terminal('worker-context-sticky',seen.length===2?'[]':'ok');
    }});
  await invoke('persistent-a','unbound-id');
  await invoke('persistent-a','worker-context-sticky');
  await invoke('persistent-b','worker-context-sticky');
  assert.deepEqual(seen,[[false,'fresh memory'],[true,'continued'],[false,'fresh memory'],[false,'fresh memory']]);
});

const head='a'.repeat(40),previous='b'.repeat(40);
const primary='Assets/Scripts/Ui.cs',other='Assets/Scripts/Other.cs',testFile='Assets/Tests/PlayMode/CheckUi.cs';
const task={id:'T1',title:'UI',owner:'ui',writePaths:[primary]};
function fixture() {
  const diagnostics='- FAIL Scene.Hud: [unity-case PlayMode]\nExpected: enabled\nBut was: disabled\n'+primary+':17\npassword=must-not-leak\nD:\\private\\host\n- FAIL Other.Scene: unwanted\n'+other+':50';
  return {repositoryProfile:{engine:'unity'},testFiles:[testFile],
    onboarding:{manifest:{protectedPaths:[testFile]}},frozenTestPaths:['scripts/check.mjs'],
    brownfield:{headCommitSha:head,diff:{headCommitSha:head,baseCommitSha:previous,changedFiles:[primary,other],
      statSummary:primary+' | 3 ++-\n'+other+' | 2 --',
      patch:'diff --git a/'+primary+' b/'+primary+'\n@@ -1 +1,2 @@\n-removed\n+inserted\n+inserted\n'},
      testResult:{ok:false,commitSha:head,actualExecuted:true,executionId:'current-exec',worktreeDirty:false,diagnostics}},
    taskLedger:[{id:'T1',integrationCommit:head,writtenFiles:[primary,other]}],
    directorLog:[{head:previous,reason:'已排除：stale explanation'},{head,reason:'已排除：层级遮挡'}]};
}
const planned=(state)=>allocateRepairCards({state},[task,{id:'T2',title:'other',writePaths:[other]}],'retry',head)[0];
function workerMessages(worker,baseCommitSha,requirements='保留原需求') {
  return buildBrownfieldMessages({worker,taskPlan:{tasks:[worker]},inspection:{techStack:'unity',existingPaths:[]},
    worktree:{baseCommitSha},requirements,allowedWritePaths:worker.writePaths});
}
const packet=(worker,baseCommitSha=head)=>JSON.parse(workerMessages(worker,baseCommitSha)[1].content).repairHandoff;
test('repair cards and follow-up waves forward only current, relevant failure and file evidence',()=>{
  const state=fixture();
  const card=planned(state);
  const wave=waveCards(state,{id:'W1',baseCommit:head,reason:'retry',tasks:[task,{id:'T2',writePaths:[other]}]})[0];
  for(const entry of [card,wave]){
    const info=packet(entry);
    assert.equal(info.candidate,head);
    assert.equal(info.executionId,'current-exec');
    assert.deepEqual(info.changes,[{base:previous,files:[{path:primary,linesChanged:3}]}]);
    const text=JSON.stringify(info);
    assert.match(text,/Scene\.Hud/u);
    assert.match(text,/Expected: enabled/u);
    assert.match(text,/But was: disabled/u);
    assert.match(text,/Ui\.cs/u);
    assert.match(text,/层级遮挡/u);
    assert.match(text,/CheckUi\.cs/u);
    assert.doesNotMatch(text,/Other\.cs|Other\.Scene|unwanted|must-not-leak|private|stale explanation|inserted/u);
    assert.deepEqual(entry.writePaths,[primary]);
    assert.ok(text.length<=2400);
    assert.equal(packet(entry,previous),undefined);
  }
  assert.equal(packet(task),undefined);
});

test('unbound or skipped evidence cannot become a current diagnosis, oversized lists stay bounded',()=>{
  for (const change of [{commitSha:previous},{actualExecuted:false},{worktreeDirty:true},{skipped:true}]) {
    const state=fixture();
    Object.assign(state.brownfield.testResult,change);
    state.brownfield.diff.headCommitSha=previous;
    state.taskLedger[0].integrationCommit=previous;
    state.frozenTestPaths=Array.from({length:100},(_,i)=>'Assets/Tests/'+i+'a'.repeat(450)+'.cs');
    const info=packet(planned(state));
    assert.ok(info);
    const text=JSON.stringify(info);
    assert.ok(text.length<=2400);
    assert.doesNotMatch(text,/current-exec|Scene\.Hud|Expected: enabled|But was: disabled/u);
  }
  const state=fixture();
  state.brownfield.testResult.executionId='x'.repeat(3000);
  const info=packet(planned(state));
  assert.ok(JSON.stringify(info).length<=2400);
  assert.equal(info.failures,undefined);
  state.brownfield.headCommitSha=previous;
  const reused=waveCards(state,{id:'W2',baseCommit:head,reason:'retry',tasks:[planned(fixture())]})[0];
  assert.equal(packet(reused),undefined);
});

test('long requirements preserve the current repair handoff through the native worker CLI input',async t=>{
  const cli=await fakeCli(t);
  const root=await mkdtemp(path.join(tmpdir(),'ctx-repair-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  await writeFile(path.join(root,'README.md'),'project');
  const worker=planned(fixture());
  const request=workerMessages(worker,head,'长需求示例\n'.repeat(10000));
  const repairInput=JSON.parse(request[1].content);
  assert.ok(repairInput.repairPacket);
  assert.equal(repairInput.incrementalRequirements,undefined);
  assert.equal(repairInput.specSummary,undefined);
  assert.equal(repairInput.experienceContract,undefined);
  assert.deepEqual(repairInput.repairPacket.writePaths,worker.writePaths);
  assert.deepEqual(repairInput.repairPacket.acceptance,worker.acceptance);
  const toolState={worktreePath:root,hostVerification:true,repairCard:true,allowUnchanged:true,allowedWritePaths:worker.writePaths};
  await runNativeBrownfield({llm:createNativeCoder({launch:cli,model,run,nativeSessions:createNativeSessions()}),
    messages:request,receipts:[],toolState,taskId:worker.id,owner:worker.owner});
  const {prompt}=JSON.parse(toolState.finishedSummary);
  const line=prompt.split('\n').find(v=>v.startsWith('{"repairHandoff":'));
  assert.ok(line);
  const actual=JSON.parse(line);
  assert.deepEqual(actual.repairHandoff,worker.repairHandoff);
  assert.deepEqual(actual.allowedWritePaths,[primary]);
  assert.match(actual.repairHandoff.failures[0].diagnostic,/Expected: enabled.*But was: disabled/u);
  t.diagnostic('CLI input chars '+prompt.length+', handoff '+JSON.stringify(actual.repairHandoff).length);
});
