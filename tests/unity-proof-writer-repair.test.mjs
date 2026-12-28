import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,mkdirSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import * as scope from '../lib/agentic/workflow/unity-repair-scope.mjs';

const report='visual-qa/runtime-proof.json',file='Assets/Tests/PlayMode/NewTests.cs';
const cards=[{id:'A',writePaths:[file],repairPaths:[file]}];
function setup(t,{existing=false,writer=true}={}) {
  const root=mkdtempSync(join(tmpdir(),'writer-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const git=(...args)=>execFileSync('git',['-c','user.name=Test','-c','user.email=dev@example.invalid',...args],{cwd:root,windowsHide:true,encoding:'utf8'}).trim();
  git('init','-q');
  mkdirSync(join(root,'Assets/Tests/PlayMode'),{recursive:true});
  if(existing)writeFileSync(join(root,file),'// protected');
  git('add','.');
  git('commit','--allow-empty','-qm','base');
  const baseCommitSha=git('rev-parse','HEAD');
  writeFileSync(join(root,file),writer?'Record("EXP-08"); File.WriteAllText("visual-qa/runtime-proof.json", json);':'Assert.Pass();');
  git('add','.');
  git('commit','-qm','candidate');
  const head=git('rev-parse','HEAD');
  const testResult={ok:true,actualExecuted:true,isolatedWorkspace:true,exitCode:0,commitSha:head,executionId:'current'};
  const runtimeProof={status:'failed',ok:false,missingFlowIds:['EXP-08'],blockers:['缺失流程 EXP-08'],binding:{runtime:'unity',commitSha:head,executionId:'current'}};
  const brownfield={testResult,runtimeProof,worktreePath:root,baseCommitSha,headCommitSha:head};
  return {state:{brownfield,runtimeProofPolicy:{required:true,report,requiredFlowIds:['EXP-08']},taskLedger:[{id:'A',writtenFiles:[file]}]}};
}
test('new project-owned proof writer is eligible only for a missing flow on a green bound run', async t=>{
  const ctx=setup(t);
  assert.equal(await scope.isProofWriterRepair(ctx,cards),true);
  for(const edit of [{ok:false},{commitSha:'old'},{executionId:'old'},{isolatedWorkspace:false},{actualExecuted:false}]){
    const copy=structuredClone(ctx);
    Object.assign(copy.state.brownfield.testResult,edit);
    assert.equal(await scope.isProofWriterRepair(copy,cards),false);
  }
  assert.equal(await scope.isProofWriterRepair(ctx,[{...cards[0],id:'B'}]),false);
  ctx.state.verificationPaths=[file];
  await assert.rejects(scope.isProofWriterRepair(ctx,cards),/受保护/u);
});
test('baseline tests and unrelated tests remain ineligible',async t=>{
  for(const opts of [{existing:true},{writer:false}])assert.equal(await scope.isProofWriterRepair(setup(t,opts),cards),false);
  const ctx=setup(t);
  ctx.state.brownfield.runtimeProof.blockers.push('报告声明失败');
  assert.equal(await scope.isProofWriterRepair(ctx,cards),false);
});

test('coding retry keeps provenance for routing only and invalidates acceptance',async t=>{
  const ctx=setup(t),bf=ctx.state.brownfield;
  bf.independentTest={ok:true};
  bf.ok=true;
  scope.invalidateCandidateTests(ctx.state,'coding');
  assert.equal(bf.testResult,null);
  assert.equal(bf.independentTest,undefined);
  assert.equal(bf.ok,false);
  assert.equal(await scope.isProofWriterRepair(ctx,cards),true);
  bf.runtimeProof.binding.executionId='another';
  assert.equal(await scope.isProofWriterRepair(ctx,cards),false);
  bf.runtimeProof.binding.executionId='current';
  bf.testResult={ok:false};
  assert.equal(await scope.isProofWriterRepair(ctx,cards),false);
  scope.invalidateCandidateTests(ctx.state,'api_test');
  assert.equal(await scope.isProofWriterRepair(ctx,cards),false);
});
