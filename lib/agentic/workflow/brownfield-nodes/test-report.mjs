export function extractFailureExcerpt(stderr, stdout, exitCode, limit = 1600) {
  const raw = String(stderr || stdout || `exit ${exitCode}`).trim();
  if (raw.length <= limit) return raw;
  const errLines = raw
    .split(/\r?\n/u)
    .filter(line => /\b(?:error|fatal|failed|exception|assert|traceback|LNK\d+|C\d{4})\b/iu.test(line))
    .slice(-14)
    .join('\n');
  const tail = raw.slice(-Math.floor(limit / 2));
  const combined = errLines && !tail.includes(errLines.slice(-120)) ? `${errLines}\n---\n${tail}` : tail;
  return combined.slice(-limit);
}

export function buildRepoTestSummary(testResult, testOk) {
  const tr = testResult || {};
  const command = tr.command || 'unknown';
  const exitCode = tr.exitCode ?? (testOk ? 0 : 1);
  const stderr = tr.stderr || (testResult ? '' : '尚未执行当前版本的目标仓库测试');
  const stdout = tr.stdout || '';
  const failureMsg = extractFailureExcerpt(stderr, stdout, exitCode, 1600);
  return {
    ok: testOk,
    command,
    exitCode,
    durationMs: tr.durationMs || 0,
    failures: testOk ? [] : [{ name: `repo-test (${command})`, message: failureMsg }],
    log: `${stdout}\n${stderr}`.trim(),
  };
}

function formatBrownfieldTestLog(testResult) {
  const tr = testResult || {};
  const env = tr.environment;
  const envLine = env ? `${env.platform}/${env.arch}/${env.nodeVersion}` : 'unknown';
  const metaLines = [
    `$ ${tr.command || '(none)'}`,
    `exitCode=${tr.exitCode ?? 'unknown'} (${tr.durationMs || 0}ms)`,
    `commit=${tr.commitSha || 'unknown'} tree=${tr.treeSha || 'unknown'} dirty=${Boolean(tr.worktreeDirty)}`,
    `env=${envLine} executedAt=${tr.executedAt || 'unknown'}`,
  ];
  if (tr.errorCode) metaLines.push(`errorCode=${tr.errorCode}`);
  return [...metaLines, '', tr.stdout, tr.stderr, tr.diagnostics].join('\n').trim();
}

export function registerBrownfieldTestLog(tracer, testResult, nodeId = 'api_test') {
  tracer.registerArtifact({
    nodeId,
    name: 'brownfield-test.log',
    title: '目标仓库自有测试执行日志',
    stageId: 'export',
    kind: 'log',
    content: formatBrownfieldTestLog(testResult),
  });
}
