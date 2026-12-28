/**
 * Shared human-readable catalog for HANSER run artifacts & delivery files.
 * Separates user-facing readable documents from machine-internal JSON/logs/receipts
 * so workbench file explorers stay clean and immediately understandable.
 */

export type ArtifactTier = 'primary' | 'code' | 'internal';

export interface ArtifactMeta {
  /** Original filename or path */
  name: string;
  /** Plain-Chinese human-readable label */
  label: string;
  /** Short 1-line explanation of what this file contains */
  description: string;
  /** Visibility bucket */
  tier: ArtifactTier;
  /** Optional short badge (e.g. "PRD", "规格", "报告", "代码") */
  badge: string;
  /** Lower sorts earlier within the same tier */
  order: number;
}

type ExactRule = {
  label: string;
  description: string;
  tier: ArtifactTier;
  badge: string;
  order: number;
};

const EXACT_RULES: Record<string, ExactRule> = {
  'DELIVERY-SUMMARY.md': {
    label: '交付验收总结',
    description: '本轮整体结论、门禁结果与交付说明',
    tier: 'primary',
    badge: '总览',
    order: 5,
  },
  'prd.md': {
    label: '产品需求文档 (PRD)',
    description: '需求会议收敛后的范围、优先级与验收标准',
    tier: 'primary',
    badge: '需求',
    order: 10,
  },
  'meeting-minutes.md': {
    label: '需求会议纪要',
    description: '产品、架构、测试三席发言与交叉质疑记录',
    tier: 'primary',
    badge: '会议',
    order: 12,
  },
  'spec.md': {
    label: '系统设计规格',
    description: '模块划分、接口契约与数据模型设计',
    tier: 'primary',
    badge: '规格',
    order: 20,
  },
  'architecture.md': {
    label: '系统架构说明',
    description: '目录结构、技术选型与模块依赖关系',
    tier: 'primary',
    badge: '架构',
    order: 22,
  },
  'task.md': {
    label: '开发任务清单',
    description: '拆分后的开发任务、写入边界与执行顺序',
    tier: 'primary',
    badge: '任务',
    order: 25,
  },
  'schedule-plan.md': {
    label: '进度排期计划',
    description: '关键路径与阶段并行排期说明',
    tier: 'primary',
    badge: '排期',
    order: 28,
  },
  'design-review-report.md': {
    label: '设计评审报告',
    description: '开发前对架构与任务拆解的审查结论',
    tier: 'primary',
    badge: '评审',
    order: 30,
  },
  'test-plan.md': {
    label: '验收测试计划',
    description: '接口、浏览器与边界场景的测试方案',
    tier: 'primary',
    badge: '测试',
    order: 32,
  },
  'risk-register.md': {
    label: '风险登记册',
    description: '识别出的实现风险与应对策略',
    tier: 'primary',
    badge: '风险',
    order: 35,
  },
  'review-report.md': {
    label: '独立代码审查报告',
    description: '独立审查席核查出的缺陷与改进建议',
    tier: 'primary',
    badge: '审查',
    order: 40,
  },
  'integration-test-report.md': {
    label: '集成测试报告',
    description: '接口与端到端浏览器实测结果汇总',
    tier: 'primary',
    badge: '测试',
    order: 42,
  },
  'rtm-matrix.md': {
    label: '需求追踪矩阵 (RTM)',
    description: '每条需求到代码与测试用例的覆盖追踪',
    tier: 'primary',
    badge: '追踪',
    order: 44,
  },
  'psp-postmortem.md': {
    label: '过程度量与复盘',
    description: '阶段耗时、代码规模与质量度量复盘',
    tier: 'primary',
    badge: '复盘',
    order: 46,
  },
  'appendix-requirements-design.md': {
    label: '附录 A · 需求与设计',
    description: '合并版需求基线与系统设计文档',
    tier: 'primary',
    badge: '附录',
    order: 50,
  },
  'appendix-verification-rtm.md': {
    label: '附录 B · 测试与追踪',
    description: '合并版验收实测与需求追踪矩阵',
    tier: 'primary',
    badge: '附录',
    order: 52,
  },
  'appendix-review-metrics.md': {
    label: '附录 C · 审查与复盘',
    description: '合并版代码审查与过程度量记录',
    tier: 'primary',
    badge: '附录',
    order: 54,
  },
  'evidence-index.md': {
    label: '验收证据索引',
    description: '交付包内各类验收凭证的索引目录',
    tier: 'internal',
    badge: '索引',
    order: 120,
  },
  // Machine-internal structured data & receipts
  'srs.json': {
    label: '结构化需求数据 (SRS)',
    description: '程序读取用的标准需求基线 JSON',
    tier: 'internal',
    badge: '内部',
    order: 200,
  },
  'design-base.json': {
    label: '逻辑设计基线数据',
    description: '程序生成的模块映射结构 JSON',
    tier: 'internal',
    badge: '内部',
    order: 205,
  },
  'spec.json': {
    label: '结构化规格数据',
    description: '设计规格的程序解析副本 JSON',
    tier: 'internal',
    badge: '内部',
    order: 210,
  },
  'tasks.json': {
    label: '结构化任务图数据',
    description: '任务 DAG 与依赖关系的机器格式 JSON',
    tier: 'internal',
    badge: '内部',
    order: 215,
  },
  'RELEASE-RECEIPT.json': {
    label: '发布校验回执',
    description: '交付包哈希与门禁签章凭证 JSON',
    tier: 'internal',
    badge: '回执',
    order: 220,
  },
  'meeting-dispute.json': {
    label: '会议争议记录',
    description: '无人值守模式下记录的表决分歧 JSON',
    tier: 'internal',
    badge: '内部',
    order: 225,
  },
  'company-dispatch.json': {
    label: '主管派工台账',
    description: '多席位派工与拆卡明细数据 JSON',
    tier: 'internal',
    badge: '内部',
    order: 230,
  },
  'supervisor-recovery.json': {
    label: '主管返工诊断记录',
    description: '自动返工的故障定位与重派记录 JSON',
    tier: 'internal',
    badge: '内部',
    order: 235,
  },
  'repair-acceptance.json': {
    label: '逐卡修复验收凭证',
    description: '各修复卡的提交与用例核验数据 JSON',
    tier: 'internal',
    badge: '内部',
    order: 240,
  },
  'run-timing.json': {
    label: '阶段耗时明细数据',
    description: '去重执行时长与等待统计 JSON',
    tier: 'internal',
    badge: '内部',
    order: 245,
  },
  'windows-player.json': {
    label: '桌面程序构建核验',
    description: 'Windows 构建产物与首帧校验 JSON',
    tier: 'internal',
    badge: '内部',
    order: 250,
  },
  'greenfield-gate-checkpoint.json': {
    label: '工作流断点检查点',
    description: '暂停或等待审批时的断点恢复数据',
    tier: 'internal',
    badge: '断点',
    order: 260,
  },
};

function basenameOf(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/');
  const idx = normalized.lastIndexOf('/');
  return idx >= 0 ? normalized.slice(idx + 1) : normalized;
}

export function describeArtifact(nameOrPath: string, fallbackTitle?: string): ArtifactMeta {
  const normalized = nameOrPath.replace(/\\/g, '/');
  const base = basenameOf(normalized);

  // Delivery package internal metadata paths
  if (normalized.startsWith('delivery/') || normalized.startsWith('.hanser/')) {
    const inner = EXACT_RULES[base];
    return {
      name: nameOrPath,
      label: inner ? inner.label : base,
      description: inner ? inner.description : '交付包内部元数据与脚本',
      tier: 'internal',
      badge: inner?.badge ?? '内部',
      order: 300 + (inner?.order ?? 50),
    };
  }

  // Docs inside archive manifest
  if (normalized.startsWith('docs/')) {
    const inner = EXACT_RULES[base];
    if (inner) {
      return { name: nameOrPath, ...inner };
    }
  }

  // Exact match
  const exact = EXACT_RULES[base];
  if (exact) {
    return { name: nameOrPath, ...exact };
  }

  // Pattern matches
  const reviewRound = base.match(/^review-report-r(\d+)\.md$/iu);
  if (reviewRound) {
    return {
      name: nameOrPath,
      label: `代码审查报告（第 ${reviewRound[1]} 轮）`,
      description: '本轮独立审查席输出的缺陷清单与结论',
      tier: 'primary',
      badge: '审查',
      order: 41,
    };
  }

  const directorDec = base.match(/^director-decision-(\d+)\.json$/iu);
  if (directorDec) {
    return {
      name: nameOrPath,
      label: `主管调度决策 #${directorDec[1]}`,
      description: '内部调度决策上下文 JSON',
      tier: 'internal',
      badge: '调度',
      order: 232,
    };
  }

  if (/\.(?:log|txt)$/iu.test(base) || /(?:raw-log|stdout|stderr|trace|receipt|checkpoint|manifest|telemetry)/iu.test(base)) {
    return {
      name: nameOrPath,
      label: fallbackTitle && fallbackTitle !== base ? fallbackTitle : `运行日志 · ${base}`,
      description: '底层执行输出与诊断文本',
      tier: 'internal',
      badge: '日志',
      order: 270,
    };
  }

  if (/\.(?:test|spec)\.(?:mjs|js|ts|py)$/iu.test(base)) {
    return {
      name: nameOrPath,
      label: base.includes('http') ? '接口验收测试脚本' : base.includes('browser') || base.includes('e2e') ? '浏览器端到端脚本' : `测试脚本 · ${base}`,
      description: '自动生成的独立验收测试代码',
      tier: 'internal',
      badge: '测试脚本',
      order: 180,
    };
  }

  if (/\.json$/iu.test(base)) {
    return {
      name: nameOrPath,
      label: fallbackTitle && fallbackTitle !== base ? fallbackTitle : base,
      description: '内部结构化数据文件',
      tier: 'internal',
      badge: 'JSON',
      order: 280,
    };
  }

  if (/\.md$/iu.test(base)) {
    return {
      name: nameOrPath,
      label: fallbackTitle && fallbackTitle !== base ? fallbackTitle : base,
      description: '项目说明文档',
      tier: 'primary',
      badge: '文档',
      order: 60,
    };
  }

  if (/\.(?:html|htm|tsx?|jsx?|mjs|cjs|css|scss|py|go|rs|java|cs|gd|sql|sh|ps1|yaml|yml)$/iu.test(base)) {
    return {
      name: nameOrPath,
      label: base,
      description: normalized.includes('/') ? normalized : '项目源代码文件',
      tier: 'code',
      badge: '源码',
      order: 90,
    };
  }

  return {
    name: nameOrPath,
    label: fallbackTitle && fallbackTitle !== base ? fallbackTitle : base,
    description: '运行附属文件',
    tier: 'internal',
    badge: '文件',
    order: 290,
  };
}

export function partitionArtifacts<T extends { name: string; title?: string }>(items: T[]) {
  const enriched = items.map((item) => ({
    item,
    meta: describeArtifact(item.name, item.title),
  }));
  const primary = enriched.filter((e) => e.meta.tier === 'primary').sort((a, b) => a.meta.order - b.meta.order);
  const code = enriched.filter((e) => e.meta.tier === 'code').sort((a, b) => a.item.name.localeCompare(b.item.name));
  const internal = enriched.filter((e) => e.meta.tier === 'internal').sort((a, b) => a.meta.order - b.meta.order);
  return { primary, code, internal };
}
