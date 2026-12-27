import {
  Files,
  Inbox,
  GitCompare,
  Maximize2,
  Minimize2,
  SquareDashedBottomCode,
  TerminalSquare,
  Users,
  Workflow,
  X,
} from 'lucide-react';
import { useRunContext } from '../studio/RunContext';
import { type AgentTurn } from './assistant/session';
import { PanelDivider } from './PanelDivider';
import type { DesktopLayout } from './useDesktopLayout';

const primaryTabs = [
  ['files', '文件', Files],
  ['flow', '编排', Workflow],
  ['diff', '改动', GitCompare],
  ['bots', '班底', Users],
] as const;

const utilityTabs = [
  ['inbox', '收件箱', Inbox],
  ['terminal', '终端', TerminalSquare],
  ['cli', 'CLI', SquareDashedBottomCode],
] as const;

export const tabs = [...primaryTabs, ...utilityTabs] as const;

export function DesktopInspector({
  layout,
  turns,
  isAnythingLive,
  children,
}: {
  layout: DesktopLayout;
  turns: AgentTurn[];
  isAnythingLive: boolean;
  children: React.ReactNode;
}) {
  const { wide, setWide, panelWidth, setPanelWidth, pane, showPane, closePane } = layout;
  const { currentRun: run } = useRunContext();
  const diffCount = run?.brownfieldDiff?.changedFiles?.length ?? 0;
  return (
    <>
      {!wide && <PanelDivider width={panelWidth} onChange={setPanelWidth} />}
      <section
        className="inspector"
        style={panelWidth && !wide ? { width: 'clamp(340px, ' + panelWidth + 'px, 100% - 412px)' } : undefined}
      >
        <nav className="inspectorNav">
          <div className="inspectorTabs" role="tablist" aria-label="右侧工作栏">
            {primaryTabs.map(([id, label, Icon]) => {
              const count =
                id === 'files'
                  ? new Set(turns.flatMap((t) => t.files.map((f) => f.path))).size
                  : id === 'diff'
                    ? diffCount
                    : 0;
              const liveFlow = id === 'flow' && isAnythingLive;
              return (
                <button
                  key={id}
                  type="button"
                  title={id === 'diff' ? '查看代码与版本改动 (Git Diff)' : label}
                  aria-label={label}
                  className={pane === id ? 'tab selected' : 'tab'}
                  onClick={() => showPane(id)}
                >
                  <Icon />
                  <span>{label}</span>
                  {liveFlow && <i className="dot" aria-hidden="true" />}
                  {count > 0 && <em className="tabCount">{count}</em>}
                </button>
              );
            })}
          </div>
          <div className="grow" />
          <div className="inspectorUtils">
            {utilityTabs.map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                title={label}
                aria-label={label}
                className={pane === id ? 'tab utilTab selected' : 'tab utilTab'}
                onClick={() => showPane(id)}
              >
                <Icon />
              </button>
            ))}
            <span className="navSep" aria-hidden="true" />
            <button type="button" title={wide ? '恢复分栏' : '展开面板'} onClick={() => setWide((v) => !v)}>
              {wide ? <Minimize2 /> : <Maximize2 />}
            </button>
            <button type="button" title="关闭面板" onClick={closePane}>
              <X />
            </button>
          </div>
        </nav>
        {children}
      </section>
    </>
  );
}
