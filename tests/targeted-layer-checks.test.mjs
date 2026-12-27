import test from 'node:test';
import assert from 'node:assert/strict';
import * as layers from '../lib/agentic/workflow/layer-checks.mjs';
import {validateBrownfieldTestEvidence} from '../lib/agentic/workflow/brownfield-verification.mjs';

const command='node scripts/run-unity-tests.mjs', head='f'.repeat(40);
const files=['Assets/Runtime/Driver.cs','Assets/Tests/EditMode/DriverTests.cs'];
function fixture() {
  const calls=[];
  const adapters={
    compile:async args=>{calls.push(['compile',args.changedFiles]);return {ok:true};},
    filter:async args=>{
      calls.push(['filter',args.platform,args.testFilter,args.isolateWorkspace]);
      return {ok:true,total:2,passed:2,passedCases:['Game.DriverTests.Turn','Game.DriverTests.Straight']};
    },
    full:async()=>{calls.push(['full']);return {ok:true,actualExecuted:true,command};},
  };
  const ctx={integrationWt:{worktreePath:'repo'},inspection:{repoPath:'source',
    existingPaths:['ProjectSettings/ProjectVersion.txt',...files]},resolvedVerify:command};
  const run=(options={})=>layers.checkDependency(ctx,{id:'A',writePaths:files},{filesModified:files},head,options,adapters);
  return {calls,ctx,adapters,run};
}

test('affected assembly and isolated test fixture unlock a layer without granting release proof',async()=>{
  const {calls,run}=fixture();
  const result=await run();
  assert.deepEqual(calls,[['compile',files],['filter','EditMode','DriverTests',true]]);
  assert.equal(result.ok,true);
  assert.equal(result.commitSha,head);
  assert.equal(result.partialVerification,'affected_tests');
  const evidence=validateBrownfieldTestEvidence(result,{bf:{headCommitSha:head},run:{},liveSnapshot:{headCommitSha:head}});
  assert.equal(evidence.ok,false);
  assert.match(evidence.blockers.join(' '),/完整回归/u);
});
test('no match, unrelated case names and ambiguous command retain full verification',async()=>{
  for(const filter of [{noMatches:true},{ok:true,passedCases:['OtherTests.Run']},{ok:false,timedOut:true}]){
    const {calls,adapters,run}=fixture();
    adapters.filter=async()=>filter;
    await run();
    assert.deepEqual(calls.at(-1),['full']);
  }
  const {calls,ctx,run}=fixture();
  ctx.resolvedVerify='npm test';
  await run();
  assert.deepEqual(calls,[['full']]);
});
test('compile failure blocks before engine startup, explicit full layer verification still runs as declared',async()=>{
  const {calls,adapters,run}=fixture();
  adapters.compile=async()=>({ok:false,errorsText:'Driver.cs(6,2): error CS0117'});
  const result=await run();
  assert.equal(result.ok,false);
  assert.match(result.stderr,/CS0117/u);
  assert.deepEqual(calls,[]);
  await run({verifyEachLayer:true});
  assert.deepEqual(calls,[['full']]);
});
