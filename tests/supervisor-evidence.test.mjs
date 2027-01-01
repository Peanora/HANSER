import assert from 'node:assert/strict';
import test from 'node:test';
import { directRepair } from '../lib/agentic/workflow/director.mjs';
import { runSupervisorAgent } from '../lib/agentic/workflow/supervisor-agent.mjs';

const head='a'.repeat(40);
const stale='b'.repeat(40);
const context=testResult=>({
  state:{brownfield:{headCommitSha:head,testResult}},
  graph:{},requirements:'Verify input focus',ac:new AbortController(),
  tracer:{log(){},registerArtifact(){}},
});
const reply=value=>({content:JSON.stringify(value)});
const results=messages=>JSON.parse(messages.at(-1).content).observations.map(row=>JSON.parse(row.result.result));

async function query(testResult,calls,commit=head,pendingRecovery){
  const ctx=context(testResult);
  ctx.state.pendingRecovery=pendingRecovery;
  let pages;
  const llm={chat:async({messages})=>{
    if(!pages){
      pages=[];
      return reply({tools:calls.map(call=>({name:'test_log',...call}))});
    }
    pages=results(messages);
    return reply({action:'hold'});
  }};
  await runSupervisorAgent(ctx,{llm,revision:{commit},maxToolTurns:1});
  return pages;
}

test('director can locate a missing stack frame in the middle of the retained candidate output before dispatch',async()=>{
  const marker='Assets/Tests/Play/Input.cs:155';
  const stdout='...'.repeat(1450)+'\nfocus state at '+marker+'\n'+'...'.repeat(1500);
  const report=Object.freeze({ok:false,exitCode:1,actualExecuted:true,commitSha:head,stdout});
  const ctx=context(report);
  let turn=0;
  ctx.guardedResolveLlm=()=>({chat:async({messages})=>{
    if(++turn===1){
      assert.match(messages[0].content,/test_log/u);
      assert.ok(!messages.at(-1).content.includes(marker));
      return reply({tools:[{name:'test_log',field:'stdout',text:'focus state'}]});
    }
    const [page]=results(messages);
    assert.equal(page.commit,head);
    assert.equal(page.status,'current');
    assert.equal(page.diagnosticOnly,true);
    assert.equal(page.countsAsAcceptance,false);
    assert.ok(page.text.includes(marker));
    return reply({action:'diagnose',reason:'focus state',instruction:'Trace '+marker});
  }});
  const plan={targetNodeId:'coding'};
  await directRepair(ctx,'api_test',plan,Error('one assertion failed'));
  assert.equal(turn,2);
  assert.ok(plan.instruction.includes(marker));
  assert.equal(ctx.state.brownfield.testResult,report);
  assert.equal(ctx.state.supervisorMemory.sources,undefined);
  assert.ok(!JSON.stringify(ctx.state.supervisorMemory).includes(marker));
});

test('a resumed repair can read only explicit same-head pending feedback after test invalidation',async()=>{
  for(const candidate of [head,stale,null]){
    const pending={head:candidate,feedback:'a'.repeat(9200)+'ask for the saved fixture'};
    const [testLog,feedback]=await query(null,[{}, {field:'feedback',tail:true}],head,pending);
    assert.equal(testLog.status,'missing');
    assert.equal(feedback.countsAsAcceptance,false);
    if(candidate===head){
      assert.equal(feedback.field,'feedback');
      assert.ok(feedback.text.endsWith('ask for the saved fixture'));
    }else assert.equal(feedback.text,undefined);
  }
});

test('test log reads a bounded tail or contiguous pages, even for escape-heavy output',async()=>{
  const stderr='"\\'.repeat(1600)+'\nfinal assertion';
  const diagnostics='a'.repeat(1900)+'\nFailed Case B';
  const report={commitSha:head,ok:false,stderr,diagnostics};
  const [first,last,stack,absent]=await query(report,[
    {limit:100000},{limit:15,tail:true},{field:'diagnostics',tail:true},{field:'diagnostics',text:'Missing'},
  ]);
  assert.equal(first.offset,0);
  assert.ok(first.text.length>0 && first.text.length<=1400);
  assert.equal(first.nextOffset,first.text.length);
  assert.ok(JSON.stringify(first).length<=3200);
  const [second]=await query(report,[{offset:first.nextOffset}]);
  assert.equal(first.text+second.text,stderr.slice(0,second.nextOffset));
  assert.equal(last.text,stderr.slice(-15));
  assert.equal(last.nextOffset,null);
  assert.ok(stack.text.endsWith('Failed Case B'));
  assert.equal(absent.status,'not_found');
  assert.equal(absent.text,undefined);
});

test('test_log and inspect_failure withhold missing, unbound, stale, dirty and unexecuted results',async()=>{
  const row={commitSha:head,ok:false,stderr:'do-not-disclose'};
  for(const [report,commit,status] of [
    [undefined,head,'missing'],[{...row,commitSha:null},head,'unbound'],
    [{...row,commitSha:stale},head,'stale'],[row,stale,'stale'],
    [{...row,worktreeDirty:true},head,'invalid'],[{...row,actualExecuted:false},head,'invalid'],
    [{...row,errorCode:'worktree_head_changed_during_test'},head,'invalid'],
  ]){
    const pages=await query(report,[{},{name:'inspect_failure'}],commit);
    assert.equal(pages[0].status,status);
    assert.doesNotMatch(JSON.stringify(pages),/do-not-disclose/u);
  }
});

test('test log cannot select arbitrary fields, files or another revision',async()=>{
  const report={commitSha:head,ok:false,stderr:'private output',environment:'private fields'};
  const pages=await query(report,[
    {field:'environment'},{field:'__proto__'},{file:'.env'},{commit:stale},{offset:-1},{text:'x'.repeat(201)},
  ]);
  assert.ok(pages.every(page=>page.status==='denied'));
  assert.doesNotMatch(JSON.stringify(pages),/private/u);
});

test('redaction is applied before inspection, searching and pagination',async()=>{
  const stderr=[
    'token=private-one','Authorization: Bearer private-two','C:\\Users\\private-three\\run.js',
    'https://private-four/api','-----BEGIN PRIVATE KEY-----','private-five','-----END PRIVATE KEY-----',
    '{"apiKey":"private-six"}','DB_PASSWORD=private-seven','safe detail',
  ].join('\n');
  const pages=await query({commitSha:head,ok:false,stderr},[
    {},{offset:7},{text:'private-one'},{name:'inspect_failure'},
  ]);
  assert.equal(pages[2].status,'not_found');
  assert.ok(pages[0].text.endsWith('safe detail'));
  assert.doesNotMatch(JSON.stringify(pages),/private-/u);
});
