import { useState } from 'react';
import { CheckCheck, MessageSquarePlus, MessagesSquare, RotateCcw, Send } from 'lucide-react';
import { endpoint, post, why } from './api';
import { Block, Button, Empty, Modal, Notice, Status, date } from './ui';
import type { PageProps, Thread } from './types';

const categories = { blocker: '阻塞', question: '问题', decision: '决定', note: '备注' };
const replies = { reply: '跟进', reopen: '重新打开', resolve: '已解决' };

type Props = PageProps & { focus: string };

export function Discussion({ data, actions, focus }: Props) {
  const [scope, filter] = useState('open');
  const [selected, choose] = useState('');
  const [newItem, create] = useState(false);
  const { items, pending, blockers, revision } = data.discussion;
  const rows = items.filter(t => scope === 'all' || (scope === 'open' && !t.closed) || (scope === 'done' && t.closed));
  const active = rows.find(t => t.id === selected) ?? rows[0];
  const send = async (patch: object) => {
    const { item } = await post<{ item: Thread }>(endpoint(data.version, '/discussion'), { ...patch, revision });
    filter(item.closed ? 'done' : 'open');
    choose(item.id);
    create(false);
  };
  return <Block title={<><MessagesSquare size={16} />协作事项</>}
    right={<div className="ps-actions"><small>{pending} 项待处理 · {blockers} 项阻塞</small>
      {actions.editable && <Button onClick={() => create(true)}><MessageSquarePlus size={15} />新建事项</Button>}</div>}>
    <div className="ps-between">
      <div className="ps-pills">{[['open', '待处理'], ['done', '已解决'], ['all', '全部事项']].map(([key, name]) =>
        <button key={key} type="button" aria-pressed={key === scope} onClick={() => filter(key)}>{name}</button>)}</div>
      <Button className="subtle" onClick={() => actions.go('context')}>整理交接</Button>
    </div>
    {active ? <div className="ps-columns ps-margin">
      <div className="ps-picklist">{rows.map(t => <button key={t.id} type="button" aria-pressed={active.id === t.id} onClick={() => choose(t.id)}>
        <span><small>{categories[t.category]} · {t.label}</small>
          <strong>{t.message.length > 64 ? t.message.slice(0, 64) + '…' : t.message}</strong><small>{date(t.updated)} · {t.replies.length} 条跟进</small></span>
        <Status state={t.closed ? 'passed' : t.category === 'blocker' ? 'blocked' : 'pending'}>{t.closed ? '已解决' : '待处理'}</Status>
      </button>)}</div>
      <Conversation key={active.id} thread={active} actions={actions} send={send} />
    </div> : <Empty>{scope === 'done' ? '还没有已解决的事项' : '当前没有待处理的协作事项'}</Empty>}
    <small>事项只记录在本次运行下。未解决的问题和阻塞会进入交接中的遗留问题，决定与结论会进入调度决定。这里的留言不会直接发给模型。</small>
    {newItem && <Compose data={data} actions={actions} send={send} focus={focus} close={() => create(false)} />}
  </Block>;
}

type Save = (patch: object) => Promise<void>;
function Conversation({ thread: t, actions, send }: Pick<PageProps, 'actions'> & { thread: Thread; send: Save }) {
  const [message, set] = useState('');
  const disabled = actions.busy || !message.trim();
  const reply = (op: 'reply' | 'resolve' | 'reopen') => actions.act(async () => {
    await send({ op, id: t.id, message });
    set('');
  }, '跟进已记录');
  return <div className="ps-form"><h3>{t.label} · {categories[t.category]}</h3>
    <div className="ps-rows ps-comments"><div><small>{date(t.opened)} · 提出</small><p>{t.message}</p></div>
      {t.replies.map((entry, i) => <div key={i}><small>{date(entry.at)} · {replies[entry.op]}</small><p>{entry.message}</p></div>)}
    </div>
    {actions.editable && <>
      <label>跟进说明<textarea value={message} onChange={e => set(e.target.value)} maxLength={1200} rows={3} placeholder="写下核对结果、解决依据或下一步行动" /></label>
      <div className="ps-actions">
        <Button disabled={disabled} onClick={() => reply('reply')}><Send size={14} />添加跟进</Button>
        {t.closed ? <Button disabled={disabled} onClick={() => reply('reopen')}><RotateCcw size={14} />重新打开</Button>
          : <Button disabled={disabled} className="primary" onClick={() => reply('resolve')}><CheckCheck size={14} />标为已解决</Button>}
      </div>
    </>}
  </div>;
}

function Compose({ data, actions, focus, send, close }: Omit<Props, 'work'> & { send: Save; close: () => void }) {
  const [target, bind] = useState(focus || 'run/');
  const [category, choose] = useState('question');
  const [message, set] = useState('');
  const [error, fail] = useState('');
  const save = () => actions.act(async () => {
    const i = target.indexOf('/');
    try { await send({ op: 'open', category, message, scope: target.slice(0, i), ref: target.slice(i + 1) }); }
    catch (e) { fail(why(e)); throw e; }
  }, '已记录协作事项');
  return <Modal title="新建协作事项" close={close}>
    <label>关联对象<select value={target} onChange={e => bind(e.target.value)}>
      <option value="run/">本次运行</option>
      {data.stages.map(s => <option value={'stage/' + s.id} key={'stage/' + s.id}>阶段 · {s.name}</option>)}
      {data.tasks.map(t => <option value={'task/' + t.id} key={'task/' + t.id}>任务 · {t.id} · {t.title}</option>)}
    </select></label>
    <label>事项类型<select value={category} onChange={e => choose(e.target.value)}>
      {Object.entries(categories).map(([k, text]) => <option key={k} value={k}>{text}</option>)}
    </select></label>
    <label>事项内容<textarea autoFocus maxLength={1200} rows={5} value={message} onChange={e => set(e.target.value)} /></label>
    {error && <Notice danger>{error}</Notice>}
    <div className="ps-actions end"><Button onClick={close}>取消</Button>
      <Button className="primary" onClick={save} disabled={!message.trim() || actions.busy}>记录事项</Button></div>
  </Modal>;
}
