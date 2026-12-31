import { createDefaultWorkflowGraphDraft } from '../../core/contracts.mjs';
import { hashWorkflowGraph, normalizeWorkflowGraphDraft } from '../workflow-validator.mjs';

export function draftForRepository(engine, projectId) {
  if (engine.store.getWorkflowDraft?.(projectId)) return engine.getOrInitDraft(projectId);
  return { ...createDefaultWorkflowGraphDraft({ projectId, executionMode: 'brownfield' }), continuousRework: true };
}

// Older direct launches overlaid the repository coordinates on the default
// greenfield graph. Only recognize that exact shape, never a saved workflow.
export function repositoryDefaultsForRetry(store, run) {
  const graph = run?.workflowGraph;
  if (run?.executionMode !== 'brownfield' || !graph || run.workflowVersionId ||
      graph.baseVersionTag || store.getWorkflowDraft?.(run.projectId)) return null;
  const { projectId, targetRepoPath, sourceCommit } = graph;
  const requirePrdApproval = graph.nodes.find(n => n.id === 'meeting')?.requireHumanApproval;
  const coordinates = { projectId, executionMode: 'brownfield', targetRepoPath, sourceCommit };
  const generated = normalizeWorkflowGraphDraft({
    ...createDefaultWorkflowGraphDraft({ projectId, requirePrdApproval }),
    ...coordinates,
    ...(graph.continuousRework === true ? { continuousRework: true } : {}),
  });
  if (hashWorkflowGraph(generated) !== hashWorkflowGraph(graph)) {
    // Runs created before the default budgets became unlimited persisted the
    // old 3/1..3 retry values. Treat that exact repository-default shape as a
    // legacy default migration, while leaving any other custom graph alone.
    const legacyDefault = normalizeWorkflowGraphDraft({
      ...graph,
      maxReworkRounds: Infinity,
      nodes: (graph.nodes || []).map(node => ({ ...node, maxRetries: Infinity })),
    });
    if (hashWorkflowGraph(generated) !== hashWorkflowGraph(legacyDefault)) return null;
  }
  return normalizeWorkflowGraphDraft(createDefaultWorkflowGraphDraft({ ...coordinates, requirePrdApproval }));
}

// Migrate only legacy implicit retry fields on an already-running direct
// launch. Keep its repository-specific nodes, disabled stages and ownership.
// Callers must opt in because a custom saved graph may intentionally use 3.
// eslint-disable-next-line complexity
export function migrateLegacyDefaultBudgets(store, run) {
  const graph = run?.workflowGraph;
  if (run?.executionMode !== 'brownfield' || !graph || run.workflowVersionId ||
      run.workflowVersionTag !== 'draft' || run.dispatchPolicy !== 'supervisor-v1' ||
      graph.continuousRework !== true || run.maxAutoReworkRounds != null || run.repairLimits ||
      graph.baseVersionTag || store.getWorkflowDraft?.(run.projectId)) return graph;
  const legacyRoundDefault = graph.maxReworkRounds === 3;
  const legacyNodeDefaults = Array.isArray(graph.nodes) && graph.nodes.length > 0
    && graph.nodes.every(node => [1, 2, 3].includes(node.maxRetries));
  if (!legacyRoundDefault && !legacyNodeDefaults) return graph;
  return {
    ...graph,
    ...(legacyRoundDefault ? { maxReworkRounds: Infinity } : {}),
    ...(legacyNodeDefaults ? { nodes: graph.nodes.map(node => ({ ...node, maxRetries: Infinity })) } : {}),
  };
}
