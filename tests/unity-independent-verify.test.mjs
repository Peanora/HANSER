import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  captureVerificationEnvironment, validateBrownfieldTestEvidence,
} from '../lib/agentic/workflow/brownfield-verification.mjs';

const command = 'node scripts/run-unity-tests.mjs';
const headCommitSha = 'a'.repeat(40);
const treeSha = 'b'.repeat(40);

async function fixture(t) {
  const worktreePath = await mkdtemp(path.join(os.tmpdir(),'tf-independent-'));
  t.after(()=>rm(worktreePath,{recursive:true,force:true,maxRetries:4}));
  const liveSnapshot = {exists:true,isGitRepo:true,worktreePath,dirty:false,headCommitSha,treeSha,expectedCommand:command};
  const testResult = {
    ok:true,exitCode:0,actualExecuted:true,command,commitSha:headCommitSha,treeSha,worktreeDirty:false,
    environment:captureVerificationEnvironment(worktreePath),executionId:'coding-run',runSource:'coding',
    visualBaseline:{head:headCommitSha,files:[]},
  };
  return {worktreePath,liveSnapshot,testResult};
}

test('a filtered Unity precheck cannot become independent evidence even if marked successful',async t=>{
  const {worktreePath,liveSnapshot,testResult} = await fixture(t);
  const context = {bf:{headCommitSha,worktreePath},liveSnapshot};
  const result = {...testResult,runSource:'api_test'};
  assert.equal(validateBrownfieldTestEvidence(result,context).ok,true);
  assert.equal(validateBrownfieldTestEvidence({...result,fastFilteredPrecheck:true},context).ok,false);
});

test('Unity api_test executes the unfiltered runner again for matching green, red and filtered coding results',async t=>{
  const {execApiTestNode,precheckCoding} = await import('../lib/agentic/workflow/brownfield-nodes.mjs');
  const {worktreePath,liveSnapshot,testResult} = await fixture(t);
  const env = process.env;
  process.env = {...env,GIT_CEILING_DIRECTORIES:path.dirname(worktreePath),
    TASKFLOW_UNITY_TEST_FILTER:'Old.Case',TASKFLOW_UNITY_TEST_PLATFORM:'EditMode'};
  t.after(()=>{process.env=env;});
  await mkdir(path.join(worktreePath,'scripts'));
  await writeFile(path.join(worktreePath,'scripts/run-unity-tests.mjs'),[
    "if (process.env.TASKFLOW_UNITY_TEST_FILTER || process.env.TASKFLOW_UNITY_TEST_PLATFORM) throw Error('filtered verification');",
    "console.log('[unity-tests] EditMode total=1 passed=1 failed=0 skipped=0');",
    "console.log('[unity-tests] PlayMode total=1 passed=1 failed=0 skipped=0');",
  ].join('\n'));

  const failed = {ok:false,exitCode:1};
  for (const prev of [{},failed,{...failed,fastFilteredPrecheck:true}]) {
    const bf = {headCommitSha,worktreePath,testResult:{...testResult,...prev}};
    const ctx = {
      state:{brownfield:bf,repositoryProfile:{engine:'unity'}},run:{id:'run'},graph:{targetRepoPath:worktreePath},
      ac:new AbortController(),tracer:{registerArtifact(){},finishNode(){},log(){}},inspectWorktree:()=>liveSnapshot,
    };
    await precheckCoding(ctx,bf);
    if (bf.testResult.ok) assert.ok(bf.verificationBundle);
    await execApiTestNode(ctx);
    assert.equal(bf.verificationTelemetry.verificationReused,false);
    assert.equal(bf.testResult.runSource,'api_test');
    assert.notEqual(bf.testResult.executionId,testResult.executionId);
    assert.match(bf.testResult.stdout,/EditMode[\s\S]+PlayMode/u);
  }
});
