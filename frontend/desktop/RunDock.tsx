import { Check, Download, GitCompare, GitFork, Pause, RotateCcw } from 'lucide-react';
import { resolveNodePresentation } from '../../lib/agentic/workflow/node-presentation.mjs';
import { useRunContext } from '../studio/RunContext';
import { labels } from './bridge';
import { Elapsed } from './RunActivity';
import type { Development } from './useDevelopment';
import type { DesktopLayout } from './useDesktopLayout';

export function RunDock({
  open,
  pending,
  showPane,
}: {
  open: Development['open'];
  pending: string;
  showPane: DesktopLayout['showPane'];
}) {
  const ctx = useRunContext();
  const { currentRun: run, automatic: ad, activeRunStatus: status } = ctx;
  const traces = ad?.nodeTraces ?? run?.nodeTraces ?? {};
  const phase = run?.pendingHumanNodeId ?? ad?.phase ?? run?.currentNodeId ?? '';
  const failedTest =
    phase === 'acceptance' && status === 'failed' && !run?.workflowGraph?.nodes?.some((n) => n.id === phase)
      ? ['review', 'e2e_test', 'api_test'].find((id) => traces[id]?.status === 'failed')
      : undefined;
  const active = failedTest ?? phase;
  const activeStageTitle = active
    ? (run?.workflowGraph?.nodes?.find((n) => n.id === active)?.title
      || resolveNodePresentation(active, { run, ad }).label)
    : '';
  const latestSseMsg = [...ctx.sseEvents]
    .reverse()
    .find((e) => e.runId === run?.id && e.message && e.message !== '节点白盒轨迹已更新')?.message;
  const liveDockMsg = latestSseMsg || ad?.progress?.message || ad?.error || '';
  const diffCount = run?.brownfieldDiff?.changedFiles?.length ?? 0;
  const showRunDock = Boolean(
    run &&
    (ctx.isRunActive ||
      ctx.awaiting ||
      ['paused', 'failed', 'stopped', 'interrupted', 'interrupted_recoverable'].includes(status)),
  );
  const showCompletedStrip = Boolean(run && status === 'completed' && (diffCount > 0 || ad?.downloadReady));

  return (
    <>
      {showRunDock && run && (
        <div className={'harnessRunDock state-' + status}>
          <i className={'point ' + status} />
          <span className="dockMain">
            <strong>
              {labels[status] ?? status}
              {activeStageTitle ? ` · ${activeStageTitle}` : ''}
            </strong>
            {liveDockMsg && <small title={liveDockMsg}>{liveDockMsg}</small>}
          </span>
          {ctx.isRunActive && (
            <span className="dockTime mono">
              <Elapsed since={traces[active]?.startedAt || run.createdAt} />
            </span>
          )}
          <div className="dockActions">
            {ctx.awaiting && (
              <button type="button" className="dockPrimary" onClick={() => open('approve')}>
                <Check />
                批准继续
              </button>
            )}
            {ctx.isRunActive && status === 'running' && (
              <button type="button" disabled={run.pauseRequested} onClick={() => open('pause')} title="暂停">
                <Pause />
              </button>
            )}
            {['paused', 'failed', 'stopped', 'interrupted', 'interrupted_recoverable'].includes(status) && (
              <button type="button" onClick={() => open('retry', pending)}>
                <RotateCcw />
                重试
              </button>
            )}
            <button type="button" onClick={() => showPane('flow')}>
              <GitFork />
              编排进度
            </button>
          </div>
        </div>
      )}

      {showCompletedStrip && run && (
        <div className="harnessRunDock state-completed">
          <i className="point completed" />
          <span className="dockMain">
            <strong>任务已完成</strong>
            {run.gitBranch && <small className="mono">{run.gitBranch}</small>}
          </span>
          <div className="dockActions">
            {diffCount > 0 && (
              <button type="button" onClick={() => showPane('diff')}>
                <GitCompare />
                {diffCount} 处改动
              </button>
            )}
            {ad?.downloadReady && (
              <a
                className="dockLink"
                href={
                  '/api/projects/' +
                  encodeURIComponent(run.projectId) +
                  '/runs/' +
                  encodeURIComponent(run.id) +
                  '/automatic-delivery/download'
                }
                download
              >
                <Download />
                导出
              </a>
            )}
          </div>
        </div>
      )}
    </>
  );
}
