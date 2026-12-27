import { useState } from 'react';
import { ArrowRight, Clipboard, FileClock, GitBranch, Save, ScanSearch } from 'lucide-react';
import { studioApi } from '../studio/api';
import { endpoint, post, read } from './api';
import { Block, Button, Empty, Notice, Status, date, short, versionName } from './ui';
import { StartFork } from './Library';
import type { PageProps, Plan } from './types';

export function Iteration({ data: d, actions, work }: PageProps) {
  const v = d.version;
  const local = v.mode === 'brownfield';
  const { feedback, handoffId: selected } = actions.draft;
  const write = (value: string) => actions.editDraft({ feedback: value });
  const [name, nameProject] = useState((work.name + ' · 下一版').slice(0, 100));
  const handoffId = d.handoffs.some(h => !h.stale && h.id === selected) ? selected : '';
  const choose = (value: string) => actions.editDraft({ handoffId: value });
  const [plan, setPlan] = useState<Plan>();
  const [branch, setBranch] = useState('');
  const [strategy, setStrategy] = useState<'fast' | 'standard'>('standard');
  const changed = () => { setPlan(undefined); setBranch(''); };
  const preview = () => actions.act(async () => {
    const { plan: result } = await post<{ plan: Plan }>(endpoint(v, '/plan'), { feedback, handoffId });
    setPlan(result);
  });
  const save = () => actions.act(() => post(endpoint(v, '/save-plan'), { feedback, handoffId }), '已存为迭代草稿');
  const start = async () => {
    if (!plan) return;
    const ok = await actions.confirm(local ? {
      title: '创建隔离的迭代分支？',
      message: '将从提交 ' + short(plan.candidate) + ' 新建 Git 工作树和项目，保留原分支及历史交付。本步不调用模型。',
      confirmLabel: '创建分支和项目',
    } : {
      title: '确认下一轮模型用量？',
      message: '将读取所选版本的已验证交付包，以原模型配置和修改意见发起新运行。可能产生费用，原运行保留。', confirmLabel: '确认用量并启动',
    });
    if (!ok) return;
    await actions.act(async () => {
      if (local) {
        const result = await post<{ project: { id: string; branch: string } }>(endpoint(v, '/fork'),
          { name, feedback, handoffId, proof: plan.proof });
        setBranch(result.project.id);
        actions.toast('分支已创建，可先检查迭代需求');
      } else {
        const now = await read<{ canIterate?: boolean }>('/api/projects/' + v.projectId + '/runs/' + v.id + '/automatic-delivery?compact=1');
        if (!now.canIterate) throw new Error('当前交付包不能迭代，请先在交付页核对包状态。');
        const next = await studioApi.iterateDelivery(v.projectId, v.id, plan.feedback, strategy, undefined,
          { handoffId: plan.handoffId, proof: plan.proof });
        actions.select({ projectId: v.projectId, id: next.run.id }, 'activity');
      }
    });
  };
  const disabled = !feedback.trim() || actions.busy || !actions.editable;
  const draftProjects = work.members.filter(p => p.origin?.runId === v.id && p.origin.projectId === v.projectId && !p.versions.length);
  const failed = d.checks.filter(c => c.status === 'failed').map(c => c.id + ' · ' + c.title);
  const reviewed = d.reviews.filter(r => !r.stale);
  const reviews = reviewed.filter((r, i) => r.status === 'failed' &&
    reviewed.findIndex(x => x.caseId === r.caseId && x.type === r.type) === i).map(r => r.caseId + ' · ' + r.note);
  const issues = d.discussion.items.filter(t => !t.closed && t.category === 'blocker').map(t => t.label + ' · ' + t.message);
  const suggestions = [...issues, ...reviews, ...failed].filter(line => !feedback.includes(line)).join('\n');
  const include = () => {
    const next = (feedback + '\n请修复以下问题\n' + suggestions).trim();
    if (next.length > 4000) return actions.toast('带入后超过 4000 字，请缩短修改要求或在测试验收中逐条选择。');
    changed(); write(next);
  };
  return <div className="ps-split">
    <div className="ps-stack">
      <Block title={<><GitBranch size={16} />从 {versionName(v)} 继续</>} right={<small>基线 {short(v.candidate || v.id)}</small>}>
        {!v.delivered && <Notice>本轮没有有效交付，仍可保存草稿和分析影响。请先修复失败项或切换到已交付版本。</Notice>}
        <div className="ps-form">
          <label>本轮修改要求<textarea rows={6} maxLength={4000} value={feedback}
            placeholder="要改变哪些行为？哪些功能必须保留？写下可验证的结果。" onChange={e => { write(e.target.value); changed(); }} /></label>
          <div className="ps-between"><small>{feedback.length} / 4000 字</small>
            {suggestions && <Button onClick={include}>
              <Clipboard size={14} />带入未通过项</Button>}</div>
          <label>附上同版交接<select value={handoffId} onChange={e => { changed(); choose(e.target.value); }}>
            <option value="">仅带入基线和回归约束</option>
            {d.handoffs.filter(h => !h.stale).map(h => <option value={h.id} key={h.id}>{date(h.at)} · {h.text.length} 字</option>)}
          </select></label>
          {selected && !handoffId && <Notice>之前选中的交接已过期或移除，本次不会带入。可重新整理交接。</Notice>}
          <div className="ps-actions">
            <Button className="primary" onClick={preview} disabled={disabled}><ScanSearch size={15} />分析影响</Button>
            <Button onClick={save} disabled={disabled}><Save size={14} />保存草稿</Button>
            <Button className="subtle" onClick={() => actions.go('context')}>整理交接<ArrowRight size={14} /></Button>
          </div>
        </div>
      </Block>
      {plan && <Block title="影响范围与执行确认">
        <p>依据修改要求、需求编号、写入范围和任务依赖进行本地匹配。未命中时仍需人工判断。启动前请核对下方实际提交内容。</p>
        <div className="ps-rows">{plan.impacted.map(task => <div key={task.id}>
          <div className="ps-between"><b>{task.id} · {task.title}</b><Status state={task.direct ? 'active' : 'pending'}>{task.direct ? '直接关联' : '下游影响'}</Status></div>
          <small>{task.basis} · {task.role}</small><p>{[...new Set([...task.scope, ...task.files])].join('、')}</p>
        </div>)}</div>
        {!plan.impacted.length && <Notice>没有找到直接匹配的任务。新增功能可能需要重新规划。</Notice>}
        <details open><summary>将提交的修改意见与回归要求 · {plan.requirements.length} 字</summary>
          <pre className="ps-prose">{plan.requirements}</pre></details>
        <small>原需求与本轮修改要求进入需求评审。来源版本、回归项和所选交接作为编码参考，下一版独立验收。</small>
        {plan.executable && !branch && <>
          {local ? <label>新项目名称<input value={name} maxLength={100} onChange={e => nameProject(e.target.value)} /></label> :
            <label>迭代流程<select value={strategy} onChange={e => setStrategy(e.target.value as 'standard' | 'fast')}>
              <option value="standard">标准流程</option><option value="fast">快速流程</option></select></label>}
          {plan.stamp !== d.stamp && <Notice>基线已更新，请重新分析影响。</Notice>}
          <div className="ps-actions ps-margin"><Button className="primary" disabled={disabled || plan.stamp !== d.stamp || (local && !name.trim())} onClick={start}>
            {local ? '创建独立分支' : '确认并发起新运行'}<ArrowRight size={15} /></Button></div>
        </>}
      </Block>}
      {draftProjects.map(project => <Block title={project.name} key={project.id}>
        <p>迭代分支 · <code>{project.origin?.branch}</code></p>
        <div className="ps-actions"><Button onClick={() => actions.act(() => actions.open(project.id, undefined, 'requirements'))}>核对需求</Button>
          <StartFork actions={actions} project={project} /></div>
      </Block>)}
    </div>
    <div className="ps-stack">
      <Block title="版本关系">
        <p>{v.parent ? '来自运行 ' + short(v.parent) : '无显式父运行关联'}</p>
        {work.versions.filter(row => row.parent === v.id).map(item => <Button key={item.id} onClick={() => actions.select(item)}>{versionName(item)}<ArrowRight size={14} /></Button>)}
        <dl className="ps-facts"><div><dt>保留通过项</dt><dd>{plan?.frozen.passed.length ?? d.coverage.passed}</dd></div>
          <div><dt>待修复或补证</dt><dd>{d.coverage.failed + d.coverage.unknown}</dd></div>
          <div><dt>原始基线</dt><dd>{short(v.base)}</dd></div><div><dt>选中候选</dt><dd>{short(v.candidate)}</dd></div></dl>
        <Button onClick={() => actions.go('versions')}>比较其他版本</Button>
      </Block>
      <Block title={<><FileClock size={16} />迭代草稿</>}>
        {d.plans.length ? <div className="ps-rows">{d.plans.map(item => <div key={item.id}>
          <small>{date(item.at)} {item.stale ? '· 旧基线' : ''}</small><p>{item.feedback}</p>
          <Button onClick={() => {
            changed(); write(item.feedback); choose(d.handoffs.some(h => h.id === item.handoffId && !h.stale) ? item.handoffId : '');
          }}>载入草稿</Button>
        </div>)}</div> : <Empty>还没有迭代草稿</Empty>}
      </Block>
    </div>
  </div>;
}
