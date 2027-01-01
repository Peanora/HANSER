import { isAllowedBinaryAssetPath } from '../runtime/binary-assets.mjs';
import { mountExternalAssets, resolveEffectiveExternalAssets } from '../runtime/external-asset-pool.mjs';
import { createCheckpoint, inspectLocalGitRepo, provisionWorktree } from '../runtime/git-worktree.mjs';
import { prepareCodingCheckpoint } from './brownfield/unity-metadata.mjs';
import { readProjectManifest } from '../runtime/project-manifest.mjs';
import { buildBrownfieldMessages, isUnityCoding } from './brownfield/messages.mjs';
import { nativeTaskIdentity, runNativeBrownfield } from './brownfield/native.mjs';
import { runBrownfieldToolLoop } from './brownfield/tools.mjs';
import { runRepoVerifyCommand } from './brownfield/verification.mjs';
import { summarizeReceipts } from './llm.mjs';
import { guardIntegration } from './workflow/baseline-guard.mjs';
import { workerWriteScope } from './workflow/unity-write-scope.mjs';

export { isPathAllowed, grepWorktreeFiles } from './brownfield/files.mjs';
export { isTrustedFullUnityEvidence } from './brownfield/verification.mjs';
export { extractFailedUnityTests } from './brownfield/unity-precheck.mjs';
export { runRepoVerifyCommand, runNativeBrownfield };
export { compactBrownfieldMessages, stripPriorityFeedbackSections, buildWorkerRequirements } from './brownfield/messages.mjs';
export { shouldSkipZeroDiffRetry } from './brownfield/native.mjs';

function buildSyntheticSkippedTestResult(resolvedVerify, headCommitSha) {
  return {
    ok: false,
    skipped: true,
    actualExecuted: false,
    exitCode: null,
    command: resolvedVerify,
    durationMs: 0,
    stdout: '',
    stderr: 'skipFinalVerify 已启用，待集成后执行权威仓库测试。',
    commitSha: headCommitSha,
    executedAt: new Date().toISOString(),
  };
}

async function finalizeBrownfieldStep({ worktree, priorFailureText, skipFailedFirstCheck, runId, resolvedVerify, verifyCommand, skipFinalVerify, toolState, inspection, receipts, tracer, signal }) {
  const initial = await createCheckpoint({
    worktreePath: worktree.worktreePath,
    runId,
    nodeId: 'coding',
    message: `feat(brownfield): incremental update for ${runId}`,
    requireChanges:toolState.requireChanges,
    paths: toolState.filesModified.size ? [...toolState.filesModified] : null,
  });
  const {diff,checkpoint}=await prepareCodingCheckpoint({
    worktree,checkpoint:initial,inspection,options:{runId,resolvedVerify,tracer,signal,skipFinalVerify},
    policy:toolState.metadataPolicy,writePaths:toolState.allowedWritePaths,protectedPaths:toolState.protectedPaths,
  });
  for (const file of checkpoint.unityMetadata?.paths || []) toolState.filesModified.add(file);
  const testResult = skipFinalVerify
    ? (toolState.lastTestResult || buildSyntheticSkippedTestResult(resolvedVerify, diff.headCommitSha))
    : await runRepoVerifyCommand(worktree.worktreePath, resolvedVerify, {
      baseCommitSha: worktree.baseCommitSha,
      runSource: 'coding', repoPath:inspection.repoPath, tracer, priorFailureText, skipFailedFirstCheck,
      signal,
    });

  tracer?.registerArtifact({
    nodeId: 'coding',
    name: 'brownfield-diff.patch',
    title: '存量仓库增量修改 Git Diff 补丁',
    stageId: 'export',
    kind: 'code',
    content: diff.patch || '# No diff generated\n',
  });

  return {
    ok: Boolean(testResult.ok),
    summary: toolState.finishedSummary || `Worktree 增量修改完成（${diff.changedFiles.length} 个文件变更）`,
    inspection,
    worktreePath: worktree.worktreePath,
    branchName: worktree.branchName,
    baseCommitSha: worktree.baseCommitSha,
    headCommitSha: diff.headCommitSha,
    verifyCommand: resolvedVerify || null,
    verifyCommandOverride: verifyCommand ? String(verifyCommand).trim() : null,
    checkpoint,
    diff,
    testResult,
    filesModified: [...toolState.filesModified],
    receipts,
    usage: summarizeReceipts(receipts),
  };
}

async function prepareBrownfieldWorktree({ repoPath, sourceCommit, worktreesRoot, runId, existingWorktree, verifyCommand, tracer }) {
  const inspection = await inspectLocalGitRepo({ repoPath, expectedCommit: sourceCommit || undefined });
  const resolvedVerify = verifyCommand || inspection.testCommands[0]?.command || '';
  tracer?.log(
    'coding',
    'info',
    'brownfield_inspect',
    `已盘点目标 Git 仓库（${inspection.techStack}）：分支 ${inspection.defaultBranch} · 基线提交 ${inspection.sourceCommit.slice(0, 10)} · 共 ${inspection.existingPaths.length} 个跟踪文件。`,
  );
  const worktree = existingWorktree || await provisionWorktree({
    repoPath: inspection.repoPath,
    worktreesRoot,
    runId,
    baseCommit: inspection.sourceCommit,
  });
  const manifest = await readProjectManifest(inspection.repoPath);
  const engine = inspection.existingPaths.some(file => /\.uproject$/iu.test(file))
    ? 'unreal'
    : inspection.existingPaths.includes('project.godot')
      ? 'godot'
      : inspection.techStack;
  const repositoryProfile = { engine };
  const mounts = await resolveEffectiveExternalAssets({ manifest, repositoryProfile });
  await mountExternalAssets(worktree.worktreePath, mounts);
  tracer?.log(
    'coding',
    'success',
    'worktree_ready',
    `已拉出隔离 Git Worktree：分支 ${worktree.branchName}（宿主仓库主分支零污染）。`,
    worktree.worktreePath,
  );
  return { inspection, resolvedVerify, worktree };
}

function nativeWorkerCard(llm,skipFinalVerify,taskPlan) {
  return llm.nativeAgent && skipFinalVerify && taskPlan?.tasks?.length===1 ? taskPlan.tasks[0] : null;
}

/**
 * Incremental development engine for an existing local Git repository (Contract C.2).
 * Runs inside an isolated Git Worktree so the host repository's working tree and
 * current branch remain completely untouched.
 * @param {any} [rawOptions]
 */
export function shouldAllowBinaryAssetsForStep(rawOptions = {}) {
  if (rawOptions?.allowBinaryAssets !== undefined) return Boolean(rawOptions.allowBinaryAssets);
  return Array.isArray(rawOptions?.allowedWritePaths)
    && rawOptions.allowedWritePaths.some(p => isAllowedBinaryAssetPath(p));
}

function normalizeDeliveryStepOptions(rawOptions) {
  return {
    sourceCommit: null, spec: null, taskPlan: null, verifyCommand: null,
    maxTurns: Infinity, allowedWritePaths: null,
    existingWorktree: null, skipFinalVerify: false, tracer: null,
    ...(rawOptions || {}),
    allowBinaryAssets: shouldAllowBinaryAssetsForStep(rawOptions),
  };
}

function exactWriteScope(scopeInventory,inspection,taskPlan,allowedWritePaths) {
  const task = taskPlan?.tasks?.[0];
  return workerWriteScope(scopeInventory || inspection,task,allowedWritePaths) ?? (task?.exactWrites===true);
}

function isRepairWorker(options, plan) {
  return options.isRepairPass === true || plan?.tasks?.some(task => task.repairCard === true) === true;
}

function resolveSessionScope(rawOptions, taskPlan, runId) {
  if (rawOptions.sessionScope) return rawOptions.sessionScope;
  const task = taskPlan?.tasks?.length === 1 ? taskPlan.tasks[0] : null;
  return task?.repairCard ? `${runId}:${task.id}` : null;
}

export async function runBrownfieldDeliveryStep(rawOptions = {}) {
  const {
    llm, repoPath, requirements, worktreesRoot, runId, signal,
    sourceCommit, spec, taskPlan, verifyCommand,
    maxTurns, allowedWritePaths, allowBinaryAssets, scopeInventory,
    existingWorktree, skipFinalVerify, tracer,
  } = normalizeDeliveryStepOptions(rawOptions);
  const { inspection, resolvedVerify, worktree } = await prepareBrownfieldWorktree({
    repoPath,
    sourceCommit,
    worktreesRoot,
    runId,
    existingWorktree,
    verifyCommand,
    tracer,
  });

  const receipts = [];
  const toolState = {
    repoPath: inspection.repoPath,
    worktreePath: worktree.worktreePath,
    baseCommitSha: worktree.baseCommitSha,
    resolvedVerify,
    allowedWritePaths,
    protectedPaths: rawOptions.protectedPaths || null,
    metadataPolicy:rawOptions.metadataPolicy,
    allowBinaryAssets,
    filesModified: new Set(),
    tracer,
    lastTestResult: null,
    exactWrites:exactWriteScope(scopeInventory,inspection,taskPlan,allowedWritePaths),
    hostVerification: skipFinalVerify,
    unityProject: isUnityCoding(inspection, resolvedVerify),
    minimalPrototype: rawOptions.minimalPrototype === true,
    repairCard: isRepairWorker(rawOptions, taskPlan),
    sessionScope: resolveSessionScope(rawOptions, taskPlan, runId),
    requireChanges:!skipFinalVerify && taskPlan?.tasks?.[0]?.repairCard===true,
    allowUnchanged: skipFinalVerify && rawOptions.isRepairPass === true,
    signal,
    finishedSummary: '',
  };
  const worker=nativeWorkerCard(llm,skipFinalVerify,taskPlan);
  const messages = buildBrownfieldMessages({ requirements, inspection, worktree, resolvedVerify, allowedWritePaths, spec, taskPlan, worker });
  appendUnityScope(messages,toolState,taskPlan);
  if (llm.nativeAgent) {
    const { taskId, owner } = nativeTaskIdentity(taskPlan);
    await runNativeBrownfield({ llm, messages, signal, tracer, receipts, toolState, taskId, owner });
  } else {
    await runBrownfieldToolLoop({ llm, messages, maxTurns, signal, tracer, receipts, toolState });
  }
  if (skipFinalVerify && !toolState.filesModified.size && /^HANSER_SPLIT\s/u.test(toolState.finishedSummary)) {
    throw Object.assign(Error(toolState.finishedSummary.slice(0,900)), { code:'hanser_split' });
  }
  if (!worker) await guardIntegration(worktree,rawOptions.protectedPaths,tracer);
  return finalizeBrownfieldStep({ worktree, priorFailureText:rawOptions?.priorFailureText,
    skipFailedFirstCheck:rawOptions?.skipFailedFirstCheck,runId, resolvedVerify, verifyCommand, skipFinalVerify,
    toolState, inspection, receipts, tracer, signal });
}

function appendUnityScope(messages,toolState,taskPlan) {
  if (typeof toolState.exactWrites === 'object') {
    const scope = toolState.exactWrites;
    const companions = [...scope.exactMetaAllowlist,...scope.dirMetaAllowlist];
    messages.push({role:'user',content:'新建 Unity 资源可同步创建配套 .meta，已有 .meta 仅允许显式授权。分配给本任务的配套路径 '+JSON.stringify(companions)+'。不得创建其他任务负责的 '+JSON.stringify(taskPlan?.tasks?.[0]?.excludedMetaPaths || [])});
  }
}
