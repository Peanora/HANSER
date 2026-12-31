import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { link, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { planUnityMetadata, collectUnityMetadata } from '../lib/agentic/brownfield/unity-meta-plan.mjs';

const source='Assets/Tests/New/A.cs';
const folder='Assets/Tests/New.meta';
const companion=source+'.meta';
const script='class A {}\n';
const metadata=letter=>'fileFormatVersion: 2\nguid: '+letter.repeat(32)+'\n';
const directoryMeta=metadata('a')+'folderAsset: yes\nDefaultImporter:\n  externalObjects: {}\n  userData: \n  assetBundleName: \n  assetBundleVariant: \n';
const importer='MonoImporter:\n  externalObjects: {}\n  serializedVersion: 2\n  defaultReferences: []\n  executionOrder: 0\n  icon: {instanceID: 0}\n';
const assets={'Assets/Tests/Legacy.cs':'class Legacy {}','Assets/UI.cs':'class UI {}','Assets/UI.cs.meta':metadata('c')};

async function put(root,files) {
  for (const [file,bytes] of Object.entries(files)) {
    const dst=path.join(root,file);
    await mkdir(path.dirname(dst),{recursive:true});
    await writeFile(dst,bytes);
  }
}

async function fixture(t,changes={[source]:script},base=assets) {
  const root=await mkdtemp(path.join(tmpdir(),'unity-plan-'));
  t.after(()=>rm(root,{recursive:true,force:true,maxRetries:4}));
  const worktreePath=path.join(root,'repo'), stage=path.join(root,'stage');
  const git=(...args)=>execFileSync('git',['-c','user.name=Tester','-c','user.email=test@example.invalid',
    '-c','core.autocrlf=false',...args],{cwd:worktreePath,windowsHide:true,encoding:'utf8'}).trim();
  const commit=()=>{
    git('add','-A');
    git('commit','-qm','fixture');
    return git('rev-parse','HEAD');
  };
  await put(worktreePath,base);
  git('init','-q');
  const baseCommitSha=commit();
  await put(worktreePath,changes);
  const headCommitSha=commit();
  const opts={baseCommitSha,headCommitSha,worktreePath};
  return {git,commit,opts,stage,plan:overrides=>planUnityMetadata({...opts,...overrides})};
}

test('plan only grants missing companions of new scripts and genuine new folders',async t=>{
  const env=await fixture(t,{[source]:script,'Assets/Tests/Legacy.cs':'class Legacy { int n; }',
    'Assets/B.cs':'class B {}','Assets/B.cs.meta':metadata('d'),'Assets/Photo.png':'png'});
  const plan=await env.plan({writePaths:[source]});
  assert.deepEqual(plan.paths,[folder,companion]);
  const bytes=Buffer.from((metadata('b')+importer).replaceAll('\n','\r\n'));
  await put(env.stage,{[source]:script,[companion]:bytes,[folder]:directoryMeta,
    'Assets/Tests/Legacy.cs.meta':metadata('e'),'Assets/B.cs.meta':metadata('f')});
  const collected=await collectUnityMetadata(plan,env.stage);
  assert.deepEqual([...collected.keys()],plan.paths);
  assert.deepEqual(collected.get(companion),bytes);
  await put(env.stage,{[companion]:metadata('b')});
  assert.equal((await collectUnityMetadata(plan,env.stage)).size,2);
  assert.equal(env.git('status','--porcelain'),'');
  assert.equal(await readFile(path.join(env.opts.worktreePath,'Assets/UI.cs.meta'),'utf8'),metadata('c'));
  assert.equal(env.git('rev-parse','HEAD'),env.opts.headCommitSha);
});

test('frozen files, directories, excluded grants, stale revisions and local sidecars block collection',async t=>{
  const env=await fixture(t);
  for (const file of [companion,source,'Assets/Tests',folder]) {
    await assert.rejects(env.plan({protectedPaths:[file.toLowerCase()]}),/授权/u);
  }
  await assert.rejects(env.plan({writePaths:['Assets/Other']}),/授权/u);
  await assert.rejects(env.plan({headCommitSha:env.opts.baseCommitSha}),/版本/u);
  await put(env.opts.worktreePath,{[companion]:metadata('a')});
  await assert.rejects(env.plan(),/覆盖/u);
});

test('ignored targets, renamed scripts and case aliases cannot silently acquire new GUIDs',async t=>{
  const env=await fixture(t,{[source]:script,'.gitignore':'*.cs.meta\n'});
  await assert.rejects(env.plan(),/忽略/u);
  await put(env.opts.worktreePath,{[companion]:metadata('b')});
  await assert.rejects(env.plan(),/覆盖/u);
  env.git('mv','Assets/UI.cs','Assets/Moved.cs');
  await assert.rejects(env.plan({headCommitSha:env.commit()}),/移动/u);
  const casing=await fixture(t,{[source]:script,'Assets/Tests/New/a.cs.meta':metadata('e')});
  await assert.rejects(casing.plan(),/冲突/u);
});

test('only complete editor defaults with fresh unique GUIDs from the same source can be collected',async t=>{
  const env=await fixture(t);
  const plan=await env.plan();
  const collect=()=>collectUnityMetadata(plan,env.stage);
  await put(env.stage,{[folder]:directoryMeta,[source]:script});
  await assert.rejects(collect(),/缺失/u);
  for (const content of [metadata('a'),metadata('C'),metadata('0'),metadata('g'),
    metadata('b')+metadata('d'),metadata('b')+importer.replace('executionOrder: 0','executionOrder: 42'),directoryMeta.replaceAll('aaaa','bbbb')]) {
    await put(env.stage,{[companion]:content});
    await assert.rejects(collect(),/GUID/u);
  }
  await put(env.stage,{[companion]:metadata('b'),[source]:'class Replacement {}'});
  await assert.rejects(collect(),/脚本已变化/u);
  await assert.rejects(collectUnityMetadata(plan,env.stage,AbortSignal.abort()),{name:'AbortError'});
});

test('links are refused both for an imported file and an ancestor directory',async t=>{
  const env=await fixture(t);
  const plan=await env.plan();
  await put(env.stage,{[source]:script,[folder]:directoryMeta,'other':metadata('b')});
  await link(path.join(env.stage,'other'),path.join(env.stage,companion));
  await assert.rejects(collectUnityMetadata(plan,env.stage),/文件无效/u);
  const linked=path.join(env.stage,'links');
  await mkdir(linked);
  await symlink(path.join(env.stage,'Assets'),path.join(linked,'Assets'),'junction');
  await assert.rejects(collectUnityMetadata(plan,linked),/链接/u);
});

test('new folders may need metadata even when their new script already has a GUID',async t=>{
  const env=await fixture(t,{[source]:script,[companion]:metadata('b')});
  const plan=await env.plan({writePaths:[source]});
  assert.deepEqual(plan.paths,[folder]);
  await put(env.stage,{[source]:script,[folder]:directoryMeta,[companion]:metadata('d')});
  assert.deepEqual([...(await collectUnityMetadata(plan,env.stage)).keys()],[folder]);
});

test('plan also collects default metadata for newly added .asmdef and .asset files', async t => {
  const asmdef = 'Assets/Scripts/NewMod/Mod.asmdef';
  const asset = 'Assets/Resources/Catalog.asset';
  const env = await fixture(t, { [asmdef]: '{"name":"Mod"}', [asset]: '%YAML 1.1\n' });
  const plan = await env.plan({ writePaths: [asmdef, asset] });
  assert.ok(plan.paths.includes(`${asmdef}.meta`));
  assert.ok(plan.paths.includes(`${asset}.meta`));
  const asmMeta = `${metadata('e')}AssemblyDefinitionImporter:\n  externalObjects: {}\n  userData: \n  assetBundleName: \n  assetBundleVariant: \n`;
  const assetMeta = `${metadata('f')}NativeFormatImporter:\n  externalObjects: {}\n  mainObjectFileID: 11400000\n  userData: \n  assetBundleName: \n  assetBundleVariant: \n`;
  const dirBody = 'folderAsset: yes\nDefaultImporter:\n  externalObjects: {}\n  userData: \n  assetBundleName: \n  assetBundleVariant: \n';
  await put(env.stage, {
    [asmdef]: '{"name":"Mod"}',
    [asset]: '%YAML 1.1\n',
    [`${asmdef}.meta`]: asmMeta,
    [`${asset}.meta`]: assetMeta,
    'Assets/Scripts.meta': `${metadata('1')}${dirBody}`,
    'Assets/Scripts/NewMod.meta': `${metadata('2')}${dirBody}`,
    'Assets/Resources.meta': `${metadata('3')}${dirBody}`,
  });
  const collected = await collectUnityMetadata(plan, env.stage);
  assert.equal(collected.has(`${asmdef}.meta`), true);
  assert.equal(collected.has(`${asset}.meta`), true);
});

test('committed companions make a second plan a no-op even when no write scope remains',async t=>{
  const env=await fixture(t);
  await put(env.opts.worktreePath,{[companion]:metadata('b'),[folder]:directoryMeta});
  const plan=await env.plan({headCommitSha:env.commit(),writePaths:[]});
  assert.deepEqual(plan.paths,[]);
  assert.equal((await collectUnityMetadata(plan,env.stage)).size,0);
});
