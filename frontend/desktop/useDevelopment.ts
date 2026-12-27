import { useEffect, useRef, useState } from 'react';
import { useRunContext } from '../studio/RunContext';
import { studioApi } from '../studio/api';
import { desktop, reason, type Message } from './bridge';
import { type Intent, type Request } from './Actions';
import type { useAssistant, AgentTurn } from './assistant/session';
import { startDevelopment } from './startDevelopment';
import type { DesktopLayout } from './useDesktopLayout';
import type { DesktopModels } from './useDesktopModels';
import type { ChatDraft } from './useChatDraft';

type DevelopmentOptions = {
  agent: ReturnType<typeof useAssistant>;
  layout: DesktopLayout;
  models: DesktopModels;
  composer: ChatDraft;
  dir?: string;
  setError: (error: string) => void;
};

export function useDevelopment({ agent, layout, models, composer, dir, setError }: DevelopmentOptions) {
  const ctx = useRunContext();
  const { project, currentRun: run, automatic: ad, activeRunStatus: status } = ctx;
  const pid = project?.id;
  const { showPane, setFocus } = layout;
  const { modelSelection, proposalSelection, loadContext } = models;
  const { following, setDraft } = composer;
  const [preparingUnity, setPreparingUnity] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [stream, setStream] = useState('');
  const [asking, setAsking] = useState(false);
  const [askStartedAt, setAskStartedAt] = useState('');
  const [request, setRequest] = useState<Request>();
  const [pending, setPending] = useState('');
  const directChatTurns = useRef(new Set<string>());
  const autoLaunchedTurns = useRef(new Set<string>());
  const thread = { projectId: pid, runId: run?.id };

  async function note(text: string, system = false, runId = run?.id) {
    const row = await desktop<Message>('note', { projectId: pid, runId, text, system });
    setMessages((prev) => [...prev, row]);
  }

  function open(action: Intent, text = '', proposal?: AgentTurn) {
    if (!pid) return;
    const latestMap = new Map(proposal?.routes?.map((row) => [row.id, row] as const) ?? []);
    setError('');
    following.current = true;
    setRequest({
      action,
      projectId: pid,
      runId: run?.id,
      status,
      text,
      proposalId: proposal?.id,
      engineeringNode: proposal?.workflow?.nodeId,
      priorEngineering: Boolean(proposal?.developments?.length),
      independent: [...latestMap.values()]
        .filter(
          (row) =>
            row.kind !== 'development' &&
            ['queued', 'blocked'].includes(row.status) &&
            row.after.every((id) => latestMap.get(id)?.status === 'passed'),
        )
        .map(({ id, goal }) => ({ id, goal })),
      template: proposal?.proposal?.template,
      workflow: Boolean(proposal?.workflow),
      recommendedVersionId: proposal?.workflow?.recommended?.id,
      strategy: proposal?.workflow?.strategy,
      challenge:
        status === 'awaiting_prd_approval'
          ? ((ad?.prdApproval ?? run?.prdApproval)?.challengeId ?? undefined)
          : run?.pendingGateChallenge?.challengeId,
      revision: project?.sourceVersion?.revision ?? project?.currentSourceRevision,
    });
  }

  async function launchDevelopmentDirect(turn: AgentTurn) {
    if (!pid || !project || !turn.proposal || turn.proposal.runId) return;
    const { run: created } = await startDevelopment(studioApi, desktop, {
      mode: 'direct',
      projectId: pid,
      setProject: ctx.setProject,
      dir,
      text: turn.proposal.request.trim(),
      proposalId: turn.id,
      priorEngineering: Boolean(turn.developments?.length),
      workflow: Boolean(turn.workflow),
      nodeId: turn.workflow?.nodeId,
      modelSelection: proposalSelection ?? { targetId: 'spec' },
      template: turn.proposal.template ?? 'standard',
      setPreparingUnity,
    });
    await ctx.loadProject(pid, created.id);
    try {
      agent.merge(
        await desktop<AgentTurn>('assistant', { verb: 'link', projectId: pid, id: turn.id, runId: created.id }),
      );
    } catch (e) {
      setError('开发流程已启动，关联记录失败。' + reason(e));
    }
    ctx.setProjects((await studioApi.listProjects()).projects);
    showPane('flow');
  }

  async function prepareDevelopment(turn: AgentTurn) {
    if (!pid || !project || !turn.proposal) return;
    if (turn.proposal.runId) {
      await ctx.loadProject(pid, turn.proposal.runId);
      await agent.refresh();
      setFocus(turn.workflow?.report?.phase || '');
      showPane('flow');
      return;
    }
    const text = turn.proposal.request;
    if (turn.developments?.length && turn.workflow && turn.status === 'approval') {
      open('start', text, turn);
      return;
    }
    if (run) {
      const action = await desktop<Intent>('route', thread);
      if (action === 'inspect') throw Error('请先核对当前软件运行状态。');
      open(action, text, turn);
      return;
    }
    open('start', text, turn);
  }

  async function ask(text: string) {
    setRequest(undefined);
    setAskStartedAt(new Date().toISOString());
    setAsking(true);
    setStream('');
    setDraft('');
    setMessages((prev) => [
      ...prev,
      { text, id: 'pending', role: 'user', time: new Date().toISOString(), runId: run?.id },
    ]);
    try {
      await desktop('ask', {
        ...thread,
        text,
        confirmed: true,
        ...(modelSelection ? { selection: modelSelection } : {}),
      });
    } catch (e) {
      setDraft(text);
      throw e;
    } finally {
      setAsking(false);
      setStream('');
      setMessages(await desktop<Message[]>('history', thread));
      loadContext();
    }
  }

  async function done(text: string, id?: string) {
    if (!pid) return;
    if (request?.action !== 'pause') setPending('');
    await note(text, true, id);
    await ctx.loadProject(pid, id);
    if (request?.proposalId && id && request.action !== 'pause') {
      try {
        agent.merge(
          await desktop<AgentTurn>('assistant', { verb: 'link', projectId: pid, id: request.proposalId, runId: id }),
        );
      } catch (e) {
        setError('开发流程已提交，关联记录失败。' + reason(e));
      }
    }
    ctx.setProjects((await studioApi.listProjects()).projects);
    showPane('flow');
  }

  const visibleMessages = messages.filter((m) => !m.runId || m.runId === run?.id).filter((m) => m.role !== 'event');

  return {
    directChatTurns,
    autoLaunchedTurns,
    launchDevelopmentDirect,
    setMessages,
    preparingUnity,
    setPreparingUnity,
    pending,
    setPending,
    request,
    setRequest,
    messages,
    visibleMessages,
    stream,
    setStream,
    asking,
    askStartedAt,
    ask,
    done,
    open,
    prepareDevelopment,
  };
}

export type Development = ReturnType<typeof useDevelopment>;

export function useDevelopmentLifecycle({
  development,
  agent,
  busy,
  loading,
  dir,
  perform,
  setFocus,
  setError,
}: {
  development: Development;
  agent: ReturnType<typeof useAssistant>;
  busy: boolean;
  loading: boolean;
  dir?: string;
  perform: (task: () => Promise<unknown>) => Promise<void>;
  setFocus: DesktopLayout['setFocus'];
  setError: (error: string) => void;
}) {
  const { project, currentRun: run, activeRunStatus: status } = useRunContext();
  const pid = project?.id;
  const {
    setMessages,
    setPending,
    setStream,
    setRequest,
    request,
    directChatTurns,
    autoLaunchedTurns,
    launchDevelopmentDirect,
  } = development;

  useEffect(() => {
    let active = true;
    setMessages([]);
    setPending('');
    setStream('');
    setFocus('');
    setRequest(undefined);
    if (pid) {
      void desktop<Message[]>('history', { projectId: pid })
        .then((rows) => {
          if (!active) return;
          setMessages(rows);
          const last = rows.filter((m) => m.role === 'user').at(-1);
          if (last?.runId === run?.id && last?.text && rows.at(-1)?.text.startsWith('已提交暂停并保留意见'))
            setPending(last.text);
        })
        .catch((e) => setError(reason(e)));
    }
    return () => {
      active = false;
    };
  }, [pid]);

  useEffect(() => {
    const activeRunInFlight = Boolean(
      run && !['completed', 'failed', 'stopped', 'interrupted', 'interrupted_recoverable'].includes(status || ''),
    );
    if (!pid || !project || busy || loading || request || activeRunInFlight) return;
    const pendingProposal = agent.turns.find(
      (t) =>
        t.status === 'approval' &&
        t.proposal &&
        !t.proposal.runId &&
        !t.disconnected &&
        directChatTurns.current.has(t.id) &&
        !autoLaunchedTurns.current.has(t.id),
    );
    if (!pendingProposal) return;
    autoLaunchedTurns.current.add(pendingProposal.id);
    void perform(() => launchDevelopmentDirect(pendingProposal));
  }, [agent.turns, pid, project, busy, loading, request, run, status, dir]);
}
