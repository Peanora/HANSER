import { useEffect, useRef, useState } from 'react';
import { useRunContext } from '../studio/RunContext';
import { studioApi } from '../studio/api';
import { desktop, reason, labels } from './bridge';
import type { useAssistant } from './assistant/session';
import type { Development } from './useDevelopment';
import type { DesktopLayout } from './useDesktopLayout';
import type { ChatDraft } from './useChatDraft';

export function useInboxCount() {
  const { project, currentRun: run, activeRunStatus: status } = useRunContext();
  const pid = project?.id;
  const [inboxCount, setInboxCount] = useState(0);

  useEffect(() => {
    let live = true;
    const pollInbox = () => {
      void studioApi
        .getWorkbenchInbox()
        .then((res) => {
          if (live) setInboxCount(res.counts.total);
        })
        .catch(() => {});
    };
    pollInbox();
    const timer = window.setInterval(pollInbox, 20_000);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [pid, run?.updatedAt, status]);
  return inboxCount;
}

export function useDesktopEvents({
  agent,
  composer,
  development,
  layout,
  refresh,
  busy,
  setError,
}: {
  agent: ReturnType<typeof useAssistant>;
  composer: ChatDraft;
  development: Development;
  layout: DesktopLayout;
  refresh: () => Promise<void>;
  busy: boolean;
  setError: (error: string) => void;
}) {
  const ctx = useRunContext();
  const { project, projects, currentRun: run, activeRunStatus: status } = ctx;
  const pid = project?.id;
  const { surface } = layout;
  const { draft, uploads, bottom, following } = composer;
  const { asking, setStream } = development;
  const [exit, setExit] = useState(false);

  const prev = useRef({ id: run?.id, status });

  useEffect(() =>
    window.hanser.listen((ev) => {
      if (ev.delta && ev.projectId === pid) setStream((s) => s + ev.delta);
      if (ev.refresh) void refresh().catch((e) => setError(reason(e)));
      if (ev.closing) {
        if (
          ev.cliActive ||
          ctx.isRunActive ||
          asking ||
          busy ||
          draft.trim() ||
          uploads.length ||
          agent.running ||
          projects.some((p) => p.id !== pid && p.latestRunStatus === 'running')
        )
          setExit(true);
        else void window.hanser.close();
      }
    }),
  );

  useEffect(() => {
    const last = prev.current;
    if (
      run &&
      last.id === run.id &&
      last.status !== status &&
      ['completed', 'failed', 'paused', 'awaiting_human', 'awaiting_prd_approval'].includes(status)
    ) {
      void desktop('notify', { text: project?.name + ' · ' + (labels[status] || status) });
    }
    prev.current = { id: run?.id, status };
  }, [run?.id, status, project?.name]);

  useEffect(() => {
    const transcript = bottom.current?.closest('.transcript');
    if (!transcript) return;
    const follow = () => {
      if (following.current) transcript.scrollTop = transcript.scrollHeight;
    };
    follow();
    const observer = new ResizeObserver(follow);
    observer.observe(transcript.firstElementChild!);
    observer.observe(transcript);
    return () => observer.disconnect();
  }, [pid, run?.id, surface]);

  return { exit, setExit };
}
