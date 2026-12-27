import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { designSnapshot, executeBrownfieldNode } from '../lib/agentic/workflow/brownfield-nodes.mjs';
import { resolveAutoReworkPlan } from '../lib/agentic/workflow/brownfield-runner.mjs';

const dir = 'Assets/Tests/PlayMode/';
const requested = dir + 'InputRoute.cs';
const actual = dir + 'DrivingTests.cs';
const source = 'namespace City.Tests { public abstract class InputRoute { public int Zoom => 12; } }';
const blocked = { code: 'platform_evidence_gap' };

function context(files = {}, paths = [requested]) {
  const state = {
    repositoryProfile: { engine: 'unity' },
    unityAssetPaths: Object.keys(files),
    designReview: { verdict: 'revise', blockingFindings: paths.map(target => ({
      target, code: 'snapshot_required', detail: 'Read the driving camera from InputRoute.',
    })) },
  };
  const graph = { targetRepoPath: tmpdir(), sourceCommit: 'a'.repeat(40) };
  const reads = [];
  const loadSnapshot = async ({ repoPath, commit, include, signal, maxFiles, maxBytes }) => {
    assert.equal(repoPath, graph.targetRepoPath);
    assert.equal(commit, graph.sourceCommit);
    assert.equal(signal, ac.signal);
    const paths = Object.keys(files).filter(include);
    reads.push({ paths, maxFiles, maxBytes });
    return new Map(paths.map(file => [file, Buffer.from(files[file])]));
  };
  const ac = new AbortController();
  return { ac, graph, state, requestedSources: paths, loadSnapshot, reads, run: {} };
}

async function snapshot(ctx) {
  return JSON.parse(await designSnapshot(ctx, ctx.loadSnapshot));
}

test('same-folder C# declaration resolves a missing Unity snapshot without fabricating a source path', async () => {
  const ctx = context({ [actual]: source, [dir + 'Other.cs']: 'class Other {}' });
  const data = await snapshot(ctx);
  assert.equal(data.commit, ctx.graph.sourceCommit);
  assert.deepEqual(data.files.map(f => f.path), [actual]);
  assert.equal(data.files[0].content, source);
  assert.deepEqual(data.resolvedSources, { [requested]: actual });
  assert.ok(ctx.reads[1].maxFiles <= 256 && ctx.reads[1].maxBytes <= 8 * 1024 * 1024);
  assert.deepEqual(ctx.requestedSources, [requested]);
});

test('design review forwards the resolved Unity path to the reader and keeps the original request', async () => {
  const ctx = context({ [actual]: source });
  ctx.supplement = await designSnapshot(ctx, ctx.loadSnapshot);
  ctx.graph = {};
  ctx.requirements = 'Review driving';
  ctx.tracer = { log() {} };
  const captured = Error('captured review paths');
  ctx.resolveLlm = (role, paths, sources) => {
    assert.equal(role, 'review');
    assert.deepEqual(paths, [actual]);
    assert.deepEqual(sources, [actual]);
    throw captured;
  };
  await assert.rejects(executeBrownfieldNode('design_review', {}, ctx), e => e === captured);
  assert.deepEqual(ctx.requestedSources, [requested]);
});

test('existing exact file has priority, including an exact non-text blob that must stay blocked', async () => {
  const ctx = context({ [actual]: source, [requested]: 'class InputRoute {}' });
  const data = await snapshot(ctx);
  assert.equal(data.files[0].path, requested);
  assert.equal(data.resolvedSources, undefined);
  assert.equal(ctx.reads.length, 1);
  await assert.rejects(snapshot(context({ [actual]: source, [requested]: '\0binary' })), blocked);
});

test('only declarations count, not uses, comments, literal contents or similar names', async () => {
  const fake = [
    '// class InputRoute {}', '/* public class InputRoute {} */', 'class InputRoute2 {}',
    'class Driver : InputRoute {}', 'string code = "class InputRoute {}";',
    'string verbatim = @"text "" class InputRoute {}";', 'var raw = """class InputRoute {}""";',
    'var interpolated = $"class InputRoute {{ }}";',
  ].join('\n');
  await assert.rejects(snapshot(context({ [actual]: fake })), blocked);
  await assert.rejects(snapshot(context({ [actual]: source, [dir + 'Duplicate.cs']: 'partial class InputRoute {}' })), blocked);
  const data = await snapshot(context({ [actual]: 'public partial class /* real */ InputRoute<T> {}', [dir+'Literals.cs']: fake }));
  assert.equal(data.files[0].path, actual);
});

test('search stays in the requested safe folder and never broadens a non-Unity or non-C# request', async () => {
  const excluded = [dir+'sub/Other.cs', 'Assets/Other.cs', dir+'secrets.cs', dir+'.hidden.cs',
    'Assets/ExternalAssets/Pack/X.cs', dir+'Readme.md', dir+'credentials.cs', dir+'../X.cs'];
  const files = Object.fromEntries(excluded.map(f => [f, source]));
  const ctx = context({ ...files, [actual]: 'class Unrelated {}' });
  await assert.rejects(snapshot(ctx), blocked);
  assert.deepEqual(ctx.reads.flatMap(r=>r.paths), [actual]);
  for (const name of ['Assets/ExternalAssets/Pack/InputRoute.cs',dir+'../InputRoute.cs',dir+'.hidden/InputRoute.cs',
    'Packages/InputRoute.cs',dir+'InputRoute.md']) {
    const denied = context({ [actual]: source }, [name]);
    await assert.rejects(snapshot(denied), blocked);
    assert.equal(denied.reads.flatMap(r=>r.paths).length, 0);
  }
  const other = context({ [actual]: source });
  other.state.repositoryProfile.engine = 'dotnet';
  await assert.rejects(snapshot(other), blocked);
  assert.equal(other.reads.length, 1);
});

test('snapshot expansion accepts new data under its actual path, refuses unchanged bytes, and deduplicates', async () => {
  const ctx = context({ [actual]: source });
  const expand = c => resolveAutoReworkPlan(c, 'design_review', [['design_review']], Error('needs source'), {}, { preCoding: 3 });
  const plan = await expand(ctx);
  assert.equal(plan.bucket, 'snapshotExpansion');
  const file = JSON.parse(ctx.supplement).files[0];
  assert.equal(file.path, actual);
  const unchanged = context({ [actual]: source });
  unchanged.state.snapshotHashes = { [actual]: file.evidenceHash };
  await assert.rejects(expand(unchanged), blocked);
  const data = await snapshot(context({ [actual]: source }, [requested, actual]));
  assert.deepEqual(data.files.map(f => f.path), [actual]);
});

test('real Git snapshot resolves co-located types exclusively at the pinned commit', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'snapshot-type-'));
  t.after(() => rm(root, { recursive:true, force:true }));
  const git = (...args) => execFileSync('git', args, { cwd:root, windowsHide:true, encoding:'utf8' }).trim();
  git('init', '-q');
  await mkdir(path.join(root, dir), { recursive:true });
  await writeFile(path.join(root, actual), source);
  git('add', actual);
  git('-c','user.name=Test','-c','user.email=test@example.invalid','-c','commit.gpgsign=false','commit','-qm','base');
  const ctx = context({ [actual]: source });
  ctx.graph = { targetRepoPath:root, sourceCommit:git('rev-parse','HEAD') };
  await writeFile(path.join(root, actual), 'class Uncommitted {}');
  await writeFile(path.join(root, requested), 'class InputRoute { int Spoof; }');
  const data = JSON.parse(await designSnapshot(ctx));
  assert.equal(data.files[0].path, actual);
  assert.equal(data.files[0].content, source);
});
