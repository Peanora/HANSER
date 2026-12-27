import { existsSync } from 'node:fs';
import { cp, mkdtemp, rm, symlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isNativeEngine } from '../../../core/contracts.mjs';
import { syncExternalAssetJunctions } from '../../../runtime/external-asset-pool.mjs';
import { createProjectAdapter } from '../../../runtime/project-adapter.mjs';
import { readProjectManifest } from '../../../runtime/project-manifest.mjs';
import { onboardProject } from '../../../runtime/project-onboarder.mjs';
import { publishVisualQa } from '../../../runtime/visual-publisher.mjs';
import { runUniversalBrowserProbe, runUniversalInteractiveE2e } from '../../acceptance/playwright-universal.mjs';
import { visualFingerprints } from '../visual-qa-loop.mjs';

async function resolveWebWorktreeManifest(run, state) {
  const worktreePath = run.worktreePath || (state.brownfield && state.brownfield.worktreePath) || null;
  if (!worktreePath) return { worktreePath: null, manifest: null };
  const onboarded = await onboardProject(worktreePath, { dryRun: false }).catch(() => null);
  const manifest = onboarded ? onboarded.manifest : null;
  const canRunE2e = Boolean(
    manifest && ((manifest.commands && (manifest.commands.e2e || manifest.commands.start)) || manifest.staticDir),
  );
  return { worktreePath, manifest: canRunE2e ? manifest : null };
}

async function withEphemeralProbeWorkspace(worktreePath, fn) {
  const probeDir = await mkdtemp(path.join(os.tmpdir(), 'tf-bf-e2e-'));
  const gitRoot = path.resolve(worktreePath, '.git');
  const nmRoot = path.resolve(worktreePath, 'node_modules');
  try {
    const manifest = await readProjectManifest(worktreePath);
    const links = await syncExternalAssetJunctions(worktreePath, probeDir, manifest?.externalAssets);
    await cp(worktreePath, probeDir, {
      recursive: true,
      filter: src => {
        const resolved = path.resolve(src);
        return resolved !== gitRoot && resolved !== nmRoot && !links.skipResolvedPaths.has(resolved);
      },
    });
    if (existsSync(nmRoot)) {
      await symlink(nmRoot, path.join(probeDir, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
    }
    await links.remount();
    const prior = await visualFingerprints(probeDir);
    const result = await fn(probeDir);
    const unchanged = new Set(
      (await visualFingerprints(probeDir))
        .filter(key => prior.includes(key))
        .map(key => key.slice(0, key.lastIndexOf('@'))),
    );
    await publishVisualQa(probeDir, worktreePath, unchanged);
    return result;
  } finally {
    await rm(probeDir, { recursive: true, force: true }).catch(() => {});
  }
}

const BROWSER_E2E_CMD_RE = /\b(?:playwright|cypress|puppeteer|wdio|webdriver|testcafe)\b/iu;

function isDeclaredBrowserE2eCommand(manifest) {
  if (manifest?.commands?.e2eType === 'browser') return true;
  if (manifest?.commands?.e2eType === 'command') return false;
  return BROWSER_E2E_CMD_RE.test(String(manifest?.commands?.e2e || ''));
}

async function runDeclaredRepoE2eCommand(adapter, manifest, signal) {
  const res = await adapter.runE2e({ signal });
  const isBrowser = isDeclaredBrowserE2eCommand(manifest);
  const ok = Boolean(res.ok);
  const failureText = String(res.stderr || res.stdout || `exit ${res.exitCode}`).slice(0, 800);
  return {
    ok,
    runner: 'repo-e2e-command',
    verificationKind: isBrowser ? 'repo_browser_e2e' : 'repo_e2e_command',
    command: manifest.commands.e2e,
    realBrowserExecuted: isBrowser,
    interactionVerified: isBrowser && ok,
    passed: ok ? 1 : 0,
    failed: ok ? 0 : 1,
    stdout: res.stdout || '',
    stderr: res.stderr || '',
    failures: ok ? [] : [{ name: manifest.commands.e2e, message: failureText }],
  };
}

async function executeRepoOrUniversalE2e(ctx, worktreePath, manifest) {
  return withEphemeralProbeWorkspace(worktreePath, async probeDir => {
    const adapter = createProjectAdapter({
      workspace: probeDir,
      manifest,
      commandTrustStore: ctx.commandTrustStore || null,
      trustRepoPath: ctx.graph?.targetRepoPath || worktreePath,
      extraEnv: {
        DB_PATH: path.join(probeDir, '.e2e-runtime.sqlite'),
        DATA_DIR: path.join(probeDir, '.e2e-data'),
      },
    });
    if (manifest.commands?.e2e) return runDeclaredRepoE2eCommand(adapter, manifest, ctx.ac?.signal);
    if (Array.isArray(manifest.e2eScenarios) && manifest.e2eScenarios.length > 0) {
      return runUniversalInteractiveE2e({ adapter, scenarios: manifest.e2eScenarios, timeoutMs: 30_000 });
    }
    return runUniversalBrowserProbe({ adapter, timeoutMs: 25_000 });
  });
}

function nativeProject(state) {
  return (
    isNativeEngine(state.repositoryProfile) ||
    isNativeEngine(state.brownfield?.inspection) ||
    state.unityBootstrap ||
    state.unrealBootstrap
  );
}

export async function execBrownfieldE2eNode(ctx) {
  const { tracer, state, run } = ctx;
  if (nativeProject(state)) {
    return tracer.finishNode('e2e_test', {
      status: 'skipped',
      proof: { nativeProject: true },
      summary: 'Unity / Unreal 原生项目跳过浏览器 E2E。',
    });
  }
  const { worktreePath, manifest } = await resolveWebWorktreeManifest(run, state);
  if (!worktreePath || !manifest) {
    const summary = '存量仓库没有配置独立浏览器执行器。请在仓库测试命令中运行端到端测试，或关闭独立 E2E 节点。';
    tracer.finishNode('e2e_test', { status: 'failed', summary });
    throw new Error(summary);
  }
  const probe = await executeRepoOrUniversalE2e(ctx, worktreePath, manifest);
  const candidateCommit = state.brownfield?.headCommitSha || null;
  state.browserE2e = { ...probe, commit: candidateCommit };
  const e2eCommand = probe.command || 'playwright-universal';
  tracer.registerArtifact({
    nodeId: 'e2e_test',
    name: 'brownfield-e2e-results.json',
    title: '存量仓库端到端验收结果',
    kind: 'json',
    content: `${JSON.stringify(probe, null, 2)}\n`,
  });
  const failMsg = probe.failures.map(f => f.message).join('；') || '存量仓库浏览器验收失败。';
  const passSummary =
    probe.runner === 'repo-e2e-command'
      ? `目标仓库端到端测试（${e2eCommand}）通过。`
      : probe.runner === 'playwright-universal-e2e'
        ? `通用 Playwright 交互式端到端验收通过（${probe.passed} 场景 / ${probe.interactiveActionsCount} 次交互）。`
        : '通用 Playwright 浏览器健康探针通过（L2 无白屏、无脚本报错，未含业务交互）。';
  tracer.finishNode('e2e_test', {
    status: probe.ok ? 'passed' : 'failed',
    summary: probe.ok ? passSummary : `端到端验收失败：${failMsg}`,
    testCommitSha: candidateCommit,
    testCommand: e2eCommand,
    testSuite: { ...probe, scriptArtifact: 'brownfield-e2e-results.json', logArtifact: 'brownfield-e2e-results.json' },
    proof: { checked: probe.ok, candidateCommit },
  });
  if (!probe.ok) throw new Error(failMsg);
}
