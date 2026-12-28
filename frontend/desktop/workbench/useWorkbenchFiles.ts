import { useEffect, useMemo, useState } from 'react';
import { useRunContext } from '../../studio/RunContext';
import { studioApi } from '../../studio/api';
import { desktop, reason } from '../bridge';
import { agentCall, type AgentTurn, type FileItem } from '../assistant/session';
import type { OpenedFile, ChatArtifactPayload, DiskAssetPayload } from './assets';

export function useRead<T>(key: string, fn: () => Promise<T>) {
  const [data, setData] = useState<{ key: string; value?: T; error?: string }>();
  useEffect(() => {
    let live = true;
    fn().then(
      (value) => {
        if (live) setData({ key, value });
      },
      (e) => {
        if (live) setData({ key, error: reason(e) });
      },
    );
    return () => {
      live = false;
    };
  }, [key]);
  return data?.key === key ? data : { key };
}

export function fileTabKey(f: OpenedFile): string {
  return `${f.type}:${f.path}:${f.fileId || f.url || ''}`;
}

export function useWorkbenchFiles(
  turns: AgentTurn[],
  dir?: string,
  openFilePath?: string,
  onClearOpenFile?: () => void,
) {
  const { project, currentRun: run, automatic } = useRunContext();
  const [openTabs, setOpenTabs] = useState<OpenedFile[]>([]);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [version, reload] = useState(0);

  const file = useMemo(
    () => (activeKey ? openTabs.find((t) => fileTabKey(t) === activeKey) : undefined),
    [openTabs, activeKey],
  );

  const setFile = (next: OpenedFile | undefined) => {
    if (!next) {
      setActiveKey(null);
      return;
    }
    const key = fileTabKey(next);
    setOpenTabs((prev) => (prev.some((t) => fileTabKey(t) === key) ? prev : [...prev.slice(-11), next]));
    setActiveKey(key);
  };

  const closeTab = (key: string) => {
    setOpenTabs((prev) => {
      const idx = prev.findIndex((t) => fileTabKey(t) === key);
      const nextList = prev.filter((t) => fileTabKey(t) !== key);
      if (activeKey === key) {
        const fallback = nextList[Math.max(0, idx - 1)] ?? nextList[0];
        setActiveKey(fallback ? fileTabKey(fallback) : null);
      }
      return nextList;
    });
  };
  const [filter, setFilter] = useState('');
  const [category, setCategory] = useState<'all' | 'outputs' | 'disk' | 'web' | 'docs'>('all');
  const [renderMode, setRenderMode] = useState<'preview' | 'source'>('preview');

  const chatFiles = useMemo(() => {
    const map = new Map<string, { item: FileItem; turnId: string; owner: string; finished: boolean }>();
    for (const t of turns) {
      for (const f of t.files) {
        map.set(f.path, { item: f, turnId: t.id, owner: t.owner, finished: t.status === 'completed' });
      }
    }
    return [...map.values()].reverse();
  }, [turns]);

  const chatWebPages = useMemo(() => chatFiles.filter((c) => /\.(?:html|htm)$/i.test(c.item.path)), [chatFiles]);

  useEffect(() => {
    if (!openFilePath) return;
    const cleanPath = openFilePath.replace(/^@\//, '');
    const hitChat = chatFiles.find((c) => c.item.path === openFilePath || c.item.path === cleanPath);
    const hitArtifact = run?.artifacts?.find((a) => a.name === openFilePath || a.name === cleanPath);
    if (hitChat) {
      setFile({
        type: 'chat',
        path: hitChat.item.path,
        turnId: hitChat.turnId,
        fileId: hitChat.item.id,
        owner: hitChat.owner,
      });
      setRenderMode('preview');
    } else if (hitArtifact) {
      setFile({ type: 'artifact', path: hitArtifact.name });
      setRenderMode('preview');
    } else if (dir) {
      setFile({ type: 'disk', path: cleanPath });
      setRenderMode('preview');
    }
    onClearOpenFile?.();
  }, [openFilePath, chatFiles, run?.artifacts, dir, onClearOpenFile]);

  const manifest = useRead([run?.id, automatic?.manifestAvailable, version].join(':'), async () =>
    run && automatic?.manifestAvailable ? (await studioApi.getManifest(run.projectId, run.id)).manifest : null,
  );

  const rawAsset = useRead<DiskAssetPayload | ChatArtifactPayload | string>(
    [run?.id, file?.type, file?.path, file?.fileId, file?.url, version].join(':'),
    async () => {
      if (!file || file.type === 'live-url') return '';
      if (file.type === 'chat' && file.owner && file.turnId && file.fileId) {
        return agentCall<ChatArtifactPayload>(file.owner, 'artifact', { id: file.turnId, fileId: file.fileId });
      }
      if (file.type === 'disk') {
        return desktop<DiskAssetPayload>('readAsset', { projectId: project?.id, path: file.path });
      }
      if (file.type === 'source') {
        return project?.source?.content ?? project?.source?.text ?? '';
      }
      if (!run) return '';
      if (file.type === 'zip') {
        return (await studioApi.readArchiveFile(run.projectId, run.id, file.path)).content;
      }
      const entry = run.artifacts?.find((a) => a.name === file.path);
      return entry?.content ?? studioApi.getArtifactText(run.projectId, run.id, file.path, entry?.sha256);
    },
  );

  return {
    openTabs,
    activeKey,
    setActiveKey,
    closeTab,
    file,
    setFile,
    version,
    reload,
    filter,
    setFilter,
    category,
    setCategory,
    renderMode,
    setRenderMode,
    chatFiles,
    chatWebPages,
    manifest,
    rawAsset,
  };
}

export type WorkbenchFiles = ReturnType<typeof useWorkbenchFiles>;
