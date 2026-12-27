import { digestText } from '../../context.mjs';
import { extractJsonObject } from '../../llm.mjs';
import { normalizeSpec } from '../../planning/spec.mjs';
import { renderSpecMarkdown } from '../../planning/markdown.mjs';
import { evaluateRequirementCoverage, renderRequirementCoverageMarkdown } from '../../requirement-coverage.mjs';
import { bindDesign, deriveBaseline } from '../../spec/design-basis.mjs';
import { mergeExperienceContract } from '../../spec/experience-contract.mjs';
import { mergePresentationSpec } from '../../spec/presentation-spec.mjs';
import { requestDesignSpec } from '../../spec/request.mjs';
import { prototypeSpecification } from '../repository-profile.mjs';
import { ensureDifficulty } from './project-context.mjs';
import { appendFeedbackBlock, pinnedPaths, resolveNodeFeedback, withEngineContext } from './requirements-context.mjs';

function meetingExperience(state) {
  return state.meeting?.prd?.experienceContract;
}

async function readDesignSpec(ctx, design, patch) {
  const { resolveLlm, requirements, state, tracer, ac, receipts } = ctx;
  const instruction = resolveNodeFeedback(ctx, 'spec') || state.directorInstructions?.spec;
  const direct = !patch && !instruction && !state.spec && prototypeSpecification(state, requirements);
  if (direct) {
    tracer.log('spec', 'info', 'source_spec', '最小原型按核实的原文逐条登记规格，规划及独立设计评审照常进行。');
    return direct;
  }
  const specReqs = appendFeedbackBlock(withEngineContext(ctx, requirements), '规格补齐与返工指令', instruction);
  const res = await requestDesignSpec({
    patch,
    taskDifficulty: state.taskDifficulty,
    llm: resolveLlm('spec', pinnedPaths(ctx)),
    requirements: specReqs,
    repositoryProfile: state.repositoryProfile,
    meeting: state.meeting,
    design,
    executionMode: 'brownfield',
    tracer,
    signal: ac.signal,
    onReceipt: receipt => receipts.push(receipt),
  });
  let parsed = {};
  try {
    parsed = extractJsonObject(res.content);
  } catch (err) {
    tracer.log('spec', 'warn', 'spec_json_parse', `规格 JSON 解析降级：${err?.message || 'invalid json'}`);
  }
  return patch ? mergeClauseRepair(patch, parsed) : parsed;
}

function clauseRepair(state, requirements) {
  if (!state.spec?.requirements?.length || !state.requirementCoverage?.uncoveredCount) return null;
  const coverage = evaluateRequirementCoverage(requirements, { spec: state.spec, prd: state.meeting?.prd });
  const covered = coverage.clauses.filter(c => c.status === 'covered').map(c => c.id);
  if (!covered.length || !coverage.uncoveredCount || coverage.uncoveredCount > 3) return null;
  return { spec: state.spec, missing: coverage.uncoveredClauses.map(({ id, text }) => ({ id, text })), covered };
}

export function mergeClauseRepair({ spec, missing }, parsed) {
  const requirements = [...spec.requirements];
  const ids = new Set(requirements.map(r => r.id));
  let next = 1;
  for (const clause of missing) {
    const row = parsed.additions?.find(r => r.clauseId === clause.id);
    if (!row?.description) throw Object.assign(Error('规格补丁缺少 ' + clause.id), { code: 'missing_node_evidence' });
    while (ids.has('REQ-' + String(next).padStart(3, '0'))) next++;
    requirements.push({ ...row, id: 'REQ-' + String(next++).padStart(3, '0'), sourceQuote: clause.text });
  }
  return { ...spec, requirements };
}

function assertRepairCoverage(patch, coverage) {
  if (!patch) return;
  const covered = new Set(coverage.clauses.filter(c => c.status === 'covered').map(c => c.id));
  const failed = [...patch.covered, ...patch.missing.map(c => c.id)].filter(id => !covered.has(id));
  if (failed.length)
    throw Object.assign(Error('规格补丁未通过完整覆盖检查 ' + failed.join(',')), { code: 'missing_node_evidence' });
}

function preservePatchedSpec(patch, result) {
  if (!patch) return;
  const before = patch.spec.requirements;
  const additions = result.spec.requirements.slice(before.length);
  result.spec = { ...patch.spec, requirements: [...before, ...additions] };
  result.specHash = digestText(JSON.stringify(result.spec));
}

export async function execSpecNode(ctx) {
  const { requirements, state, run, tracer } = ctx;
  const design = deriveBaseline(tracer, state.meeting);
  await ensureDifficulty(ctx, 'spec');
  const patch = clauseRepair(state, requirements);
  const parsed = await readDesignSpec(ctx, design, patch);
  const experienceContract = mergeExperienceContract(meetingExperience(state), parsed.experienceContract);
  const presentationSpec = mergePresentationSpec(state.meeting, parsed.presentationSpec);
  const result = normalizeSpec({ ...parsed, experienceContract, presentationSpec }, requirements);
  preservePatchedSpec(patch, result);
  const coverage = evaluateRequirementCoverage(requirements, { spec: result.spec, prd: state.meeting?.prd ?? null });
  assertRepairCoverage(patch, coverage);
  const coverageMd = renderRequirementCoverageMarkdown(coverage);
  result.specMarkdown = `${renderSpecMarkdown(result.spec, requirements)}${coverageMd ? `\n${coverageMd}` : ''}`;
  bindDesign(result, design);
  const { spec, specHash, specMarkdown } = result;
  state.spec = spec;
  state.specHash = specHash;
  state.requirementCoverage = coverage;
  run.spec = spec;
  run.specRevision = specHash;
  run.requirementCoverage = coverage;
  if (coverage.uncoveredCount > 0) {
    const preview = coverage.uncoveredClauses
      .slice(0, 5)
      .map(c => `[${c.id}] ${c.text.slice(0, 80)}`)
      .join('；');
    tracer.log(
      'spec',
      'warn',
      'spec_coverage_gap',
      `原始需求有 ${coverage.uncoveredCount}/${coverage.totalTrackableClauses} 条业务条款尚未映射进增量规格：${preview}`,
    );
  }
  tracer.registerArtifact({
    nodeId: 'spec',
    name: 'spec.md',
    title: '增量设计规格',
    stageId: 'spec',
    kind: 'markdown',
    content: specMarkdown,
  });
  tracer.registerArtifact({ nodeId: 'spec', name: 'spec.json', title: '结构化增量设计规格', kind: 'json', content: spec });
  tracer.finishNode('spec', {
    proof: {
      count: spec.requirements?.length,
      uncovered: coverage.uncoveredCount,
      clauseIds: spec.requirements?.map(r => r.id),
    },
    summary: `生成 ${spec.requirements?.length ?? 0} 条增量需求条款。`,
  });
}
