import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {mkdir, mkdtemp, readFile, rm, symlink, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {beginUnityCache, currentSeed, unitySeedOptions, withUnityCache} from '../lib/runtime/unity-library-cache.mjs';

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(),'tf-cache-pub-'));
  const repo = path.join(root,'repo');
  const cacheRoot = path.join(root,'cache');
  const previous = process.env.TASKFLOW_UNITY_CACHE_ROOT;
  process.env.TASKFLOW_UNITY_CACHE_ROOT = cacheRoot;
  t.after(async () => {
    if (previous === undefined) delete process.env.TASKFLOW_UNITY_CACHE_ROOT;
    else process.env.TASKFLOW_UNITY_CACHE_ROOT = previous;
    await rm(root,{recursive:true,force:true,maxRetries:4});
  });
  const put = async (project,name,bytes='ok') => {
    const file = path.join(project,name);
    await mkdir(path.dirname(file),{recursive:true});
    await writeFile(file,bytes);
  };
  const project = async name => {
    const dir = path.join(root,name);
    await put(dir,'ProjectSettings/ProjectVersion.txt','m_EditorVersion: 6000.6.5f1');
    await put(dir,'Packages/packages-lock.json','{}');
    return dir;
  };
  await project('repo');
  return {repo,project,put};
}

function event(text) {
  assert.match(text,/^unity_library_cache /u);
  return JSON.parse(text.slice('unity_library_cache '.length));
}

const clean = {ok:false,cleanTestFailure:true};
test('cache explains every rejected process result and clears stale errors on successful publication',async t => {
  const {repo,put} = await fixture(t);
  const session = await beginUnityCache(repo,repo);
  const logs = [];
  const finish = async (result,reason) => {
    await session.finish(result.ok,text => logs.push(event(text)),result);
    const data = logs.at(-1);
    assert.equal(data.saved,!reason);
    assert.equal(data.skipSaveReason,reason);
    return data;
  };
  await finish({ok:false},'not_clean_failure');
  await finish({...clean,timedOut:true},'timed_out');
  await finish({...clean,stopReason:'timeout'},'timed_out');
  await finish({...clean,aborted:true},'aborted');
  await finish({...clean,killed:true},'killed');
  await finish({...clean,signal:'SIGTERM'},'killed');
  await finish({...clean,terminationConfirmed:false},'termination_unconfirmed');
  await finish({...clean,compileError:true},'compile_error');
  await finish(clean,'no_cache_entries');
  await put(repo,'Library','invalid');
  assert.ok((await finish(clean,'save_error')).saveError);
  await rm(path.join(repo,'Library'));
  await put(repo,'Library/ArtifactDB');
  await finish(clean,'missing_import_databases');
  await put(repo,'Library/SourceAssetDB');
  await put(repo,'Library/DataStore/empty','');
  await finish(clean,'missing_import_blobs');
  await put(repo,'Library/DataStore/valid');
  assert.equal((await finish(clean,undefined)).saveError,undefined);
});

test('a stale seed is cold until a clean Unity 6.6 run publishes DataStore, Pipeline and isolated references',async t => {
  const {repo,project,put} = await fixture(t);
  for (const name of ['ArtifactDB','SourceAssetDB','Artifacts/blob']) await put(repo,'Library/'+name);
  await (await beginUnityCache(repo,repo)).finish(true);
  const first = await withUnityCache(await project('first'),repo,async (cwd,warm) => {
    assert.equal(warm,false);
    assert.ok(existsSync(path.join(cwd,'Library/Artifacts/blob')));
    for (const name of ['DataStore/blob','Pipeline/header','ScriptAssemblies/Unity.InputSystem.dll','ScriptAssemblies/Game.dll'])
      await put(cwd,'Library/'+name);
    return clean;
  });
  assert.ok(first.libraryCacheHit && first.unityCache.saved);
  const seed = await unitySeedOptions(repo,repo);
  const generation = await currentSeed(path.join(seed.cacheRoot,seed.seedKey));
  assert.ok(existsSync(path.join(generation,'ReferenceAssemblies/Unity.InputSystem.dll')));
  assert.ok(!existsSync(path.join(generation,'ReferenceAssemblies/Game.dll')));
  const second = await withUnityCache(await project('second'),repo,async (cwd,warm) => {
    assert.equal(warm,true);
    assert.equal(await readFile(path.join(cwd,'Library/Pipeline/header'),'utf8'),'ok');
    assert.ok(!existsSync(path.join(cwd,'Library/ReferenceAssemblies')));
    assert.ok(!existsSync(path.join(cwd,'Library/ScriptAssemblies')));
    return {...clean,stopReason:'timeout'};
  });
  assert.equal(second.unityCache.skipSaveReason,'timed_out');
  assert.equal(await currentSeed(path.join(seed.cacheRoot,seed.seedKey)),generation);
});

test('database directories and flat stores are copied case-insensitively without accepting linked or empty data',async t => {
  const {repo,project,put} = await fixture(t);
  const session = await beginUnityCache(repo,repo);
  await put(repo,'Library/artifactdb/db');
  await put(repo,'Library/SOURCEASSETDB/db');
  const external = await project('untrusted');
  const store = path.join(repo,'Library/datastore');
  await symlink(external,store,'junction');
  await session.finish(false,null,clean);
  assert.equal(session.telemetry.skipSaveReason,'missing_import_blobs');
  await rm(store);
  await put(repo,'Library/datastore');
  await session.finish(false,null,clean);
  assert.ok(session.telemetry.saved);
  const target = await project('target');
  await withUnityCache(target,repo,async (cwd,warm) => {
    assert.equal(warm,true);
    for (const name of ['ArtifactDB/db','SourceAssetDB/db','DataStore'])
      assert.ok(existsSync(path.join(cwd,'Library',name)));
    return {ok:true};
  });
});

test('probe exceptions preserve the error and record skipped publication',async t => {
  const {repo} = await fixture(t);
  const logs = [];
  const launch = async () => { throw new Error('launcher failure'); };
  await assert.rejects(withUnityCache(repo,repo,launch,text => logs.push(event(text))),/launcher failure/u);
  assert.equal(logs[0]?.skipSaveReason,'verification_error');
});
