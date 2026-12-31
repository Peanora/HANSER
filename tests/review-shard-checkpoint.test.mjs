import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import * as seats from '../lib/agentic/review/seats.mjs';
import { createPipelineTracer } from '../lib/agentic/context.mjs';
import { execReviewNode } from '../lib/agentic/workflow/brownfield-nodes/review.mjs';

const binding = { model:'fixture', targetId:'test-local', executor:'managed' };
const checklist = [{ item:'contract', status:'pass', note:'Checked the implementation' }];
const pass = {verdict:'pass',summary:'Checked',checklist,issues:[]};
const issue = (file, line, quote) => ({
  verdict:'fail',summary:'Defect found',checklist,issues:[{
    key:'missing-input',category:'code_defect',severity:'blocking',title:'Invalid state',detail:'Missing input',target:file,
    evidence:{path:file,startLine:line,endLine:line,quote},
  }],
});
const seat = {id:'business_consistency',title:'Review',focus:'Check correctness'};
const code = 'export const answer = 0;';
async function context(t, count=1) {
  const reviewDataDir=await mkdtemp(path.join(os.tmpdir(),'shard-store-'));
  t.after(()=>rm(reviewDataDir,{recursive:true,force:true,maxRetries:4}));
  const report={ok:true,passed:1,failed:0,cases:[],failures:[],repairNotes:[]};
  return {
    seat, reviewIdentity:{runId:'run-1'},reviewDataDir,reviewModelSelection:{nodes:{review:binding}},
    reviewPolicyHash:'a'.repeat(64),candidateCommit:'b'.repeat(40),sourceHash:'c'.repeat(40),
    requirements:'Verify the change',attempt:1,
    candidateFiles:Array.from({length:count},(_,i)=>({path:'src/mod'+i+'.mjs',content:code+(count>1?'\n//'+'z'.repeat(58000):'')})),
    httpTestCode:'',browserTestCode:'',reviewScope:{mode:'full',changes:[]},
    executionResult:{allPassed:true,sourceUnchanged:true,terminationConfirmed:true,http:report,browserSuite:report},
    resolvedStaticAudit:{passed:true,metrics:{totalSloc:count},lint:{status:'completed',findings:[]}},
    previousIssues:[],bugTracker:[],receipts:[],knowledge:null,
  };
}

function review(input,answer,receiptFields={}) {
  return seats.runReviewSeat({...input,llm:{async chat(request){
    const result=typeof answer==='function'?await answer(request):answer;
    return {content:JSON.stringify(result),receipt:{...binding,role:'review',nodeId:'review',purpose:request.purpose,
      finishReason:'stop',usageKnown:true,inputTokens:160,outputTokens:20,...receiptFields}};
  }}});
}
const unexpected=()=>assert.fail('unexpected review call');

test('a panel reopens interrupted shards after restart without losing a verified blocker or billing old calls',async t=>{
  const first=await context(t,4);
  let calls=0;
  await assert.rejects(review(first,()=>{
    if (++calls===3) throw Error('provider unavailable');
    return calls===1 ? issue('src/mod0.mjs',1,code) : pass;
  }),/provider unavailable/u);
  const plans=[],fresh=[],progress=[];
  const next={...structuredClone(first),attempt:2,receipts:[],
    reviewBudget:{planSeat:plan=>plans.push(plan),recordShard:row=>progress.push(row)}};
  const result=await review(next,({purpose})=>{fresh.push(purpose);return pass;});
  assert.equal(fresh[0],'review_seat_business_consistency_shard_3');
  assert.equal(result.coverage.complete,true);
  assert.equal(result.verdict,'fail');
  assert.equal(result.issues[0].evidenceStatus,'verified');
  assert.equal(result.shardCount,fresh.length+2);
  assert.equal(next.receipts.length,fresh.length);
  assert.ok(plans[0].plannedInputTokens>0);
  assert.equal(plans[0].seatId,seat.id);
  assert.equal(plans[0].planned,result.shardCount);
  assert.equal(plans[0].restored,2);
  assert.deepEqual(progress,Array.from({length:result.shardCount},(_,i)=>({
    seatId:seat.id,index:i+1,complete:true,restored:i<2,
  })));
});

test('partial results never fill holes in shard coverage and valid later shards survive retries',async t=>{
  const ctx=await context(t,4);
  const progress=[];
  ctx.reviewBudget={planSeat(){},recordShard:row=>progress.push(row)};
  const first=await review(ctx,({purpose})=>purpose.endsWith('_2')?{...pass,checklist:[]}:pass);
  assert.equal(first.complete,false);
  assert.deepEqual(progress.filter(row=>!row.complete),[{seatId:seat.id,index:2,complete:false,restored:false}]);
  const fresh=[];
  const second=await review(ctx,({purpose})=>{fresh.push(purpose);return pass;});
  assert.deepEqual(fresh,['review_seat_business_consistency_shard_2']);
  assert.equal(second.coverage.complete,true);
  const limited=await review({...ctx,maxShards:1},unexpected);
  assert.equal(limited.complete,false);
  assert.equal(limited.unreviewedScope.reason,'shard_limit_reached');
});

test('resumption binds full policy, run, model route, source, test evidence, role and actual prompt',async t=>{
  const ctx=await context(t);
  await review(ctx,pass);
  assert.equal((await review(ctx,unexpected)).verdict,'pass');
  for (const change of [
    {reviewIdentity:{runId:'other'}},{seat:{...seat,id:'test_ux_adequacy'}},{seat:{...seat,focus:'Look for UI issues'}},
    {sourceHash:'4'.repeat(40)},{candidateCommit:'5'.repeat(40)},{reviewPolicyHash:'6'.repeat(64)},
    {requirements:'Different requirement'},{httpTestCode:'Different receipt'},{browserTestCode:'Other test'},
    {candidateFiles:[{path:'src/mod0.mjs',content:code+'// changed'}]},
    {reviewModelSelection:{...binding,model:'other'}},{reviewModelSelection:{...binding,targetId:'other'}},
    {reviewBudget:{planSeat(){},limits:{maxReviewToolRounds:1}}},
    {reviewScope:{...ctx.reviewScope,riskRouted:true}},{forceFreshReview:true},
  ]) await assert.rejects(review({...ctx,...change},unexpected),/unexpected review call/u);
});

test('different reviewers can finish in parallel, damaged checkpoints are ignored individually',async t=>{
  const ctx=await context(t), other={...ctx,seat:{...seat,id:'security_architecture'}};
  await Promise.all([review(ctx,pass),review(other,pass)]);
  const entries=(await readdir(ctx.reviewDataDir,{recursive:true})).filter(name=>name.endsWith('.json'));
  assert.equal(entries.length,2);
  const file=path.join(ctx.reviewDataDir,entries[0]);
  const raw=await readFile(file,'utf8');
  assert.doesNotMatch(raw,/export const answer/u);
  await writeFile(file,raw.replace('Checked','Altered'));
  const fresh=[];
  for(const input of [ctx,other]) await review(input,({purpose})=>{fresh.push(purpose);return pass;});
  assert.equal(fresh.length,1);
  await Promise.all([review(ctx,unexpected),review(other,unexpected)]);
});

test('preflight reserves only missing work and never stores checkpoints in the candidate',async t=>{
  const ctx=await context(t);
  const plans=[];
  ctx.reviewBudget={planSeat:plan=>plans.push(plan)};
  const llm={chat:unexpected};
  const empty=await seats.prepareReviewSeat({...ctx,llm});
  assert.equal(empty.restored,0);
  assert.equal(plans[0].planned,1);
  assert.ok(plans[0].plannedInputTokens>0);
  await review(ctx,pass);
  const prepared=await seats.prepareReviewSeat({...ctx,llm});
  assert.equal(prepared.restored,1);
  assert.equal(plans.at(-1).plannedInputTokens,0);
  assert.equal((await prepared.run()).complete,true);
  const root=ctx.reviewDataDir;
  const inside={...ctx,reviewDataDir:path.join(root,'untrusted'),reviewRevision:{repoPath:root,commit:ctx.candidateCommit}};
  assert.equal((await review(inside,pass)).complete,true);
  assert.ok(!(await readdir(root)).includes('untrusted'));
});

test('unbound model or missing policy never reapplies a saved verdict',async t=>{
  const ctx=await context(t);
  await review(ctx,pass);
  assert.equal((await review(ctx,unexpected)).complete,true);
  for (const change of [{reviewModelSelection:null},{reviewPolicyHash:null},{reviewIdentity:null},{sourceHash:''}]) {
    await assert.rejects(review({...ctx,...change},unexpected),/unexpected review call/u);
  }
});

test('cancellation, truncated, mismatched or failed receipts never supply a trusted checkpoint',async t=>{
  const ctx=await context(t);
  for (const fields of [{finishReason:'length'},{model:'other'},{executor:'native'},{purpose:'other'},{error:'failed'}]){
    const result=await review(ctx,pass,fields);
    if (fields.finishReason==='length' || fields.error) assert.equal(result.complete,false);
    await assert.rejects(review(ctx,unexpected),/unexpected review call/u);
  }
  const ac=new AbortController();
  await assert.rejects(review({...ctx,signal:ac.signal},()=>{ac.abort();return pass;}),{name:'AbortError'});
  await assert.rejects(review(ctx,unexpected),/unexpected review call/u);
});

test('reused tool findings are revalidated against the frozen Git revision, never the mutable checkout',async t=>{
  const ctx=await context(t);
  const repoPath=await mkdtemp(path.join(os.tmpdir(),'shard-git-'));
  t.after(()=>rm(repoPath,{recursive:true,force:true,maxRetries:4}));
  const git=(...args)=>execFileSync('git',args,{cwd:repoPath,encoding:'utf8',windowsHide:true}).trim();
  git('init','-q');
  await writeFile(path.join(repoPath,'RULES.md'),'stable');
  git('add','RULES.md');
  git('-c','user.name=QA','-c','user.email=qa@example.invalid','commit','-qm','rules');
  ctx.candidateCommit=git('rev-parse','HEAD');
  ctx.sourceHash=git('rev-parse','HEAD^{tree}');
  ctx.reviewRevision={repoPath,commit:ctx.candidateCommit};
  let called=0;
  const result=await review(ctx,()=>++called===1?{tools:[{name:'read',file:'RULES.md'}]}:issue('RULES.md',1,'stable'));
  assert.equal(result.blockingCount,1);
  await writeFile(path.join(repoPath,'RULES.md'),'not stable');
  const resumed=await review(ctx,unexpected);
  assert.equal(resumed.verdict,'fail');
  assert.equal(resumed.issues[0].evidenceStatus,'verified');
  assert.equal(resumed.issues[0].evidence.quote,'stable');
});

test('zero allowed follow-ups cannot turn a tool request into a green shard',async t=>{
  const ctx=await context(t);
  ctx.reviewBudget={planSeat(){},limits:{maxReviewToolRounds:0}};
  ctx.reviewRevision={repoPath:path.join(ctx.reviewDataDir,'repo'),commit:ctx.candidateCommit};
  let calls=0;
  const result=await review(ctx,()=>{
    if (++calls>1) return pass;
    return {...pass,tools:[{name:'list'}]};
  });
  assert.equal(calls,1);
  assert.equal(result.complete,false);
});

test('the repository review node resumes four seats after a provider error within the original run budget',async t=>{
  const {reviewDataDir:worktreesRoot}=await context(t);
  const repo=await mkdtemp(path.join(os.tmpdir(),'panel-git-'));
  t.after(()=>rm(repo,{recursive:true,force:true,maxRetries:4}));
  const git=(...args)=>execFileSync('git',['-c','user.name=QA','-c','user.email=qa@example.invalid',...args],
    {cwd:repo,encoding:'utf8',windowsHide:true}).trim();
  git('init','-q');
  await writeFile(path.join(repo,'package.json'),JSON.stringify({name:'panel',scripts:{test:'node --test'}}));
  git('add','package.json');
  git('commit','-qm','baseline');
  const baseCommitSha=git('rev-parse','HEAD');
  await writeFile(path.join(repo,'app.mjs'),code);
  git('add','app.mjs');
  git('commit','-qm','candidate');
  const headCommitSha=git('rev-parse','HEAD');
  const diff={changedFiles:['app.mjs'],patch:git('diff',baseCommitSha,headCommitSha),statSummary:'1 file changed'};
  const testResult={ok:true,actualExecuted:true,skipped:false,exitCode:0,command:'npm test',
    commitSha:headCommitSha,treeSha:git('rev-parse','HEAD^{tree}'),worktreeDirty:false,executedAt:new Date().toISOString(),
    environment:{platform:process.platform,arch:process.arch,nodeVersion:process.version,cwd:repo}};
  const calls=[];
  const resolveLlm=()=>({model:binding.model,async chat({purpose}){
    calls.push(purpose);
    if (calls.length===3) throw Error('provider unavailable');
    return {content:JSON.stringify(pass),receipt:{...binding,role:'review',nodeId:'review',purpose,
      finishReason:'stop',usageKnown:true,inputTokens:120,outputTokens:30}};
  }});
  const make=()=>({
    worktreesRoot,projectId:'review',runId:'panel',requirements:'Export answer',resolveLlm,
    run:{id:'panel',executionMode:'brownfield',worktreePath:repo,baseCommitSha,modelSelection:{nodes:{review:binding}},
      repairLimits:{maxReviewCalls:5,maxReviewConcurrency:1}},
    graph:{targetRepoPath:repo,sourceCommit:baseCommitSha,
      nodes:['coding','api_test','review','release'].map(id=>({id,enabled:true}))},
    state:{repositoryProfile:{engine:'node'},brownfield:{baseCommitSha,headCommitSha,worktreePath:repo,
      inspection:{techStack:'node',existingPaths:['package.json','app.mjs']},diff,testResult}},
    tracer:createPipelineTracer(),ac:new AbortController(),receipts:[],
  });
  await assert.rejects(execReviewNode(make()),/provider unavailable/u);
  const restarted=make();
  await execReviewNode(restarted);
  assert.equal(restarted.state.review.complete,true);
  assert.equal(restarted.state.review.seats.length,4);
  assert.equal(restarted.state.reviewBudgetLedger.atStart.calls,3);
  assert.equal(restarted.state.reviewBudgetLedger.estimate.initialCalls,2);
  assert.equal(restarted.state.reviewBudgetLedger.used.calls,5);
  assert.equal(restarted.state.reviewBudgetLedger.shards.filter(row=>row.restored && row.complete).length,2);
  assert.match(restarted.state.review.reportMarkdown,/恢复 2 个已核验分片/u);
  assert.match(restarted.state.review.reportMarkdown,/累计 5\/5 次/u);
  assert.equal(calls.length,5);
  assert.equal(calls[2],calls[3]);
  assert.equal(new Set(calls).size,4);
  assert.equal(restarted.receipts.length,2);
});
