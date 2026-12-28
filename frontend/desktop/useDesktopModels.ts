import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRunContext } from '../studio/RunContext';
import {
  desktop,
  reason,
  type ContextSnapshot,
  type ModelCatalog,
  type ModelSelection,
  type Preferences,
  type Message,
  type ThemeMode,
} from './bridge';
import { resolveSelectionInfo } from './ModelPicker';
import type { useAssistant } from './assistant/session';

export function useDesktopModels(
  initial: Preferences,
  save: (prefs: Preferences) => void,
  setError: (error: string) => void,
  busy: boolean,
  dir?: string,
) {
  const { project, currentRun: run } = useRunContext();
  const pid = project?.id;
  const [theme, setTheme] = useState<ThemeMode>(initial.theme === 'dark' ? 'dark' : 'light');
  const [modelSelection, setModelSelection] = useState<ModelSelection | undefined>(initial.modelSelection);
  const [teamSelection, setTeamSelection] = useState<ModelSelection | undefined>(initial.assistantSelection);
  const [catalog, setCatalog] = useState<ModelCatalog | null>(null);
  const [catalogIssue, setCatalogIssue] = useState('');
  const [contextSnap, setContextSnap] = useState<ContextSnapshot | null>(null);

  const assistantSelection = useMemo<ModelSelection | undefined>(() => {
    if (teamSelection) return teamSelection;
    if (modelSelection) {
      const { overrides, capabilityOverrides: _caps, ...defaults } = modelSelection;
      const entries = Object.entries(overrides || {}).filter(([key]) => ['spec', 'planning', 'review'].includes(key));
      return entries.length ? { ...defaults, overrides: Object.fromEntries(entries) } : defaults;
    }
    if (!catalog || catalog.environment.configured || (catalog.specRoleBinding && catalog.specRoleBinding !== 'env'))
      return;
    const codex = catalog.localClis.find((c) => c.id === 'codex-local' && c.configured);
    if (codex) return { targetId: codex.id, model: codex.defaultModel || codex.model, executor: 'native' };
    const localCli = catalog.localClis.find((c) => (c.id === 'cli-opencode' || c.id === 'cli-agy') && c.configured);
    if (localCli) return { targetId: localCli.id, model: localCli.defaultModel || localCli.model, executor: 'managed' };
    return modelSelection;
  }, [catalog, modelSelection, teamSelection]);

  const proposalSelection = useMemo(() => {
    if (modelSelection) return modelSelection;
    if (teamSelection) {
      const defaults = { ...teamSelection };
      delete defaults.overrides;
      return defaults;
    }
    if (!catalog || catalog.environment.configured || (catalog.specRoleBinding && catalog.specRoleBinding !== 'env'))
      return;
    const nativeCli = catalog.localClis.find(
      (c) => (c.id === 'codex-local' || c.id === 'cli-agy' || c.id === 'cli-opencode') && c.configured,
    );
    if (nativeCli) {
      return { targetId: nativeCli.id, model: nativeCli.defaultModel || nativeCli.model, executor: 'native' as const };
    }
    return modelSelection;
  }, [catalog, modelSelection, teamSelection]);

  const selectedModelInfo = useMemo(
    () => resolveSelectionInfo(catalog, assistantSelection ?? modelSelection),
    [catalog, assistantSelection, modelSelection],
  );

  const loadModels = useCallback(async () => {
    try {
      const next = await desktop<ModelCatalog>('models');
      setCatalog(next);
      setCatalogIssue('');
    } catch (err) {
      setCatalog(null);
      setCatalogIssue('无法加载模型配置。' + reason(err));
    }
  }, []);

  const loadContext = useCallback(() => {
    void desktop<ContextSnapshot>('context', {
      projectId: pid,
      runId: run?.id,
      selection: assistantSelection ?? modelSelection,
    })
      .then((snap) => setContextSnap(snap))
      .catch(() => {});
  }, [pid, run?.id, assistantSelection, modelSelection]);

  const toggleTheme = () => {
    const next: ThemeMode = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    void desktop<Preferences>('setPrefs', { theme: next })
      .then((updated) => save(updated))
      .catch(() => {});
  };

  const updateModelSelection = (next: ModelSelection | null) => {
    setModelSelection(next ?? undefined);
    void desktop<Preferences>('setPrefs', { modelSelection: next })
      .then((updated) => save(updated))
      .catch(() => {});
  };

  const updateTeamSelection = (next: ModelSelection | null) => {
    const selection = next ?? { targetId: 'spec' };
    setTeamSelection(selection);
    void desktop<Preferences>('setPrefs', { assistantSelection: selection })
      .then(save)
      .catch((err) => setError(reason(err)));
  };

  const refreshModelsAndClis = async () => {
    await desktop('cli', { projectId: pid, op: 'refresh' });
    await loadModels();
    loadContext();
  };

  const installedCliCount = catalog?.localClis.filter((c) => c.installed).length ?? 0;
  const controls = {
    catalog,
    selection: modelSelection,
    busy,
    repository: Boolean(dir),
    onSelect: updateModelSelection,
    onRefresh: refreshModelsAndClis,
    onOpenSettings: () => void desktop('settings').catch((e) => setError(reason(e))),
    onOpenRoles: () => void desktop('roles').catch((e) => setError(reason(e))),
  };
  const teamControls = { ...controls, selection: assistantSelection, assistant: true, onSelect: updateTeamSelection };
  return {
    theme,
    toggleTheme,
    modelSelection,
    assistantSelection,
    proposalSelection,
    catalog,
    catalogIssue,
    contextSnap,
    installedCliCount,
    selectedModelInfo,
    loadModels,
    loadContext,
    updateTeamSelection,
    updateModelSelection,
    refreshModelsAndClis,
    controls,
    teamControls,
  };
}

export type DesktopModels = ReturnType<typeof useDesktopModels>;

export function useContextUpdates(
  loadContext: DesktopModels['loadContext'],
  messages: Message[],
  agent: ReturnType<typeof useAssistant>,
) {
  const { project, currentRun: run, automatic: ad } = useRunContext();
  const totalTurnCalls = useMemo(() => agent.turns.reduce((sum, t) => sum + t.calls.length, 0), [agent.turns]);
  const runTelemetryCalls =
    ad?.usage?.calls ??
    run?.automaticDelivery?.usage?.calls ??
    (run?.contextTelemetry as { callCount?: number } | null)?.callCount ??
    0;

  useEffect(() => {
    loadContext();
  }, [
    loadContext,
    messages.length,
    agent.turns.length,
    totalTurnCalls,
    runTelemetryCalls,
    run?.updatedAt,
    project?.currentSourceRevision,
  ]);
}
