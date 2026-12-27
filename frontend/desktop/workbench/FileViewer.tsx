import {
  ArrowUpRight,
  Check,
  ChevronLeft,
  Code2,
  Copy,
  Crosshair,
  Download,
  Eye,
  FileText,
  Monitor,
  Quote,
  RotateCw,
  Send,
  ShieldCheck,
  Smartphone,
  WrapText,
  X,
} from 'lucide-react';
import { useRunContext } from '../../studio/RunContext';
import { reason } from '../bridge';
import { MarkdownBody } from '../MarkdownBody';
import { agentCall } from '../assistant/session';
import { fileIcon, fmtSize, inferKindFromPath, type OpenedFile } from './assets';
import { fileTabKey, type WorkbenchFiles } from './useWorkbenchFiles';
import { CodeBlock, SheetPreview, PdfPreview } from './FileContents';
import { HtmlPreviewFrame } from './HtmlPreviewFrame';
import type { FileFeedback } from './useFileFeedback';
import type { Preview } from './LivePreview';

export function FileViewer({
  file,
  files,
  preview,
  feedback,
}: {
  file: OpenedFile;
  files: WorkbenchFiles;
  preview: Preview;
  feedback: FileFeedback;
}) {
  const { project, currentRun: run } = useRunContext();
  const { rawAsset, openTabs, activeKey, setActiveKey, closeTab, setFile, version, reload, renderMode, setRenderMode } =
    files;
  const { viewport, setViewport, wrap, setWrap, copied, setCopied, previewError, setPreviewError } = preview;
  const {
    lineComments,
    setLineComments,
    scopePreview,
    scopeBusy,
    designMode,
    setDesignMode,
    selectedEl,
    setSelectedEl,
    designNote,
    setDesignNote,
    sendDesignSelection,
    handleDispatchLineComments,
    onComposeFeedback,
  } = feedback;
  const isHtmlFile = /\.(?:html|htm)$/i.test(file.path);
  const asset = rawAsset.value !== undefined ? inferKindFromPath(file.path, rawAsset.value) : null;
  const isPreviewable =
    isHtmlFile ||
    (asset &&
      (asset.kind === 'html' ||
        asset.kind === 'markdown' ||
        asset.kind === 'table' ||
        (asset.kind === 'image' && Boolean(asset.text))));
  const formattedText =
    asset?.kind === 'json' && asset.text
      ? (() => {
          try {
            return JSON.stringify(JSON.parse(asset.text), null, 2);
          } catch {
            return asset.text;
          }
        })()
      : asset?.text;
  const copyable = Boolean(formattedText);
  const Icon = fileIcon(file.path);

  return (
    <div className="fwViewer">
      {openTabs.length > 0 && (
        <div className="fwTabBar" role="tablist" aria-label="已打开文件标签">
          {openTabs.map((t) => {
            const key = fileTabKey(t);
            const isAct = key === activeKey;
            const shortName = t.path.split(/[\\/]/).at(-1) || t.path;
            return (
              <div key={key} className={`fwTabItem${isAct ? ' isActive' : ''}`}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={isAct}
                  className="fwTabLabel"
                  style={{ border: 0, background: 'transparent', color: 'inherit', padding: 0, cursor: 'pointer' }}
                  title={t.path}
                  onClick={() => setActiveKey(key)}
                >
                  {shortName}
                </button>
                <button
                  type="button"
                  className="fwTabClose"
                  aria-label={`关闭 ${shortName}`}
                  onClick={() => closeTab(key)}
                >
                  <X size={11} />
                </button>
              </div>
            );
          })}
        </div>
      )}
      <div className="fwBar">
        <button type="button" onClick={() => setFile(undefined)} title="返回文件列表">
          <ChevronLeft />
        </button>
        <Icon className="fwBarIcon" />
        <span className="fwBarPath" title={file.path}>
          {file.path}
        </span>
        {asset?.size != null && <small className="fwBarSize mono">{fmtSize(asset.size)}</small>}
        {onComposeFeedback && (
          <button
            type="button"
            title="将此文件路径引用到主对话"
            onClick={() => onComposeFeedback(`请结合文件 \`${file.path}\` 协助处理：`)}
          >
            <Quote size={13} />
          </button>
        )}

        {isPreviewable && (
          <div className="fwSeg" role="tablist" aria-label="显示模式">
            <button
              type="button"
              role="tab"
              aria-selected={renderMode === 'preview'}
              className={renderMode === 'preview' ? 'isActive' : ''}
              onClick={() => setRenderMode('preview')}
            >
              <Eye />
              预览
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={renderMode === 'source'}
              className={renderMode === 'source' ? 'isActive' : ''}
              onClick={() => setRenderMode('source')}
            >
              <Code2 />
              源码
            </button>
          </div>
        )}

        {(isHtmlFile || asset?.kind === 'html') && renderMode === 'preview' && (
          <>
            <button
              type="button"
              className={designMode ? 'isActive' : ''}
              title="Design Mode：点选页面元素并回传上下文微调"
              aria-pressed={designMode}
              onClick={() => {
                setDesignMode((v) => !v);
                if (designMode) setSelectedEl(null);
              }}
            >
              <Crosshair />
            </button>
            <div className="fwSeg">
              <button
                type="button"
                className={viewport === 'desktop' ? 'isActive' : ''}
                title="桌面宽度"
                onClick={() => setViewport('desktop')}
              >
                <Monitor />
              </button>
              <button
                type="button"
                className={viewport === 'mobile' ? 'isActive' : ''}
                title="手机宽度 (390px)"
                onClick={() => setViewport('mobile')}
              >
                <Smartphone />
              </button>
            </div>
          </>
        )}

        {copyable && (!isPreviewable || renderMode === 'source') && (
          <button type="button" className={wrap ? 'isActive' : ''} title="自动换行" onClick={() => setWrap((v) => !v)}>
            <WrapText />
          </button>
        )}

        {copyable && (
          <button
            type="button"
            title={copied ? '已复制' : '复制'}
            onClick={() =>
              void navigator.clipboard.writeText(formattedText!).then(() => {
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1400);
              })
            }
          >
            {copied ? <Check /> : <Copy />}
          </button>
        )}

        {file.type === 'chat' && file.owner && file.turnId && asset?.kind === 'html' && (
          <button
            type="button"
            title="独立窗口打开"
            onClick={() =>
              void agentCall(file.owner!, 'preview', { id: file.turnId, path: file.path }).catch((e) =>
                setPreviewError(reason(e)),
              )
            }
          >
            <ArrowUpRight />
          </button>
        )}

        {file.type === 'chat' && file.owner && file.turnId && file.fileId && (
          <button
            type="button"
            title="导出文件"
            onClick={() => void agentCall(file.owner!, 'export', { id: file.turnId, fileId: file.fileId })}
          >
            <Download />
          </button>
        )}

        <button type="button" title="刷新" onClick={() => reload((v) => v + 1)}>
          <RotateCw />
        </button>
      </div>

      {file.path.includes('/') && (
        <div className="fwBreadcrumbs" aria-label="文件路径面包屑">
          {file.path.split('/').map((seg, idx, arr) => (
            <span key={idx}>
              {idx > 0 && ' / '}
              {idx === arr.length - 1 ? <strong>{seg}</strong> : seg}
            </span>
          ))}
        </div>
      )}

      {lineComments.length > 0 && onComposeFeedback && (
        <div className="fwCommentBar" data-testid="file-line-comments-bar">
          <span>已累积 {lineComments.length} 条源码行评</span>
          <div className="grow" />
          <button type="button" className="minor" onClick={() => setLineComments([])}>
            清空
          </button>
          {run && (
            <button
              type="button"
              className="minor"
              disabled={scopeBusy}
              onClick={() => void handleDispatchLineComments(true)}
              title="调用后端 /micro-iterate/scope 签发受控微调作用域后回传"
            >
              <ShieldCheck size={12} /> {scopeBusy ? '签发中…' : '签发微调作用域并回传'}
            </button>
          )}
          <button type="button" className="minor isPrimary" onClick={() => void handleDispatchLineComments(false)}>
            <Send size={12} /> 引用回对话
          </button>
        </div>
      )}

      {scopePreview && (
        <div className="fwScopeBanner" data-testid="micro-iterate-scope-banner">
          <strong>
            <ShieldCheck size={12} style={{ verticalAlign: '-2px', marginRight: 4 }} />
            已签发受控微调作用域：{scopePreview.confirmedScopeId}
          </strong>
          <small className="mono">
            授权写入范围：{scopePreview.allowedWritePaths.join('、') || '按评论文件限定'}
            {scopePreview.invalidatesDownstream?.length
              ? ` · 修改后将自动作废下游：${scopePreview.invalidatesDownstream.join('、')}`
              : ''}
          </small>
        </div>
      )}

      {previewError && <p className="inset alert">{previewError}</p>}

      {selectedEl && (
        <div className="fwDesignDrawer" data-testid="design-mode-drawer">
          <div className="fwDesignHead">
            <Crosshair size={13} />
            <code className="mono">{selectedEl.selector || selectedEl.tagName}</code>
            <div className="grow" />
            <button type="button" title="取消选择" onClick={() => setSelectedEl(null)}>
              <X size={13} />
            </button>
          </div>
          {selectedEl.text && <div className="fwDesignMeta">文本：{selectedEl.text}</div>}
          <div className="fwDesignActions">
            <input
              type="text"
              aria-label="对选中元素的修改要求"
              value={designNote}
              onChange={(e) => setDesignNote(e.target.value)}
              placeholder="输入对这个元素的修改意见，回车回传给 Agent…"
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  sendDesignSelection();
                }
              }}
            />
            {onComposeFeedback && (
              <button type="button" className="minor isPrimary" onClick={sendDesignSelection}>
                <Send size={12} />
                带上下文微调
              </button>
            )}
          </div>
        </div>
      )}

      {isHtmlFile && renderMode === 'preview' && (file.type === 'chat' || file.type === 'disk') ? (
        <div className={`fwWebStage${viewport === 'mobile' ? ' isMobile' : ''}`}>
          <HtmlPreviewFrame
            file={file}
            projectId={project?.id}
            html={asset?.text ?? ''}
            title={file.path}
            reloadKey={version}
            designMode={designMode}
            onElementSelect={setSelectedEl}
          />
        </div>
      ) : rawAsset.error ? (
        <p className="inset alert">{rawAsset.error}</p>
      ) : !asset ? (
        <div className="fwLoading">读取中…</div>
      ) : asset.kind === 'html' && renderMode === 'preview' ? (
        <div className={`fwWebStage${viewport === 'mobile' ? ' isMobile' : ''}`}>
          <HtmlPreviewFrame
            file={file}
            projectId={project?.id}
            html={asset.text ?? ''}
            title={file.path}
            reloadKey={version}
            designMode={designMode}
            onElementSelect={setSelectedEl}
          />
        </div>
      ) : asset.kind === 'image' && renderMode === 'preview' && asset.dataUrl ? (
        <div className="scroll fwImageStage">
          <img src={asset.dataUrl} alt={file.path} />
        </div>
      ) : asset.kind === 'pdf' && asset.dataUrl ? (
        <PdfPreview dataUrl={asset.dataUrl} title={file.path} />
      ) : asset.kind === 'video' && asset.dataUrl ? (
        <div className="fwMediaStage">
          <video controls src={asset.dataUrl} />
        </div>
      ) : asset.kind === 'audio' && asset.dataUrl ? (
        <div className="fwMediaStage">
          <audio controls src={asset.dataUrl} />
        </div>
      ) : asset.kind === 'table' && renderMode === 'preview' && asset.sheets ? (
        <SheetPreview sheets={asset.sheets} />
      ) : asset.kind === 'markdown' && renderMode === 'preview' ? (
        <div className="scroll fwMarkdownStage">
          <MarkdownBody text={asset.text ?? ''} />
        </div>
      ) : asset.kind === 'binary' ? (
        <div className="fwBinaryCard">
          <FileText />
          <strong>{file.path}</strong>
          <p>{asset.note || '二进制文件'}</p>
          {asset.size != null && <small className="mono">{fmtSize(asset.size)}</small>}
        </div>
      ) : (
        <CodeBlock
          text={formattedText ?? ''}
          wrap={wrap}
          filePath={file.path}
          comments={lineComments}
          canComment={Boolean(onComposeFeedback)}
          onAddComment={(item) =>
            setLineComments((prev) => [...prev, { ...item, id: `lc-${Date.now()}-${prev.length}` }])
          }
          onDeleteComment={(id) => setLineComments((prev) => prev.filter((c) => c.id !== id))}
        />
      )}

      {asset?.truncated && !(asset.kind === 'html' && renderMode === 'preview') && (
        <p className="paneFootnote">仅显示前部内容，可导出保存完整文件。</p>
      )}
    </div>
  );
}
