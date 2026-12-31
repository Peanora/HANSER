import { execFile } from 'node:child_process';
import { isUtf8 } from 'node:buffer';
import { lstat, readFile, readdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { GIT_COMMIT_SHA_RE } from '../../core/contracts.mjs';
import { includeSource, readGitSnapshot } from '../../runtime/git-snapshot.mjs';
import { deriveUnityWriteScope, normalizeWriteRule } from '../workflow/unity-write-scope.mjs';

const execute = promisify(execFile);
const key = file=>file.normalize('NFC').toLowerCase();
const regular = mode=>mode==='100644' || mode==='100755';
const plans = new WeakMap();

async function git(ctx,args) {
  const {stdout}=await execute('git',['--no-optional-locks','--no-replace-objects',...args],{
    cwd:ctx.worktreePath,signal:ctx.signal,encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:32*1024*1024,
  });
  return stdout;
}

async function tree(ctx,commit) {
  const rows=await git(ctx,['ls-tree','-rtz','--full-tree',commit]);
  const entries=new Map();
  for (const row of rows.split('\0')) {
    const file=row.slice(row.indexOf('\t')+1);
    if (/^assets(?:\/|$)/iu.test(file)) entries.set(file,row.split(' ',1)[0]);
  }
  return entries;
}

function checkNames(before,after,targets) {
  const names=new Map();
  for (const file of [...before.keys(),...after.keys(),...targets]) {
    const alias=names.get(key(file));
    if (alias && alias!==file) throw Error('Unity 路径大小写或规范化冲突 '+file);
    names.set(key(file),file);
  }
}

async function rejectRenames(ctx,files) {
  const rows=(await git(ctx,['diff','--no-ext-diff','--no-textconv','--find-renames','--name-status','-z',
    ctx.baseCommitSha,ctx.headCommitSha])).split('\0');
  for (let i=0;i<rows.length-1;) {
    const rename=rows[i++].startsWith('R');
    i++;
    if (rename && files.has(rows[i++])) throw Error('移动脚本时须保留原 .meta 和 GUID。');
  }
}

function* newAssets(file,before) {
  for (let item=file;item.includes('/') && !before.has(item);item=path.posix.dirname(item)) yield item;
}

const AUTO_META_ASSET_RE = /^Assets\/.*\.(?:cs|asmdef|asset)$/isu;

function eligibleScripts(before,after) {
  const files=new Set();
  for (const [file,mode] of after) {
    if (!AUTO_META_ASSET_RE.test(file) || before.has(file)) continue;
    if (!regular(mode)) throw Error('Unity 新增脚本不是普通文件 '+file);
    if ([...newAssets(file,before)].every(item=>regular(after.get(item+'.meta')))) continue;
    if (!file.startsWith('Assets/') || !includeSource(file) || normalizeWriteRule(file)!==file ||
        /[\[\]\ufffd]/u.test(file)) throw Error('Unity 脚本路径不安全 '+file);
    files.add(file);
  }
  return files;
}

function permittedPaths(ctx,before,after,files) {
  const protectedKeys=Array.from(ctx.protectedPaths || [],p=>key(normalizeWriteRule(p))).filter(Boolean);
  const protectedMatcher=file=>protectedKeys.some(p=>key(file)===p || key(file).startsWith(p+'/'));
  const scope=deriveUnityWriteScope({isUnity:true,existingPaths:before.keys(),protectedMatcher,
    writePaths:ctx.writePaths ?? [...files]});
  const paths=new Set();
  for (const file of files) {
    if (!scope.isAllowed(file)) throw Error('Unity 新增脚本未授权 '+file);
    for (const item of newAssets(file,before)) {
      const meta=item+'.meta';
      if (regular(after.get(meta))) continue;
      if (after.has(meta) || before.has(meta) || protectedMatcher(item) || !scope.isAllowed(meta)) {
        throw Error('Unity 元数据冲突或未授权 '+meta);
      }
      paths.add(meta);
    }
  }
  return [...paths].sort();
}

// The checkout may contain ignored files. Neither those nor a case alias are
// valid sources for a newly generated companion.
async function rejectIgnored(ctx,paths) {
  for (let i=0;i<paths.length;i+=32) {
    try {
      const found=await git(ctx,['check-ignore','--no-index','--',...paths.slice(i,i+32)]);
      throw Error('Git 忽略 Unity 元数据 '+found.split('\n')[0]);
    } catch (error) {
      if (error.code!==1) throw error;
    }
  }
}

function regularFile(stat,file) {
  return stat.isFile() && stat.nlink===1 && (!file.endsWith('.meta') || stat.size<=8192);
}

async function directory(root) {
  if (!path.isAbsolute(root) || !(await lstat(root)).isDirectory() || path.relative(root,await realpath(root))) {
    throw Error('Unity 元数据根目录无效');
  }
  const names=new Map();
  return async (file,absent=false)=>{
    let dir=root;
    const parts=file.split('/');
    for (const [index,part] of parts.entries()) {
      if (!names.has(dir)) names.set(dir,await readdir(dir));
      const matches=names.get(dir).filter(entry=>key(entry)===key(part));
      const last=index===parts.length-1;
      if (last && absent) {
        if (matches.length) throw Error('拒绝覆盖本地 Unity 元数据 '+file);
        return;
      }
      if (matches.length!==1 || matches[0]!==part) throw Error('Unity 元数据路径缺失或存在别名 '+file);
      dir=path.join(dir,part);
      const stat=await lstat(dir);
      if (!last && !stat.isDirectory()) throw Error('Unity 路径含链接或非目录 '+file);
      if (last && !regularFile(stat,file)) {
        throw Error('Unity 文件无效 '+file);
      }
    }
    return readFile(dir);
  };
}

function scriptText(bytes,file) {
  if (!bytes || !isUtf8(bytes) || bytes.includes(0)) throw Error('Unity 脚本编码无效 '+file);
  return bytes.toString('utf8').replaceAll('\r\n','\n');
}

async function verifySources(read,sources,signal) {
  for (const [file,expected] of sources) {
    signal?.throwIfAborted();
    if (scriptText(await read(file),file)!==expected) throw Error('Unity 元数据来源脚本已变化 '+file);
  }
}

async function bindSources(ctx,files,paths) {
  const read=await directory(ctx.worktreePath);
  for (const file of paths) await read(file,true);
  await rejectIgnored(ctx,paths);
  const blobs=await readGitSnapshot({repoPath:ctx.worktreePath,commit:ctx.headCommitSha,signal:ctx.signal,
    include:file=>files.has(file) || /\.meta$/iu.test(file)});
  const sources=new Map([...files].map(file=>[file,scriptText(blobs.get(file),file)]));
  const guids=new Set();
  for (const [file,bytes] of blobs) {
    if (!/\.meta$/iu.test(file)) continue;
    for (const [,guid] of bytes.toString('utf8').matchAll(/^\ufeff?guid:[ \t]*([0-9a-f]{32})\b/gimu)) {
      guids.add(guid.toLowerCase());
    }
  }
  await verifySources(read,sources,ctx.signal);
  return {sources,guids};
}

export async function planUnityMetadata(ctx) {
  const {baseCommitSha,headCommitSha,worktreePath,signal}=ctx;
  signal?.throwIfAborted();
  if (!GIT_COMMIT_SHA_RE.test(baseCommitSha) || !GIT_COMMIT_SHA_RE.test(headCommitSha) ||
      (await git(ctx,['rev-parse','HEAD'])).trim()!==headCommitSha) throw Error('Unity 元数据候选版本无效');
  const before=await tree(ctx,baseCommitSha);
  const after=await tree(ctx,headCommitSha);
  const files=eligibleScripts(before,after);
  if (!files.size) return {paths:[]};
  await rejectRenames(ctx,files);
  const paths=permittedPaths(ctx,before,after,files);
  checkNames(before,after,paths);
  const plan=Object.freeze({paths:Object.freeze(paths)});
  plans.set(plan,{worktreePath,...await bindSources(ctx,files,paths)});
  return plan;
}

// Only standard Unity editor defaults are eligible. An importer with custom
// settings needs explicit review and cannot be smuggled in via test output.
const scriptImporter=/^(?:MonoImporter:\n  externalObjects: \{\}(?:\n  serializedVersion: 2\n  defaultReferences: \[\]\n  executionOrder: 0\n  icon: \{(?:instanceID|fileID): 0\})?)?$/u;
const asmdefImporter=/^(?:AssemblyDefinitionImporter:\n  externalObjects: \{\})?$/u;
const nativeAssetImporter=/^(?:NativeFormatImporter:\n  externalObjects: \{\}(?:\n  mainObjectFileID: \d+)?)?$/u;
const folderImporter=/^folderAsset: yes(?:\nDefaultImporter:\n  externalObjects: \{\})?$/u;
const emptyFields=/\n  userData: *\n  assetBundleName: *\n  assetBundleVariant: *$/u;
function importerForMeta(file) {
  if (/\.cs\.meta$/iu.test(file)) return scriptImporter;
  if (/\.asmdef\.meta$/iu.test(file)) return asmdefImporter;
  if (/\.asset\.meta$/iu.test(file)) return nativeAssetImporter;
  return folderImporter;
}
function validate(bytes,file,guids) {
  const text=bytes.toString('utf8').replace(/^\ufeff/u,'').replaceAll('\r\n','\n').replace(/\n$/u,'');
  const [format,line,...body]=text.split('\n');
  const guid=/^guid: ([a-f0-9]{32})$/iu.exec(line)?.[1].toLowerCase();
  const importer=importerForMeta(file);
  if (format!=='fileFormatVersion: 2' || !guid || /^0+$/u.test(guid) || guids.has(guid) ||
      !importer.test(body.join('\n').replace(emptyFields,''))) throw Error('Unity 元数据格式或 GUID 冲突 '+file);
  guids.add(guid);
}

export async function collectUnityMetadata(plan,stageDir,signal) {
  signal?.throwIfAborted();
  const collected=new Map();
  if (!plan.paths.length) return collected;
  const binding=plans.get(plan);
  if (!binding || !path.relative(binding.worktreePath,stageDir)) throw Error('Unity 元数据需要独立导入目录');
  const read=await directory(stageDir);
  await verifySources(read,binding.sources,signal);
  const guids=new Set(binding.guids);
  for (const file of plan.paths) {
    signal?.throwIfAborted();
    const bytes=await read(file);
    validate(bytes,file,guids);
    collected.set(file,bytes);
  }
  return collected;
}
