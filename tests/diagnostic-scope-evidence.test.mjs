import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {diagnose,inspectSources} from '../lib/agentic/workflow/supervisor-diagnosis.mjs';

const tasks=[{id:'A',owner:'Dev',writePaths:['Ui.cs']}];
function fixture(t){
  const cwd=mkdtempSync(join(tmpdir(),'diag-'));
  t.after(()=>rmSync(cwd,{force:true,recursive:true}));
  const git=(...args)=>execFileSync('git',['-c','user.name=Test','-c','user.email=test@example.invalid',...args],{cwd,windowsHide:true,encoding:'utf8'}).trim();
  git('init','-q');
  mkdirSync(join(cwd,'Assets','Tests'),{recursive:true});
  writeFileSync(join(cwd,'Ui.cs'),'class Ui{}');
  writeFileSync(join(cwd,'Assets/Tests/Audit.cs'),'// header\n'.repeat(148)+'// failures\n'+'// guard\n'.repeat(44)+'bool Check() => focus.IsActive;');
  git('add','.');
  git('commit','-qm','source');
  return {state:{brownfield:{worktreePath:cwd,headCommitSha:git('rev-parse','HEAD')}},ac:new AbortController()};
}
test('diagnosis retains inspected test evidence when correcting empty repair scope',async t=>{
  const ctx=fixture(t);
  const replies=[{action:'inspect',paths:['Assets/Tests/Audit.cs']},{action:'repair',reason:'Missing focus during resume',taskIds:['A'],assignments:[{taskId:'A',writePaths:[]}]}];
  const result=await diagnose(ctx,tasks,'failed',async (_,prompt,input)=>{
    if(replies.length)return replies.shift();
    assert.equal(input.more?.[0].file,'Assets/Tests/Audit.cs');
    assert.match(input.more[0].text,/focus.IsActive/u);
    assert.equal(input.previousRejectedTaskId,'A');
    return {action:'repair',reason:'Missing focus during resume',taskIds:['A'],assignments:[{taskId:'A',writePaths:['Ui.cs']}]};
  });
  assert.equal(result.selected[0].id,'A');
});
test('diagnosis finds an unowned Unity test at a Windows stack frame without granting writes',async t=>{
  const ctx=fixture(t);
  const src=await inspectSources(ctx,tasks,'in C:\\Stage\\Assets\\Tests\\Audit.cs:149');
  assert.equal(src[0].file,'Assets/Tests/Audit.cs');
  assert.match(src[0].text,/focus.IsActive/u);
  assert.deepEqual(tasks[0].writePaths,['Ui.cs']);
});
test('a repeated inspection after a scope correction is bounded and never authorizes writes',async t=>{
  const ctx=fixture(t);let calls=0;
  await assert.rejects(diagnose(ctx,tasks,'failed',async()=>{
    if(++calls===1)return {action:'repair',reason:'Missing focus during resume',taskIds:['A'],assignments:[{taskId:'A',writePaths:[]}]};
    return {action:'inspect',paths:['Assets/Tests/Audit.cs']};
  }),/查证/u);
  assert.equal(calls,3);
});
