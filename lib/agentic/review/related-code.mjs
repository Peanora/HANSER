// Keep cross-file hints separate from reviewed source. They only help the
// reviewer locate a contract, caller or test and never count toward coverage.
const linksByScope=new WeakMap();

function declarations(files) {
  const index=new Map();
  for (const {path,lines} of files) {
    for (const [offset,text] of lines.entries()) {
      for (const match of text.matchAll(/\b(?:class|struct|enum|interface|record)\s+([A-Za-z_]\w*)/gu)) {
        const id=match[1];
        // Ambiguous declarations (e.g. partial classes) need a real lookup.
        index.set(id,index.has(id) ? null : {path,line:offset+1,text:text.slice(0,220)});
      }
    }
  }
  return index;
}

function connect(index,path,other) {
  const row=index.get(path);
  if (!row.has(other.path)) row.set(other.path,other);
}

export function indexRelatedCode(routes,candidateFiles) {
  const files=candidateFiles.filter(f=>/\.cs$/iu.test(f.path) && typeof f.content==='string')
    .map(f=>({path:f.path,lines:f.content.split(/\r?\n/u)}));
  const symbols=declarations(files);
  const index=new Map(files.map(f=>[f.path,new Map()]));
  for (const {path,lines} of files) {
    for (const [offset,text] of lines.entries()) {
      for (const [id] of text.matchAll(/[A-Za-z_]\w*/gu)) {
        const target=symbols.get(id);
        if (!target || target.path===path) continue;
        connect(index,path,{...target,kind:'declaration'});
        const kind=/\/Tests?\//iu.test(path)?'test':'reference';
        connect(index,target.path,{path,line:offset+1,kind,text:text.slice(0,220)});
      }
    }
  }
  for (const {reviewScope} of routes) linksByScope.set(reviewScope,index);
}

export function relatedCode(scope,coveredPaths) {
  const index=linksByScope.get(scope);
  if (!index) return [];
  const seen=new Set(coveredPaths);
  const snippets=[];
  const priority={test:0,declaration:1,reference:2};
  for (const path of coveredPaths) {
    const links=index.get(path);
    if (!links) continue;
    for (const link of [...links.values()].sort((a,b)=>priority[a.kind]-priority[b.kind])) {
      if (seen.has(link.path)) continue;
      seen.add(link.path);
      snippets.push(link);
      if (snippets.length===4) return snippets;
    }
  }
  return snippets;
}
