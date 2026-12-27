import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { AlertCircle, ArrowUpRight, ChevronLeft, ChevronRight, Copy, Download, ImageOff, LoaderCircle, Search, X } from 'lucide-react';
import { formatDuration, formatTime } from '../studio/api';
import { imageUrl, pending, resumable, running } from './api';
import type { Count, Pair, Shot, Version } from './types';

const labels: Record<string, string> = {
  running: '运行中', completed: '已结束', passed: '通过', failed: '未通过', pending: '待处理', succeeded: '已完成',
  unknown: '未验证', paused: '已暂停', interrupted_recoverable: '可恢复', queued: '排队中', stale: '已过期',
  unverified: '未验证', interrupted: '已中断', stop_requested: '停止中', stopped: '已停止', skipped: '已跳过',
  awaiting_human: '待审批', awaiting_prd_approval: '待确认需求', awaiting_review: '待复审', awaiting_spec: '待确认规格',
  delivered: '已交付', verified: '已验证', active: '开发中', unfinished: '未完成', archived: '已归档',
  engineering: '开发', planning: '规划', qa: '测试', spec: '规格', product: '产品', review: '审查',
  testing: '测试', verification: '验证', controller: '控制器', user: '你', supervisor: '主管',
  coding: '编码', api_test: '接口与单测', e2e_test: '端到端测试', meeting: '需求会议', intake: '需求接入',
  release: '交付', design_review: '设计评审', experience: '体验', matrix: '需求矩阵',
  added: '新增', removed: '移除', changed: '变化', regressed: '回归失败', fixed: '已修复', lost: '证据缺失',
  start: '开始', finish: '结束', rework: '返工', recovery: '恢复', decision: '决策', handoff: '交接',
  blocked: '受阻', ready: '就绪', cancelled: '已取消', event: '事件', log: '日志', tool: '工具',
  runtime: '运行时流程', host: '外部宿主', engine: '引擎套件',
  answer: '答复', question: '提问', feedback: '反馈', assign: '分派', hold: '暂缓', resume: '恢复', retry_check: '复验',
};
export const label = (key?: string) => (key && (labels[key] ?? key)) || '—';
export const num = (value?: Count) => value == null ? '—' : value.toLocaleString('zh-CN');
export const duration = (value?: Count) => formatDuration(value);
export const date = (s?: string | null) => s ? formatTime(s, true) : '—';
export const time = (s?: string | null) => s && Number.isFinite(Date.parse(s)) ? new Date(s).toLocaleTimeString('zh-CN', { hour12: false }) : '—';
export const short = (s?: string) => s?.slice(0, 9).replace(/-$/u, '') || '—';
export const versionName = (v: Version) => v.label || '运行 ' + short(v.id);
export const byteSize = (n?: Count) => n == null ? '—' : n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(1) + ' MB';
export const signed = (n: Count) => n == null ? '—' : (n > 0 ? '+' : '') + num(n);
export const lower = (s: string) => s.trim().toLocaleLowerCase();

export function tone(s: string) {
  if (['passed', 'succeeded', 'delivered', 'verified', 'fixed'].includes(s)) return 'good';
  if (['failed', 'regressed', 'blocked', 'rejected'].includes(s)) return 'bad';
  if (running(s) || s === 'active' || s === 'added') return 'live';
  if (pending(s) || resumable(s) || ['unverified', 'lost', 'unfinished', 'stale', 'interrupted'].includes(s)) return 'warn';
  return 'muted';
}

export function Status({ state, children }: { state: string; children?: ReactNode }) {
  return <span className={'ps-status ' + tone(state)}><i />{children ?? label(state)}</span>;
}
export function VersionStatus({ v }: { v: Version }) {
  return <Status state={v.delivered ? 'delivered' : v.status}>{v.delivered ? '已交付' : v.status === 'completed' ? '已结束 · 待核实' : label(v.status)}</Status>;
}

export function Button({ className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" {...props} className={'ps-btn ' + className} />;
}

export function SearchField({ value, change, placeholder }: { value: string; change: (s: string) => void; placeholder: string }) {
  return <label className="ps-search"><Search size={15} />
    <input type="search" aria-label={placeholder} value={value} onChange={e => change(e.target.value)} placeholder={placeholder} /></label>;
}
export function Empty({ children, action, icon }: { children: ReactNode; action?: ReactNode; icon?: ReactNode }) {
  return <div className="ps-empty">{icon}<div>{children}</div>{action}</div>;
}
export function Loading({ text = '正在读取记录' }: { text?: string }) {
  return <div className="ps-loading" role="status"><LoaderCircle size={16} className="ps-spin" />{text}</div>;
}
export function Notice({ children, danger = false }: { children: ReactNode; danger?: boolean }) {
  return <div className={'ps-notice' + (danger ? ' danger' : '')} role={danger ? 'alert' : 'note'}><AlertCircle size={15} /><div>{children}</div></div>;
}

export function Block({ title, right, children, className = '' }: { title?: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return <section className={'ps-block ' + className}>
    {(title || right) && <header className="ps-between"><h3>{title}</h3>{right}</header>}{children}
  </section>;
}
export function Metrics({ items }: { items: [string, ReactNode, ReactNode?][] }) {
  return <div className="ps-metrics">{items.map(([title, stat, hint]) => <div key={title}>
    <small>{title}</small><strong>{stat}</strong>{hint != null && <small>{hint}</small>}</div>)}</div>;
}
export function Modal({ title, close, children, wide }: { title: string; close: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} className={'ps-modal' + (wide ? ' wide' : '')} aria-label={title}
    onCancel={e => { e.preventDefault(); close(); }}
    onClick={e => { if (e.target === e.currentTarget) close(); }}>
    <div className="ps-modal-body">
      <header className="ps-between"><h2>{title}</h2><Button className="icon" aria-label="关闭" onClick={close}><X size={16} /></Button></header>
      {children}
    </div>
  </dialog>;
}
export function download(name: string, text: string, mime = 'application/json') {
  const url = URL.createObjectURL(new Blob([text], { type: mime + ';charset=utf-8' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name.replace(/[\\/:*?"<>|]/gu, '_');
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
export function TextTools({ name, text }: { name: string; text: string }) {
  const [message, setMessage] = useState('');
  return <div className="ps-actions"><Button onClick={async () => {
    try { await navigator.clipboard.writeText(text); setMessage('已复制'); }
    catch { setMessage('请手动复制'); }
  }}><Copy size={14} />{message || '复制'}</Button>
    <Button onClick={() => download(name, text, 'text/plain')}><Download size={14} />保存</Button></div>;
}
export function Cover({ pair, hash, fallback, empty }: { pair: Pair; hash: string; fallback?: string; empty?: ReactNode }) {
  const [failed, setFailed] = useState<string[]>([]);
  const src = [hash, fallback].find(h => h && !failed.includes(h));
  return src ? <img loading="lazy" alt="已核对摘要的版本截图" src={imageUrl(pair, src)} onError={() => setFailed(list => [...list, src])} />
    : <>{empty || <Empty icon={<ImageOff size={20} />}>无可核验图片</Empty>}</>;
}
export function Gallery({ shots, pair }: { shots: Shot[]; pair: Pair }) {
  const [index, setIndex] = useState<number | null>(null);
  const [start, setStart] = useState(0);
  const [narrow, resize] = useState(() => window.matchMedia('(max-width: 640px)').matches);
  useEffect(() => {
    const media = window.matchMedia('(max-width: 640px)');
    const sync = () => resize(media.matches);
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, []);
  if (!shots.length) return null;
  const count = narrow || shots.length === 1 ? 1 : 2;
  const page = Math.min(start, shots.length - count);
  return <>
    <div className="ps-shots" style={{ gridTemplateColumns: 'repeat(' + count + ', minmax(0, 1fr))' }}>
      {shots.slice(page, page + count).map((s, i) => <button type="button" key={s.sha256} onClick={() => setIndex(page + i)} title={s.name}>
        <Cover pair={pair} hash={s.sha256} /><span><span>{s.kind === 'player' ? '启动首帧' : s.name.split('/').at(-1)}</span><ArrowUpRight size={13} /></span>
      </button>)}
    </div>
    {shots.length > count && <div className="ps-between ps-pager">
      <small aria-live="polite">版本截图 · {page + 1}{count > 1 && ' – ' + (page + count)} / {shots.length}</small>
      <div className="ps-actions">
        <Button className="icon" aria-label="上一组截图" disabled={!page} onClick={() => setStart(Math.max(0, page - count))}><ChevronLeft size={14} /></Button>
        <Button className="icon" aria-label="下一组截图" disabled={page + count >= shots.length} onClick={() => setStart(page + count)}><ChevronRight size={14} /></Button>
      </div>
    </div>}
    {index != null && shots[index] && <Modal wide title={shots[index].name} close={() => { setStart(Math.floor(index / count) * count); setIndex(null); }}>
      <div className="ps-fullshot"><Cover pair={pair} hash={shots[index].sha256} /></div>
      <div className="ps-between"><Button disabled={index === 0} onClick={() => setIndex(index - 1)}>上一张</Button>
        <span>{index + 1} / {shots.length}</span><Button disabled={index === shots.length - 1} onClick={() => setIndex(index + 1)}>下一张</Button></div>
      <small>SHA-256 · {shots[index].sha256}</small>
    </Modal>}
  </>;
}
