import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { registerVerificationFixtures } from '../lib/runtime/verification-fixtures.mjs';
import { deriveCodingRetryFeedback } from '../lib/agentic/workflow/brownfield-nodes.mjs';
import { failureFrames } from '../lib/agentic/workflow/unity-diagnostics.mjs';

test('Unity explains an inconclusive case without labeling it as an assertion failure',()=>{
  const xml='<test-case fullname="Save.Legacy" result="Inconclusive"><reason><message><![CDATA[Missing original save]]></message></reason></test-case>';
  assert.match(failureFrames(xml),/INCONCLUSIVE Save\.Legacy:\s+Missing original save/u);
  assert.equal(failureFrames(xml.replace('Inconclusive','Passed')),'');
});

test('recheck a previously incomplete suite only after new host fixtures arrive on the same revision',t=>{
  const worktreePath=process.cwd(), headCommitSha='a'.repeat(40);
  const result={ok:false,actualExecuted:true,commitSha:headCommitSha,worktreePath,skipSaveReason:'invalid_test_xml',
    stdout:'[unity-tests] EditMode total=81 passed=81 failed=0 skipped=0\n[unity-tests] PlayMode total=32 passed=31 failed=0 skipped=0'};
  const feedback=extra=>deriveCodingRetryFeedback({brownfield:{worktreePath,headCommitSha,testResult:{...result,...extra}}});
  assert.ok(feedback());
  const bytes=Buffer.from('{}'),sha256=createHash('sha256').update(bytes).digest('hex');
  t.after(registerVerificationFixtures(worktreePath,{name:'demo',pin:'DEMO_MANIFEST_SHA256',files:{'manifest.json':{bytes,sha256}}}));
  assert.ok(!feedback());
  assert.ok(feedback({commitSha:'b'.repeat(40)}));
  assert.ok(feedback({fixtureManifestSha256:sha256}));
  assert.ok(feedback({stdout:result.stdout.replace('passed=31 failed=0','passed=31 failed=1')}));
  assert.ok(feedback({stdout:result.stdout.replace('passed=31','passed=32')}));
});