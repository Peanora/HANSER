import { useState } from 'react';
import { Activity, Archive, ArrowRight, Box, Boxes, Braces, Check, CodeXml, Ellipsis, FolderGit2, FolderOpen, Gauge, GitBranch, History, LayoutGrid, List, PanelsTopLeft, Pin, Plus, Radio, Terminal, type LucideIcon } from 'lucide-react';
import { studioApi } from '../studio/api';
import { keyOf, pending, post, resumable, running } from './api';
import { Block, Button, Cover, Empty, Modal, Notice, SearchField, Status, VersionStatus, date, label, lower, num, short, versionName } from './ui';
import type { Actions, Project, Section, Version, Work } from './types';

type Props = { works: Work[]; actions: Actions };
const states = [['all', '全部'], ['active', '开发中'], ['completed', '已交付'], ['unfinished', '未完成'], ['archived', '已归档']];
const stackNames: Record<string, string> = {
  'node-zero-dep-web': 'Web · Node.js', 'node-ts-cli': 'Node CLI', unity: 'Unity', unreal: 'Unreal Engine', godot: 'Godot', 'node-sqlite-web': 'Web · SQLite', 'node-cli': 'Node CLI',
  'ts-npm-sdk': 'TypeScript SDK', 'static-html': 'Web', 'node-mcp-bot': 'MCP',
};
export const stackName = (id: string) => stackNames[id] || id;

function matches(w: Work, q: string) {
  if (!q) return true;
  return [w.name, ...w.stacks, ...w.members.map(p => p.name), ...w.versions.flatMap(v => [v.id, v.candidate, v.title, v.label, v.notes])]
    .some(s => lower(s).includes(lower(q)));
}
function inState(w: Work, state: string) {
  return state === 'all' ? !w.archived : w.state === state;
}

export function Library({ works, actions, navigate }: Props & { navigate: (target: Section) => void }) {
  const [q, search] = useState('');
  const [state, filter] = useState('all');
  const [grid, toggle] = useState(false);
  const [editing, edit] = useState<Work | null>(null);
  const [sort, order] = useState('recent');
  const [stack, tech] = useState('');
  const all = works.filter(w => matches(w, q) && (!stack || w.stacks.includes(stack)));
  const shown = all.filter(w => inState(w, state));
  if (sort === 'versions') shown.sort((a, b) => b.versions.length - a.versions.length);
  if (sort === 'name') shown.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
  const visible = works.filter(w => !w.archived);
  const count = visible.flatMap(w => w.versions);
  const current = count.find(v => v.projectId === actions.currentId && v.id === actions.currentRunId);
  const stacks = [...new Set(works.flatMap(w => w.stacks))];
  return <>
    <div className="ps-page-head ps-between">
      <div><h1>我的项目</h1><p>{visible.length} 个项目组 · {count.length} 次运行 · {count.filter(v => v.delivered).length} 个已交付版本</p></div>
      <SearchField value={q} change={search} placeholder="搜索项目组、版本或提交编号" />
    </div>
    {current && !q && !stack && state === 'all' && <section aria-label="主流程当前运行" className="ps-block ps-current-run">
      <div className="ps-between">
        <div className="ps-stack"><div className="ps-actions"><small>主流程当前运行</small><VersionStatus v={current} /></div>
          <h2>{current.project} · {versionName(current)}</h2>
          <small>{date(current.created)} · {short(current.id)}{current.pendingIssues > 0 ? ' · ' + current.pendingIssues + ' 项待处理' : ''}</small></div>
        <div className="ps-actions">
          <Button className="primary" onClick={() => actions.select(current, 'activity')}><Activity size={15} />Agent 工作台</Button>
          <Button onClick={() => actions.select(current, 'quality')}>测试验收</Button>
          <Button onClick={() => actions.select(current, 'versions')}>版本对比</Button>
        </div>
      </div>
    </section>}
    <div className="ps-between ps-filters">
      <div className="ps-pills">{states.map(([id, title]) => <button key={id} type="button" aria-pressed={id === state}
        onClick={() => filter(id)}>{title}<span>{all.filter(w => inState(w, id)).length}</span></button>)}</div>
      <div className="ps-actions">
        {stacks.length > 1 && <select aria-label="技术栈筛选" value={stack} onChange={e => tech(e.target.value)}>
          <option value="">全部技术栈</option>{stacks.map(s => <option key={s} value={s}>{stackName(s)}</option>)}</select>}
        <select aria-label="排序" value={sort} onChange={e => order(e.target.value)}>
          <option value="recent">最近更新</option><option value="name">按名称</option><option value="versions">版本最多</option></select>
        <div className="ps-toggle">{([[true, LayoutGrid, '卡片视图'], [false, List, '列表视图']] as const).map(([id, Icon, title]) =>
          <button type="button" aria-label={title} title={title} aria-pressed={id === grid} key={title} onClick={() => toggle(id)}><Icon size={15} /></button>)}</div>
      </div>
    </div>
    <div className={grid ? 'ps-cards' : 'ps-cards rows'}>
      {shown.map(w => <WorkCard key={w.group} work={w} actions={actions} edit={() => edit(w)} />)}
    </div>
    {!shown.length && <Block><Empty icon={<FolderOpen size={35} />} action={works.length ?
      <Button onClick={() => { search(''); filter('all'); tech(''); }}>清除筛选</Button> :
      <div className="ps-actions">
        <Button onClick={() => navigate('cases')}>浏览实测记录</Button>
        <Button onClick={() => navigate('imports')}>读取发布包</Button>
        {actions.editable && <Button className="primary" onClick={actions.create}><Plus size={15} />从需求新建项目</Button>}
      </div>}>
      {works.length ? '这个筛选条件下还没有项目组' : '此处尚无项目。可以新建项目、查看实测记录或核对已有交付文件。'}
    </Empty></Block>}
    {editing && <Organizer key={editing.group} work={editing} works={works} actions={actions} close={() => edit(null)} />}
  </>;
}

function WorkCard({ work, actions, edit }: { work: Work; actions: Actions; edit: () => void }) {
  const v = work.current;
  const lastShipment = work.versions.find(x => x.delivered);
  const first = work.members[0];
  const enter = () => v ? actions.select(v) : void actions.act(() => actions.open(first.id, undefined, 'requirements'));
  const Icon = stackIcon(v?.stack || first.stack);
  const stacks = work.stacks.map(stackName).join(' / ');
  return <article className="ps-work" data-testid="work-card">
    <button type="button" className="ps-cover" onClick={enter} aria-label={'查看项目 ' + work.name}>
      {v?.thumbnail ? <Cover pair={v} hash={v.thumbnail} fallback={v.fallback} empty={<Emblem icon={Icon} work={work} />} />
        : <Emblem icon={Icon} work={work} />}
      <span className="ps-cover-tag">{work.archived ? <Status state="archived" /> : v ? <VersionStatus v={v} /> : <Status state="pending">尚未运行</Status>}</span>
    </button>
    <div className="ps-work-info">
      <div className="ps-between"><h3><button type="button" onClick={enter} aria-label={'打开 ' + work.name} title={work.name}>
        {work.pinned && <Pin size={14} />}{work.name}</button></h3>
        {actions.editable && <Button className="icon subtle" aria-label={'管理 ' + work.name} title="管理项目分组" onClick={edit}><Ellipsis size={18} /></Button>}
      </div>
      <div className="ps-meta"><span className="ps-row-status">
        {work.archived ? <Status state="archived" /> : v ? <VersionStatus v={v} /> : <Status state="pending">尚未运行</Status>}
      </span><span title={stacks}>{stacks || '未指定技术栈'}</span>
        {v && <><i />{versionName(v)}</>}<i />{date(work.updated)}</div>
      {v?.alert && <p className="ps-warn">{v.alert}</p>}
      {lastShipment && !v?.delivered && <button type="button" className="ps-link" onClick={() => actions.select(lastShipment)}>上次交付 · {versionName(lastShipment)} <ArrowRight size={13} /></button>}
      <footer className="ps-between">
        <button type="button" className="ps-link dim" disabled={!v} onClick={() => v && actions.select(v, 'versions')}>
          <History size={14} />{work.versions.length} 个版本</button>
        {v && (running(v.status) || pending(v.status)) ? <Button onClick={() => actions.select(v, 'activity')}><Radio size={14} />实时查看</Button>
          : first.origin && !v ? <StartFork project={first} actions={actions} /> :
          <Button onClick={enter}>{v ? '查看运行' : '查看需求'}<ArrowRight size={14} /></Button>}
      </footer>
    </div>
  </article>;
}

export function stackIcon(stack: string) {
  if (/unity|godot|unreal/iu.test(stack)) return Box;
  if (/cli|worker/iu.test(stack)) return Terminal;
  if (/sdk|library/iu.test(stack)) return Braces;
  if (/mcp|bot/iu.test(stack)) return Boxes;
  return PanelsTopLeft;
}
function Emblem({ icon: Icon, work }: { icon: LucideIcon; work: Work }) {
  const n = [...work.name].reduce((sum, c) => sum + c.charCodeAt(0), 0) % 4;
  return <span className={'ps-emblem shade-' + n} aria-hidden="true">
    <svg viewBox="0 0 360 150" preserveAspectRatio="xMidYMid slice" fill="none">
      <path d="M-24 30H65Q86 30 92 51T127 75H233Q253 75 259 99T288 122H386" />
      <path d="M-18 116H62Q89 116 95 95T126 75H230Q252 75 259 50T287 25H382" />
      {[65, 95, 262, 288].map((x, i) => <circle cx={x} cy={[30, 95, 42, 122][i]} key={x} r="4" />)}
    </svg>
    <span><Icon size={39} strokeWidth={1.45} /></span>
  </span>;
}

export function StartFork({ project, actions }: { project: Project; actions: Actions }) {
  const start = async () => {
    if (!actions.editable || !project.origin) return;
    const ok = await actions.confirm({ title: '从隔离分支启动开发？',
      message: project.name + ' · 基线 ' + short(project.origin.commit) + '。将使用当前角色默认模型，可能产生费用。需求审批保持开启。', confirmLabel: '确认用量并启动' });
    if (!ok) return;
    await actions.act(async () => {
      const target = await post<{ repoPath: string; commit: string }>('/api/space/' + project.id + '/fork-target', {});
      const { run } = await studioApi.startRun(project.id, { engine: 'agentic', workflowTemplate: 'standard', modelUsageConfirmed: true,
        executionMode: 'brownfield', targetRepoPath: target.repoPath, sourceCommit: target.commit, requirePrdApproval: true });
      actions.select({ projectId: project.id, id: run.id }, 'activity');
    });
  };
  return <Button className="primary" disabled={actions.busy || !actions.editable} onClick={start}>启动分支<ArrowRight size={14} /></Button>;
}
function Organizer({ work, works, actions, close }: Props & { work: Work; close: () => void }) {
  const [title, rename] = useState(work.name);
  const [pinned, pin] = useState(work.pinned);
  const [archived, archive] = useState(work.archived);
  const [joining, join] = useState('');
  const [error, showError] = useState('');
  const target = works.find(w => w.group === joining);
  const members = [...work.members, ...(target?.members ?? [])];
  const save = (single?: Project) => actions.act(async () => {
    try {
      if (single) await post('/api/space/' + single.id + '/organize', {
        title: single.name, archived: single.archived, pinned: false, groupWith: null, revision: single.revision,
      });
      else await post('/api/space/group', {
        title: title.trim(), pinned, archived, projects: members.map(p => ({ id: p.id, revision: p.revision })),
      });
      close();
    } catch (e) { showError(e instanceof Error ? e.message : '保存失败'); throw e; }
  }, '已更新项目组');
  return <Modal title="管理项目分组" close={close}>
    <label>项目组名称<input value={title} maxLength={100} onChange={e => rename(e.target.value)} /></label>
    <div className="ps-actions">
      <label><input type="checkbox" checked={pinned} onChange={e => pin(e.target.checked)} /><Pin size={15} />置顶</label>
      <label><input type="checkbox" checked={archived} onChange={e => archive(e.target.checked)} /><Archive size={15} />归档</label>
    </div>
    <label>合并其他项目组<select value={joining} onChange={e => join(e.target.value)}><option value="">保持当前分组</option>
      {works.filter(w => w.group !== work.group).map(w => <option key={w.group} value={w.group}>{w.name} · {w.versions.length} 版</option>)}</select></label>
    <small>仅影响这里的分组和名称。历史运行、项目目录和 Git 分支保持原样。</small>
    <div className="ps-rows">{members.map(p => <div key={p.id} className="ps-between">
      <div><strong>{p.name}</strong><small>{short(p.id)} · {p.versions.length} 次运行</small></div>
      {work.members.includes(p) && work.members.length > 1 && <Button disabled={actions.busy} onClick={() => save(p)}>单独拆出</Button>}
    </div>)}</div>
    {target && <Notice>将统一使用上面的名称、置顶和归档状态，以后可以按项目拆开。</Notice>}
    {error && <Notice danger>{error}</Notice>}
    <div className="ps-actions end"><Button onClick={close}>取消</Button>
      <Button className="primary" disabled={!title.trim() || actions.busy} onClick={() => save()}><Check size={15} />保存分组</Button></div>
  </Modal>;
}

export function LiveBoard({ works, actions }: Props) {
  const [search, setSearch] = useState('');
  const versions = works.filter(w => !w.archived && matches(w, search)).flatMap(w => w.versions);
  const bands: [string, LucideIcon, (v: Version) => boolean][] = [
    ['正在运行', Activity, v => running(v.status)], ['等待决策', Gauge, v => pending(v.status)],
    ['可恢复', History, v => resumable(v.status)], ['受阻与失败', GitBranch, v => ['failed', 'interrupted', 'stopped'].includes(v.status)],
  ];
  const unresolved = versions.filter(v => v.pendingIssues > 0);
  const drafts = works.filter(w => matches(w, search)).flatMap(w => w.members).filter(p => !p.archived && p.origin && !p.versions.length);
  return <>
    <div className="ps-page-head ps-between"><div><h1>实时协作</h1><p>跨项目查看运行状态 · 每隔约 5 秒更新，进入任务后订阅实时事件</p></div>
      <SearchField value={search} change={setSearch} placeholder="筛选项目或运行编号" /></div>
    {!!unresolved.length && <Block title="待跟进的协作事项" className="ps-spaced">
      <div className="ps-rows">{unresolved.map(v => <button className="ps-run-row" key={keyOf(v)} type="button" onClick={() => actions.select(v, 'activity')}>
        <strong>{v.project} · {versionName(v)}</strong><span>{v.pendingIssues} 项待处理</span>
      </button>)}</div>
    </Block>}
    {drafts.length > 0 && <Block title="待启动的独立分支" className="ps-spaced">
      <div className="ps-rows">{drafts.map(p => <div className="ps-between" key={p.id}><div><strong>{p.name}</strong>
        <small>{p.origin?.branch} · {short(p.origin?.commit)}</small></div>
        <div className="ps-actions">
          <Button onClick={() => actions.act(() => actions.open(p.id, undefined, 'requirements'))}>查看需求</Button>
          <StartFork project={p} actions={actions} /></div></div>)}</div></Block>}
    <div className="ps-columns">
      {bands.map(([name, Icon, match]) => {
        const rows = versions.filter(match).sort((a, b) => b.updated.localeCompare(a.updated));
        return <Block title={<><Icon size={16} />{name}</>} key={name} right={<small>{rows.length} 次运行</small>}>
          {rows.length === 0 ? <Empty>暂无{name}的任务</Empty> :
            <div className="ps-rows ps-monitor">{rows.map(v => <button type="button" className="ps-run-row" key={keyOf(v)}
              onClick={() => actions.select(v, 'activity')}>
              <span><strong>{v.project}</strong><small>{versionName(v)} · {label(v.stage)} · {num(v.usage.calls)} 次调用</small>
                {v.alert && <small className="ps-warn">{v.alert}</small>}</span>
              <span><VersionStatus v={v} /><small>{date(v.updated)}</small></span>
            </button>)}</div>}
        </Block>;
      })}
    </div>
  </>;
}
