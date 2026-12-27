import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {detectWorktreeVerifyCommand} from '../lib/agentic/workflow/brownfield-verification.mjs';
import {readProjectManifest} from '../lib/runtime/project-manifest.mjs';
import {inspectLocalGitRepo} from '../lib/runtime/git-worktree.mjs';
import {supportsUnitySession} from '../lib/runtime/unity-candidate.mjs';
import {runRepoVerifyCommand} from '../lib/agentic/brownfield.mjs';
import * as diagnostics from '../lib/agentic/workflow/unity-diagnostics.mjs';
import {inspectUnityFailure} from '../lib/agentic/workflow/unity-diagnostics.mjs';
import {includeSource} from '../lib/runtime/git-snapshot.mjs';

const command='node scripts/run-unity-tests.mjs';
async function setup(t) {
  const root=await mkdtemp(path.join(os.tmpdir(),'legacy-project-'));
  t.after(()=>rm(root,{recursive:true,force:true,maxRetries:4}));
  const put=async(file,text)=>{
    await mkdir(path.dirname(path.join(root,file)),{recursive:true});
    await writeFile(path.join(root,file),text);
  };
  const git=(...args)=>execFileSync('git',args,{cwd:root,windowsHide:true,encoding:'utf8'}).trim();
  git('init','-q');
  await put('.taskflow/project.json',JSON.stringify({name:'old',commands:{test:command}}));
  await put('ProjectSettings/ProjectVersion.txt','m_EditorVersion: 6000.0.0f1');
  await put('scripts/run-unity-tests.mjs',[
    "import {writeFileSync,mkdirSync} from 'node:fs';",
    "const e=process.env;",
    "if(!e.TASKFLOW_EXECUTION_ID || e.TASKFLOW_EXECUTION_ID!==e.HANSER_EXECUTION_ID || e.TASKFLOW_CANDIDATE_COMMIT!==e.HANSER_CANDIDATE_COMMIT || e.TASKFLOW_UNITY_TEST_FILTER) throw Error('unbound');",
    "mkdirSync('Logs/taskflow-verify',{recursive:true});",
    "for(const name of ['EditMode','PlayMode']) {",
    "const file='Logs/taskflow-verify/'+name.toLowerCase()+'-results-'+Date.now()+'-'+process.pid+'.xml';",
    'writeFileSync(file,\'<test-run result="Passed" total="1" passed="1" failed="0"><test-case fullname="Driver.\'+name+\'(1)" result="Passed"/></test-run>\');',
    "console.log('[unity-tests] '+name+' total=1 passed=1 failed=0 skipped=0');}",
  ].join('\n'));
  git('add','.');
  git('-c','user.name=test','-c','user.email=test@example.invalid','commit','-qm','legacy');
  return {root,put,head:git('rev-parse','HEAD')};
}
test('manifest discovery, pinned command and current config precedence agree',async t=>{
  const {root,put,head}=await setup(t);
  const inspection=await inspectLocalGitRepo({repoPath:root});
  assert.equal(inspection.testCommands[0]?.command,command);
  assert.equal((await readProjectManifest(root))?.commands.test,command);
  assert.equal((await detectWorktreeVerifyCommand(root,head)).command,command);
  assert.equal(includeSource('.taskflow/project.json'),false);
  await put('.hanser/project.json',JSON.stringify({name:'new',commands:{test:'npm test'}}));
  assert.equal((await readProjectManifest(root)).commands.test,'npm test');
  assert.equal((await detectWorktreeVerifyCommand(root,head)).command,command);
  await put('.hanser/project.json','BAD');
  assert.equal(await readProjectManifest(root),null);
});
test('legacy runner receives the host binding, never a stale selector, and exports actual cases',async t=>{
  const {root}=await setup(t);
  const old=process.env.TASKFLOW_UNITY_TEST_FILTER;
  process.env.TASKFLOW_UNITY_TEST_FILTER='NeverRun';
  t.after(()=>{
    if (old===undefined) delete process.env.TASKFLOW_UNITY_TEST_FILTER;
    else process.env.TASKFLOW_UNITY_TEST_FILTER=old;
  });
  const result=await runRepoVerifyCommand(root,command,{runSource:'api_test'});
  assert.equal(result.ok,true,result.stderr);
  assert.equal(result.fullUnity,true);
  assert.deepEqual(result.unityPassedCases.sort(),['Driver.EditMode(1)','Driver.PlayMode(1)']);
});
test('legacy fresh XML is read and an invalid primary report cannot fall back to it',async t=>{
  const {root,put}=await setup(t);
  const pid=7256, start=Date.now();
  const name='editmode-results-'+start+'-'+pid+'.xml';
  const error={code:1,stderr:'Error: EditMode 未全部通过，退出码 2'};
  await put('Logs/taskflow-verify/'+name,'<test-run total="1" passed="0" failed="1" result="Failed"></test-run>');
  assert.equal((await inspectUnityFailure(pid,start,root,error)).cleanTestFailure,true);
  await put('Logs/hanser-verify/'+name,'broken');
  assert.equal((await inspectUnityFailure(pid,start,root,error)).cleanTestFailure,false);
});
test('legacy local Unity requires the same status-only verifier and executable scope',()=>{
  const id='taskflow-local-unity';
  const server={id,enabled:true,transport:'stdio',command:path.resolve('unity.exe'),args:['mcp']};
  const rows=[{tool:'editor.status',serverId:id}];
  assert.equal(supportsUnitySession(server,rows,process.cwd()),true);
  assert.equal(supportsUnitySession({...server,command:path.resolve('unknown.exe')},rows,process.cwd()),false);
  assert.equal(supportsUnitySession(server,[...rows,{tool:'project.write',serverId:id}],process.cwd()),false);
});

test('large Unity reports must contain real matching cases, not suite names or console output',async t=>{
  const {root,put}=await setup(t);
  const start=Date.now(),pid=32911;
  const stdout=['EditMode','PlayMode'].map(s=>'[unity-tests] '+s+' total=1 passed=1 failed=0 skipped=0').join('\n');
  const read=()=>diagnostics.unityReportCases(pid,start,root,undefined,stdout);
  const file=name=>'Logs/taskflow-verify/'+name+'-results-'+start+'-'+pid+'.xml';
  const fake='<test-case fullname="Fake" result="Passed"/>';
  const report=(name,extra='')=>'<test-run result="Passed" total="1" passed="1" failed="0">'+extra+
    '<test-suite fullname="Group" result="Passed"><test-case fullname="'+name+'" result="Passed"/></test-suite></test-run>';
  assert.equal(await read(),null);
  await put(file('editmode'),report('Real.Edit','<output><![CDATA['+fake+'x'.repeat(2200000)+']]></output>'));
  assert.equal(await read(),null);
  await put(file('playmode'),report('Real.Play'));
  assert.deepEqual([...(await read())].sort(),['Real.Edit','Real.Play']);
  await put(file('playmode'),report('Real.Play',fake));
  assert.equal(await read(),null);
});
