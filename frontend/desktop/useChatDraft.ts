import { useRef, useState } from 'react';
import { type ChatMcpIntent, type ChatMcpResult } from './ChatMcpConnectCard';
import { type Upload } from './assistant/session';
import { addUploads } from './assistant/Attachments';

export function useChatDraft(pid: string | undefined, setError: (error: string) => void) {
  const [draft, setDraft] = useState('');
  const [scrolledUp, setScrolledUp] = useState(false);
  const [copied, setCopied] = useState('');
  const [dragging, setDragging] = useState(false);
  const [chatMcpIntent, setChatMcpIntent] = useState<ChatMcpIntent | null>(null);
  const [chatMcpResult, setChatMcpResult] = useState<ChatMcpResult | null>(null);
  const [uploads, setUploads] = useState<Upload[]>([]);
  const drafts = useRef(new Map<string, { text: string; file: string; uploads: Upload[] }>());
  const [sourceName, setSourceName] = useState('');
  const attached = useRef<HTMLInputElement>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const following = useRef(true);

  function restoreDraft(next?: string, submitted = false) {
    if (!submitted && (draft || uploads.length))
      drafts.current.set(pid ?? '_new', { text: draft, file: sourceName, uploads });
    else drafts.current.delete(pid ?? '_new');
    const saved = drafts.current.get(next ?? '_new');
    setDraft(saved?.text ?? '');
    setSourceName(saved?.file ?? '');
    setUploads(saved?.uploads ?? []);
    setScrolledUp(false);
  }

  const copyText = (id: string, text: string) => {
    void navigator.clipboard
      .writeText(text)
      .then(() => {
        setCopied(id);
        window.setTimeout(() => setCopied((current) => (current === id ? '' : current)), 1600);
      })
      .catch(() => setError('无法写入剪贴板，请手动复制。'));
  };

  async function importInputs(files: File[]) {
    if (!files.length) return;
    setUploads(await addUploads(uploads, files));
    requestAnimationFrame(() => input.current?.focus());
  }

  const appendFeedback = (text: string) => {
    setDraft((prev) => (prev.trim() ? `${prev.trim()}\n\n${text}` : text));
    input.current?.focus();
  };

  return {
    draft,
    setDraft,
    uploads,
    setUploads,
    sourceName,
    setSourceName,
    scrolledUp,
    setScrolledUp,
    copied,
    copyText,
    dragging,
    setDragging,
    chatMcpIntent,
    setChatMcpIntent,
    chatMcpResult,
    setChatMcpResult,
    attached,
    bottom,
    input,
    following,
    restoreDraft,
    importInputs,
    appendFeedback,
  };
}

export type ChatDraft = ReturnType<typeof useChatDraft>;
