import { buildRunFactLedger } from '../../fact-store.mjs';
import { summarizeReceipts } from '../../llm.mjs';
import {
  buildDeliverySummary,
  buildPspPostmortemReport,
  buildReleaseReceipt,
  buildRtmMatrix,
  projectConsolidatedAppendices,
} from '../../reports.mjs';
import { deliveryAppendix } from '../windows-delivery.mjs';

function normalizeBrownfieldContractCases(testResult, testOk) {
  if (Array.isArray(testResult?.cases) && testResult.cases.length > 0) {
    return testResult.cases;
  }
  if (Array.isArray(testResult?.unityPassedCases) && testResult.unityPassedCases.length > 0) {
    return testResult.unityPassedCases.map(name => ({
      name: String(name),
      passed: Boolean(testOk),
      status: testOk ? 'passed' : 'failed',
    }));
  }
  return [];
}

function buildBrownfieldAttemptEvidence(state, testOk) {
  const bf = state.brownfield || {};
  const testResult = bf.testResult || null;
  const candidateCommit = bf.headCommitSha || null;
  const contractCases = normalizeBrownfieldContractCases(testResult, testOk);
  const browserSuite = bf.browserVerification?.cases ? bf.browserVerification : null;
  const passedCount = contractCases.filter(c => c?.passed === true || c?.status === 'passed').length;
  const failedCount = contractCases.filter(c => c?.passed === false || c?.status === 'failed').length;
  return {
    attempt: 1,
    candidateCommit,
    execution: { ok: testOk },
    http: { skipped: true, ok: true, passed: 0, failed: 0, cases: [] },
    browser: browserSuite || { skipped: true, ok: true, passed: 0, failed: 0, cases: [] },
    ...(contractCases.length > 0
      ? {
          contract: {
            engine: testResult?.fullUnity ? 'unity-suite' : 'brownfield-suite',
            ok: Boolean(testOk && failedCount === 0),
            passed: passedCount,
            failed: failedCount,
            cases: contractCases,
          },
        }
      : {}),
  };
}

export function buildBrownfieldRtm(state, testOk) {
  const changedFiles = state.brownfield?.diff?.changedFiles || [];
  const candidateCommit = state.brownfield?.headCommitSha || null;
  return buildRtmMatrix({
    prd: state.meeting?.prd || null,
    spec: state.spec || null,
    tasks: state.taskPlan?.tasks || [],
    candidateFiles: changedFiles.map(p => ({ path: p, content: '' })),
    testPlan: state.designReview?.testPlan || null,
    candidateCommit,
    attempts: [buildBrownfieldAttemptEvidence(state, testOk)],
    review: state.review || null,
  });
}

export function buildBrownfieldPsp(state, run, tracer, receipts, testOk) {
  return buildPspPostmortemReport({
    timing: run.runTiming,
    spec: state.spec,
    tasks: state.taskPlan?.tasks,
    nodeTraces: tracer.snapshot(),
    schedule: state.schedule || null,
    staticAudit: null,
    bugTracker: [],
    attempts: [{ attempt: 1, ok: testOk, routing: testOk ? 'accepted' : 'blocked' }],
    usage: summarizeReceipts(receipts),
    controlMetrics: run.controlMetrics,
    workflowVersionTag: run.workflowVersionTag || 'v1.0',
  });
}

function findArtifactText(tracer, name) {
  return tracer.listArtifacts().find(a => a.name === name && !a.versionOf)?.content || '';
}

function layerEvidence(bf) {
  const lines = [];
  for (const cp of bf.layerCheckpoints || []) {
    lines.push(
      '- L' +
        cp.layer +
        ' · ' +
        cp.taskIds.join(', ') +
        ' · ' +
        (cp.ok ? 'PASS' : 'FAIL') +
        ' · 返工 ' +
        cp.repairRounds +
        ' 次 · ' +
        cp.headCommitSha,
    );
  }
  for (const entry of bf.topologyTransitions || []) {
    lines.push('- ' + entry.taskId + ' · ' + entry.toMode + ' · ' + entry.action);
  }
  return lines;
}

function buildBrownfieldIntegrationMarkdown(ctx, bf) {
  const tr = bf.testResult || {};
  const branch = ctx.run?.gitBranch || bf.branchName || '—';
  const changedCount = (bf.diff?.changedFiles || []).length;
  return [
    `# 存量仓库验证明细（${ctx.project?.name || '存量项目'}）`,
    '',
    `- **候选分支**：\`${branch}\``,
    `- **测试命令**：\`${tr.command || '—'}\`（exit ${tr.exitCode ?? '—'} · ${tr.ok ? 'PASS' : 'FAIL'}）`,
    `- **变更文件数**：${changedCount}`,
    ...layerEvidence(bf),
    '',
  ].join('\n');
}

function collectBrownfieldAppendixInputs(ctx, rtm, psp, contextTelemetry) {
  const { state, tracer } = ctx;
  const doc = (val, name) => val || findArtifactText(tracer, name);
  return {
    spec: state.spec || { title: ctx.project?.name || '存量仓库增量交付' },
    prdMarkdown: doc(state.meeting?.prdMarkdown, 'prd.md'),
    specMarkdown: findArtifactText(tracer, 'spec.md'),
    architectureMarkdown: findArtifactText(tracer, 'architecture.md'),
    tasksMarkdown: findArtifactText(tracer, 'tasks.md'),
    designReviewMarkdown: doc(state.designReview?.designReviewMarkdown, 'design-review-report.md'),
    riskRegisterMarkdown: doc(state.designReview?.riskRegisterMarkdown, 'risk-register.md'),
    rtmMarkdown: rtm?.markdown || '',
    integrationMarkdown: buildBrownfieldIntegrationMarkdown(ctx, state.brownfield || {}),
    reviewMarkdown: doc(state.review?.reportMarkdown, 'review-report-r1.md'),
    pspMarkdown: psp?.markdown || '',
    contextTelemetry,
  };
}

function registerBrownfieldAppendices(ctx, { rtm, psp, contextTelemetry }) {
  const { tracer } = ctx;
  const appendices = projectConsolidatedAppendices(collectBrownfieldAppendixInputs(ctx, rtm, psp, contextTelemetry));
  tracer.registerArtifact({
    nodeId: 'release',
    name: 'appendix-requirements-design.md',
    title: '附录 A · 需求基线、架构与前置设计评审',
    stageId: 'export',
    kind: 'markdown',
    tier: 'appendix',
    content: appendices.requirementsDesign,
  });
  tracer.registerArtifact({
    nodeId: 'release',
    name: 'appendix-verification-rtm.md',
    title: '附录 B · 需求追踪矩阵与四层验收明细',
    stageId: 'export',
    kind: 'markdown',
    tier: 'appendix',
    content: appendices.verificationRtm,
  });
  tracer.registerArtifact({
    nodeId: 'release',
    name: 'appendix-review-metrics.md',
    title: '附录 C · 独立代码审查与 PSP 过程度量',
    stageId: 'export',
    kind: 'markdown',
    tier: 'appendix',
    content: appendices.reviewMetrics,
  });
}

function syncBrownfieldReleaseFacts(ctx, rtm) {
  if (typeof ctx.store?.replaceRunFacts !== 'function') return;
  const { state } = ctx;
  const candidateCommit = state.brownfield?.headCommitSha || null;
  const ledger = buildRunFactLedger({
    projectId: ctx.projectId,
    runId: ctx.runId,
    gitCommit: candidateCommit,
    requirements: ctx.requirements,
    meeting: state.meeting ?? null,
    spec: state.spec ?? null,
    requirementCoverage: state.requirementCoverage ?? null,
    taskPlan: state.taskPlan ?? null,
    testPlan: state.designReview?.testPlan ?? null,
    rtm,
    delivery: { candidateCommit },
    supervisorFacts: state.supervisorFacts ?? [],
  });
  ctx.store.replaceRunFacts(ctx.projectId, ctx.runId, ledger.facts);
}

export function writeReleaseDeliverySummary(ctx, { rtm, psp, warnings }) {
  const { state, run, tracer, receipts } = ctx;
  const contextTelemetry = ctx.contextTelemetry?.snapshot?.() ?? run.contextTelemetry ?? null;
  registerBrownfieldAppendices(ctx, { rtm, psp, contextTelemetry });
  const receipt = buildReleaseReceipt({
    projectId: ctx.projectId,
    runId: ctx.runId,
    executionMode: 'brownfield',
    status: 'completed',
    phase: 'completed',
    passed: true,
    candidateCommit: state.brownfield?.headCommitSha || null,
    releaseVerification: { status: 'checks_passed' },
  });
  run.releaseReceipt = receipt;
  tracer.registerArtifact({
    nodeId: 'release',
    name: 'RELEASE-RECEIPT.json',
    title: '交付封存与复验终态凭据',
    stageId: 'export',
    kind: 'json',
    tier: 'evidence',
    content: `${JSON.stringify(receipt, null, 2)}\n`,
  });
  const summary = buildDeliverySummary({
    status: 'completed',
    phase: 'completed',
    executionMode: 'brownfield',
    durationMs: run.runTiming?.elapsedMs,
    spec: state.spec || { title: ctx.project?.name || '存量仓库增量交付' },
    requirementCoverage: state.requirementCoverage ?? null,
    rtm,
    nodeTraces: tracer.snapshot(),
    artifacts: tracer.listArtifacts(),
    brownfieldState: state,
    gitBranch: run.gitBranch || null,
    usage: summarizeReceipts(receipts),
    contextTelemetry,
  });
  const { markdown: baseSummaryMd, ...summaryData } = summary;
  if (warnings.length) summaryData.verificationWarnings = warnings;
  let summaryMd = warnings.length
    ? `${baseSummaryMd}\n## 未验证项提示\n\n${warnings.map(item => `- ${item}`).join('\n')}\n`
    : baseSummaryMd;
  summaryMd += deliveryAppendix(ctx, summaryData);
  run.deliverySummary = summaryData;
  tracer.registerArtifact({
    nodeId: 'release',
    name: 'DELIVERY-SUMMARY.md',
    title: '交付总览报告（1+3 主入口）',
    stageId: 'export',
    kind: 'markdown',
    tier: 'summary',
    content: summaryMd,
  });
  syncBrownfieldReleaseFacts(ctx, rtm);
}
