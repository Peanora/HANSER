import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, CodeXml, FileDiff, MessageSquareText, Pause, Play, RotateCw, Send, Square, UsersRound, Zap } from 'lucide-react';
import { ModelLog } from './ModelLog';
import { Discussion } from './Discussion';
import { studioApi } from '../studio/api';
import type { StageCommand } from '../studio/contracts';
import { lower, Block, Button, Empty, Metrics, Notice, SearchField, Status, date, duration, label, num, short, time } from './ui';
import { pending, resumable, running } from './api';
import type { Detail, LogItem, PageProps, Task } from './types';

export function RunControls({ data, actions }: Pick<PageProps, 'data' | 'actions'>) {
  const v = data.version;
  const editable = actions.editable && !actions.busy;
  const work = async (name: 'pauseRun' | 'resumeRun' | 'stopAutomatic') => {
    const resume = name === 'resumeRun';
    const stop = name === 'stopAutomatic';
    if (stop || resume) {
      const ok = await actions.confirm({
        title: resume ? '从断点恢复运行？' : '停止这个版本的运行？',
        message: resume ? '恢复沿用原运行的模型与审批配置，后续调用可能产生费用。' : '将请求终止本轮。未完成的步骤可能需要重新执行。',
        confirmLabel: resume ? '确认恢复' : '请求停止', tone: stop ? 'danger' : 'primary',
      });
      if (!ok) return;
    }
    await actions.act(() => studioApi[name](v.projectId, v.id), resume ? '已请求恢复' : stop ? '已请求停止' : '将在安全检查点暂停');
  };
  return <div className="ps-actions">
    {v.status === 'running' && <Button disabled={!editable || v.autoPause} onClick={() => work('pauseRun')}><Pause size={14} />{v.autoPause ? '等待暂停' : '暂停'}</Button>}
    {resumable(v.status) && <Button className="primary" disabled={!editable} onClick={() => work('resumeRun')}><Play size={14} />恢复执行</Button>}
    {running(v.status) && <Button className="danger" disabled={!editable || v.status === 'stop_requested'} onClick={() => work('stopAutomatic')}><Square size={13} />停止</Button>}
    {pending(v.status) && <Button className="primary" disabled={!editable}
      onClick={() => actions.act(() => actions.open(v.projectId, v.id, v.status === 'awaiting_prd_approval' ? 'meeting' : 'execution'))}>前往决策<ArrowRight size={14} /></Button>}
    <Button onClick={() => actions.go('context')}><Zap size={14} />监控与交接</Button>
  </div>;
}

export function ActivityDesk(props: PageProps & { connected: boolean }) {
  const { data: d, actions, connected } = props;
  const v = d.version;
  const [role, setRole] = useState('');
  const [taskId, pick] = useState('');
  const [node, setNode] = useState('');
  const [compare, setCompare] = useState('');
  const current = d.agents.find(a => a.role === role);
  const tasks = d.tasks.filter(t => !role || t.role === role || current?.stages.includes(t.stage));
  const currentTask = tasks.find(t => t.id === taskId) ?? tasks[0];
  const editable = actions.editable && !actions.busy;
  const reworkable = ['failed', 'interrupted_recoverable', 'paused'].includes(v.status);
  const events = d.events.filter(e => !node || e.node === node);
  const selectRole = (r: string) => { setRole(r); pick(''); setNode(''); setCompare(''); };
  const openStage = (id: string) => actions.act(() => actions.open(v.projectId, v.id, 'execution', id));
  return <div className="ps-stack">
    <div className="ps-between">
      <div className="ps-actions"><Status state={running(v.status) ? 'active' : 'unknown'}>
        {running(v.status) ? (connected ? '实时连接' : '定时同步') : '历史回放'}</Status>
        <small>更新于 {date(v.updated)} · {d.agents.length} 个角色 · {d.tasks.length} 项任务 · {num(v.usage.calls)} 次调用</small></div>
      <RunControls {...props} />
    </div>
    {d.reason && !v.delivered && <Notice danger>{d.reason}</Notice>}
    <div className="ps-agent-layout">
      <Block title={<><UsersRound size={16} />协作角色</>} className="ps-agent-index">
        <div className="ps-agent-list">
          <button type="button" aria-pressed={!role} onClick={() => selectRole('')}>全部角色<small>{d.events.length} 条</small></button>
          {d.agents.map(a => <button key={a.role} type="button" aria-pressed={role === a.role} onClick={() => selectRole(a.role)}>
            <span><strong>{label(a.role)}</strong><small>{[a.tasks.length ? a.tasks.length + ' 项任务' : '', a.calls == null ? '' : num(a.calls) + ' 次调用',
                !a.tasks.length && a.calls == null ? a.stages.length ? '阶段记录' : '事件记录' : ''].filter(Boolean).join(' · ')}</small></span>
            {a.state && a.state !== 'unknown' && <Status state={a.state} />}
          </button>)}
        </div>
      </Block>
      <div className="ps-stack">
        {current && <Block title={label(role) + (current.models.length ? ' · ' + current.models.join(' / ') : '')}>
          <Metrics items={[[ '输入 / 输出', num(current.input) + ' / ' + num(current.output)], ['命令 / 失败', num(current.commands) + ' / ' + num(current.failed)],
            ['上下文峰值', num(current.peak)], ['累计耗时', duration(current.duration)]]} />
          {d.agents.length > 1 && <label className="ps-inline">并排查看<select value={compare} onChange={e => setCompare(e.target.value)}>
            <option value="">单个角色</option>{d.agents.filter(a => a.role !== role).map(a => <option value={a.role} key={a.role}>{label(a.role)}</option>)}</select></label>}
        </Block>}
        <Block title="执行阶段" right={<Button className="subtle" onClick={() => actions.act(() => actions.open(v.projectId, v.id, 'tasks'))}>查看任务图<ArrowRight size={13} /></Button>}>
          <div className="ps-flow">{d.stages.map((s, i) => <button type="button" key={s.id} aria-pressed={node === s.id}
            onClick={() => setNode(node === s.id ? '' : s.id)}><b><span>{String(i + 1).padStart(2, '0')}</span> {s.name}</b><Status state={s.status} />
            <small>{duration(s.duration)}{stageCalls(d, s.id)}</small></button>)}</div>
          {node && <div className="ps-between ps-margin"><p>{d.stages.find(s => s.id === node)?.summary || label(node)}</p>
            <Button onClick={() => openStage(node)}>节点原始证据</Button></div>}
          {!d.stages.length && <Empty>暂无阶段记录</Empty>}
        </Block>
        <div className={compare ? 'ps-columns' : 'ps-stack'}>
          {[role, ...(compare ? [compare] : [])].map(r => <Timeline key={r + node} role={r} events={events} omitted={d.omitted} />)}
        </div>
      </div>
    </div>
    {(role || node) && <ModelLog key={role + '/' + node} telemetry={d.telemetry} role={role} node={node} />}
    <Discussion {...props} focus={node ? 'stage/' + node : taskId && currentTask ? 'task/' + currentTask.id : 'run/'} />
    <div className="ps-columns">
      <Block title="任务与文件" right={<span className="ps-actions"><Button className="subtle" onClick={() => actions.go('files')}><FileDiff size={14} />源码与补丁</Button></span>}>
        {currentTask ? <>
          <select aria-label="选择任务" className="ps-wide" value={currentTask.id} onChange={e => pick(e.target.value)}>
            {tasks.map(t => <option key={t.id} value={t.id}>{t.id} · {t.title || label(t.role)}</option>)}
          </select>
          <TaskSummary task={currentTask} />
          {d.coordination && currentTask.control && editable && <StageControls key={currentTask.id} data={d} actions={actions} task={currentTask} />}
        </> : <Empty>此角色没有登记的工作项</Empty>}
      </Block>
      <Block title="决策与干预" right={<Button className="subtle" onClick={() => actions.go('quality')}>核对验收<ArrowRight size={13} /></Button>}>
        {d.coordination && <StageInbox data={d} actions={actions} />}
        {reworkable && <Retry data={d} actions={actions} />}
        {!reworkable && !d.coordination && <p>{v.delivered ? '已交付版本保留原始运行记录，可在持续迭代中提出新要求。' :
          '本轮没有可直接改派的分阶段任务。可在检查点暂停或进入原工作台处理审批。'}</p>}
        <div className="ps-rows">{[...d.decisions].reverse().map((item, i) => <div key={i}>
          <strong>{label(item.node)} · {item.action}</strong><p>{item.reason}</p><small>{date(item.at)}</small>
        </div>)}</div>
      </Block>
    </div>
  </div>;
}

function stageCalls(data: Detail, node: string) {
  const row = data.telemetry.stages.find(s => s.node === node);
  return row?.calls != null ? ' · ' + row.calls + ' 次调用' : '';
}

function Timeline({ events, role, omitted }: { events: LogItem[]; role: string; omitted: number }) {
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState('');
  const [cursor, setCursor] = useState<number | null>(null);
  const [playing, play] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const items = useMemo(() => events.filter(e => (!role || e.role === role) && (!kind || e.kind === kind) &&
    lower([e.role, e.message, e.node, label(e.role)].join(' ')).includes(lower(search))), [events, role, search, kind]);
  const end = Math.min(cursor ?? items.length, items.length);
  const visible = items.slice(Math.max(0, end - 100), end);
  useEffect(() => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [end, items.at(-1)?.at, search, kind]);
  useEffect(() => {
    if (!playing) return;
    if (end >= items.length) { play(false); setCursor(null); return; }
    const timer = window.setTimeout(() => setCursor(end + 1), 850);
    return () => clearTimeout(timer);
  }, [playing, end, items.length]);
  return <Block title={<><MessageSquareText size={15} />{role ? label(role) : '协作事件'}</>} right={<small>{end} / {items.length}</small>}>
    <div className="ps-between"><SearchField value={search} change={s => { setSearch(s); setCursor(null); }} placeholder="搜索日志、工具或任务" />
      <select value={kind} aria-label="事件类型" onChange={e => { setKind(e.target.value); setCursor(null); }}><option value="">全部事件</option>
        {[...new Set(events.map(e => e.kind).filter(Boolean))].map(k => <option key={k} value={k}>{label(k)}</option>)}</select></div>
    <div className="ps-timeline" ref={box}>{visible.length ? visible.map((e, i) => <div key={i} className={e.level === 'error' ? 'error' : ''}>
      <small>{time(e.at)}</small><div><b>{label(e.role)}</b><small>{label(e.node)} · {label(e.kind)}</small><p>{e.message}</p></div>
    </div>) : <Empty>没有匹配的事件</Empty>}</div>
    {!!items.length && <div className="ps-playback">
      <Button className="icon" aria-label={playing ? '暂停回放' : '播放事件'} onClick={() => { if (end === items.length) setCursor(1); play(!playing); }}>
        {playing ? <Pause size={14} /> : <Play size={14} />}</Button>
      <input type="range" min={1} max={Math.max(items.length, 1)} value={Math.max(end, 1)} aria-label="回放位置"
        onChange={e => { play(false); setCursor(e.target.valueAsNumber); }} />
      <Button onClick={() => { play(false); setCursor(null); }}>跟随最新</Button></div>}
    {omitted > 0 && <small>较早的 {omitted} 条事件可在原节点记录中查阅。</small>}
  </Block>;
}

function TaskSummary({ task: t }: { task: Task }) {
  return <><div className="ps-between ps-margin"><strong>{label(t.role)} · {t.title || t.id}</strong><Status state={t.status} /></div>
    <p>{t.reason}</p><dl className="ps-facts">
      <div><dt>依赖</dt><dd>{t.depends.join('、') || '无记录'}</dd></div>
      <div><dt>需求</dt><dd>{t.requirements.join('、') || '无记录'}</dd></div>
      <div><dt>提交</dt><dd>{short(t.commit)}</dd></div>
      <div><dt>允许范围</dt><dd>{t.scope.join(' · ') || '未记录'}</dd></div>
    </dl>
    <div className="ps-rows">{t.files.map(f => <div key={f}><CodeXml size={14} /> <code>{f}</code></div>)}</div></>;
}
type ControlProps = Pick<PageProps, 'data' | 'actions'>;
function sendCommand({ data, actions }: ControlProps, input: StageCommand, done: () => void) {
  const plan = data.coordination;
  const v = data.version;
  if (!plan) return;
  return actions.act(async () => {
    const response = await studioApi.stageCommand(v.projectId, v.id, plan.planRevision, {
      ...input, sessionId: plan.sessionId, expectedRevision: plan.revision,
    });
    actions.toast(response.requiresResume ? '指令已登记，请恢复执行以生效' : '调度已收到指令');
    done();
  });
}

function StageControls({ data, actions, task }: ControlProps & { task: Task }) {
  const [owner, assign] = useState(task.role);
  const [note, setNote] = useState('');
  const control = task.control;
  if (!control || !['running', 'paused', 'interrupted_recoverable'].includes(data.version.status)) return null;
  const send = (kind: StageCommand['kind']) => sendCommand({ data, actions }, {
    kind, taskId: task.id, expectedLease: control.lease || undefined, expectedAttempt: control.attempt,
    expectedTaskRevision: control.revision, note: note.trim(), owner: kind === 'assign' ? owner.trim() : undefined,
  }, () => setNote(''));
  return <div className="ps-form">
    <label>调整负责人<input maxLength={64} value={owner} onChange={e => assign(e.target.value)} /></label>
    <label>交接指令<textarea maxLength={1200} value={note} onChange={e => setNote(e.target.value)} rows={3} /></label>
    <div className="ps-actions"><Button onClick={() => send('assign')} disabled={!owner.trim() || !note.trim()}>改派</Button>
      <Button onClick={() => send('hold')}>暂缓任务</Button><Button onClick={() => send('resume')}>恢复任务</Button></div>
  </div>;
}

function StageInbox({ data, actions }: ControlProps) {
  const plan = data.coordination!;
  const [note, setNote] = useState('');
  const [index, select] = useState('');
  const targets = [...plan.questions.map(q => ({ ...q, issue: false })), ...plan.issues.map(q => ({ ...q, issue: true }))];
  const item = targets.find(x => x.id === index) || targets[0];
  const send = (kind: StageCommand['kind']) => sendCommand({ data, actions }, {
    kind, issueId: item.issue ? item.id : undefined, questionId: item.issue ? undefined : item.id, note: note.trim(),
  }, () => setNote(''));
  const disabled = !actions.editable || actions.busy || !note.trim();
  return <>
    {item && <div className="ps-form">
      <label>需要答复<select value={item.id} onChange={e => select(e.target.value)}>
        {targets.map(t => <option value={t.id} key={t.id}>{t.issue ? '缺陷' : '提问'} · {t.id}</option>)}</select></label>
      <p>{item.text}</p>
      <textarea aria-label="回复意见" rows={3} value={note} maxLength={1200} onChange={e => setNote(e.target.value)} />
      <div className="ps-actions">
        <Button className="primary" onClick={() => send(item.issue ? 'feedback' : 'answer')} disabled={disabled}><Send size={14} />答复</Button>
        {item.issue && <Button onClick={() => send('retry_check')} disabled={disabled}>请求复验</Button>}
      </div>
    </div>}
    <div className="ps-rows">{[...plan.commands].reverse().map(c => <div key={c.id}>
      <b>{label(c.kind)} · {c.taskId}</b><p>{c.note}</p>
      <small>{c.error || (c.received ? '已接收' : '等待接收')} · {date(c.at)}</small>
    </div>)}</div>
  </>;
}

function Retry({ data, actions }: ControlProps) {
  const v = data.version;
  const [node, setNode] = useState(data.stages.find(s => s.status === 'failed')?.id || v.stage || 'coding');
  const feedback = actions.draft.retry;
  const setFeedback = (value: string) => actions.editDraft({ retry: value });
  const retry = async () => {
    if (!await actions.confirm({ title: '安排节点返工？', message: '将从 ' + label(node) + ' 重新执行并使后续旧证据失效。模型调用可能产生费用。', confirmLabel: '确认用量并返工' })) return;
    await actions.act(async () => {
      await studioApi.retryNode(v.projectId, v.id, { nodeId: node, modelUsageConfirmed: true, feedback: feedback.trim() });
      setFeedback('');
    }, '已请求返工');
  };
  return <div className="ps-form">
    <label>返工起点<select value={node} onChange={e => setNode(e.target.value)}>
      {Array.from(new Set([v.stage, ...data.stages.map(s => s.id), 'coding'].filter(Boolean))).map(id => <option key={id} value={id}>{label(id)}</option>)}
    </select></label>
    <label>修订意见<textarea autoFocus={!!feedback} value={feedback} maxLength={1200} rows={3} onChange={e => setFeedback(e.target.value)}
      placeholder="说明希望修复的行为，保留原有测试与验收条件" /></label>
    <div className="ps-actions">
      <Button className="primary" disabled={actions.busy || !actions.editable || !feedback.trim()} onClick={retry}><RotateCw size={14} />定向返工</Button>
      <Button onClick={() => actions.act(() => actions.open(v.projectId, v.id, 'testing'))}>按测试报告选项返工</Button>
    </div>
  </div>;
}
