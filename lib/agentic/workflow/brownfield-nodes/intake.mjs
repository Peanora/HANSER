import { existsSync } from 'node:fs';
import { probeMcpServer } from '../../../integrations/mcp-client.mjs';
import { readProjectManifest } from '../../../runtime/project-manifest.mjs';
import { isLocalUnityId } from '../../../runtime/unity-bootstrap.mjs';
import { editorForProject } from '../../../runtime/unity-candidate.mjs';
import { localUnrealId } from '../../../runtime/unreal-adapter.mjs';
import { prepareAssetCatalog } from './asset-catalog.mjs';
import { managedUnity, resolvePreflightMcpServer } from './engine-verification.mjs';

async function probeSinglePreflightMcpHost(ctx, serverId, verifiers) {
  const server = resolvePreflightMcpServer(ctx.mcpStore, serverId, ctx.graph?.targetRepoPath);
  if (!server || server.enabled === false) {
    return `${serverId}: 未配置或已停用`;
  }
  try {
    if (managedUnity(ctx, server, verifiers)) {
      if (!existsSync(server.command)) return serverId + ' 本地 Unity CLI 不存在';
      await editorForProject(ctx.graph.targetRepoPath);
      return null;
    }
    if (isLocalUnityId(serverId)) return '本地 Unity 仅支持 Windows 和只读状态检查。';
    await probeMcpServer(server, { signal: ctx.ac?.signal, timeoutMs: 12_000 });
    return null;
  } catch (error) {
    if (ctx.ac?.signal?.aborted) throw error;
    return `${serverId}: ${error?.message || 'MCP 外部宿主不可达'}`;
  }
}

function applyEngineBootstrapFlags(ctx, verifiers) {
  ctx.state.unityBootstrap = verifiers.some(v => isLocalUnityId(v.serverId));
  ctx.state.unrealBootstrap = verifiers.some(v => v.serverId === localUnrealId);
  const profile = ctx.state.repositoryProfile;
  if (!profile) return;
  if (ctx.state.unityBootstrap) {
    profile.engine = 'unity';
    profile.verificationCapabilities.managedUnity = true;
  } else if (ctx.state.unrealBootstrap) {
    profile.engine = 'unreal';
    profile.verificationCapabilities.managedUnreal = true;
    profile.verificationCapabilities.graphicsCapture = true;
  }
}

async function preflightBrownfieldMcpHosts(ctx) {
  const repoPath = ctx.graph?.targetRepoPath;
  if (!repoPath) return;
  const manifest = await readProjectManifest(repoPath).catch(() => null);
  const verifiers = Array.isArray(manifest?.mcpVerifiers) ? manifest.mcpVerifiers : [];
  applyEngineBootstrapFlags(ctx, verifiers);
  if (!verifiers.length || (!ctx.mcpStore && !ctx.state.unityBootstrap && !ctx.state.unrealBootstrap)) return;
  const serverIds = [...new Set(verifiers.map(v => v?.serverId).filter(Boolean))];
  const issues = [];
  for (const serverId of serverIds) {
    const issue = await probeSinglePreflightMcpHost(ctx, serverId, verifiers);
    if (issue) issues.push(issue);
  }
  if (!issues.length) return;
  const msg = `运行前预检拦截：目标仓库 .hanser/project.json 配置了 MCP 外部宿主验收，但当前不可用，已提前停止以避免空跑耗费额度。${issues.join('；')}。请检查宿主配置。本机 Unity 自动启动需要配置 Unity CLI 绝对路径、匹配版本编辑器和只读状态检查。`;
  ctx.tracer.finishNode('intake', { status: 'failed', summary: msg });
  throw Object.assign(new Error(msg), { code: 'mcp_host_unavailable' });
}

export async function execIntakeNode(ctx) {
  const { tracer, requirements, run } = ctx;
  await preflightBrownfieldMcpHosts(ctx);
  await prepareAssetCatalog(ctx);
  tracer.registerArtifact({
    nodeId: 'intake',
    name: 'requirements.md',
    title: '原始增量需求快照',
    stageId: 'intake',
    kind: 'markdown',
    content: requirements,
  });
  tracer.finishNode('intake', { summary: `已锁定增量需求与基线提交 ${String(run.baseCommitSha || '').slice(0, 10)}。` });
}
