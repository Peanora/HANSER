import test from 'node:test';
import assert from 'node:assert/strict';
import {requestedSources} from '../lib/agentic/workflow/brownfield-runner.mjs';
import {designSnapshot} from '../lib/agentic/workflow/brownfield-nodes.mjs';

const findings = files=>({blockingFindings:files.map(target=>({target,code:'snapshot_required',detail:'补充源码正文'}))});
async function snapshot(sources,rounds={}) {
  const paths=[...sources.keys()];
  const state={repositoryProfile:{engine:'unity'},unityAssetPaths:paths,snapshotRounds:rounds,designReview:findings(paths)};
  const ctx={graph:{sourceCommit:'abc'},state,ac:new AbortController(),requestedSources:paths};
  return JSON.parse(await designSnapshot(ctx,async({include})=>new Map([...sources].filter(([f])=>include(f))))).files;
}

test('bounded Unity review includes a late assembly and rotates unresolved paths ahead of repeated reads',()=>{
  const paths=Array.from({length:19},(_,i)=>'Assets/Code/C'+String(i).padStart(2,'0')+'.cs');
  const asm='Assets/Tests/Z.asmdef';
  const state={repositoryProfile:{engine:'unity'},snapshotRounds:Object.fromEntries(paths.slice(0,10).map(p=>[p,1]))};
  const dr=findings([...paths,asm,'../escape.cs','.env',asm]);
  const selected=requestedSources(dr,[],state);
  assert.equal(selected.length,16);
  assert.ok(selected.slice(0,10).includes(asm));
  assert.ok(!selected.includes('.env') && !selected.includes('../escape.cs'));
  assert.equal(new Set(selected).size,16);
  assert.equal(requestedSources(dr,[]).length,6);
});

test('repeated review of mixed source sizes retains file heads, tails and assembly in the frozen snapshot',async()=>{
  const paths=['Assets/A.cs','Assets/B.cs','Assets/C.cs','Assets/Tests/Z.asmdef'];
  const sources=new Map(paths.map((p,i)=>[p,Buffer.from('HEAD'+'x'.repeat([51500,67600,57800,360][i])+'TAIL')]));
  const files=await snapshot(sources,Object.fromEntries(paths.map(f=>[f,2])));
  assert.equal(files.length,4);
  for (const f of files) {
    assert.equal(f.offset,0);
    assert.equal(f.truncated,false);
    assert.equal(f.content,sources.get(f.path).toString());
  }
});

test('oversized source follows file-specific method requests even with unrelated findings first',async()=>{
  const names=['Assets/A.cs','Assets/B.cs'];
  const info=findings(names);
  info.blockingFindings[0].detail=Array.from({length:20},(_,i)=>'UnrelatedName'+i).join(' ');
  info.blockingFindings[1].detail='核对 RestoreSession 方法';
  const state={repositoryProfile:{engine:'unity'},unityAssetPaths:names,designReview:info,snapshotRounds:{[names[1]]:1}};
  const source=Buffer.from('public void RestoreSession() {}'+'x'.repeat(500000));
  const text=await designSnapshot({graph:{},state,ac:new AbortController(),requestedSources:names},
    async()=>new Map([[names[0],Buffer.from('class One {}')],[names[1],source]]));
  const file=JSON.parse(text).files[1];
  assert.ok(file.truncated);
  assert.match(file.content,/RestoreSession/u);
  assert.ok(file.content.length<105000);
});
