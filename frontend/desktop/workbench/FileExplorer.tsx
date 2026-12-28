import { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  ChevronRight,
  Eye,
  FileCode2,
  FileText,
  Folder,
  FolderArchive,
  FolderOpen,
  Globe,
  MonitorPlay,
  Play,
  RotateCw,
  Search,
  Sparkles,
  Square,
} from 'lucide-react';
import { partitionArtifacts } from '../../shared/artifact-catalog';
import { useRunContext } from '../../studio/RunContext';
import { desktop } from '../bridge';
import { fileIcon, fmtSize } from './assets';
import { useRead, type WorkbenchFiles } from './useWorkbenchFiles';
import type { Preview } from './LivePreview';

type Entry = { name: string; folder: boolean };

function DirectoryTree({
  projectId,
  dir,
  path = '',
  filter = '',
  open,
}: {
  projectId?: string;
  dir: string;
  path?: string;
  filter?: string;
  open: (name: string) => void;
}) {
  const [expanded, setExpanded] = useState<string[]>([]);
  const files = useRead(dir + ':' + path, () => desktop<Entry[]>('ls', { projectId, path }));
  const query = filter.trim().toLowerCase();
  const visible = useMemo(() => {
    if (!files.value) return undefined;
    if (!query || path) return files.value;
    return files.value.filter((f) => f.folder || f.name.toLowerCase().includes(query));
  }, [files.value, query, path]);

  return (
    <div className="tree">
      {files.error ? (
        <p className="alert">{files.error}</p>
      ) : (
        (visible?.map((f) => {
          const name = path ? path + '/' + f.name : f.name;
          const active = expanded.includes(name);
          const Icon = f.folder ? (active ? FolderOpen : Folder) : fileIcon(f.name);
          return (
            <div key={name}>
              <button
                type="button"
                className="row"
                onClick={() =>
                  f.folder ? setExpanded(active ? expanded.filter((n) => n !== name) : [...expanded, name]) : open(name)
                }
              >
                <Icon />
                <span>{f.name}</span>
                {f.folder && <ChevronRight className={active ? 'treeCaret open' : 'treeCaret'} />}
              </button>
              {active && <DirectoryTree projectId={projectId} dir={dir} path={name} filter={filter} open={open} />}
            </div>
          );
        }) ?? <p className="emptyNote">正在读取…</p>)
      )}
      {visible?.length === 0 && <p className="emptyNote">{query ? '没有匹配的文件' : '空目录'}</p>}
    </div>
  );
}

export function FileExplorer({
  dir,
  pick,
  files,
  preview,
}: {
  dir?: string;
  pick: () => void;
  files: WorkbenchFiles;
  preview: Preview;
}) {
  const { project, currentRun: run, automatic } = useRunContext();
  const {
    version,
    reload,
    category,
    setCategory,
    filter,
    setFilter,
    setRenderMode,
    setFile,
    chatFiles,
    chatWebPages,
    manifest,
  } = files;
  const { livePreviewUrl, toggleLivePreview, previewBusy, previewError, openLocalhostUrl, customUrl, setCustomUrl } =
    preview;
  const showOutputs = category === 'all' || category === 'outputs';
  const showWeb = category === 'all' || category === 'web';
  const showDisk = category === 'all' || category === 'disk';
  const showDocs = category === 'all' || category === 'docs';
  const q = filter.trim().toLowerCase();
  const filteredChatFiles = q ? chatFiles.filter((c) => c.item.path.toLowerCase().includes(q)) : chatFiles;

  const { primaryDocs, internalDocs } = useMemo(() => {
    const raw = (run?.artifacts ?? []).filter((a) => !a.versionOf);
    const { primary, code, internal } = partitionArtifacts(raw);
    const match = (label: string, name: string) =>
      !q || label.toLowerCase().includes(q) || name.toLowerCase().includes(q);
    return {
      primaryDocs: [...primary, ...code].filter(({ item, meta }) => match(meta.label, item.name)),
      internalDocs: internal.filter(({ item, meta }) => match(meta.label, item.name)),
    };
  }, [run?.artifacts, q]);

  const { archiveSourceFiles, archiveInternalFiles } = useMemo(() => {
    const all = manifest.value?.files ?? [];
    const match = (p: string) => !q || p.toLowerCase().includes(q);
    return {
      archiveSourceFiles: all.filter((f) => f.category === 'source' && match(f.path)),
      archiveInternalFiles: all.filter((f) => f.category !== 'source' && match(f.path)),
    };
  }, [manifest.value?.files, q]);

  return (
    <div className="scroll padded fwExplorer">
      <div className="fwTopControls">
        <div className="fwFilterPills" role="tablist" aria-label="文件分类">
          {(
            [
              ['all', '全部'],
              ['outputs', `产出${chatFiles.length ? ` ${chatFiles.length}` : ''}`],
              ['web', '网页'],
              ['disk', '目录'],
              ['docs', '文档'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={category === id}
              className={category === id ? 'isActive' : ''}
              onClick={() => setCategory(id)}
            >
              {label}
            </button>
          ))}
        </div>
        <label className="fileFilter fwSearchBox">
          <Search />
          <input
            type="search"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="搜索文件或输入 localhost 端口…"
            aria-label="筛选文件"
          />
        </label>
      </div>

      {previewError && <p className="alert">{previewError}</p>}

      {/* Web & Live App Preview Section */}
      {showWeb && (livePreviewUrl || automatic?.previewAvailable || chatWebPages.length > 0 || category === 'web') && (
        <section className="fileSection fwWebCard">
          <div className="subhead">
            <strong className="sectionTitleWithIcon">
              <Globe />
              网页预览
            </strong>
            {(livePreviewUrl || automatic?.previewAvailable) && (
              <button
                type="button"
                className="fwLiveBtn"
                disabled={previewBusy}
                onClick={() => void toggleLivePreview()}
              >
                {livePreviewUrl ? <Square /> : <Play />}
                {livePreviewUrl ? '停止服务' : '启动应用预览'}
              </button>
            )}
          </div>

          {livePreviewUrl && (
            <button
              type="button"
              className="row chatFileRow fwLiveRow"
              onClick={() => setFile({ type: 'live-url', path: livePreviewUrl, url: livePreviewUrl })}
            >
              <MonitorPlay />
              <span className="chatFileMeta">
                <b>运行中应用预览</b>
                <small className="mono">{livePreviewUrl}</small>
              </span>
              <ArrowUpRight className="fwRowArrow" />
            </button>
          )}

          {chatWebPages.map(({ item, turnId, owner }) => (
            <button
              key={item.id}
              type="button"
              className="row chatFileRow"
              onClick={() => {
                setRenderMode('preview');
                setFile({ type: 'chat', path: item.path, turnId, fileId: item.id, owner });
              }}
            >
              <Globe />
              <span className="chatFileMeta">
                <b>{item.path}</b>
                <small>点击直接在右侧渲染网页</small>
              </span>
              <Eye className="fwRowArrow" />
            </button>
          ))}

          {category === 'web' && (
            <form
              className="fwUrlForm"
              onSubmit={(e) => {
                e.preventDefault();
                openLocalhostUrl();
              }}
            >
              <input
                type="text"
                value={customUrl}
                onChange={(e) => setCustomUrl(e.target.value)}
                placeholder="输入本机地址，如 localhost:3000"
                aria-label="本机预览地址"
              />
              <button type="submit" className="minor">
                打开
              </button>
            </form>
          )}
        </section>
      )}

      {/* Chat Produced Files */}
      {showOutputs && filteredChatFiles.length > 0 && (
        <section className="fileSection">
          <div className="subhead">
            <strong className="sectionTitleWithIcon">
              <Sparkles />
              对话产出
            </strong>
            <small>{filteredChatFiles.length}</small>
          </div>
          <div className="chatFileList">
            {filteredChatFiles.map(({ item, turnId, owner }) => {
              const Icon = fileIcon(item.path);
              return (
                <button
                  key={item.id}
                  type="button"
                  className="row chatFileRow"
                  onClick={() => {
                    setRenderMode('preview');
                    setFile({ type: 'chat', path: item.path, turnId, fileId: item.id, owner });
                  }}
                >
                  <Icon />
                  <span className="chatFileMeta">
                    <b>{item.path}</b>
                    <small>
                      {fmtSize(item.size)} · {item.check.summary}
                      {item.version > 1 ? ` · v${item.version}` : ''}
                    </small>
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Local Folder */}
      {showDisk && (
        <section className="fileSection">
          <div className="subhead">
            <strong>本地目录</strong>
            {dir && (
              <button type="button" title="刷新目录" onClick={() => reload((v) => v + 1)}>
                <RotateCw />
              </button>
            )}
          </div>
          {dir ? (
            <DirectoryTree
              key={version}
              dir={dir}
              projectId={project?.id}
              filter={filter}
              open={(path) => {
                setRenderMode('preview');
                setFile({ path, type: 'disk' });
              }}
            />
          ) : (
            <div className="emptyCard">
              <p>选择本地目录后，可直接预览代码、网页、图片、PDF 与表格。</p>
              <button type="button" className="minor" onClick={pick}>
                <FolderOpen />
                打开目录
              </button>
            </div>
          )}
        </section>
      )}

      {/* Project Docs & Delivery Archive — Human-Readable First, Internal Files Collapsed */}
      {showDocs && project && (
        <section className="fileSection">
          <div className="subhead">
            <strong>项目文档</strong>
            <small>{primaryDocs.length + 1}</small>
          </div>
          <div className="chatFileList">
            <button
              type="button"
              className="row chatFileRow"
              onClick={() => {
                setRenderMode('preview');
                setFile({ type: 'source', path: project.source?.filename ?? '需求.md' });
              }}
            >
              <FileText />
              <span className="chatFileMeta">
                <b>原始需求文档</b>
                <small>{project.source?.filename ?? 'requirements.md'}</small>
              </span>
            </button>
            {primaryDocs.map(({ item, meta }) => {
              const Icon = fileIcon(item.name);
              return (
                <button
                  key={item.name}
                  type="button"
                  className="row chatFileRow"
                  title={`${meta.label}（${item.name}）`}
                  onClick={() => {
                    setRenderMode('preview');
                    setFile({ type: 'artifact', path: item.name });
                  }}
                >
                  <Icon />
                  <span className="chatFileMeta">
                    <b>{meta.label}</b>
                    <small>{meta.description}</small>
                  </span>
                  <span className="fwDocPill">{meta.badge}</span>
                </button>
              );
            })}
          </div>

          {archiveSourceFiles.length > 0 && (
            <details className="fwGroupDrawer" open={Boolean(q) || archiveSourceFiles.length <= 8}>
              <summary>
                <FileCode2 size={13} />
                <span>交付业务源码</span>
                <small>{archiveSourceFiles.length}</small>
              </summary>
              <div className="fwGroupBody">
                {archiveSourceFiles.map((f) => {
                  const Icon = fileIcon(f.path);
                  return (
                    <button
                      key={f.path}
                      type="button"
                      className="row"
                      onClick={() => {
                        setRenderMode('preview');
                        setFile({ type: 'zip', path: f.path });
                      }}
                    >
                      <Icon />
                      <span>{f.path}</span>
                    </button>
                  );
                })}
              </div>
            </details>
          )}

          {(internalDocs.length > 0 || archiveInternalFiles.length > 0) && (
            <details className="fwInternalDrawer" open={Boolean(q)}>
              <summary>
                <FolderArchive size={13} />
                <span>内部过程文件与原始数据</span>
                <small>{internalDocs.length + archiveInternalFiles.length}</small>
              </summary>
              <div className="fwGroupBody">
                {internalDocs.map(({ item, meta }) => {
                  const Icon = fileIcon(item.name);
                  return (
                    <button
                      key={item.name}
                      type="button"
                      className="row fwInternalRow"
                      title={item.name}
                      onClick={() => {
                        setRenderMode('preview');
                        setFile({ type: 'artifact', path: item.name });
                      }}
                    >
                      <Icon />
                      <span className="chatFileMeta">
                        <b>{meta.label}</b>
                        <small className="mono">{item.name}</small>
                      </span>
                    </button>
                  );
                })}
                {archiveInternalFiles.map((f) => {
                  const Icon = fileIcon(f.path);
                  return (
                    <button
                      key={f.path}
                      type="button"
                      className="row fwInternalRow"
                      onClick={() => {
                        setRenderMode('preview');
                        setFile({ type: 'zip', path: f.path });
                      }}
                    >
                      <Icon />
                      <span>{f.path}</span>
                    </button>
                  );
                })}
              </div>
            </details>
          )}
        </section>
      )}
    </div>
  );
}
