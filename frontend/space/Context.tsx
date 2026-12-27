import { useState } from 'react';
import { Bell, ClipboardCheck, FilePlus2, GitBranch, Layers, Pause, RotateCcw, Save } from 'lucide-react';
import { studioApi } from '../studio/api';
import { ModelLog } from './ModelLog';
import { endpoint, post, resumable, running } from './api';
import { Block, Button, Empty, Metrics, Notice, Status, TextTools, date, label, num } from './ui';
import type { Handoff, PageProps, Watch } from './types';

const topics = { gaps: '遗留问题', decisions: '调度决定', tasks: '任务与负责人', requirements: '需求基线',
  architecture: '架构摘录', tests: '回归用例', files: '改动文件', recovery: '返工与恢复' };
const limits = { calls: '调用次数', tokens: '输入与输出 tokens', peak: '单次上下文峰值', idleMinutes: '无更新分钟数' };
const alertLabels: Record<string, string> = { pause_requested: '已请求暂停', pause_failed: '请求暂停失败，请手动检查', reminded: '已提醒' };

export function Context(props: PageProps) {
  const { data: d } = props;
  const v = d.version;
  const u = v.usage;
  const mismatch = u.input != null && u.cached != null && u.cached > u.input;
  const ratio = u.input && u.cached != null && !mismatch ? (100 * u.cached / u.input).toFixed(1) + '%' : '—';
  return <div className="ps-stack">
    <Block title={<><Layers size={16} />本轮上下文</>} right={<Status state={v.status} />}>
      <Metrics items={[
        ['已计量输入', num(u.input), '估算 ' + num(u.estimated)], ['缓存命中', ratio, num(u.cached) + ' tokens'],
        ['输出', num(u.output), '用量缺失 ' + num(u.unknown) + ' 次'], ['单次峰值', num(u.peak), '与总输入分开计算'],
        ['压缩', num(u.compacted), '分片 ' + num(u.sharded) + ' 次'],
      ]} />
      {mismatch && <Notice>缓存计量超过输入计量，两项可能采用不同统计范围。仅列出原值，未计算命中率。</Notice>}
      {!!u.truncated.length && <Notice>曾被截断的内容 · {u.truncated.join('、')}</Notice>}
      {u.unknown != null && u.unknown > 0 && <Notice>部分调用未返回计量。以下用量提醒只能依据已经记录的部分触发。</Notice>}
    </Block>
    <ModelLog telemetry={d.telemetry} />
    <div className="ps-split">
      <div className="ps-stack"><HandoffEditor {...props} /><HandoffHistory {...props} /></div>
      <div className="ps-stack"><WatchEditor {...props} key={d.watch.revision} /><Recovery {...props} /></div>
    </div>
  </div>;
}

function WatchEditor({ data: d, actions }: PageProps) {
  const [state, change] = useState<Watch>(d.watch);
  const v = d.version;
  const save = async (enabled: boolean) => {
    const autoPause = !actions.team && !!state.autoPause;
    if (enabled && autoPause && !await actions.confirm({ title: '允许达到阈值时暂停本轮？',
      message: '由本机控制器检查已记录的数据，达到任一阈值后请求安全暂停并生成交接。已达阈值会在下一次检查时触发。', confirmLabel: '开启自动暂停' })) return;
    await actions.act(() => post(endpoint(v, '/watch'), { enabled, autoPause, calls: state.calls ?? 0, tokens: state.tokens ?? 0,
      idleMinutes: state.idleMinutes ?? 0, peak: state.peak ?? 0, revision: d.watch.revision }), enabled ? '本轮监控已开启' : '本轮监控已关闭');
  };
  const totals = { calls: v.usage.calls, tokens: v.usage.input == null && v.usage.output == null ? null : (v.usage.input ?? 0) + (v.usage.output ?? 0),
    idleMinutes: v.updated ? Math.max(0, Math.floor((Date.now() - Date.parse(v.updated)) / 60000)) : null, peak: v.usage.peak };
  const active = (running(v.status) && v.status !== 'stop_requested') || resumable(v.status) || v.status.startsWith('awaiting');
  return <Block title={<><Bell size={16} />运行监控</>} right={<Status state={d.watch.enabled ? 'active' : 'unknown'}>{d.watch.enabled ? '已开启' : '未开启'}</Status>}>
    {active ? <div className="ps-form">
      <p>达到任意阈值后提醒一次，0 表示关闭。控制器约每 10 秒检查，无法限制已发出的调用。等待期间仅检查无更新时长，不重复暂停。</p>
      {(Object.keys(limits) as Array<keyof typeof limits>).map(k => {
        const max = state[k] ?? 0;
        return <label key={k}>{limits[k]}<small>当前 {num(totals[k])}</small>
          <input type="number" min={0} step={1} value={max} aria-label={limits[k]} onChange={e => change({ ...state, [k]: e.target.valueAsNumber || 0 })} />
          {max > 0 && <progress value={totals[k] ?? 0} max={max} />}</label>;
      })}
      {!actions.team && <label><input type="checkbox" checked={!!state.autoPause} onChange={e => change({ ...state, autoPause: e.target.checked })} />
        <Pause size={13} />同时请求安全暂停</label>}
      <div className="ps-actions"><Button className="primary" disabled={!actions.editable || actions.busy} onClick={() => save(true)}>保存并开启</Button>
        {d.watch.enabled && <Button disabled={!actions.editable || actions.busy} onClick={() => save(false)}>关闭监控</Button>}</div>
    </div> : <p>本轮已经结束，监控仅对运行中或等待恢复的任务开放。</p>}
    {d.alerts.length > 0 && <div className="ps-rows">{d.alerts.map(a => <div key={a.id}>
      <b>{alertLabels[a.action] || a.action}</b><p>{a.message}</p><small>{date(a.at)}</small></div>)}</div>}
  </Block>;
}

function HandoffEditor({ data, actions }: PageProps) {
  const [sections, choose] = useState(['gaps', 'decisions', 'tasks', 'requirements', 'tests']);
  const [note, write] = useState('');
  const [limit, size] = useState(3600);
  const [draft, set] = useState<Handoff | null>(null);
  const generate = (save: boolean) => actions.act(async () => {
    const { handoff } = await post<{ handoff: Handoff }>(endpoint(data.version, save ? '/handoff' : '/outline'), { sections, note, limit });
    set(handoff);
  }, save ? '交接已保存，可在持续迭代中选用' : undefined);
  return <Block title={<><FilePlus2 size={16} />整理交接</>} right={<small>从已有记录提取 · 无模型调用</small>}>
    <div className="ps-form">
      <div className="ps-actions">{Object.entries(topics).map(([id, name]) => <label key={id}>
        <input type="checkbox" checked={sections.includes(id)} onChange={() => {
          set(null); choose(old => old.includes(id) ? old.filter(s => s !== id) : [...old, id]);
        }} />{name}</label>)}</div>
      <label>人工备注<textarea maxLength={2000} rows={4} value={note} placeholder="下一位接手者必须保留什么，优先检查哪些问题？"
        onChange={e => { set(null); write(e.target.value); }} /></label>
      <div className="ps-between"><label className="ps-inline">篇幅上限<select value={limit} onChange={e => { set(null); size(+e.target.value); }}>
        {[1200, 2400, 3600, 6000, 12000].map(n => <option key={n} value={n}>{num(n)} 字</option>)}</select></label>
        <div className="ps-actions">
          <Button disabled={actions.busy || !actions.editable} onClick={() => generate(false)}>预览内容</Button>
          <Button className="primary" disabled={actions.busy || !actions.editable} onClick={() => generate(true)}><Save size={14} />保存交接</Button>
        </div></div>
      {draft && <><small>{draft.text.length} / {draft.limit} 字 · 篇幅限制省略 {draft.omitted} 条</small>
        <pre className="ps-prose">{draft.text}</pre></>}
    </div>
  </Block>;
}

function HandoffHistory({ data, actions }: PageProps) {
  const current = data.handoffs.find(h => !h.stale);
  const useHandoff = (id: string) => { actions.editDraft({ handoffId: id }); actions.go('continuation'); };
  return <Block title={<><ClipboardCheck size={16} />交接记录</>} right={current && actions.editable &&
    <Button className="subtle" title="带入最近一条有效交接" onClick={() => useHandoff(current.id)}><GitBranch size={15} />用于迭代</Button>}>
    {!data.handoffs.length && <Empty>还没有保存过交接</Empty>}
    {data.handoffs.map(h => <details key={h.id}>
      <summary>{date(h.at)} · {h.text.length} 字 {h.stale && <Status state="stale" />}</summary>
      <pre className="ps-prose">{h.text}</pre>
      {!h.stale && actions.editable && <Button onClick={() => useHandoff(h.id)}>带入这条交接</Button>}
      <TextTools name={'handoff-' + h.id.slice(0, 8) + '.md'} text={h.text} />
    </details>)}
  </Block>;
}

function Recovery({ data: d, actions }: PageProps) {
  const v = d.version;
  const restore = async (checkpointId: string) => {
    const ok = await actions.confirm({ title: '回滚隔离工作区？',
      message: '将恢复到选中检查点，并使后续节点证据过期。回滚前创建救援引用。请先核对尚未提交的内容。', tone: 'danger', confirmLabel: '确认回滚' });
    if (!ok) return;
    await actions.act(async () => {
      const restored = await studioApi.rollbackCheckpoint(v.projectId, v.id, { checkpointId });
      actions.toast('已回滚，救援引用 ' + restored.rescueRef);
    });
  };
  return <Block title={<><RotateCcw size={15} />恢复与检查点</>}>
    <Button onClick={() => actions.go('activity')}>查看运行控制</Button>
    {!d.checkpoints.length && <p>未登记 Git 检查点。运行恢复以原工作流保存的断点为准。</p>}
    <div className="ps-rows">{d.checkpoints.map(cp => <div key={cp.id}>
      <strong>{label(cp.node)} · {cp.summary}</strong><small>{date(cp.at)}</small>
      {v.mode === 'brownfield' && (resumable(v.status) || v.status === 'failed') &&
        <Button onClick={() => restore(cp.id)} disabled={actions.busy || !actions.editable}>恢复此检查点</Button>}
    </div>)}</div>
  </Block>;
}
