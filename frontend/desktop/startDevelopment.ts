import { unityIntent } from '../../lib/runtime/unity-intent.mjs';
import type { studioApi } from '../studio/api';
import type { ProjectDetail, StagePolicy } from '../studio/types';
import type { desktop, ModelSelection } from './bridge';

type StartApi = Pick<typeof studioApi, 'getProject' | 'updateSource' | 'inspectGitRepo' | 'startRun'>;

type StartRequest = {
  projectId: string;
  setProject: (project: ProjectDetail) => void;
  dir?: string;
  text: string;
  priorEngineering?: boolean;
  workflow?: boolean;
  nodeId?: string;
  template: 'standard' | 'fast';
  modelSelection: ModelSelection;
} & (
  | { mode: 'direct'; proposalId: string; setPreparingUnity: (value: boolean) => void }
  | {
      mode: 'manual';
      proposalId?: string;
      useRepo: boolean;
      versionId?: string;
      approval: boolean;
      stagePolicy?: StagePolicy;
      independentIds?: string[];
      adaptive: boolean;
      fullMeeting: boolean;
    }
);

function sourceText(project: ProjectDetail) {
  return project.source?.content ?? project.source?.text ?? '';
}

function sourceVersion(project: ProjectDetail) {
  return {
    revision: project.sourceVersion?.revision ?? project.currentSourceRevision,
    generation: project.sourceVersion?.generation ?? project.sourceGeneration,
  };
}

function proposedText(project: ProjectDetail, options: StartRequest) {
  const current = sourceText(project);
  if (options.mode === 'manual' && !options.proposalId) return current;
  if (project.source?.filename === '会话.md' || options.priorEngineering) return options.text;
  return `${current}\n\n本次补充要求\n${options.text}`;
}

const normalize = (text: string) => text.trim().replaceAll('\r\n', '\n');

// Direct launch never inherits dialog settings. Only the dialog can pin a
// workflow, select independent tasks, or opt out of an attached repository.
function launchPolicy(options: StartRequest, hasRepo: boolean) {
  if (options.mode === 'direct') {
    const template = hasRepo ? 'standard' : options.template;
    return {
      template,
      adaptive: !hasRepo && template === 'standard',
      requirePrdApproval: false,
      ticketOptions: {},
      runOptions: {},
      preparation: {},
    };
  }
  const { template, versionId, approval, stagePolicy, independentIds, adaptive } = options;
  const pinned = versionId !== undefined;
  const stages = { stagePolicy, continueIndependent: !!independentIds, independentIds };
  return {
    template,
    adaptive,
    requirePrdApproval: pinned ? undefined : template === 'standard' && (approval || !!stagePolicy?.origin),
    ticketOptions: stages,
    runOptions: { ...stages, workflowVersionId: versionId },
    preparation:
      !pinned && !options.useRepo && template === 'standard'
        ? { preparationMode: options.fullMeeting ? ('deliberate' as const) : ('efficient' as const) }
        : {},
  };
}

export async function startDevelopment(api: StartApi, bridge: typeof desktop, options: StartRequest) {
  const { projectId, setProject, dir, modelSelection } = options;
  let project = (await api.getProject(projectId)).project;
  setProject(project);
  const proposed = proposedText(project, options);
  const hasProposal = options.mode === 'direct' || !!options.proposalId;
  if (hasProposal && proposed && normalize(proposed) !== normalize(sourceText(project))) {
    const { revision, generation } = sourceVersion(project);
    if (!revision || generation == null) throw Error('缺少会话版本，请刷新。');
    await api.updateSource(projectId, revision, generation, '需求.md', proposed);
    project = (await api.getProject(projectId)).project;
    setProject(project);
    if (normalize(sourceText(project)) !== normalize(proposed)) {
      throw Error('需求已变化，未启动开发。请刷新后核对。');
    }
  }

  // Repository initialization can write to disk. Keep it after source readback.
  const direct = options.mode === 'direct';
  const directVersion = direct ? sourceVersion(project) : undefined;
  if (direct) options.setPreparingUnity(Boolean(dir && unityIntent(proposed)));
  const repo =
    (direct || options.useRepo) && dir
      ? (await api.inspectGitRepo(dir, { autoInit: true, bootstrapRequest: proposed })).repo
      : null;
  if (direct) options.setPreparingUnity(false);
  const { revision, generation } = directVersion ?? sourceVersion(project);

  const policy = launchPolicy(options, !!repo);
  const repository = repo ? { targetRepoPath: repo.repoPath, sourceCommit: repo.sourceCommit } : {};
  const assistantTicket = options.workflow
    ? await bridge<{ turnId: string; ticket: string }>('assistant', {
        projectId,
        id: options.proposalId,
        verb: 'prepareDevelopment',
        folder: dir,
        revision,
        generation,
        mode: repo ? 'brownfield' : 'greenfield',
        nodeId: options.nodeId,
        ...policy.ticketOptions,
        adaptive: policy.adaptive,
        template: policy.template,
        ...(direct ? {} : { versionId: options.versionId }),
        modelSelection,
        requirePrdApproval: policy.requirePrdApproval,
        ...repository,
      })
    : undefined;
  return api.startRun(projectId, {
    expectedSourceRevision: revision,
    expectedSourceGeneration: generation,
    assistantTicket,
    ...policy.runOptions,
    modelUsageConfirmed: true,
    modelSelection,
    workflowTemplate: policy.template,
    ...policy.preparation,
    requirePrdApproval: policy.requirePrdApproval,
    ...(repo ? { executionMode: 'brownfield', ...repository } : {}),
  });
}
