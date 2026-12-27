import { useEffect, useState } from 'react';
import { MessageSquarePlus, Trash2 } from 'lucide-react';
import type { Sheet } from './assets';
import type { FileLineComment } from './useFileFeedback';

export function CodeBlock({
  text,
  wrap,
  filePath,
  comments,
  canComment,
  onAddComment,
  onDeleteComment,
}: {
  text: string;
  wrap: boolean;
  filePath: string;
  comments: FileLineComment[];
  canComment: boolean;
  onAddComment: (item: Omit<FileLineComment, 'id'>) => void;
  onDeleteComment: (id: string) => void;
}) {
  const [rangeStart, setRangeStart] = useState<number | null>(null);
  const [rangeEnd, setRangeEnd] = useState<number | null>(null);
  const [draft, setDraft] = useState('');

  if (text.length > 180000) {
    return <pre className={`source${wrap ? ' isWrap' : ''}`}>{text}</pre>;
  }
  const lines = text.split('\n');
  const fileComments = comments.filter((c) => c.path === filePath);
  const minSel = rangeStart != null && rangeEnd != null ? Math.min(rangeStart, rangeEnd) : null;
  const maxSel = rangeStart != null && rangeEnd != null ? Math.max(rangeStart, rangeEnd) : null;

  const handleLineClick = (lineNum: number, shiftKey: boolean) => {
    if (!canComment) return;
    if (shiftKey && rangeStart != null) {
      setRangeEnd(lineNum);
    } else if (rangeStart === lineNum && rangeEnd === lineNum) {
      setRangeStart(null);
      setRangeEnd(null);
      setDraft('');
    } else {
      setRangeStart(lineNum);
      setRangeEnd(lineNum);
    }
  };

  const saveComment = () => {
    const trimmed = draft.trim();
    if (!trimmed || minSel == null || maxSel == null) return;
    const snippet = lines
      .slice(minSel - 1, Math.min(maxSel, minSel + 3))
      .join('\n')
      .slice(0, 240);
    onAddComment({ path: filePath, startLine: minSel, endLine: maxSel, snippet, comment: trimmed });
    setRangeStart(null);
    setRangeEnd(null);
    setDraft('');
  };

  return (
    <div className={`source${wrap ? ' isWrap' : ''}`}>
      {lines.map((line, idx) => {
        const lineNum = idx + 1;
        const selected = minSel != null && maxSel != null && lineNum >= minSel && lineNum <= maxSel;
        const lineNotes = fileComments.filter((c) => c.endLine === lineNum);
        const hasComment = fileComments.some((c) => lineNum >= c.startLine && lineNum <= c.endLine);
        return (
          <div key={idx}>
            <div className={`fwCodeRow${selected ? ' isSelected' : ''}${hasComment ? ' hasComment' : ''}`}>
              <button
                type="button"
                className="fwLineBtn"
                title={canComment ? `点击评注第 ${lineNum} 行（按住 Shift 点击可选区间）` : `第 ${lineNum} 行`}
                onClick={(e) => handleLineClick(lineNum, e.shiftKey)}
              >
                {lineNum}
              </button>
              <code className="fwCodeText">{line || ' '}</code>
            </div>
            {lineNotes.map((note) => (
              <div key={note.id} className="fwInlineCommentCard">
                <span>
                  <strong>
                    L{note.startLine}
                    {note.endLine > note.startLine ? `–L${note.endLine}` : ''}
                  </strong>{' '}
                  {note.comment}
                </span>
                <button type="button" className="fwTabClose" title="删除评论" onClick={() => onDeleteComment(note.id)}>
                  <Trash2 size={12} />
                </button>
              </div>
            ))}
            {maxSel === lineNum && minSel != null && (
              <div className="fwInlineCommentBox">
                <div>
                  <strong>
                    评注 {filePath} · L{minSel}
                    {maxSel > minSel ? `–L${maxSel}` : ''}
                  </strong>
                  <small style={{ marginLeft: 8, opacity: 0.7 }}>提示：Shift+点击其他行号可扩展区间</small>
                </div>
                <textarea
                  rows={2}
                  autoFocus
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  placeholder="输入针对这段代码的修改建议或疑问…"
                />
                <div className="fwInlineCommentActions">
                  <button
                    type="button"
                    className="minor"
                    onClick={() => {
                      setRangeStart(null);
                      setRangeEnd(null);
                      setDraft('');
                    }}
                  >
                    取消
                  </button>
                  <button type="button" className="minor isPrimary" disabled={!draft.trim()} onClick={saveComment}>
                    <MessageSquarePlus size={12} /> 保存行评
                  </button>
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function SheetPreview({ sheets }: { sheets: Sheet[] }) {
  const [selected, setSelected] = useState(0);
  const table = sheets[selected] ?? sheets[0];
  if (!table) return null;
  return (
    <div className="scroll paneSheet">
      {sheets.length > 1 && (
        <div className="paneSheetTabs">
          {sheets.map((s, i) => (
            <button
              key={s.name + i}
              type="button"
              className={selected === i ? 'isActive' : ''}
              onClick={() => setSelected(i)}
            >
              {s.name} ({s.count})
            </button>
          ))}
        </div>
      )}
      <div className="paneSheetScroll">
        <table>
          <thead>
            <tr>
              {table.rows[0]?.map((cell, i) => (
                <th key={i}>{cell}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.slice(1).map((row, i) => (
              <tr key={i}>
                {row.map((cell, j) => (
                  <td key={j}>{cell}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function PdfPreview({ dataUrl, title }: { dataUrl: string; title: string }) {
  const [blobUrl, setBlobUrl] = useState('');
  useEffect(() => {
    const base64 = dataUrl.split(',')[1] ?? '';
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    setBlobUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [dataUrl]);

  if (!blobUrl) return <div className="fwLoading">正在加载 PDF…</div>;
  return <iframe className="fwPdfFrame" src={blobUrl} title={title} />;
}
