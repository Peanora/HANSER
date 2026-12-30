import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {runSupervisorAgent} from '../lib/agentic/workflow/supervisor-agent.mjs';

async function fixture(t) {
  const repoPath=await mkdtemp(join(tmpdir(),'supervisor-compare-'));
  t.after(()=>rm(repoPath,{recursive:true,force:true,maxRetries:3}));
  const git=(...args)=>execFileSync('git',['-c','user.name=QA','-c','user.email=qa@example.invalid',
    '-c','core.autocrlf=false',...args],{cwd:repoPath,windowsHide:true,encoding:'utf8'}).trim();
  const save=(file,data)=>writeFile(join(repoPath,file),data);
  git('init','-q');
  await save('ui.js','// focus\n'.repeat(70)+'consumePress();\n');
  await save('empty.js','');
  await save('private.js','const apiKey = "hidden-in-base";');
  await save('.env','hidden-key');
  await save('secrets.json','hidden-value');
  await save('binary.js',Buffer.from([65,0,42]));
  await save('long.js','"\\\t'.repeat(1200));
  git('add','-f','.');
  git('commit','-qm','baseline');
  const sourceCommit=git('rev-parse','HEAD');
  await save('ui.js','// focus\n'.repeat(70)+'passPress();\n');
  await save('private.js','// removed secret');
  await save('new.js','newFunction();');
  git('add','-f','.');
  git('commit','-qm','candidate');
  const commit=git('rev-parse','HEAD');
  await save('ui.js','doNotReadDirtyTree();');
  const ctx={state:{brownfield:{worktreePath:repoPath,headCommitSha:commit}},graph:{sourceCommit,targetRepoPath:repoPath},
    ac:new AbortController(),tracer:{log(){}}};
  return {ctx,revision:{repoPath,commit}};
}

async function query({ctx,revision},requests) {
  let results;
  const llm={chat:async({messages})=>{
    const {observations}=JSON.parse(messages.at(-1).content);
    if(!observations.length) return {content:JSON.stringify({tools:requests.map(r=>({name:'compare_source',...r}))})};
    results=observations.map(row=>row.result);
    return {content:JSON.stringify({action:'hold',reason:'done'})};
  }};
  await runSupervisorAgent(ctx,{llm,revision,maxToolTurns:1});
  return results;
}

test('supervisor compares immutable snapshots around a regression and can inspect earlier lines',async t=>{
  const run=await fixture(t);
  const [diff,early]= (await query(run,[{file:'ui.js'},{file:'ui.js',line:2}])).map(r=>JSON.parse(r.result));
  assert.equal(diff.baseline.commit,run.ctx.graph.sourceCommit);
  assert.equal(diff.candidate.commit,run.revision.commit);
  assert.equal(diff.firstDifferenceLine,71);
  assert.equal(diff.changed,true);
  assert.match(diff.baseline.text,/consumePress/u);
  assert.match(diff.candidate.text,/passPress/u);
  assert.doesNotMatch(JSON.stringify(diff),/doNotReadDirtyTree/u);
  assert.equal(early.baseline.firstLine,2);
  assert.equal(early.candidate.truncated,true);
  assert.equal(diff.diagnosticOnly,true);
  assert.equal(diff.countsAsAcceptance,false);
  assert.equal(run.ctx.state.brownfield.testResult,undefined);
});

test('comparison preserves empty blobs, distinguishes additions, and fits escaped text in the observation',async t=>{
  const run=await fixture(t);
  const rows=await query(run,[{file:'empty.js'},{file:'new.js'},{file:'long.js'}]);
  const [empty,added,long]=rows.map(r=>JSON.parse(r.result));
  assert.equal(empty.baseline.lines,0);
  assert.equal(empty.changed,false);
  assert.equal(added.baseline.status,'not_in_snapshot');
  assert.equal(added.candidate.text,'newFunction();');
  assert.equal(added.changed,true);
  assert.equal(long.candidate.truncated,true);
  assert.ok(long.candidate.text.length>0);
  assert.ok(rows[2].result.length<=3200);
});

test('comparison rejects secrets on either side, binary blobs, unbound paths and model-selected revisions',async t=>{
  const run=await fixture(t);
  const files=['../ui.js','C:/host.txt','secrets.json','.env','private.js','binary.js','node_modules/a.js'];
  const rows=await query(run,[...files.map(file=>({file})),{file:'ui.js',commit:run.ctx.graph.sourceCommit},
    {file:'ui.js',repoPath:run.revision.repoPath},{file:'ui.js',line:-1}]);
  assert.equal(rows.length,files.length+3);
  assert.ok(rows.every(r=>r.name==='compare_source' && r.error && !r.result));
  assert.doesNotMatch(JSON.stringify(rows),/hidden-/u);
  const [stale]=await query({...run,revision:{...run.revision,commit:run.ctx.graph.sourceCommit}},[{file:'ui.js'}]);
  assert.ok(stale.error);
  const [outside]=await query({...run,revision:{...run.revision,repoPath:run.ctx.graph.targetRepoPath+'-other'}},[{file:'ui.js'}]);
  assert.ok(outside.error);
  run.ctx.ac.abort();
  await assert.rejects(query(run,[{file:'ui.js'}]),{name:'AbortError'});
});
