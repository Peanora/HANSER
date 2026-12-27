import {
  ArrowUpRight,
  FolderOpen,
  GitFork,
  MessageSquare,
  Moon,
  Settings2,
  SquarePen,
  Sun,
  Workflow,
} from 'lucide-react';
import { useRunContext } from '../studio/RunContext';
import { desktop, type Preferences } from './bridge';
import { SessionHistory } from './SessionHistory';
import { Materials } from './materials/Materials';
import { Grant } from './assistant/Grant';
import { CommandPalette, type CommandItem } from './CommandPalette';
import { tabs } from './DesktopInspector';
import type { useAssistant } from './assistant/session';
import type { ChatDraft } from './useChatDraft';
import type { DesktopLayout } from './useDesktopLayout';
import type { DesktopModels } from './useDesktopModels';
import type { DesktopProjects } from './useDesktopProjects';

type Props = {
  agent: ReturnType<typeof useAssistant>;
  composer: ChatDraft;
  layout: DesktopLayout;
  models: DesktopModels;
  projects: DesktopProjects;
  prefs: Preferences;
  save: (value: Preferences) => void;
  dir?: string;
  perform: (task: () => Promise<unknown>) => Promise<void>;
};

export function DesktopDialogs({ agent, composer, layout, models, projects, prefs, save, dir, perform }: Props) {
  const { project, currentRun: run } = useRunContext();
  const pid = project?.id;
  const { setDraft, setSourceName, setUploads, input, following } = composer;
  const { controls, teamControls, toggleTheme, theme } = models;
  const {
    surface,
    setSurface,
    historyTarget,
    setHistoryTarget,
    materials,
    setMaterials,
    publication,
    setPublication,
    palette,
    setPalette,
    showPane,
  } = layout;
  const { historyItems, deletedItems, newSession, switchProject, pick, openStudioWindow } = projects;
  const thread = { projectId: pid, runId: run?.id };

  const commands: CommandItem[] = [
    {
      label: '新建会话',
      icon: SquarePen,
      keys: 'Ctrl N',
      run: () => {
        setSurface('chat');
        newSession();
      },
    },
    {
      label: surface === 'chat' ? '切换到工作台视图' : '切换到对话视图',
      icon: Workflow,
      run: () => setSurface((s) => (s === 'chat' ? 'studio' : 'chat')),
    },
    { label: '打开目录', icon: FolderOpen, run: pick },
    {
      label: '聚焦输入框',
      icon: MessageSquare,
      keys: 'Ctrl L',
      run: () => {
        setSurface('chat');
        input.current?.focus();
      },
    },
    ...tabs.map(([id, label, icon]) => ({
      label: '打开' + label,
      icon,
      run: () => {
        setSurface('chat');
        showPane(id);
      },
    })),
    { label: '模型设置', icon: Settings2, run: controls.onOpenSettings },
    { label: '分配角色', icon: GitFork, run: controls.onOpenRoles },
    { label: '切换主题', icon: theme === 'dark' ? Sun : Moon, run: toggleTheme },
    { label: '独立窗口打开工作台', icon: ArrowUpRight, run: openStudioWindow },
  ];

  return (
    <>
      {agent.request && (
        <Grant
          request={agent.request}
          folder={dir}
          runId={run?.id}
          controls={teamControls}
          pick={pick}
          cancel={() => {
            if (!agent.request?.existing) {
              setDraft(agent.request?.text ?? '');
              setUploads(agent.request?.uploads ?? []);
            }
            agent.setGrant(undefined);
          }}
          started={(t) => {
            agent.merge(t);
            agent.setGrant(undefined);
            if (!agent.request?.existing) {
              setDraft('');
              setSourceName('');
              setUploads([]);
            }
            following.current = true;
          }}
        />
      )}

      {materials && (
        <Materials
          key={dir || prefs.materialsDir}
          folder={dir || prefs.materialsDir}
          projectId={pid}
          useProject={!!dir}
          initialRun={publication}
          pick={async () => {
            setPublication(undefined);
            save(await desktop<Preferences>('pick', thread));
          }}
          controls={controls}
          close={() => {
            setMaterials(false);
            setPublication(undefined);
            void agent.refresh();
          }}
          toggleTheme={toggleTheme}
          dark={theme === 'dark'}
        />
      )}

      {historyTarget && (
        <SessionHistory
          target={historyTarget}
          deleted={deletedItems}
          prefs={prefs}
          projectId={pid}
          close={() => setHistoryTarget(undefined)}
          changed={(next, op, id) => {
            save(next);
            if (op === 'trashSession' && id === pid) newSession();
            if (op === 'useRecent' || op === 'pick') showPane('files');
          }}
        />
      )}
      {palette && (
        <CommandPalette
          commands={commands}
          projects={historyItems}
          onProject={(id) => {
            setSurface('chat');
            void perform(() => switchProject(id));
          }}
          dismiss={() => setPalette(false)}
        />
      )}
    </>
  );
}
