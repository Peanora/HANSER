import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,rmSync,writeFileSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {provisionWorktree} from '../lib/runtime/git-worktree.mjs';
import * as milestone from '../lib/agentic/workflow/auto-milestone.mjs';

async function fixture(t) {
  const root=mkdtempSync(join(tmpdir(),'detached-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const repoPath=join(root,'source'),worktreesRoot=join(root,'worktrees');
  mkdirSync(repoPath);
  const git=(cwd,...args)=>execFileSync('git',['-c','user.name=QA','-c','user.email=qa@example.invalid',...args],{cwd,windowsHide:true,encoding:'utf8'}).trim();
  git(repoPath,'init','-q');
  writeFileSync(join(repoPath,'main.js'),'//base');
  git(repoPath,'add','.');
  git(repoPath,'commit','-qm','base');
  const sourceCommit=git(repoPath,'rev-parse','HEAD');
  const {worktreePath:dir}=await provisionWorktree({repoPath,worktreesRoot,runId:'sample-integrated',baseCommit:sourceCommit});
  writeFileSync(join(dir,'main.js'),'//product');
  git(dir,'commit','-qam','integration');
  const integrationCommit=git(dir,'rev-parse','HEAD');
  git(dir,'commit','--allow-empty','-qm','feat(parallel): integrated 1 worktree workers for sample-M2');
  const head=git(dir,'rev-parse','HEAD');
  mkdirSync(join(dir,'visual-qa'));
  writeFileSync(join(dir,'visual-qa','frame.png'),'evidence');
  const state={blockedMilestone:'M2',taskLedger:[{id:'task',integrationCommit,baseCommit:sourceCommit}]};
  const ctx={state,worktreesRoot,runId:'sample',run:{}};
  const recover=()=>milestone.recoverSealedIntegration(ctx,{repoPath,sourceCommit});
  return {recover,dir,head,git,state};
}

test('interrupted supervisor can recover exact integrated checkpoint for verification',async t=>{
  const {recover,dir,head}=await fixture(t);
  const result=await recover();
  assert.equal(result.integrationWt.worktreePath,dir);
  assert.equal(result.recoveredAheadHead,head);
});
test('unrecorded edits, a foreign HEAD and unrelated ledger cannot be reset or reused',async t=>{
  const {recover,dir,git,state}=await fixture(t);
  state.taskLedger[0].integrationCommit=state.taskLedger[0].baseCommit;
  await assert.rejects(recover(),/断点/u);
  state.taskLedger[0].integrationCommit=git(dir,'rev-parse','HEAD^');
  writeFileSync(join(dir,'main.js'),'//keep');
  await assert.rejects(recover(),/断点/u);
  git(dir,'commit','-qam','manual');
  await assert.rejects(recover(),/断点/u);
  assert.equal(git(dir,'log','-1','--format=%s'),'manual');
});
