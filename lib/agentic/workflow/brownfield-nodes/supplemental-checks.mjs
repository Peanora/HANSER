import { readGitSnapshot } from '../../../runtime/git-snapshot.mjs';
import { defaultSandboxExecutable } from '../../../runtime/sandbox-platform.mjs';
import { runBrowserSupplement } from '../browser-supplement.mjs';
import {
  auditBehaviorPlan,
  expandBehaviorPlan,
  runIndependentTest,
  shouldAutoProbeBrownfield,
} from '../independent-test.mjs';
import { checkNonNumbers, nonNumberContract } from '../input-boundaries.mjs';
import { runSupplementTest } from '../supplement-test.mjs';

async function hasRuntimeDependencies(bf, signal) {
  try {
    const files = await readGitSnapshot({
      repoPath: bf.worktreePath,
      commit: bf.headCommitSha,
      signal,
      include: file => file === 'package.json',
      maxBytes: 1024 * 1024,
    });
    const manifest = JSON.parse(files.get('package.json').toString('utf8'));
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) return true;
    const { dependencies = {} } = manifest;
    return (
      !dependencies ||
      typeof dependencies !== 'object' ||
      Array.isArray(dependencies) ||
      Object.keys(dependencies).length > 0
    );
  } catch {
    signal.throwIfAborted();
    return true;
  }
}

async function verifyInputBoundaries(ctx, sandbox) {
  const { state, run } = ctx;
  const bf = state.brownfield;
  if (run.dispatchPolicy !== 'supervisor-v1' || (!sandbox && !defaultSandboxExecutable())) return '';
  const contract = nonNumberContract(ctx.requirements, bf.diff?.changedFiles);
  if (!contract || state.unityBootstrap || state.mcpVerification || await hasRuntimeDependencies(bf, ctx.ac.signal)) return '';
  return checkNonNumbers(ctx, contract, sandbox);
}

async function verifyIndependentBehavior(ctx, forced) {
  const { state, run } = ctx;
  const bf = state.brownfield;
  if (!forced) {
    if (
      run.dispatchPolicy !== 'supervisor-v1' ||
      !shouldAutoProbeBrownfield({
        run,
        bf,
        state,
        sandboxAvailable: Boolean(defaultSandboxExecutable()),
        hasRuntimeDependencies: await hasRuntimeDependencies(bf, ctx.ac.signal),
      })
    )
      return null;
  }
  bf.ok = false;
  const result = forced ? await runIndependentTest(ctx) : await runIndependentTest(ctx, undefined, { optional: true });
  bf.ok = true;
  return result;
}

async function verifySupplements(ctx, state, bf) {
  const errors = [];
  let extra = '';
  bf.ok = false;
  if (state.supplementRequest || state.supplementPlan) {
    try {
      const sup = await runSupplementTest(ctx);
      extra += ' 独立补充测试（' + sup.stack + '）基线复现缺陷且候选通过。';
    } catch (error) {
      errors.push(error);
    }
  }
  ctx.ac.signal.throwIfAborted();
  if (state.browserRequest) {
    try {
      const browser = await runBrowserSupplement(ctx);
      extra += ' 浏览器交互补证通过 ' + browser.interactiveActionsCount + ' 次操作。';
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length === 1) throw errors[0];
  if (errors.length) throw new AggregateError(errors, errors.map(e => e.message).join('；'));
  bf.ok = true;
  return extra;
}

export async function verifyExtras(ctx, state, bf, forcedIndependent, sandbox = undefined) {
  if (state.behaviorAuditRequest) {
    const req = state.behaviorAuditRequest;
    delete state.behaviorAuditRequest;
    bf.independentTestRequired = true;
    bf.ok = false;
    await auditBehaviorPlan(ctx, req.reason);
  }
  if (state.behaviorExpandRequest) {
    const req = state.behaviorExpandRequest;
    delete state.behaviorExpandRequest;
    bf.independentTestRequired = true;
    bf.ok = false;
    await expandBehaviorPlan(ctx, req.detail);
  }
  const result = await verifyIndependentBehavior(ctx, forcedIndependent);
  const independent = Boolean(result);
  let extra = result ? `基线复现 ${result.reproduced} 项，候选通过 ${result.passed}/${result.total} 项独立测试。` : '';
  extra += await verifyInputBoundaries(ctx, sandbox);
  extra += await verifySupplements(ctx, state, bf);
  return { independent, extra };
}
