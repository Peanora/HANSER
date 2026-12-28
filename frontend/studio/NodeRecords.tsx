import { safeTrace } from '../../lib/agentic/diagnostics.mjs';
import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Download, History, Search } from 'lucide-react';
import { describeArtifact } from '../shared/artifact-catalog';
import { buildCleanLogRows } from '../shared/log-stream';
import { studioApi, formatDuration, formatTime, renderMarkdownHtml } from './api';
import { useArtifactContent } from './useArtifactContent';
import type { NodePromptEntry, NodeHandoffContract, NodeTrace, RunArtifact, RunRecord, SseEventFrame } from './types';
import { stageName } from './ExecutionFlowChart';

const pretty = (value: unknown) => safeTrace(JSON.stringify(value, null, 2));

function Handoff({ data, select }: { data: NodeHandoffContract; select: (id: string) => void }) {
  return <section className="tf-handoff">
    <div className="tf-transfer"><button type="button" onClick={() => select(data.fromNode)}>{stageName(data.fromNode)}</button>
      <ArrowRight size={16} /><button type="button" onClick={() => select(data.toNode)}>{stageName(data.toNode)}</button></div>
    <p>{safeTrace(data.summary)}</p>
    {!!data.keyDecisions?.length && <details><summary>关键决定（{data.keyDecisions.length}）</summary>
      <ul>{data.keyDecisions.map((d, i) => <li key={i}>{safeTrace(d)}</li>)}</ul></details>}
    {!!data.constraints?.length && <details><summary>限制条件（{data.constraints.length}）</summary>
      <ul>{data.constraints.map((item, i) => <li key={i}>
        {safeTrace(typeof item === 'string' ? item : item?.criterion || item?.key)}
      </li>)}</ul></details>}
    {data.artifactHashes && Object.keys(data.artifactHashes).length > 0 && <details><summary>交接文件指纹</summary>
      <pre className="tf-code">{pretty(data.artifactHashes)}</pre></details>}
    {data.nextPromptPreview && <details><summary>预计传给下游的提示词</summary><pre className="tf-code">{safeTrace(data.nextPromptPreview)}</pre></details>}
  </section>;
}

function PromptBody({ current }: { current: NodePromptEntry }) {
  return <>
      <div className="tf-meta">
        <span>{current.role}</span><span>{formatTime(current.time)}</span>
        {current.durationMs != null && <span>{formatDuration(current.durationMs)}</span>}
        {current.inputTokens != null && <span>输入 {current.inputTokens.toLocaleString()} tokens</span>}
        {current.outputTokens != null && <span>输出 {current.outputTokens.toLocaleString()} tokens</span>}
      </div>
      {current.error && <div className="tf-failure">{safeTrace(current.error)}</div>}
      <details open><summary>任务与上下文（User）</summary><pre className="tf-code">{safeTrace(current.userPrompt) || '无用户消息'}</pre></details>
      <details><summary>角色指令（System）</summary><pre className="tf-code">{safeTrace(current.systemPrompt) || '无系统消息'}</pre></details>
      {!!current.exchanges?.length && <details><summary>工具与对话片段</summary>
        {current.exchanges.map((x, i) => <div key={i}><b>{x.name || x.role}</b>　{x.chars} 字符<pre className="tf-code">{safeTrace(x.preview)}</pre></div>)}
      </details>}
      {current.responsePreview && <details><summary>模型输出与工具调用摘要</summary><pre className="tf-code">{safeTrace(current.responsePreview)}</pre></details>}
  </>;
}

function SavedPrompts({ node, run }: { node: NodeTrace; run: RunRecord }) {
  const previews = node.promptsSent ?? [];
  const saved = node.promptIndex ?? [];
  const catalog = new Map<number, Pick<NodePromptEntry, 'callIndex' | 'purpose' | 'model'>>(previews.map(p => [p.callIndex, p]));
  for (const p of saved) catalog.set(p.callIndex, p);
  const entries = [...catalog.values()].sort((a, b) => b.callIndex - a.callIndex);
  const [call, setCall] = useState(0);
  const [loaded, setLoaded] = useState<NodePromptEntry | null>(null);
  const [error, setError] = useState('');
  const index = call || entries[0]?.callIndex;
  const canLoad = saved.some(p => p.callIndex === index);
  const current = loaded?.callIndex === index ? loaded : previews.find(p => p.callIndex === index);
  useEffect(() => {
    setError('');
    if (!call || !canLoad) return;
    const controller = new AbortController();
    studioApi.getPrompt(run.projectId, run.id, node.nodeId, call, controller.signal)
      .then(({ prompt }) => { if (!controller.signal.aborted) setLoaded(prompt); })
      .catch(() => { if (!controller.signal.aborted) setError('本次完整提示词读取失败，可重新选择记录。'); });
    return () => controller.abort();
  }, [run.projectId, run.id, node.nodeId, call, canLoad]);

  return <>
    <div className="tf-heading-line"><h3>实际调用的提示词</h3>
      <small>共 {node.promptCount ?? entries.length} 次{(node.promptCount ?? 0) > entries.length ? ' · 可查看 ' + entries.length + ' 次' : ''}</small>
    </div>
    {entries.length > 0 ? <section className="tf-prompt">
      <select aria-label="选择模型调用" value={call} onChange={e => setCall(Number(e.target.value))}>
        <option value={0}>最新调用 · #{entries[0].callIndex}　{entries[0].purpose}</option>
        {entries.map(p => <option key={p.callIndex} value={p.callIndex}>#{p.callIndex}　{p.purpose}　{p.model}</option>)}
      </select>
      {error && <p role="alert" className="tf-note">{error}</p>}
      {current ? <>
        {current.truncated && !current.fullPrompt && canLoad && !call && <button type="button" className="tf-load-full"
          onClick={() => setCall(index)}>展开完整提示词</button>}
        {current.fullPrompt && <p className="tf-note">已读取本次 System 和 User 全文。敏感值已遮盖，工具交互与输出保留摘要。</p>}
        {current.truncated && !current.fullPrompt && <p className="tf-note">当前为摘要，原请求含 {current.messageCount} 条消息。{!canLoad && '此记录未保存全文。'}</p>}
        <PromptBody current={current} />
      </> : !error && <p role="status" className="tf-note">正在读取本次调用…</p>}
    </section> : <p className="tf-note">此节点暂无可查看的模型请求。</p>}
  </>;
}

export function ContextPane({ run, node, traces, select }: { run: RunRecord; node: NodeTrace; traces: Record<string, NodeTrace>; select: (id: string) => void }) {
  const incoming = Object.values(traces).filter(t => t.handoffToNext?.toNode === node.nodeId);
  return <div data-testid="inspector-context-pane" className="tf-context">
    <h3>上游输入</h3>
    {incoming.map(t => <Handoff key={t.nodeId} data={t.handoffToNext!} select={select} />)}
    {node.inputContext ? <details className="tf-fold"><summary>本节点输入数据</summary><pre className="tf-code">{pretty(node.inputContext)}</pre></details>
      : !incoming.length && <p>没有保存上游交接数据。</p>}
    <SavedPrompts run={run} node={node} />
    {node.handoffToNext && <><h3>下游交接</h3><Handoff data={node.handoffToNext} select={select} /></>}
  </div>;
}

export function NodeLogs({ node, sseEvents = [] }: { node: NodeTrace; sseEvents?: SseEventFrame[] }) {
  const [filter, setFilter] = useState<'all' | 'milestones' | 'issues'>('all');
  const [query, setQuery] = useState('');
  const cleanRows = useMemo(
    () => buildCleanLogRows(node.logs ?? [], sseEvents, node.nodeId),
    [node.logs, sseEvents, node.nodeId],
  );
  const milestoneCount = useMemo(() => cleanRows.filter(r => r.isMilestone).length, [cleanRows]);
  const issueCount = useMemo(() => cleanRows.filter(r => r.level === 'error' || r.level === 'warn').length, [cleanRows]);
  const visibleRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return [...cleanRows]
      .reverse()
      .filter(row => {
        if (filter === 'milestones' && !row.isMilestone) return false;
        if (filter === 'issues' && row.level !== 'error' && row.level !== 'warn') return false;
        if (!q) return true;
        return `${row.categoryLabel} ${row.message} ${row.detail || ''}`.toLowerCase().includes(q);
      });
  }, [cleanRows, filter, query]);

  return <div data-testid="inspector-logs-pane" className="tf-log tf-log-clean">
    {cleanRows.length > 0 && (
      <div className="tf-log-toolbar">
        <div className="tf-log-filters" role="group" aria-label="日志筛选">
          <button type="button" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>
            全部 {cleanRows.length}
          </button>
          <button type="button" aria-pressed={filter === 'milestones'} onClick={() => setFilter('milestones')}>
            关键进度 {milestoneCount}
          </button>
          {issueCount > 0 && (
            <button type="button" aria-pressed={filter === 'issues'} onClick={() => setFilter('issues')}>
              告警与错误 {issueCount}
            </button>
          )}
        </div>
        {cleanRows.length > 8 && (
          <label className="tf-log-search">
            <Search size={13} aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="搜索日志内容…"
              aria-label="搜索节点日志"
            />
          </label>
        )}
      </div>
    )}
    {!cleanRows.length && (
      <p className="tf-note">
        {node.status === 'failed'
          ? '此节点未记录过程日志；请展开上方失败诊断中的原始报错，或查看「交接与提示词」排查。'
          : '此节点还没有日志。'}
      </p>
    )}
    {cleanRows.length > 0 && !visibleRows.length && (
      <p className="tf-note">没有符合当前筛选条件的日志条目。</p>
    )}
    {visibleRows.map(entry => <div key={entry.id} className={'tf-log-row is-lvl-' + entry.level}>
      <time>{entry.time ? formatTime(entry.time, true) : '—'}</time>
      <span className={'tf-log-cat is-' + entry.level}>{entry.categoryLabel}</span>
      <div>
        {entry.message}
        {entry.detail && <details className="tf-log-detail"><summary>详情</summary><pre className="tf-code">{entry.detail}</pre></details>}
      </div>
    </div>)}
  </div>;
}

function classify(files: RunArtifact[]) {
  const seen = new Set<string>();
  const previous: RunArtifact[] = [];
  const latest: RunArtifact[] = [];
  const version = (name: string) => Number(name.match(/-r(\d+)\./u)?.[1] ?? 0);
  for (const file of [...files].sort((a, b) => version(b.name) - version(a.name))) {
    const family = file.name.replace(/-r\d+\./u, '.');
    if (file.versionOf || /\.v\d+\.[^.]+$/u.test(file.name) || seen.has(family)) {
      previous.push(file);
    } else {
      latest.push(file);
      seen.add(family);
    }
  }
  const readable: RunArtifact[] = [];
  const internal: RunArtifact[] = [];
  for (const f of latest) {
    const meta = describeArtifact(f.name, f.title);
    if (meta.tier === 'internal') internal.push(f);
    else readable.push(f);
  }
  readable.sort((a, b) => describeArtifact(a.name, a.title).order - describeArtifact(b.name, b.title).order);
  internal.sort((a, b) => describeArtifact(a.name, a.title).order - describeArtifact(b.name, b.title).order);
  return { readable, internal, previous };
}

export function Documents({ run, files, chosen, onChoose }: {
  run: RunRecord; files: RunArtifact[]; chosen: string; onChoose: (name: string) => void;
}) {
  const { readable, internal, previous } = classify(files);
  const file = files.find(f => f.name === chosen)
    ?? readable.find(f => f.name.endsWith('.md'))
    ?? readable[0]
    ?? internal[0]
    ?? previous[0];
  const body = useArtifactContent(run.projectId, run.id, file, Boolean(file));
  if (!file) return <p className="tf-note" data-testid="inspector-artifacts-pane">此节点尚未提交文件。</p>;
  const fileMeta = describeArtifact(file.name, file.title);
  const option = (f: RunArtifact) => {
    const meta = describeArtifact(f.name, f.title);
    const display = meta.label === f.name ? f.name : `${meta.label}（${f.name}）`;
    return <option key={f.name} value={f.name}>{display}</option>;
  };
  return <div className="tf-files" data-testid="inspector-artifacts-pane">
    <div className="tf-file-tools">
      <select aria-label="选择节点文件" value={file.name} onChange={e => onChoose(e.target.value)}>
        {readable.length > 0 && <optgroup label="核心可读文档">{readable.map(option)}</optgroup>}
        {internal.length > 0 && <optgroup label="内部数据与日志">{internal.map(option)}</optgroup>}
        {previous.length > 0 && <optgroup label="此前轮次">{previous.map(option)}</optgroup>}
      </select>
      <a className="st-btn st-btn-ghost st-btn-sm" download={file.name}
        href={'/api/projects/' + encodeURIComponent(run.projectId) + '/runs/' + encodeURIComponent(run.id) + '/artifacts/' + encodeURIComponent(file.name) + '?download=1'}>
        <Download size={14} />下载文件
      </a>
    </div>
    <div className="tf-meta">
      <span>{fileMeta.description}</span>
      <span><code>{file.name}</code></span>
      {file.sha256 && <span title={file.sha256}>指纹 {file.sha256.slice(0, 10)}</span>}
      {previous.includes(file) && <span><History size={13} /> 历史版本</span>}
    </div>
    {body.loading ? <p className="tf-note">正在按需加载文件内容…</p> :
      body.error ? <p className="tf-note" role="alert">{body.error}</p> :
      file.name.endsWith('.md') ? <article className="st-md tf-document" dangerouslySetInnerHTML={{ __html: renderMarkdownHtml(body.content || '') }} />
      : <pre className="tf-code tf-source">{body.content || '该文件没有可预览的内容。'}</pre>}
  </div>;
}
