import assert from 'node:assert/strict';
import test from 'node:test';
import * as win from '../lib/runtime/unity-windows.mjs';

test('native build exceptions keep the asset diagnostic despite module and licensing telemetry',()=>{
  const log=['[Licensing] license is valid','Default Volume Profile has been modified after import','BuildFailedException: [Baker] Assets/Scenes/test.unity failed',
    'Assets/Settings/Profile.asset could not be loaded or saved','  at Foo()','Error building Player: BuildFailedException: Failed errors=2',
    '##utp:{"type":"MemoryLeaks","SceneManager":1,"Licensing":23,"Module":1,"data":"'+'a'.repeat(1700)+'"}'].join('\n');
  const e=win.buildLogFailure(Error('exit 1'),log);
  assert.equal(e.code,'unity_scene_build_failed');
  assert.match(e.message,/Default Volume Profile has been modified/);
  assert.match(e.message,/Profile\.asset/);
  assert.doesNotMatch(e.message,/MemoryLeaks/);
  assert.equal(win.buildLogFailure(Error('exit 1'),'Assets/Foo.cs(1,3): error CS1033: unexpected').code,'unity_compile_failed');
  assert.equal(win.buildLogFailure(Error('exit 1'),'No valid license found').code,'unity_host_unavailable');
  assert.equal(win.buildLogFailure(Error('exit 1'),'Build support module not installed').code,'windows_module_missing');
});
