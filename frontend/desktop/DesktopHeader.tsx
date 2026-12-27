import { ArrowUpRight, MessageSquare, Moon, PanelLeft, PanelRight, RefreshCw, Sun, Workflow } from 'lucide-react';
import { useRunContext } from '../studio/RunContext';
import { formatTime } from '../studio/api';
import { HanserMark } from './HanserMark';
import { ContextCacheBar } from './ContextCacheBar';
import { type AgentTurn } from './assistant/session';
import type { DesktopLayout } from './useDesktopLayout';
import type { DesktopModels } from './useDesktopModels';

type Props = {
  layout: DesktopLayout;
  models: DesktopModels;
  turns: AgentTurn[];
  busy: boolean;
  isAnythingLive: boolean;
  onSelectRun: (id: string) => void;
  onRefresh: () => void;
  openStudioWindow: () => void;
};

export function DesktopHeader({
  layout,
  models,
  turns,
  busy,
  isAnythingLive,
  onSelectRun,
  onRefresh,
  openStudioWindow,
}: Props) {
  const ctx = useRunContext();
  const { project, currentRun: run, automatic: ad } = ctx;
  const { surface, setSurface, sidebar, right, closePane, showPane, pane } = layout;
  const { contextSnap, loadContext, theme, toggleTheme } = models;
  return (
    <header className="bar drag">
      {surface === 'chat' ? (
        <button title="切换侧栏 (Ctrl+B)" onClick={() => sidebar()}>
          <PanelLeft />
        </button>
      ) : (
        <div className="studioBrandCompact">
          <HanserMark size={20} />
          <span>HANSER</span>
        </div>
      )}

      <b className="barTitle">{project?.name ?? '新会话'}</b>

      {surface === 'chat' && run && ctx.sortedRuns.length > 1 && (
        <select aria-label="选择运行" disabled={busy} value={run.id} onChange={(e) => onSelectRun(e.target.value)}>
          {ctx.sortedRuns.map((r, i) => (
            <option key={r.id} value={r.id}>
              第 {ctx.sortedRuns.length - i} 轮 · {formatTime(r.createdAt, true)}
            </option>
          ))}
        </select>
      )}

      <div className="grow" />

      {/* Dual-mode Surface Switcher: Chat Harness <-> Web Studio */}
      <div className="surfaceSwitch" role="tablist" aria-label="界面形态切换">
        <button
          type="button"
          role="tab"
          aria-selected={surface === 'chat'}
          className={surface === 'chat' ? 'isActive' : ''}
          onClick={() => setSurface('chat')}
        >
          <MessageSquare />
          <span>对话</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={surface === 'studio'}
          className={surface === 'studio' ? 'isActive' : ''}
          onClick={() => setSurface('studio')}
        >
          <Workflow />
          <span>工作台</span>
        </button>
      </div>

      <div className="grow" />

      {surface === 'chat' && (
        <ContextCacheBar snapshot={contextSnap} turns={turns} run={run} automatic={ad} onRefresh={loadContext} />
      )}

      <button
        title={theme === 'dark' ? '浅色主题' : '深色主题'}
        aria-label={theme === 'dark' ? '切换到浅色主题' : '切换到深色主题'}
        onClick={toggleTheme}
      >
        {theme === 'dark' ? <Sun /> : <Moon />}
      </button>

      <button title="刷新" onClick={onRefresh}>
        <RefreshCw />
      </button>

      {surface === 'studio' ? (
        <button title="独立窗口打开工作台" onClick={openStudioWindow}>
          <ArrowUpRight />
        </button>
      ) : (
        <button
          className={right ? 'active panelToggleBtn' : 'panelToggleBtn'}
          title="切换右侧工作栏"
          onClick={() => (right ? closePane() : showPane(isAnythingLive ? 'flow' : pane))}
        >
          <PanelRight />
          <span>{right ? '收起' : '工作栏'}</span>
          {isAnythingLive && !right && <i className="dot" aria-hidden="true" />}
        </button>
      )}
    </header>
  );
}
