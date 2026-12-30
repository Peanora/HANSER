import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { GIT_COMMIT_SHA_RE } from '../../core/contracts.mjs';
import { includeSource, readGitSnapshot } from '../../runtime/git-snapshot.mjs';

// Private interrupted-review journal. A complete seat snapshot is still
// required before a finding can be inherited across candidate revisions.
const version = 1;
const maxBytes = 1024 * 1024;
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export function reviewBinding(selection) {
  if (selection?.nodes) return selection.nodes.review;
  return selection?.bindings?.review ? {...selection,...selection.bindings.review} : selection;
}

function trustedRoot(dir, revision) {
  if (!path.isAbsolute(dir || '') || path.resolve(dir)===path.parse(dir).root) return false;
  if (!revision) return true;
  if (!path.isAbsolute(revision.repoPath || '')) return false;
  const relative=path.relative(revision.repoPath,dir);
  return path.isAbsolute(relative) || relative==='..' || relative.startsWith('..'+path.sep);
}

function boundReview(ctx, model) {
  const {reviewIdentity,reviewDataDir,reviewPolicyHash,candidateCommit,sourceHash}=ctx;
  if (!ctx.seat?.id || !reviewIdentity?.runId || !reviewPolicyHash || !model?.model || !model.targetId || !model.executor) return false;
  if (!GIT_COMMIT_SHA_RE.test(candidateCommit) || !GIT_COMMIT_SHA_RE.test(sourceHash)) return false;
  if (ctx.reviewRevision && ctx.reviewRevision.commit !== candidateCommit) return false;
  return trustedRoot(reviewDataDir,ctx.reviewRevision);
}

function validReceipt(receipt, model, purpose) {
  return receipt?.role==='review' && receipt.nodeId==='review' && receipt.purpose===purpose
    && receipt.model===model.model && receipt.targetId===model.targetId && receipt.executor===model.executor
    && !receipt.error && !receipt.failedCommands && receipt.finishReason==='stop';
}

function address(ctx, model, instructions) {
  const root = path.resolve(ctx.reviewDataDir);
  const dir = path.join(root, 'review-shards', hash(ctx.reviewIdentity.runId));
  const scope = hash([version,ctx.reviewIdentity.runId,ctx.candidateCommit,ctx.sourceHash,model,
    ctx.reviewPolicyHash,ctx.seat,ctx.reviewScope?.mode,ctx.reviewScope?.riskRouted,ctx.reviewBudget?.limits?.maxReviewToolRounds,
    ctx.reviewRevision?.repoPath,instructions,
    ctx.requirements,ctx.httpTestCode,ctx.browserTestCode,ctx.candidateFiles]);
  const key = shard => hash([scope,shard.shardIndex,shard.totalShards,shard.coveredRanges,shard.messages]);
  return {root,dir,key};
}

async function directory({root,dir}, create) {
  for (const target of [root,path.dirname(dir),dir]) {
    if (create) await mkdir(target,{recursive:true,mode:0o700});
    const info=await lstat(target);
    if (!info.isDirectory() || info.isSymbolicLink()) throw Error('Unsafe review directory');
  }
}

// Store only the result and hashes of extra tool citations. Always reconstruct
// evidence from the pinned Git tree, never from paths in the current checkout.
async function restoreExtra(rows,ctx) {
  if (!rows.length) return [];
  const paths = new Map(rows);
  const files = await readGitSnapshot({
    ...ctx.reviewRevision,signal:ctx.signal,maxFiles:6,maxBytes:65536,
    include: name => paths.has(name) && includeSource(name),
  });
  if (files.size !== rows.length) throw Error('Missing review source');
  return [...files].map(([name,bytes])=>{
    const content=bytes.toString('utf8');
    if (hash(content)!==paths.get(name)) throw Error('Changed review source');
    return {path:name,content};
  });
}

async function load(where,ctx,model,shard,purpose) {
  if (ctx.forceFreshReview) return null;
  const key=where.key(shard);
  const file=path.join(where.dir,key+'.json');
  try {
    await directory(where,false);
    const info=await lstat(file);
    if (!info.isFile() || info.nlink!==1 || info.size>maxBytes) return null;
    const {payload,digest}=JSON.parse(await readFile(file,'utf8'));
    if (digest!==hash(payload) || payload.key!==key || !validReceipt(payload.receipt,model,purpose)) return null;
    const extra=await restoreExtra(payload.extra,ctx);
    return {res:{content:payload.content},extra};
  } catch {
    ctx.signal?.throwIfAborted();
    return null;
  }
}

async function store(where,ctx,model,shard,purpose,{res,extra}) {
  const receipt=res.receipt;
  if (!validReceipt(receipt,model,purpose) || res.truncated || res.finishReason==='length') return;
  const key=where.key(shard);
  const file=path.join(where.dir,key+'.json');
  const tmp=file+'.'+randomUUID()+'.tmp';
  try {
    // A clipped preview or syntactically incomplete object cannot be resumed.
    const answer=JSON.parse(res.content);
    if (answer.tools || !Array.isArray(answer.issues)) return;
    const cited=new Set(answer.issues.map(issue=>issue?.evidence?.path));
    const payload={key,content:res.content,extra:extra.filter(f=>cited.has(f.path)).map(f=>[f.path,hash(f.content)]),
      receipt:{role:receipt.role,nodeId:receipt.nodeId,purpose,model:receipt.model,targetId:receipt.targetId,
        executor:receipt.executor,finishReason:receipt.finishReason}};
    const text=JSON.stringify({payload,digest:hash(payload)});
    if (Buffer.byteLength(text)>maxBytes) return;
    await directory(where,true);
    await writeFile(tmp,text,{flag:'wx',mode:0o600});
    try {
      ctx.signal?.throwIfAborted();
      await rename(tmp,file);
    } finally {
      await rm(tmp,{force:true}).catch(()=>{ /* never replace the review outcome with a cleanup failure */ });
    }
  } catch {
    ctx.signal?.throwIfAborted();
    ctx.tracer?.log?.('review','warn','review_shard_not_saved','分片回执未保存，恢复时需重新审查该分片。');
  }
}

export function shardCheckpoints(ctx,instructions) {
  const model=reviewBinding(ctx.reviewModelSelection);
  if (!boundReview(ctx,model)) return null;
  const where=address(ctx,model,instructions);
  return {
    load:(shard,purpose)=>load(where,ctx,model,shard,purpose),
    store:(shard,purpose,result)=>store(where,ctx,model,shard,purpose,result),
  };
}
