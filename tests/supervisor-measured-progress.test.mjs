import test from 'node:test';
import assert from 'node:assert/strict';
import { guardRetry, advanceAutoReworkRound } from '../lib/agentic/workflow/brownfield-runner/recovery.mjs';
import { recoveryDecision } from '../lib/agentic/workflow/supervisor-recovery.mjs';
import { directRepair } from '../lib/agentic/workflow/director.mjs';

const failure = Object.assign(Error('集成测试失败'), {code:'coding_verification_failed'});
const plan = () => ({phase:'post_coding',targetNodeId:'coding',maxRounds:2});
function context() {
  return {
    run:{dispatchPolicy:'supervisor-v1', enableAutoRework:true},
    graph:{continuousRework:true,maxReworkRounds:3}, state:{recoveryLog:[], supervisorMemory:{}},
    tracer:{log(){},registerArtifact(){}}, requirements:'交付完整的原有和新增功能',
    ac:new AbortController(), reworkFeedbackByNode:{},
  };
}
function result(ctx,n,count,stage=1,overrides={}) {
  const head=n.toString(16).repeat(40);
  const cases=Array.from({length:count}, (_,i)=>'Game.Case'+i);
  ctx.state.brownfield={headCommitSha:head,worktreePath:process.cwd(),testResult:{
    command:'node scripts/run-unity-tests.mjs',actualExecuted:true,isolatedWorkspace:true,
    executionId:'execution-'+n,commitSha:head,treeSha:head,worktreeDirty:false,
    cleanTestFailure:true,ok:false,exitCode:1,
    stdout:'[unity-tests] EditMode total=100 passed=100 failed=0 skipped=0\n'+
      '[unity-tests] PlayMode total=46 passed='+(46-count)+' failed='+count+' skipped=0',
    diagnostics:cases.map(c=>'- FAIL '+c+': [unity-case PlayMode]\nStage'+stage+': no vehicle').join('\n'),
    ...overrides,
  }};
}
function route(ctx, node='coding') {
  const p=plan();
  guardRetry(ctx,node,failure);
  const entry=recoveryDecision(ctx,node,failure,p);
  ctx.state.recoveryLog.push(entry);
  return entry;
}
function twice(a=12,b=8) {
  const ctx=context();
  result(ctx,1,a);
  route(ctx);
  result(ctx,2,b);
  route(ctx,'api_test');
  return ctx;
}

test('a shrinking full suite reaches supervisor diagnosis across the pre-check, preview and dispatch',async()=>{
  const ctx=twice();
  ctx.state=structuredClone(ctx.state);
  result(ctx,3,4);
  const p=plan();
  guardRetry(ctx,'coding',failure);
  p.retryChecked=true;
  const entry=recoveryDecision(ctx,'coding',failure,p);
  assert.equal(entry.action,'diagnose');
  assert.equal(entry.occurrence,3);
  assert.equal(entry.progress.previousFailed,8);
  assert.equal(entry.progress.failed,4);
  p.occurrence=entry.occurrence;
  p.progress=entry.progress;
  let requests=0;
  ctx.guardedResolveLlm=()=>({chat:async()=>{requests++;
    return {content:JSON.stringify({action:'joint',reason:'失败减少，核对当前候选的车辆索引与真实配置',workers:1})};
  }});
  await directRepair(ctx,'coding',p,failure);
  assert.equal(requests,1);
  advanceAutoReworkRound(ctx,p,'coding',failure,{postCoding:2,preCoding:0},{});
  assert.equal(ctx.state.pendingRecovery.joint,true);
  assert.equal(ctx.state.pendingRecovery.progress.failed,4);
  assert.equal(ctx.state.repairCharges.length,1);
  assert.equal(ctx.startFromNodeId,'coding');
  assert.equal(ctx.state.brownfield.testResult.ok,false);
  result(ctx,4,3);
  assert.equal(route(ctx).action,'diagnose');
  result(ctx,5,4);
  assert.equal(route(ctx).action,'hold');
});

test('an end-to-end case advancing stages may be diagnosed and stops when explicit cap has no further progress',()=>{
  const ctx=twice(1,1);
  result(ctx,3,1,4);
  const entry=route(ctx);
  assert.equal(entry.progress.kind,'stage_advanced');
  result(ctx,4,1,4);
  assert.equal(route(ctx).action,'hold');
});

test('an earlier diagnostic fingerprint check allows new commits up to threshold and resets on progress',()=>{
  const ctx=context();
  const routeUnlimited=(node='coding')=>{
    const p={phase:'post_coding',targetNodeId:'coding',maxRounds:Infinity};
    guardRetry(ctx,node,failure);
    const entry=recoveryDecision(ctx,node,failure,p);
    ctx.state.recoveryLog.push(entry);
    return entry;
  };
  result(ctx,1,8);
  routeUnlimited();
  ctx.state.topologyDecision={mode:'diagnostic_assist'};
  result(ctx,2,4);
  assert.equal(routeUnlimited().progress.failed,4);
  for (let i=3; i<=5; i+=1) { result(ctx,i,4); assert.equal(routeUnlimited().action,'diagnose'); }
  result(ctx,6,4);
  assert.throws(()=>routeUnlimited(),/指纹|重复/);
});

test('complete TAP runs allow a smaller failure count but no cancelled or partial evidence',()=>{
  for (const cancelled of [0,1]) {
    const ctx=context();
    const check=(n,count)=>{
      const cases=Array.from({length:count},(_,i)=>'not ok '+(i+1)+' - failing '+i);
      result(ctx,n,count,1,{cleanTestFailure:false,command:'node --test',diagnostics:'',
        stdout:[...cases,'# tests 9','# pass '+(9-count),'# fail '+count,'# skipped 0',
          '# cancelled '+(n===3?cancelled:0),'# todo 0'].join('\n')});
      return route(ctx);
    };
    check(1,5);
    check(2,4);
    if(cancelled) assert.equal(check(3,2).action, 'hold');
    else assert.equal(check(3,2).progress.kind,'fewer_failures');
  }
});

test('a new commit, fewer lines, narrower filters or cycling old results do not establish progress',()=>{
  for(const [head,count,overrides] of [
    [2,4,{}],[3,8,{}],[3,4,{actualExecuted:false}],[3,4,{isolatedWorkspace:false}],
    [3,4,{fastFilteredPrecheck:true}],[3,4,{executionId:'execution-2'}],[3,4,{worktreeDirty:true}],
    [3,4,{command:'other runner'}],[3,4,{treeSha:'2'.repeat(40)}],
    [3,4,{stdout:'[unity-tests] PlayMode total=46 passed=42 failed=4 skipped=0'}],
    [3,4,{stdout:'[unity-tests] EditMode total=100 passed=100 failed=0 skipped=0\n[unity-tests] PlayMode total=46 passed=41 failed=4 skipped=1'}],
    [3,4,{stdout:'[unity-tests] EditMode total=100 passed=100 failed=0 skipped=0\n[unity-tests] PlayMode total=44 passed=40 failed=4 skipped=0'}],
  ]) {
    const ctx=twice();
    result(ctx,head,count,1,overrides);
    let stopped=false;
    try { stopped=route(ctx).action==='hold'; } catch (e) { stopped=/重复|指纹/.test(String(e?.message||e)); }
    assert.equal(stopped,true,JSON.stringify(overrides));
  }
  const ctx=twice(4,8);
  result(ctx,3,4);
  assert.equal(route(ctx).action,'hold');
  const stale=twice();
  result(stale,3,4,1,{commitSha:'b'.repeat(40)});
  assert.equal(route(stale).action,'hold');
});

test('no progress exception can bypass an explicit cap, disabled recovery or a different dispatch policy',()=>{
  for (const settings of [{repairLimits:{maxPerDefect:0}},{repairLimits:{maxPerDefect:2}},{repairLimits:{maxRepairRounds:0}},
    {maxAutoReworkRounds:0},{enableAutoRework:false},{dispatchPolicy:'static'}]){
    const ctx=twice();
    Object.assign(ctx.run,settings);
    result(ctx,3,4);
    let blocked=false;
    try { blocked=route(ctx).action==='hold'; } catch (e) { blocked=/重复|预算/.test(String(e?.message||e)); }
    assert.equal(blocked,true,JSON.stringify(settings));
  }
});
