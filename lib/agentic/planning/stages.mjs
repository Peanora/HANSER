export const AGENTIC_WORKFLOW_TEMPLATES = Object.freeze({
  standard: Object.freeze({
    id: 'standard',
    label: '完整 SE 工作流（推荐）',
    description: '原始需求 → 需求会议与需求规格 → 设计规格 → 任务拆解与设计评审 → 增量开发与自测 → 接口集成测试 → 浏览器端到端测试 → 独立代码审查 → ZIP 冷启动与复验。',
    includePmPlanning: true,
  }),
  fast: Object.freeze({
    id: 'fast',
    label: '轻量快速工作流',
    description: '跳过 PM 规划模型调用，用精简规格直接驱动编码、独立验收与 ZIP 复验，仍保留基础任务视图与追溯记录，适合小型工具原型。',
    includePmPlanning: false,
  }),
});

export function normalizeWorkflowTemplate(value) {
  return value === 'fast' ? 'fast' : 'standard';
}

export function createStandardStages(now = new Date().toISOString()) {
  return [
    { id: 'intake', title: '需求录入', dependsOn: [], status: 'succeeded', attempt: 1, startedAt: now, finishedAt: now },
    { id: 'spec', title: '设计规格', dependsOn: ['intake'], status: 'pending', attempt: 0 },
    { id: 'architecture', title: '架构设计', dependsOn: ['spec'], status: 'pending', attempt: 0 },
    { id: 'tasks', title: '任务编排', dependsOn: ['spec'], status: 'pending', attempt: 0 },
    { id: 'review', title: '质量校验', dependsOn: ['architecture', 'tasks'], status: 'pending', attempt: 0 },
    { id: 'export', title: '交付打包', dependsOn: ['review'], status: 'pending', attempt: 0 },
  ];
}

export function updateStageStatus(stages, stageId, status, now = new Date().toISOString(), error = null) {
  const list = Array.isArray(stages) ? stages : createStandardStages(now);
  const stage = list.find(item => item.id === stageId);
  if (!stage) return list;
  if (status === 'running') {
    stage.status = 'running';
    stage.attempt = (stage.attempt || 0) + 1;
    stage.startedAt = stage.startedAt || now;
    delete stage.finishedAt;
    delete stage.error;
  } else if (status === 'succeeded') {
    stage.status = 'succeeded';
    stage.attempt = Math.max(1, stage.attempt || 0);
    stage.startedAt = stage.startedAt || now;
    stage.finishedAt = now;
    delete stage.error;
  } else if (status === 'failed') {
    stage.status = 'failed';
    stage.attempt = Math.max(1, stage.attempt || 0);
    stage.startedAt = stage.startedAt || now;
    stage.finishedAt = now;
    if (error) stage.error = error;
  }
  return list;
}
