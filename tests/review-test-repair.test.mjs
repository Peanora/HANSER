import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { attachIssueEvidence } from '../lib/agentic/review/evidence.mjs';
import { advanceAutoReworkRound, resolveAutoReworkPlan } from '../lib/agentic/workflow/brownfield-runner.mjs';
import { guardRetry } from '../lib/agentic/workflow/brownfield-runner/recovery.mjs';
import { planRepairCards } from '../lib/agentic/workflow/company-routing.mjs';
import { directRepair, pendingFrom } from '../lib/agentic/workflow/director.mjs';
import { classifyFailure } from '../lib/agentic/workflow/failure-policy.mjs';
import { recoveryDecision } from '../lib/agentic/workflow/supervisor-recovery.mjs';

const file = 'Assets/Tests/PlayMode/DeliveryTests.cs';
const production = 'Assets/Scripts/Delivery.cs';
const quote = 'panel.AcceptButton.onClick.Invoke();';
const failure = Error('变更审查 fail，阻塞 1 项，停止交付，请检查审查报告。');
const summary = '完整覆盖 V2.2 历史存档向 V2.3（Schema v3）的迁移兼容。';
const layers = [['coding'], ['api_test'], ['review'], ['release']];

async function fixture(t, baseline = false) {
  const repo = await mkdtemp(path.join(os.tmpdir(), 'review-test-gap-'));
  t.after(() => rm(repo, { recursive:true, force:true, maxRetries:4 }));
  const git = (...args) => execFileSync('git', args, {cwd:repo, encoding:'utf8', windowsHide:true}).trim();
  git('init','-q');
  const commit = () => {
    git('add','-A');
    git('-c','user.name=QA','-c','user.email=test@local.invalid','commit','-qm','fixture');
    return git('rev-parse','HEAD');
  };
  await mkdir(path.dirname(path.join(repo, file)), {recursive:true});
  await writeFile(path.join(repo,'README.md'),'game');
  if (baseline) await writeFile(path.join(repo,file),'// frozen');
  const base = commit();
  await writeFile(path.join(repo,file), quote);
  const head = commit();
  const tree = git('rev-parse','HEAD^{tree}');
  const gap = attachIssueEvidence({
    title:'点击绕过 EventSystem', category:'verification_gap', severity:'blocking', ownership:'verification',
    bugId:'B-1', target:file, detail:'实际点击需要经过射线和输入模块，不能直接调用按钮回调。',
    evidence:{path:file,startLine:1,endLine:1,quote}
  }, [{path:file,content:quote}], {candidateCommit:head,sourceHash:tree});
  const task = {id:'TASK-006',owner:'UI',title:'交付界面',writePaths:[production,file],ownedTestPath:file};
  const state = {
    repositoryProfile:{engine:'unity'},taskPlan:{tasks:[task]},
    taskLedger:[{...task,writtenFiles:[file],integrationCommit:head}],
    review:{verdict:'fail',routing:'reverify_same_candidate',summary,complete:true,openBlockingIssues:1,
      candidateCommit:head,testCommitSha:head,blockingVerificationGaps:[gap]},
    brownfield:{worktreePath:repo,headCommitSha:head,baseCommitSha:base,inspection:{existingPaths:['README.md']},
      enforcedWritePaths:[production,file],diff:{changedFiles:[file],headCommitSha:head,baseCommitSha:base},
      testResult:{ok:true,exitCode:0,actualExecuted:true,fullUnity:true,isolatedWorkspace:true,worktreeDirty:false,executionId:'exec-1',
        commitSha:head,treeSha:tree}},
    reworkHistory:[],recoveryLog:[]
  };
  return { state, ac:new AbortController(),run:{dispatchPolicy:'supervisor-v1',baseCommitSha:base,maxAutoReworkRounds:4},
    tracer:{log(){},registerArtifact(){}},graph:{sourceCommit:base,nodes:layers.flat().map(id=>({id,enabled:true}))},
    reworkCounts:{preCoding:0,postCoding:0}, reworkFeedbackByNode:{},requirements:'验证真实点击路径',
    guardedResolveLlm:()=>({chat:async()=>({content:JSON.stringify({action:'repair',reason:'补强真实点击验证',
      instruction:'请同时修改 '+production})})}) };
}
const resolve = (ctx, error=failure) => resolveAutoReworkPlan(ctx,'review',layers,error,ctx.reworkCounts,{});

test('review prose about a save schema is not a model contract error', () => {
  const input={nodeId:'review',error:failure,review:{summary,routing:'reverify_same_candidate'}};
  assert.equal(classifyFailure(input).failureClass,'code_or_asset_defect');
  assert.equal(classifyFailure({...input,testResult:{ok:true,stdout:'schema migration tests passed'}}).allowCodeEdit,true);
  const failedSave = {ok:false,diagnostics:'- FAIL V22SaveContinuityEditModeTests.SchemaTwoProgressSurvivesPlaySaveAndFreshSession: Expected 0 but was 2'};
  assert.equal(classifyFailure({testResult:failedSave,nodeId:'api_test'}).failureClass,'code_or_asset_defect');
  for (const error of [Error('JSON schema validation failed'),Error('模型 schema 不匹配'),
    Object.assign(Error('invalid'),{code:'cli_tool_schema'})]) {
    assert.equal(classifyFailure({...input,error}).failureClass,'contract_violation');
  }
});

test('director can route a verified new test gap through coding and all remaining gates',async t=>{
  const ctx=await fixture(t);
  const plan=await resolve(ctx);
  assert.equal(plan.targetNodeId,'coding');
  assert.equal(plan.rootCause,'review_test_gap');
  guardRetry(ctx,'review',failure);
  plan.retryChecked=true;
  const preview=recoveryDecision(ctx,'review',failure,plan);
  plan.occurrence=preview.occurrence;
  assert.equal(preview.target,'coding');
  await directRepair(ctx,'review',plan,failure);
  advanceAutoReworkRound(ctx,plan,'review',failure,ctx.reworkCounts,{});
  assert.deepEqual([...pendingFrom(ctx.graph.nodes,plan.targetNodeId)], layers.flat());
  const s=ctx.state, feedback=ctx.reworkFeedbackByNode.coding;
  assert.deepEqual(s.pendingRecovery.reviewTestRepair.paths,[file]);
  assert.match(feedback,/真实点击|实际点击/u);
  const dispatch=()=>planRepairCards(ctx,s.taskPlan.tasks,feedback,s.brownfield.headCommitSha);
  const cards=await dispatch();
  assert.equal(cards.length,1);
  assert.deepEqual(cards[0].writePaths,[file]);
  assert.deepEqual(cards[0].approvedAmendmentPaths,[]);
  assert.equal(cards[0].owner,'UI');
  assert.deepEqual(cards[0].sourceTaskIds,['TASK-006']);
  assert.equal(cards[0].exactWrites,true);
  await assert.rejects(planRepairCards(ctx,s.taskPlan.tasks,feedback,'stale'), e=>e.code==='team_blocked');
  s.brownfield.testResult.executionId='different-run';
  await assert.rejects(dispatch, e=>e.code==='team_blocked');
  s.brownfield.testResult.executionId='exec-1';
  s.pendingRecovery.reviewTestRepair.paths.push(production);
  await assert.rejects(dispatch, e=>e.code==='team_blocked');
  s.pendingRecovery.reviewTestRepair.paths.pop();
  s.frozenTestPaths=[file];
  await assert.rejects(dispatch, e=>e.code==='team_blocked');
});

test('review scope rejects stale, unverified, mixed, protected or unowned evidence',async t=>{
  const ctx=await fixture(t);
  for(const change of [
    (s,g)=>{g.evidenceStatus='unverified';}, (s,g)=>{g.evidence.candidateCommit='old';},
    (s,g)=>{g.evidence.quote='invented';}, (s,g)=>{g.evidence.path=production;},
    (s,g)=>{g.evidence.sourceHash=s.brownfield.testResult.treeSha='a'.repeat(40);},
    s=>{s.brownfield.testResult.commitSha='old';}, s=>{s.review.complete=false;},
    s=>{delete s.brownfield.testResult.executionId;}, s=>{delete s.brownfield.testResult.worktreeDirty;},
    s=>{s.brownfield.testResult.fastFilteredPrecheck=true;}, s=>{s.brownfield.enforcedWritePaths=[production];},
    s=>{s.review.blockingContractConflicts=[{title:'冲突'}];}, s=>{s.taskLedger=[];},
    s=>{s.taskPlan.tasks[0].writePaths=[production];}, s=>{s.verificationPaths=[file];},
    s=>{s.independentTestPaths=[file];},s=>{s.onboarding={manifest:{protectedPaths:[file]}};}
  ]){
    const state=structuredClone(ctx.state);
    change(state,state.review.blockingVerificationGaps[0]);
    assert.equal((await resolve({...ctx,state})).targetNodeId,'review',String(change));
  }
  const baseline=await fixture(t,true);
  assert.equal((await resolve(baseline)).targetNodeId,'review');
  assert.equal((await resolveAutoReworkPlan(ctx,'review',[['review','coding']],failure,ctx.reworkCounts,{})).targetNodeId,'review');
  const violation=Object.assign(Error('invalid model output'),{code:'contract_violation'});
  assert.notEqual((await resolve(ctx,violation))?.targetNodeId,'coding');
  assert.throws(()=>guardRetry(ctx,'review',violation),e=>e.failureClass==='contract_violation');
});

test('review scope accepts sibling PlayMode test owned in writePaths even when ownedTestPath points to another test and task ran via rework lineage', async t => {
  const ctx = await fixture(t);
  ctx.state.taskPlan.tasks[0].ownedTestPath = 'Assets/Tests/PlayMode/OtherEndToEndTests.cs';
  ctx.state.taskLedger = [{
    id: 'R16-T4',
    owner: 'UI',
    sourceTaskIds: ['TASK-006'],
    writePaths: ['Assets/Tests/PlayMode/OtherEndToEndTests.cs'],
    writtenFiles: ['Assets/Tests/PlayMode/OtherEndToEndTests.cs'],
  }];
  const plan = await resolve(ctx);
  assert.equal(plan.targetNodeId, 'coding');
  assert.equal(plan.rootCause, 'review_test_gap');
  assert.deepEqual(plan.reviewTestRepair.paths, [file]);
  assert.deepEqual(plan.reviewTestRepair.taskIds, ['TASK-006']);
});
