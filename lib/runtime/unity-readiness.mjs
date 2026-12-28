import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { editorForProject } from './unity-candidate.mjs';
import { resolveEffectiveExternalAssets } from './external-asset-pool.mjs';
import { fixtureDigest } from './verification-fixtures.mjs';
import { readProjectManifest } from './project-manifest.mjs';

function hostFailure(error,code='unity_host_unavailable') {
  return Object.assign(error,{code,faultOwner:'host',recoverable:true});
}

// Test the host's actual staging permissions, never the source project.
export async function checkUnityReadiness({repoPath, worktree, manifest, deferred, temp=os.tmpdir(), editor=editorForProject}) {
  try {
    const policy = manifest?.unityVerification;
    const fixture = fixtureDigest(worktree,repoPath);
    if (policy?.requireHistoricalFixture && !fixture)
      throw hostFailure(Error('缺少已校验的历史存档，请在宿主提供样本后续跑。'),'unity_fixture_missing');
    if (policy?.requiresBuiltPlayerInEditor && deferred)
      throw hostFailure(Error('编辑器验收依赖尚未执行的 Windows 构建，请将独立包验收置于发布阶段。'),'unity_stage_conflict');
    const {version}=await editor(repoPath);
    const mounts=await resolveEffectiveExternalAssets({manifest});
    const dir=await mkdtemp(path.join(temp,'hanser-preflight-'));
    try {
      await writeFile(path.join(dir,'probe'),'ok',{flag:'wx'});
    } finally {
      await rm(dir,{recursive:true,force:true,maxRetries:3});
    }
    return {version,mounts:mounts.length,fixture};
  } catch (e) {
    throw e.faultOwner ? e : hostFailure(e);
  }
}

export async function preflightUnity(ctx, shouldDefer) {
  const {state,graph}=ctx;
  const repoPath=graph?.targetRepoPath;
  if (state.repositoryProfile?.engine!=='unity' || !repoPath) return;
  const source=await readProjectManifest(repoPath);
  const manifest=source ?? state.onboarding?.manifest ?? ctx.run?.projectManifest;
  // An injected verification host owns its editor installation. Keep the
  // input, isolation and dependency checks for that path as well.
  const deferred=shouldDefer(ctx);
  const remote=ctx.runRepoVerify && (!deferred || ctx.buildWindowsPlayer);
  const editor=remote ? async()=>({version:'external'}) : editorForProject;
  const result=await checkUnityReadiness({repoPath,worktree:state.brownfield?.worktreePath,manifest,deferred,editor});
  state.unityReadiness=result;
  ctx.tracer?.log?.('coding','info','unity_preflight',JSON.stringify(result));
}

const hostCodes=new Set(['EACCES','EPERM','EBUSY','ENOSPC','EMFILE','ENFILE','EROFS','mcp_host_unavailable',
  'unity_host_unavailable','unity_editor_missing','unity_fixture_missing','unity_stage_conflict']);

// Attribute only explicit host signals. A timeout or a failed assertion alone
// does not prove a host outage. Never take a verdict from candidate log text.
export function hostVerificationFailure(result) {
  if (!result || result.ok===true || result.faultOwner==='candidate' || result.cleanTestFailure || result.compileError) return false;
  return result.faultOwner==='host' || result.infraFailure===true || hostCodes.has(result.errorCode || result.code);
}

export function classifyHostException(error) {
  if (error?.name==='AbortError' || error?.faultOwner || !hostVerificationFailure(error)) return error;
  return hostFailure(error,error.code);
}
