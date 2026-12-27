import { formatDuration } from './api';
import type { RunTiming } from './types';

function elapsed(value?: number | null) {
  if (value == null || value < 3600000) return formatDuration(value);
  const minutes = Math.round(value / 60000);
  return Math.floor(minutes / 60) + ' 小时 ' + minutes % 60 + ' 分钟';
}

export function RunTimingSummary({ timing }: { timing: RunTiming }) {
  const { nodes, reviews, repairs } = timing;
  const coding = nodes.coding;
  return (
    <section className="st-card" aria-label="累计用时与返工">
      <header className="st-card-head">
        <h3>累计用时与返工</h3>
        <span className="st-mono-muted">含所有已记录的尝试</span>
      </header>
      <dl className="st-run-timing">
        <div>
          <dt>运行总历时</dt>
          <dd>{elapsed(timing.elapsedMs)}</dd>
          <dd>节点执行 {elapsed(timing.activeMs)}，并行时间已去重</dd>
        </div>
        {coding && (
          <div>
            <dt>编码与自检 · {coding.attempts} 次</dt>
            <dd>{elapsed(coding.durationMs)}</dd>
            <dd>首轮 {elapsed(coding.firstMs)}，后续 {elapsed(coding.retryMs)}</dd>
          </div>
        )}
        <div>
          <dt>累计返工 · {timing.repairCards} 张已集成修复卡</dt>
          <dd>{timing.repairRounds} 轮</dd>
          <dd>主管 {repairs.supervisor} · 里程碑 {repairs.milestone} · 任务重试 {repairs.worker}</dd>
        </div>
        <div>
          <dt>审查 · 复用 {reviews.inheritedSeats} 席次</dt>
          <dd>全量 {reviews.full} · 增量 {reviews.incremental}</dd>
          <dd>实际审查 {reviews.freshSeats} 席次{reviews.unclassified > 0 && '，另有 ' + reviews.unclassified + ' 次范围未记录'}</dd>
        </div>
      </dl>
      <small className="tf-timing-label">
        已知等待 {elapsed(timing.waitMs)} · 未归因 {elapsed(timing.unattributedMs)}
        {timing.unfinishedAttempts > 0 && ' · ' + timing.unfinishedAttempts + ' 次尝试缺少结束时间，未计入节点用时'}
      </small>
    </section>
  );
}
