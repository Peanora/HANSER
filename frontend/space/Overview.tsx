import { useState } from 'react';
import { ArrowRight, CheckCheck, ClipboardList, Download, ExternalLink, FileCode2, GitBranch, GitCompare, History, ListChecks, Pencil, Play, Radio, Square, Star } from 'lucide-react';
import { studioApi } from '../studio/api';
import { canDownload } from '../studio/delivery';
import type { AutomaticDeliveryStatus } from '../studio/types';
import { frameWarning } from './frame';
import { EnginePanel, FrameWarning } from './Quality';
import { endpoint, keyOf, pending, post, running, useResource, why } from './api';
import { Block, Button, Cover, Empty, Gallery, Metrics, Modal, Notice, Status, VersionStatus, date, duration, label, num, short, versionName } from './ui';
import type { Actions, Detail, PageProps, Result, Shot, Version } from './types';

export function Overview({ data, work, actions }: PageProps) {
  const [edit, setEdit] = useState(false);
  const v = data.version;
  const { coverage: c } = data;
  const tests = data.checks.filter(t => t.type === 'experience');
  const handleEdit = () => setEdit(true);
  const heading = v.title?.startsWith('《' + work.name + '》') ? v.title.slice(work.name.length + 2).trim() : v.title;
  return <div className="ps-stack">
    <div className="ps-split">
      <div className="ps-stack">
        <Block title={heading || v.project} right={<Button className="subtle" onClick={handleEdit} disabled={!actions.editable}>
          <Pencil size={14} />标记版本</Button>}>
          {v.notes && <p className="ps-copy">{v.notes}</p>}
          {v.description && <p className="ps-copy">{v.delivered && v.player
            ? '已归档 Windows 交付凭据。' + (c.experience.unknown ? '独立体验仍有 ' + c.experience.unknown + ' 项待验证。' : '可在测试验收中核对交互证据。')
            : v.description}</p>}
          <FrameWarning data={data} />
          {v.alert && <Notice>{v.alert}</Notice>}
          {data.reason && !v.delivered && <Notice danger>{data.reason}</Notice>}
          {data.images.length > 0 && <Gallery shots={data.images} pair={v} />}
          <div className="ps-actions ps-margin">
            {v.delivered && <Button className="primary" onClick={() => actions.go('continuation')}><GitBranch size={15} />从此版迭代</Button>}
            {!v.delivered && <Button className="primary" onClick={() => actions.go('activity')}><Radio size={15} />{running(v.status) || pending(v.status) ? '进入协作' : '查看过程与恢复'}</Button>}
            <Button onClick={() => actions.go('quality')}><ListChecks size={15} />查看验收</Button>
            <Button onClick={() => actions.go('files')}><FileCode2 size={15} />查看代码</Button>
          </div>
        </Block>
        <Block title="交付与复验" right={<VersionStatus v={v} />}>
          <Delivery data={data} actions={actions} />
        </Block>
        <EnginePanel v={v} />
        <Block title="验收概况" right={<Button className="subtle" onClick={() => actions.go('quality')}>全部记录<ArrowRight size={14} /></Button>}>
          <Metrics items={[
            ['已验证需求', c.requirements ? c.verified + ' / ' + c.requirements : '—'], ['有执行结果的用例', c.executed ? num(c.executed) : '未提供'],
            ['失败记录', num(c.failed)], ['待补证', num(c.unknown)],
          ]} />
          {tests.length > 0 && <div className="ps-rows">{tests.slice(0, 4).map(item => <div key={item.id} className="ps-between">
            <div><b>{item.id}</b> {item.title}</div><Status state={item.status} /></div>)}</div>}
          {v.player && (!tests.length || c.experience.unknown > 0) && <Notice>窗口记录无法证明交互正常。尚未验证的操作和玩法需要另行验收。</Notice>}
        </Block>
      </div>
      <div className="ps-stack">
        <Block title={<><History size={16} />版本历史</>} right={<Button className="subtle" onClick={() => actions.go('versions')}>
          <GitCompare size={15} />对比</Button>}>
          <div className="ps-version-list">{work.versions.map(row => <button key={keyOf(row)} className="ps-run-row" type="button"
            aria-current={row.id === v.id && row.projectId === v.projectId ? 'true' : undefined} onClick={() => actions.select(row)}>
            <span><strong>{row.favorite && <Star size={13} />}{versionName(row)}</strong><small>{date(row.created)}</small></span>
            <span><VersionStatus v={row} /><small>{short(row.candidate || row.id)}</small></span>
          </button>)}</div>
          {work.members.length > 1 && <small>汇总自 {work.members.length} 个项目记录</small>}
        </Block>
        <Block title="运行信息">
          <dl className="ps-facts">{([
            ['运行编号', v.id], ['开始时间', date(v.created)], ['更新于', date(v.updated)], ['当前阶段', label(v.stage)],
            ['开发流程', v.template], ['来源版本', v.parent], ['基线提交', v.base], ['分支', v.branch], ['候选提交', v.candidate],
            ['验证级别', v.level], ['正式包摘要', v.archive], ['播放器版本', v.player?.version], ['程序摘要', v.player?.sha256],
          ] as const).filter(([, text]) => text).map(([name, text]) => <div key={name}><dt>{name}</dt><dd>{text}</dd></div>)}</dl>
        </Block>
        <Block title="模型用量" right={<Button className="subtle" onClick={() => actions.go('context')}>查看上下文<ArrowRight size={14} /></Button>}>
          <Metrics items={[[ '调用次数', num(v.usage.calls)], ['累计调用时长', duration(v.usage.duration)],
            ['输入 tokens', num(v.usage.input)], ['输出 tokens', num(v.usage.output)]]} />
          <small>用量未知的调用 {num(v.usage.unknown)} 次 · 费用 {v.usage.cost == null ? '未记录' : '$' + v.usage.cost}</small>
        </Block>
      </div>
    </div>
    {edit && <EditVersion v={v} shots={data.images} actions={actions} close={() => setEdit(false)} />}
  </div>;
}

export function EditVersion({ v, shots, actions, close }: { v: Version; shots: Shot[]; actions: Actions; close: () => void }) {
  const [name, setName] = useState(v.label);
  const [notes, setNotes] = useState(v.notes);
  const [cover, chooseCover] = useState(v.cover);
  const [favorite, star] = useState(v.favorite);
  const [error, setError] = useState('');
  return <Modal title="标记版本" close={close}>
    <label>版本名称<input maxLength={48} placeholder="例如 V2.1" value={name} onChange={e => setName(e.target.value)} /></label>
    <label>版本说明<textarea rows={5} maxLength={2000} placeholder="本轮目标、关键改动、遗留问题" value={notes} onChange={e => setNotes(e.target.value)} /></label>
    {!!shots.length && <div className="ps-cover-field">
      <label>版本缩略图<select value={cover} onChange={e => chooseCover(e.target.value)}>
        <option value="">自动选择</option>
        {shots.map(s => <option key={s.sha256} value={s.sha256}>{s.kind === 'player' ? '启动首帧' : s.name.split('/').at(-1)}</option>)}
      </select></label>
      <Cover pair={v} hash={cover || shots[0].sha256} />
    </div>}
    <label><input type="checkbox" checked={favorite} onChange={e => star(e.target.checked)} />标为实测记录</label>
    {error && <Notice danger>{error}</Notice>}
    <div className="ps-actions end"><Button onClick={close}>取消</Button>
      <Button className="primary" disabled={actions.busy} onClick={() => actions.act(async () => {
        try { await post(endpoint(v, '/label'), { revision: v.revision, label: name, notes, favorite, cover }); close(); }
        catch (e) { setError(why(e)); throw e; }
      }, '已保存版本标记')}>保存标记</Button></div>
  </Modal>;
}

type PlayerCheck = { at: string; results: { name: string; status: Result; detail?: string; bytes?: number }[] };
function Delivery({ data, actions }: { data: Detail; actions: Actions }) {
  const v = data.version;
  const local = v.mode === 'brownfield';
  const adBase = '/api/projects/' + v.projectId + '/runs/' + v.id + '/automatic-delivery';
  const ad = useResource<AutomaticDeliveryStatus>(!local && v.delivered ? adBase + '?compact=1' : '');
  const [player, setPlayer] = useState<PlayerCheck>();
  const [preview, setPreview] = useState<string | null>();
  const currentPreview = preview === undefined ? ad.data?.preview?.url : preview;
  const [verdict, setVerdict] = useState('');
  const check = async () => {
    if (local) { setPlayer(await post<PlayerCheck>(endpoint(v, '/verify-player'), {})); return; }
    const answer = await actions.confirm({ title: '重新验证交付包？', message: '将在受控环境解包并运行验收，可能更新交付资格。本次不调用模型。', confirmLabel: '开始复验' });
    if (!answer) return;
    const { status } = await studioApi.verifyArchive(v.projectId, v.id);
    setVerdict(status);
    ad.reload();
  };
  const runPreview = async () => {
    const api = currentPreview ? studioApi.stopPreview : studioApi.startPreview;
    const result = await api(v.projectId, v.id);
    setPreview(result.preview.url);
    ad.reload();
  };
  const action = <Button onClick={() => actions.act(() => actions.open(v.projectId, v.id, 'delivery'))}><ClipboardList size={15} />详细交付报告</Button>;
  if (!v.delivered) return <Empty action={action}>该轮还没有可确认的通过凭据。可以查看阶段证据和诊断。</Empty>;
  return <div className="ps-stack">
    <p className="ps-copy">{v.player ? 'Windows 播放器 · ' + (frameWarning(data.frame) ? '请核对启动记录' : v.player.smoke === 'window-rendered' ? '已记录窗口截图' : '启动情况待核对') :
      local ? '仓库候选提交已记录，可以查看分支与变更。' : '下载与预览以当前交付包校验状态为准。'}</p>
    <div className="ps-actions">
      {v.player?.archive && player?.results.some(r => r.name === 'Windows.zip' && r.status === 'passed') && <a className="ps-btn" href={endpoint(v, '/player')} download><Download size={15} />下载 Windows 包</a>}
      {canDownload(ad.data) && <a className="ps-btn" href={adBase + '/download'} download><Download size={15} />下载交付包</a>}
      {(ad.data?.previewAvailable || currentPreview) && actions.editable && <Button disabled={actions.busy} onClick={() => actions.act(runPreview)}>
        {currentPreview ? <><Square size={14} />停止预览</> : <><Play size={14} />启动预览</>}</Button>}
      {currentPreview && <a className="ps-btn" href={currentPreview} target="_blank" rel="noopener noreferrer">打开预览<ExternalLink size={14} /></a>}
      {actions.editable && (v.player || ad.data?.canRetryArchiveVerification || canDownload(ad.data)) &&
        <Button onClick={() => actions.act(check)} disabled={actions.busy}><CheckCheck size={15} />{v.player ? '核对本机文件' : '重新验收'}</Button>}
      {action}
    </div>
    {v.player?.archive && actions.editable && !player && <small>核对原始文件后，摘要一致的 Windows 包可在这里下载。</small>}
    {ad.error && <Notice danger>{ad.error}</Notice>}
    {verdict && <Notice danger={verdict !== 'checks_passed'}>复验结果 · {verdict}</Notice>}
    {player && <div className="ps-rows">{player.results.map(r => <div className="ps-between" key={r.name}>
      <span>{r.name}{r.detail && <small>{r.detail}</small>}</span><Status state={r.status} /></div>)}<small>校验时间 · {date(player.at)}</small></div>}
  </div>;
}
