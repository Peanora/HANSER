import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {buildReviewScope} from '../lib/agentic/review/scope.mjs';
import {reviewCandidateAndTests} from '../lib/agentic/acceptance/review.mjs';

const file='Assets/Editor/Catalog.cs';
function source(version) {
  const methods=Array.from({length:100},(_,i)=>[
    '  int Task'+i+'()','  {','    // in method '+i,
    '    return '+(i===4 || i===95 ? version : i)+';','  }',
  ].join('\n'));
  return ['public class Catalog','{',...methods,'}'].join('\n')+'\n';
}
test('disjoint C# edits retain real patch sizes, method context and line numbers',()=>{
  const input=v=>[{path:file,content:source(v)}];
  const s=buildReviewScope({candidateFiles:input(200),previousFiles:input(100)});
  const patch=s.changes[0].patch;
  assert.equal(patch.split('\n').filter(l=>/^[+-]/u.test(l) && !/^(\+\+\+|---)/u.test(l)).length,4);
  assert.equal(patch.split('\n').filter(l=>l.startsWith('@@')).length,2);
  const content=s.files.map(x=>x.content).join('\n');
  assert.match(content,/23:   int Task4\(\)/u);
  assert.match(content,/478:   int Task95\(\)/u);
  assert.doesNotMatch(content,/in method 50/u);
  assert.ok(s.files.every(f=>f.startLine>0 && f.endLine<=503));
});

test('prior unresolved issues stay visible in unchanged methods without expanding the git delta',()=>{
  const original=source(100),change=source(200);
  const other='Assets/Game/Unchanged.cs';
  const snapshot=content=>[{path:file,content},{path:other,content:original}];
  const scope=buildReviewScope({candidateFiles:snapshot(change),previousFiles:snapshot(original),
    previousIssues:[{evidence:{path:other,startLine:1,endLine:1,quote:'// in method 50'}},
      {evidence:{path:file,startLine:356,endLine:356}}]});
  assert.deepEqual(scope.changes.map(c=>c.path),[file]);
  assert.deepEqual(scope.openIssueFiles,[other,file]);
  assert.match(scope.files.find(row=>row.path===other).content,/in method 50/u);
  assert.ok(scope.files.some(row=>row.path===file && row.content.includes('in method 70')));
  assert.ok(scope.files.every(row=>!row.content.includes('in method 77')));
});

async function reviewFixture(t) {
  const root=await mkdtemp(path.join(os.tmpdir(),'review-resume-'));
  t.after(()=>rm(root,{recursive:true,force:true,maxRetries:4}));
  const repoPath=path.join(root,'repo');
  await mkdir(path.dirname(path.join(repoPath,file)),{recursive:true});
  const git=(...args)=>execFileSync('git',args,{cwd:repoPath,encoding:'utf8',windowsHide:true}).trim();
  git('init','-q');
  const calls=[];
  const llm={chat:async({purpose,messages})=>{
    calls.push({purpose,payload:messages.at(-1).content});
    return {content:JSON.stringify({verdict:'pass',issues:[],checklist:[{item:'read',note:'checked',status:'pass'}]}),receipt:{durationMs:1}};
  }};
  return {calls,async review(attempt,{evidence,...extra}={},missing=false,sensitive=false) {
    const src=source(100*attempt);
    const content=sensitive?src.replace('return 200;', 'File.Delete(path); return 200;'):src;
    await writeFile(path.join(repoPath,file),content);
    if (missing) await writeFile(path.join(repoPath,'missing.txt'),'not captured');
    git('add','.');
    git('-c','user.name=test','-c','user.email=test@example.invalid','commit','-qm','change');
    const commit=git('rev-parse','HEAD');
    return reviewCandidateAndTests({llm,parallelSeats:true,attempt,round:attempt,requirements:'catalog',
      reviewIdentity:{runId:'run'},reviewDataDir:path.join(root,'snapshot'),
      candidateCommit:commit,sourceHash:git('rev-parse','HEAD^{tree}'),reviewRevision:{repoPath,commit},
      httpTestCode:evidence?.(commit) ?? '',browserTestCode:'',executionResult:{allPassed:true,http:{},browserSuite:{}},
      candidateFiles:[{path:file,content},{path:'brownfield-diff.patch',content:'synth '+attempt}],...extra});
  }};
}
test('persisted predecessor in the same run reuses a clean unaffected seat and rechecks only the delta',async t=>{
  const {calls,review}=await reviewFixture(t);
  const first=await review(1);
  assert.equal(first.reviewScope.mode,'full');
  assert.equal(calls.length,4);
  const second=await review(2);
  assert.equal(second.reviewScope.mode,'incremental');
  assert.deepEqual(second.reviewScope.inheritedSeats,['security_architecture']);
  assert.equal(calls.length,7);
  assert.equal(second.reviewScope.changedLines,4);
  assert.doesNotMatch(calls.at(-1).payload,/in method 50/u);
  const third=await review(3,{},true);
  assert.equal(third.reviewScope.mode,'full');
  assert.equal(calls.length,11);
});
test('changed requirements and skipped predecessor invalidate inherited decisions',async t=>{
  const {review}=await reviewFixture(t);
  await review(1);
  const again=await review(2,{requirements:'different acceptance rules'});
  assert.equal(again.reviewScope.mode,'full');
  assert.deepEqual(again.reviewScope.inheritedSeats,[]);
  const skipped=await review(4,{requirements:'different acceptance rules'});
  assert.equal(skipped.reviewScope.mode,'full');
  assert.deepEqual(skipped.reviewScope.inheritedSeats,[]);
});
test('sensitive changes in ordinary files require fresh architecture review',async t=>{
  const {calls,review}=await reviewFixture(t);
  await review(1);
  const result=await review(2,{},false,true);
  assert.equal(result.reviewScope.mode,'incremental');
  assert.deepEqual(result.reviewScope.inheritedSeats,[]);
  assert.equal(calls.length,8);
});

test('cumulative snapshots can add a pre-existing file and later revert it without a second full review',async t=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'review-revert-')),repoPath=path.join(root,'repo');
  t.after(()=>rm(root,{recursive:true,force:true,maxRetries:4}));
  await mkdir(repoPath);
  const git=(...args)=>execFileSync('git',args,{cwd:repoPath,encoding:'utf8',windowsHide:true}).trim();
  git('init','-q');
  const catalog='Catalog.cs',original='class Catalog { int Count() { return 1; } }\n';
  async function commit(file,text){
    await writeFile(path.join(repoPath,file),text);
    git('add',file);
    git('-c','user.name=test','-c','user.email=test@example.invalid','commit','-qm','iteration');
    return git('rev-parse','HEAD');
  }
  const baseCommit=await commit(catalog,original);
  const changed=original.replace('return 1','return 2');
  const kept={path:'keep.js',content:'export const keep=1;\n'};
  const llm={chat:async()=>({content:JSON.stringify({verdict:'pass',issues:[],
    checklist:[{item:'read',status:'pass',note:'read'}]})})};
  async function review(attempt,commit,files) {
    const result=await reviewCandidateAndTests({llm,parallelSeats:true,attempt,round:attempt,requirements:'catalog',
      reviewIdentity:{runId:'persistent'},reviewDataDir:path.join(root,'snapshots'),baseCommit,
      candidateCommit:commit,sourceHash:git('rev-parse','HEAD^{tree}'),reviewRevision:{repoPath,commit},
      httpTestCode:'',browserTestCode:'',executionResult:{allPassed:true,http:{},browserSuite:{}},
      candidateFiles:[kept,...files,{path:'brownfield-diff.patch',content:'cumulative '+attempt}]});
    return result.reviewScope;
  }
  const first=await review(1,await commit(kept.path,kept.content),[]);
  const second=await review(2,await commit(catalog,changed),[{path:catalog,content:changed.replaceAll('\n','\r\n')}]);
  const third=await review(3,await commit(catalog,original),[]);
  assert.equal(first.mode,'full');
  for(const scope of [second,third]){
    assert.equal(scope.mode,'incremental',scope.reason);
    assert.equal(scope.changedLines,2);
    assert.deepEqual(scope.changedPaths,[catalog]);
  }
  const fourth=await review(4,await commit(catalog,changed),[{path:catalog,content:changed.replace('return 2','return 9')}]);
  assert.equal(fourth.mode,'full','matching line counts cannot prove the reviewed text matches Git');
});

test('behavior evidence keeps clean seats only when nothing but its own commit changed',async t=>{
  const evidence=(passed,head)=>commit=>'npm test\n'+JSON.stringify({independent:{head:head || commit,passed}});
  for (const [next,inherited] of [[evidence(1),true],[evidence(0),false],[evidence(1,'f'.repeat(40)),false]]) {
    const {review}=await reviewFixture(t);
    await review(1,{evidence:evidence(1)});
    const second=await review(2,{evidence:next});
    assert.equal(second.reviewScope.mode,'incremental');
    assert.equal(second.reviewScope.inheritedSeats.length>0,inherited);
  }
});
