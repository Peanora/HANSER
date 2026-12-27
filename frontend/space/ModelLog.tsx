import { useMemo, useState } from 'react';
import { BarChart3, ChevronLeft, ChevronRight } from 'lucide-react';
import { Block, Button, Empty, Metrics, SearchField, Status, duration, label, lower, num } from './ui';
import type { CallRow, Detail } from './types';

type Props = Pick<Detail, 'telemetry'> & { role?: string; node?: string };
const scale = (values: Array<number | null>) => Math.max(1, ...values.map(v => v ?? 0));

export function ModelLog({ telemetry: t, role, node }: Props) {
  const [filter, choose] = useState('');
  const [search, setSearch] = useState('');
  const [abnormal, failures] = useState(false);
  const [index, pick] = useState(0);
  const [page, change] = useState(0);
  const filtered = useMemo(() => t.calls.filter(r => (!role || r.role === role) && (!node || node === r.node) &&
    (!filter || filter === r.node) && (!abnormal || r.error || !!r.failed || !r.measured) &&
    lower([r.purpose, r.role, label(r.role), r.model, label(r.node), r.backend].join(' ')).includes(lower(search)))
    .reverse(), [t.calls, filter, search, abnormal, role, node]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / 20));
  const current = Math.min(pageCount - 1, page);
  const rows = filtered.slice(current * 20, (current + 1) * 20);
  const selected = rows.find(r => r.index === index) ?? rows[0];
  const names = [...new Set(t.calls.filter(r => !role || role === r.role).map(r => r.node).filter(Boolean))];
  const max = scale(t.stages.map(s => s.input));
  const all = !role && !node;
  if (!t.calls.length && !t.stages.length) return null;
  if (!all && !filtered.length && !filter && !abnormal && !search) return null;
  return <Block title={<><BarChart3 size={16} />{role ? label(role) + ' · ' : ''}调用记录</>}
    right={<small>按回执顺序 · {filtered.length} 条{t.omitted > 0 && '，更早的 ' + t.omitted + ' 条已省略'}</small>}>
    {all && !!t.stages.length && <div className="ps-usage-bars">
      {t.stages.map(stage => <button key={stage.node} type="button" aria-pressed={filter === stage.node}
        onClick={() => { choose(stage.node === filter ? '' : stage.node); change(0); }}>
        <strong>{stage.title || label(stage.node)}</strong><span>{num(stage.calls)} 次</span>
        <progress max={max} value={stage.input ?? 0} aria-label={label(stage.node) + ' 输入 tokens'} />
        <span>{num(stage.input)} 输入</span><small>峰值 {num(stage.peak)} · 累计 {duration(stage.elapsed)}</small>
      </button>)}
    </div>}
    <p>累计时长包含并行调用，可能超过整轮耗时。原始提示词和模型输出不在这里展示。</p>
    {!!t.calls.length && <>
      <div className="ps-between ps-filters">
        <SearchField value={search} change={s => { setSearch(s); change(0); }} placeholder="搜索模型、角色或调用用途" />
        <div className="ps-actions">
          {!node && <select aria-label="按调用阶段筛选" value={filter} onChange={e => { choose(e.target.value); change(0); }}>
            <option value="">全部阶段</option>{names.map(id => <option key={id} value={id}>{label(id)}</option>)}
          </select>}
          <label><input type="checkbox" checked={abnormal} onChange={e => { failures(e.target.checked); change(0); }} />仅异常或用量不完整</label>
        </div>
      </div>
      {selected ? <div className="ps-columns">
        <div><div className="ps-picklist ps-call-list">
          {rows.map(r => <button key={r.index} type="button" aria-pressed={r === selected} onClick={() => pick(r.index)}>
            <span><strong>#{r.index} · {label(r.node)} · {label(r.role)}</strong><small>{r.purpose || r.model || '用途未记录'}</small></span>
            <span>{duration(r.elapsed)}<small>{r.error ? '调用异常' : r.failed ? r.failed + ' 次命令失败' : r.measured ? num(r.input) + ' 输入' : '用量缺失'}</small></span>
          </button>)}
        </div>
        {pageCount > 1 && <div className="ps-between ps-margin">
          <Button disabled={current === 0} onClick={() => change(current - 1)}><ChevronLeft size={14} />较新记录</Button>
          <small>{current + 1} / {pageCount}</small>
          <Button disabled={current + 1 >= pageCount} onClick={() => change(current + 1)}>更早记录<ChevronRight size={14} /></Button>
        </div>}</div>
        <CallInfo item={selected} />
      </div> : <Empty>没有符合条件的回执</Empty>}
    </>}
  </Block>;
}

function CallInfo({ item: r }: { item: CallRow }) {
  return <div>
    <div className="ps-between"><h3>#{r.index} · {r.model || '未登记模型'}</h3>
      <Status state={r.error ? 'failed' : !r.measured ? 'unknown' : 'passed'}>
        {r.error ? '调用异常' : r.measured ? '有用量记录' : '用量不完整'}</Status></div>
    <p>{r.purpose || '用途未记录'} · {r.finish || '结束原因未记录'}</p>
    <Metrics items={[[ '输入', num(r.input)], ['输出', num(r.output)], ['缓存输入', num(r.cached)], ['峰值', num(r.peak)],
      ['耗时', duration(r.elapsed)], ['请求数', num(r.requests)], ['工具命令', num(r.commands)], ['失败命令', num(r.failed)]]} />
    {r.backend && <small>执行方式 · {r.backend}</small>}
  </div>;
}
