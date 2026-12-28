import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { registerVerificationFixtures, withVerificationFixtures } from '../lib/runtime/verification-fixtures.mjs';

const hash = bytes=>createHash('sha256').update(bytes).digest('hex');
const sample=()=>({name:'legacy',pin:'DEMO_MANIFEST_SHA256',files:{
  'manifest.json':{bytes:Buffer.from('{}'),sha256:hash('{}')},
  'slot.save.json':{bytes:Buffer.from('{"foo":42}'),sha256:hash('{"foo":42}')}
}});
async function setup(t) {
  const root=await mkdtemp(path.join(os.tmpdir(),'fixture-test-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const repo=path.join(root,'repo'), stage=path.join(root,'stage');
  await mkdir(repo); await mkdir(stage);
  return {repo,stage,slot:path.join(stage,'TestData','legacy','slot.save.json')};
}

test('host inputs are immutable snapshots bound to one worktree and supplied in isolation',async t=>{
  const {repo,stage,slot}=await setup(t);
  const bundle=sample();
  const release=registerVerificationFixtures(repo,bundle);
  t.after(release);
  bundle.files['slot.save.json'].bytes.fill(0);
  await withVerificationFixtures(repo+'-other',stage,async env=>assert.deepEqual(env,{}));
  await assert.rejects(readFile(slot),{code:'ENOENT'});
  await assert.rejects(withVerificationFixtures(repo,repo,async()=>assert.fail()),/isolated/);
  assert.equal(await withVerificationFixtures(repo,stage,async env=>{
    assert.deepEqual(env,{DEMO_MANIFEST_SHA256:hash('{}')});
    assert.equal(await readFile(slot,'utf8'),'{"foo":42}');
    return 17;
  }),17);
  release();
  await withVerificationFixtures(repo,stage,async env=>assert.deepEqual(env,{}));
});

test('reject untrusted paths, incorrect hashes, duplicate registration or overwriting test data',async t=>{
  const {repo,stage}=await setup(t);
  const bad=sample();bad.files['manifest.json'].sha256='0'.repeat(64);
  assert.throws(()=>registerVerificationFixtures(repo,bad),/digest/);
  for(const overrides of [{name:'..'},{pin:'PATH'},{files:{...sample().files,'../slot.json':sample().files['slot.save.json']}}])
    assert.throws(()=>registerVerificationFixtures(repo,{...sample(),...overrides}));
  const release=registerVerificationFixtures(repo,sample()); t.after(release);
  assert.throws(()=>registerVerificationFixtures(repo,sample()));
  await mkdir(path.join(stage,'TestData'));
  await assert.rejects(withVerificationFixtures(repo,stage,async()=>assert.fail()),{code:'EEXIST'});
});

test('a modified fixture invalidates verification',async t=>{
  const {repo,stage,slot}=await setup(t);
  const release=registerVerificationFixtures(repo,sample()); t.after(release);
  await assert.rejects(withVerificationFixtures(repo,stage,async()=>writeFile(slot,'edited')),/changed/);
});
