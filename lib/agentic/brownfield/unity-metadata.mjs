import { execFile } from 'node:child_process';
import { lstat, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { diffSinceCommit } from '../../runtime/git-worktree.mjs';
import { editorEnvironment, editorForProject } from '../../runtime/unity-candidate.mjs';
import { beginUnityCache } from '../../runtime/unity-library-cache.mjs';
import { verificationCacheRoot } from '../../runtime/unity-probe-cache.mjs';
import { collectUnityMetadata, planUnityMetadata } from './unity-meta-plan.mjs';
import { commitUnityMetadata } from './unity-meta-commit.mjs';
import { withEphemeralVerifyWorkspace } from './verify-workspace.mjs';

const execute=promisify(execFile);

// This is an import only. It cannot issue test evidence, publish a Library
// generation, transfer visual output or run the repository's test command.
async function importScripts(dir,signal) {
  const {exe}=await editorForProject(dir);
  const log=path.join(dir,'Logs','hanser-meta-import.log');
  await mkdir(path.dirname(log),{recursive:true});
  try {
    await execute(exe,['-batchmode','-nographics','-quit','-projectPath',dir,'-logFile',log],
      {cwd:dir,windowsHide:true,env:editorEnvironment(dir),signal,timeout:600000});
  } catch (error) {
    signal?.throwIfAborted();
    const output=await readFile(log,'utf8').catch(()=>'');
    // Preserve the normal compiler diagnostics / repair path. This import
    // grants no permission to write anything on a broken compilation.
    if (/error CS\d+|Scripts have compiler errors/iu.test(output)) return false;
    throw Error(error.killed ? 'Unity 元数据导入超时' : 'Unity 元数据导入失败，请检查编辑器与许可。',{cause:error});
  }
  return true;
}

async function importedFiles(opts,plan,importer) {
  const {worktreePath,repoPath,signal}=opts;
  return withEphemeralVerifyWorkspace(worktreePath,async (dir,mounts)=>{
    signal?.throwIfAborted();
    const cacheRoot=await verificationCacheRoot(mounts,opts.dataDir);
    await beginUnityCache(dir,repoPath || worktreePath,cacheRoot);
    if (!await importer(dir,signal)) return null;
    signal?.throwIfAborted();
    return collectUnityMetadata(plan,dir,signal);
  },false);
}

async function prepare(opts,importer) {
  const {worktreePath,headCommitSha,baseCommitSha,signal,tracer,runId}=opts;
  const started=Date.now();
  const plan=await planUnityMetadata(opts);
  if (!plan.paths.length) return null;
  tracer?.log?.('coding','info','unity_metadata_import','隔离导入新增脚本，待补齐 '+plan.paths.length+' 个 .meta 文件。');
  const files=await importedFiles(opts,plan,importer);
  if (!files) return null;
  signal?.throwIfAborted();
  const checkpoint=await commitUnityMetadata({worktreePath,headCommitSha,runId,signal,files});
  const diff=await diffSinceCommit({worktreePath,baseCommitSha});
  if (diff.headCommitSha!==checkpoint.commitSha) throw Error('元数据提交后候选发生变化。');
  const metadata={sourceCommit:headCommitSha,commitSha:checkpoint.commitSha,paths:plan.paths,durationMs:Date.now()-started};
  tracer?.log?.('coding','success','unity_metadata_committed','已提交 '+plan.paths.length+' 个 Unity .meta 文件，后续验证绑定 '+checkpoint.commitSha.slice(0,10)+'。');
  tracer?.registerArtifact?.({nodeId:'coding',stageId:'export',name:'unity-metadata.json',
    title:'Unity 新增脚本元数据',kind:'json',content:JSON.stringify(metadata,null,2)});
  return {checkpoint,diff,metadata};
}

// Only final coding checkpoints call this. Worker probes, explicit same-SHA
// rechecks, rollback, independent tests and review have no write authority.
export async function prepareUnityMetadata(opts,importer=importScripts) {
  if (opts.skipFinalVerify || opts.verifyCommand!=='node scripts/run-unity-tests.mjs') return null;
  if (opts.changedFiles && !opts.changedFiles.some(file=>/^Assets\/.+\.(?:cs|asmdef|asset)$/iu.test(file))) return null;
  try {
    opts.signal?.throwIfAborted();
    const version=await lstat(path.join(opts.worktreePath,'ProjectSettings','ProjectVersion.txt'))
      .catch(error=>{if (error.code!=='ENOENT') throw error;});
    if (!version) return null;
    if (!version.isFile()) throw Error('Unity 工程版本文件无效。');
    return await prepare(opts,importer);
  } catch (error) {
    opts.signal?.throwIfAborted();
    throw Object.assign(Error('Unity 元数据处理已停止。'+error.message,{cause:error}),
      {code:'unity_metadata_blocked',failureClass:'env_or_policy_block'});
  }
}

function importOptions({worktree,options,inspection,policy,writePaths,protectedPaths},diff) {
  const rules=[...new Set([...(policy?.writePaths || []),...(writePaths || [])])];
  return {
    ...worktree,headCommitSha:diff.headCommitSha,changedFiles:diff.changedFiles,repoPath:inspection.repoPath,
    runId:options.runId,signal:options.signal,tracer:options.tracer,skipFinalVerify:options.skipFinalVerify,
    verifyCommand:options.resolvedVerify,protectedPaths:[...(protectedPaths || []),...(policy?.protectedPaths || [])],
    writePaths:rules.length ? rules : undefined,
  };
}

export async function prepareCodingCheckpoint(input) {
  const {worktree,checkpoint,policy}=input;
  const diff=await diffSinceCommit(worktree);
  if (checkpoint && checkpoint.commitSha!==diff.headCommitSha) throw Error('候选已偏离编码检查点。');
  const prepared=await prepareUnityMetadata(importOptions(input,diff));
  if (!prepared) {
    const prior=policy?.savedCheckpoint;
    return {checkpoint:prior?.commitSha===diff.headCommitSha ? prior : checkpoint,diff};
  }
  const next={...prepared.checkpoint,changedFiles:[...new Set([
    ...(checkpoint?.changedFiles || []),...prepared.metadata.paths,
  ])],unityMetadata:prepared.metadata};
  await policy?.saveCheckpoint?.(next);
  return {checkpoint:next,diff:prepared.diff};
}
