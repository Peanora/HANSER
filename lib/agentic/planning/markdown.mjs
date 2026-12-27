export function renderSpecMarkdown(spec, rawRequirements = '') {
  const section = (title, items) => items?.length
    ? `## ${title}\n\n${items.map(item => `- ${item}`).join('\n')}\n`
    : '';
  const reqRows = (spec.requirements || []).map(req =>
    `### ${req.id} ${req.title}\n\n${req.description}\n`,
  ).join('\n');
  return [
    `# 设计规格：${spec.title}`,
    '',
    spec.summary || '基于原始需求整理的结构化设计规格。',
    '',
    `- **持久化要求**：${spec.persistenceRequired ? '需要本地 SQLite 持久化并在服务重启后保留数据' : '轻量状态 / 可选持久化'}`,
    `- **需求条款数**：${spec.requirements?.length ?? 0} 条`,
    '',
    '## 核心需求条款',
    '',
    reqRows || '- 依据原始需求实现全部功能。',
    section('数据模型与存储', spec.dataModel),
    section('接口契约（HTTP API）', spec.apiRoutes),
    section('前端页面与交互流程', spec.uiFlows),
    ...(spec.presentationSpec ? ['## 表现与交互架构规格（Presentation Spec）','', '```json', JSON.stringify(spec.presentationSpec,null,2),'```',''] : []),
    section('边界条件与异常处理', spec.edgeCases),
    rawRequirements?.trim() ? `## 原始需求快照\n\n${rawRequirements.trim()}\n` : '',
  ].filter(Boolean).join('\n').trim() + '\n';
}

export function renderArchitectureMarkdown(architecture, spec) {
  const layers = (architecture?.layers || []).map(layer =>
    `### ${layer.name}\n\n- **职责**：${layer.responsibility}\n- **主要文件**：${(layer.files || []).map(f => `\`${f}\``).join('、') || '待定'}\n`,
  ).join('\n');
  return [
    `# 架构设计：${spec?.title || 'Web 应用'}`,
    '',
    '## 总体架构',
    '',
    architecture?.overview || '',
    '',
    '## 分层与模块职责',
    '',
    layers,
    '## 数据流与持久化',
    '',
    `- **核心数据流**：${architecture?.dataFlow || '前端经 JSON HTTP API 与后端交互。'}`,
    `- **持久化方案**：${architecture?.persistence || '按规格约定存储。'}`,
    '',
    '## 验收策略',
    '',
    architecture?.verificationStrategy || '执行独立 HTTP/SQLite 与桌面 Edge 自动化验收，并通过独立代码审查。',
    '',
  ].join('\n');
}

export function renderTasksMarkdown(tasks, spec, parallelPlan = null) {
  const parallelSummaryLine = parallelPlan?.summary ? ['', `> ${parallelPlan.summary}`] : [];
  const lines = [
    `# 开发任务分解与编排（PM Agent）：${spec?.title || 'Web 应用'}`,
    '',
    `共拆解 **${tasks.length}** 项开发任务，按 DAG 依赖顺序编排并追溯到设计规格条款。`,
    ...parallelSummaryLine,
    '',
    '| 任务编号 | 任务名称 | 角色类型 | 阶段 | 负责角色 | 前置依赖 | 覆盖需求 |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...tasks.map(t => `| ${t.id} | ${t.title} | ${t.taskRole || parallelPlan?.taskRolesById?.[t.id] || '—'} | ${t.phase} | ${t.owner} | ${t.dependsOn.length ? t.dependsOn.join(', ') : '无'} | ${t.requirementIds.join(', ') || '—'} |`),
    '',
  ];
  for (const t of tasks) {
    lines.push(
      `## ${t.id} · ${t.title}`,
      '',
      `- **所属阶段**：${t.phase}（${t.owner}）`,
      `- **前置依赖**：${t.dependsOn.length ? t.dependsOn.join('、') : '无（起始节点）'}`,
      `- **需求追溯**：${t.requirementIds.length ? t.requirementIds.join('、') : '工程基础'}`,
      `- **目标说明**：${t.description}`,
      `- **计划修改文件**：${(t.writePaths || []).map(p => `\`${p}\``).join('、')}`,
      '- **验收条件**：',
      ...(t.acceptance || []).map(a => `  - ${a}`),
      '',
    );
  }
  return lines.join('\n');
}
