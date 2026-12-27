import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import {mkdtemp,mkdir,rm,writeFile,readFile,symlink} from 'node:fs/promises';
import {runRepoVerifyCommand} from '../lib/agentic/brownfield.mjs';
import {reviewCandidateAndTests} from '../lib/agentic/acceptance/review.mjs';
import {buildReviewScope} from '../lib/agentic/review/scope.mjs';
import {selectReReviewSeats} from '../lib/agentic/review/re-review.mjs';
import {classifyContractArtifact,validateTaskExecutionContracts} from '../lib/agentic/planning.mjs';
import {resolveDesignReviewReworkTarget} from '../lib/agentic/workflow/brownfield-runner.mjs';
import {computeFailureSignature,convergenceFeedback} from '../lib/agentic/workflow/rework-convergence.mjs';
import {mcpTimings} from '../lib/agentic/workflow/brownfield-nodes.mjs';

const seats=['code_maintainability','security_architecture','business_consistency','test_ux_adequacy'].map(id=>({id}));
function selection(files,modify=()=>{}) {
  const prior={runId:'run',candidateCommit:'old',attempt:1,seats:seats.map(({id})=>({
    seatId:id,verdict:'pass',blockingCount:0,issues:[],complete:true,checklistStatus:'provided',
    checklist:[{item:'read',note:'checked',status:'pass'}],durationMs:300,
  }))};
  const opts={attempt:2,parallelSeats:true,reviewIdentity:{runId:'run'}};
  const scope=buildReviewScope({previousFiles:[{path:'same.cs',content:'same'}],baseCommit:'old',
    candidateCommit:'new',candidateFiles:[{path:'same.cs',content:'same'},...files]});
  modify(prior,opts,scope);
  return selectReReviewSeats(seats,scope,opts,prior);
}

test('only valid unaffected seats inherit on narrow test-only delta',()=>{
  const files=[{path:'Assets/Tests/Foo.cs',content:'fix'}];
  const inherited=selection(files);
  assert.deepEqual([...inherited.keys()],['security_architecture','business_consistency']);
  const record=inherited.get('security_architecture');
  assert.ok(record.inherited);
  assert.equal(record.durationMs,0);
  assert.equal(record.inheritedFromCommit,'old');
  for (const patch of [{complete:false},{verdict:'fail'},{issues:[{severity:'blocking'}]},{checklist:[]}]) {
    assert.equal(selection(files,p=>Object.assign(p.seats[1],patch)).size,1);
  }
  assert.equal(selection([{path:'Gameplay/Foo.cs',content:'fix'}]).has('business_consistency'),false);
});

test('first, unrelated, broad, full and dangerous deltas require every seat',()=>{
  const files=[{path:'Tests/a.cs',content:'x'}];
  for (const change of [p=>{p.runId='other';},(_,o)=>{o.attempt=1;},p=>{p.seats=[];},
    (_,o,s)=>{s.mode='full';},p=>{p.candidateCommit='stale';}]) assert.equal(selection(files,change).size,0);
  assert.equal(selection([{path:'manifest.json',content:'x'}]).size,0);
  assert.equal(selection([{path:'Tests/a.cs',content:'x\n'.repeat(201)}]).size,0);
  assert.equal(selection(Array.from({length:5},(_,i)=>({path:i+'.cs',content:'x'}))).size,0);
});

test('same test names and compiler location survive order and line changes',()=>{
  const log='Assets/Game.cs(13,4): error CS1001\n- FAIL A.B: x\n- FAIL B.C: y';
  const input=stderr=>({failedNodeId:'coding',error:{code:'red'},testResult:{ok:false,stderr}});
  const sig=text=>computeFailureSignature(input(text));
  assert.equal(sig(log),sig(log.split('\n').reverse().join('\n').replace('13','77')));
  assert.notEqual(sig(log),sig(log.replace('CS1001','CS1002')));
  const logs=[];
  const ctx={tracer:{log(...args){logs.push(JSON.parse(args.at(-1)));}},state:{
    brownfield:{testResult:input(log).testResult,filesModified:['Assets/Game.cs']},
    taskPlan:{tasks:[{id:'T1',writePaths:['Assets/Game.cs']}]}}};
  assert.equal(convergenceFeedback(ctx,'coding',input(log).error),'');
  assert.match(convergenceFeedback(ctx,'coding',input(log).error),/重复失败收敛提示.*Game.cs/u);
  assert.equal(logs[1].repeatCount,1);
  assert.deepEqual(logs[1].narrowedTasks,['T1']);
});

test('known generated outputs skip writer checks, cycles and real sources remain guarded',()=>{
  for (const file of ['visual-qa/a.png','runtime-proof.json','Logs/run','Build/a','Builds/b','artifacts/file',
    'windows-receipt-x.json','player-receipt.json','test-results.xml','junit-2.xml','coverage.json']) {
    assert.equal(classifyContractArtifact(file),'runtime_artifact');
  }
  assert.equal(classifyContractArtifact('Assets/Game.cs'),'source_file');
  const tasks=[{id:'A',writePaths:['a.js'],acceptance:'visual-qa/runtime-proof.json'},
    {id:'B',writePaths:['visual-qa/runtime-proof.json'],dependsOn:['A']}];
  assert.deepEqual(validateTaskExecutionContracts({tasks}).adjustments,[]);
  tasks[0].dependsOn=['B'];
  assert.throws(()=>validateTaskExecutionContracts({tasks}),/cyclic/u);
});

test('planning-targeted rollback avoids spec unless a real spec finding exists',()=>{
  const route=f=>resolveDesignReviewReworkTarget({blockingFindings:[f]},new Set(['spec','planning','design_review']));
  for (const target of ['tasks','planning','writePaths','dependencies','runtime_artifact','test_matrix']) {
    assert.equal(route({target,id:'DR-P10',detail:'task ownership'}),'planning');
  }
  assert.equal(route({target:'tasks',id:'DR-P03'}),'spec');
  assert.equal(route({target:'spec.requirements'}),'spec');
});

test('MCP timings preserve separate materialization and restore measurements',()=>{
  assert.deepEqual(mcpTimings({materializeMs:12,cacheRestoreMs:8,mcpUnityBootMs:123,mcpVerifyMs:5},500),
    {materializeMs:12,mcpCacheRestoreMs:8,mcpUnityBootMs:123,mcpVerifyMs:5});
});

test('isolated command sees declared junction and cleanup leaves pool and worktree intact',async t=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'tf-mounted-'));
  t.after(()=>rm(root,{recursive:true,force:true,maxRetries:4}));
  const cwd=path.join(root,'repo'),pool=path.join(root,'pool');
  await mkdir(pool);
  await mkdir(path.join(cwd,'.hanser'),{recursive:true});
  await writeFile(path.join(pool,'keep'),'original');
  await writeFile(path.join(cwd,'local'),'live');
  await writeFile(path.join(cwd,'.hanser/project.json'),JSON.stringify({externalAssets:[{mount:'ExternalAssets',source:pool,readOnly:true}]}));
  await symlink(pool,path.join(cwd,'ExternalAssets'),'junction');
  await writeFile(path.join(cwd,'run-unity-tests.mjs'),[
    "import {lstatSync,readFileSync,writeFileSync} from 'node:fs';",
    "if(!lstatSync('ExternalAssets').isSymbolicLink()) throw Error('copied pool');",
    "writeFileSync('local','probe'); console.log(readFileSync('ExternalAssets/keep','utf8'));",
  ].join('\n'));
  const result=await runRepoVerifyCommand(cwd,'node run-unity-tests.mjs',{runSource:'coding',skipFastUnityCompile:true});
  assert.ok(result.ok,result.stderr);
  assert.match(result.stdout,/original/u);
  assert.equal(await readFile(path.join(cwd,'local'),'utf8'),'live');
  assert.equal(await readFile(path.join(pool,'keep'),'utf8'),'original');
});

test('two actual review rounds retain four verdicts with only two fresh seat calls',async()=>{
  let calls=0;
  const llm={chat:async()=>{
    calls++;
    return {content:JSON.stringify({verdict:'pass',issues:[],checklist:[{item:'scope',note:'read',status:'pass'}]}),receipt:{durationMs:1}};
  }};
  const tracer={log(){},recordPrompt(){}};
  const review=attempt=>reviewCandidateAndTests({llm,tracer,parallelSeats:true,attempt,round:attempt,
    requirements:'test',reviewIdentity:{runId:'run'},candidateCommit:String(attempt).repeat(40),baseCommit:'base',
    sourceHash:String(attempt).repeat(64),httpTestCode:'',browserTestCode:'',
    executionResult:{allPassed:true,http:{},browserSuite:{}},
    candidateFiles:[{path:'Tests/example.mjs',content:'export const value='+attempt+';'}]});
  const first=await review(1);
  assert.ok(first.complete);
  assert.equal(calls,4);
  const second=await review(2);
  assert.equal(calls,6);
  assert.equal(second.seats.length,4);
  assert.equal(second.seats.filter(s=>s.inherited).length,2);
  assert.ok(second.complete);
});

test('Node spec reporter groups identical failures across durations but keeps distinct test names', () => {
  const signature = message => computeFailureSignature({
    failedNodeId: 'coding', error: { code: 'coding_verification_failed', message },
  });
  const first = signature('集成测试失败 ✖ calculate: total (1.8581ms)');
  assert.equal(first, signature('集成测试失败 ✖ calculate: total (3.1557ms)'));
  assert.notEqual(first, signature('集成测试失败 ✖ calculate: tax (1.8581ms)'));
  assert.notEqual(first, signature('集成测试失败 ✖ calculate: total (1.8581ms)\n✖ second failure (3ms)'));
});
