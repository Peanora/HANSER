import { createHash } from 'node:crypto';

// Raw tree identities let us distinguish an actual deletion from a file that
// simply stopped appearing in the cumulative diff against the project base.
function changes(raw) {
  const tokens=raw.split('\0'),entries=[];
  for (let i=0;i<tokens.length-1;i+=2) {
    const entry=/^:(100644|100755|000000) (100644|100755|000000) ([a-f0-9]+) ([a-f0-9]+) ([AMD])$/u.exec(tokens[i]);
    if (!entry || !tokens[i+1] || tokens[i+1]==='brownfield-diff.patch') throw Error('Unsupported Git delta');
    const [,from,to,before,after]=entry;
    if (from!==to && from!=='000000' && to!=='000000') throw Error('Mode change requires full review');
    entries.push({file:tokens[i+1],before,after});
  }
  return entries;
}

function blobMatches(text,id) {
  const hash=createHash(id.length===64?'sha256':'sha1');
  return hash.update('blob '+Buffer.byteLength(text)+'\0').update(text).digest('hex')===id;
}

function normalizedText(text,id) {
  if (typeof text!=='string' || text.includes('\0')) throw Error('Expected a text blob');
  if (blobMatches(text,id)) return text;
  const lf=text.replaceAll('\r\n','\n');
  if (lf!==text && blobMatches(lf,id)) return lf;
  throw Error('Snapshot text differs from Git');
}

async function originalText(run,base,file,id) {
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(base)) throw Error('Missing original revision');
  const row=await run(['--literal-pathspecs','ls-tree','-z',base,'--',file]);
  if (row!=='100644 blob '+id+'\t'+file+'\0' && row!=='100755 blob '+id+'\t'+file+'\0') {
    throw Error('Missing side is not the original file');
  }
  return run(['cat-file','blob',id]);
}

async function bindSide(files,file,id,base,run) {
  if (/^0+$/u.test(id)) {
    if (files.has(file)) throw Error('A missing blob is present in the snapshot');
    return;
  }
  const text=files.has(file) ? files.get(file) : await originalText(run,base,file,id);
  files.set(file,normalizedText(text,id));
}

const contents=files=>new Map(files.filter(f=>f.path!=='brownfield-diff.patch').map(f=>[f.path,f.content]));
const entries=map=>Array.from(map,([path,content])=>({path,content}));

// A real file may enter or leave a cumulative review packet. Reconstruct a
// missing side only if its exact blob is still present in the original commit.
// A path invisible on both sides or a missing new edit always fails closed.
export async function revisionFiles(run,raw,baseline,previous,current) {
  const left=contents(previous),right=contents(current),restored=[];
  const delta=changes(raw);
  if (delta.some(({file})=>!left.has(file) && !right.has(file))) throw Error('Change not in review packet');
  for (const {file,before,after} of delta) {
    const missing=!right.has(file);
    await bindSide(left,file,before,baseline,run);
    await bindSide(right,file,after,baseline,run);
    if (missing && right.has(file)) restored.push({path:file,content:right.get(file)});
  }
  return {previousFiles:entries(left),candidateFiles:entries(right),restored};
}
