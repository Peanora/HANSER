import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  CircleAlert,
  FileText,
  FolderOpen,
  History,
  Plus,
  Square,
  X,
} from 'lucide-react';
import { useRunContext } from '../studio/RunContext';
import { desktop, reason, type Preferences } from './bridge';
import { HarnessToolPicker } from './HarnessToolPicker';
import { ChatMcpConnectCard } from './ChatMcpConnectCard';
import type { useAssistant } from './assistant/session';
import { Attachments } from './assistant/Attachments';
import { MissingModel } from './assistant/ChatOptions';
import { Ideas } from './Welcome';
import { RunDock } from './RunDock';
import type { ChatActions } from './useChatActions';
import type { QuickChat } from './assistant/quick';
import type { Development } from './useDevelopment';
import type { DesktopModels } from './useDesktopModels';
import type { DesktopLayout } from './useDesktopLayout';
import type { ChatDraft } from './useChatDraft';

type Props = {
  agent: ReturnType<typeof useAssistant>;
  composer: ChatDraft;
  development: Development;
  layout: DesktopLayout;
  models: DesktopModels;
  quick: QuickChat;
  busy: boolean;
  loading: boolean;
  dir?: string;
  chat: ChatActions;
  error: string;
  setError: (error: string) => void;
  save: (prefs: Preferences) => void;
  perform: (task: () => Promise<unknown>) => Promise<void>;
  pick: () => void;
};

export function ChatComposer({
  agent,
  composer,
  development,
  layout,
  models,
  quick,
  busy,
  loading,
  dir,
  chat,
  error,
  setError,
  save,
  perform,
  pick,
}: Props) {
  const ctx = useRunContext();
  const { canSend, inputText, send, reviewSend, submitAutoChat } = chat;
  const { project, currentRun: run } = ctx;
  const pid = project?.id;
  const thread = { projectId: pid, runId: run?.id };
  const isAnythingLive = Boolean(agent.running || ctx.isRunActive);
  const { request, asking, preparingUnity, open, pending } = development;
  const { showPane, setHistoryTarget } = layout;
  const {
    catalog,
    catalogIssue,
    loadModels,
    refreshModelsAndClis,
    controls,
    updateTeamSelection,
    updateModelSelection,
    assistantSelection,
    modelSelection,
  } = models;
  const {
    scrolledUp,
    following,
    bottom,
    draft,
    setDraft,
    uploads,
    setUploads,
    sourceName,
    setSourceName,
    input,
    chatMcpIntent,
    setChatMcpIntent,
    setChatMcpResult,
    chatMcpResult,
    importInputs,
    attached,
  } = composer;

  return (
    <div className="composerArea chatFirst">
      {project && scrolledUp && (
        <button
          className="jumpLatest"
          title="滚动到底部"
          onClick={() => {
            following.current = true;
            bottom.current?.scrollIntoView({ block: 'end', behavior: 'smooth' });
          }}
        >
          <ArrowDown />
        </button>
      )}

      {preparingUnity && !request && (
        <div role="status" style={{ padding: '8px 16px', fontSize: 14 }}>
          正在准备 Unity 工程。空目录首次导入可能需要几分钟，完成后自动开始开发。
        </div>
      )}
      {error && !request && (
        <div className="problem">
          <CircleAlert />
          <span>{error}</span>
          <button aria-label="关闭提示" onClick={() => setError('')}>
            <X />
          </button>
        </div>
      )}

      {!agent.running && catalogIssue && (
        <div className="quickError" role="alert">
          <span>{catalogIssue}</span>
          <button disabled={busy} onClick={() => void loadModels()}>
            重新加载
          </button>
        </div>
      )}

      {!agent.running && (
        <MissingModel
          quick={quick}
          catalog={catalog}
          refresh={() => void perform(refreshModelsAndClis)}
          settings={controls.onOpenSettings}
          chooseCodex={() => {
            const cli = catalog?.localClis.find((c) => c.id === 'codex-local' && c.configured);
            if (cli)
              updateTeamSelection({ targetId: cli.id, model: cli.defaultModel || cli.model, executor: 'native' });
          }}
        />
      )}

      <ChatMcpConnectCard
        intent={chatMcpIntent}
        result={chatMcpResult}
        onDismiss={() => {
          if (chatMcpIntent?.rawText && !draft.trim()) setDraft(chatMcpIntent.rawText);
          setChatMcpIntent(null);
          setChatMcpResult(null);
        }}
        onSendAsChat={(rawText) => {
          setChatMcpIntent(null);
          setChatMcpResult(null);
          void perform(() => submitAutoChat(rawText));
        }}
        onCompleted={(res) => {
          setChatMcpIntent(null);
          setChatMcpResult(res);
        }}
        onOpenMcpSettings={() => void desktop('mcp').catch((e) => setError(reason(e)))}
      />

      <RunDock open={open} pending={pending} showPane={showPane} />

      <div className="composer">
        {(quick.pending || quick.detached) && (
          <div className="replyContext">
            <span>{quick.pending ? '回答上一条提问' : '作为新任务发送'}</span>
            <button
              disabled={busy}
              onClick={() => {
                if (quick.pending) quick.skip();
                else quick.restore();
                input.current?.focus();
              }}
            >
              {quick.pending ? '改为新任务' : '回到追问'}
            </button>
          </div>
        )}

        <Attachments
          files={uploads}
          remove={(name) => setUploads((old) => old.filter((f) => f.path !== name))}
          toggleTest={(name) =>
            setUploads((old) => old.map((f) => (f.path === name ? { ...f, acceptance: !f.acceptance } : f)))
          }
        />

        {sourceName && (
          <div className="attachment">
            <FileText />
            {sourceName}
            <button
              title="移除文档"
              onClick={() => {
                setSourceName('');
                setDraft('');
              }}
            >
              <X />
            </button>
          </div>
        )}

        <textarea
          ref={input}
          autoFocus
          aria-label="输入需求或指令"
          rows={3}
          value={draft}
          disabled={busy}
          maxLength={agent.running ? 4000 : quick.pending ? 16000 : 100000}
          placeholder={
            agent.running
              ? '追加要求…'
              : quick.pending
                ? '直接回答或补充文件…'
                : dir
                  ? '描述想在这个目录里完成的任务…'
                  : '描述想做的事情，或拖入文件…'
          }
          onChange={(e) => setDraft(e.target.value)}
          onPaste={(e) => {
            if (agent.running || !e.clipboardData.files.length) return;
            e.preventDefault();
            const files = Array.from(e.clipboardData.files);
            void perform(() => importInputs(files));
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (!e.repeat && canSend) void perform(send);
            }
          }}
        />

        {/* Streamlined Harness Composer Toolbar: ONLY + | Single Unified Tool & Stage-Agent Picker | Send */}
        <div className="tools">
          {!agent.running && (
            <>
              <input
                hidden
                type="file"
                ref={attached}
                multiple
                onChange={(e) => {
                  const files = Array.from(e.target.files ?? []);
                  e.target.value = '';
                  void perform(() => importInputs(files));
                }}
              />
              <button
                type="button"
                className="composerIconBtn"
                title="添加附件"
                disabled={busy}
                onClick={() => attached.current?.click()}
              >
                <Plus />
              </button>
            </>
          )}

          <HarnessToolPicker
            catalog={catalog}
            teamSelection={assistantSelection}
            devSelection={modelSelection}
            repository={Boolean(dir)}
            busy={busy || !!agent.running}
            quick={quick}
            canReview={!!inputText && !busy && !loading}
            onSelectTeam={updateTeamSelection}
            onSelectDev={updateModelSelection}
            onRefresh={refreshModelsAndClis}
            onOpenSettings={controls.onOpenSettings}
            onOpenRoles={controls.onOpenRoles}
            onCustomGrant={() => void perform(reviewSend)}
          />

          <div className="grow" />

          {agent.running && !draft.trim() ? (
            <button className="send isStop" title="暂停" onClick={() => void perform(() => agent.control('pause'))}>
              <Square />
            </button>
          ) : asking ? (
            <button className="send isStop" title="停止" onClick={() => void desktop('cancel', thread)}>
              <Square />
            </button>
          ) : (
            <button
              className="send"
              title="发送 (Enter)"
              aria-label={agent.running ? '追加要求' : '发送'}
              disabled={!canSend}
              onClick={() => void perform(send)}
            >
              <ArrowUp />
            </button>
          )}
        </div>
      </div>

      {/* Minimal Orca-inspired footer under composer: workspace directory anchor */}
      <div className="under harnessUnder">
        <button
          type="button"
          title={dir || '关联本地目录'}
          disabled={busy || !!agent.running || ctx.isRunActive}
          onClick={pick}
        >
          <FolderOpen />
          <span>{dir?.split(/[\\/]/).at(-1) || '打开目录'}</span>
          {!dir && <ChevronDown />}
        </button>
        {dir && !agent.running && (
          <button
            type="button"
            title="解除目录关联"
            disabled={busy || ctx.isRunActive}
            onClick={() => void perform(async () => save(await desktop<Preferences>('detach', thread)))}
          >
            <X />
          </button>
        )}
        <button
          type="button"
          title="最近使用的目录"
          disabled={busy || !!agent.running || ctx.isRunActive}
          onClick={() => setHistoryTarget('folders')}
        >
          <History />
          <span>最近目录</span>
        </button>
        <div className="grow" />
        {isAnythingLive && (
          <button type="button" className="underLivePill" onClick={() => showPane('flow')}>
            <i className="dot" />
            实时编排进度
          </button>
        )}
      </div>

      {!project && !dir && !loading && (
        <Ideas
          onPick={(text) => {
            setDraft(text);
            setSourceName('');
            input.current?.focus();
          }}
        />
      )}
    </div>
  );
}
