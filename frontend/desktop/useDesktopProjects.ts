import { useState } from 'react';
import { useRunContext } from '../studio/RunContext';
import { studioApi } from '../studio/api';
import type { WorkbenchInboxItem } from '../studio/types';
import { desktop, reason, type Preferences } from './bridge';
import type { useAssistant } from './assistant/session';
import type { ChatDraft } from './useChatDraft';
import type { DesktopLayout } from './useDesktopLayout';
import type { DesktopModels } from './useDesktopModels';
import type { Development } from './useDevelopment';

type ProjectOptions = {
  agent: ReturnType<typeof useAssistant>;
  layout: DesktopLayout;
  models: DesktopModels;
  composer: ChatDraft;
  development: Development;
  prefs: Preferences;
  save: (value: Preferences) => void;
  busy: boolean;
  perform: (task: () => Promise<unknown>) => Promise<void>;
  setError: (message: string) => void;
};

export function useDesktopProjects({
  agent,
  layout,
  models,
  composer,
  development,
  prefs,
  save,
  busy,
  perform,
  setError,
}: ProjectOptions) {
  const ctx = useRunContext();
  const { project, currentRun: run, projects } = ctx;
  const pid = project?.id;
  const { setPending, setRequest } = development;
  const { input, following, sourceName, restoreDraft } = composer;
  const { setSurface, surface, closePane, showPane, setWide, right, pane } = layout;
  const { loadModels, loadContext } = models;
  const [template, setTemplate] = useState<'standard' | 'fast'>('standard');
  const thread = { projectId: pid, runId: run?.id };

  const pinned = prefs.pinned ?? [];
  const trashed = prefs.trashed ?? [];
  const deletedItems = projects.filter((p) => trashed.includes(p.id));
  const historyItems = projects
    .filter((p) => !trashed.includes(p.id))
    .sort(
      (a, b) =>
        Number(pinned.includes(b.id)) - Number(pinned.includes(a.id)) ||
        (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt),
    );

  function togglePin(id: string) {
    const pinned = prefs.pinned ?? [];
    const next = pinned.includes(id) ? pinned.filter((p) => p !== id) : [id, ...pinned];
    void desktop<Preferences>('setPrefs', { pinned: next })
      .then(save)
      .catch((e) => setError(reason(e)));
  }

  const openStudioWindow = () => void desktop('studio', thread).catch((e) => setError(reason(e)));
  const switchToStudio = () => setSurface('studio');

  const pick = () =>
    void perform(async () => {
      save(await desktop<Preferences>('pick', thread));
      if (surface === 'chat') showPane(pane === 'cli' && right ? 'cli' : 'files');
    });

  const refresh = async () => {
    await agent.refresh();
    const { projects: list } = await studioApi.listProjects();
    ctx.setProjects(list);
    if (pid && list.some((p) => p.id === pid)) await ctx.loadProject(pid, run?.id);
    else if (pid) {
      ctx.setProject(null);
      ctx.setAutomatic(null);
    }
    await loadModels();
    loadContext();
  };

  async function switchProject(id: string, inherit = false, chat = false) {
    const current = await ctx.loadProject(id);
    restoreDraft(id, inherit);
    following.current = true;
    if (!inherit) setTemplate(current?.workflowTemplate ?? 'standard');
    save(await desktop<Preferences>('select', { projectId: id, inherit }));
    if (chat || (!inherit && !current)) closePane();
    else showPane('flow');
    setWide(false);
  }

  function newSession() {
    if (busy) return;
    ctx.setProject(null);
    ctx.setAutomatic(null);
    restoreDraft();
    setPending('');
    setRequest(undefined);
    setError('');
    setTemplate('standard');
    closePane();
    history.replaceState(null, '', location.pathname);
    input.current?.focus();
  }

  async function create(text: string, docx?: string, filename?: string, chat = false) {
    const title =
      (filename ?? sourceName).replace(/\.(md|txt|docx)$/i, '') ||
      text
        .split(/[\n。！？]/)[0]
        .replace(/^#{1,6}\s+/u, '')
        .trim()
        .slice(0, 32) ||
      '新项目';
    const { project: p } = await studioApi.createProject({
      filename: chat ? '会话.md' : filename || sourceName || '需求.md',
      name: title,
      ...(docx ? { fileBase64: docx } : { content: text }),
    });
    const { projects: list } = await studioApi.listProjects();
    ctx.setProjects(list);
    await switchProject(p.id, true, chat);
    return p.id;
  }

  const handleNavigateInbox = (item: WorkbenchInboxItem) => {
    void perform(async () => {
      if (item.projectId !== pid) {
        await switchProject(item.projectId, false, true);
      }
      if (item.runId && item.runId !== run?.id) {
        await ctx.selectRun(item.runId);
      }
      if (item.kind === 'ticket') {
        showPane('bots');
      } else if (item.kind === 'merge') {
        setSurface('studio');
      } else {
        showPane('flow', item.stageId || '');
      }
    });
  };

  return {
    historyItems,
    deletedItems,
    template,
    togglePin,
    openStudioWindow,
    switchToStudio,
    pick,
    refresh,
    switchProject,
    newSession,
    create,
    handleNavigateInbox,
  };
}

export type DesktopProjects = ReturnType<typeof useDesktopProjects>;
