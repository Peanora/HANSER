import { useState } from 'react';
import { ArrowRight, ArrowUpRight, BookCheck, CheckCheck, CirclePlus, FileCheck2, History, RotateCcw, ShieldCheck, Trash2 } from 'lucide-react';
import { endpoint, keyOf, post, useResource } from './api';
import { Files } from './Files';
import { frameConcern, frameWarning } from './frame';
import { Block, Button, Cover, Empty, Metrics, Modal, Notice, SearchField, Status, date, label, lower, num, versionName } from './ui';
import type { Audit, Check, Detail, PageProps, Result, Rule, Version } from './types';

const ruleTypes: Record<Rule['kind'], string> = {
  case: '用例必须通过', requirement: '需求须已验证', exists: '资料非空', contains: '资料包含文本',
  json: 'JSON 字段相等', source: '源码包含文本', sha256: '源码摘要不变', absent: '源码已移除',
};
const cleanRule = ({ kind, path, expected }: Rule): Rule => ({ kind, path, expected });
const fresh = (): Rule => ({ kind: 'case', path: '', expected: 'passed' });
const ruleKey = (r: Rule) => JSON.stringify(cleanRule(r));

export function Quality(props: PageProps) {
  const { data, actions } = props;
  const { coverage: c, version: v } = data;
  const [testsOpen, showTests] = useState(false);
  const [rules, setRules] = useState<Rule[]>(() => data.audits[0]?.results.map(cleanRule) ?? []);
  const [query, search] = useState('');
  const [state, filter] = useState('');
  const [source, choose] = useState('');
  const [selection, pick] = useState('');
  const [drafts, setDraft] = useState<Record<string, { reason: string; verdict: Result }>>({});
  const shown = data.checks.filter(row => (!state || row.status === state) && (!source || source === row.type) &&
    lower([row.id, row.title, row.detail, ...row.requirements].join(' ')).includes(lower(query)));
  const code = (row: Check) => row.type + '/' + row.id;
  const active = shown.find(c => code(c) === selection) ?? shown[0];
  const caseKey = active ? data.stamp + '/' + code(active) : '';
  const { reason, verdict } = drafts[caseKey] ?? { reason: '', verdict: 'unknown' as Result };
  const editReview = (next: string, result: Result) =>
    setDraft(prev => ({ ...prev, [caseKey]: { reason: next, verdict: result } }));
  const add = (r: Rule) => setRules(old => old.some(x => ruleKey(x) === ruleKey(r)) || old.length >= 32 ? old : [...old, r]);
  const save = () => actions.act(async () => {
    await post(endpoint(v, '/review'), { stamp: data.stamp, type: active.type, id: active.id, status: verdict, note: reason });
    editReview('', 'unknown');
  }, '人工验收意见已单独保存');
  const reviews = data.reviews.filter(r => r.caseId === active?.id && r.type === active?.type);
  const lastReview = reviews.find(r => !r.stale);
  const arrange = () => {
    const retry = !v.delivered && ['failed', 'interrupted_recoverable', 'paused'].includes(v.status);
    const key = retry ? 'retry' : 'feedback';
    const remark = reason.trim() || (lastReview?.status !== 'passed' ? lastReview?.note : '');
    const heading = '请修复并复验 ' + code(active) + ' · ' + active.title;
    const note = [heading, remark && '复测意见 · ' + remark,
      active.detail && '执行记录 · ' + active.detail.slice(0, 360)].filter(Boolean).join('\n');
    const current = actions.draft[key];
    const text = current.includes(note) ? current : [current, note].filter(Boolean).join('\n\n');
    if (text.length > (retry ? 1200 : 4000)) {
      actions.toast('现有草稿与本条意见合并后超出字数上限，请先精简文字。');
      return;
    }
    actions.editDraft({ [key]: text });
    actions.go(retry ? 'activity' : 'continuation');
  };
  return <div className="ps-stack">
    <FrameWarning data={data} />
    <EnginePanel v={v} />
    <Block title={<><FileCheck2 size={16} />验收与需求覆盖</>}
      right={<div className="ps-actions">
        <Button onClick={() => showTests(true)}>查看测试文件</Button>
        <Button onClick={() => actions.act(() => actions.open(v.projectId, v.id, 'testing'))}>原始测试报告与返工<ArrowUpRight size={14} /></Button>
      </div>}>
      {testsOpen && <Modal title="本轮测试文件" close={() => showTests(false)} wide><Files {...props} testsOnly /></Modal>}
      <Metrics items={[[ '已证实需求', c.requirements ? c.verified + ' / ' + c.requirements : '—', '按需求矩阵统计'],
        ['有执行结果的用例', c.executed ? num(c.executed) : '未提供', '按逐条结果统计'], ['失败记录', num(c.failed), '含体验和矩阵项'],
        ['待补证', num(c.unknown), '未执行或无法判定'], ['边界场景', num(c.boundary), '按标题与类别识别']]} />
      <div className="ps-gates">{data.gates.map(g => <details key={g.id}>
        <summary>{g.title}<Status state={g.status} /></summary><p>{g.detail}</p></details>)}</div>
      <details><summary>这些数字如何统计？</summary>
        <p>需求按需求矩阵计数。用例数只计算有明确结果的单条测试，不把引擎汇总、运行时流程或体验记录重复计入。失败和待补证统计所有来源的逐项记录。</p>
        <div className="ps-rows">{[...new Set(data.checks.map(row => row.type))].map(type => {
          const rows = data.checks.filter(row => row.type === type);
          const count = (status: Result) => rows.filter(row => row.status === status).length;
          return <div key={type} className="ps-between"><span>{label(type)}</span>
            <small>{count('passed')} 通过 · {count('failed')} 失败 · {count('unknown')} 待补证</small></div>;
        })}</div>
      </details>
      {!!c.weak && <Notice>{c.weak} 个通过用例记录了零条断言，请核对是否仅验证进程可启动。</Notice>}
      {!!c.missing.length && <details><summary>待核对的需求 · {c.missing.length}</summary>
        <div className="ps-rows">{data.requirements.filter(r => c.missing.includes(r.id)).map(r => <div key={r.id} className="ps-between">
          <span>{r.id} · {r.title}</span><Button disabled={rules.length >= 32} onClick={() => add({ kind: 'requirement', path: r.id, expected: 'passed' })}>加入规则</Button>
        </div>)}</div></details>}
    </Block>
    <Block title="逐项验收" right={<small>{shown.length} / {data.checks.length} 项记录</small>}>
      <div className="ps-between ps-filters">
        <SearchField value={query} change={search} placeholder="搜索编号、需求或场景" />
        <div className="ps-actions">
          <select aria-label="按证据来源筛选" value={source} onChange={e => choose(e.target.value)}><option value="">全部来源</option>
            {[...new Set(data.checks.map(r => r.type))].map(k => <option key={k} value={k}>{label(k)}</option>)}</select>
          <div className="ps-pills">{['', 'failed', 'unknown', 'passed'].map(id => <button key={id} type="button" aria-pressed={state === id}
            onClick={() => filter(id)}>{id ? label(id) : '全部'}</button>)}</div>
        </div>
      </div>
      {active ? <div className="ps-columns">
        <div className="ps-picklist">{shown.map((row, i) => <button type="button" key={code(row) + i} aria-pressed={row === active}
          onClick={() => pick(code(row))}>
          <span><small>{label(row.type)} · {row.id}</small><strong>{row.title}</strong></span><Status state={row.status} /></button>)}</div>
        <div className="ps-form" key={code(active)}>
          <h3>{active.id} · {active.title}</h3><p>{active.detail || '没有更详细的执行说明。'}</p>
          <small>关联需求 {active.requirements.join('、') || '未记录'} · 断言 {num(active.assertions)}</small>
          <div className="ps-actions">
            <Button onClick={() => add({ kind: 'case', path: code(active), expected: 'passed' })}
              disabled={rules.length >= 32 || rules.some(r => r.kind === 'case' && r.path === code(active))}>
              <CirclePlus size={14} />{rules.some(r => r.kind === 'case' && r.path === code(active)) ? '已加入规则' : '加入回归规则'}</Button>
            {actions.editable && (active.status !== 'passed' || lastReview?.status === 'failed' || verdict === 'failed') &&
              <Button onClick={arrange}>安排修复<ArrowRight size={13} /></Button>}
          </div>
          {actions.editable && <>
            <label>人工验收意见<textarea rows={3} maxLength={1200} value={reason} onChange={e => editReview(e.target.value, verdict)}
              placeholder="记录操作步骤、实际现象和证据位置。不会覆盖自动验收结果。" /></label>
            <div className="ps-actions"><select aria-label="人工结论" value={verdict} onChange={e => editReview(reason, e.target.value as Result)}>
              <option value="unknown">待补证</option><option value="failed">人工未通过</option><option value="passed">人工通过</option></select>
              <Button disabled={actions.busy || !reason.trim()} onClick={save}><BookCheck size={14} />保存意见</Button></div>
          </>}
          {reviews.map(r => <p key={r.id}><Status state={r.stale ? 'stale' : r.status} /> {r.note}<small>{date(r.at)}</small></p>)}
        </div>
      </div> : <Empty>没有符合条件的用例明细。阶段通过不会自动计作执行用例。</Empty>}
    </Block>
    <RuleEditor {...props} rules={rules} update={setRules} />
    <Regression {...props} update={setRules} />
    <AuditHistory data={data} update={setRules} />
  </div>;
}
type EditRules = { update: (list: Rule[]) => void };
function RuleEditor({ data, actions, work, rules, update }: PageProps & EditRules & { rules: Rule[] }) {
  const { version: v } = data;
  const [from, choose] = useState('');
  const other = work.versions.find(row => keyOf(row) === from);
  const previous = useResource<Detail>(other ? endpoint(other) : '');
  const latest = previous.data?.audits[0];
  const [draft, edit] = useState<Rule>(fresh);
  const check = draft.kind === 'case' || draft.kind === 'requirement';
  const source = ['source', 'absent', 'sha256'].includes(draft.kind);
  const expected = !check && !['absent', 'exists'].includes(draft.kind);
  const options = draft.kind === 'case' ? data.checks.map(item => item.type + '/' + item.id) :
    draft.kind === 'requirement' ? data.requirements.map(r => r.id) : source ? data.files : data.artifacts.map(a => a.path);
  const run = () => actions.act(() => post(endpoint(v, '/audit'), { rules }), '已完成本地检查，结果保存在下方');
  return <Block title={<><ShieldCheck size={16} />独立检查与回归规则</>} right={<small>{rules.length} / 32 条</small>}>
    <p>对照固定版本的资料、源码和测试结果重新检查。只读分析断言，在证据副本上做反向检查。需要执行程序时请到交付页复验。</p>
    {work.versions.length > 1 && <div className="ps-actions ps-margin">
      <select aria-label="选择规则基线" value={from} onChange={e => choose(e.target.value)}>
        <option value="">从历史版本复用规则</option>
        {work.versions.filter(row => keyOf(row) !== keyOf(v)).map(row =>
          <option key={keyOf(row)} value={keyOf(row)}>{versionName(row)} · {date(row.created)}</option>)}
      </select>
      {other && (latest ? <Button onClick={() => update(latest.results.map(cleanRule))}>载入 {latest.results.length} 条规则</Button> :
        <small>{previous.error || (previous.data ? '该版暂无规则' : '读取中…')}</small>)}
    </div>}
    <div className="ps-rule-entry">
      <select value={draft.kind} aria-label="规则类型" onChange={e => {
        const kind = e.target.value as Rule['kind'];
        edit({ kind, path: '', expected: ['case', 'requirement'].includes(kind) ? 'passed' : '' });
      }}>
        {Object.entries(ruleTypes).map(([k, title]) => <option key={k} value={k}>{title}</option>)}
      </select>
      <input aria-label="检查对象" maxLength={500} value={draft.path} onChange={e => edit({ ...draft, path: e.target.value })}
        placeholder={check ? '选择编号' : source ? '项目相对路径' : '选择运行资料'} list="ps-rule-options" />
      <datalist id="ps-rule-options">{options.map((o, i) => <option key={i} value={o} />)}</datalist>
      {expected && <input aria-label="预期值" value={draft.expected} maxLength={1200} onChange={e => edit({ ...draft, expected: e.target.value })}
        placeholder={draft.kind === 'json' ? '例如 result.count=3' : draft.kind === 'sha256' ? '完整 SHA-256' : '预期包含的文本'} />}
      <Button disabled={!draft.path.trim() || (expected && !draft.expected.trim()) || rules.length >= 32 ||
        rules.some(r => ruleKey(r) === ruleKey(draft))} onClick={() => { update([...rules, draft]); edit(fresh()); }}><CirclePlus size={15} />添加</Button>
    </div>
    <div className="ps-rows">{rules.map((r, i) => <div className="ps-between" key={i}>
      <span>{ruleTypes[r.kind]} · <code>{r.path}</code>{r.expected && r.expected !== 'passed' && <small>{r.expected}</small>}</span>
      <Button className="icon subtle" aria-label={'移除规则 ' + r.path} onClick={() => update(rules.filter((_, j) => i !== j))}><Trash2 size={15} /></Button>
    </div>)}</div>
    <div className="ps-actions ps-margin">
      <Button className="primary" disabled={actions.busy || !actions.editable} onClick={run}><CheckCheck size={15} />运行独立检查</Button>
      {rules.length > 0 && <Button onClick={() => update([])}>清空草稿</Button>}
      <small>每次检查自动保存规则与快照，最多保留 12 次。</small>
    </div>
  </Block>;
}

function AuditHistory({ data, update }: { data: Detail } & EditRules) {
  const [auditId, choose] = useState('');
  const selected = data.audits.find(a => a.id === auditId) ?? data.audits[0];
  if (!selected) return null;
  const previous = data.audits.slice(data.audits.indexOf(selected) + 1).find(a => a.suite === selected.suite);
  return <Block title={<><History size={16} />独立检查记录</>} right={<select aria-label="历史检查" value={selected.id} onChange={e => choose(e.target.value)}>
    {data.audits.map(a => <option key={a.id} value={a.id}>{date(a.at)} · {label(a.status)}</option>)}</select>}>
    <div className="ps-between">
      <div className="ps-actions"><Status state={selected.status} />{selected.stale && <Status state="stale" />}
        {selected.baseline && <small>{selected.baseline.trigger === 'automatic' ? '自动回归' : '手动回归'} · 来源 {selected.baseline.runId.slice(0, 8)}</small>}
        <small>含交付门禁和额外规则，缺证据时保留未验证状态</small></div>
      <Button onClick={() => update(selected.results.map(cleanRule))}><RotateCcw size={14} />重用规则</Button>
    </div>
    <div className="ps-rows">
      {selected.results.map((r, i) => <div className="ps-between" key={i}>
        <div><strong>{ruleTypes[r.kind]} · {r.path}</strong><small>{r.detail}</small></div>
        <div className="ps-actions">{previous && <><Status state={previous.results[i].status} /><ArrowRight size={12} /></>}
          <Status state={r.status} /></div></div>)}
    </div>
    <details><summary>阶段结论 · {selected.gates.length}</summary><div className="ps-rows">{selected.gates.map(g => <div key={g.id} className="ps-between">
      <span>{g.title}<small>{g.detail}</small></span><Status state={g.status} /></div>)}</div></details>
    <details><summary>反向检查 · 检出 {selected.probes.filter(p => p.detected).length} / {selected.probes.length}</summary>
      <p>调换标识或移除通过证据后，规则应拒绝错误结论。这里只改动临时副本。</p>
      {selected.probes.map((p, i) => <div className="ps-between" key={i}><span>{p.name}</span>
        <Status state={p.detected ? 'passed' : 'failed'}>{p.detected ? '成功检出' : '未检出'}</Status></div>)}</details>
    <ScriptReport audit={selected} />
  </Block>;
}

function ScriptReport({ audit }: { audit: Audit }) {
  const analysis = audit.analysis;
  const warnings = analysis.scripts.flatMap(s => s.warnings.map(w => ({ ...w, file: s.name })));
  return <details open={warnings.length > 0}><summary>测试脚本静态检查 · 解析 {analysis.scanned} 个文件，{warnings.length} 条提示</summary>
    <p>抽查 JS 脚本中的恒真断言、选择性执行和同名用例。自定义断言需人工复核，提示不会覆盖门禁。</p>
    {!analysis.scanned && <Notice>未读到可解析的 JavaScript 测试脚本，其他语言暂未检查。</Notice>}
    <div className="ps-rows">{warnings.map((w, i) => <div key={i}><b>{w.reason}</b> · {w.title}
      <small>{w.file} · 第 {w.line} 行</small></div>)}</div>
  </details>;
}
export function FrameWarning({ data }: { data: Detail }) {
  const warning = frameWarning(data.frame);
  const v = data.version;
  if (!warning || !v.player?.frame) return null;
  return <div className="ps-frame">
    <Notice danger={frameConcern(data.frame) && !!data.frame?.logIssue}><strong>{frameConcern(data.frame) ? '首帧待复核' : '日志预警'}</strong>　{warning}</Notice>
    <details><summary>查看原始首帧</summary>
      <div className="ps-fullshot"><Cover pair={v} hash={v.player.frame} /></div>
    </details>
  </div>;
}

export function EnginePanel({ v }: { v: Version }) {
  const { suites, verifiedFlows, flowTotal, hostTotal, hostPassed } = v.engine;
  if (!suites.length && !flowTotal && !hostTotal) return null;
  const items: [string, string, string][] = suites.map(s => [s.name, s.bound ? s.passed + ' / ' + s.total : '待核对',
    s.bound ? s.failed + ' 失败 · ' + s.skipped + ' 跳过' : '缺少同版执行记录']);
  if (hostTotal) items.push(['宿主验收', hostPassed + ' / ' + hostTotal, 'MCP 验收记录']);
  if (flowTotal) items.push(['运行时流程', verifiedFlows + ' / ' + flowTotal, '按同版流程证据']);
  return <Block title="引擎与运行时实测" right={<small>运行日志 · 候选 {v.candidate.slice(0, 9)}</small>}>
    <Metrics items={items} />
    {v.engine.command && <small>{v.engine.command}</small>}
    {flowTotal > 0 && v.experience !== 'passed' && v.experience !== 'verified' && <Notice>
      运行时流程和独立体验报告采用不同验收条件。独立体验结论为“{label(v.experience)}”。</Notice>}
  </Block>;
}
function Regression({ data, actions, work, update }: PageProps & EditRules) {
  const { baseline, version: v } = data;
  const [id, choose] = useState('');
  const available = data.audits.filter(a => !a.stale && a.results.length > 0 &&
    a.results.every(r => r.status === 'passed') && a.probes.every(p => p.detected));
  const chosen = available.find(a => a.id === id) ?? available[0];
  const disabled = !actions.editable || actions.busy;
  const source = work.versions.find(row => row.id === baseline?.runId && row.projectId === baseline?.projectId);
  const terminal = ['completed', 'failed'].includes(v.status);
  const apply = (op: 'pin' | 'unpin' | 'check') => actions.act(async () => {
    const body = op === 'pin' ? { op, auditId: chosen.id } : { op, id: baseline?.id };
    if (op === 'pin' && !(await actions.confirm({
      title: '固定为项目组的回归基线？',
      message: '之后新建的版本运行结束时，控制器会核对这 ' + chosen.results.length + ' 条规则，另存检查记录。仅分析已有证据，无需模型或启动程序。',
      confirmLabel: '启用自动回归',
    }))) return;
    await post(endpoint(v, '/baseline'), body);
    actions.toast(op === 'check' ? '按基线完成检查' : op === 'pin' ? '已启用自动回归' : '已停用自动回归');
  });
  return <Block title={<><ShieldCheck size={16} />跨版本自动回归</>} right={<Status state={baseline?.current ? 'active' : 'unknown'}>
    {baseline ? baseline.current ? '已启用' : '基线已过期' : '未启用'}</Status>}>
    {baseline ? <div className="ps-stack">
      <p>固定于 {date(baseline.at)} · {source ? versionName(source) : baseline.runId.slice(0, 8)} · {baseline.rules.length} 条额外规则</p>
      <details><summary>查看固定条件</summary><div className="ps-rows">{baseline.rules.map((r, i) =>
        <div key={i}>{ruleTypes[r.kind]} · {r.path} {r.expected !== 'passed' && r.expected}</div>)}</div></details>
      {baseline.current ? <small>此后新建的版本运行结束时，由控制器在本机自动检查。同一编号的对象发生变化时需要重新核实。可以手动检查已有版本。</small>
        : <Notice>原始证据或来源项目组已变化，自动检查已暂停。停用后可选择新的基线。</Notice>}
      <div className="ps-actions">
        <Button disabled={disabled || !baseline.current || !terminal} onClick={() => apply('check')}>按基线检查此版</Button>
        <Button onClick={() => update(baseline.rules.map(cleanRule))}>载入固定条件</Button>
        {source && source.id !== v.id && <Button onClick={() => actions.select(source, 'quality')}>查看基线版本</Button>}
        {actions.editable && <Button disabled={disabled} onClick={() => apply('unpin')}>停用自动回归</Button>}
      </div>
    </div> : <>
      <p>选择一次额外规则与反向检查全部通过的记录，固定其条件。后续每个新版本都要重新核对，交付资格仍由原工作流决定。</p>
      {chosen && terminal ? <div className="ps-actions">
        <select aria-label="回归基线来源" value={chosen.id} onChange={e => choose(e.target.value)}>
          {available.map(a => <option key={a.id} value={a.id}>{date(a.at)} · {a.results.length} 条 · {a.suite.slice(0, 8)}</option>)}
        </select>
        <Button disabled={disabled} onClick={() => apply('pin')}>固定回归基线</Button>
        <Button className="subtle" onClick={() => update(chosen.results.map(cleanRule))}>查看所选条件</Button>
      </div> : <small>请先在已结束的版本添加规则并运行独立检查。</small>}
    </>}
    {v.autoCheck === 'interrupted' && <Notice danger>后台检查中断，请重新确认基线并手动复核。</Notice>}
    {v.autoCheck === 'checking' && <small>后台正在核对本版证据…</small>}
  </Block>;
}
