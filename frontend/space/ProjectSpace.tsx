import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Activity, ArrowLeft, BookOpen, Boxes, ChevronRight, FolderInput, GitBranch, History, LayoutGrid, ListChecks, NotebookTabs, Plus, Radio, RefreshCw, Waypoints, X, type LucideIcon } from 'lucide-react';
import { readSpaceLocation, writeSpaceLocation } from './location';
import { BrandMark } from '../studio/Sidebar';
import { groupProjects, keyOf, pending, running, useSpaceData, why } from './api';
import { Button, Empty, Loading, Notice, VersionStatus, date, short, versionName } from './ui';
import type { Actions, Navigation, Pair, Panel, Section, SessionDraft, Work } from './types';
import { Library, LiveBoard } from './Library';
import { CaseLibrary } from './CaseLibrary';
import { LocalReleases } from './LocalReleases';
import { Overview } from './Overview';
import { ActivityDesk } from './ActivityDesk';
import { Quality } from './Quality';
import { Versions } from './Versions';
import { Iteration } from './Iteration';
import { Context } from './Context';
import { Files } from './Files';
import './space.css';

const sections: [Section, string, LucideIcon][] = [
  ['works', '我的项目', LayoutGrid], ['live', '实时协作', Radio], ['cases', '实测记录', BookOpen], ['imports', '本机核对', FolderInput],
];
const panels: [Panel, string, LucideIcon][] = [
  ['overview', '运行概览', Boxes], ['activity', 'Agent 工作台', Activity], ['quality', '测试验收', ListChecks],
  ['versions', '版本对比', History], ['continuation', '持续迭代', GitBranch], ['context', '上下文与交接', Waypoints],
  ['files', '代码与资料', NotebookTabs],
];

export default function ProjectSpace(nav: Navigation) {
  const [start] = useState(() => readSpaceLocation(sections.map(s => s[0]), panels.map(p => p[0])));
  const [section, setSection] = useState<Section>(start.section);
  const [pair, setPair] = useState<Pair | null>(start.pair);
  const [panel, go] = useState<Panel>(start.panel);
  useEffect(() => { writeSpaceLocation(section, pair, panel); }, [section, pair, panel]);
  // Keep unsaved edits in memory only, scoped to a single run and this open workspace.
  const [drafts, updateDrafts] = useState<Record<string, SessionDraft>>({});
  const draftKey = pair ? keyOf(pair) : '';
  const draft = drafts[draftKey] ?? { feedback: '', handoffId: '', retry: '' };
  const editDraft = (patch: Partial<SessionDraft>) => {
    if (draftKey) updateDrafts(old => ({ ...old, [draftKey]: { ...(old[draftKey] ?? draft), ...patch } }));
  };
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const scroll = useRef<HTMLDivElement>(null);
  const refresh = useCallback(() => { setRevision(n => n + 1); setError(''); }, []);
  const { catalog, detail, connected } = useSpaceData(pair, revision, section === 'live' || !!pair);
  const works = useMemo(() => groupProjects(catalog.data?.projects ?? []), [catalog.data]);
  const work = pair ? works.find(w => w.versions.some(v => keyOf(v) === keyOf(pair))) : null;
  const select = useCallback((p: Pair, next: Panel = 'overview') => {
    setPair({ projectId: p.projectId, id: p.id }); go(next); setError('');
  }, []);
  const [releaseId, setRelease] = useState('');
  const home = (target: Section, record = '') => { setPair(null); setSection(target); setRelease(record); setError(''); };
  useEffect(() => { scroll.current?.scrollTo({ top: 0 }); }, [section, panel, pair?.id, pair?.projectId]);
  const act: Actions['act'] = async (job, message) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await job();
      refresh();
      if (message) nav.toast(message);
    } catch (e) { setError(why(e)); }
    finally { setBusy(false); lock.current = false; }
  };
  const actions: Actions = { ...nav, draft, editDraft, go, act, select, refresh, busy, editable: !!catalog.data?.editable, team: !!catalog.data?.team };
  const activeCount = works.flatMap(w => w.versions).filter(v => running(v.status) || pending(v.status) || v.pendingIssues > 0).length;
  const alert = error || catalog.error || detail.error;
  const current = detail.data;
  const props = work && current ? { data: current, work, actions } : null;
  return <div className="ps" data-testid="project-space">
    <header className="ps-bar">
      <div className="ps-brand"><button onClick={nav.exit} type="button" title="返回主流程图" aria-label="返回主流程图"><ArrowLeft size={16} /></button>
        <BrandMark /><strong>运行与版本</strong></div>
      <nav className="ps-sections" aria-label="运行与版本">
        {sections.map(([id, title, Icon]) => <button key={id} type="button" aria-current={section === id ? 'page' : undefined}
          onClick={() => home(id)}><Icon size={15} />{title}{id === 'live' && activeCount > 0 && <b>{activeCount}</b>}</button>)}
      </nav>
      <div className="ps-actions">
        <Button className="icon" title="刷新记录" aria-label="刷新记录" onClick={refresh} disabled={busy}><RefreshCw size={15} className={busy ? 'ps-spin' : ''} /></Button>
        {actions.editable && <Button className="primary" onClick={nav.create}><Plus size={15} />新建项目</Button>}
      </div>
    </header>
    {alert && <div role="alert" className="ps-error"><span>{alert}</span>
      <button type="button" onClick={refresh}>重新读取</button>{error && <button type="button" aria-label="关闭提醒" onClick={() => setError('')}><X size={15} /></button>}</div>}
    <div ref={scroll} className="ps-scroll">
      <main className="ps-main">
        {catalog.data && !actions.editable && <Notice>团队只读模式。项目变更、运行控制和验收记录由负责人操作。</Notice>}
        {pair && <div className="ps-breadcrumb">
          <button type="button" aria-label={'返回' + sections.find(([id]) => id === section)?.[1]} onClick={() => home(section)}>
            <ArrowLeft size={14} />{sections.find(([id]) => id === section)?.[1]}
          </button>
          <ChevronRight size={13} /><span>{work?.name || '项目记录'}</span>
        </div>}
        {pair && props && <div key={keyOf(pair)} className="ps-detail">
          <VersionHeader work={props.work} actions={actions} pair={pair} panel={panel} />
          <nav className="ps-tabs" aria-label="版本工作区">
            {panels.map(([id, title, Icon]) => <button key={id} type="button" aria-label={title} aria-current={panel === id ? 'page' : undefined}
              onClick={() => go(id)}><Icon size={15} />{title}{id === 'activity' && props.data.discussion.pending > 0 && <b className="ps-indicator">{props.data.discussion.pending}</b>}</button>)}
          </nav>
          {panel === 'overview' && <Overview {...props} />}
          {panel === 'activity' && <ActivityDesk {...props} connected={connected} />}
          {panel === 'quality' && <Quality {...props} />}
          {panel === 'versions' && <Versions {...props} />}
          {panel === 'continuation' && <Iteration {...props} />}
          {panel === 'context' && <Context {...props} />}
          {panel === 'files' && <Files {...props} />}
        </div>}
        {pair && !props && (alert ? <Empty>暂时无法读取这个版本</Empty> : <Loading />)}
        {!pair && !catalog.data && !alert && section !== 'imports' && <Loading />}
        <div hidden={!!pair || section !== 'works'}>{catalog.data && <Library works={works} actions={actions} navigate={home} />}</div>
        {!pair && section === 'live' && <LiveBoard works={works} actions={actions} />}
        {!pair && section === 'cases' && <CaseLibrary actions={actions} works={works} openRelease={id => home('imports', id)} />}
        {!pair && section === 'imports' && <LocalReleases actions={actions} works={works} initialId={releaseId} />}
      </main>
    </div>
  </div>;
}

function VersionHeader({ work, actions, pair, panel }: { work: Work; actions: Actions; pair: Pair; panel: Panel }) {
  const v = work.versions.find(x => keyOf(x) === keyOf(pair))!;
  return <div className="ps-between ps-version-head">
    <div><div className="ps-title-line"><h1>{work.name}</h1><VersionStatus v={v} /></div>
      <small>{v.stack} · {v.mode === 'brownfield' ? '仓库迭代' : '新建项目'} · {v.candidate ? '候选 ' + short(v.candidate) : '运行 ' + short(v.id)}</small>
    </div>
    <div className="ps-actions">
      <select aria-label="切换运行版本" value={keyOf(pair)}
        onChange={e => { const next = work.versions.find(x => keyOf(x) === e.target.value); if (next) actions.select(next, panel); }}>
        {work.versions.map(item => <option key={keyOf(item)} value={keyOf(item)}>{item.favorite ? '★ ' : ''}{versionName(item)} · {date(item.created)} · {short(item.id)}</option>)}
      </select>
      <Button onClick={() => actions.act(() => actions.open(v.projectId, v.id, 'overview'))}><Waypoints size={15} />主流程图</Button>
    </div>
  </div>;
}
