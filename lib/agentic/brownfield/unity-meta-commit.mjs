import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, lstat, open, readFile, realpath, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { GIT_COMMIT_SHA_RE } from '../../core/contracts.mjs';
import { readGitSnapshot } from '../../runtime/git-snapshot.mjs';
import { resolveInsideWorktree } from '../../runtime/git-worktree.mjs';
import { normalizeWriteRule } from '../workflow/unity-write-scope.mjs';

const execute=promisify(execFile);

// Use the normal Git add/commit path (including ignore rules and hooks).
// The private index keeps an aborted batch out of the real staging area.
function commands(cwd,index) {
  const env={...process.env};
  for (const key of ['GIT_DIR','GIT_WORK_TREE','GIT_INDEX_FILE']) delete env[key];
  if (index) env.GIT_INDEX_FILE=index;
  return async (args,paths)=>{
    const options=['--no-optional-locks','--literal-pathspecs','--no-replace-objects',
      '-c','user.name=HANSER Agent','-c','user.email=hanser-agent@local.invalid'];
    const input=paths ? ['--pathspec-from-file=-','--pathspec-file-nul'] : [];
    const job=execute('git',[...options,...args,...input],{
      cwd,env,windowsHide:true,encoding:'utf8',timeout:30000,maxBuffer:32*1024*1024,
    });
    if (paths) {
      job.child.stdin.on('error',()=>{ /* Git reports a rejected pathspec on stderr. */ });
      job.child.stdin.end(paths.join('\0')+'\0');
    }
    return (await job).stdout;
  };
}

function checkpointName(runId) {
  const id=String(runId ?? '').trim().toLowerCase().replace(/[^a-z0-9._-]+/gu,'-').replace(/^-+|-+$/gu,'');
  if (!id || id.startsWith('.') || id.includes('..') || id.endsWith('.lock')) throw Error('无效的检查点运行编号');
  return 'hanser/'+id+'/coding-'+Date.now().toString(36)+'-'+randomUUID().slice(0,8);
}

async function assertHead(git,head) {
  if ((await git(['rev-parse','HEAD'])).trim()!==head) throw Error('Unity 元数据候选提交已变化');
}

async function assertClean(git,head) {
  await assertHead(git,head);
  const status=await git(['status','--porcelain=v1','-z','--untracked-files=all']);
  if (status.split('\0').some(line=>line && !line.startsWith('?? visual-qa/'))) {
    throw Error('Unity 候选工作区或暂存区不干净，拒绝补交元数据');
  }
}

async function targetPath(root,file) {
  if (normalizeWriteRule(file)!==file || !/^Assets\/.+\.meta$/u.test(file) ||
      /^Assets\/ExternalAssets(?:\/|\.meta$)/iu.test(file)) throw Error('非法 Unity 元数据路径 '+file);
  let dir=root;
  for (const part of file.split('/').slice(0,-1)) {
    dir=path.join(dir,part);
    if (!(await lstat(dir)).isDirectory()) throw Error('拒绝写入链接或非目录 '+file);
  }
  const destination=path.join(root,file);
  if (path.relative(destination,resolveInsideWorktree(root,file))) throw Error('Unity 元数据路径越界 '+file);
  return destination;
}

async function writeNew(root,created,file,bytes) {
  const target=await targetPath(root,file);
  const asset=await lstat(target.slice(0,-5));
  if (!asset.isDirectory() && !(asset.isFile() && /\.(?:cs|asmdef|asset)\.meta$/iu.test(file))) {
    throw Error('缺少对应 Unity 脚本或目录 '+file);
  }
  if (!Buffer.isBuffer(bytes) || !bytes.length) throw Error('Unity 元数据内容无效 '+file);
  const handle=await open(target,'wx');
  try {
    const {ino,dev}=await handle.stat({bigint:true});
    created.set(file,{ino,dev,bytes});
    await handle.writeFile(bytes);
  } finally { await handle.close(); }
}

async function unchanged(root,file,{ino,dev,bytes}) {
  const target=await targetPath(root,file);
  const stat=await lstat(target,{bigint:true});
  if (!stat.isFile() || stat.nlink!==1n || stat.ino!==ino || stat.dev!==dev ||
      stat.size!==BigInt(bytes.length) || !(await readFile(target)).equals(bytes)) throw Error('Unity 元数据已变化 '+file);
  return target;
}

async function cleanup(root,created) {
  for (const [file,entry] of created) {
    try { await unlink(await unchanged(root,file,entry)); }
    catch { /* A missing, replaced or edited file is no longer ours to remove. */ }
  }
}

async function stagedTree(git,root,head,created) {
  const diff=await git(['diff','--no-renames','--no-ext-diff','--name-status','-z','--cached',head]);
  const pending=new Set(created.keys());
  const fields=diff.split('\0');
  for (let i=0;i<fields.length-1;i+=2) {
    if (fields[i]!=='A' || !pending.delete(fields[i+1])) throw Error('Unity 元数据检查点混入其他变更');
  }
  if (pending.size) throw Error('Unity 元数据检查点缺少文件');
  // A clean filter (e.g. LFS) must not substitute an unrelated Git blob for
  // the imported metadata. Git's standard line ending conversion is safe.
  const tree=(await git(['write-tree'])).trim();
  const staged=await readGitSnapshot({repoPath:root,commit:tree,include:file=>created.has(file)});
  const text=bytes=>bytes?.toString('utf8').replaceAll('\r\n','\n');
  for (const [file,{bytes}] of created) {
    if (text(staged.get(file))!==text(bytes)) throw Error('Git 暂存内容与导入的 Unity 元数据不一致 '+file);
  }
  return tree;
}

async function tagCheckpoint(repo,head,tree,gitTag,changedFiles) {
  const refs=await repo(['rev-parse','HEAD','HEAD^','HEAD^{tree}']);
  const [commitSha,parent,committedTree]=refs.trim().split(/\s+/u);
  if (parent!==head || tree!==committedTree) throw Error('Unity 元数据提交基线或内容已变化');
  await repo(['tag',gitTag,commitSha]);
  return {commitSha,gitTag,changedFiles};
}

export async function commitUnityMetadata({worktreePath,headCommitSha,runId,signal,files}) {
  signal?.throwIfAborted();
  if (!(files instanceof Map) || !files.size) throw Error('缺少待提交的 Unity 元数据');
  if (!GIT_COMMIT_SHA_RE.test(headCommitSha)) throw Error('无效的候选提交');
  const root=await realpath(worktreePath);
  if (path.relative(worktreePath,root)) throw Error('拒绝使用链接候选目录');
  const gitTag=checkpointName(runId);
  const repo=commands(root);
  const top=(await repo(['rev-parse','--show-toplevel'])).trim();
  if (path.relative(root,top)) throw Error('需要候选工作区根目录');
  const index=(await repo(['rev-parse','--path-format=absolute','--git-path','index'])).trim();
  const lock=index+'.lock';
  const git=commands(root,lock);
  const created=new Map();
  await copyFile(index,lock,constants.COPYFILE_EXCL);
  let published=false;
  try {
    await assertClean(git,headCommitSha);
    for (const [file,bytes] of files) {
      signal?.throwIfAborted();
      await writeNew(root,created,file,bytes);
    }
    const changedFiles=[...created.keys()];
    await git(['add'],changedFiles);
    const tree=await stagedTree(git,root,headCommitSha,created);
    for (const [file,entry] of created) await unchanged(root,file,entry);
    await assertHead(git,headCommitSha);
    signal?.throwIfAborted();
    // Once commit starts, finish the checkpoint even if the caller cancels.
    await git(['commit','--only','-m','chore(unity): preserve generated metadata'],changedFiles);
    await rename(lock,index);
    published=true;
    return tagCheckpoint(repo,headCommitSha,tree,gitTag,changedFiles);
  } finally {
    if (!published) {
      const current=await repo(['rev-parse','HEAD']).catch(()=>null);
      if (current?.trim()===headCommitSha) await cleanup(root,created);
      await unlink(lock);
    }
  }
}
