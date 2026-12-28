import {test} from 'node:test';
import assert from 'node:assert/strict';
import {wantsWindowsPlayer} from '../lib/runtime/unity-windows.mjs';
import {deliveryStrategyFor,shouldDeferWindowsDelivery} from '../lib/agentic/workflow/windows-delivery.mjs';
import {evaluateRuntimeProof,mergePlatformWindowsProof} from '../lib/agentic/workflow/runtime-proof.mjs';

const request='交付可独立运行的 Windows 游戏版本，并提供优化前后的实机效果对比。';
test('standalone Windows game requests include qualifiers without treating development hosts as targets',()=>{
  for(const text of [request,'打包 Windows x64 独立游戏','提供 Windows 桌面应用程序','导出 Windows 游戏版'])
    assert.equal(wantsWindowsPlayer(text),true,text);
  for(const text of ['无需交付可独立运行的 Windows 游戏版本','在 Windows 游戏工程上实现天气','提供 Windows 游戏开发指南','生成 Windows 脚本'])
    assert.equal(wantsWindowsPlayer(text),false,text);
});
test('resume reconciles legacy Editor-only routing against actual requirements without changing repository builds',()=>{
  const ctx={state:{repositoryProfile:{engine:'unity'},deliveryStrategy:'unity_editor_only'},platform:'win32',requirements:request,graph:{nodes:[{id:'review'}]}};
  assert.equal(shouldDeferWindowsDelivery(ctx),true);
  assert.equal(ctx.state.deliveryStrategy,'unity_platform_windows');
  ctx.state.deliveryStrategy='unity_repository_build';
  assert.equal(deliveryStrategyFor(ctx),'unity_repository_build');
  ctx.state.deliveryStrategy='unity_editor_only';
  ctx.requirements='仅需场景验证，不用生成 Windows 游戏版';
  assert.equal(deliveryStrategyFor(ctx),'unity_editor_only');
});
test('explicit missing Windows artifact evidence defers only until a valid same-execution receipt',()=>{
  const issue='缺少同次 Windows x64 成功构建及产物证据，编辑器启动和构建预检不能证明出包';
  const header={commitSha:'a'.repeat(40),executionId:'e'};
  const options={candidateCommit:header.commitSha,executionId:header.executionId};
  const proof={...header,ok:false,bootOk:true,buildOk:false,schemaVersion:1,runtime:'unity',target:'main',flows:[{id:'drive',after:1,ok:true}],blockingIssues:[issue]};
  const receipt={...header,buildOk:true,bootOk:true};
  const verify=(p,stage='candidate')=>evaluateRuntimeProof(p,{...options,stage}).ok;
  assert.equal(verify(proof),true);
  assert.equal(verify(proof,'editor'),false);
  assert.equal(verify(proof,'delivery'),false);
  assert.equal(verify(mergePlatformWindowsProof(proof,{...receipt,executionId:'old'},options),'delivery'),false);
  assert.equal(verify(mergePlatformWindowsProof(proof,receipt,options),'delivery'),true);
  for(const bad of [issue+'，以及碰撞失败','缺少同次 Windows 构建及产物证据，程序启动失败','Windows 构建失败']){
    const input={...proof,blockingIssues:[bad]};
    assert.equal(verify(input),false);
    assert.equal(verify(mergePlatformWindowsProof(input,receipt,options),'delivery'),false);
  }
});