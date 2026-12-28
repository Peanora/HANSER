import {test} from 'node:test';
import assert from 'node:assert/strict';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {editorEnvironment} from '../lib/runtime/unity-candidate.mjs';
import {runRepoVerifyCommand} from '../lib/agentic/brownfield.mjs';

test('editor binds disposable path only for explicitly isolated project',()=>{
  assert.equal(editorEnvironment().HANSER_UNITY_ISOLATED_PROJECT,undefined);
  assert.equal(editorEnvironment(tmpdir()).HANSER_UNITY_ISOLATED_PROJECT,tmpdir());
});
test('Unity stage binding always matches temporary project and is stripped from in-place invocations',async t=>{
  const cwd=await mkdtemp(join(tmpdir(),'stage-check-'));
  const env=process.env;
  process.env={...env,HANSER_UNITY_ISOLATED_PROJECT:cwd};
  t.after(async()=>{process.env=env;await rm(cwd,{recursive:true,force:true});});
  await writeFile(join(cwd,'run-unity-tests.mjs'),`
    const s=process.env.HANSER_UNITY_ISOLATED_PROJECT;
    console.log(s===process.cwd()?'bound':s?'wrong':'absent');
  `);
  const run=isolateCleanRun=>runRepoVerifyCommand(cwd,'node run-unity-tests.mjs',{isolateCleanRun,skipFastUnityCompile:true,runSource:'coding'});
  assert.match((await run(true)).stdout,/bound/u);
  assert.match((await run(false)).stdout,/absent/u);
});
