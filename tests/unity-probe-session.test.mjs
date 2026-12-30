import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { createUnityQuickCheckBridge } from '../lib/runtime/unity-quick-check.mjs';
import { createUnityHotRunner } from '../lib/runtime/unity-hot-runner.mjs';

const testCase = {mode:'test',testPlatform:'EditMode',testFilter:'Tests.Move'};
const passed = {ok:true,total:1,passed:1,failed:0,passedCases:['Tests.Move']};

async function fixture(t, handler, options={}) {
  const cwd = await mkdtemp(path.join(os.tmpdir(),'tf-hot-fixture-'));
  const source = path.join(cwd,'Assets','Player.cs');
  await mkdir(path.dirname(source));
  await writeFile(source,'class Player {}');
  await mkdir(path.join(cwd,'.hanser-tmp'));
  await writeFile(path.join(cwd,'.hanser-tmp','private'),'sentinel');
  const projects=[], calls=[], exits=[], cold=[];
  const bridge = createUnityQuickCheckBridge({
    cwd,repoPath:cwd,hot:true,...options,
    runFilteredTest:async params=>{cold.push(params);return passed;},
    startHotEditor:async ({project})=>{
      projects.push(project);
      assert.notEqual(project,cwd);
      assert.equal(existsSync(path.join(project,'.hanser-tmp')),false);
      await mkdir(path.join(project,'Library'));
      await writeFile(path.join(project,'Library','sentinel'),'cached');
      return {
        async run(request) {
          calls.push(request);
          assert.equal(await readFile(path.join(project,'Library','sentinel'),'utf8'),'cached');
          return handler ? handler(project,request) : passed;
        },
        async dispose(){exits.push(project);},
      };
    },
  });
  t.after(async()=>{
    await bridge.dispose?.();
    await rm(cwd,{recursive:true,force:true});
  });
  return {cwd,source,projects,calls,exits,cold,bridge};
}

test('hot diagnostic reuses one private editor, reloads changed scripts, keeps a failed assertion local', async t=>{
  const {bridge,cwd,source,projects,calls,exits,cold}=await fixture(t, async (project,request)=>{
    if (request.action==='refresh') return {ok:true};
    if ((await readFile(path.join(project,'Assets','Player.cs'),'utf8')).includes('broken'))
      return {ok:false,cleanTestFailure:true,failures:['- FAIL Tests.Move: broken']};
    return passed;
  });
  assert.equal((await bridge.invoke(testCase)).probeMode,'hot');
  const second=await bridge.invoke({...testCase,testPlatform:'PlayMode'});
  assert.equal(second.sessionReused,true);
  assert.equal(second.diagnosticOnly,true);
  assert.equal(second.fullUnity,undefined);
  assert.equal(second.trustedFullUnityVerify,undefined);
  await writeFile(source,'class Player { int broken; }');
  const red = await bridge.invoke(testCase);
  assert.equal(red.ok,false);
  assert.equal(red.cleanTestFailure,true);
  assert.equal(red.refreshedFiles,1);
  await writeFile(source,'class Player { int healed; }');
  assert.equal((await bridge.invoke(testCase)).ok,true);
  assert.deepEqual(calls.map(x=>x.action),['editmode','playmode','refresh','editmode','refresh','editmode']);
  assert.ok(calls.every(x=>x.testFilter==='Tests.Move'));
  assert.equal(projects.length,1);
  assert.equal(cold.length,0);
  assert.equal(existsSync(path.join(cwd,'Library')),false);
  await bridge.dispose();
  await bridge.dispose();
  assert.deepEqual(exits,projects);
  assert.equal(existsSync(projects[0]),false);
});

test('new scripts, deleted scripts and non-script changes invalidate the diagnostic editor and its Library', async t=>{
  const {bridge,cwd,projects,exits}=await fixture(t);
  const extra = path.join(cwd,'Assets','Extra.cs');
  await bridge.invoke(testCase);
  await writeFile(extra,'class Extra {}');
  await bridge.invoke(testCase);
  await rm(extra);
  await bridge.invoke(testCase);
  await writeFile(path.join(cwd,'Assets','config.json'),'{}');
  await bridge.invoke(testCase);
  assert.equal(new Set(projects).size,4);
  assert.deepEqual(exits,projects.slice(0,3));
  assert.ok(exits.every(dir=>!existsSync(dir)));
});

test('each bridge owns a separate checkout, serializes calls and rejects malformed filters',async t=>{
  let count=0;
  const one=await fixture(t,async()=>{
    assert.equal(count++,0);
    await sleep(10);
    count--;
    return passed;
  });
  const two=await fixture(t);
  assert.equal((await one.bridge.invoke({...testCase,testFilter:'*'})).ok,false);
  assert.equal(one.projects.length,0);
  const results = await Promise.all([one.bridge.invoke(testCase),one.bridge.invoke(testCase),two.bridge.invoke(testCase)]);
  assert.ok(results.every(x=>x.probeMode==='hot'));
  assert.notEqual(two.projects[0],one.projects[0]);
  assert.equal(one.projects.length,1);
});

test('broken incremental bridge falls back once to the same isolated filter and drops the broken editor',async t=>{
  const {bridge,cwd,projects,exits,cold}=await fixture(t,async()=>{throw Error('editor died');});
  const result=await bridge.invoke(testCase);
  assert.equal(result.probeMode,'cold_fallback');
  assert.equal(cold.length,1);
  assert.equal(cold[0].testFilter,testCase.testFilter);
  assert.equal(cold[0].cwd,cwd);
  assert.equal(cold[0].isolateWorkspace,true);
  assert.deepEqual(exits,projects);
  assert.equal(exits.length,1);
  assert.equal(existsSync(projects[0]),false);
});

test('hot timeout or cancellation cannot cause an automatic second launch',async t=>{
  const timeout = await fixture(t,async()=>{throw new DOMException('timed out','TimeoutError');});
  const timedOut = await timeout.bridge.invoke(testCase);
  assert.equal(timedOut.ok,false);
  assert.equal(timedOut.timedOut,true);
  assert.equal(timeout.cold.length,0);
  const cancel=new AbortController();
  const pending=await fixture(t,async(_,request)=>{
    cancel.abort();
    request.signal.throwIfAborted();
  });
  assert.equal((await pending.bridge.invoke(testCase,{signal:cancel.signal})).ok,false);
  assert.equal(pending.cold.length,0);
  assert.equal(existsSync(pending.projects[0]),false);
});

test('idle diagnostics re-open a fresh editor and clean up a stale lock left by our own exited process',async t=>{
  const session = await fixture(t,async project=>{
    await mkdir(path.join(project,'Temp'),{recursive:true});
    await writeFile(path.join(project,'Temp','UnityLockfile'),'');
    return passed;
  },{hotIdleTimeoutMs:15});
  const {bridge,projects,exits}=session;
  assert.equal((await bridge.invoke(testCase)).probeMode,'hot');
  await sleep(65);
  assert.equal(exits.length,1);
  const next = await bridge.invoke(testCase);
  assert.equal(next.probeMode,'hot');
  assert.equal(next.sessionReused,false);
  assert.notEqual(projects[0],projects[1]);
  assert.equal(existsSync(projects[0]),false);
  await bridge.dispose();
  assert.deepEqual(exits,projects);
});

test('edits during an in-flight test invalidate its reply without retrying or exposing stale passing evidence',async t=>{
  const session = await fixture(t,async()=>{
    await writeFile(session.source,'class Player { int changed; }');
    return passed;
  });
  const result = await session.bridge.invoke(testCase);
  assert.equal(result.ok,false);
  assert.equal(result.stale,true);
  assert.equal(result.passedCases,undefined);
  assert.equal(session.cold.length,0);
  assert.equal(existsSync(session.projects[0]),false);
});

test('repair cards default to hot checks and the host can explicitly disable or enable them',async t=>{
  const old=process.env;
  process.env={...old};
  t.after(()=>{process.env=old;});
  delete process.env.HANSER_UNITY_HOT_RUNNER;
  delete process.env.TASKFLOW_UNITY_HOT_RUNNER;
  const check = async repairCard=>{
    const {bridge}=await fixture(t,null,{hot:undefined,repairCard});
    const result=await bridge.invoke(testCase);
    return result.probeMode;
  };
  assert.equal(await check(false),undefined);
  assert.equal(await check(true),'hot');
  process.env.HANSER_UNITY_HOT_RUNNER='0';
  assert.equal(await check(true),undefined);
  process.env.HANSER_UNITY_HOT_RUNNER='1';
  assert.equal(await check(false),'hot');
});

test('an unbound HTTP health response cannot receive project paths or test filters',async()=>{
  const seen=[];
  const runner=createUnityHotRunner({
    projectPath:'wrong',bridgeEnabled:true,
    fetchImpl:async (url,options)=>{
      seen.push([new URL(url).pathname,options.body]);
      return {ok:true,json:async()=>({ok:true})};
    },
  });
  try {
    const result = await runner.runIncremental({action:'editmode',testFilter:'Sensitive.Fixture'});
    assert.equal(result.mode,'batchmode_fallback');
    assert.deepEqual(seen,[['/health',undefined]]);
  } finally {await runner.dispose();}
});
