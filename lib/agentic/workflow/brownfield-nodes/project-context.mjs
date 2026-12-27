import { onboardProject } from '../../../runtime/project-onboarder.mjs';
import { assessAutoMilestonePolicy } from '../auto-milestone.mjs';
import { freezeAndVerifyPublicContract } from '../contract-freeze.mjs';
import { resolveRuntimeProofPolicy } from '../runtime-proof.mjs';
import { assessTaskDifficulty } from '../task-difficulty.mjs';
import { selectInitialTopology } from '../topology-router.mjs';
import { pinnedPaths } from './requirements-context.mjs';

function canUseDifficultyLlm(ctx) {
  const { run, state } = ctx;
  if (state.repositoryProfile?.minimalPrototype) return false;
  if (!run?.id || state.directorDirectTask) return false;
  const model = String(run.modelSelection?.model || '')
    .trim()
    .toLowerCase();
  return Boolean(model) && !/^(?:stub|fixture|fake|mock|local-test)\b/u.test(model);
}

export async function ensureDifficulty(ctx, role = 'spec') {
  const { state, run, requirements, tracer, ac, receipts } = ctx;
  const input = { requirements, repositoryProfile: state.repositoryProfile, spec: state.spec };
  if (!state.taskDifficulty) {
    const llm = canUseDifficultyLlm(ctx) ? ctx.resolveLlm(role, pinnedPaths(ctx)) : null;
    state.taskDifficulty = await assessTaskDifficulty({
      ...input,
      llm,
      signal: ac?.signal,
      tracer,
      onReceipt: receipt => receipts.push(receipt),
    });
  }
  run.taskDifficulty = state.taskDifficulty;
  state.autoMilestone = assessAutoMilestonePolicy({ ...input, taskDifficulty: state.taskDifficulty });
}

async function enforceBrownfieldContractFreeze(ctx, manifest) {
  const { state, run, graph } = ctx;
  const contractFiles = Array.isArray(manifest?.contractFiles) ? manifest.contractFiles : [];
  if (!contractFiles.length || !graph?.targetRepoPath || state.contractFreeze?.frozen) return contractFiles.length > 0;
  const freezeRes = await freezeAndVerifyPublicContract({
    workspace: graph.targetRepoPath,
    contractFiles,
    checkCommands: Array.isArray(manifest?.contractChecks) ? manifest.contractChecks : [],
    signal: ctx.ac?.signal,
  });
  state.contractFreeze = freezeRes;
  run.contractFreeze = freezeRes;
  if (!freezeRes.frozen) {
    throw new Error(`公共契约冻结校验未通过，阻止编码/并行展开：${freezeRes.blockers.join('；')}`);
  }
  return true;
}

function computeBrownfieldTopology(graph, manifest, state, tasks, hasSharedContracts) {
  return selectInitialTopology({
    tasks,
    coupledBugFix: graph?.workflowPreset === 'single_dev_mvp',
    hasSharedContracts,
    contractsFrozen: Boolean(state.contractFreeze?.frozen),
    isUnfamiliarRepo: Boolean(graph?.targetRepoPath && !manifest),
    maxDevelopers: Number(graph?.maxDevelopers || 3),
  });
}

export async function ensureBrownfieldOnboardingAndTopology(ctx, tasks = []) {
  const { state, run, graph } = ctx;
  if (!state.onboarding && graph?.targetRepoPath) {
    state.onboarding = await onboardProject(graph.targetRepoPath, { dryRun: false }).catch(() => null);
    run.projectManifest = state.onboarding?.manifest || null;
  }
  const manifest = state.onboarding?.manifest || run.projectManifest || null;
  state.runtimeProofPolicy ??= resolveRuntimeProofPolicy({ manifest, spec: state.spec });
  const hasSharedContracts = await enforceBrownfieldContractFreeze(ctx, manifest);
  if (!state.topologyDecision || (tasks.length > 0 && state.topologyDecision.action !== 'add_readonly_diagnostician')) {
    state.topologyDecision = computeBrownfieldTopology(graph, manifest, state, tasks, hasSharedContracts);
    run.topologyDecision = state.topologyDecision;
  }
}
