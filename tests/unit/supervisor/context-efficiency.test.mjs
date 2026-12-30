import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { SqliteLedger } from '../../../lib/core/sqlite-store.mjs';
import { buildSupervisorContextBundle, resolveAuthoritativeFacts } from '../../../lib/agentic/workflow/supervisor-context.mjs';
import { runSupervisorAgent } from '../../../lib/agentic/workflow/supervisor-agent.mjs';

const head='a'.repeat(40);
const row=(id,extra={})=>({kind:'test_case',factId:id,runId:'run',gitCommit:head,status:'active',
  payload:{scenario:'check '+id,expectedResult:'ok '.repeat(50)}, ...extra});
function context(n=21) {
  const state={
    supervisorFacts:Array.from({length:n},(_,i)=>row('TC-'+(i+1))),
    taskPlan:{tasks:Array.from({length:8},(_,i)=>({id:'TASK-'+i,title:'Task '+i,description:'do work '.repeat(250),
      writePaths:['src/'+i+'.cs'],acceptance:['x'.repeat(700)]}))},
    brownfield:{headCommitSha:head,testResult:{commitSha:head,ok:false,actualExecuted:true,exitCode:1,
      diagnostics:'- FAIL Game.Tests.TryMove: Expected 2 but was 1',stderr:'failure\n'.repeat(200)}},
  };
  return {state,ac:new AbortController(),tracer:{log(){}},runId:'run',projectId:'project',graph:{sourceCommit:head}};
}
function talk(ctx,answer,options={}) {
  let turn=0;
  const llm={chat:async({messages})=>{
    const body=JSON.parse(messages.at(-1).content);
    return {content:JSON.stringify(answer(turn++,body,messages[0].content)??{action:'hold',reason:'done'})};
  }};
  return runSupervisorAgent(ctx,{llm,prompt:'test',revision:{commit:head},input:{},...options});
}
const query=(fields={})=>({tools:[{name:'query_facts',...fields}]});
const result=body=>JSON.parse(body.observations.at(-1).result.result);

test('selectors rank before limits, absent IDs never return unrelated facts, run and commit still filter',()=>{
  const ctx=context(240);
  const find=opts=>resolveAuthoritativeFacts(ctx,{limit:1,...opts});
  const list=ctx.state.supervisorFacts;
  list.push(row('TC-final',{payload:{path:'src/z.cs',testId:'T-final',title:'move crashed'}}),
    row('wrong',{runId:'else'}),row('old',{gitCommit:'stale'}),row('gone',{status:'invalidated'}));
  for (const key of ['TC-1','TC-2','TC-239','TC-240','TC-final']) {
    assert.equal(find({testIds:[key]}).facts[0]?.factId,key);
  }
  for (const testId of ['unknown','TC-0','wrong','old','gone']) {
    assert.equal(find({testIds:[testId],requireCommitMatch:true}).status,'missing_evidence');
  }
  for (const opts of [{files:['src/z.cs']},{failureTerms:['move crashed']},{tests:['T-final']}]){
    assert.equal(find(opts).facts[0]?.factId,'TC-final');
  }
  assert.equal(find({taskId:'other',testIds:['TC-final']}).facts.length,0);
  const testIds=Array.from({length:21},(_,i)=>'TC-'+(i+1));
  assert.equal(find({testIds,limit:21}).facts.length,21);
});

test('tasks are selected as a union and an explicit empty test lookup remains missing',()=>{
  const ctx=context(0);
  ctx.state.supervisorFacts=['A','B','BB'].map(taskId=>row('case-'+taskId,{taskId}));
  const bundle=buildSupervisorContextBundle(ctx,{taskIds:['A','B']});
  assert.deepEqual([...bundle.fact_ids].sort(),['case-A','case-B']);
  assert.equal(buildSupervisorContextBundle(ctx,{testIds:['missing']}).status,'missing_evidence');
});

test('SQLite results outside the first page remain searchable without widening the visible page',async t=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'ctx-facts-'));
  const store=new SqliteLedger(path.join(dir,'test.sqlite')).open();
  t.after(async()=>{store.close();await rm(dir,{recursive:true,force:true,maxRetries:3});});
  const ctx=context(0);
  ctx.store=store;
  const rows=Array.from({length:530},(_,i)=>row('TC-'+String(i).padStart(4,'0'),{versionHash:'v'+i,links:{}}));
  store.replaceRunFacts('project','run',rows);
  const match=resolveAuthoritativeFacts(ctx,{testIds:['TC-0529'],limit:1});
  assert.deepEqual(match.facts.map(f=>f.factId),['TC-0529']);
});

test('bundle keeps the active fault and evidence ahead of a long static assignment',()=>{
  const ctx=context();
  ctx.state.supervisorFacts.push(row('BUG-1',{kind:'defect',unresolvedChecks:['movement assertion']}));
  const bundle=buildSupervisorContextBundle(ctx,{maxChars:4200});
  assert.ok(bundle.fact_ids.includes('BUG-1'));
  assert.ok(bundle.fact_ids.length>=4);
  assert.match(bundle.unresolved_checks.join(' '),/movement assertion/);
  assert.equal(bundle.budget.serialized_chars,JSON.stringify(bundle).length);
  assert.ok(bundle.budget.serialized_chars<=4200);
  assert.ok(bundle.summary.includes(String(bundle.facts.length)+' 条'));
});

test('fact pages are valid JSON, join exactly and only delivered rows are observed',async()=>{
  const ctx=context();
  const requested={kinds:['test_case'],limit:16};
  const wanted=resolveAuthoritativeFacts(ctx,requested).facts;
  const found=[];
  await talk(ctx,(turn,body)=>{
    if(!turn) return query(requested);
    const page=result(body);
    assert.ok(body.observations.at(-1).result.result.length<=3200);
    found.push(...page.facts);
    assert.deepEqual(body.memory.observedFactIds,found.map(x=>x.factId));
    if(page.nextCursor) return query({cursor:page.nextCursor});
  });
  assert.deepEqual(found,wanted);
  assert.deepEqual(ctx.state.supervisorMemory.observedFactIds,wanted.map(x=>x.factId));
});

test('a rejected follow-up request does not leave unconfirmed evidence in shared memory',async()=>{
  const ctx=context();
  await assert.rejects(talk(ctx,turn=>{
    if(!turn) return query({ids:['TC-21']});
    throw Error('request blocked before dispatch');
  }),/request blocked/);
  assert.equal(ctx.state.supervisorMemory.observedFactIds,undefined);
});

test('a directory is not evidence and a stale cursor cannot cross sessions',async()=>{
  const ctx=context(90);
  let cursor;
  await talk(ctx,(turn,body)=>{
    if(!turn)return query({mode:'index',limit:90,kinds:['test_case']});
    const page=result(body);
    assert.ok(page.index.length>=10);
    cursor=page.nextCursor;
    assert.ok(cursor);
    assert.ok(!ctx.state.supervisorMemory.observedFactIds?.length);
    assert.ok(page.index.every(x=>x.factId&&!x.payload));
  });
  await talk(ctx,(turn,body)=>{
    if(!turn)return query({cursor});
    assert.equal(result(body).status,'missing_evidence');
  });
});

test('one oversized fact has bounded resumable fragments and no false read markers',async()=>{
  const ctx=context(0);
  const fact=row('TC-long',{payload:{text:'"long\n'.repeat(620)}});
  ctx.state.supervisorFacts=[fact];
  let raw='';
  await talk(ctx,(turn,body)=>{
    if(!turn)return query({ids:['TC-long']});
    const page=result(body);
    assert.ok(body.observations.at(-1).result.result.length<=3200);
    assert.equal(page.fragment.offset,raw.length);
    raw+=page.fragment.text;
    assert.ok(!ctx.state.supervisorMemory.observedFactIds?.length);
    if(page.nextCursor)return query({cursor:page.nextCursor});
  });
  assert.deepEqual(JSON.parse(raw),fact);
});

test('the tool turn counter does not change the system prefix, archived read-only observations can be recovered',async()=>{
  const ctx=context();
  let system,first,handle;
  await talk(ctx,(turn,body,prefix)=>{
    if(!turn){system=prefix;return {tools:[{name:'test_log',field:'stderr',limit:1300}]};}
    assert.equal(prefix,system);
    if(turn===1){first=result(body);return {tools:[{name:'environment'}]};}
    if(turn===2){
      const archived=body.observations.find(o=>o.handle);
      handle=archived.handle;
      assert.ok(!JSON.stringify(archived).includes('failure\\n'));
      return {tools:[{name:'recall_observation',handle}]};
    }
    assert.deepEqual(result(body),first);
  });
});

test('a failure snapshot shows the failing assertion, original owner and related paths without another search',async()=>{
  const ctx=context();
  const file='src/Move.cs';
  ctx.state.taskPlan.tasks=[{id:'TASK-A',owner:'developer',writePaths:[file]}];
  ctx.state.brownfield.diff={changedFiles:[...Array.from({length:56},(_,i)=>'docs/'+i+'.md'),file]};
  ctx.state.brownfield.testResult.stderr='src/Move.cs:72\npassword=not-for-the-model\n';
  await talk(ctx,(turn,body)=>{
    if(!turn)return {tools:[{name:'inspect_failure'}]};
    const info=result(body);
    assert.ok(info.diagnosticOnly);
    assert.match(JSON.stringify(info),/TryMove/);
    assert.match(JSON.stringify(info),/TASK-A/);
    assert.doesNotMatch(JSON.stringify(info),/not-for-the-model/);
    assert.ok(JSON.stringify(info).length<=3200);
  });
});

test('an evicted readonly query can run again, but an expired handle cannot cross calls',async()=>{
  const ctx=context(), read={name:'test_log',field:'stderr',limit:1300};
  let archived, first;
  await talk(ctx,(turn,body)=>{
    if(!turn) return {tools:[read]};
    if(turn===1){first=result(body);return {tools:[{name:'environment'}]};}
    if(turn===2){
      archived=body.observations[0].handle;
      assert.ok(archived);
      return {tools:Array.from({length:12},(_,offset)=>({name:'test_log',offset,limit:120}))};
    }
    if(turn===3) return {tools:[read]};
    assert.deepEqual(result(body),first);
  });
  await talk(ctx,(turn,body)=>{
    if(!turn)return {tools:[{name:'recall_observation',handle:archived}]};
    assert.equal(result(body).status,'missing_evidence');
  });
});

test('isolated supervisor validation uses its own delivered facts and drops old candidate IDs',async()=>{
  const ctx=context(40);
  ctx.state.supervisorMemory={observedFactCommit:'other',observedFactIds:['stale']};
  await talk(ctx,(turn,body)=>{
    assert.deepEqual(body.memory.observedFactIds,turn ? ['TC-40'] : undefined);
    if(!turn)return query({ids:['TC-40']});
    assert.equal(result(body).facts[0].factId,'TC-40');
    return {action:'hold',reason:'ok',fact_ids:['TC-40']};
  },{isolateMemory:true,readonlyOnly:true});
  assert.deepEqual(ctx.state.supervisorMemory.observedFactIds,['stale']);
  await talk(ctx,(_turn,body)=>{assert.ok(!body.memory.observedFactIds);});
});

test('failure source hints use only the reviewed Git revision and reject stale receipts',async t=>{
  const repoPath=await mkdtemp(path.join(os.tmpdir(),'ctx-snapshot-'));
  t.after(()=>rm(repoPath,{recursive:true,force:true,maxRetries:3}));
  const git=(...args)=>execFileSync('git',args,{cwd:repoPath,encoding:'utf8',windowsHide:true}).trim();
  git('init','-q');
  await writeFile(path.join(repoPath,'Move.cs'),'line1\nint frozen = 1;\nline3\n');
  await writeFile(path.join(repoPath,'.env'),'do-not-surface\n');
  git('add','-f','Move.cs','.env');
  git('-c','user.name=Tests','-c','user.email=test@example.invalid','commit','-qm','base');
  const commit=git('rev-parse','HEAD');
  await writeFile(path.join(repoPath,'Move.cs'),'line1\nint dirty = 2;\n');
  const ctx=context(), bf=ctx.state.brownfield;
  bf.headCommitSha=commit;
  bf.diff={changedFiles:['Move.cs','.env']};
  bf.testResult={commitSha:commit,ok:false,stderr:'Move.cs:2\n.env:1'};
  bf.supplementTest={head:commit,ok:false,candidateOutput:'supplement detail'};
  ctx.state.review={candidateCommit:'old',summary:'old review'};
  const inspect=check=>talk(ctx,(turn,body)=>{
    if(!turn)return {tools:[{name:'inspect_failure'}]};
    check(result(body));
  },{revision:{repoPath,commit}});
  await inspect(info=>{
    assert.match(info.sourceHints[0].text,/int frozen/);
    assert.equal(info.supplementFailure,'supplement detail');
    assert.doesNotMatch(JSON.stringify(info),/dirty|old review|do-not-surface/);
  });
  bf.testResult.commitSha='old';
  bf.supplementTest.head='old';
  await inspect(info=>{
    assert.equal(info.testStatus,'stale');
    assert.doesNotMatch(JSON.stringify(info),/int frozen|supplement detail|old review/);
  });
});
