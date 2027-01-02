import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, readFile, readdir, rename, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createNativeCoder } from '../desktop/cli/native-coder.mjs';
import { createUnityQuickCheckBridge } from '../lib/runtime/unity-quick-check.mjs';
import { buildBrownfieldMessages } from '../lib/agentic/brownfield/messages.mjs';
import { buildPmPlanMessages } from '../lib/agentic/prompts/planning.mjs';
import { runBrownfieldToolLoop } from '../lib/agentic/brownfield/tools.mjs';
import { runParallelWorktreeCoding } from '../lib/agentic/parallel-coder.mjs';
import { buildCodingCommonOptions } from '../lib/agentic/workflow/brownfield-nodes/coding-context.mjs';

const helper = '.hanser-tmp/unity-check.cjs';
const exec = promisify(execFile);
async function check(cwd, ...args) {
  const result = await exec(process.execPath, [helper, ...args], {cwd, windowsHide:true, timeout:10000})
    .catch(e => { if (!e.stdout) throw e; return e; });
  const reply = JSON.parse(result.stdout);
  assert.equal(Boolean(result.code), !reply.ok);
  assert.equal(reply.diagnosticOnly, true);
  return reply;
}

async function fixture(t) {
  const workspace = await mkdtemp(path.join(os.tmpdir(), 'native-diag-'));
  t.after(() => rm(workspace, {recursive:true, force:true}));
  await mkdir(path.join(workspace, 'ProjectSettings'));
  await writeFile(path.join(workspace, 'ProjectSettings/ProjectVersion.txt'), 'test fixture');
  await writeFile(path.join(workspace, 'Player.cs'), 'class Player {}');
  return {workspace, taskId:'test', canWrite:file => file === 'Player.cs', writePaths:['Player.cs']};
}

function coder(key, execute, {minimalPrototype = false, onDispose = () => {}, onDiagnostic = () => {}} = {}) {
  return createNativeCoder({
    launch:{key}, model:'offline', run:{id:'r', projectId:'p', brownfieldState:{repositoryProfile:{minimalPrototype}}},
    execute, createQuickCheck:options => {
      const bridge = createUnityQuickCheckBridge({...options, hot:false,
        runCompile:async params => {
          assert.equal(params.worktreePath, options.cwd);
          onDiagnostic(params);
          return {ok:true, checkedAssemblies:1, durationMs:2};
        },
        runFilteredTest:async params => {
          assert.equal(params.cwd, options.cwd);
          assert.equal(params.isolateWorkspace, true);
          onDiagnostic(params);
          return {ok:false, total:1, failed:1, failures:['- FAIL Input.Tests.Move: expected 1, actual 0']};
        },
      });
      return {...bridge, dispose:onDispose};
    },
  });
}
const turn = nativeTask => ({nativeTask, messages:[{role:'user', content:'test'}]});

for (const key of ['agy','claude','gemini']) {
  test(key+' writable Unity worker can call the bounded diagnostic using a real local subprocess', async t => {
    const task = await fixture(t);
    task.useStreamingProjection = key === 'gemini';
    let disposed = 0;
    const calls = [];
    const llm = coder(key, async ({prompt, cwd, toolBridge}) => {
      assert.match(prompt, /node \.hanser-tmp\/unity-check\.cjs compile/u);
      assert.match(prompt, /test EditMode/u);
      assert.ok(!prompt.includes(cwd));
      assert.equal(toolBridge, undefined);
      assert.notEqual(cwd, task.workspace);
      await writeFile(path.join(cwd,'Player.cs'), 'class Player { int Health; }');
      const compiled = await check(cwd, 'compile');
      assert.equal(compiled.ok, true);
      const failed = await check(cwd, 'test', 'PlayMode', 'Input.Tests.Move');
      assert.equal(failed.ok, false);
      assert.match(JSON.stringify(failed), /expected 1, actual 0/u);
      assert.equal(calls[1].testFilter, 'Input.Tests.Move');
      assert.equal(calls[1].platform, 'PlayMode');
      return {text:'diagnostics attempted'};
    }, {onDispose:() => disposed++, onDiagnostic:params => calls.push(params)});
    const result = await llm.chat(turn(task));
    assert.deepEqual(result.changes.map(c => c.path), ['Player.cs']);
    assert.deepEqual(result.receipt.unityDiagnostics.map(x => [x.mode,x.ok,x.testFilter]),
      [['compile',true,undefined],['test',false,'Input.Tests.Move']]);
    assert.doesNotMatch(JSON.stringify(result.receipt.unityDiagnostics),/actual 0|native-diag|tf-native/u);
    assert.equal(disposed, 1);
    assert.equal(calls.length, 2);
    await assert.rejects(readFile(path.join(task.workspace,helper)),{code:'ENOENT'});
  });
}

test('host rejects unscoped, malformed and unfiltered requests before executing any command', async t => {
  const task = await fixture(t);
  let called = 0;
  const llm = coder('agy', async ({cwd}) => {
    for (const args of [['compile','../path'],['test','PlayMode'],['test','EditMode','*'],
      ['test','PlayMode','Any.*'],['test','Invalid','Input.Tests'],['test','PlayMode','../Other'],['shell','dir']]) {
      assert.equal((await check(cwd, ...args)).ok,false);
    }
    await writeFile(path.join(cwd, 'unauthorized.cs'), 'class Other {}');
    assert.equal((await check(cwd,'compile')).ok,false);
    await rm(path.join(cwd,'unauthorized.cs'));
    assert.equal((await check(cwd,'compile')).ok,true);
    return {text:'done'};
  }, {onDiagnostic:() => called++});
  await llm.chat(turn(task));
  assert.equal(called, 1);
});

test('minimal prototype is compile-only and a retired pipe cannot be reused', async t => {
  const task = await fixture(t);
  let copy;
  let disposed = 0;
  const llm = coder('claude', async ({cwd,prompt}) => {
    assert.match(prompt, /unity-check\.cjs compile/u);
    assert.doesNotMatch(prompt, /unity-check\.cjs test/u);
    copy = await readFile(path.join(cwd,helper));
    assert.equal((await check(cwd,'test','EditMode','Input.Tests.Move')).ok,false);
    throw Error('fake transport failure');
  }, {minimalPrototype:true, onDispose:() => disposed++});
  await assert.rejects(llm.chat(turn(task)), /fake transport failure/u);
  assert.equal(disposed,1);
  await mkdir(path.join(task.workspace,'.hanser-tmp'));
  await writeFile(path.join(task.workspace,helper),copy);
  assert.equal((await check(task.workspace,'compile')).ok,false);
});

test('Codex keeps its native RPC and no shell helper; read-only workers get neither', async t => {
  const task = await fixture(t);
  for (const key of ['codex','agy']) {
    const llm = coder(key,async ({cwd, toolBridge, prompt}) => {
      assert.doesNotMatch(prompt, /unity-check\.cjs/u);
      await assert.rejects(readFile(path.join(cwd,helper)), {code:'ENOENT'});
      if (key === 'codex' && process.platform === 'win32') assert.equal(toolBridge.tool.name,'unity_quick_check');
      else assert.equal(toolBridge,undefined);
      return {text:'done'};
    });
    const {receipt} = await llm.chat(turn({...task, readOnly:key==='agy'}));
    assert.equal(receipt.unityDiagnostics,undefined);
  }
});

test('cancelling an IPC diagnostic closes the pipe and awaits host cancellation', {timeout:20000}, async t => {
  const {withUnityCheckCli} = await import('../desktop/cli/unity-check-cli.mjs');
  const {workspace} = await fixture(t);
  await mkdir(path.join(workspace,'.hanser-tmp'));
  const started = Promise.withResolvers();
  const controller = new AbortController();
  let stopped = false;
  const bridge = {async invoke(_args, {signal}) {
    started.resolve();
    await new Promise(resolve => signal.addEventListener('abort',resolve,{once:true}));
    stopped = true;
    return {ok:false};
  }};
  await withUnityCheckCli(workspace,bridge,controller.signal,async () => {
    const request = check(workspace,'compile');
    await started.promise;
    controller.abort();
    assert.equal((await request).ok,false);
  });
  assert.equal(stopped,true);
});

test('the helper never opens a socket, which agy sandboxes refuse with EPERM', async t => {
  const task = await fixture(t);
  const llm = coder('agy', async ({cwd,prompt}) => {
    assert.doesNotMatch(await readFile(path.join(cwd,helper),'utf8'),/node:net|\.sock|pipe/u);
    assert.match(prompt,/Never request permission to run a command outside the sandbox/u);
    assert.match(prompt,/add or change a test, run that named test once/u);
    assert.equal((await check(cwd,'compile')).ok,true);
    return {text:'done'};
  });
  await llm.chat(turn(task));
});

test('a killed caller frees the host diagnostic and a linked request is not read', {timeout:20000}, async t => {
  const {withUnityCheckCli} = await import('../desktop/cli/unity-check-cli.mjs');
  const {workspace} = await fixture(t);
  await mkdir(path.join(workspace,'.hanser-tmp'));
  const box = path.join(workspace,'.hanser-tmp/unity-check');
  const modes = [];
  const bridge = {async invoke(args, {signal}) {
    modes.push(args.mode);
    if (modes.length === 1) await new Promise(resolve => signal.addEventListener('abort',resolve,{once:true}));
    return {mode:args.mode,ok:true};
  }};
  const answer = async id => {
    for (let i = 0; i < 100; i++) {
      const text = await readFile(path.join(box,id+'.reply'),'utf8').catch(() => null);
      if (text) return JSON.parse(text);
      await new Promise(resolve => setTimeout(resolve,50));
    }
    throw Error('no reply');
  };
  await withUnityCheckCli(workspace,bridge,undefined,async () => {
    const token = await readFile(path.join(box,'ready'),'utf8');
    const dead = '00000000-0000-4000-8000-000000000001';
    const request = path.join(box,dead+'.request');
    await writeFile(request+'.tmp',JSON.stringify([token,'compile']));
    await utimes(request+'.tmp',new Date(0),new Date(0));
    await rename(request+'.tmp',request);
    await answer(dead);
    assert.equal((await check(workspace,'compile')).ok,true);
    if (process.platform !== 'win32') {
      const linked = '00000000-0000-4000-8000-000000000002';
      await writeFile(path.join(workspace,'outside.json'),JSON.stringify([token,'compile']));
      await symlink(path.join(workspace,'outside.json'),path.join(box,linked+'.request'));
      assert.equal((await answer(linked)).ok,false);
    }
    assert.equal(modes.length,2);
  },{staleMs:3000});
  assert.ok(!(await readdir(box)).includes('ready'));
});

test('skipped compiler and diagnostics containing host paths are never success or full reports', async t => {
  const {withUnityCheckCli} = await import('../desktop/cli/unity-check-cli.mjs');
  const {workspace} = await fixture(t);
  await mkdir(path.join(workspace,'.hanser-tmp'));
  const bridge = {invoke:async () => ({
    mode:'compile', ok:true, skipped:true, reason:'unity_library_cache_not_ready',
    errorsText:'C:\\Users\\someone\\checkout\\Assets\\Player.cs error\nAPI_KEY=do-not-return',
    secret:'do-not-return',
  })};
  await withUnityCheckCli(workspace,bridge,new AbortController().signal,async () => {
    const result = await check(workspace,'compile');
    assert.equal(result.ok,false);
    assert.equal(result.skipped,true);
    assert.match(result.detail,/Player.cs/u);
    assert.doesNotMatch(JSON.stringify(result),/someone|do-not-return/u);
  });
});

function setQuickCheck(t, enabled) {
  const previous = process.env.HANSER_UNITY_QUICK_CHECK;
  process.env.HANSER_UNITY_QUICK_CHECK = enabled ? '1' : '0';
  t.after(() => {
    if (previous === undefined) delete process.env.HANSER_UNITY_QUICK_CHECK;
    else process.env.HANSER_UNITY_QUICK_CHECK = previous;
  });
}

test('managed disabled Unity diagnostics hide both tools and reject stale calls without a full run', async t => {
  setQuickCheck(t, false);
  const {workspace} = await fixture(t);
  const messages = [];
  const toolState = {worktreePath:workspace,resolvedVerify:'node scripts/run-unity-tests.mjs'};
  await runBrownfieldToolLoop({toolState,messages,maxTurns:1,receipts:[],llm:{async chat({tools}) {
    assert.ok(!tools.some(tool => ['run_tests','unity_quick_check'].includes(tool.function.name)));
    return {toolCalls:[{name:'run_tests'},{name:'unity_quick_check',arguments:{mode:'compile'}}]};
  }}});
  assert.equal(toolState.lastTestResult, undefined);
  const replies = messages.filter(m => m.role === 'tool').map(m => JSON.parse(m.content));
  assert.equal(replies.length, 2);
  assert.ok(replies.every(result => !result.ok && result.diagnosticOnly && result.error));
});

test('managed custom verify commands stay host-only for Unity projects but usable on plain Node repos', async t => {
  setQuickCheck(t, true);
  for (const unityProject of [true, false]) {
    const inspection = {techStack:'node', existingPaths:unityProject ? ['ProjectSettings/ProjectVersion.txt'] : []};
    const resolvedVerify = 'npm test';
    const messages = buildBrownfieldMessages({requirements:'fix', inspection, worktree:{}, resolvedVerify});
    assert.equal(messages[0].content.includes('Run `run_tests`'), !unityProject);
    const toolState = {unityProject, resolvedVerify};
    await runBrownfieldToolLoop({toolState, messages, maxTurns:1, receipts:[], llm:{async chat({tools}) {
      const names = tools.map(tool => tool.function.name);
      assert.equal(names.includes('run_tests'), !unityProject);
      assert.equal(names.includes('unity_quick_check'), false);
      return unityProject ? {toolCalls:[{name:'run_tests'}]} : {};
    }}});
    if (unityProject) assert.equal(JSON.parse(messages.at(-1).content).diagnosticOnly,true);
  }
});

test('managed minimal prototype reaches a real Git worker and its serial retry as compile-only', async t => {
  setQuickCheck(t, true);
  const {workspace} = await fixture(t);
  const worktreesRoot = await mkdtemp(path.join(os.tmpdir(), 'managed-wt-'));
  t.after(() => rm(worktreesRoot, {recursive:true, force:true}));
  const git = (...args) => exec('git',args,{cwd:workspace, windowsHide:true});
  await git('init','-b','main');
  await git('add','.');
  await git('-c','user.name=Test','-c','user.email=test@local.invalid','commit','-m','fixture');
  const common = buildCodingCommonOptions({
    graph:{targetRepoPath:workspace}, state:{repositoryProfile:{engine:'unity',minimalPrototype:true}},
    run:{}, requirements:'notes', worktreesRoot, runId:'managed', ac:new AbortController(),
  });
  const available = [];
  let refusal;
  const result = await runParallelWorktreeCoding({
    ...common, verifyCommand:'node scripts/run-unity-tests.mjs', skipFinalVerify:true,
    tasks:[{id:'notes', title:'notes', writePaths:['notes.md']}], fallbackFailedWorkersToSerial:true,
    llmForRole:{async chat({tools,messages}) {
      const reply = messages.find(m => m.role === 'tool' && m.name === 'unity_quick_check');
      if (reply) {
        refusal = JSON.parse(reply.content);
        return {toolCalls:[{name:'write_file',arguments:{path:'notes.md',content:'done'}},{name:'finish'}]};
      }
      const modes = tools.find(tool => tool.function.name === 'unity_quick_check')?.function.parameters.properties.mode.enum;
      available.push(modes);
      if (available.length === 1) throw Error('force a serial retry');
      assert.deepEqual(modes, ['compile']);
      return {toolCalls:[{name:'unity_quick_check',arguments:{mode:'test',testPlatform:'PlayMode',testFilter:'Suite.Move'}}]};
    }},
  });
  assert.deepEqual(available, [['compile'], ['compile']]);
  assert.equal(refusal?.ok, false);
  assert.equal(refusal?.diagnosticOnly, true);
  assert.match(refusal?.error, /最小原型/u);
  assert.ok(result.testResult.skipped);
  assert.equal(await readFile(path.join(result.worktreePath,'notes.md'),'utf8'),'done');
});

test('Unity planning and coding preserve end-to-end assertions and request filterable reproductions', () => {
  const plan = buildPmPlanMessages({repositoryProfile:{engine:'unity'}, repository:{techStack:'unity'},
    spec:{title:'game', requirements:[]}, requirements:'change game'});
  const [system, user] = buildBrownfieldMessages({requirements:'change game', inspection:{techStack:'unity', existingPaths:[]},
    worktree:{}, resolvedVerify:'node scripts/run-unity-tests.mjs'});
  for (const text of [plan[0].content, user.content]) {
    assert.match(text, /testFilter/u);
    assert.match(text, /pure C#/iu);
    assert.match(text, /end-to-end/iu);
  }
  assert.doesNotMatch(system.content,/Run .run_tests./u);
});
