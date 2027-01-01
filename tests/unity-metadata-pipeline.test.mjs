import test from 'node:test';
import assert from 'node:assert/strict';
import { ChildProcess, execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { runBrownfieldDeliveryStep } from '../lib/agentic/brownfield.mjs';
import { runLayeredBrownfieldCoding } from '../lib/agentic/parallel-coder.mjs';
import { checkUnityMetaIntegrity } from '../lib/agentic/workflow/review-gate.mjs';
import { provisionWorktree } from '../lib/runtime/git-worktree.mjs';
import { recoverSealedIntegration } from '../lib/agentic/workflow/auto-milestone.mjs';
import { sealIntegrated } from '../lib/agentic/workflow/task-ledger.mjs';

const command='node scripts/run-unity-tests.mjs';
const source='Assets/Fresh.cs';
const guid='acd567ef'.repeat(4);
const git=(cwd,...args)=>execFileSync('git',args,{cwd,windowsHide:true,encoding:'utf8'}).trim();

// Substitute only the editor binary. Keep the worktrees, child-process
// isolation, Git commits, test command and receipt binding real.
function substituteEditor(t,calls) {
  const original=ChildProcess.prototype.spawn;
  t.mock.method(ChildProcess.prototype,'spawn',function(options) {
    if (options.file===process.execPath && options.args.includes('-batchmode')) {
      const args=options.args;
      assert.ok(args.includes('-quit') && !args.includes('-runTests'));
      const dir=args[args.indexOf('-projectPath')+1];
      assert.match(path.basename(dir),/^tf-bf-verify-/u);
      calls.push('import');
      options.args=[process.execPath,'-e',[
        "const fs=require('node:fs');",
        "if(fs.existsSync('.git')) throw Error('source checkout');",
        "fs.writeFileSync('Assets/Fresh.cs.meta','fileFormatVersion: 2\\nguid: "+guid+"\\n');",
        "fs.writeFileSync('Assets/Old.cs.meta','pre-existing unowned source');",
        "fs.writeFileSync('extra.txt','out of scope');",
      ].join('\n')];
    }
    return original.call(this,options);
  });
}

async function project(t) {
  const root=await mkdtemp(path.join(os.tmpdir(),'meta-flow-'));
  const repoPath=path.join(root,'repo');
  const old=process.env;
  process.env={...old,UNITY_EDITOR_PATH:process.execPath,HANSER_UNITY_CACHE_ROOT:'0'};
  t.after(async()=>{process.env=old;await rm(root,{recursive:true,force:true,maxRetries:4});});
  for(const name of ['ProjectSettings','Assets','scripts','Packages']) await mkdir(path.join(repoPath,name),{recursive:true});
  await writeFile(path.join(repoPath,'ProjectSettings/ProjectVersion.txt'),'m_EditorVersion: 6000.99.99f1\n');
  await writeFile(path.join(repoPath,'Packages/packages-lock.json'),'{}');
  await writeFile(path.join(repoPath,'Assets/Old.cs'),'// untouched');
  const marker=path.join(root,'tested');
  await writeFile(path.join(repoPath,'scripts/run-unity-tests.mjs'),[
    "import fs from 'node:fs';",
    "fs.appendFileSync("+JSON.stringify(marker)+",process.env.HANSER_CANDIDATE_COMMIT+'\\n');",
    "if(!fs.readFileSync('Assets/Fresh.cs.meta','utf8').includes('"+guid+"')) throw Error('missing metadata');",
    "if(fs.existsSync('extra.txt')||fs.existsSync('Assets/Old.cs.meta')) throw Error('unrelated file copied');",
    "fs.mkdirSync('Logs/hanser-verify',{recursive:true});",
    "for(const suite of ['EditMode','PlayMode']){",
    "  fs.writeFileSync('Logs/hanser-verify/'+suite.toLowerCase()+'-results-'+Date.now()+'-'+process.pid+'.xml',",
    "    '<test-run result=\"Passed\" total=\"1\" passed=\"1\" failed=\"0\"><test-case fullname=\"'+suite+'.Check\" result=\"Passed\"/></test-run>');",
    "  console.log('[unity-tests] '+suite+' total=1 passed=1 failed=0 skipped=0');",
    "}",
  ].join('\n'));
  git(repoPath,'init','-q');
  git(repoPath,'add','.');
  git(repoPath,'-c','user.name=Test','-c','user.email=test@example.invalid','commit','-qm','base');
  const calls=[];
  substituteEditor(t,calls);
  const task={id:'T1',owner:'dev',writePaths:[source],acceptance:['Add Fresh']};
  const llm={nativeAgent:true,chat:async()=>{
    calls.push('worker');
    return {content:'ok',changes:[{path:source,content:'public class Fresh {}'}]};
  }};
  const opts={repoPath,worktreesRoot:path.join(root,'workers'),runId:'meta',tasks:[task],llmForRole:()=>llm,
    llm,taskPlan:{tasks:[task]},allowedWritePaths:[source],verifyCommand:command,requirements:'Add Fresh'};
  return {opts,calls,marker};
}

for(const [name,execute] of [['serial',runBrownfieldDeliveryStep],['layered',runLayeredBrownfieldCoding]]) {
  test(name+' coding imports once and only the metadata commit enters full verification',async t=>{
    const {opts,calls,marker}=await project(t);
    const bf=await execute(opts);
    assert.deepEqual(calls,['worker','import']);
    assert.equal(bf.ok,true,bf.testResult.stderr);
    const {worktreePath,headCommitSha,checkpoint,testResult}=bf;
    assert.equal(git(worktreePath,'status','--porcelain'),'');
    assert.deepEqual(bf.diff.changedFiles,[source,source+'.meta']);
    assert.equal(checkpoint.commitSha,headCommitSha);
    assert.equal(git(worktreePath,'rev-parse',checkpoint.gitTag),headCommitSha);
    assert.equal(git(worktreePath,'rev-parse','HEAD^'),checkpoint.unityMetadata.sourceCommit);
    assert.equal(git(worktreePath,'diff','--name-only','HEAD^','HEAD'),source+'.meta');
    if(bf.parallelSummary) assert.equal(bf.parallelSummary.mergedCommitSha,headCommitSha);
    assert.equal(await readFile(marker,'utf8'),headCommitSha+'\n');
    assert.equal(testResult.commitSha,headCommitSha);
    assert.equal(testResult.trustedFullUnityVerify?.commit,headCommitSha);
    assert.equal(testResult.treeSha,git(worktreePath,'rev-parse','HEAD^{tree}'));
    assert.equal(checkUnityMetaIntegrity({...bf,changedFiles:bf.diff.changedFiles,isUnity:true}).status,'passed');
    assert.equal(git(opts.repoPath,'rev-parse','HEAD'),bf.baseCommitSha);
  });
}

test('protected metadata stops coding before editor import or verification',async t=>{
  const {opts,calls,marker}=await project(t);
  await assert.rejects(runBrownfieldDeliveryStep({...opts,metadataPolicy:{protectedPaths:[source+'.meta']}}),
    {code:'unity_metadata_blocked'});
  assert.deepEqual(calls,['worker']);
  await assert.rejects(readFile(marker),{code:'ENOENT'});
});

test('an intermediate worker never imports or commits metadata',async t=>{
  const {opts,calls,marker}=await project(t);
  const bf=await runBrownfieldDeliveryStep({...opts,skipFinalVerify:true});
  assert.deepEqual(calls,['worker']);
  assert.deepEqual(bf.diff.changedFiles,[source]);
  assert.equal(bf.testResult.skipped,true);
  await assert.rejects(readFile(marker),{code:'ENOENT'});
});

test('an interrupted Unity milestone recovers only its recorded metadata child and original integration seal',async t=>{
  const {opts,calls,marker}=await project(t);
  const {repoPath,worktreesRoot}=opts;
  const runId='resume';
  const wt=await provisionWorktree({repoPath,worktreesRoot,runId:runId+'-integrated'});
  const state={blockedMilestone:'M2',taskLedger:[]};
  const bf=await runLayeredBrownfieldCoding({...opts,runId:runId+'-M2',existingIntegrationWt:wt,startPoint:wt.baseCommitSha,
    tasks:[{...opts.tasks[0],baseCommit:wt.baseCommitSha}],
    onLayerProgress:progress=>sealIntegrated(state,progress,progress.statuses),
    metadataPolicy:{async saveCheckpoint(cp) {
      await assert.rejects(readFile(marker),{code:'ENOENT'});
      state.unityMetadataCheckpoint=structuredClone(cp);
    }},
  });
  const recover=()=>recoverSealedIntegration({runId,worktreesRoot,state,run:{}},
    {techStack:'unity',repoPath,sourceCommit:wt.baseCommitSha});
  assert.equal(state.unityMetadataCheckpoint.commitSha,bf.headCommitSha);
  assert.equal((await recover()).recoveredAheadHead,bf.headCommitSha);
  state.unityMetadataCheckpoint.unityMetadata.sourceCommit=wt.baseCommitSha;
  await assert.rejects(recover,/元数据断点/u);
  delete state.unityMetadataCheckpoint;
  await assert.rejects(recover,/台账/u);
  assert.deepEqual(calls,['worker','import']);
});
