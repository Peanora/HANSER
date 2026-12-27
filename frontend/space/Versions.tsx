import { useState } from 'react';
import { ArrowLeftRight, ArrowRight, Camera, FileDiff, GitCompare, History } from 'lucide-react';
import { endpoint, keyOf, useResource } from './api';
import { Block, Button, Cover, Empty, Loading, Metrics, Notice, Status, VersionStatus, byteSize, date, duration, label, num, short, signed, versionName } from './ui';
import { Patch } from './Files';
import type { Change, Comparison, FileDelta, PageProps, Shot, Version } from './types';

function optionLabel(v: Version) {
  return [versionName(v), date(v.created), short(v.candidate || v.id)].join(' · ');
}

export function Versions({ data, work, actions }: PageProps) {
  const v = data.version;
  const others = work.versions.filter(x => keyOf(x) !== keyOf(v));
  const previous = others.find(x => x.id === v.parent) ?? others.find(x => x.delivered && x.created < v.created)
    ?? others.find(x => x.created < v.created) ?? others[0];
  const [from, chooseFrom] = useState(previous ? keyOf(previous) : '');
  const [to, chooseTo] = useState(keyOf(v));
  const a = work.versions.find(x => keyOf(x) === from);
  const b = work.versions.find(x => keyOf(x) === to);
  const different = a && b && from !== to;
  const query = b ? '?' + new URLSearchParams({ project: b.projectId, run: b.id }) : '';
  const url = different ? endpoint(a, '/compare') + query : '';
  const comparison = useResource<Comparison>(url);
  const d = comparison.data;
  if (!others.length) return <Block title={<><History size={16} />版本历史</>}>
    <p>{optionLabel(v)} · {v.description}</p>
    <Empty action={<Button onClick={() => actions.go('continuation')}>准备下一版<ArrowRight size={14} /></Button>}>
      当前项目组只有一个版本。可在项目列表合并已有记录，或从这里继续迭代。</Empty>
  </Block>;
  return <div className="ps-stack">
    <Block title={<><GitCompare size={16} />选择两个版本</>} right={b && <Button className="subtle" onClick={() => actions.select(b, 'continuation')}>从目标版继续<ArrowRight size={14} /></Button>}>
      <div className="ps-compare-pick">
        <label>基线版本<select value={from} onChange={e => chooseFrom(e.target.value)}>{work.versions.map(row =>
          <option value={keyOf(row)} key={keyOf(row)}>{optionLabel(row)}</option>)}</select></label>
        <Button title="交换版本" aria-label="交换版本" onClick={() => { chooseTo(from); chooseFrom(to); }}><ArrowLeftRight size={15} /></Button>
        <label>目标版本<select value={to} onChange={e => chooseTo(e.target.value)}>{work.versions.map(row =>
          <option value={keyOf(row)} key={keyOf(row)}>{optionLabel(row)}</option>)}</select></label>
      </div>
      {!different && <Notice>请选择不同的版本。</Notice>}
    </Block>
    {comparison.error && <Notice danger>{comparison.error}</Notice>}
    {different && !d && !comparison.error && <Loading />}
    {d && different && <div className="ps-stack" key={url}>
      <div className="ps-columns">
        <Snapshot v={d.left} shots={d.fromImages} open={() => actions.select(d.left)} />
        <Snapshot v={d.right} shots={d.toImages} open={() => actions.select(d.right)} />
      </div>
      <Block title="变化量" right={<small>目标版减基线版 · 缺失数据记作 —</small>}>
        <Metrics items={[
          ['需求变动', d.requirements.length], ['通过转失败', d.checks.filter(x => x.change === 'regressed').length],
          ['修复', d.checks.filter(x => x.change === 'fixed').length], ['模型调用', signed(d.callDelta)],
          ['输入 / 输出', signed(d.inputDelta) + ' / ' + signed(d.outputDelta)], ['费用差额', d.costDelta == null ? '—' : '$' + signed(d.costDelta)],
        ]} />
        {(d.left.usage.unknown || d.right.usage.unknown) ? <small>至少一版存在未知用量，差值仅反映有记录的部分。</small> : null}
      </Block>
      <div className="ps-columns">
        <ChangeList title="需求差异" rows={d.requirements} />
        <ChangeList title="用例与场景差异" rows={d.checks} />
      </div>
      <SharedChecks suites={d.suites} />
      <FileComparison base={a} query={query} />
      <Block title="运行资料与改动范围">
        <details><summary>资料增删改 · {d.artifacts.length} 项</summary>
          <div className="ps-rows">{d.artifacts.map(f => <div className="ps-between" key={f.path}><code>{f.path}</code><Status state={f.change} /></div>)}</div>
        </details>
        <p>以下是开发过程记录的写入范围，文件可能被多轮修改。实际源码变化以上方固定版本对比为准。</p>
        {([['仅基线轮修改过', d.touched.onlyLeft], ['仅目标轮修改过', d.touched.onlyRight], ['两轮都修改过', d.touched.both]] as const).map(([name, paths]) =>
          <details key={name}><summary>{name} · {paths.length}</summary>{paths.map(p => <p key={p}><code>{p}</code></p>)}</details>)}
      </Block>
      {d.repairs.length > 0 && <Block title="目标版返工记录">
        <div className="ps-rows">{d.repairs.map((r, i) => <div key={i}><strong>{label(r.from)} → {label(r.to)}</strong> · {date(r.at)}<p>{r.reason}</p></div>)}</div>
      </Block>}
    </div>}
  </div>;
}

function Snapshot({ v, shots, open }: { v: Version; shots: Shot[]; open: () => void }) {
  const [selected, choose] = useState(shots[0]?.sha256);
  return <Block title={versionName(v)} right={<VersionStatus v={v} />}>
    {shots.length > 0 && <>
      <div className="ps-fullshot"><Cover hash={selected} pair={v} /></div>
      <label className="ps-inline"><Camera size={15} />场景<select value={selected} onChange={e => choose(e.target.value)}>
        {shots.map((s, i) => <option value={s.sha256} key={i}>{s.name}</option>)}</select></label></>}
    <p>{v.title || v.project}</p><p>{v.notes || v.description}</p>
    <dl className="ps-facts">
      {v.engine.suites.map(s => <div key={s.name}><dt>{s.name}</dt><dd>{s.bound ? s.passed + ' / ' + s.total : '未核对'}</dd></div>)}
      {!!v.engine.flowTotal && <div><dt>运行时流程</dt><dd>{v.engine.verifiedFlows} / {v.engine.flowTotal}</dd></div>}
      <div><dt>候选</dt><dd>{short(v.candidate)}</dd></div><div><dt>交互</dt><dd>{label(v.experience)}</dd></div>
      <div><dt>模型调用</dt><dd>{num(v.usage.calls)} 次 · {duration(v.usage.duration)}</dd></div>
      <div><dt>输入 / 输出</dt><dd>{num(v.usage.input)} / {num(v.usage.output)}</dd></div>
    </dl>
    <Button onClick={open}>查看该版详情<ArrowRight size={14} /></Button>
  </Block>;
}

function ChangeList({ title, rows }: { title: string; rows: Change[] }) {
  const [filter, set] = useState('');
  const matches = rows.filter(row => !filter || filter === row.change);
  return <Block title={title} right={<select aria-label={title + '筛选'} value={filter} onChange={e => set(e.target.value)}>
    <option value="">全部变化 · {rows.length}</option>{[...new Set(rows.map(r => r.change))].map(k => <option key={k} value={k}>{label(k)}</option>)}
  </select>}>
    {matches.length ? <div className="ps-rows ps-limited">{matches.map((r, i) => <div key={i}>
      <div className="ps-between"><strong>{r.id} · {r.title}</strong><Status state={r.change} /></div>
      {r.previous && r.previous !== r.title && <small>原名称 · {r.previous}</small>}
      {r.description && r.description !== r.oldDescription && <p>{r.oldDescription && <del>{r.oldDescription}</del>} {r.description}</p>}
      <small>{r.type && label(r.type) + ' · '}{label(r.before)} → {label(r.after)}</small>
    </div>)}</div> : <Empty>没有记录到这类差异</Empty>}
  </Block>;
}

function FileComparison({ base, query }: { base: Version; query: string }) {
  const [loaded, load] = useState(false);
  const [name, select] = useState('');
  const files = useResource<FileDelta>(loaded ? endpoint(base, '/files') + query : '');
  const diff = useResource<{ patch: string }>(name ? endpoint(base, '/diff') + query + '&path=' + encodeURIComponent(name) : '');
  return <Block title={<><FileDiff size={16} />固定版本源码</>} right={loaded && files.data?.available && <small>
    {files.data.leftCount} → {files.data.rightCount} 个文本文件</small>}>
    {!loaded && <div className="ps-between"><p>读取两个交付包或 Git 固定提交，按内容摘要找出差异。</p>
      <Button onClick={() => load(true)}>比较源文件</Button></div>}
    {loaded && !files.data && !files.error && <Loading text="正在构建源码清单" />}
    {(files.error || files.data?.reason || diff.error) && <Notice danger>{files.error || files.data?.reason || diff.error}</Notice>}
    {files.data?.available && !files.data.files.length && <Empty>两个版本的可读取文本文件一致。</Empty>}
    {files.data?.available && files.data.files.length > 0 && <div className="ps-reader">
      <div className="ps-picklist">{files.data.files.map(f => <button key={f.path} type="button" aria-pressed={name === f.path} onClick={() => select(f.path)}>
        <span><code>{f.path}</code><small>{byteSize(f.before)} → {byteSize(f.after)}</small></span><Status state={f.change} /></button>)}</div>
      <div>{diff.data ? <Patch text={diff.data.patch} /> : name && !diff.error ? <Loading /> : <Empty>选择文件查看逐行差异</Empty>}</div>
    </div>}
  </Block>;
}
function SharedChecks({ suites }: Pick<Comparison, 'suites'>) {
  return <Block title="相同回归规则的结果" right={<small>仅对照两版均有效的同一组规则</small>}>
    {!suites.length && <p>两版还没有相同的独立检查。可在测试验收中固定回归基线，再到另一版选择“按基线检查此版”。</p>}
    {suites.map((s, i) => <details key={s.suite} open={i === 0}>
      <summary>{s.rules.length} 条规则 · {date(s.from)} → {date(s.to)} · {s.suite.slice(0, 8)}</summary>
      <div className="ps-rows">{s.rules.map((r, j) => <div key={j} className="ps-between">
        <div><strong>{r.path}</strong><small>{r.expected !== 'passed' && r.expected}</small>
          <small>{r.previous === r.detail ? r.detail : r.previous + ' → ' + r.detail}</small></div>
        <div className="ps-actions"><Status state={r.before} /><ArrowRight size={14} /><Status state={r.after} /></div>
      </div>)}</div>
    </details>)}
  </Block>;
}
