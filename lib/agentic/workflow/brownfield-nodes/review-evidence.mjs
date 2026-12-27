import { existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { includeSource, readGitSnapshot } from '../../../runtime/git-snapshot.mjs';
import { resolveInsideWorktree } from '../../../runtime/git-worktree.mjs';
import { runStaticAudit } from '../../static-audit.mjs';
import { browserProofMatches } from '../browser-supplement.mjs';
import { referencedEvidencePaths } from '../referenced-evidence.mjs';
import { compactReviewPatch } from '../worker-context.mjs';
import { currentBrowserEvidence } from './candidate-evidence.mjs';
import { buildRepoTestSummary } from './test-report.mjs';

function currentMcpEvidence(state) {
  const evidence = state?.mcpVerification;
  if (!evidence || (evidence.candidateCommit && evidence.candidateCommit !== state.brownfield?.headCommitSha)) return {};
  const { ok, executed, passedCount, failedCount, candidateCommit, editorVersion, results = [] } = evidence;
  return {
    mcpVerification: {
      ok,
      executed,
      passedCount,
      failedCount,
      candidateCommit,
      editorVersion,
      results: results.map(({ id, tool, ok, summary }) => ({ id, tool, ok, summary })),
    },
  };
}

function currentSupplement(bf) {
  const result = bf?.supplementTest;
  return result && result.head === bf.headCommitSha && result.base === bf.baseCommitSha ? { supplementTest: result } : {};
}

export function buildBrownfieldReviewExecution(testResult, state) {
  const sup = currentSupplement(state.brownfield).supplementTest;
  const testOk = Boolean(testResult?.ok);
  return {
    allPassed: testOk,
    mode: 'brownfield_repo_test',
    ...currentMcpEvidence(state),
    ...currentSupplement(state.brownfield),
    repoTest: buildRepoTestSummary(testResult, testOk),
    http:
      sup?.ok && sup.stack === 'node'
        ? {
            ok: true,
            skipped: false,
            passed: 1,
            failed: 0,
            failures: [],
            log: String(sup.candidateOutput || '').slice(-1500),
          }
        : {
            ok: false,
            skipped: true,
            passed: 0,
            failed: 0,
            failures: [],
            log: '存量仓库以仓库自有测试命令为准，未运行独立 HTTP 契约测试。',
          },
    browserSuite: currentBrowserEvidence(state) ?? {
      ok: false,
      skipped: true,
      passed: 0,
      failed: 0,
      failures: [],
      log: '',
    },
    consoleErrors: [],
  };
}

export function buildReviewHttpSummary(testResult, bf, behaviorPlan) {
  const parts = [testResult?.command || 'unknown'];
  if (currentSupplement(bf).supplementTest) parts.push(JSON.stringify(currentSupplement(bf)));
  if (bf.independentTest) {
    parts.push(JSON.stringify({ cases: behaviorPlan?.cases, independent: bf.independentTest }));
  }
  return parts.filter(Boolean).join('\n');
}

export function browserReviewEvidence(state) {
  return browserProofMatches(state) ? JSON.stringify({ plan: state.browserPlan, results: state.browserProof }) : '';
}

const MAX_REVIEW_FILES = Infinity;

const MAX_REVIEW_FILE_BYTES = Infinity;

async function readReviewCandidateFile(worktreePath, relPath) {
  const normalized = String(relPath || '')
    .replace(/\\/gu, '/')
    .trim();
  if (!normalized) return null;
  try {
    const abs = resolveInsideWorktree(worktreePath, normalized);
    const info = await stat(abs);
    if (!info.isFile() || info.size > MAX_REVIEW_FILE_BYTES) return null;
    const raw = await readFile(abs);
    if (raw.includes(0)) return null;
    return { path: normalized, content: raw.toString('utf8') };
  } catch {
    return null;
  }
}

export async function loadBrownfieldReviewFiles(worktreePath, diff) {
  const files = [];
  if (worktreePath && existsSync(worktreePath)) {
    const changed = Array.isArray(diff?.changedFiles) ? diff.changedFiles.slice(0, MAX_REVIEW_FILES) : [];
    for (const relPath of changed) {
      const entry = await readReviewCandidateFile(worktreePath, relPath);
      if (entry) files.push(entry);
    }
  }
  files.push({ path: 'brownfield-diff.patch', content: compactReviewPatch(diff?.patch || '# No diff\n', files) });
  return files;
}

function isReviewTest(file) {
  return (
    /(?:^|[./_-])(?:test|spec)\.[cm]?[jt]sx?$/iu.test(file) ||
    /^Assets\/Tests\/.+\.cs$/iu.test(file) ||
    /(?:^|\/)test_[^/]+\.py$/iu.test(file) ||
    /_test\.go$/u.test(file)
  );
}

export function brownfieldReviewAudit(files, changedFiles = []) {
  const changed = new Set(changedFiles.map(file => file.replaceAll('\\', '/').trim()));
  return runStaticAudit(files.filter(file => changed.has(file.path) || isReviewTest(file.path)));
}

// Match review citations against the same pinned test sources the reader sees.
// Never resolve a model-supplied path or copy uncommitted working-tree files.
function isReviewManifest(file) {
  return /(?:^|\/)(?:package\.json|pyproject\.toml|go\.mod|Cargo\.toml|[^/]+\.csproj)$/iu.test(file) && includeSource(file);
}

export async function reviewTestSources(bf, files, signal, memory, requirements) {
  if (!bf.headCommitSha || !bf.worktreePath) return [];
  const known = new Set(files.map(f => f.path));
  const tests = new Set(
    (bf.inspection?.existingPaths || [])
      .filter(
        file =>
          !known.has(file) &&
          isReviewTest(file) &&
          !['http.test.mjs', 'browser.test.mjs'].includes(file) &&
          includeSource(file),
      )
      .slice(0, 8),
  );
  const shared = referencedEvidencePaths({ requirements, existingPaths: bf.inspection?.existingPaths, memory }).filter(
    file => !known.has(file) && !tests.has(file),
  );
  const manifests = (bf.inspection?.existingPaths || [])
    .filter(file => !known.has(file) && !tests.has(file) && !shared.includes(file) && isReviewManifest(file))
    .slice(0, 4);
  const selected = new Set([...manifests, ...tests, ...shared].slice(0, 20));
  if (!selected.size) return [];
  const snapshot = await readGitSnapshot({
    repoPath: bf.worktreePath,
    commit: bf.headCommitSha,
    signal,
    include: file => selected.has(file),
    maxBytes: 64 * 1024 * 1024,
    maxFiles: 20,
  });
  const result = [];
  let remaining = 64 * 1024;
  for (const [file, bytes] of snapshot) {
    if (bytes.length > remaining || bytes.includes(0)) continue;
    result.push({ path: file, content: bytes.toString('utf8') });
    remaining -= bytes.length;
  }
  return result;
}
