import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server.mjs';

const response=value=>({content:JSON.stringify(value)});
const file='sum.mjs';
const check='sum.test.mjs';

// Only the model replies are scripted. Git, worker scopes, test execution,
// review routing and the release gate all run through the production engine.
test('supervisor traces a regression and recalls a sealed owner through a verified release',async t=>{
  const root=await mkdtemp(join(tmpdir(),'recall-')),repo=join(root,'repo');
  await mkdir(repo);
  const git=(...args)=>execFileSync('git',args,{cwd:repo,encoding:'utf8',windowsHide:true}).trim();
  git('init','-q');
  await writeFile(join(repo,'package.json'),JSON.stringify({name:'example',scripts:{test:'node --test'}}));
  await writeFile(join(repo,file),'export const sum=(a,b)=>a-b;');
  await writeFile(join(repo,check),"import {sum} from './sum.mjs'; if(sum(1,2)!==3) throw Error('sum');");
  git('add','.');
  git('-c','user.name=Test','-c','user.email=test@example.invalid','commit','-qm','baseline');
  const base=git('rev-parse','HEAD');
  const attempts=[],heads=[];
  let diagnosis=0;
  function direct(facts) {
    if(facts.choices.includes('planning')) return {action:'planning',reason:'one module',
      directTask:{title:'Sum',description:'add two numbers',owner:'Dev',writePaths:[file],acceptance:['numeric sum']}};
    if(facts.choices.includes('coding')) return {action:'coding',workers:1,reason:'implement the scoped task'};
    if(facts.failure?.node==='review') {
      heads.push(facts.commit);
      return {action:'diagnose',reason:'trace numeric conversion'};
    }
    return {action:facts.choices[0],reason:'continue'};
  }
  function investigate(input) {
    if (++diagnosis===1) return {action:'repair',reason:'need the owning implementation'};
    assert.ok(input.handoffRejection);
    if(diagnosis===2) return {tools:[{name:'compare_source',file},{name:'read',file}]};
    const diff=JSON.parse(input.observations[0].result.result);
    assert.equal(diff.baseline.commit,base);
    assert.equal(diff.candidate.commit,heads[0]);
    assert.equal(diff.changed,true);
    return {action:'recall',files:[file],reason:'convert operands before adding, verify numeric and string arguments'};
  }
  async function chat({purpose,messages,nativeTask}) {
    if (nativeTask) {
      attempts.push(nativeTask.taskId);
      assert.deepEqual(nativeTask.writePaths,[file]);
      assert.equal(nativeTask.canWrite(check),false);
      if (nativeTask.taskId==='R1-T1') assert.equal(nativeTask.canWrite(file+'/extra.mjs'),false);
      const body=attempts.length===1?'a+b':'Number(a)+Number(b)';
      return {content:'ok',changes:[{path:file,content:'export const sum=(a,b)=>'+body+';'}]};
    }
    if (purpose==='independent_behavior_cases') return response({cases:[{file,name:'sum',argsJson:'[2,3]',expectedJson:'5',error:''}]});
    if (purpose==='director_next') return response(direct(JSON.parse(messages.at(-1).content)));
    if (purpose==='brownfield_supervision') return response(investigate(JSON.parse(messages.at(-1).content)));
    if (purpose.includes('review') && attempts.length===1) return response({
      verdict:'fail',summary:'Missing conversion',checklist:[{item:'numeric',status:'fail',note:file}],
      issues:[{severity:'blocking',category:'code_defect',title:'String addition',detail:'sum.mjs needs conversion',
        target:'brownfield-diff.patch',suggestion:'convert both operands',evidence:{path:'brownfield-diff.patch',startLine:1,endLine:1,quote:'diff --git a/sum.mjs b/sum.mjs'}}]});
    if (purpose.includes('review')) return response({verdict:'pass',summary:'converted',issues:[],
      checklist:[{item:'numeric',status:'pass',note:'converted'}]});
    throw Error('unexpected '+purpose);
  }
  const app=await createApp({dataDir:join(root,'data'),loadEnv:false,teamEnabled:false,desktopToken:'test',
    desktopWorkflowModels:()=>({resolve:role=>({nativeAgent:role==='coding',model:'stub',chat})})});
  t.after(async()=>{await app.close();await rm(root,{recursive:true,force:true,maxRetries:4});});
  const project=await app.store.create({name:'sum',source:{content:'修复 sum.mjs 中的 sum(a,b) 函数，数字及数字字符串都按数值相加。'}});
  const run=await app.workflowEngine.startBrownfieldRun(project.id,{targetRepoPath:repo,sourceCommit:base,
    modelSelection:{executor:'native',model:'stub',targetId:'codex-local'},requirePrdApproval:false,awaitCompletion:true});
  const state=run.brownfieldState;
  assert.equal(run.status,'completed',JSON.stringify([run.automaticDelivery.error,attempts,diagnosis,state.directorLog.at(-1)]));
  assert.deepEqual(attempts,['TASK-001','R1-T1']);
  assert.equal(diagnosis,3);
  const head=state.brownfield.headCommitSha;
  assert.notEqual(head,heads[0]);
  const show=(sha,path)=>execFileSync('git',['show',sha+':'+path],{cwd:run.worktreePath,windowsHide:true,encoding:'utf8'}).trim();
  assert.match(show(head,file),/Number\(a\)\+Number\(b\)/u);
  assert.equal(show(base,check),show(head,check));
  assert.equal(state.review.candidateCommit,head);
  assert.equal(state.brownfield.testResult.commitSha,head);
  assert.equal(run.nodeTraces.api_test.attempt,2);
  assert.equal(run.controlMetrics?.retries || 0,0);
  assert.equal(run.controlMetrics?.humanGates || 0,0);
  assert.deepEqual(state.recoveryLog.at(-1).assignments[0].writePaths,[file]);
});
