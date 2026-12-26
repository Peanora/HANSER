import test from 'node:test';
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { EventEmitter } from 'node:events';
import { writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { cleanUnityAssertion, failureFrames } from '../lib/agentic/workflow/unity-diagnostics.mjs';
import { completedAssertionFailure, parseUnityResults, runFilteredUnityTest } from '../lib/runtime/unity-quick-check.mjs';

const failed = '<test-run total="50" result="Failed" passed="47" failed="2" skipped="0" inconclusive="1">\r\n' +
  '<test-suite result="Failed" label="Error" site="SetUp"><failure><message>setup</message></failure>' +
  '<test-case fullname="City.Bake" result="Failed" site="Parent" /></test-suite></test-run>\r\n';
const passed = '<test-run result="Passed" total="1" passed="1" failed="0"></test-run>';

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(),'tf-completion-'));
  const repo = path.join(root,'project');
  const env = process.env;
  process.env = {...env,TASKFLOW_UNITY_CACHE_ROOT:path.join(root,'cache')};
  delete process.env.TASKFLOW_UNITY_QUICK_TEST_TIMEOUT_MS;
  t.after(async()=>{ process.env=env; await rm(root,{recursive:true,force:true,maxRetries:4}); });
  async function put(file,text='blob',dir=repo) {
    const target = path.join(dir,file);
    await mkdir(path.dirname(target),{recursive:true});
    await writeFile(target,text);
  }
  await put('ProjectSettings/ProjectVersion.txt','m_EditorVersion: 6000.6.5f1');
  await put('Packages/packages-lock.json','{}');
  return {repo,put};
}

test('NUnit totals include inconclusive and suite setup errors without one detail per failure',()=>{
  assert.equal(parseUnityResults(failed).inconclusive,1);
  for (const code of [0,2]) {
    assert.equal(completedAssertionFailure(failed,code),true);
    assert.equal(completedAssertionFailure(failed.replace(/<test-case[^>]+>/u,''),code),true);
  }
  for (const code of [null,1,3,137]) assert.equal(completedAssertionFailure(failed,code),false);
  for (const xml of [failed.replace('47','46'),failed.replace('47','-1'),failed.slice(0,-4),passed])
    assert.equal(completedAssertionFailure(xml,2),false);
});

test('large reports still need a closing tag and suite-level setup traces retain the legacy source',async t=>{
  const {repo,put}=await fixture(t);
  const start=Date.now(), pid=process.pid;
  const report='Logs/taskflow-verify/editmode-results-'+start+'-'+pid+'.xml';
  const check=()=>cleanUnityAssertion(pid,start,repo,{code:1,stderr:'Error: EditMode 未全部通过，退出码 2\r\n'});
  const large=failed.replace('</test-run>','<output>'+'a'.repeat(2_100_000)+'</output></test-run>');
  await put(report,large);
  assert.equal(await check(),true);
  await put(report,large.slice(0,-6));
  assert.equal(await check(),false);
  const xml=failed.replace('</failure>','<stack-trace>at Assets/Editor/Baker.cs:314</stack-trace></failure>');
  assert.match(failureFrames(xml),/setup[\s\S]+Assets\/Editor\/Baker.cs:314/u);
});

test('binds CRLF Node errors to each fresh suite XML and rejects partial, timed out or compiler failures',async t=>{
  const {repo,put}=await fixture(t);
  const start=Date.now(), pid=process.pid;
  const report = name=>'Logs/taskflow-verify/'+name+'-'+start+'-'+pid;
  const edit = report('editmode-results')+'.xml', play = report('playmode-results')+'.xml';
  const first='EditMode 未全部通过，退出码 2';
  const summary=first+'；PlayMode 未全部通过，退出码 0';
  const check=(msg,extra={})=>cleanUnityAssertion(pid,start,repo,{code:1,stderr:'\r\nError: '+msg+'\r\n    at run()\r\n',...extra});
  await put(edit,failed);
  assert.equal(await check(first),true);
  assert.equal(await check(summary),false);
  await put(play,failed);
  assert.equal(await check(summary),true);
  assert.equal(await check('EditMode + PlayMode failed, exit code 2',{code:2}),true);
  assert.equal(await check(summary.replace('退出码 0','退出码 1')),false);
  assert.equal(await check(summary,{timedOut:true}),false);
  assert.equal(await check(summary,{code:3}),false);
  assert.equal(await check(first),false);
  await put(play,passed);
  assert.equal(await check(first),true);
  await put(play,failed.slice(0,-5));
  assert.equal(await check(first),false);
  await put(play,failed);
  await put(report('unity-playmode')+'.log','Assets/Game.cs(3,1): error CS1001');
  assert.equal(await check(summary),false);
});

test('filtered cold assertion publishes an imported Library, warm pass updates it, timeout cannot replace it',async t=>{
  const {repo,put}=await fixture(t);
  const times=[];
  let attempt=0;
  const launch=async ({cwd,timeoutMs})=>{
    times.push(timeoutMs);
    attempt++;
    if (attempt>1) assert.equal(await readFile(path.join(cwd,'Library/DataStore/blob'),'utf8'),attempt===2?'1':'2');
    for (const file of ['ArtifactDB','SourceAssetDB','DataStore/blob','Pipeline/data','ScriptAssemblies/Unity.InputSystem.dll'])
      await put('Library/'+file,String(attempt),cwd);
    if (attempt===3) return {ok:false,total:1,failed:1,cleanTestFailure:true,stopReason:'timeout',timedOut:true};
    return {...parseUnityResults(attempt===1?failed:passed),cleanTestFailure:attempt===1};
  };
  const run=(extra={})=>runFilteredUnityTest({cwd:repo,platform:'EditMode',testFilter:'City.Bake',isolateWorkspace:true,launch,...extra});
  const red=await run();
  assert.equal(red.ok,false);
  assert.equal(red.unityCache.saved,true);
  assert.equal((await run()).unityCache.saved,true);
  process.env.TASKFLOW_UNITY_QUICK_TEST_TIMEOUT_MS='450000';
  const timeout=await run();
  assert.equal(timeout.unityCache.saved,false);
  assert.equal(timeout.timedOut,true);
  await run({timeoutMs:500000});
  assert.deepEqual(times,[420000,240000,450000,500000]);
});

test('the filtered launcher preserves real process status, compiler diagnostics and -testFilter',async t=>{
  const {repo}=await fixture(t);
  process.env.UNITY_EDITOR_PATH=process.execPath;
  let next;
  const calls=[];
  const mock=t.mock.method(childProcess,'spawn',(_,args)=>{
    const value=flag=>args[args.indexOf(flag)+1];
    calls.push([value('-testPlatform'),value('-testFilter')]);
    writeFileSync(value('-testResults'),next.xml);
    writeFileSync(value('-logFile'),next.log || '');
    const child=Object.assign(new EventEmitter(),{
      stdout:new EventEmitter(),stderr:new EventEmitter(),stdin:Object.assign(new EventEmitter(),{end(){}}),
    });
    queueMicrotask(()=>child.emit('close',next.code,null));
    return child;
  });
  syncBuiltinESMExports();
  t.after(()=>{ mock.mock.restore(); syncBuiltinESMExports(); });
  const run=(xml,code,log='')=>{
    next={xml,code,log};
    return runFilteredUnityTest({cwd:repo,platform:'PlayMode',testFilter:'City.Bake'});
  };
  assert.equal((await run(failed,2)).cleanTestFailure,true);
  assert.equal((await run(failed,1)).cleanTestFailure,false);
  assert.equal((await run(passed,0)).ok,true);
  const compile=await run('',1,'Assets/Editor/Baker.cs(3,1): error CS0103');
  assert.equal(compile.compileError,true);
  assert.match(compile.failures.join('\n'),/Baker\.cs/u);
  assert.equal((await run('<test-run result="Passed" total="0"></test-run>',0)).noMatches,true);
  assert.deepEqual(calls,Array(5).fill(['PlayMode','City.Bake']));
});
