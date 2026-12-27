import test from 'node:test';
import assert from 'node:assert/strict';
import {narrowRepeatedTasks} from '../lib/agentic/workflow/rework-convergence.mjs';

test('narrow repeated repair only on a matching commit and complete exact ownership',()=>{
  const tasks=[{id:'A',writePaths:['Assets/A.cs']},{id:'B',writePaths:['Assets/B.cs']}];
  const current={head:'h',repeatCount:1,narrowedTasks:['B'],targets:['Assets/B.cs']};
  const state={brownfield:{headCommitSha:'h'},reworkConvergence:{current}};
  assert.deepEqual(narrowRepeatedTasks(tasks,state),[tasks[1]]);
  current.targets.push('Assets/Unknown.cs');
  assert.equal(narrowRepeatedTasks(tasks,state),tasks);
  current.targets.pop();
  current.head='old';
  assert.equal(narrowRepeatedTasks(tasks,state),tasks);
  current.head='h';
  current.repeatCount=0;
  assert.equal(narrowRepeatedTasks(tasks,state),tasks);
});
