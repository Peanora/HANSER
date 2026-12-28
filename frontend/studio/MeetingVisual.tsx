import { ArrowRight, Check, ChevronRight, Clock3, Compass, Layers, Loader2, MessagesSquare, Scale, ShieldCheck, Sparkles, UserCheck } from 'lucide-react';
import { safeTrace } from '../../lib/agentic/diagnostics.mjs';
import type { ConsensusVote, MeetingAuditInfo, NodeTraceLog, SseEventFrame } from './types';
import './meeting-visual.css';

export type SeatId = 'product_manager' | 'architect' | 'qa_engineer';

export const SEAT_META: Record<SeatId, { name: string; short: string; focus: string; tone: 'pm' | 'arch' | 'qa' }> = {
  product_manager: { name: '产品经理', short: '产品', focus: '业务目标、MVP 范围与用户场景', tone: 'pm' },
  architect: { name: '架构师', short: '架构', focus: '系统分层、接口契约与扩展边界', tone: 'arch' },
  qa_engineer: { name: '测试负责人', short: '测试', focus: '验收标准、异常边界与回归风险', tone: 'qa' },
};

const SEAT_ORDER: SeatId[] = ['product_manager', 'architect', 'qa_engineer'];

function seatDisplayName(id?: string): string {
  if (!id) return '参会席';
  return (SEAT_META as Record<string, { name: string }>)[id]?.name || id;
}

export function cleanInlineMarkdown(raw?: string | null): string {
  if (!raw) return '';
  return raw
    .replace(/^\s*(?:[-*•]\s+|\d+[.)、]\s+)/u, '')
    .replace(/\*\*(.+?)\*\*/gu, '$1')
    .replace(/`([^`]+)`/gu, '$1')
    .replace(/\s+/gu, ' ')
    .trim();
}

type PhaseState = 'done' | 'active' | 'pending' | 'skipped';

interface MeetingPhase {
  id: 'proposals' | 'critiques' | 'votes' | 'converge';
  label: string;
  sub: string;
  state: PhaseState;
  jumpTarget?: string;
}

function inferLivePhases(
  audit: MeetingAuditInfo | null | undefined,
  status: string | undefined,
  logs: NodeTraceLog[] = [],
  sseEvents: SseEventFrame[] = [],
): MeetingPhase[] {
  const fromSource = audit?.mode === 'source';
  const isCompactKickoff = audit?.mode === 'compact_kickoff';
  const proposalsCount = audit?.proposals?.length ?? 0;
  const critiquesCount = audit?.critiques?.length ?? 0;
  const votesCount = audit?.consensusVotes?.length ?? 0;
  const decisionsCount = audit?.prd?.decisions?.length ?? 0;
  const scopeCount = audit?.prd?.inScope?.length ?? 0;
  const crossDisabled = audit?.enableCrossCritique === false;
  const isRunning = status === 'running' || status === 'queued';
  const isWaiting = status === 'awaiting_approval' || status === 'awaiting_prd_approval' || status === 'awaiting_human';
  const isDone = status === 'passed' || status === 'completed' || isWaiting;

  if (isCompactKickoff) {
    return [
      { id: 'proposals', label: '需求与仓库盘点', sub: `${audit?.sourceSegments?.length ?? 0} 段原文证据`, state: 'done' },
      { id: 'critiques', label: '综合方案决策', sub: `${decisionsCount} 项关键决议`, state: 'done', jumpTarget: 'meeting-decisions' },
      { id: 'converge', label: '范围基线核验', sub: `${scopeCount} 条范围需求`, state: isWaiting ? 'active' : isDone ? 'done' : 'active', jumpTarget: 'meeting-conclusions' },
    ];
  }

  if (fromSource) {
    return [
      { id: 'proposals', label: '原文解析', sub: `${audit?.sourceSegments?.length ?? 0} 段原文`, state: 'done' },
      { id: 'critiques', label: '三席讨论', sub: '原文直录模式', state: 'skipped' },
      { id: 'votes', label: '共识表决', sub: '未展开投票', state: 'skipped' },
      { id: 'converge', label: '基线登记', sub: `${scopeCount} 条需求`, state: isDone ? 'done' : 'active', jumpTarget: 'meeting-conclusions' },
    ];
  }

  const corpus = [
    ...logs.map((l) => l.message || ''),
    ...sseEvents.filter((e) => !e.nodeId || e.nodeId === 'meeting').map((e) => e.message || ''),
  ].join('\n');

  const sawCritique = critiquesCount > 0 || /质疑|交叉|critique/iu.test(corpus);
  const sawVote = votesCount > 0 || /投票|表决|vote|共识/iu.test(corpus);
  const sawConverge = scopeCount > 0 || /主持人|收敛|汇总|prd/iu.test(corpus);

  if (audit && (proposalsCount > 0 || scopeCount > 0)) {
    const unanimous = (audit.consensusVotes ?? []).filter((v) => v.agreeCount === 3).length;
    return [
      {
        id: 'proposals',
        label: '三席提案',
        sub: proposalsCount ? `${proposalsCount} 席已发言` : '已完成',
        state: 'done',
        jumpTarget: 'meeting-proposals',
      },
      {
        id: 'critiques',
        label: '交叉质疑',
        sub: crossDisabled ? '未启用' : `${critiquesCount} 条质疑`,
        state: crossDisabled ? 'skipped' : 'done',
        jumpTarget: 'meeting-discussion',
      },
      {
        id: 'votes',
        label: '共识表决',
        sub: votesCount ? `${unanimous}/${votesCount} 全票同意` : '已表决',
        state: votesCount > 0 || isDone ? 'done' : isRunning ? 'active' : 'pending',
        jumpTarget: 'meeting-conclusions',
      },
      {
        id: 'converge',
        label: '收敛 PRD',
        sub: isWaiting ? '待人工确认' : `${scopeCount} 条范围`,
        state: isWaiting ? 'active' : isDone ? 'done' : isRunning ? 'active' : 'pending',
        jumpTarget: 'meeting-resolution',
      },
    ];
  }

  const p4: PhaseState = isDone ? 'done' : sawConverge ? 'active' : 'pending';
  const p3: PhaseState = isDone || sawConverge ? 'done' : sawVote ? 'active' : 'pending';
  const p2: PhaseState = isDone || sawVote || sawConverge ? 'done' : sawCritique ? 'active' : 'pending';
  const p1: PhaseState = isDone || sawCritique || sawVote || sawConverge ? 'done' : isRunning ? 'active' : 'pending';

  return [
    { id: 'proposals', label: '三席提案', sub: p1 === 'active' ? '三方并发起草中' : p1 === 'done' ? '提案已收集' : '等待开始', state: p1 },
    { id: 'critiques', label: '交叉质疑', sub: p2 === 'active' ? '角色互评中' : p2 === 'done' ? '质疑完成' : '待展开', state: p2 },
    { id: 'votes', label: '共识表决', sub: p3 === 'active' ? '逐条投票中' : p3 === 'done' ? '表决完成' : '待表决', state: p3 },
    { id: 'converge', label: '收敛 PRD', sub: p4 === 'active' ? '主持人汇总中' : p4 === 'done' ? '基线就绪' : '待收敛', state: p4 },
  ];
}

function voteCountsForSeat(seatId: SeatId, votes: ConsensusVote[]) {
  let agree = 0;
  let reserve = 0;
  let oppose = 0;
  for (const v of votes) {
    const decision = v.votes?.[seatId];
    if (decision === 'agree') agree += 1;
    else if (decision === 'reserve') reserve += 1;
    else if (decision === 'oppose') oppose += 1;
  }
  return { agree, reserve, oppose, total: agree + reserve + oppose };
}

export function MeetingRoundtableVisual({
  audit,
  status,
  round = 1,
  logs = [],
  sseEvents = [],
  compact = false,
  onSelectSeat,
  onJumpSection,
  onOpenFullMeeting,
}: {
  audit?: MeetingAuditInfo | null;
  status?: string;
  round?: number;
  logs?: NodeTraceLog[];
  sseEvents?: SseEventFrame[];
  compact?: boolean;
  onSelectSeat?: (seatId: string) => void;
  onJumpSection?: (id: string) => void;
  onOpenFullMeeting?: () => void;
}) {
  const fromSource = audit?.mode === 'source';
  const isCompactKickoff = audit?.mode === 'compact_kickoff';
  const phases = inferLivePhases(audit, status, logs, sseEvents);
  const proposals = audit?.proposals ?? [];
  const votes = audit?.consensusVotes ?? [];
  const critiques = audit?.critiques ?? [];
  const decisions = audit?.prd?.decisions ?? [];
  const isRunning = status === 'running' || status === 'queued';
  const isWaiting = status === 'awaiting_approval' || status === 'awaiting_prd_approval' || status === 'awaiting_human';

  const latestLiveMsg = [...sseEvents]
    .reverse()
    .find((e) => (!e.nodeId || e.nodeId === 'meeting') && e.message && e.message !== '节点白盒轨迹已更新')?.message
    || [...logs].reverse().find((l) => l.message && l.message !== '节点白盒轨迹已更新')?.message;

  const seatIcon = (seatId: SeatId) => {
    if (seatId === 'product_manager') return Compass;
    if (seatId === 'architect') return Scale;
    return ShieldCheck;
  };

  return (
    <section
      className={`mv-roundtable${compact ? ' is-compact' : ''}`}
      data-testid="meeting-roundtable-visual"
      aria-label="需求会议可视化过程"
    >
      <header className="mv-header">
        <div className="mv-title-group">
          <span className="mv-icon-wrap" aria-hidden="true">
            <MessagesSquare size={16} />
          </span>
          <div>
            <h4>
              {fromSource
                ? '需求原文基线登记'
                : isCompactKickoff
                  ? `综合需求与架构决策会议 · 第 ${round} 轮`
                  : `三方需求圆桌会议 · 第 ${round} 轮`}
            </h4>
            <p className="mv-subtitle">
              {isRunning
                ? (latestLiveMsg ? safeTrace(latestLiveMsg) : '产品、架构、测试三席正在协同讨论需求边界…')
                : isWaiting
                  ? '会议讨论已收敛为 PRD 草稿，请核对分歧与原文证据后决定是否进入设计。'
                  : fromSource
                    ? '本视图展示直接按原始需求文档登记的范围条目。'
                    : isCompactKickoff
                      ? `本次采用轻量综合决策会议，形成 ${decisions.length} 项架构与体验决议、收敛 ${audit?.prd?.inScope?.length ?? 0} 条范围需求。`
                      : `产品、架构、测试三席共提出 ${proposals.reduce((n, p) => n + (p.proposals?.length ?? p.proposalCount ?? 0), 0)} 项提案、${critiques.length} 条交叉质疑，收敛为 ${audit?.prd?.inScope?.length ?? 0} 条需求。`}
            </p>
          </div>
        </div>
        {onOpenFullMeeting && (
          <button type="button" className="mv-open-btn" onClick={onOpenFullMeeting}>
            完整会议室
            <ChevronRight size={14} />
          </button>
        )}
      </header>

      {/* Visual Meeting Flow Rail */}
      <ol className={`mv-phase-rail${phases.length === 3 ? ' is-three' : ''}`} aria-label="会议阶段进度">
        {phases.map((phase, idx) => (
          <li key={phase.id} className={`mv-phase is-${phase.state}`}>
            {phase.jumpTarget && onJumpSection ? (
              <button
                type="button"
                className="mv-phase-btn"
                onClick={() => onJumpSection(phase.jumpTarget!)}
              >
                <span className="mv-phase-node" aria-hidden="true">
                  {phase.state === 'done' ? (
                    <Check size={12} strokeWidth={2.6} />
                  ) : phase.state === 'active' ? (
                    <Loader2 size={12} className="st-spin" />
                  ) : (
                    <span>{idx + 1}</span>
                  )}
                </span>
                <div className="mv-phase-text">
                  <strong>{phase.label}</strong>
                  <small>{phase.sub}</small>
                </div>
              </button>
            ) : (
              <>
                <span className="mv-phase-node" aria-hidden="true">
                  {phase.state === 'done' ? (
                    <Check size={12} strokeWidth={2.6} />
                  ) : phase.state === 'active' ? (
                    <Loader2 size={12} className="st-spin" />
                  ) : (
                    <span>{idx + 1}</span>
                  )}
                </span>
                <div className="mv-phase-text">
                  <strong>{phase.label}</strong>
                  <small>{phase.sub}</small>
                </div>
              </>
            )}
          </li>
        ))}
      </ol>

      {/* 3-Seat Visual Roundtable Cards (Full Discussion or Running) */}
      {!fromSource && !isCompactKickoff && (
        <div className="mv-seats-grid">
          {SEAT_ORDER.map((seatId) => {
            const meta = SEAT_META[seatId];
            const Icon = seatIcon(seatId);
            const seatData = proposals.find((p) => p.seatId === seatId);
            const seatVotes = voteCountsForSeat(seatId, votes);
            const proposalItems = seatData?.proposals ?? [];
            const proposalCount = seatData?.proposalCount ?? proposalItems.length;
            const seatCritiques = critiques.filter((c) => (c.fromRole || c.fromSeat) === seatId).length;
            const seatStatus: 'done' | 'active' | 'pending' = seatData
              ? 'done'
              : isRunning
                ? 'active'
                : 'pending';
            const interactive = Boolean(seatData && onSelectSeat);

            return (
              <button
                key={seatId}
                type="button"
                className={`mv-seat-card is-${meta.tone} is-state-${seatStatus}`}
                disabled={!interactive}
                onClick={() => interactive && onSelectSeat?.(seatId)}
              >
                <div className="mv-seat-top">
                  <span className={`mv-seat-avatar is-${meta.tone}`} aria-hidden="true">
                    <Icon size={15} />
                  </span>
                  <div className="mv-seat-who">
                    <strong>{meta.name}</strong>
                    <small>{seatData ? `${proposalCount} 项提案${seatCritiques ? ` · ${seatCritiques} 次质疑` : ''}` : meta.focus}</small>
                  </div>
                  <span className={`mv-seat-state is-${seatStatus}`}>
                    {seatStatus === 'done' ? (
                      <>
                        <UserCheck size={11} />
                        已发言
                      </>
                    ) : seatStatus === 'active' ? (
                      <>
                        <Sparkles size={11} />
                        思考中
                      </>
                    ) : (
                      <>
                        <Clock3 size={11} />
                        待发言
                      </>
                    )}
                  </span>
                </div>

                {seatData?.stanceSummary ? (
                  <p className="mv-seat-stance">{cleanInlineMarkdown(safeTrace(seatData.stanceSummary))}</p>
                ) : (
                  <p className="mv-seat-stance is-muted">
                    {seatStatus === 'active' ? '正在基于原始需求起草本席提案与边界建议…' : meta.focus}
                  </p>
                )}

                {!compact && proposalItems.length > 0 && (
                  <ul className="mv-seat-topics">
                    {proposalItems.slice(0, 2).map((p, i) => (
                      <li key={i}>{cleanInlineMarkdown(p.topic)}</li>
                    ))}
                  </ul>
                )}

                {seatVotes.total > 0 && (
                  <div className="mv-seat-vote-wrap" aria-label={`${meta.name}表决统计`}>
                    <div className="mv-vote-bar">
                      {seatVotes.agree > 0 && (
                        <i className="is-agree" style={{ width: `${(seatVotes.agree / seatVotes.total) * 100}%` }} />
                      )}
                      {seatVotes.reserve > 0 && (
                        <i className="is-reserve" style={{ width: `${(seatVotes.reserve / seatVotes.total) * 100}%` }} />
                      )}
                      {seatVotes.oppose > 0 && (
                        <i className="is-oppose" style={{ width: `${(seatVotes.oppose / seatVotes.total) * 100}%` }} />
                      )}
                    </div>
                    <div className="mv-vote-legend">
                      <span className="is-agree">同意 {seatVotes.agree}</span>
                      {seatVotes.reserve > 0 && <span className="is-reserve">保留 {seatVotes.reserve}</span>}
                      {seatVotes.oppose > 0 && <span className="is-oppose">反对 {seatVotes.oppose}</span>}
                    </div>
                  </div>
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* Visual Debate Spotlight (Top Cross-Critiques right under the 3 seats!) */}
      {!fromSource && !isCompactKickoff && critiques.length > 0 && (
        <div className="mv-critique-preview">
          <div className="mv-subhead">
            <strong>三席交叉质疑焦点</strong>
            {onJumpSection && (
              <button type="button" className="mv-jump-link" onClick={() => onJumpSection('meeting-discussion')}>
                查看全部 {critiques.length} 条质疑
                <ChevronRight size={13} />
              </button>
            )}
          </div>
          <div className="mv-critique-cards">
            {critiques.slice(0, compact ? 2 : 3).map((c, idx) => {
              const fromId = c.fromRole || c.fromSeat || '';
              const targetId = c.targetRole || c.targetSeat || '';
              return (
                <div key={idx} className="mv-critique-card">
                  <div className="tf-critique-exchange">
                    <span className={`tf-role-chip is-${fromId}`}>{seatDisplayName(fromId)}</span>
                    <ArrowRight size={12} />
                    <span className={`tf-role-chip is-${targetId}`}>{seatDisplayName(targetId)}</span>
                  </div>
                  <p className="mv-critique-issue">{cleanInlineMarkdown(c.issue || c.challenge || c.topic || '')}</p>
                  {c.resolution && (
                    <small className="mv-critique-res">收敛：{cleanInlineMarkdown(c.resolution)}</small>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Visual Key Decisions Board for Compact Kickoff Meetings (e.g. V2 / V2.1) */}
      {isCompactKickoff && decisions.length > 0 && (
        <div className="mv-decisions-block">
          <div className="mv-subhead">
            <strong>
              <Layers size={13} />
              综合会议核心决议（{decisions.length} 项）
            </strong>
          </div>
          <div className="mv-decisions-grid">
            {decisions.slice(0, compact ? 4 : 8).map((d, idx) => (
              <article key={idx} className="mv-decision-card">
                <strong>{cleanInlineMarkdown(d.topic)}</strong>
                <p>{cleanInlineMarkdown(d.resolution)}</p>
                {d.rationale && <small>{cleanInlineMarkdown(d.rationale)}</small>}
              </article>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
