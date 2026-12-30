import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import * as native from '../lib/agentic/brownfield/native.mjs';
import { runBrownfieldToolLoop } from '../lib/agentic/brownfield/tools.mjs';
import { fastCheckUnityCSharp } from '../lib/runtime/unity-fast-compile.mjs';
import { beginUnityCache } from '../lib/runtime/unity-library-cache.mjs';
import { projectVerificationCacheRoot } from '../lib/runtime/unity-probe-cache.mjs';
import * as host from '../lib/agentic/workflow/brownfield-nodes/engine-verification.mjs';
import { recoveryDecision, infrastructureAction } from '../lib/agentic/workflow/supervisor-recovery.mjs';
import { runRepoVerifyCommand } from '../lib/agentic/brownfield/verification.mjs';
import { validateBrownfieldTestEvidence } from '../lib/agentic/workflow/brownfield-verification.mjs';
import { createUnityQuickCheckBridge } from '../lib/runtime/unity-quick-check.mjs';

async function fixture(t) {
  const root=await mkdtemp(path.join(os.tmpdir(),'feedback-'));
  const original=process.env;
  process.env={...original,UNITY_EDITOR_PATH:process.execPath};
  for (const key of ['HANSER_UNITY_CACHE_ROOT','TASKFLOW_UNITY_CACHE_ROOT']) delete process.env[key];
  t.after(async()=>{process.env=original;await rm(root,{recursive:true,force:true,maxRetries:3});});
  const put=async (name,body='x')=>{
    const file=path.join(root,name);
    await mkdir(path.dirname(file),{recursive:true});
    await writeFile(file,body);
  };
  await put('ProjectSettings/ProjectVersion.txt','m_EditorVersion: 6000.6.5f1\n');
  await put('Packages/packages-lock.json','{}');
  return {root,put};
}

test('native worker finds a host verification seed without an env override or local Library',async t=>{
  const {root,put}=await fixture(t);
  await put('editor/Data/DotNetSdk/sdk/8/Roslyn/bincore/csc.dll');
  await put('editor/Data/Managed/UnityEngine/UnityEngine.CoreModule.dll');
  await put('Assets/Game.asmdef','{"name":"Game"}');
  await put('Assets/Main.cs');
  await put('Library/ScriptAssemblies/Unity.InputSystem.dll');
  await put('Library/ScriptAssemblies/OldGame.dll');
  const dataDir=path.join(root,'data');
  const seed=await beginUnityCache(root,root,await projectVerificationCacheRoot(root,dataDir));
  await seed.finish(true);
  assert.ok(seed.telemetry.saved);
  await rm(path.join(root,'Library'),{recursive:true});
  const check=()=>fastCheckUnityCSharp({repoPath:root,worktreePath:root,dataDir,
    env:{UNITY_EDITOR_PATH:path.join(root,'editor')},execImpl:async(_,args)=>{
      if (args[0]==='--version') return;
      const rsp=await readFile(args[1].slice(1),'utf8');
      assert.match(rsp,/Unity.InputSystem.dll/u);
      assert.doesNotMatch(rsp,/OldGame.dll/u);
      throw Object.assign(Error('bad source'),{stdout:'Main.cs(1,1): error CS0103: missing'});
    }});
  const failure=await check();
  assert.match(failure.errorsText||'',/CS0103/u);
  await put('Packages/packages-lock.json','{"version":2}');
  assert.equal((await check()).skipped,true);
});

test('a native heal is recompiled once and a still-red edit cannot be integrated',async t=>{
  const {root,put}=await fixture(t);
  const file='Assets/Player.cs';
  await put(file,'class Player {}');
  const fail={ok:false,errors:['CS0103'],errorsText:'CS0103',durationMs:1};
  for (const repaired of [false,true]) {
    let checks=0, repairs=0;
    const toolState={filesModified:new Set([file]),allowedWritePaths:[file]};
    const action=native.maybeHealUnityCompileErrors({
      llm:{async chat(){repairs++;return {changes:[{path:file,content:'class Player { int x; }'}]};}},
      baseRequest:[{},{}],worktreePath:root,allowedWritePaths:[file],toolState,receipts:[],
    },async()=>++checks===2 && repaired ? {ok:true}:fail);
    if(repaired) await action;
    else await assert.rejects(action,{code:'unity_fast_compile_error'});
    assert.deepEqual([checks,repairs],[2,1]);
  }
});

test('function-based Unity workers see focused checks only, and stale run_tests cannot trigger full verification',async t=>{
  const {root}=await fixture(t);
  const toolState={worktreePath:root,resolvedVerify:'node scripts/run-unity-tests.mjs'};
  let turns=0;
  await runBrownfieldToolLoop({toolState,messages:[],maxTurns:2,receipts:[],llm:{async chat({tools,messages}){
    const names=tools.map(t=>t.function.name);
    assert.ok(names.includes('unity_quick_check') && !names.includes('run_tests'));
    if(++turns===1) return {toolCalls:[{name:'run_tests',arguments:{}}]};
    assert.equal(JSON.parse(messages.at(-1).content).ok,false);
    return {content:'done'};
  }}});
  assert.equal(turns,2);
  assert.equal(toolState.lastTestResult,undefined);
  assert.equal(toolState.unityCheck,undefined);
});

test('a worker cannot run an unbounded suite or use even a green diagnostic to satisfy the release gate',async t=>{
  const {root}=await fixture(t);
  let calls=0;
  const bridge=createUnityQuickCheckBridge({cwd:root,hot:false,runFilteredTest:async()=>{
    calls++;
    return {ok:true,total:2,passedCases:['Game.First','Game.Second']};
  }});
  t.after(()=>bridge.dispose());
  const run=testFilter=>bridge.invoke({mode:'test',testFilter});
  assert.equal((await run('Game.*')).ok,false);
  assert.equal((await run('A.+')).ok,false);
  assert.equal(calls,0);
  const probe=await run('Game.First;Game.Second');
  assert.equal(probe.ok,true);
  assert.equal(probe.diagnosticOnly,true);
  assert.equal(calls,1);
  const result=validateBrownfieldTestEvidence({...probe,exitCode:0,actualExecuted:true,fullUnity:true});
  assert.equal(result.ok,false);
  assert.match(result.blockers.join(' '),/筛选预检/u);
});

test('a partial name, wrong method or incomplete batch cannot produce a green diagnostic',async t=>{
  const {root}=await fixture(t);
  const bridge=createUnityQuickCheckBridge({cwd:root,hot:false,runFilteredTest:async()=>({
    ok:true,total:1,passedCases:['Input.Tests.MoveFast(3)'],
  })});
  t.after(()=>bridge.dispose());
  const check=async testFilter=>(await bridge.invoke({mode:'test',testFilter})).ok;
  assert.equal(await check('Input.Tests.Move'),false);
  assert.equal(await check('Input.Tests.MoveFast;Input.Tests.Change'),false);
  assert.equal(await check('Tests.MoveFast'),true);
  assert.equal(await check('Input.Tests'),true);
});

test('an embedded PlayMode process timeout keeps the correct log tail and routes to diagnosis',async t=>{
  const {root,put}=await fixture(t);
  await put('scripts/run-unity-tests.mjs',[
    "import fs from 'node:fs';",
    "fs.mkdirSync('Logs/hanser-verify',{recursive:true});",
    "fs.writeFileSync('Logs/hanser-verify/unity-playmode-'+Date.now()+'-'+process.pid+'.log','last frame 41');",
    "fs.writeFileSync('Logs/hanser-verify/unity-playmode-'+Date.now()+'-9999999.log','foreign log');",
    "console.log('[unity-tests] EditMode total=99 passed=99 failed=0 skipped=0');",
    "console.error('Error: spawnSync C:/Editor/Unity.exe ETIMEDOUT');process.exitCode=1;",
  ].join('\n'));
  const result=await runRepoVerifyCommand(root,'node scripts/run-unity-tests.mjs',{skipFastUnityCompile:true});
  assert.equal(result.timedOut,true);
  assert.match(result.stderr,/last frame 41/u);
  assert.doesNotMatch(result.stderr,/foreign log/u);
  assert.equal(result.stderr.match(/last frame 41/gu)?.length,1);
  assert.equal(result.diagnostics.match(/last frame 41/gu)?.length,1);
  assert.doesNotMatch(result.diagnostics,/foreign log/u);
  const state={brownfield:{testResult:result},recoveryLog:[]};
  const err=Object.assign(Error(result.stderr),{code:'coding_verification_failed'});
  const decision=recoveryDecision({state,run:{enableAutoRework:true},graph:{}},'coding',err,{targetNodeId:'coding',maxRounds:3});
  assert.equal(decision.action,'diagnose');
  assert.equal(infrastructureAction(state,'EBUSY cache lock timeout'),'recheck');
});

test('Unity timeout without an owned log cannot borrow another runner’s tail',async t=>{
  const {root,put}=await fixture(t);
  await put('scripts/run-unity-tests.mjs',[
    "import fs from 'node:fs';",
    "fs.mkdirSync('Logs/hanser-verify',{recursive:true});",
    "fs.writeFileSync('Logs/hanser-verify/unity-editmode-'+Date.now()+'-'+(process.pid+1)+'.log','foreign evidence');",
    "console.error('Error: spawnSync C:/Editor/Unity.exe ETIMEDOUT');process.exitCode=1;",
  ].join('\n'));
  const result=await runRepoVerifyCommand(root,'node scripts/run-unity-tests.mjs',{skipFastUnityCompile:true});
  assert.equal(result.timedOut,true);
  assert.match(result.stderr,/ETIMEDOUT/u);
  assert.doesNotMatch(result.stderr,/foreign evidence|unity-timeout-log-tail/u);
  assert.doesNotMatch(result.diagnostics || '',/foreign evidence|unity-timeout-log-tail/u);
});

test('an EditMode timeout before the first suite summary still requests diagnosis',()=>{
  const stderr='Error: spawnSync C:/Editor/Unity.exe ETIMEDOUT';
  const testResult={ok:false,command:'node scripts/run-unity-tests.mjs',actualExecuted:true,stderr,stdout:''};
  const state={brownfield:{testResult},recoveryLog:[]};
  const err=Object.assign(Error(stderr),{code:'coding_verification_failed'});
  const decision=recoveryDecision({state,run:{enableAutoRework:true},graph:{}},'coding',err,{targetNodeId:'coding',maxRounds:3});
  assert.equal(decision.action,'diagnose');
  assert.equal(infrastructureAction(state,'EBUSY cache lock timeout'),'recheck');
});

test('only the same run and trusted reuse can reuse completed local host checks',async t=>{
  const {root}=await fixture(t);
  const stamp={executionId:'exec'};
  const testResult={ok:true,fullUnity:true,executionId:'exec',commitSha:'a',treeSha:'t',trustedFullUnityVerify:stamp};
  const bf={testResult,verificationTelemetry:{verificationReused:true},headCommitSha:'a'};
  const ctx={state:{brownfield:bf},run:{id:'run-1'}};
  const server={id:'hanser-local-unity',command:process.execPath};
  const manifest={mcpVerifiers:[{tool:'editor.status'}]};
  let calls=0;
  const execute=async()=>{calls++;return {ok:true,executed:1,candidateCommit:'a',results:[{ok:true,tool:manifest.mcpVerifiers[0].tool}]}};
  const verify=()=>host.verifyUnityHostOnce(ctx,root,server,manifest,execute);
  await verify();
  assert.equal((await verify()).reused,true);
  assert.equal(calls,1);
  manifest.mcpVerifiers[0].tool='console.status';
  await verify();
  ctx.forceFreshRun=true;
  await verify();
  ctx.forceFreshRun=false;
  testResult.trustedFullUnityVerify={...stamp};
  await verify();
  bf.verificationTelemetry.verificationReused=false;
  await verify();
  assert.equal(calls,5);
});
