import { projectVerificationCacheRoot } from '../../runtime/unity-probe-cache.mjs';
import { fastCheckUnityCSharp } from '../../runtime/unity-fast-compile.mjs';
import { runFilteredUnityTest } from '../../runtime/unity-quick-check.mjs';
import { unityCaseHints, unityFilterBatches } from './unity-repair-plan.mjs';

function summarize(ctx,head,started,kind,ok,detail,extra={}) {
  const durationMs=Date.now()-started;
  const info={diagnosticOnly:true,partialVerification:kind,durationMs,commitSha:head,ok,...extra};
  ctx.tracer?.log?.('coding',ok?'info':'warn','unity_layer_check',JSON.stringify(info));
  return {...info,actualExecuted:true,exitCode:ok?0:1,command:ctx.resolvedVerify,stderr:detail || ''};
}

function fallback(ctx,head,reason,detail) {
  ctx.tracer?.log?.('coding','warn','unity_layer_fallback',JSON.stringify({commitSha:head,reason,detail}));
  return null;
}

function fixtureMode(file) {
  // Accept common layouts beyond Assets/Tests/{Edit,Play}Mode. A directory
  // convention is only a hint: the returned NUnit cases must still match.
  const path=file.replaceAll('\\','/');
  const edit=/\/EditMode\/|\/Tests?\/Editor\/|EditMode(?:Tests?)?\.cs$/iu.test(path);
  const play=/\/PlayMode\/|\/Tests?\/Runtime\/|PlayMode(?:Tests?)?\.cs$/iu.test(path);
  return edit===play ? null : edit ? 'EditMode' : 'PlayMode';
}

function addFixture(groups,platform,name) {
  if (!groups.has(platform)) groups.set(platform,new Set());
  groups.get(platform).add(name);
}

function repairFixtures(groups,required,ctx,task) {
  const hints=unityCaseHints([ctx.priorFailureText,task.failure].join('\n'));
  for (const id of required) {
    const match=/^(?:\w+\.)*([A-Za-z_]\w*)\.\w+$/u.exec(id);
    if (!match) return 'unsupported_case_name';
    const name=match[1];
    const hits=ctx.inspection.existingPaths.filter(file=>file.endsWith('/'+name+'.cs'));
    const suites=hints.get(id);
    const platform=suites?.size===1 ? [...suites][0] : hits.length===1 ? fixtureMode(hits[0]) : null;
    if (!platform || suites?.size>1) return 'ambiguous_case_suite';
    addFixture(groups,platform,name);
  }
  return null;
}

function fixtures(task,files,ctx,required) {
  const groups=new Map();
  const reason=repairFixtures(groups,required,ctx,task);
  if (reason) return {reason};
  const explicit=[...files,...task.writePaths || [],task.ownedTestPath].filter(Boolean);
  const stems=new Set(files.map(file=>file.split('/').pop().replace(/\.cs$/iu,'').toLowerCase()+'tests.cs'));
  const matching=ctx.inspection.existingPaths.filter(f=>stems.has(f.split('/').pop().toLowerCase()));
  for (const file of new Set([...explicit,...matching])) {
    if (!/\/(?:Tests?|EditMode|PlayMode)\/.*\.cs$/iu.test(file) && file!==task.ownedTestPath) continue;
    const name=file.split('/').pop().slice(0,-3);
    if (!/^[a-z_]\w*$/iu.test(name)) return {reason:'invalid_fixture_name'};
    const fromCases=[...groups].filter(([,names])=>names.has(name));
    const platform=fixtureMode(file) || (fromCases.length===1 && fromCases[0][0]);
    if (!platform) return {reason:'ambiguous_fixture_suite'};
    addFixture(groups,platform,name);
  }
  return groups.size ? {groups} : {reason:'fixture_not_found'};
}

function covered(result,names) {
  return result.ok && result.total>0 && result.passed===result.total &&
    result.passedCases?.length===result.total &&
    names.every(name=>result.passedCases.some(id=>('.'+id).includes('.'+name+'.')));
}

async function filteredChecks(ctx,groups,run,head,started,required) {
  const passed=new Set();
  const checked=[];
  for (const [platform,names] of groups) {
    const batches=unityFilterBatches(names);
    if (!batches.length) return fallback(ctx,head,'invalid_filter');
    for (const testFilter of batches) {
      ctx.signal?.throwIfAborted();
      const result=await run({cwd:ctx.integrationWt.worktreePath,repoPath:ctx.inspection.repoPath,
        signal:ctx.signal,platform,testFilter,isolateWorkspace:true,
        log:entry=>ctx.tracer?.log?.('coding','info','unity_library_cache',entry)});
      ctx.signal?.throwIfAborted();
      if (result.compileError || result.cleanTestFailure) {
        return summarize(ctx,head,started,'affected_tests',false,(result.failures || []).join('\n'),{platform,testFilter});
      }
      if (!covered(result,testFilter.split(';'))) {
        return fallback(ctx,head,result.noMatches ? 'no_matches' : 'unconfirmed_coverage',{platform,testFilter});
      }
      for (const name of result.passedCases) passed.add(name);
      checked.push({platform,testFilter,total:result.total});
    }
  }
  const missing=required.filter(name=>!passed.has(name));
  if (missing.length) return fallback(ctx,head,'missing_repair_cases',missing);
  return summarize(ctx,head,started,'affected_tests',true,'',{checked});
}

export function standardUnityCheck(ctx) {
  return ctx.resolvedVerify==='node scripts/run-unity-tests.mjs' &&
    ctx.inspection.existingPaths.includes('ProjectSettings/ProjectVersion.txt');
}

function requiredCases(task) {
  return task.repairCard ? task.caseNames || [] : [];
}

// A fast result belongs to an intermediate dependency only. Unknown suites,
// cold references and missing fixture matches never imply a full test pass.
export async function unityLayerCheck(ctx,task,files,head,adapters={}) {
  if (!standardUnityCheck(ctx)) return null;
  if (!files?.some(file=>/\.(?:cs|asmdef)$/iu.test(file))) return fallback(ctx,head,'no_csharp_delta');
  const start=Date.now();
  try {
    const compile=adapters.compile || fastCheckUnityCSharp;
    const cacheRoot=await projectVerificationCacheRoot(ctx.integrationWt.worktreePath).catch(()=>null);
    const result=await compile({worktreePath:ctx.integrationWt.worktreePath,repoPath:ctx.inspection.repoPath,cacheRoot,
      changedFiles:files,signal:ctx.signal});
    ctx.signal?.throwIfAborted();
    if (!result.skipped && !result.ok) return summarize(ctx,head,start,'compile',false,result.errorsText);
    if (!task) return result.skipped ? null : summarize(ctx,head,start,'compile',true,'');
    const required=requiredCases(task);
    const {groups,reason}=fixtures(task,files,ctx,required);
    if (!groups) return fallback(ctx,head,reason);
    return await filteredChecks(ctx,groups,adapters.filter || runFilteredUnityTest,head,start,required);
  } catch (error) {
    ctx.signal?.throwIfAborted();
    return fallback(ctx,head,'inconclusive',error.message);
  }
}
