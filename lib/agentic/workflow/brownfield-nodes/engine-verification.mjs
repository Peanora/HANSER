import { createProjectAdapter } from '../../../runtime/project-adapter.mjs';
import { isLocalUnityId, localUnityServer } from '../../../runtime/unity-bootstrap.mjs';
import { editorForProject, supportsUnitySession, withUnityCandidate } from '../../../runtime/unity-candidate.mjs';
import { projectVerificationCacheRoot } from '../../../runtime/unity-probe-cache.mjs';
import { digestText } from '../../context.mjs';
import { localUnrealId, localUnrealServer } from '../../../runtime/unreal-adapter.mjs';
import { collectRuntimePerfReport, collectVisualQaEvidence, evaluateApiTestVisualGate } from '../visual-qa-loop.mjs';

export function resolvePreflightMcpServer(mcpStore, serverId, repoPath = '') {
  if (isLocalUnityId(serverId)) return { ...localUnityServer(), id: serverId };
  if (serverId === localUnrealId) return localUnrealServer(repoPath);
  if (!mcpStore || !serverId) return null;
  if (typeof mcpStore.resolveServer === 'function') {
    try {
      return mcpStore.resolveServer(serverId);
    } catch {
      return null;
    }
  }
  if (typeof mcpStore.resolve === 'function') return mcpStore.resolve(serverId);
  if (typeof mcpStore.get === 'function') return mcpStore.get(serverId);
  return null;
}

export function managedUnity(ctx, server, verifiers) {
  return process.platform === 'win32' && supportsUnitySession(server, verifiers, ctx.graph.targetRepoPath);
}

export function classifyUnityCandidateError(error) {
  const msg = String(error?.message || error || '');
  if (/Unity 验收期间文件已变化，证据无效。/u.test(msg)) {
    return Error(
      'Unity 隔离验收未完成。' +
        msg +
        '（常见根因：候选工程内 [InitializeOnLoad] 编辑器脚本在加载阶段写入或标脏了受跟踪项目文件，请改为仅在构建回调 IPreprocessBuildWithReport 中写盘，启动加载时保持只读。）',
    );
  }
  return Object.assign(Error('Unity 隔离验收未完成。' + msg), { code: 'mcp_host_unavailable', faultOwner:'host' });
}

// Bound to a live host-issued full-suite stamp. A restart, recheck, changed
// checkout, verifier, editor or external asset must collect fresh evidence.
const hostChecks = new WeakMap();

function reusableHostScope(ctx, server) {
  const {verificationTelemetry, testResult:test, headCommitSha} = ctx.state.brownfield;
  return verificationTelemetry?.verificationReused === true && test?.ok && test.fullUnity
    && test.commitSha === headCommitSha && test.executionId === test.trustedFullUnityVerify?.executionId
    && !ctx.forceFreshRun && !ctx.run.forceFreshRun && ctx.startFromNodeId !== 'api_test'
    && !ctx.state.pendingRecovery && isLocalUnityId(server.id);
}

function completeHostReceipt(proof, commit, verifiers) {
  return proof.ok && proof.candidateCommit === commit && proof.executed === verifiers.length
    && proof.results?.length === proof.executed && proof.results.every((result,i)=> result.ok && result.tool===verifiers[i].tool);
}

function reuseHostReceipt(ctx, stamp, prior) {
  hostChecks.set(stamp,prior);
  ctx.tracer?.log?.('api_test','info','unity_host_reused','复用同一候选与同次验证的独立 Unity 宿主结果。');
  return {...structuredClone(prior.proof),reused:true,materializeMs:0,cacheRestoreMs:0,mcpUnityBootMs:0,mcpVerifyMs:0,
    unityCache:{seeded:false,saved:false,saveMs:0,skipSaveReason:'host_proof_reused'}};
}

export async function verifyUnityHostOnce(ctx, workspace, server, manifest, execute) {
  const { testResult:test, headCommitSha:commit } = ctx.state.brownfield;
  const stamp = test?.trustedFullUnityVerify;
  if (!stamp || typeof stamp !== 'object') return execute();
  const prior = hostChecks.get(stamp);
  hostChecks.delete(stamp);
  if (!reusableHostScope(ctx,server)) return execute();
  const cacheRoot = await projectVerificationCacheRoot(workspace).catch(() => null);
  if (!cacheRoot) return execute();
  const editor = await editorForProject(workspace);
  const key = digestText(JSON.stringify([ctx.run.id, workspace, commit, test.treeSha, test.fixtureManifestSha256,
    server.command, server.args, manifest.mcpVerifiers, editor, cacheRoot]));
  const signal = ctx.ac?.signal;
  signal?.throwIfAborted();
  if (prior?.key === key && prior.run === ctx.run) return reuseHostReceipt(ctx,stamp,prior);
  const proof = await execute(cacheRoot, test.unityCache?.saved ? test.unityCache.cacheKey : null);
  signal?.throwIfAborted();
  if (completeHostReceipt(proof,commit,manifest.mcpVerifiers)) {
    hostChecks.set(stamp, {key,run:ctx.run,proof:structuredClone(proof)});
  }
  return proof;
}

async function verifyCandidateHost(ctx, worktreePath, manifest) {
  const server = resolvePreflightMcpServer(ctx.mcpStore, manifest.mcpVerifiers[0].serverId, worktreePath);
  const signal = ctx.ac?.signal;
  const verify = (workspace, bound) =>
    createProjectAdapter({
      workspace,
      manifest,
      mcpStore: bound
        ? { resolveServer: id => (id === bound.id ? bound : null) }
        : { resolveServer: id => resolvePreflightMcpServer(ctx.mcpStore, id, workspace) },
    }).verifyMcp({ signal });
  if (!managedUnity(ctx, server, manifest.mcpVerifiers)) return verify(worktreePath);
  try {
    return await verifyUnityHostOnce(ctx, worktreePath, server, manifest, (cacheRoot, verifiedCacheKey) => withUnityCandidate({
      server,
      cacheRoot,
      verifiedCacheKey,
      signal,
      repoPath: worktreePath,
      cacheRepoPath: ctx.graph?.targetRepoPath,
      verify,
      commit: ctx.state.brownfield.headCommitSha,
      log: message => ctx.tracer.log('api_test', 'info', 'unity_candidate', message),
    }));
  } catch (error) {
    signal?.throwIfAborted();
    throw classifyUnityCandidateError(error);
  }
}

async function runOptionalBrownfieldMcpVerifiers(ctx, worktreePath) {
  const manifest = ctx.state.onboarding?.manifest || null;
  if (!manifest?.mcpVerifiers?.length || (!ctx.mcpStore && !ctx.state.unityBootstrap && !ctx.state.unrealBootstrap))
    return '';
  const mcpRes = await verifyCandidateHost(ctx, worktreePath, manifest);
  ctx.state.mcpVerification = mcpRes;
  ctx.run.mcpVerification = mcpRes;
  if (!mcpRes.ok) {
    const detail = mcpRes.results
      .filter(r => !r.ok)
      .map(r => `${r.id}: ${r.summary}`)
      .join('；');
    ctx.tracer.finishNode('api_test', { status: 'failed', summary: `MCP 外部宿主验收失败：${detail}` });
    throw new Error(`MCP 外部宿主验收失败：${detail}`);
  }
  return ` MCP 外部宿主验收通过（${mcpRes.passedCount}/${mcpRes.executed}）。`;
}

async function checkApiVisuals({ state, tracer }, bf, worktreePath) {
  const perfReport = await collectRuntimePerfReport(worktreePath).catch(() => null);
  const evidence = state.visualBaseline
    ? await collectVisualQaEvidence(worktreePath, { baseline: state.visualBaseline.files })
    : null;
  if (!evidence?.screenshots.length && !perfReport) return;
  const gate = evaluateApiTestVisualGate(evidence, { perfReport, polishConfig: state.onboarding?.manifest?.visualPolish });
  state.visualQa = { ...evidence?.manifest, blockingIssues: gate.blockingIssues, candidateCommit: bf.headCommitSha };
  bf.visualGateStatus = gate.ok ? 'passed' : 'blocked';
  if (gate.ok) return;
  bf.ok = false;
  tracer.registerArtifact({
    nodeId: 'api_test',
    stageId: 'visual_qa',
    name: 'api-test-visual-qa.json',
    title: '视觉验收失败',
    kind: 'json',
    content: JSON.stringify(state.visualQa, null, 2),
  });
  const summary = '视觉验收失败：' + gate.blockingIssues.join('；');
  tracer.finishNode('api_test', { status: 'failed', summary });
  throw Error(summary);
}

export function mcpTimings(mcp, elapsed) {
  return {
    materializeMs: mcp?.materializeMs ?? 0,
    mcpCacheRestoreMs: mcp?.cacheRestoreMs ?? 0,
    mcpUnityBootMs: mcp?.mcpUnityBootMs ?? 0,
    mcpVerifyMs: mcp?.mcpVerifyMs ?? elapsed,
    ...(mcp?.unityCache && {mcpCacheSaveMs:mcp.unityCache.saveMs ?? 0, mcpHostReused:mcp.reused === true}),
  };
}

export async function verifyMcpAndVisuals(ctx, bf, worktreePath) {
  const { state } = ctx;
  const start = Date.now();
  let summary;
  try {
    summary = await runOptionalBrownfieldMcpVerifiers(ctx, worktreePath);
  } finally {
    Object.assign(bf.verificationTelemetry, mcpTimings(state.mcpVerification, Date.now() - start));
  }
  const visualStart = Date.now();
  try {
    await checkApiVisuals(ctx, bf, worktreePath);
  } finally {
    bf.verificationTelemetry.visualGateMs = Date.now() - visualStart;
  }
  return summary;
}
