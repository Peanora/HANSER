/**
 * Shared structured log normalizer for HANSER Desktop Inspector & Studio NodeInspector.
 * Filters repetitive heartbeat noise, translates technical categories into plain Chinese,
 * and merges persistent NodeTrace logs with live SSE stream events cleanly.
 */

import { safeTrace } from '../../lib/agentic/diagnostics.mjs';
import type { NodeTraceLog, SseEventFrame } from '../studio/types';

export type LogTone = 'info' | 'success' | 'warn' | 'error';

export interface CleanLogRow {
  id: string;
  time: string;
  level: LogTone;
  categoryKey: string;
  categoryLabel: string;
  message: string;
  detail?: string;
  isMilestone: boolean;
  isLive?: boolean;
}

const NOISE_PATTERNS = [
  /^节点白盒轨迹已更新$/u,
  /^heartbeat$/iu,
  /^ping$/iu,
];

const CATEGORY_LABELS: Record<string, string> = {
  intake: '需求',
  meeting: '会议',
  proposal: '提案',
  critique: '质疑',
  vote: '表决',
  moderator: '主持人',
  spec: '规格',
  planning: '规划',
  plan: '规划',
  schedule: '排期',
  design_review: '设计评审',
  coding: '编码',
  native_model_activity: '模型推理',
  native_tool_activity: '工具执行',
  native_file_activity: '文件活动',
  native_heartbeat: 'Agent 心跳',
  native_context_checkpoint: '上下文轮换',
  coder: '编码',
  dev: '编码',
  self_check: '自检',
  api_test: '接口测试',
  e2e_test: '浏览器测试',
  test: '测试',
  verification: '验收',
  review: '代码审查',
  release: '交付',
  archive: '封包',
  preview: '预览',
  git: 'Git',
  worktree: '工作树',
  supervisor: '主管',
  director: '主管',
  llm: '模型',
  tool: '工具',
  system: '系统',
  sse: '实时',
  gate: '审批',
  checkpoint: '断点',
  rework: '返工',
  error: '异常',
};

const MILESTONE_RE = /完成|通过|失败|阻塞|中断|暂停|批准|修订|启动|开始|汇总|收敛|投票|合并|交付|复验|退回|派工|通过验收/u;

export function translateCategory(raw?: string): string {
  if (!raw) return '进度';
  const key = raw.trim().toLowerCase();
  if (CATEGORY_LABELS[key]) return CATEGORY_LABELS[key];
  for (const [k, label] of Object.entries(CATEGORY_LABELS)) {
    if (key.includes(k)) return label;
  }
  return raw.length > 12 ? raw.slice(0, 12) : raw;
}

function normalizeLevel(raw?: string): LogTone {
  const s = String(raw || 'info').toLowerCase();
  if (s === 'error' || s === 'fail' || s === 'failed') return 'error';
  if (s === 'warn' || s === 'warning') return 'warn';
  if (s === 'success' || s === 'pass' || s === 'passed' || s === 'ok') return 'success';
  return 'info';
}

export function isNoiseMessage(msg: string): boolean {
  const trimmed = msg.trim();
  if (!trimmed) return true;
  return NOISE_PATTERNS.some((re) => re.test(trimmed));
}

export function buildCleanLogRows(
  nodeLogs: NodeTraceLog[] = [],
  liveEvents: SseEventFrame[] = [],
  nodeId?: string,
): CleanLogRow[] {
  const rows: CleanLogRow[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < nodeLogs.length; i += 1) {
    const entry = nodeLogs[i];
    const message = safeTrace(entry.message ?? '').trim();
    if (isNoiseMessage(message)) continue;
    const level = normalizeLevel(entry.level);
    const key = `${entry.category || ''}|${message}`;
    if (seen.has(key) && i > 0 && safeTrace(nodeLogs[i - 1]?.message ?? '').trim() === message) {
      continue;
    }
    seen.add(key);
    const detail = entry.detail ? safeTrace(entry.detail).trim() : undefined;
    rows.push({
      id: `log-${i}-${entry.time || i}`,
      time: entry.time || '',
      level,
      categoryKey: entry.category || 'system',
      categoryLabel: translateCategory(entry.category),
      message,
      detail: detail || undefined,
      isMilestone: level !== 'info' || MILESTONE_RE.test(message),
    });
  }

  for (const ev of liveEvents) {
    if (nodeId && ev.nodeId && ev.nodeId !== nodeId) continue;
    const message = safeTrace(ev.message ?? '').trim();
    if (isNoiseMessage(message)) continue;
    const dedup = `${ev.nodeId || ''}|${message}`;
    if (rows.some((r) => r.message === message)) continue;
    if (seen.has(dedup)) continue;
    seen.add(dedup);
    const level: LogTone = /失败|错误|异常|error|fail/iu.test(message)
      ? 'error'
      : /警告|阻塞|等待|暂停|warn/iu.test(message)
        ? 'warn'
        : /通过|完成|成功/u.test(message)
          ? 'success'
          : 'info';
    rows.push({
      id: `sse-${ev.seq}`,
      time: ev.timestamp || '',
      level,
      categoryKey: ev.nodeId || 'sse',
      categoryLabel: translateCategory(ev.nodeId || 'sse'),
      message,
      isMilestone: level !== 'info' || MILESTONE_RE.test(message),
      isLive: true,
    });
  }

  return rows;
}
