import {
  PanelsTopLeft,
  Inbox,
  Trash2,
  MessageSquare,
  Pin,
  PinOff,
  Search,
  Settings2,
  SquarePen,
  TerminalSquare,
} from 'lucide-react';
import { useRunContext } from '../studio/RunContext';
import { HanserMark } from './HanserMark';
import type { Preferences } from './bridge';
import type { DesktopLayout } from './useDesktopLayout';
import type { ProjectSummary } from '../studio/types';

type Props = {
  layout: DesktopLayout;
  prefs: Preferences;
  busy: boolean;
  inert: boolean;
  isAnythingLive: boolean;
  historyItems: ProjectSummary[];
  deletedItems: ProjectSummary[];
  inboxCount: number;
  installedCliCount: number;
  newSession: () => void;
  onSelect: (id: string) => void;
  togglePin: (id: string) => void;
  onOpenSettings: () => void;
};

export function DesktopSidebar({
  layout,
  prefs,
  busy,
  inert,
  isAnythingLive,
  historyItems,
  deletedItems,
  inboxCount,
  installedCliCount,
  newSession,
  onSelect,
  togglePin,
  onOpenSettings,
}: Props) {
  const pid = useRunContext().project?.id;
  const pinned = prefs.pinned ?? [];
  const { setPalette, showPane, setOpenSpaceFirst, setSurface, setHistoryTarget, setWide } = layout;
  return (
    <aside inert={inert}>
      <div className="brand drag">
        <HanserMark size={24} />
        <span>HANSER</span>
      </div>
      <button className="new" onClick={newSession} disabled={busy}>
        <SquarePen />
        新建会话<kbd>Ctrl N</kbd>
      </button>
      <button className="sideAction" onClick={() => setPalette(true)} disabled={busy}>
        <Search />
        搜索<kbd>Ctrl K</kbd>
      </button>
      <button
        className="sideAction"
        onClick={() => showPane('inbox')}
        disabled={busy}
        data-testid="desktop-inbox-trigger"
      >
        <Inbox />
        收件箱
        {inboxCount > 0 && (
          <span className="sideCountPill" aria-label={`${inboxCount} 项待处理`}>
            {inboxCount}
          </span>
        )}
      </button>
      <button
        type="button"
        className="sideAction"
        data-testid="desktop-project-space"
        disabled={busy}
        onClick={() => {
          setOpenSpaceFirst(true);
          setSurface('studio');
        }}
      >
        <PanelsTopLeft />
        运行与版本
      </button>
      <div className="sideHeading">
        <span>会话 {historyItems.length}</span>
        <button
          className="showTrash"
          type="button"
          title="会话回收站"
          aria-label="会话回收站"
          disabled={busy}
          onClick={() => setHistoryTarget('trash')}
        >
          <Trash2 />
          回收站{deletedItems.length ? ' ' + deletedItems.length : ''}
        </button>
      </div>
      <div className="scroll sessions">
        {historyItems.map((p) => {
          const folderLabel = prefs.folders[p.id]?.split(/[\\/]/).at(-1);
          const isRunningRow = p.latestRunStatus === 'running' || (pid === p.id && isAnythingLive);
          return (
            <div key={p.id} className="sessionRow">
              <button
                title={p.name + (folderLabel ? ` · ${folderLabel}` : '')}
                className={'row session ' + (pid === p.id ? 'chosen' : '')}
                disabled={busy}
                onClick={() => {
                  onSelect(p.id);
                }}
              >
                {pinned.includes(p.id) ? <Pin /> : <MessageSquare />}
                <span className="sessionLabelStack">
                  <span className="sessionNameText">{p.name}</span>
                  {folderLabel && <small className="sessionFolderTag">{folderLabel}</small>}
                </span>
                {isRunningRow && <i className="dot" />}
              </button>
              <button
                type="button"
                className="pinProject"
                aria-label={(pinned.includes(p.id) ? '取消置顶 ' : '置顶 ') + p.name}
                title={pinned.includes(p.id) ? '取消置顶' : '置顶'}
                onClick={() => togglePin(p.id)}
              >
                {pinned.includes(p.id) ? <PinOff /> : <Pin />}
              </button>
              <button
                type="button"
                className="pinProject trashProject"
                title={isRunningRow ? '请先暂停运行' : '删除会话'}
                disabled={busy || isRunningRow}
                aria-label={'删除会话 ' + p.name}
                onClick={() => setHistoryTarget(p)}
              >
                <Trash2 />
              </button>
            </div>
          );
        })}
        {!historyItems.length && <p className="sideEmpty">暂无历史会话</p>}
      </div>
      <div className="foot">
        <button
          className="sideAction"
          onClick={() => {
            showPane('cli');
            setWide(true);
          }}
        >
          <TerminalSquare />
          本机 CLI
          {installedCliCount > 0 && (
            <span className="sideCountPill" aria-hidden="true">
              {installedCliCount}
            </span>
          )}
        </button>
        <button className="sideAction" onClick={onOpenSettings}>
          <Settings2 />
          模型设置
        </button>
      </div>
    </aside>
  );
}
