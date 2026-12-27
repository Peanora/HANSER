import { fastCheckUnityCSharp } from '../../runtime/unity-fast-compile.mjs';
import { runFilteredUnityTest, validUnityFilter } from '../../runtime/unity-quick-check.mjs';

function summarize(ctx,head,started,kind,ok,detail,extra={}) {
  const durationMs=Date.now()-started;
  const info={partialVerification:kind,durationMs,commitSha:head,ok,...extra};
  ctx.tracer?.log?.('coding',ok?'info':'warn','unity_layer_check',JSON.stringify(info));
  return {...info,actualExecuted:true,exitCode:ok?0:1,command:ctx.resolvedVerify,stderr:detail || ''};
}

function fixtures(task,files,inspection) {
  const explicit=[...files,...task.writePaths || [],task.ownedTestPath].filter(Boolean);
  const stems=new Set(files.map(file=>file.split('/').pop().replace(/\.cs$/iu,'').toLowerCase()+'tests.cs'));
  const matching=inspection.existingPaths.filter(f=>stems.has(f.split('/').pop().toLowerCase()));
  const targets=[...new Set([...explicit,...matching].filter(f=>/\/(?:Tests?|EditMode|PlayMode)\/.*\.cs$/iu.test(f)))];
  const groups=new Map();
  for (const file of targets) {
    const platform=/\/EditMode\//iu.test(file)?'EditMode':/\/PlayMode\//iu.test(file)?'PlayMode':null;
    const name=file.split('/').pop().slice(0,-3);
    if (!platform || !/^[a-z_]\w*$/iu.test(name)) return null;
    if (!groups.has(platform)) groups.set(platform,new Set());
    groups.get(platform).add(name);
  }
  return groups.size ? groups : null;
}

function covered(result,names) {
  return result.ok && result.total>0 && result.passed===result.total &&
    [...names].every(name=>result.passedCases?.some(id=>('.'+id).includes('.'+name+'.')));
}

async function filteredChecks(ctx,groups,run,head,started) {
  const checked=[];
  for (const [platform,names] of groups) {
    const testFilter=[...names].join(';');
    if (!validUnityFilter(testFilter)) return null;
    const result=await run({cwd:ctx.integrationWt.worktreePath,repoPath:ctx.inspection.repoPath,
      signal:ctx.signal,platform,testFilter,isolateWorkspace:true,
      log:entry=>ctx.tracer?.log?.('coding','info','unity_library_cache',entry)});
    if (result.compileError || result.cleanTestFailure) {
      return summarize(ctx,head,started,'affected_tests',false,(result.failures || []).join('\n'),{platform,testFilter});
    }
    if (!covered(result,names)) return null;
    checked.push({platform,testFilter,total:result.total});
  }
  return summarize(ctx,head,started,'affected_tests',true,'',{checked});
}

export function standardUnityCheck(ctx) {
  return ctx.resolvedVerify==='node scripts/run-unity-tests.mjs' &&
    ctx.inspection.existingPaths.includes('ProjectSettings/ProjectVersion.txt');
}

function applicable(ctx,files) {
  return standardUnityCheck(ctx) && files?.some(file=>/\.(?:cs|asmdef)$/iu.test(file));
}

// A fast result belongs to an intermediate dependency only. Unknown suites,
// cold references and missing fixture matches never imply a full test pass.
export async function unityLayerCheck(ctx,task,files,head,adapters={}) {
  if (!applicable(ctx,files)) return null;
  const start=Date.now();
  try {
    const compile=adapters.compile || fastCheckUnityCSharp;
    const result=await compile({worktreePath:ctx.integrationWt.worktreePath,repoPath:ctx.inspection.repoPath,
      changedFiles:files,signal:ctx.signal});
    ctx.signal?.throwIfAborted();
    if (!result.skipped && !result.ok) return summarize(ctx,head,start,'compile',false,result.errorsText);
    if (!task) return result.skipped ? null : summarize(ctx,head,start,'compile',true,'');
    const groups=fixtures(task,files,ctx.inspection);
    if (!groups) return null;
    return await filteredChecks(ctx,groups,adapters.filter || runFilteredUnityTest,head,start);
  } catch (error) {
    ctx.signal?.throwIfAborted();
    ctx.tracer?.log?.('coding','warn','unity_layer_inconclusive',error.message);
    return null;
  }
}
