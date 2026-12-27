import { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  ChevronRight,
  Eye,
  FileText,
  Folder,
  FolderOpen,
  Globe,
  MonitorPlay,
  Play,
  RotateCw,
  Search,
  Sparkles,
  Square,
} from 'lucide-react';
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

      {/* Project Docs & Delivery Archive */}
      {showDocs && project && (
        <section className="fileSection">
          <div className="subhead">
            <strong>项目与交付</strong>
          </div>
          <button
            type="button"
            className="row"
            onClick={() => {
              setRenderMode('preview');
              setFile({ type: 'source', path: project.source?.filename ?? '需求.md' });
            }}
          >
            <FileText />
            <span>{project.source?.filename ?? '需求原文'}</span>
          </button>
          {run?.artifacts
            ?.filter((a) => !q || a.name.toLowerCase().includes(q))
            .map((a) => {
              const Icon = fileIcon(a.name);
              return (
                <button
                  key={a.name}
                  type="button"
                  className="row"
                  onClick={() => {
                    setRenderMode('preview');
                    setFile({ type: 'artifact', path: a.name });
                  }}
                >
                  <Icon />
                  <span>{a.name}</span>
                </button>
              );
            })}
          {manifest.value?.files
            .filter((f) => !q || f.path.toLowerCase().includes(q))
            .map((f) => {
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
        </section>
      )}
    </div>
  );
}
