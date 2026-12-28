import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import * as candidate from '../lib/runtime/unity-candidate.mjs';

test('wait only for the private Unity editor log to be released, and bound that wait',async()=>{
  const root=path.resolve('isolated');
  const busy=Object.assign(Error('Unity worker still holds editor.log'),{code:'EBUSY',path:path.join(root,'editor.log')});
  const delays=[];
  let attempts=0;
  await candidate.removeUnityWorkspace(root,async file=>{assert.equal(file,root);if(++attempts<4) throw busy;},async n=>delays.push(n));
  assert.equal(attempts,4);
  assert.equal(delays.length,3);
  const skip=async()=>assert.fail('unexpected retry');
  for(const info of [{path:path.join(root,'other.log')},{code:'EPERM'},{path:path.resolve('another/editor.log')}]){
    const err=Object.assign(Error('unexpected'),busy,info);
    await assert.rejects(candidate.removeUnityWorkspace(root,async()=>{throw err;},skip),e=>e===err);
  }
  let elapsed=0;
  await assert.rejects(candidate.removeUnityWorkspace(root,async()=>{throw busy;},async n=>{elapsed+=n;assert.ok(elapsed<=60000);}),e=>e===busy);
  assert.ok(elapsed>=30000);
});
