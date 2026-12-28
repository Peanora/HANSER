import { readGitSnapshot } from '../../../runtime/git-snapshot.mjs';
import { digestText } from '../../context.mjs';
import { runDesignReviewGate } from '../../design-review.mjs';
import { collectDomainDesignReviewNotices } from '../domain-packs/registry.mjs';
import { collectSnapshot } from '../snapshot-evidence.mjs';
import { plannedSources } from '../unity-plan-context.mjs';
import { resolvedPaths } from '../unity-source-lookup.mjs';
import { prepareAssetCatalog, withAssetCatalog } from './asset-catalog.mjs';
import { appendFeedbackBlock, pinnedPaths, resolveDesignReviewFindings } from './requirements-context.mjs';

function registerBrownfieldDesignReviewArtifacts(tracer, dr) {
  tracer.registerArtifact({
    nodeId: 'design_review',
    name: 'design-review-report.md',
    title: '前置设计评审报告',
    stageId: 'review',
    kind: 'markdown',
    content: dr.designReviewMarkdown,
  });
  tracer.registerArtifact({
    nodeId: 'design_review',
    name: 'test-plan.md',
    title: '测试计划与矩阵',
    stageId: 'review',
    kind: 'markdown',
    content: dr.testPlanMarkdown,
  });
  tracer.registerArtifact({
    nodeId: 'design_review',
    name: 'risk-register.md',
    title: 'RMMM 风险登记册',
    stageId: 'review',
    kind: 'markdown',
    content: dr.riskRegisterMarkdown,
  });
}

function buildDesignReviewOptions(ctx, resolvedSources) {
  const { resolveLlm, requirements, project, state, tracer, ac } = ctx;
  const domainNotice = collectDomainDesignReviewNotices({
    requirements,
    repositoryProfile: state.repositoryProfile,
    state,
    graph: ctx.graph,
  });
  const reviewReqs = appendFeedbackBlock(
    appendFeedbackBlock(requirements, '平台前置资产声明', domainNotice),
    '主管评审重点',
    state.directorInstructions?.design_review,
  );
  return {
    taskDifficulty: state.taskDifficulty,
    llm: resolveLlm('review', pinnedPaths(ctx, true), resolvedSources),
    requirements: withAssetCatalog(ctx, reviewReqs),
    spec: state.spec || { title: project.name, summary: requirements, requirements: [] },
    prd: state.meeting?.prd ?? null,
    taskPlan: state.taskPlan || { tasks: [] },
    schedule: state.schedule || null,
    executionMode: 'brownfield',
    adaptive: state.preparationPolicy?.mode === 'compact',
    workflowTemplate: ctx.run.workflowTemplate,
    existingPaths: state.unityAssetPaths || state.existingAssemblies,
    repositoryProfile: state.repositoryProfile,
    stackProfile: state.stackProfile || null,
    priorBlockingFindings: resolveDesignReviewFindings(state.designReview),
    tracer,
    signal: ac.signal,
  };
}

export async function designSnapshot(ctx, load = readGitSnapshot) {
  try {
    const sources = plannedSources(ctx.state);
    if (!sources.length) return await collectSnapshot(ctx, load);
    const paths = ctx.state.verificationPaths || [];
    const verificationPaths = [...new Set([...paths.slice(0, 6), ...sources, ...paths.slice(6)])];
    return await collectSnapshot({ ...ctx, state: { ...ctx.state, verificationPaths } }, load);
  } catch (error) {
    ctx.ac.signal.throwIfAborted();
    throw Object.assign(Error('平台只读快照证据缺口 ' + error.message), { code: 'platform_evidence_gap' });
  }
}

function reviewDelta(prior, plan, hashes, snapshot) {
  const taskHashes = Object.fromEntries(plan.tasks.map(t => [t.id, digestText(JSON.stringify(t))]));
  const changedIds = Object.keys(taskHashes).filter(id => taskHashes[id] !== prior?.taskHashes?.[id]);
  const removedIds = Object.keys(prior?.taskHashes || {}).filter(id => !Object.hasOwn(taskHashes, id));
  const files = (snapshot.files || []).filter(f => !f.evidenceHash || hashes?.[f.path] !== f.evidenceHash);
  return { taskHashes, changedIds, removedIds, snapshot: { ...snapshot, files } };
}

function reviewChanges(state, options, sourceSnapshot, snapshot) {
  const prior = state.reviewInputs;
  const spec = digestText(JSON.stringify(options.spec));
  const priorTestPlan = prior?.spec === spec ? state.designReview?.testPlan : undefined;
  const plan = digestText(JSON.stringify([options.taskPlan.tasks, options.taskPlan.architecture]));
  const evidence = snapshot.evidenceHash;
  const delta = reviewDelta(prior, options.taskPlan, state.snapshotHashes, snapshot);
  state.snapshotHashes = Object.fromEntries((snapshot.files || []).map(f => [f.path, f.evidenceHash]));
  const matrix = digestText(JSON.stringify(priorTestPlan?.testMatrix || []));
  return {
    ...options,
    sourceSnapshot,
    priorTestPlan,
    delta,
    inputHashes: { plan, evidence, spec, matrix, taskHashes: delta.taskHashes },
    planChanged: Boolean(prior && plan !== prior.plan),
    evidenceChanged: Boolean(prior && prior.evidence !== evidence),
    matrixChanged: Boolean(prior && (state.matrixChanged || prior.matrix !== matrix)),
  };
}

async function designReviewInputs(ctx) {
  // Only Unity source requests can change the reader's paths. All other
  // reviews keep the existing reader setup before any snapshot I/O.
  const needsLookup = ctx.state.repositoryProfile?.engine === 'unity' && ctx.requestedSources?.length;
  const readerOptions = needsLookup ? null : buildDesignReviewOptions(ctx);
  const snapshot = ctx.supplement || (await designSnapshot(ctx));
  const evidence = JSON.parse(snapshot || '{}');
  const paths = resolvedPaths(ctx.requestedSources ?? [], evidence);
  const options = readerOptions ?? buildDesignReviewOptions({ ...ctx, requestedSources: paths }, paths);
  return reviewChanges(ctx.state, options, snapshot, evidence);
}

export async function execDesignReviewNode(ctx) {
  const { state, tracer, receipts } = ctx;
  await prepareAssetCatalog(ctx);
  const drOptions = await designReviewInputs(ctx);
  const dr = await runDesignReviewGate(drOptions);
  const matrix = digestText(JSON.stringify(dr.testPlan.testMatrix));
  state.reviewInputs = { ...drOptions.inputHashes, matrix };
  state.matrixChanged = matrix !== drOptions.inputHashes.matrix;
  const passed = !dr.incomplete && dr.verdict === 'pass';
  if (!passed && !dr.incomplete && !dr.blockingFindings?.length) {
    dr.blockingFindings = resolveDesignReviewFindings(dr);
  }
  state.designReview = dr;
  receipts.push(...(dr.receipts || []));
  registerBrownfieldDesignReviewArtifacts(tracer, dr);
  const summary = `前置设计评审${passed ? '通过' : '未通过'}（${dr.verdict}），识别 ${dr.risks.length} 项风险。`;
  tracer.finishNode('design_review', {
    status: passed ? 'passed' : 'failed',
    summary,
    proof: { count: dr.testPlan?.testMatrix?.length },
  });
  if (!passed) throw new Error(summary);
}
