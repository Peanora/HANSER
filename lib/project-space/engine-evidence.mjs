import { amount, candidate, clean, list } from './common.mjs';

// These are counts emitted by the repository's own runner. A suite total is
// not a list of named test cases and does not imply coverage of UI criteria.
function engineSuites(result, commit) {
  if (!result?.stdout || typeof result.stdout !== 'string') return [];
  const rows = new Map();
  const bound = !!commit && result.commitSha === commit && result.actualExecuted === true;
  const pattern = /^\[unity-tests\]\s+(EditMode|PlayMode)\s+total=(\d+)\s+passed=(\d+)\s+failed=(\d+)\s+skipped=(\d+)\s*$/gmu;
  for (const match of result.stdout.matchAll(pattern)) {
    const [total, passed, failed, skipped] = match.slice(2).map(Number);
    const valid = total === passed + failed + skipped && total > 0 && Number.isSafeInteger(total);
    const status = !bound || !valid ? 'unknown' : failed > 0 ? 'failed' : skipped > 0 ? 'unknown' : 'passed';
    rows.set(match[1], { name: match[1], total, passed, failed, skipped, bound, status });
  }
  return [...rows.values()];
}

function externalCases(mcp, commit) {
  const bound = commit && mcp?.candidateCommit === commit && !mcp?.skipped;
  return list(mcp?.results).map(r => ({
    id: clean(r.id || r.tool), type: 'host', title: clean(r.tool ?? r.id), requirements: [], duration: amount(r.latencyMs),
    status: bound && typeof r.ok === 'boolean' ? (r.ok ? 'passed' : 'failed') : 'unknown',
    detail: bound ? clean(r.summary) : '外部验收缺少同版关联',
  }));
}

function proofFlows(proof, commit) {
  const bound = commit && proof?.binding?.commitSha === commit;
  const verified = list(proof?.verifiedFlowIds);
  const missing = list(proof?.missingFlowIds);
  return [...new Set([...verified, ...missing])].filter(id => typeof id === 'string').map(id => ({
    type: 'runtime', id: clean(id), title: '运行时流程 ' + clean(id), requirements: [],
    detail: bound ? '来自同一提交的运行时证明。独立体验标准单独判断。' : '运行时记录与候选提交未绑定',
    status: !bound ? 'unknown' : missing.includes(id) ? 'failed' : proof.ok === true ? 'passed' : 'unknown',
  }));
}

export function engineEvidence(run) {
  const state = run.brownfieldState;
  const repo = state?.brownfield;
  const commit = candidate(run);
  const suites = engineSuites(repo?.testResult, commit);
  const flows = proofFlows(repo?.runtimeProof, commit);
  const host = externalCases(run.mcpVerification ?? state?.mcpVerification, commit);
  const checks = suites.map(s => ({
    id: s.name, type: 'engine', title: 'Unity ' + s.name, status: s.status, requirements: [],
    detail: (s.bound ? '仓库测试输出' : '未绑定候选或未实际执行') + ' · 通过 ' + s.passed + ' / ' + s.total + '，失败 ' + s.failed + '，跳过 ' + s.skipped,
  }));
  const summary = {
    suites, flowTotal: flows.length, verifiedFlows: flows.filter(x => x.status === 'passed').length,
    hostTotal: host.length, hostPassed: host.filter(x => x.status === 'passed').length,
    command: clean(repo?.testResult?.command), duration: amount(repo?.testResult?.durationMs),
  };
  return { checks: [...checks, ...flows, ...host], summary };
}
