import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareReviewSeat } from '../lib/agentic/review/seats.mjs';
import { resolveReviewSeats } from '../lib/agentic/prompts/review.mjs';
import { createReviewBudget } from '../lib/agentic/review/budget.mjs';
import { reviewCandidateAndTests } from '../lib/agentic/acceptance/review.mjs';
import { estimateMessagesTokens } from '../lib/agentic/context-budget.mjs';

const repositoryProfile={engine:'unity'};
const candidateCommit='e'.repeat(40);
const model='gemini-4-neon-medium';
const binding={targetId:'cli-agy',model,executor:'managed'};
const reviewModelSelection={nodes:{review:binding}};
const reviewRevision={repoPath:'.',commit:candidateCommit};
const seat=resolveReviewSeats(repositoryProfile)[0];
const files=Array.from({length:24},(_,i)=>({
  path:'Assets/Scripts/Core/Economy/Wallet'+i+'.cs',
  content:Array.from({length:270},(_,line)=>'public int Line'+i+'_'+line+' = '+line+'; // 账本').join('\n'),
}));
const criteria=[
  {id:'EXP-1',outcome:'HUD and map'.repeat(20),domain:'ui'},
  {id:'EXP-2',outcome:'driving',domain:'world'},
];
function options() {
  return {seat,repositoryProfile,candidateCommit,reviewRevision,reviewModelSelection,
    reviewScope:{mode:'full',candidateCommit,riskRouted:true,assignedPaths:files.map(f=>f.path)},
    candidateFiles:files,bugTracker:[],previousIssues:[],attempt:1,requirements:'Preserve wallet state',
    llm:{model},resolvedStaticAudit:{findings:[],lint:{status:'completed'}},
    experienceContract:{criteria},
    experienceEvidence:{candidateCommit,overallStatus:'unverified',unverifiedItems:['EXP-2'],criteria:[
      {...criteria[0],status:'structural_pass',evidence:['checks']},
      {...criteria[1],outcome:'different observed result',status:'unverified'},
    ]},
    executionResult:{allPassed:true,http:{ok:true},browserSuite:{ok:true},repoTest:{ok:true,exitCode:0,log:'passed',failures:[]},
      mcpVerification:{candidateCommit,ok:true,failedCount:0,executed:1,passedCount:1,
        results:[{id:'compiler',tool:'compile',ok:true,summary:'Editor ready'.repeat(15)}]}}};
}
const plan=async overrides=>(await prepareReviewSeat({...options(),...overrides})).plan;
const route=extra=>({reviewModelSelection:{nodes:{review:{...binding,...extra}}}});

test('managed Neon routes pack a frozen full Unity seat without losing source lines or overrunning the request',async()=>{
  const legacy=await plan({reviewModelSelection:null});
  const plans=[];
  const expanded=await plan({reviewBudget:{planSeat:row=>plans.push(row)}});
  assert.equal(expanded.maxMessageTokens,64000);
  assert.ok(expanded.shards.length<legacy.shards.length);
  assert.ok(expanded.shards.length>1);
  assert.equal(plans[0].messageLimit,64000);
  assert.ok(plans[0].peakInitialTokens<=64000 && plans[0].peakInitialTokens>20000);
  const restored=new Map(files.map(f=>[f.path,[]]));
  for(const shard of expanded.shards){
    assert.ok(!shard.overBudget && shard.messageTokens<=64000);
    for(const f of shard.payload.candidateFiles){
      const lines=restored.get(f.path);
      if(f.startLine===undefined) lines.push(...f.content.split('\n'));
      else {
        assert.equal(f.startLine,lines.length+1);
        for(const row of f.content.split('\n')){
          const prefix=(lines.length+1)+': ';
          assert.ok(row.startsWith(prefix));
          lines.push(row.slice(prefix.length));
        }
        assert.equal(f.endLine,lines.length);
      }
    }
  }
  for(const f of files) assert.equal(restored.get(f.path).join('\n'),f.content);
});

test('unrecognized, ambiguous, narrow, incremental or explicitly limited seats never silently upgrade',async()=>{
  const base=options(),candidateFiles=files.slice(0,1);
  for(const overrides of [
    route({executor:'native'}),route({targetId:'not-agy'}),route({model:'gemini-4-other'}),
    route({contextWindow:64000}),{llm:{}},
    {...route({model:'gemini-4-neon-high'}),llm:{model:'gemini-4-neon-high'}},
    {llm:{model:'other'}},{llm:{model,contextWindow:32000}},{llm:{model,targetId:'other'}},
    {reviewScope:{...base.reviewScope,candidateCommit:'wrong'}},
    {reviewScope:{...base.reviewScope,focused:true}},{repositoryProfile:{engine:'unity',minimalPrototype:true}},
    {reviewRevision:null},{reviewRevision:{...reviewRevision,commit:'wrong'}},
    {reviewScope:{...base.reviewScope,riskRouted:false}},
    {reviewScope:{...base.reviewScope,mode:'incremental',changes:[],files:[]}},
    {repositoryProfile:{engine:'web'}},
  ]) assert.equal((await plan({candidateFiles,...overrides})).maxMessageTokens,20000);
  assert.equal((await plan({candidateFiles,maxMessageTokens:9000})).maxMessageTokens,9000);
  assert.equal((await plan({candidateFiles,llm:{nativeAgent:true}})).maxMessageTokens,160000);
});

test('Unity follow-ups put stable evidence first and collapse only successful detail or identical contract fields',async()=>{
  const base=options();
  const {shards}=await plan();
  const first=shards[0].payload;
  const later=shards.at(-1).payload;
  assert.equal(Object.keys(later)[0],'executionSummary');
  assert.deepEqual(later.executionSummary.experienceContract,base.experienceContract);
  assert.equal(later.requirements,base.requirements);
  assert.equal(first.executionSummary.mcpVerification.results[0].summary,base.executionResult.mcpVerification.results[0].summary);
  assert.deepEqual(later.executionSummary.mcpVerification.results,[{id:'compiler',tool:'compile',ok:true}]);
  const evidence=later.executionSummary.experienceEvidence;
  assert.deepEqual(evidence.unverifiedItems,['EXP-2']);
  assert.deepEqual(evidence.criteria[0],{id:'EXP-1',status:'structural_pass',evidence:['checks']});
  assert.deepEqual(evidence.criteria[1],base.experienceEvidence.criteria[1]);
  assert.equal(evidence.overallStatus,'unverified');
  assert.ok(shards.at(-1).compactedSections.includes('executionSummary'));
  base.executionResult.mcpVerification.skipped=true;
  assert.deepEqual((await plan(base)).shards.at(-1).payload.executionSummary.mcpVerification,base.executionResult.mcpVerification);
  base.executionResult.mcpVerification.skipped=false;
  base.executionResult.mcpVerification.ok=false;
  base.executionResult.mcpVerification.results[0].ok=false;
  base.executionResult.allPassed=false;
  base.executionResult.repoTest={ok:false,log:'- FAIL HUD',failures:[{message:'click blocked'}]};
  const {executionSummary}= (await plan(base)).shards.at(-1).payload;
  assert.deepEqual(executionSummary.mcpVerification,base.executionResult.mcpVerification);
  assert.deepEqual(executionSummary.repoTest.failures,[{message:'click blocked'}]);
  assert.equal(executionSummary.repoTest.output,'- FAIL HUD');
});

test('real acceptance entry forwards managed review routing and manual caps including zero before dispatch',async()=>{
  const opts=options(), limits={maxReviewCalls:0};
  let called=0;
  for (const maxMessageTokens of [undefined,9000]) {
    const reviewBudget=await createReviewBudget({limits,receipts:[],commit:candidateCommit});
    const llm=reviewBudget.wrap({model,chat(){called++;throw Error('budget did not stop before dispatch');}});
    await assert.rejects(reviewCandidateAndTests({...opts,parallelSeats:true,reviewBudget,llm,
      maxMessageTokens,maxShards:1,changedFiles:files.map(f=>f.path)}),{code:'review_budget_exhausted'});
    assert.ok(reviewBudget.ledger.seats.length>0);
    assert.ok(reviewBudget.ledger.seats.every(row=>row.messageLimit===(maxMessageTokens??64000) && row.planned===1));
  }
  assert.equal(called,0);
});

test('supplementary review messages are charged against the same cumulative budget',async()=>{
  const reviewBudget=await createReviewBudget({limits:{maxReviewCalls:1},receipts:[],commit:candidateCommit});
  const first=[];
  const llm=reviewBudget.wrap({model,async chat(opts){
    first.push(opts);
    return {content:JSON.stringify({tools:[{name:'unknown'}]}),receipt:{inputTokens:100,outputTokens:5}};
  }});
  const prepared=await prepareReviewSeat({...options(),reviewBudget,llm,receipts:[]});
  await assert.rejects(prepared.run(),{code:'review_budget_exhausted'});
  assert.equal(first.length,1);
  assert.ok(estimateMessagesTokens(first[0].messages)<=64000);
  assert.equal(reviewBudget.ledger.used.calls,1);
});
