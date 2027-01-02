import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock3,
  FileText,
  FolderArchive,
  History,
  Layers,
  ListChecks,
  LoaderCircle,
  Search,
  XCircle,
} from 'lucide-react';
import { safeTrace } from '../../lib/agentic/diagnostics.mjs';
import { partitionArtifacts } from '../shared/artifact-catalog';
import { buildCleanLogRows, type CleanLogRow } from '../shared/log-stream';
import { formatDuration, formatTime, studioApi } from '../studio/api';
import { cleanInlineMarkdown, MeetingRoundtableVisual } from '../studio/MeetingVisual';
import { taskView } from '../studio/task-acceptance';
import type {
  AutomaticDeliveryStatus,
  MeetingAuditInfo,
  NodeTrace,
  ProjectDetail,
  RunArtifact,
  RunRecord,
  SseEventFrame,
} from '../studio/types';
import { labels, stageLabel } from './bridge';

type DetailTab = 'overview' | 'logs' | 'files';
type LogFilter = 'milestones' | 'all' | 'issues';

function LogTimelineList({
  rows,
  emptyText,
}: {
  rows: CleanLogRow[];
  emptyText: string;
}) {
  if (!rows.length) {
    return <p className="sdEmptyNote">{emptyText}</p>;
  }
  return (
    <ol className="sdLogList">
      {rows.map((row) => (
        <li key={row.id} className={`sdLogRow is-${row.level}`}>
          <div className="sdLogMeta">
            <span className={`sdLogCat is-${row.level}`}>{row.categoryLabel}</span>
            {row.time && <time className="mono">{formatTime(row.time, true)}</time>}
            {row.isLive && <span className="sdLiveDot" title="实时推送">实时</span>}
          </div>
          <div className="sdLogMsg">{row.message}</div>
          {row.detail && (
            <details className="sdLogDetail">
              <summary>查看详细输出</summary>
              <pre>{row.detail}</pre>
            </details>
          )}
        </li>
      ))}
    </ol>
  );
}

export function StageDetailPanel({
  focus,
  title,
  stageStatus,
  node,
  run,
  automatic,
  project,
  sseEvents,
  repository,
  detailError,
  onBack,
  onOpenStudio,
  onInspectFile,
}: {
  focus: string;
  title: string;
  stageStatus: string;
  node?: NodeTrace;
  run: RunRecord | null;
  automatic: AutomaticDeliveryStatus | null;
  project: ProjectDetail | null;
  sseEvents: SseEventFrame[];
  repository: boolean;
  detailError?: string;
  onBack: () => void;
  onOpenStudio: () => void;
  onInspectFile?: (path: string) => void;
}) {
  const [tab, setTab] = useState<DetailTab>('overview');
  const [logFilter, setLogFilter] = useState<LogFilter>('all');
  const [logQuery, setLogQuery] = useState('');

  const cleanLogs = useMemo(
    () => buildCleanLogRows(node?.logs ?? [], sseEvents, focus),
    [node?.logs, sseEvents, focus],
  );

  const stageArtifacts = useMemo<RunArtifact[]>(() => {
    const all = (run?.artifacts ?? []).filter((a) => !a.versionOf);
    const refNames = new Set(node?.artifacts?.map((a) => a.name) ?? []);
    return all.filter(
      (a) => refNames.has(a.name) || a.nodeId === focus || (!a.nodeId && a.stageId === focus),
    );
  }, [run?.artifacts, node?.artifacts, focus]);

  const partitionedFiles = useMemo(() => partitionArtifacts(stageArtifacts), [stageArtifacts]);
  const readableFileCount = partitionedFiles.primary.length + partitionedFiles.code.length;

  const issueCount = useMemo(
    () => cleanLogs.filter((r) => r.level === 'error' || r.level === 'warn').length,
    [cleanLogs],
  );
  const milestoneCount = useMemo(
    () => cleanLogs.filter((r) => r.isMilestone).length,
    [cleanLogs],
  );

  const filteredLogs = useMemo(() => {
    const q = logQuery.trim().toLowerCase();
    const list = cleanLogs.filter((row) => {
      if (logFilter === 'issues' && row.level !== 'error' && row.level !== 'warn') return false;
      if (logFilter === 'milestones' && !row.isMilestone) return false;
      if (!q) return true;
      return `${row.categoryLabel} ${row.message} ${row.detail || ''}`.toLowerCase().includes(q);
    });
    return [...list].reverse();
  }, [cleanLogs, logFilter, logQuery]);

  const recentMilestones = useMemo(() => {
    const keyRows = cleanLogs.filter((r) => r.isMilestone);
    const source = keyRows.length ? keyRows : cleanLogs;
    return source.slice(-6).reverse();
  }, [cleanLogs]);

  const taskStatuses = automatic?.taskStatuses ?? run?.taskStatuses ?? {};
  const taskStateText = (id: string) => {
    const { status: st, label } = taskView(taskStatuses[id]);
    if (label) return label;
    if (st) return labels[st] ?? st;
    return repository && stageStatus === 'passed' ? '编码通过' : '排队中';
  };

  const statusTone =
    stageStatus === 'passed' || stageStatus === 'completed'
      ? 'passed'
      : stageStatus === 'failed' || stageStatus === 'stopped'
        ? 'failed'
        : stageStatus === 'running'
          ? 'running'
          : stageStatus.startsWith('awaiting') || stageStatus === 'paused'
            ? 'waiting'
            : 'pending';

  const StatusIcon =
    statusTone === 'passed'
      ? CheckCircle2
      : statusTone === 'failed'
        ? XCircle
        : statusTone === 'running'
          ? LoaderCircle
          : Clock3;

  const approval = automatic?.prdApproval ?? run?.prdApproval;
  const rawAudit = node?.meetingAudit;
  const [recoveredAudit, setRecoveredAudit] = useState<MeetingAuditInfo | null>(null);
  const disputeEntry = useMemo(
    () => (focus === 'meeting' && rawAudit?.mode === 'source'
      ? (run?.artifacts?.find((a) => a.name === 'meeting-dispute.json') ?? null)
      : null),
    [focus, rawAudit?.mode, run?.artifacts],
  );
  useEffect(() => {
    setRecoveredAudit(null);
    if (!run || !disputeEntry) return;
    let live = true;
    const load = disputeEntry.content
      ? Promise.resolve(disputeEntry.content)
      : studioApi.getArtifactText(run.projectId, run.id, disputeEntry.name, disputeEntry.sha256);
    load
      .then((text) => {
        if (!live || !text) return;
        const parsed = JSON.parse(text) as { audit?: MeetingAuditInfo };
        if (parsed?.audit && ((parsed.audit.proposals?.length ?? 0) > 0 || (parsed.audit.prd?.decisions?.length ?? 0) > 0)) {
          setRecoveredAudit(parsed.audit);
        }
      })
      .catch(() => {});
    return () => { live = false; };
  }, [run?.id, run?.projectId, disputeEntry]);
  const audit = recoveredAudit ?? rawAudit;

  return (
    <div className="sdRoot">
      <div className="sdHead">
        <button type="button" className="sdBackBtn" onClick={onBack}>
          <ChevronLeft size={15} />
          返回编排
        </button>
        <div className="grow" />
        <button type="button" className="minor flowStudioBtn" onClick={onOpenStudio}>
          完整工作台
          <ArrowUpRight size={13} />
        </button>
      </div>

      <div className="sdTitleBlock">
        <div className="sdTitleRow">
          <h3>{title || node?.title || stageLabel(focus)}</h3>
          <span className={`sdStatusPill is-${statusTone}`}>
            <StatusIcon size={12} className={statusTone === 'running' ? 'spin' : undefined} />
            {labels[stageStatus] ?? stageStatus}
          </span>
          {node?.durationMs != null && (
            <span className="sdDuration mono">{formatDuration(node.durationMs)}</span>
          )}
        </div>
        {node?.summary && focus !== 'meeting' && (
          <p className="sdSummary">{safeTrace(node.summary)}</p>
        )}
        {detailError && (
          <p className="sdError">
            <AlertCircle size={13} />
            {detailError}
          </p>
        )}
      </div>

      <div className="sdTabs" role="tablist" aria-label="阶段详情视图">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'overview'}
          className={tab === 'overview' ? 'isActive' : ''}
          onClick={() => setTab('overview')}
        >
          <Layers size={13} />
          过程概览
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'logs'}
          className={tab === 'logs' ? 'isActive' : ''}
          onClick={() => setTab('logs')}
        >
          <History size={13} />
          执行日志
          {cleanLogs.length > 0 && <em className="sdTabBadge">{cleanLogs.length}</em>}
        </button>
        {stageArtifacts.length > 0 && (
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'files'}
            className={tab === 'files' ? 'isActive' : ''}
            onClick={() => setTab('files')}
          >
            <FileText size={13} />
            阶段文档
            {readableFileCount > 0 && <em className="sdTabBadge">{readableFileCount}</em>}
          </button>
        )}
      </div>

      <div className="scroll sdBody">
        {tab === 'overview' && (
          <>
            {focus === 'meeting' && (
              <>
                <MeetingRoundtableVisual
                  compact
                  audit={audit}
                  status={stageStatus}
                  round={approval?.round ?? audit?.round ?? 1}
                  logs={node?.logs}
                  sseEvents={sseEvents}
                  onOpenFullMeeting={onOpenStudio}
                />
                {!!audit?.prd?.inScope?.length && (
                  <section className="sdSection">
                    <div className="sdSectionHead">
                      <strong>收敛范围（{audit.prd.inScope.length} 条）</strong>
                      <small>{audit.prd.inScope.filter((i) => i.priority === 'P0').length} 条核心 P0</small>
                    </div>
                    <ul className="sdScopeList">
                      {audit.prd.inScope.slice(0, 8).map((item) => (
                        <li key={item.id}>
                          <span className="sdPrio">{item.priority || '—'}</span>
                          <div>
                            <b>{cleanInlineMarkdown(item.title)}</b>
                            <small>{cleanInlineMarkdown(item.requirement)}</small>
                          </div>
                        </li>
                      ))}
                    </ul>
                    {audit.prd.inScope.length > 8 && (
                      <button type="button" className="sdMoreLink" onClick={onOpenStudio}>
                        在完整会议室查看全部 {audit.prd.inScope.length} 条
                        <ChevronRight size={13} />
                      </button>
                    )}
                  </section>
                )}
              </>
            )}

            {focus === 'intake' && project?.source?.content && (
              <section className="sdSection">
                <div className="sdSectionHead">
                  <strong>原始需求正文</strong>
                  <small>{project.source.filename || 'requirements.md'}</small>
                </div>
                <pre className="sdSourceExcerpt">{project.source.content}</pre>
              </section>
            )}

            {node?.testSuite && (
              <section className="sdSection">
                <div className="sdSectionHead">
                  <strong>测试执行结果</strong>
                </div>
                <div className="sdStatStrip">
                  <span className="is-pass">通过 {node.testSuite.passed}</span>
                  <span className={node.testSuite.failed ? 'is-fail' : ''}>失败 {node.testSuite.failed}</span>
                  {Boolean(node.testSuite.skipped) && <span>跳过 {node.testSuite.skipped}</span>}
                  {Boolean(node.testSuite.notRun) && <span>未执行 {node.testSuite.notRun}</span>}
                </div>
                {!!node.testSuite.failures?.length && (
                  <div className="sdFailures">
                    {node.testSuite.failures.slice(0, 4).map((f, i) => (
                      <div key={i} className="sdFailureItem">
                        <b>{f.name}</b>
                        <p>{safeTrace(f.message)}</p>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}

            {node?.reviewSeats && (
              <section className="sdSection">
                <div className="sdSectionHead">
                  <strong>独立代码审查</strong>
                </div>
                <div className="sdStatStrip">
                  <span>结论：{node.reviewSeats.verdict}</span>
                  <span className={node.reviewSeats.openBlockingIssues ? 'is-fail' : 'is-pass'}>
                    阻塞项 {node.reviewSeats.openBlockingIssues}
                  </span>
                </div>
              </section>
            )}

            {focus === 'coding' && Boolean(run?.tasks?.length) && (
              <section className="sdSection">
                <div className="sdSectionHead">
                  <strong>
                    <ListChecks size={13} />
                    拆分开发任务（{run!.tasks!.length}）
                  </strong>
                </div>
                <div className="sdTaskCards">
                  {run!.tasks!.map((task) => {
                    const st = taskView(taskStatuses[task.id]).status || 'pending';
                    return (
                      <details key={task.id} className={`sdTaskCard is-${st}`}>
                        <summary>
                          <span className="sdTaskId mono">{task.id}</span>
                          <b>{task.title}</b>
                          <em className={`sdTaskBadge is-${st}`}>{taskStateText(task.id)}</em>
                        </summary>
                        <div className="sdTaskBody">
                          {task.description && <p>{task.description}</p>}
                          {!!task.writePaths?.length && (
                            <div className="sdTaskPaths">
                              {task.writePaths.map((p) => (
                                <button
                                  key={p}
                                  type="button"
                                  className="tgFileChip"
                                  onClick={() => onInspectFile?.(p)}
                                >
                                  {p}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      </details>
                    );
                  })}
                </div>
              </section>
            )}

            <section className="sdSection">
              <div className="sdSectionHead">
                <strong>关键执行记录</strong>
                {cleanLogs.length > 6 && (
                  <button type="button" className="sdMoreLink" onClick={() => setTab('logs')}>
                    查看全部 {cleanLogs.length} 条
                    <ChevronRight size={13} />
                  </button>
                )}
              </div>
              <LogTimelineList
                rows={recentMilestones}
                emptyText={statusTone === 'pending' ? '此阶段尚未开始执行。' : '暂无可展示的执行记录。'}
              />
            </section>
          </>
        )}

        {tab === 'logs' && (
          <div className="sdLogsPane">
            <div className="sdLogToolbar">
              <div className="sdFilterPills" role="group" aria-label="日志筛选">
                <button
                  type="button"
                  aria-pressed={logFilter === 'all'}
                  onClick={() => setLogFilter('all')}
                >
                  全部 {cleanLogs.length}
                </button>
                <button
                  type="button"
                  aria-pressed={logFilter === 'milestones'}
                  onClick={() => setLogFilter('milestones')}
                >
                  关键进度 {milestoneCount}
                </button>
                <button
                  type="button"
                  aria-pressed={logFilter === 'issues'}
                  onClick={() => setLogFilter('issues')}
                >
                  告警/错误 {issueCount}
                </button>
              </div>
              {cleanLogs.length > 6 && (
                <label className="sdLogSearch">
                  <Search size={12} />
                  <input
                    type="search"
                    value={logQuery}
                    onChange={(e) => setLogQuery(e.target.value)}
                    placeholder="过滤日志关键词…"
                    aria-label="过滤阶段日志"
                  />
                </label>
              )}
            </div>
            <LogTimelineList
              rows={filteredLogs}
              emptyText={logQuery || logFilter !== 'all' ? '没有匹配的日志条目。' : '该阶段尚未产生日志。'}
            />
          </div>
        )}

        {tab === 'files' && (
          <div className="sdFilesPane">
            {partitionedFiles.primary.length > 0 && (
              <section className="sdSection">
                <div className="sdSectionHead">
                  <strong>核心可读文档</strong>
                  <small>{partitionedFiles.primary.length} 份</small>
                </div>
                <div className="sdDocList">
                  {partitionedFiles.primary.map(({ item, meta }) => (
                    <button
                      key={item.name}
                      type="button"
                      className="sdDocRow"
                      onClick={() => onInspectFile?.(item.name)}
                    >
                      <FileText size={14} />
                      <div className="sdDocMeta">
                        <div className="sdDocNameRow">
                          <b>{meta.label}</b>
                          <span className="sdDocBadge">{meta.badge}</span>
                        </div>
                        <small>{meta.description}</small>
                      </div>
                      <ChevronRight size={14} className="sdDocArrow" />
                    </button>
                  ))}
                </div>
              </section>
            )}

            {partitionedFiles.code.length > 0 && (
              <section className="sdSection">
                <div className="sdSectionHead">
                  <strong>代码与测试产物</strong>
                  <small>{partitionedFiles.code.length} 份</small>
                </div>
                <div className="sdDocList">
                  {partitionedFiles.code.map(({ item, meta }) => (
                    <button
                      key={item.name}
                      type="button"
                      className="sdDocRow"
                      onClick={() => onInspectFile?.(item.name)}
                    >
                      <FileText size={14} />
                      <div className="sdDocMeta">
                        <div className="sdDocNameRow">
                          <b>{meta.label}</b>
                          <span className="sdDocBadge">{meta.badge}</span>
                        </div>
                        <small>{meta.description}</small>
                      </div>
                      <ChevronRight size={14} className="sdDocArrow" />
                    </button>
                  ))}
                </div>
              </section>
            )}

            {partitionedFiles.internal.length > 0 && (
              <details className="sdInternalDrawer">
                <summary>
                  <FolderArchive size={13} />
                  <span>内部过程数据与日志</span>
                  <small>{partitionedFiles.internal.length} 份</small>
                </summary>
                <div className="sdDocList">
                  {partitionedFiles.internal.map(({ item, meta }) => (
                    <button
                      key={item.name}
                      type="button"
                      className="sdDocRow is-internal"
                      onClick={() => onInspectFile?.(item.name)}
                    >
                      <FileText size={13} />
                      <div className="sdDocMeta">
                        <div className="sdDocNameRow">
                          <b>{meta.label}</b>
                          <code className="mono">{item.name}</code>
                        </div>
                        <small>{meta.description}</small>
                      </div>
                    </button>
                  ))}
                </div>
              </details>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
