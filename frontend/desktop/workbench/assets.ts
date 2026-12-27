import { FileCode2, FileJson, FileSpreadsheet, FileText, Film, Globe, Image as ImageIcon, Music } from 'lucide-react';

export type Sheet = { name: string; rows: string[][]; count: number };

export type DiskAssetPayload = {
  kind: 'image' | 'pdf' | 'audio' | 'video' | 'html' | 'markdown' | 'json' | 'table' | 'code' | 'binary';
  mime?: string;
  ext?: string;
  size?: number;
  dataUrl?: string;
  text?: string;
  truncated?: boolean;
  sheets?: Sheet[];
  note?: string;
};

export type ChatArtifactPayload = {
  text?: string;
  url?: string;
  truncated?: boolean;
  sheets?: Sheet[];
};

export type OpenedFile = {
  path: string;
  type: 'disk' | 'zip' | 'artifact' | 'source' | 'chat' | 'live-url';
  turnId?: string;
  fileId?: string;
  owner?: string;
  url?: string;
};

export const fmtSize = (n?: number) => {
  if (n == null) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
};

function extOf(p: string) {
  const idx = p.lastIndexOf('.');
  return idx >= 0 ? p.slice(idx).toLowerCase() : '';
}

export function fileIcon(p: string) {
  const ext = extOf(p);
  if (ext === '.html' || ext === '.htm') return Globe;
  if (['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.ico', '.bmp', '.avif'].includes(ext)) return ImageIcon;
  if (['.csv', '.tsv', '.xlsx', '.xls'].includes(ext)) return FileSpreadsheet;
  if (ext === '.json') return FileJson;
  if (['.mp4', '.webm', '.mov'].includes(ext)) return Film;
  if (['.mp3', '.wav', '.ogg', '.m4a'].includes(ext)) return Music;
  if (['.md', '.mdx', '.txt', '.pdf', '.docx'].includes(ext)) return FileText;
  return FileCode2;
}

export function inferKindFromPath(p: string, raw: string | ChatArtifactPayload | DiskAssetPayload): DiskAssetPayload {
  if (typeof raw === 'object' && raw !== null && 'kind' in raw) {
    return raw as DiskAssetPayload;
  }
  const ext = extOf(p);
  if (typeof raw === 'object' && raw !== null) {
    const art = raw as ChatArtifactPayload;
    if (art.url?.startsWith('data:image/')) {
      return { kind: 'image', dataUrl: art.url, text: art.text };
    }
    if (art.url?.startsWith('data:application/pdf')) {
      return { kind: 'pdf', dataUrl: art.url };
    }
    if (art.sheets) {
      return { kind: 'table', sheets: art.sheets, text: art.text, truncated: art.truncated };
    }
    const text = art.text ?? '';
    if (ext === '.html' || ext === '.htm') return { kind: 'html', text, truncated: art.truncated };
    if (ext === '.md' || ext === '.mdx') return { kind: 'markdown', text, truncated: art.truncated };
    if (ext === '.json') return { kind: 'json', text, truncated: art.truncated };
    return { kind: 'code', ext, text, truncated: art.truncated };
  }
  const text = typeof raw === 'string' ? raw : '';
  if (ext === '.html' || ext === '.htm') return { kind: 'html', text };
  if (ext === '.md' || ext === '.mdx') return { kind: 'markdown', text };
  if (ext === '.json') return { kind: 'json', text };
  if (ext === '.svg' && text.trimStart().startsWith('<svg')) {
    return {
      kind: 'image',
      mime: 'image/svg+xml',
      dataUrl: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(text),
      text,
    };
  }
  return { kind: 'code', ext, text };
}
