import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile, unlink, writeFile } from 'node:fs/promises';

function normalize(file) {
  const rel = file.trim().replaceAll('\\','/').replace(/^\.\//u,'');
  if (!rel || /[:*?"<>|\x00-\x1f]/u.test(rel) ||
      rel.split('/').some(part=>!part || /[. ]$|^\.git$|^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/iu.test(part))) {
    throw Error('Unsafe protected path '+file);
  }
  return rel;
}

function* prohibitedFiles(text) {
  for (const clause of text.split(/[\n;；。]/u)) {
    const cue = /不改动|禁止修改|不得修改|do not modify|\bprotected\b|no-touch/iu.exec(clause);
    if (!cue) continue;
    const segment = clause.slice(cue.index+cue[0].length)
      .split(/但|改为|仅修改|允许修改|except|unless|only modify|[,，]\s*(?:修改|edit\b)/iu)[0];
    for (const match of segment.matchAll(/(?:^|[\s:：、,，\x60"'])([\w.-]+(?:[\\/][\w.-]+)*\.\w+)(?=$|[\s、,，\x60"'.])/gu)) yield match[1];
  }
}

export function protectedPaths(...sources) {
  const files = new Set();
  function visit(value,explicit=false) {
    if (Array.isArray(value)) return value.forEach(v=>visit(v,explicit));
    if (value && typeof value === 'object') {
      for (const [key,item] of Object.entries(value)) {
        visit(item,/^(?:protected|forbidden|noTouch|readOnly)(?:Paths|Files)?$/iu.test(key) ||
          (explicit && /^(?:path|file|paths|files)$/u.test(key)));
      }
    } else if (typeof value === 'string') {
      if (explicit && /^[^\n*?]+[.]\w+$/u.test(value)) files.add(normalize(value));
      else for (const file of prohibitedFiles(value)) files.add(normalize(file));
    }
  }
  sources.forEach(source=>visit(source));
  return [...files].sort();
}

const hash = bytes=>bytes == null ? null : createHash('sha256').update(bytes).digest('hex');
const missing = error=>{ if (error.code !== 'ENOENT') throw error; return null; };

function linked(info) {
  return info && (info.isSymbolicLink() || info.nlink > 1 && info.isFile());
}

async function inspect({worktreePath,baseCommitSha,paths}) {
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/iu.test(baseCommitSha)) throw Error('Invalid baseCommitSha');
  const git = (...args)=>execFileSync('git',['--literal-pathspecs',...args],{cwd:worktreePath,windowsHide:true,maxBuffer:64*1024*1024});
  git('merge-base','--is-ancestor',baseCommitSha,'HEAD');
  const entries = [];
  for (const file of paths.map(normalize)) {
    let target = worktreePath;
    for (const part of file.split('/')) {
      target = path.join(target,part);
      const info = await lstat(target).catch(missing);
      if (linked(info)) throw Error('Linked protected path '+file);
    }
    const entry = git('ls-tree','-z',baseCommitSha,'--',file).toString();
    if (entry && !/^100(?:644|755) blob /u.test(entry)) throw Error('Not a protected regular file '+file);
    if (!entry && process.platform === 'win32') {
      const alias = git('ls-tree','-rz','--name-only',baseCommitSha).toString().split('\0')
        .find(name=>name.toLowerCase()===file.toLowerCase());
      if (alias) throw Error('Protected path case mismatch '+file);
    }
    const bytes = entry ? git('cat-file','blob',baseCommitSha+':'+file) : null;
    const before = hash(await readFile(target).catch(missing));
    if (before !== hash(bytes)) entries.push({file,target,bytes,before});
  }
  return entries;
}

export async function protectedDrift(options) {
  const drift = (await inspect(options)).map(entry=>entry.file);
  const changed = execFileSync('git',['--literal-pathspecs','diff','--no-renames','--name-only','-z',
    options.baseCommitSha,'HEAD','--',...options.paths.map(normalize)],{cwd:options.worktreePath,windowsHide:true});
  return [...new Set([...drift,...changed.toString().split('\0').filter(Boolean)])];
}

export async function restoreProtectedPathsFromBase(options) {
  const allowed = new Set([...options.allowedProtectedPaths].map(normalize));
  if (options.paths.some(file=>!allowed.has(normalize(file)))) throw Error('Outside protected allowlist');
  const hashes = {};
  for (const {file,target,bytes,before} of await inspect(options)) {
    if (bytes === null) await unlink(target);
    else {
      await mkdir(path.dirname(target),{recursive:true});
      await writeFile(target,bytes);
    }
    const after = hash(await readFile(target).catch(missing));
    if (after !== hash(bytes)) throw Error('Baseline mismatch '+file);
    hashes[file] = {before,after,baseline:hash(bytes)};
  }
  return {restoredPaths:Object.keys(hashes),hashes,verified:true};
}

export async function guardIntegration(worktree,paths,tracer) {
  if (!paths?.length) return;
  const audit = await restoreProtectedPathsFromBase({...worktree,paths,allowedProtectedPaths:paths});
  if (audit.restoredPaths.length) tracer?.log?.('coding','info','restore_from_base',JSON.stringify(audit));
  return audit;
}
