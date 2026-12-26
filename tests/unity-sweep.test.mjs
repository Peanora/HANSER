import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const template = new URL('../lib/runtime/templates/run-unity-tests.mjs', import.meta.url);
const pass = {status:0, xml:'<test-run result="Passed" total="1" passed="1" failed="0" skipped="0"></test-run>'};
const failure = name => ({
  status:2,
  xml:'<test-run result="Failed" total="1" passed="0" failed="1" skipped="0">'
    + '<test-case fullname="Game.'+name+'" result="Failed"><failure><message>expected true</message></failure></test-case></test-run>',
});

// Run the standalone script exactly as a repository would, replacing only Unity.
async function runner(t) {
  const cwd = await mkdtemp(path.join(os.tmpdir(),'tf-unity-sweep-'));
  t.after(()=>rm(cwd,{recursive:true,force:true,maxRetries:4}));
  await mkdir(path.join(cwd,'ProjectSettings'));
  await writeFile(path.join(cwd,'ProjectSettings/ProjectVersion.txt'),'m_EditorVersion: 6000.6.5f1');
  const script = `
    import child from 'node:child_process';
    import {syncBuiltinESMExports} from 'node:module';
    import {writeFileSync} from 'node:fs';
    child.spawnSync=(_,args)=>{
      const arg=key=>args[args.indexOf(key)+1];
      const suite=JSON.parse(process.env.TEST_SUITES)[arg('-testPlatform')];
      if (suite.xml) writeFileSync(arg('-testResults'),suite.xml);
      if (suite.log) writeFileSync(arg('-logFile'),suite.log);
      return {status:suite.status};
    };
    syncBuiltinESMExports();
    await import(${JSON.stringify(template.href)});
  `;
  return (EditMode,PlayMode) => spawnSync(process.execPath,['--input-type=module','-e',script],{
    cwd,encoding:'utf8',windowsHide:true,
    env:{...process.env,UNITY_EDITOR_PATH:process.execPath,TASKFLOW_UNITY_TEST_PLATFORM:'both',
      TASKFLOW_UNITY_TEST_FILTER:undefined,TEST_SUITES:JSON.stringify({EditMode,PlayMode})},
  });
}

test('one failed sweep reports both suites, their individual failures and both Unity exit codes', async t=>{
  const run = await runner(t);
  const result = run({...failure('EditCase'),status:0},failure('PlayCase'));
  assert.equal(result.status,1,result.stderr);
  assert.match(result.stdout,/\[unity-tests\] EditMode total=1 passed=0 failed=1[\s\S]*\[unity-tests\] PlayMode total=1 passed=0 failed=1/u);
  assert.match(result.stderr,/- FAIL Game.EditCase:.*expected true[\s\S]*- FAIL Game.PlayCase:.*expected true/u);
  assert.match(result.stderr,/^Error: EditMode 未全部通过，退出码 0；PlayMode 未全部通过，退出码 2$/mu);
});

test('either suite alone can fail a complete sweep', async t=>{
  const run = await runner(t);
  for (const platform of ['EditMode','PlayMode']) {
    const result = platform==='EditMode' ? run(failure('EditCase'),pass) : run(pass,failure('PlayCase'));
    assert.equal(result.status,1,result.stderr);
    assert.match(result.stdout,/EditMode[\s\S]+PlayMode/u);
    assert.ok(result.stderr.includes('Error: '+platform+' 未全部通过，退出码 2'));
  }
});

test('compiler errors, missing or truncated EditMode XML and empty runs stop before PlayMode', async t=>{
  const run = await runner(t);
  const edit = failure('EditCase');
  for (const broken of [
    {status:1}, {...edit,xml:edit.xml.slice(0,-1)}, {...edit,xml:'<test-run result="Failed" total="0" failed="0"></test-run>'},
    ...['Scripts have compiler errors','Compilation failed','Assets/A.cs(3,1): error CS1002'].map(log=>({...edit,log})),
  ]) {
    const result = run(broken,pass);
    assert.equal(result.status,1,result.stderr);
    assert.match(result.stdout,/\[unity-tests\] EditMode/u);
    assert.doesNotMatch(result.stdout,/PlayMode/u);
    if (broken.log) assert.ok(result.stderr.includes(broken.log));
  }
});
