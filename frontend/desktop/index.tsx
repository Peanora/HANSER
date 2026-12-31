import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { FileText, X } from 'lucide-react';
import { RunProvider, useRunContext } from '../studio/RunContext';
import { desktop, reason, type Preferences } from './bridge';
import { Control } from './Actions';
import { Engineer } from './Engineer';
import { StudioMode } from './StudioMode';
import { DesktopDialogs } from './DesktopDialogs';
import { useAssistant } from './assistant/session';
import { useQuickChat } from './assistant/quick';
import { Welcome } from './Welcome';
import { DesktopSidebar } from './DesktopSidebar';
import { DesktopHeader } from './DesktopHeader';
import { DesktopInspector } from './DesktopInspector';
import { useDesktopProjects } from './useDesktopProjects';
import { ChatTranscript } from './ChatTranscript';
import { ChatComposer } from './ChatComposer';
import { useDesktopLayout, useDesktopShortcuts } from './useDesktopLayout';
import { useDesktopModels, useContextUpdates } from './useDesktopModels';
import { useChatDraft } from './useChatDraft';
import { useChatActions } from './useChatActions';
import { useDevelopment, useDevelopmentLifecycle } from './useDevelopment';
import { useDesktopEvents, useInboxCount } from './useDesktopEvents';
import './styles.css';
import './workspace.css';
import './assistant/assistant.css';
import './assistant/chat.css';
import './hanser.css';
import './workbench-refactor.css';

function App({
  prefs: initial,
  error,
  setError,
}: {
  prefs: Preferences;
  error: string;
  setError: (e: string) => void;
}) {
  const ctx = useRunContext();
  const { project, currentRun: run, activeRunStatus: status } = ctx;
  const pid = project?.id;
  const agent = useAssistant(pid, setError, run ? run.id + '/' + status : undefined);
  const [prefs, save] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const dir = prefs.folders[pid || '_new'];
  const lock = useRef(false);

  const layout = useDesktopLayout();
  const {
    surface,
    setSurface,
    openSpaceFirst,
    left,
    right,
    wide,
    pane,
    focus,
    setFocus,
    openFilePath,
    setOpenFilePath,
    palette,
    materials,
    showPane,
    closePane,
    inspectFile,
  } = layout;
  const composer = useChatDraft(pid, setError);
  const { uploads, input, dragging, setDragging, importInputs, appendFeedback } = composer;
  const models = useDesktopModels(initial, save, setError, busy, dir);
  const {
    theme,
    catalog,
    assistantSelection,
    proposalSelection,
    loadModels,
    loadContext,
    refreshModelsAndClis,
    updateTeamSelection,
    installedCliCount,
    selectedModelInfo,
    controls,
  } = models;

  const quick = useQuickChat({
    pid,
    runId: run?.id,
    folder: dir,
    active: !agent.running && agent.ready,
    last: agent.turns.at(-1),
    catalog,
    selection: assistantSelection,
    uploads,
    initialLimit: initial.chatLimit,
    setError,
  });

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  useEffect(() => {
    void loadModels();
  }, [loadModels]);

  const development = useDevelopment({ agent, layout, models, composer, dir, setError });
  const { setPreparingUnity, request, setRequest, setPending, messages, ask, done } = development;
  const inboxCount = useInboxCount();
  useContextUpdates(loadContext, messages, agent);

  const projects = useDesktopProjects({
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
  });
  const {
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
  } = projects;
  const chat = useChatActions({
    agent,
    quick,
    composer,
    development,
    busy,
    loading,
    dir,
    perform,
    create: (text) => create(text, undefined, undefined, true),
  });
  const { send, reviewSend } = chat;

  async function perform(task: () => Promise<unknown>) {
    if (busy || lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await task();
    } catch (e) {
      setError(reason(e));
    } finally {
      lock.current = false;
      setPreparingUnity(false);
      setBusy(false);
      if (task === send || task === reviewSend || task === refreshModelsAndClis) {
        requestAnimationFrame(() => {
          if (!document.querySelector('dialog[open], [role="dialog"]')) input.current?.focus();
        });
      }
    }
  }

  useEffect(() => {
    if (ctx.health || error) setLoading(false);
  }, [ctx.health, error]);

  const { exit, setExit } = useDesktopEvents({
    agent,
    composer,
    development,
    layout,
    refresh,
    busy,
    setError,
  });
  useDesktopShortcuts(
    layout,
    Boolean(materials || agent.request || request || exit || busy || palette),
    newSession,
    input,
  );

  useDevelopmentLifecycle({ development, agent, busy, loading, dir, perform, setFocus, setError });

  const projectName = dir?.split(/[\\/]/).at(-1);
  const isAnythingLive = Boolean(agent.running || ctx.isRunActive);

  return (
    <div
      className={
        'desk' +
        (wide && right && surface === 'chat' ? ' expanded' : '') +
        (surface === 'studio' ? ' isStudioMode' : '')
      }
    >
      {left && surface === 'chat' && (
        <DesktopSidebar
          layout={layout}
          prefs={prefs}
          busy={busy}
          inert={materials || !!agent.request}
          isAnythingLive={isAnythingLive}
          historyItems={historyItems}
          deletedItems={deletedItems}
          inboxCount={inboxCount}
          installedCliCount={installedCliCount}
          newSession={newSession}
          onSelect={(id) => void perform(() => switchProject(id, false, true))}
          togglePin={togglePin}
          onOpenSettings={controls.onOpenSettings}
        />
      )}

      <div className="main" inert={materials || !!agent.request}>
        <DesktopHeader
          layout={layout}
          models={models}
          turns={agent.turns}
          busy={busy}
          isAnythingLive={isAnythingLive}
          onSelectRun={(id) =>
            void perform(async () => {
              await ctx.selectRun(id);
              setFocus('');
              setPending('');
            })
          }
          onRefresh={() => void perform(refresh)}
          openStudioWindow={openStudioWindow}
        />

        {surface === 'studio' ? (
          <StudioMode initialView={openSpaceFirst ? 'space' : 'overview'} onFallback={() => setSurface('chat')} />
        ) : (
          <div className="split">
            <main
              className={!project ? 'startPage' : 'projectPage'}
              onDragOver={(event) => {
                if (!event.dataTransfer.types.includes('Files')) return;
                event.preventDefault();
                if (!busy && !agent.running) setDragging(true);
              }}
              onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
              }}
              onDrop={(event) => {
                event.preventDefault();
                setDragging(false);
                if (busy || agent.running) return;
                const files = Array.from(event.dataTransfer.files);
                void perform(() => importInputs(files));
              }}
            >
              {dragging && (
                <div className="dragDocument">
                  <FileText />
                  松开以添加附件
                </div>
              )}

              {!project ? (
                <Welcome loading={loading} repo={projectName} />
              ) : (
                <ChatTranscript
                  agent={agent}
                  composer={composer}
                  development={development}
                  layout={layout}
                  busy={busy}
                  pendingId={quick.pending?.id}
                  modelLabel={selectedModelInfo.shortLabel}
                  perform={perform}
                  resumeTurn={chat.resumeTurn}
                  canResumeDirectly={chat.canResumeDirectly}
                  setError={setError}
                />
              )}

              <ChatComposer
                agent={agent}
                composer={composer}
                development={development}
                layout={layout}
                models={models}
                quick={quick}
                busy={busy}
                loading={loading}
                dir={dir}
                chat={chat}
                error={error}
                setError={setError}
                save={save}
                perform={perform}
                pick={pick}
              />
            </main>

            {right && (
              <DesktopInspector layout={layout} turns={agent.turns} isAnythingLive={isAnythingLive}>
                <Engineer
                  key={[pid, run?.id, dir, pane].join(':')}
                  dir={dir}
                  pick={pick}
                  studio={switchToStudio}
                  pane={pane}
                  template={template}
                  focus={focus}
                  setFocus={setFocus}
                  turns={agent.turns}
                  openFilePath={openFilePath}
                  onClearOpenFile={() => setOpenFilePath('')}
                  onShowPane={showPane}
                  onInspectFile={inspectFile}
                  onUseForChat={(sel) => {
                    updateTeamSelection(sel);
                    closePane();
                    input.current?.focus();
                  }}
                  onComposeFeedback={appendFeedback}
                  onNavigateInbox={handleNavigateInbox}
                  onCatalogRefresh={() => void loadModels()}
                />
              </DesktopInspector>
            )}
          </div>
        )}
      </div>

      <DesktopDialogs
        agent={agent}
        composer={composer}
        layout={layout}
        models={models}
        projects={projects}
        prefs={prefs}
        save={save}
        dir={dir}
        perform={perform}
      />

      {request && (
        <Control
          req={request}
          controls={request.proposalId ? { ...controls, selection: proposalSelection } : controls}
          dir={dir}
          template={request.template ?? template}
          modelSummary={
            selectedModelInfo.kind !== 'unset'
              ? `${selectedModelInfo.providerLabel} · ${selectedModelInfo.modelLabel}`
              : undefined
          }
          busy={busy}
          dismiss={() => setRequest(undefined)}
          perform={perform}
          ask={ask}
          done={done}
        />
      )}

      {request && error && (
        <div className="dialogError" role="alert">
          {error}
          <button onClick={() => setError('')}>
            <X />
          </button>
        </div>
      )}

      {exit && (
        <div className="shade">
          <section className="confirm" role="dialog">
            <h3>退出 HANSER？</h3>
            <p>退出将关闭本机控制器和运行中的 CLI 会话。</p>
            <div className="end">
              <button onClick={() => setExit(false)}>返回</button>
              <button className="primary" onClick={() => void window.hanser.close()}>
                退出
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

function Root({ prefs }: { prefs: Preferences }) {
  const [error, setError] = useState('');
  return (
    <RunProvider onBootstrapError={setError} excludedOnStartup={prefs.trashed}>
      <App prefs={prefs} error={error} setError={setError} />
    </RunProvider>
  );
}

const root = createRoot(document.getElementById('root')!);
if (window.hanser) {
  desktop<Preferences>('prefs')
    .then((prefs) => {
      if (prefs.theme === 'dark') document.documentElement.dataset.theme = 'dark';
      if (prefs.selected) history.replaceState(null, '', '?project=' + encodeURIComponent(prefs.selected));
      root.render(<Root prefs={prefs} />);
    })
    .catch((e) => root.render(<p>{reason(e)}</p>));
} else {
  root.render(
    <p>
      请使用 HANSER Desktop 打开此页面。<a href="/">浏览器工作台</a>
    </p>,
  );
}
