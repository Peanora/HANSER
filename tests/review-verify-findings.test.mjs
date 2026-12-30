import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyRoutedFindings} from '../lib/agentic/review/verify-findings.mjs';
import {createReviewBudget} from '../lib/agentic/review/budget.mjs';
import {attachIssueEvidence} from '../lib/agentic/review/evidence.mjs';
import {reviewCandidateAndTests} from '../lib/agentic/acceptance/review.mjs';

const files=[{path:'Assets/Game.cs',content:'bool Ready() {\n  return true;\n}\n'}];
function defect(index) {
  return attachIssueEvidence({title:'check '+index,bugId:'ID'+index,category:'code_defect',severity:'blocking',
    seatId:'business_consistency',evidence:{path:files[0].path,startLine:2,endLine:2,quote:'  return true;'}},files);
}

test('only cited blockers are independently checked, disagreement asks for triage without waiving the gate',async()=>{
  const issues=[defect(1),defect(2),{...defect(3),severity:'advisory'}];
  const receipts=[];
  const llm={async chat({messages,purpose}){
    assert.equal(purpose,'review_verify_blockers_1');
    const {packet}=JSON.parse(messages[1].content);
    assert.deepEqual(packet.map(p=>p.id),['ID1','ID2']);
    assert.equal(packet[0].quote,'  return true;');
    return {content:JSON.stringify({issues:[{id:'ID1',verdict:'confirmed',reason:'Missing guard'},
      {id:'ID2',verdict:'disputed',reason:'Insufficient evidence'}]}),receipt:{finishReason:'stop'}};
  }};
  await verifyRoutedFindings({candidateFiles:files,llm},issues,receipts);
  assert.equal(issues[0].verification.verdict,'confirmed');
  assert.equal(issues[1].ownership,'needs_triage');
  assert.equal(issues[1].severity,'blocking');
  assert.equal(issues[2].verification,undefined);
  assert.equal(receipts.length,1);
});

test('a partial, truncated or foreign confirmation cannot dismiss or confirm a blocker',async()=>{
  for(const res of [
    {content:'{"issues":[]}'},
    {content:'{"issues":[{"id":"ID1","verdict":"confirmed","reason":"ok"}]}',receipt:{finishReason:'length'}},
    {content:'{"issues":[{"id":"ID2","verdict":"confirmed","reason":"ok"}]}'},
  ]){
    const issue=defect(1);
    await verifyRoutedFindings({candidateFiles:files,llm:{chat:async()=>res}},[issue],[]);
    assert.equal(issue.severity,'blocking');
    assert.equal(issue.ownership,'needs_triage');
  }
});

test('confirmation shares the reviewer allowance and clean reviews incur no extra call',async()=>{
  const budget=await createReviewBudget({limits:{maxReviewCalls:0}});
  const opts={candidateFiles:files,llm:budget.wrap({chat(){assert.fail('budget bypass');}})};
  await verifyRoutedFindings(opts,[],[]);
  await assert.rejects(verifyRoutedFindings(opts,[defect(1)],[]),{code:'review_budget_exhausted'});
});

test('the Unity review pipeline sends a cited blocker to one second opinion and keeps a disputed issue open',async()=>{
  const candidateFiles=[...files,{path:'Assets/UI/Menu.cs',content:'class Menu {}'},
    {path:'Assets/Tests/EditMode/ReadyTests.cs',content:'class ReadyTests {}'}];
  const candidateCommit='e'.repeat(40);
  const budget=await createReviewBudget({});
  let checks=0;
  const llm=budget.wrap({async chat({purpose,messages}){
    const payload=JSON.parse(messages[1].content);
    if(purpose.startsWith('review_verify_')){
      checks++;
      assert.equal(payload.packet.length,1);
      return {content:JSON.stringify({issues:[{id:payload.packet[0].id,verdict:'disputed',reason:'Contract is unclear'}]})};
    }
    const found=payload.candidateFiles.some(f=>f.path===files[0].path);
    const issues=found?[{...defect(1),key:'guard',target:files[0].path,detail:'Missing guard'}]:[];
    return {content:JSON.stringify({verdict:found?'fail':'pass',summary:'checked',issues,
      checklist:[{item:'guard',status:'pass',note:'checked'}]}),receipt:{durationMs:1}};
  }});
  const result=await reviewCandidateAndTests({candidateFiles,candidateCommit,reviewBudget:budget,llm,parallelSeats:true,
    changedFiles:candidateFiles.map(f=>f.path),reviewRevision:{repoPath:'.',commit:candidateCommit},
    repositoryProfile:{engine:'unity'},requirements:'Check readiness',executionResult:{allPassed:true,repoTest:{ok:true}}});
  assert.equal(checks,1);
  assert.equal(result.routing,'needs_triage');
  assert.equal(result.openBlockingIssues,1);
  assert.equal(result.blockingCodeDefects.length,0);
  assert.match(result.reportMarkdown,/Contract is unclear/u);
});
