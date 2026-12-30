import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { reviewCandidateAndTests } from '../lib/agentic/acceptance/review.mjs';
import { planReviewMessageShards, resolveReviewSeats } from '../lib/agentic/prompts/review.mjs';
import { buildReviewScope } from '../lib/agentic/review/scope.mjs';

const profile={engine:'unity'};
const candidateCommit='e'.repeat(40);
const revision={repoPath:'.',commit:candidateCommit};
const seats=resolveReviewSeats(profile);
const assets=[
  {path:'Assets/Scripts/Core/Economy/Wallet.cs',content:'public class Wallet { public int Balance; }'},
  {path:'Assets/Scripts/UI/BalancePanel.cs',content:'public class BalancePanel { public Wallet wallet; }'},
  {path:'Assets/Scripts/Core/Persistence/Save.cs',content:'public class Save { public Wallet wallet; }'},
  {path:'Assets/Scripts/Gameplay/Duel.cs',content:'public class Duel { void Win() { File.WriteAllText("log", "ok"); } }'},
  {path:'Assets/Tests/EditMode/WalletTests.cs',content:'public class WalletTests { Wallet subject; }'},
  {path:'Assets/Editor/GameBuild.cs',content:'public class GameBuild {}'},
];

function options(candidateFiles=assets) {
  return {repositoryProfile:profile,seats,candidateFiles,changedFiles:candidateFiles.map(f=>f.path),
    reviewScope:buildReviewScope({candidateFiles,candidateCommit}),reviewRevision:revision};
}

async function route(opts=options()) {
  const {planReviewRoutes}=await import('../lib/agentic/review/risk-routing.mjs');
  return planReviewRoutes(opts);
}

test('frozen multi-seat Unity review covers every change without handing each seat the whole corpus',async()=>{
  const calls=[];
  const llm={async chat(input){
    calls.push(JSON.parse(input.messages[1].content));
    return {receipt:{durationMs:1},content:JSON.stringify({verdict:'pass',summary:'ok',
      checklist:[{item:'code',status:'pass',note:'checked'}],issues:[]})};
  }};
  const result=await reviewCandidateAndTests({...options(),llm,parallelSeats:true,candidateCommit,
    requirements:'Track the wallet balance',executionResult:{allPassed:true,repoTest:{ok:true}}});
  assert.ok(result.complete);
  const transmitted=calls.flatMap(c=>c.candidateFiles.map(f=>f.path));
  assert.deepEqual(new Set(transmitted),new Set(assets.map(f=>f.path)));
  assert.ok(transmitted.length<assets.length*2);
  assert.ok(calls.every(c=>c.reviewScope.riskRouted));
  assert.ok(calls.some(c=>c.relatedCode?.some(link=>link.path===assets[0].path)));
  assert.ok(calls.every(c=>c.requirements.includes('wallet') && c.executionSummary.repoTest.ok));
});

test('routing escalates storage and sensitive API use, keeps unknown changes conservative and uses no empty seats',async()=>{
  const extra={path:'Other/input.zzz',content:'unknown'};
  const {summary,routes}=await route(options([...assets,extra]));
  const byPath=new Map(summary.assignments.map(a=>[a.path,a]));
  assert.equal(summary.changedCount,assets.length+1);
  assert.equal(summary.assignedCount,summary.changedCount);
  assert.equal(byPath.get(assets[0].path).primary,'business_consistency');
  assert.equal(byPath.get(assets[1].path).primary,'test_ux_adequacy');
  assert.ok(byPath.get(assets[2].path).reviewers.includes('security_architecture'));
  assert.ok(byPath.get(assets[3].path).reviewers.includes('security_architecture'));
  assert.equal(byPath.get(extra.path).reviewers.length,4);
  for(const entry of summary.assignments) {
    for(const id of entry.reviewers) {
      assert.ok(routes.some(r=>r.seat.id===id && r.candidateFiles.some(f=>f.path===entry.path)));
    }
  }
  const onlyUi=assets.map((file,i)=>({...file,path:'Assets/Scripts/UI/Panel'+i+'.cs',content:'class Panel'+i+' {}'}));
  const ui=await route(options(onlyUi));
  assert.ok(ui.routes.length<4);
  assert.ok(ui.routes.every(r=>r.candidateFiles.length));
});

test('routing retains the complete incremental patches, prior issue contexts and only the current delta',async()=>{
  const previousFiles=assets.map(f=>({...f,content:'//before\n'+f.content}));
  const candidateFiles=[...assets.slice(0,-1),previousFiles.at(-1)];
  const reviewScope=buildReviewScope({candidateFiles,previousFiles,candidateCommit,baseCommit:'b'.repeat(40),
    previousIssues:[{target:assets.at(-1).path}]});
  const {routes,summary}=await route({...options(candidateFiles),reviewScope});
  assert.ok(summary.enabled);
  assert.deepEqual(new Set(routes.flatMap(r=>r.reviewScope.changes.map(c=>c.patch))),new Set(reviewScope.changes.map(c=>c.patch)));
  assert.deepEqual(new Set(routes.flatMap(r=>r.reviewScope.files.map(f=>f.path))),new Set(reviewScope.files.map(f=>f.path)));
  assert.equal(summary.changedCount,assets.length-1);
});

test('missing change evidence fails before review, deletion is loaded from the pinned Git commits',async t=>{
  const cwd=await mkdtemp(path.join(tmpdir(),'review-deletion-'));
  t.after(()=>rm(cwd,{recursive:true,force:true,maxRetries:4}));
  const git=(...args)=>execFileSync('git',['-c','user.name=Test','-c','user.email=test@example.test',...args],{cwd,encoding:'utf8'}).trim();
  git('init','-q');
  const file='Assets/Old.cs';
  await mkdir(path.join(cwd,'Assets'));
  await writeFile(path.join(cwd,file),'class Old {}\n');
  git('add',file);
  git('commit','-qm','base');
  const baseCommit=git('rev-parse','HEAD');
  git('rm',file);
  git('commit','-qm','delete');
  const head=git('rev-parse','HEAD');
  await mkdir(path.join(cwd,'Assets'),{recursive:true});
  await writeFile(path.join(cwd,file),'class ChangedAfterCommit {}');
  const opts=options();
  opts.reviewRevision={repoPath:cwd,commit:head};
  opts.reviewScope.candidateCommit=head;
  opts.baseCommit=baseCommit;
  opts.changedFiles.push(file);
  const result=await route(opts);
  assert.equal(result.summary.assignedCount,opts.changedFiles.length);
  const texts=result.routes.flatMap(r=>r.candidateFiles.map(f=>f.content)).join('\n');
  assert.match(texts,/-class Old \{\}/u);
  assert.doesNotMatch(texts,/ChangedAfterCommit/u);
  for (const route of result.routes.filter(r=>r.reviewScope.assignedPaths.includes(file))) {
    const {shards}=planReviewMessageShards({...route,repositoryProfile:profile});
    const change=shards.flatMap(s=>s.payload.reviewScope.changes).find(c=>c.path===file);
    assert.equal(change?.deleted,true);
    assert.match(change.patch,/-class Old \{\}/u);
    assert.ok(shards.some(s=>s.coveredRanges.some(r=>r.path===file && r.kind==='diff_patch')));
  }
  opts.changedFiles.push('Assets/NotInEitherTree.cs');
  await assert.rejects(route(opts),{code:'review_scope_incomplete'});
});

test('extra Unity evidence is assigned without inventing changes and unrelated workflows are untouched',async()=>{
  const opts=options();
  const extra={path:'Assets/Tests/PlayMode/Existing.cs',content:'class Existing {}'};
  opts.candidateFiles=[...assets,extra];
  const {routes,summary}=await route(opts);
  assert.equal(summary.changedCount,assets.length);
  assert.equal(routes.flatMap(r=>r.candidateFiles).filter(f=>f.path===extra.path).length,1);
  for(const changes of [{repositoryProfile:{engine:'node'}},{seats:[null]},{reviewRevision:null}]){
    const original=await route({...opts,...changes});
    assert.equal(original.summary.enabled,false);
    assert.ok(original.routes.every(r=>r.candidateFiles===opts.candidateFiles));
  }
});

test('a standard script meta has one owner, unusual importer settings receive conservative coverage',async()=>{
  const body='fileFormatVersion: 2\nguid: 12345678123456781234567812345678\n';
  const script=assets[0];
  for (const [content,count] of [[body,1],[body+'MonoImporter:\n  externalObjects: {}\n',1],
    [body+'MonoImporter:\n  executionOrder: 900\n',4],['guid: invalid',4]]) {
    const file={path:script.path+'.meta',content};
    const {routes}=await route(options([...assets,file]));
    const owners=routes.filter(r=>r.candidateFiles.includes(file)).map(r=>r.seat.id);
    assert.equal(owners.length,count);
    assert.ok(owners.includes('security_architecture'));
  }
});

test('an empty or mismatched frozen change list cannot masquerade as coverage',async()=>{
  const opts=options();
  await assert.rejects(route({...opts,changedFiles:[]}),{code:'review_scope_incomplete'});
  await assert.rejects(route({...opts,reviewRevision:{...revision,commit:'c'.repeat(40)}}),{code:'review_scope_incomplete'});
  await assert.rejects(route({...opts,changedFiles:['Assets/Missing.cs']}),{code:'review_scope_incomplete'});
  const tiny=await route(options(assets.slice(0,1)));
  assert.equal(tiny.summary.enabled,false);
  assert.equal(tiny.routes.length,seats.length);
});

test('each routed shard carries bounded related evidence, no unassigned source body or misleading coverage',async()=>{
  const {routes}=await route();
  const ui=routes.find(r=>r.seat.id==='test_ux_adequacy');
  const plan=planReviewMessageShards({...ui,repositoryProfile:profile,maxFilesPerShard:1,requirements:'Check Wallet'});
  assert.ok(plan.shards.length>1);
  for(const row of plan.shards) {
    assert.equal(row.overBudget,false);
    assert.equal(row.coveredPaths.includes(assets[0].path),false);
    assert.ok(row.payload.relatedCode.some(link=>link.path===assets[0].path));
    assert.ok(JSON.stringify(row.payload.relatedCode).length<2300);
  }
});

test('packing a large Unity route uses spare capacity and preserves every numbered line, including Unicode',async()=>{
  const files=Array.from({length:8},(_,i)=>({
    path:'Assets/Scripts/Gameplay/Stage'+i+'.cs',
    content:Array.from({length:320},(_,j)=>'public int Entry'+i+'_'+j+' = '+j+'; // 游戏范围 🎮').join('\n'),
  }));
  const {routes:[owner]}=await route(options(files));
  const inputs={repositoryProfile:profile,maxMessageTokens:12000,maxShardTokens:6000};
  const classic=planReviewMessageShards({...inputs,candidateFiles:files});
  const routed=planReviewMessageShards({...inputs,...owner,httpTestCode:'node scripts/run-unity-tests.mjs'});
  assert.ok(routed.totalShards<classic.totalShards,routed.totalShards+' vs '+classic.totalShards);
  const reconstructed=new Map(files.map(f=>[f.path,[]]));
  for(const shard of routed.shards) {
    assert.ok(!shard.overBudget && shard.messageTokens<=inputs.maxMessageTokens);
    assert.ok(shard.estimatedTokens<=inputs.maxShardTokens);
    assert.deepEqual(new Set(shard.coveredPaths),new Set(shard.payload.candidateFiles.map(f=>f.path)));
    for (const file of shard.payload.candidateFiles) {
      const lines=reconstructed.get(file.path);
      if (file.startLine===undefined) lines.push(...file.content.split('\n'));
      else {
        assert.equal(file.startLine,lines.length+1);
        for(const row of file.content.split('\n')) {
          const prefix=String(lines.length+1)+': ';
          assert.ok(row.startsWith(prefix));
          lines.push(row.slice(prefix.length));
        }
        assert.equal(lines.length,file.endLine);
      }
    }
  }
  for(const file of files) assert.equal(reconstructed.get(file.path).join('\n'),file.content);
});

test('a long line keeps its complete offsets and real Unity tooling files remain visible even with web test names',async()=>{
  const text='🚦'.repeat(15000);
  const extra={path:'http.test.mjs',content:'const message = "real repo file";'};
  const file={path:'Assets/Scripts/Gameplay/Dialogue.cs',content:text};
  const plan=await route(options([file,extra,...assets]));
  let end=0;
  for(const row of plan.routes) {
    const {shards}=planReviewMessageShards({...row,repositoryProfile:profile,maxShardTokens:2000,maxMessageTokens:8000});
    const seen=shards.flatMap(s=>s.payload.candidateFiles);
    assert.ok(seen.some(f=>f.path===extra.path && f.content===extra.content));
    for(const item of seen.filter(f=>f.path===file.path)) {
      assert.ok(item.startOffset<=end && item.endOffset>end);
      assert.equal(item.content.split(': ')[1],text.slice(item.startOffset,item.endOffset));
      end=item.endOffset;
    }
  }
  assert.equal(end,text.length);
});
