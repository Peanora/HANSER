import { hash } from '../../runtime/verify-stage-sync.mjs';
import { catalogPath, externalEvidence, referencedEvidencePaths } from './referenced-evidence.mjs';
import { resolveUnitySources } from './unity-source-lookup.mjs';

const critical = /^(?:Packages\/manifest\.json|scripts\/run-unity-tests\.mjs)$|\.asmdef$/iu;

function settings(text) {
  const lines = text.split('\n');
  return lines.flatMap((line,i)=>/^\s*(?:activeInputHandler|productName|companyName|defaultScreenWidth|defaultScreenHeight|m_ActiveColorSpace|colorSpace|bundleVersion|applicationIdentifier):/iu.test(line)
    ? [line.trim(),lines[i-1]?.slice(-100),lines[i+1]?.slice(0,100)] : []).join('\n').slice(0,3000);
}

function scene(text,detail) {
  const objects = [], roots = new Set(), components = new Set();
  const ids=new Set(detail.match(/-?\d+/gu));
  let selected = '';
  for (const block of text.split(/(?=^--- !u!)/mu)) {
    const id = block.match(/^--- !u!\d+ &(-?\d+)/u)?.[1];
    if (!id) continue;
    const kind = block.match(/^\w+(?=:)/mu)?.[0];
    const name = block.match(/^\s*m_Name: *(.{0,160})/mu)?.[1];
    const owner = block.match(/m_GameObject: \{fileID: (-?\d+)/u)?.[1];
    if (kind==='GameObject') objects.push([id,name]);
    if (/m_Father: \{fileID: 0\}/u.test(block)) roots.add(owner);
    if (kind!=='GameObject') components.add([kind,id,owner,block.match(/m_Script: (.*)/u)?.[1]].join(' '));
    if ((name && detail.includes(name)) || ids.has(id)) selected=block;
  }
  const rootNames=objects.filter(([id])=>roots.has(id)).map(([,name])=>name);
  const important=[...components].filter(row=>/Camera|Light|Canvas|MonoBehaviour|Volume|EventSystem/u.test(row));
  return {summary:{GameObjects:objects.length,rootNames:rootNames.slice(0,100),fileIDs:objects.slice(0,100),
    components:[...new Set([...important,...components])].slice(0,100)},selected};
}

function detailSnippets(text, detail, offset, size) {
  if (!detail) return '';
  const tokens = [...new Set((detail.match(/[A-Za-z_][A-Za-z0-9_]{4,}/gu) || []).slice(0, 12))];
  const seen = [];
  let total = 0;
  for (const token of tokens) {
    const idx = text.indexOf(token);
    if (idx < 0 || (idx >= offset && idx < offset + size)) continue;
    if (seen.some(([s, e]) => idx >= s && idx <= e)) continue;
    const start = Math.max(0, idx - 200);
    const end = Math.min(text.length, idx + 1200);
    const slice = text.slice(start, end);
    if (total + slice.length > 6000) break;
    seen.push([start, end]);
    total += slice.length;
  }
  return seen.map(([s, e]) => text.slice(s, e)).join('\n...\n');
}

export function snapshotExcerpt(path,bytes,{round=0,detail='',limit=8000}={}) {
  const text=bytes.toString('utf8');
  const large=bytes.length>limit;
  const data=large && path.endsWith('.unity') ? scene(text,detail) : {};
  const fields=path==='ProjectSettings/ProjectSettings.asset' ? settings(text) : '';
  const size=Math.max(1,limit-Buffer.byteLength(fields));
  const offset=large ? Math.min(round*size,Math.max(0,bytes.length-size)) : 0;
  const matched=large && !path.endsWith('.unity') ? detailSnippets(text,detail,offset,size) : '';
  const content=large ? [fields,data.selected?.slice(0,3000),bytes.toString('utf8',offset,offset+size),matched].filter(Boolean).join('\n') : text;
  const evidence={path,content,truncated:large,offset,summary:data.summary};
  return {...evidence,evidenceHash:hash(JSON.stringify([content,data.summary]))};
}

export function catalogReferences(ctx) {
  const mounts=ctx.state.evidenceMounts;
  if (!mounts?.length) return [];
  const tokens=String(ctx.requirements).replaceAll('\\','/').match(/(?:[A-Za-z]:)?[\w@.-]*(?:\/[\p{L}\p{N}@_.-]+)+\.\w+/gu) || [];
  return tokens.filter(p=>catalogPath(p,mounts));
}

function findingDetail(state,path,aliases) {
  const relevant=state.designReview?.blockingFindings?.filter(f=>{
    const file=f.path || f.target;
    return file===path || aliases.get(file)===path;
  });
  if (relevant?.length) return relevant.map(f=>f.detail).join(' ');
  return state.designReview?.blockingFindings?.map(f=>f.detail).join(' ') || '';
}

function excerptLimit(path,requested,count) {
  if (critical.test(path)) return 24576;
  return requested.includes(path) ? 24576 : Math.min(8000,Math.floor(30000/count));
}

// Reclaim the unused share of short files first. If the requested sources
// fit, keep them whole even on later pages. Large files still rotate.
function reviewLimits(state,focused,snapshot) {
  const limits=new Map();
  if (state.repositoryProfile?.engine!=='unity') return limits;
  const code=[...new Set(focused)].filter(p=>/^Assets\/.*\.(?:cs|asmdef)$/iu.test(p) && snapshot.has(p));
  const size=file=>snapshot.get(file).length;
  let remaining=192*1024;
  for (const [i,file] of code.sort((a,b)=>size(a)-size(b)).entries()) {
    const limit=Math.min(96*1024,Math.floor(remaining/(code.length-i)));
    limits.set(file,limit);
    remaining-=Math.min(size(file),limit);
  }
  return limits;
}

function excerptRound(path, aliases, rounds) {
  // An expansion increments the requested path before reading. A newly
  // resolved type has not supplied its first page under that alias yet.
  for (const [requested, actual] of aliases) {
    if (path === actual) return Math.max(0, (rounds[requested] ?? 0) - 1);
  }
  return rounds[path];
}

function eligibleScene(file,state) {
  return state.unityAssetPaths?.includes(file) &&
    !file.split('/').some(p=>!p || p.startsWith('.')) && !/\\|^Assets\/ExternalAssets\//iu.test(file) &&
    !catalogPath(file,state.evidenceMounts) && referencedEvidencePaths({extra:[file]}).length>0;
}

// Only follow the enabled build entry from this Git revision. Scene names
// in YAML cannot authorize reads of external mounts or untracked files.
async function addBuildScene(ctx,load,paths,git,snapshot) {
  if (paths.length>=16 || ctx.state.repositoryProfile?.engine!=='unity') return;
  const build=snapshot.get('ProjectSettings/EditorBuildSettings.asset')?.toString('utf8');
  const file=build?.match(/^[ \t]*-[ \t]+enabled:[ \t]*1[ \t]*\r?\n[ \t]+path:[ \t]*(Assets\/[^\r\n]+?\.unity)[ \t]*\r?$/mu)?.[1];
  if (!file || paths.includes(file) || !eligibleScene(file,ctx.state)) return;
  const {targetRepoPath:repoPath,sourceCommit:commit}=ctx.graph;
  const result=await load({repoPath,commit,signal:ctx.ac.signal,include:p=>p===file,maxFiles:1});
  if (!result.has(file)) return;
  paths.push(file);
  git.push(file);
  snapshot.set(file,result.get(file));
}

function initialSettings(bytes) {
  // ProjectSettings also contains signing and service configuration. Never
  // add adjacent fields when pinning the input backend automatically.
  const content=bytes.toString('utf8').split('\n')
    .filter(line=>/^\s*(?:activeInputHandler|m_ActiveColorSpace|defaultScreenWidth|defaultScreenHeight):\s*\d+\s*$/u.test(line))
    .map(line=>line.trim()).join('\n').slice(0,1024);
  return {content,truncated:true,offset:0,evidenceHash:hash(content)};
}

function snapshotPaths(requested,catalog,verificationPaths=[]) {
  const paths=[...new Set([...requested,...catalog,...referencedEvidencePaths({extra:verificationPaths})])].slice(0,16);
  // Keep full PlayerSettings out of native reader pins and their prompt context.
  const settingsPath='ProjectSettings/ProjectSettings.asset';
  if (paths.length<16 && paths.includes('ProjectSettings/EditorBuildSettings.asset') && !paths.includes(settingsPath)) paths.push(settingsPath);
  return paths;
}

export async function collectSnapshot(ctx,load) {
  const {targetRepoPath:repoPath,sourceCommit:commit}=ctx.graph;
  const {evidenceMounts,verificationPaths,snapshotRounds={}}=ctx.state;
  const requested=ctx.requestedSources || [];
  const catalog=catalogReferences(ctx);
  const paths=snapshotPaths(requested,catalog,verificationPaths);
  if (!paths.length) return '';
  const git=referencedEvidencePaths({extra:paths}).filter(p=>!catalogPath(p,evidenceMounts));
  const snapshot=git.length ? await load({repoPath,commit,signal:ctx.ac.signal,include:p=>git.includes(p),maxFiles:16}) : new Map();
  await addBuildScene(ctx,load,paths,git,snapshot);
  const aliases=await resolveUnitySources(ctx,load,snapshot);
  git.push(...aliases.values());
  const resolve=file=>aliases.get(file) ?? file;
  const focused=requested.map(resolve);
  const limits=reviewLimits(ctx.state,focused,snapshot);
  const files=[];
  for (const path of new Set(paths.map(resolve))) {
    const {bytes,...origin}=git.includes(path) ? {bytes:snapshot.get(path)} : await externalEvidence(path,evidenceMounts);
    if (!bytes) continue;
    if (bytes.includes(0)) {
      if (origin.sha256) files.push({path,...origin,binary:true,size:bytes.length,evidenceHash:origin.sha256});
      continue;
    }
    const limit=limits.get(path) ?? excerptLimit(path,focused,paths.length);
    const detail=findingDetail(ctx.state,path,aliases);
    const round=excerptRound(path,aliases,snapshotRounds);
    const excerpt=path==='ProjectSettings/ProjectSettings.asset' && !requested.includes(path)
      ? initialSettings(bytes) : snapshotExcerpt(path,bytes,{round,detail,limit});
    files.push({path,...excerpt,...origin});
  }
  const missing=[...requested,...catalog].filter(p=>!files.some(f=>f.path===resolve(p)));
  if (missing.length) throw Error(missing.join(', '));
  const resolvedSources=aliases.size ? Object.fromEntries(aliases) : undefined;
  return JSON.stringify({commit,files,resolvedSources,evidenceHash:hash(JSON.stringify(files.map(f=>f.evidenceHash)))});
}
