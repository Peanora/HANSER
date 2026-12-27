import { useEffect, useState } from 'react';
import { cache, fileStatus, sortRecords, matchRelease } from './release-cache';
import { frameWarning } from './frame';
import { LocalPicture } from './LocalPicture';
import type { LocalRecord } from './local-releases';
import { ArrowRight, BookOpen, CircleDot, CopyPlus, FileSearch, HardDrive, Star } from 'lucide-react';
import { studioApi } from '../studio/api';
import { history, type Historical } from './case-records';
import { Button, Empty, Modal, Notice, SearchField, Status, TextTools, VersionStatus, date, lower, versionName } from './ui';
import { stackIcon } from './Library';
import type { Actions, Work } from './types';
import { keyOf, why } from './api';

export function CaseLibrary({ works, actions, openRelease }: { works: Work[]; actions: Actions; openRelease: (id: string) => void }) {
  const [saved, setSaved] = useState<LocalRecord[] | null>(null);
  const [failure, report] = useState(false);
  useEffect(() => {
    let mounted = true;
    cache('list').then(rows => { if (mounted) setSaved(sortRecords(rows)); })
      .catch(() => { if (mounted) report(true); });
    return () => { mounted = false; };
  }, []);
  const [selected, choose] = useState<Historical | null>(null);
  const [q, filter] = useState('');
  const [scope, set] = useState('all');
  const marked = works.flatMap(w => w.versions.filter(v => v.favorite).map(v => ({ v, w })));
  const matches = (value: string) => lower(value).includes(lower(q));
  const records = history.filter(h => matches([h.title, h.stack, h.route, h.id].join(' ')) &&
    (scope === 'all' || scope === 'tracked' || h.status === scope));
  const mine = marked.filter(({ v, w }) => matches([w.name, v.title, v.label, v.notes].join(' ')) &&
    (scope === 'all' || scope === 'local' || (scope === 'delivered' && v.delivered) || (scope === 'failed' && v.status === 'failed')));
  const local = (scope === 'all' || scope === 'saved') ? (saved || []).filter(r =>
    matches([r.title, r.label, r.stack, r.run, r.commit].join(' '))) : [];
  return <>
    <div className="ps-page-head ps-between">
      <div><h1>实测记录</h1><p>{marked.length} 个本机标记 · {saved?.length ?? '—'} 条浏览器留档 · {history.length} 条随库资料 · 历史结果仅适用于对应版本</p></div>
      <SearchField value={q} change={filter} placeholder="搜索案例、技术栈或流程" />
    </div>
    <div className="ps-pills ps-spaced">
      {[['all', '全部'], ['local', '我的实测'], ['saved', '本机留档'], ['tracked', '仓库收录'], ['delivered', '已交付'], ['failed', '失败案例'], ['interrupted', '评审中断']].map(([id, name]) =>
        <button key={id} type="button" aria-pressed={id === scope} onClick={() => set(id)}>{name}</button>)}
    </div>
    <div className="ps-cards">
      {mine.map(({ w, v }) => <article className="ps-block ps-case" key={keyOf(v)}>
        <header className="ps-between"><div className="ps-actions"><Star size={16} />本机标记</div><VersionStatus v={v} /></header>
        <h2>{w.name}</h2><small>{versionName(v)} · {date(v.created)}</small><p>{v.notes || v.title || v.description}</p>
        <footer className="ps-between"><span>{v.stack}</span><Button onClick={() => actions.select(v)}>查看记录<ArrowRight size={14} /></Button></footer>
      </article>)}
      {local.map(r => {
        const status = fileStatus(r, matchRelease(r, works));
        const cover = r.images.find(img => img.verified && img.name !== 'first-frame.png') ?? r.images.find(img => img.verified);
        const title = r.title.match(/《([^》]+)》/u)?.[1] || r.title;
        return <article key={r.id} className="ps-block ps-case">
          <header className="ps-between"><div className="ps-actions"><HardDrive size={16} />本机留档</div>
            <Status state={status}>{status === 'passed' ? '文件已核对' : status === 'failed' ? '存在不一致' : '部分待核对'}</Status></header>
          {cover && <button className={'ps-thumbnail' + (cover.name === 'first-frame.png' ? ' frame' : '')} type="button" onClick={() => openRelease(r.id)} aria-label={'查看留档 ' + r.title}>
            <LocalPicture thumbnail image={cover} /></button>}
          <h2 title={r.title}>{title}</h2><small>{r.label && r.label !== title ? r.label + ' · ' : ''}{date(r.date || r.loaded)} · {r.stack}</small>
          <p>{(r.kind === 'archive' ? 'Web 交付清单' : 'Unity 发布目录') +
            ' · ' + r.proofs.length + ' 项核对 · ' + r.images.length + ' 张图片'}</p>
          {frameWarning(r.frame) && <Status state="unknown">首帧待复核</Status>}
          <footer className="ps-between"><small>留档于 {date(r.loaded)}</small>
            <Button onClick={() => openRelease(r.id)}>打开留档<ArrowRight size={14} /></Button></footer>
        </article>;
      })}
      {records.map(h => {
        const Icon = stackIcon(h.stack);
        return <article key={h.id} className="ps-block ps-case">
          <header className="ps-between"><div className="ps-actions"><span className="ps-case-symbol"><Icon size={18} /></span>{h.id} · {h.stack}</div>
            <Status state={h.status}>{h.status === 'example' ? '示例' : h.status === 'failed' ? '交付未通过' : h.status === 'interrupted' ? '评审中断' : '历史交付'}</Status></header>
          <h2>{h.title}</h2><small>{h.route}</small>
          <p>{h.conclusion}</p>
          <footer className="ps-between"><small>{h.evidence[0]}</small><Button onClick={() => choose(h)}><FileSearch size={14} />查看依据</Button></footer>
        </article>;
      })}
    </div>
    {failure && <Notice>当前浏览器未能读取留档。仍可查阅工作流与仓库中的案例。</Notice>}
    {!records.length && !mine.length && !local.length && (scope !== 'saved' || saved) && <Empty icon={<BookOpen size={24} />}>
      {scope === 'saved' && !saved?.length ? '在“本机核对”保存记录后，可以在这里再次查看。' : scope === 'local' ? '在运行概览的“标记版本”中勾选“标为实测记录”，即可收录这次运行。' : '没有符合条件的案例'}
    </Empty>}
    {selected && <CaseDetail record={selected} actions={actions} close={() => choose(null)} />}
  </>;
}

function CaseDetail({ record: h, actions, close }: { record: Historical; actions: Actions; close: () => void }) {
  const [failure, fail] = useState('');
  const create = () => actions.act(async () => {
    if (!h.requirements) return;
    try {
      const { project } = await studioApi.createProject({ name: h.title + ' · 复现', filename: 'requirements.md', content: h.requirements });
      await actions.open(project.id, undefined, 'requirements');
    } catch (e) { fail(why(e)); throw e; }
  });
  return <Modal title={h.title} close={close} wide>
    <small>{h.stack} · {h.route}</small><p>{h.conclusion}</p>
    <div className="ps-rows">{h.evidence.map(item => <div className="ps-actions" key={item}><CircleDot size={13} />{item}</div>)}</div>
    <dl className="ps-facts">
      <div><dt>出处</dt><dd>{h.source}</dd></div>
      {h.runId && <div><dt>运行编号</dt><dd>{h.runId}</dd></div>}
      {h.sha && <div><dt>历史 ZIP</dt><dd>{h.sha}</dd></div>}
    </dl>
    {h.command && <details><summary>源码仓库内的独立复验命令</summary><pre className="ps-prose">{h.command}</pre>
      <TextTools name={h.id + '-verify.txt'} text={h.command} /></details>}
    {h.requirements ? <>
      <details><summary>查看原始需求</summary><pre className="ps-prose">{h.requirements}</pre></details>
      <small>仅复制需求生成新项目。需重新确认技术栈、模型用量与启动操作。</small>
      <div className="ps-actions end"><Button className="primary" disabled={actions.busy || !actions.editable} onClick={create}>
        <CopyPlus size={14} />从原始需求新建</Button></div>
    </> : <Notice>仓库中没有对应的完整需求原稿，保留运行结论与复验入口。</Notice>}
    {failure && <Notice danger>{failure}</Notice>}
  </Modal>;
}
