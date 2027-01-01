import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { commitUnityMetadata } from '../lib/agentic/brownfield/unity-meta-commit.mjs';

const script='Assets/Folder A/Entry.cs';
const meta=script+'.meta';
const folder='Assets/Folder A.meta';
const bytes=Buffer.from('fileFormatVersion: 2\nguid: 1234567890abcdef1234567890abcdef\n');
const folderBytes=Buffer.from('fileFormatVersion: 2\nguid: 1234567890abcdef1234567890abcdee\nfolderAsset: yes\n');

async function project(t,ignore='') {
  const dir=await mkdtemp(path.join(tmpdir(),'meta-commit-'));
  t.after(()=>rm(dir,{recursive:true,force:true,maxRetries:4}));
  const root=path.join(dir,'project');
  await mkdir(path.join(root,path.dirname(script)),{recursive:true});
  const git=(...args)=>execFileSync('git',['-c','user.name=QA','-c','user.email=qa@local.invalid',...args],{
    cwd:root,encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe'],
  }).trim();
  git('init','-q');
  await writeFile(path.join(root,script),'class Entry {}');
  await writeFile(path.join(root,'.gitignore'),ignore);
  git('add','.');
  git('commit','-qm','candidate');
  const head=git('rev-parse','HEAD');
  const files=new Map([[folder,folderBytes],[meta,bytes]]);
  const commit=extra=>commitUnityMetadata({worktreePath:root,headCommitSha:head,files,runId:'Game Test',...extra});
  return {git,root,dir,head,commit,files};
}

test('a checkpoint in a linked worktree stages only the new directory and script metadata',async t=>{
  const {git,dir,head,commit,files}=await project(t);
  const wt=path.join(dir,'linked');
  git('worktree','add','-qb','candidate',wt,head);
  await mkdir(path.join(wt,'visual-qa'));
  await writeFile(path.join(wt,'visual-qa','proof.json'),'{}');
  const {commitSha,gitTag,changedFiles}=await commit({worktreePath:wt});
  assert.match(gitTag,/^hanser\/game-test\/coding-/u);
  assert.equal(git('rev-parse',gitTag),commitSha);
  assert.equal(git('rev-parse','HEAD'),head);
  assert.equal(git('rev-parse',commitSha+'^'),head);
  assert.equal(git('-C',wt,'rev-parse','HEAD'),commitSha);
  assert.deepEqual(new Set(changedFiles),new Set(files.keys()));
  assert.deepEqual(git('diff','--name-only',head,commitSha).split('\n').sort(),[...files.keys()].sort());
  assert.equal(git('-C',wt,'status','--porcelain','-uall'),'?? visual-qa/proof.json');
  for (const [file,data] of files) assert.deepEqual(await readFile(path.join(wt,file)),data);
});

test('empty batch, changed HEAD, staged or unstaged user files cannot advance the candidate',async t=>{
  const {git,head,root,commit}=await project(t);
  await assert.rejects(commit({files:new Map()}),/缺少/u);
  await assert.rejects(commit({headCommitSha:'9'.repeat(40)}),/提交已变化/u);
  const source=path.join(root,script);
  await writeFile(source,'class User {}');
  await assert.rejects(commit(),/不干净/u);
  git('add',script);
  const index=await readFile(path.join(root,'.git/index'));
  await assert.rejects(commit(),/不干净/u);
  assert.deepEqual(await readFile(path.join(root,'.git/index')),index);
  assert.equal(git('show',':'+script),'class User {}');
  assert.equal(git('rev-parse','HEAD'),head);
  assert.equal(existsSync(path.join(root,folder)),false);
  assert.equal(existsSync(path.join(root,'.git/index.lock')),false);
});

test('ignored metadata is never force-added and existing disk contents survive partial failure',async t=>{
  const {git,root,head,commit}=await project(t,'*.cs.meta\n');
  await assert.rejects(commit());
  assert.equal(existsSync(path.join(root,meta)),false);
  assert.equal(existsSync(path.join(root,folder)),false);
  await writeFile(path.join(root,meta),'old guid');
  await assert.rejects(commit(),{code:'EEXIST'});
  assert.equal(await readFile(path.join(root,meta),'utf8'),'old guid');
  assert.equal(existsSync(path.join(root,folder)),false);
  assert.equal(git('status','--porcelain'),'');
  assert.equal(git('rev-parse','HEAD'),head);
});

test('parent directory links and traversal are rejected before writing outside the worktree',async t=>{
  const {root,git,dir,commit,head}=await project(t,'Assets/Mount\n');
  const external=path.join(dir,'external');
  await mkdir(external);
  await writeFile(path.join(external,'Entry.cs'),'outside');
  await symlink(external,path.join(root,'Assets/Mount'),process.platform==='win32'?'junction':'dir');
  for (const file of ['Assets/Mount/Entry.cs.meta','Assets/../../external/Entry.cs.meta']) {
    await assert.rejects(commit({files:new Map([[folder,folderBytes],[file,bytes]])}));
    assert.equal(existsSync(path.join(root,folder)),false);
    assert.equal(existsSync(path.join(external,'Entry.cs.meta')),false);
  }
  assert.equal(git('rev-parse','HEAD'),head);
});

test('a failing Git hook cannot publish a partial batch or remove a concurrently edited file',async t=>{
  const {root,git,head,commit}=await project(t);
  const hooks=path.join(root,'.git/hooks');
  git('config','core.hooksPath',hooks);
  await writeFile(path.join(hooks,'pre-commit'),"#!/bin/sh\nprintf 'user content' > 'Assets/Folder A.meta'\nexit 1\n",{mode:0o755});
  await assert.rejects(commit());
  assert.equal(git('rev-parse','HEAD'),head);
  assert.equal(git('diff','--cached','--name-only'),'');
  assert.equal(git('tag','--list'),'');
  assert.equal(existsSync(path.join(root,'.git/index.lock')),false);
  assert.equal(existsSync(path.join(root,meta)),false);
  assert.equal(await readFile(path.join(root,folder),'utf8'),'user content');
});

test('Git filters cannot silently replace generated metadata in the committed tree',async t=>{
  const {root,git,head,commit}=await project(t);
  await writeFile(path.join(root,'.git/info/attributes'),'*.meta filter=replaceguid\n');
  git('config','filter.replaceguid.clean','sed s/guid/replaced/');
  await assert.rejects(commit(),/暂存内容/u);
  assert.equal(git('rev-parse','HEAD'),head);
  assert.equal(git('status','--porcelain'),'');
});

test('a cancelled batch removes its own new files and leaves a pre-existing Git lock untouched',async t=>{
  const {root,head,git,commit}=await project(t);
  const ac=new AbortController();
  const signal={throwIfAborted(){
    if (existsSync(path.join(root,folder))) ac.abort();
    ac.signal.throwIfAborted();
  }};
  await assert.rejects(commit({signal}),{name:'AbortError'});
  assert.equal(git('rev-parse','HEAD'),head);
  assert.equal(git('status','--porcelain'),'');
  const lock=path.join(root,'.git/index.lock');
  await writeFile(lock,'another writer',{flag:'wx'});
  await assert.rejects(commit(),{code:'EEXIST'});
  assert.equal(await readFile(lock,'utf8'),'another writer');
  assert.equal(existsSync(path.join(root,folder)),false);
});
