import { formatSpecCoverageDetail } from '../../spec/coverage-repair.mjs';
import { collectUniqueReviewBlockers, mcpCompileErrors, testOutput } from '../supervisor-recovery.mjs';

export function formatDesignReviewDetail(dr) {
  if (!dr) return '';
  const findings = Array.isArray(dr.blockingFindings) ? dr.blockingFindings : [];
  if (findings.length) {
    const lines = findings.slice(0, 8).map(f => `- [${f.id || 'DRF'}] ${f.title || ''}（目标：${f.target || 'planning'}）：${f.detail || f.message || ''}`);
    return `\n设计评审阻塞项：\n${lines.join('\n')}`;
  }
  const failedChecks = (dr.checklist || []).filter(c => c.status === 'fail');
  if (!failedChecks.length) return '';
  return `\n未通过检查项：\n${failedChecks.slice(0, 6).map(c => `- [${c.id}] ${c.item}：${c.evidence}`).join('\n')}`;
}

function formatReviewBlockingDetail(review) {
  if (!review) return '';
  const unique = collectUniqueReviewBlockers(review);
  if (!unique.length) {
    const seatSummary = (review.seats || []).map(s => s?.summary).filter(Boolean).join('；');
    return seatSummary ? `\n独立审查摘要：${seatSummary.slice(0, 800)}` : '';
  }
  const lines = unique.slice(0, 8).map(i =>
    `- [${i.evidence?.path || i.target || i.category || 'review'}] ${i.title || '阻塞问题'}：${i.detail || i.symptom || i.rootCause || ''}`);
  return `\n独立审查阻塞项：\n${lines.join('\n')}`;
}

function formatBehaviorFailure(spec,result,idx) {
  const clip=value=>JSON.stringify(value)?.slice(0,300);
  const name=spec.name || result.id || result.name || idx;
  const expected=spec.error ? {error:spec.error} : spec.expected;
  const outcome=Object.hasOwn(result,'actual') ? 'actual='+clip(result.actual)
    : clip(result.error || result.detail || result.reason || 'failed');
  return '- '+String(spec.file || '').slice(0,240)+' '+String(name).slice(0,120)+
    ' args='+clip(spec.args)+' expected='+clip(expected)+' '+outcome;
}

function failedBehaviorCases(test, cases) {
  const lines=[];

  for(const [idx,result] of (test?.candidate ?? test?.cases ?? []).entries()) {
    if(result?.passed!==false) continue;
    const spec=cases?.[idx] ?? result;
    lines.push(formatBehaviorFailure(spec,result,idx));
    if(lines.length===6) break;
  }
  return lines;
}

function appendProofFailures(ctx, bf, parts) {
  if (bf.supplementTest && !bf.supplementTest.ok) parts.push('独立补充测试失败：'+bf.supplementTest.candidateOutput.slice(-2000));
  const proof = ctx.state.browserProof;
  if (proof && !proof.ok) parts.push('浏览器补证失败：'+(proof.failures || []).map(f => f.message).join('；'));
  if (bf.runtimeProof?.status === 'failed' && bf.runtimeProof.blockers?.length) {
    parts.push('\n端到端运行态证明失败：' + bf.runtimeProof.blockers.join('；'));
  }
}

export function formatApiTestDetail(ctx) {
  const bf = ctx.state.brownfield || {};
  const parts = [];
  if (bf.testResult) {
    const out = testOutput(bf.testResult);
    if (out) parts.push(`\n测试输出：\n${out}`);
  }
  appendProofFailures(ctx, bf, parts);
  const failedCases = failedBehaviorCases(bf.independentTest,ctx.state.behaviorPlan?.cases);
  if (failedCases.length) {
    parts.push(`\n独立行为测试失败项：\n${failedCases.join('\n')}`);
  }
  const mcpFailed = (ctx.state.mcpVerification?.results || []).filter(r => r && !r.ok);
  if (mcpFailed.length) {
    const errors = mcpCompileErrors(ctx.state);
    if (errors) parts.push(errors);
    parts.push(`\nMCP 外部验收失败项：\n${mcpFailed.slice(0, 6).map(r => `- ${r.id}: ${r.summary || ''}`).join('\n')}`);
  }
  return parts.join('');
}

function reworkMessage(error) {
  const msg = String(error?.message || error || '未知验证失败');
  return msg.startsWith('runtime-proof ') ? msg : msg.slice(0,1200);
}

function diagnosticMessage(error) {
  return (error?.code === 'coding_verification_failed' ? 'coding 预检拦截，未进入 api_test。' : '') + reworkMessage(error);
}

export function buildAutoReworkFeedback(ctx, failedNodeId, targetNodeId, error, round) {
  let detail = '';
  if (failedNodeId === 'design_review') detail = formatDesignReviewDetail(ctx.state.designReview);
  else if (failedNodeId === 'spec') detail = formatSpecCoverageDetail(ctx.state.requirementCoverage);
  else if (failedNodeId === 'api_test' || (failedNodeId === 'coding' && ['milestone_blocked','coding_verification_failed'].includes(error?.code))) detail = formatApiTestDetail(ctx);
  else if (failedNodeId === 'e2e_test' && ctx.state.browserE2e?.failures?.length) {
    detail = `\n浏览器失败项：${ctx.state.browserE2e.failures.map(f => f.message).join('；')}`;
  } else if (failedNodeId === 'review') detail = formatReviewBlockingDetail(ctx.state.review);
  const msg = diagnosticMessage(error);
  const actionHint = targetNodeId === 'coding'
    ? '请在当前工作区直接定点修复上述问题并确保测试全部通过。'
    : '请严格针对上述阻塞项修订本阶段产物，避免重复已发现问题。';
  return `第 ${round} 轮自动返工诊断（触发节点：${failedNodeId}）：${msg}${detail}\n${actionHint}`;
}
