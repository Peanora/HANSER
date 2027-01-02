import { useState } from 'react';
import { ChevronLeft, Globe, Monitor, RotateCw, Smartphone, Square } from 'lucide-react';
import { useRunContext } from '../../studio/RunContext';
import { studioApi } from '../../studio/api';
import { reason } from '../bridge';
import type { WorkbenchFiles } from './useWorkbenchFiles';
import type { OpenedFile } from './assets';

export function usePreview(files: WorkbenchFiles) {
  const { currentRun: run, automatic, refreshCurrentRun } = useRunContext();
  const { file, setFile } = files;
  const [viewport, setViewport] = useState<'desktop' | 'mobile'>('desktop');
  const [wrap, setWrap] = useState(false);
  const [copied, setCopied] = useState(false);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [previewError, setPreviewError] = useState('');
  const [customUrl, setCustomUrl] = useState('');
  const livePreviewUrl = automatic?.preview?.url ?? null;

  const toggleLivePreview = async () => {
    if (!run || previewBusy) return;
    setPreviewError('');
    setPreviewBusy(true);
    try {
      if (livePreviewUrl) {
        await studioApi.stopPreview(run.projectId, run.id);
        if (file?.type === 'live-url' && file.url === livePreviewUrl) setFile(undefined);
      } else {
        const res = await studioApi.startPreview(run.projectId, run.id);
        if (res.preview.url) {
          setFile({ type: 'live-url', path: res.preview.url, url: res.preview.url });
        }
      }
      await refreshCurrentRun();
    } catch (e) {
      setPreviewError(reason(e));
    } finally {
      setPreviewBusy(false);
    }
  };

  const openLocalhostUrl = () => {
    const raw = customUrl.trim();
    if (!raw) return;
    const normalized = /^https?:\/\//i.test(raw) ? raw : `http://${raw}`;
    if (!/^http:\/\/(?:127\.0\.0\.1|localhost):\d+(?:\/|$)/.test(normalized)) {
      setPreviewError('仅支持预览本机地址（http://localhost:端口 或 http://127.0.0.1:端口）');
      return;
    }
    let parsed: URL;
    try {
      parsed = new URL(normalized);
    } catch {
      setPreviewError('地址或端口无效（端口需在 1–65535 之间）');
      return;
    }
    if (parsed.origin === location.origin) {
      setPreviewError('不能嵌套预览工作台自身地址');
      return;
    }
    setPreviewError('');
    setFile({ type: 'live-url', path: normalized, url: normalized });
  };

  return {
    viewport,
    setViewport,
    wrap,
    setWrap,
    copied,
    setCopied,
    previewBusy,
    previewError,
    setPreviewError,
    customUrl,
    setCustomUrl,
    livePreviewUrl,
    toggleLivePreview,
    openLocalhostUrl,
  };
}

export type Preview = ReturnType<typeof usePreview>;

export function LivePreview({ file, files, preview }: { file: OpenedFile; files: WorkbenchFiles; preview: Preview }) {
  const { version, reload, setFile } = files;
  const { livePreviewUrl, previewBusy, toggleLivePreview, viewport, setViewport } = preview;
  if (!file.url) return null;
  const safe =
    /^http:\/\/(?:127\.0\.0\.1|localhost):\d+(?:\/|$)/.test(file.url) && new URL(file.url).origin !== location.origin;
  return (
    <div className="fwViewer">
      <div className="fwBar">
        <button type="button" onClick={() => setFile(undefined)} title="返回列表">
          <ChevronLeft />
        </button>
        <Globe className="fwBarIcon" />
        <span className="fwBarPath mono" title={file.url}>
          {file.url}
        </span>
        <div className="fwSeg">
          <button
            type="button"
            className={viewport === 'desktop' ? 'isActive' : ''}
            title="自适应桌面视图"
            onClick={() => setViewport('desktop')}
          >
            <Monitor />
          </button>
          <button
            type="button"
            className={viewport === 'mobile' ? 'isActive' : ''}
            title="手机视图 (390px)"
            onClick={() => setViewport('mobile')}
          >
            <Smartphone />
          </button>
        </div>
        <button type="button" title="刷新网页" onClick={() => reload((v) => v + 1)}>
          <RotateCw />
        </button>
        {livePreviewUrl === file.url && (
          <button type="button" title="停止服务" disabled={previewBusy} onClick={() => void toggleLivePreview()}>
            <Square />
          </button>
        )}
      </div>
      {safe ? (
        <div className={`fwWebStage${viewport === 'mobile' ? ' isMobile' : ''}`}>
          <iframe
            key={version}
            className="fwWebFrame"
            sandbox="allow-scripts allow-forms allow-same-origin"
            referrerPolicy="no-referrer"
            title={file.path}
            src={file.url}
          />
        </div>
      ) : (
        <p className="inset alert">预览地址不受支持</p>
      )}
    </div>
  );
}
