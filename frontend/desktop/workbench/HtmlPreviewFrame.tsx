import { useEffect, useMemo, useRef, useState } from 'react';
import { desktop, reason } from '../bridge';
import type { OpenedFile } from './assets';

export type DesignSelectionPayload = {
  selector: string;
  tagName: string;
  text: string;
  outerHtml: string;
  styles: Record<string, string>;
  sanitizedUrl: string;
  viewport?: { width: number; height: number };
};

function makeInspectNonce(): string {
  const arr = new Uint8Array(16);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function HtmlPreviewFrame({
  file,
  projectId,
  html,
  title,
  reloadKey,
  designMode = false,
  onElementSelect,
}: {
  file: OpenedFile;
  projectId?: string;
  html: string;
  title: string;
  reloadKey: number;
  designMode?: boolean;
  onElementSelect?: (el: DesignSelectionPayload) => void;
}) {
  const [url, setUrl] = useState('');
  const [err, setErr] = useState('');
  const nonce = useMemo(() => makeInspectNonce(), [file.path, reloadKey]);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    let live = true;
    setErr('');
    setUrl('');
    const stagePromise =
      file.type === 'chat' && file.owner && file.turnId
        ? desktop<{ url: string }>('stageSite', { projectId: file.owner, turnId: file.turnId, path: file.path })
        : file.type === 'disk'
          ? desktop<{ url: string }>('stageDiskHtml', { projectId, path: file.path })
          : desktop<{ url: string }>('stageHtml', { html: html || '<!doctype html><html><body></body></html>' });
    void stagePromise.then(
      (res) => {
        if (live) setUrl(res.url);
      },
      (e) => {
        if (live) setErr(reason(e));
      },
    );
    return () => {
      live = false;
    };
  }, [file.type, file.owner, file.turnId, file.path, projectId, html, reloadKey]);

  const frameUrl = useMemo(() => {
    if (!url) return '';
    const sep = url.includes('?') ? '&' : '?';
    return `${url}${sep}__tf_inspect=${nonce}`;
  }, [url, nonce]);

  useEffect(() => {
    if (!frameUrl || !iframeRef.current?.contentWindow) return;
    try {
      const targetOrigin = new URL(frameUrl).origin;
      iframeRef.current.contentWindow.postMessage(
        { type: 'tf-inspect-toggle', nonce, enabled: designMode },
        targetOrigin,
      );
    } catch {
      /* ignore before frame ready */
    }
  }, [frameUrl, nonce, designMode]);

  useEffect(() => {
    if (!frameUrl || !onElementSelect) return;
    const expectedOrigin = new URL(frameUrl).origin;
    const onMessage = (event: MessageEvent) => {
      if (event.source !== iframeRef.current?.contentWindow) return;
      if (event.origin !== expectedOrigin) return;
      const data = event.data;
      if (!data || typeof data !== 'object' || data.type !== 'tf-design-select' || data.nonce !== nonce) return;
      if (!data.element || typeof data.element !== 'object') return;
      onElementSelect({
        selector: String(data.element.selector || '').slice(0, 400),
        tagName: String(data.element.tagName || '').slice(0, 40),
        text: String(data.element.text || '').slice(0, 300),
        outerHtml: String(data.element.outerHtml || '').slice(0, 1400),
        styles: data.element.styles && typeof data.element.styles === 'object' ? data.element.styles : {},
        sanitizedUrl: String(data.element.sanitizedUrl || '')
          .split('?')[0]
          .slice(0, 300),
        viewport: data.element.viewport,
      });
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [frameUrl, nonce, onElementSelect]);

  if (err) return <p className="inset alert">{err}</p>;
  if (!frameUrl) return <div className="fwLoading">正在渲染完整网页…</div>;
  return (
    <iframe
      ref={iframeRef}
      key={`${reloadKey}:${frameUrl}`}
      className="fwWebFrame"
      sandbox="allow-scripts allow-forms allow-modals allow-same-origin"
      referrerPolicy="no-referrer"
      title={title}
      src={frameUrl}
      onLoad={() => {
        if (!designMode || !iframeRef.current?.contentWindow) return;
        try {
          iframeRef.current.contentWindow.postMessage(
            { type: 'tf-inspect-toggle', nonce, enabled: true },
            new URL(frameUrl).origin,
          );
        } catch {
          /* ignore */
        }
      }}
    />
  );
}
