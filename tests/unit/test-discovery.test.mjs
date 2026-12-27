import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const testsDir = path.join(root, 'tests');
const layers = ['unit', 'integration', 'e2e'];

function fixture(t, files) {
  const directory = mkdtempSync(path.join(tmpdir(), 'hanser-discovery-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  for (const file of files) {
    const full = path.join(directory, 'tests', file);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, "import test from 'node:test';\ntest(" + JSON.stringify(file) + ", () => {});\n");
  }
  return directory;
}

test('CLI discovers nested tests, even when the current directory differs from the project root', t => {
  const directory = fixture(t, ['root.test.mjs', 'unit/space here/root.test.mjs', 'e2e/root.test.mjs']);
  const scripts = path.join(directory, 'scripts');
  mkdirSync(scripts);
  for (const file of ['run-tests.mjs', 'test-discovery.mjs']) {
    const source = path.join(root, 'scripts', file);
    if (existsSync(source)) copyFileSync(source, path.join(scripts, file));
  }
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const run = (...args) => spawnSync(process.execPath, [path.join(scripts, 'run-tests.mjs'), ...args], {
    cwd: scripts, env, encoding: 'utf8', timeout: 30_000, windowsHide: true,
  });
  const unit = run('--layer', 'unit', '--test-concurrency=1');
  assert.equal(unit.status, 0, unit.stderr);
  assert.match(unit.stderr, /layer=unit files=2 concurrency=1/u);
  assert.match(unit.stdout, /unit\/space here\/root\.test\.mjs/u);
  assert.doesNotMatch(unit.stdout, /e2e\/root/u);
  const all = run('--dot');
  assert.equal(all.status, 0, all.stderr);
  assert.match(all.stderr, /layer=all files=3 concurrency=4/u);
  assert.equal(run('--layer', 'integration').status, 1);
  assert.equal(run('--layer').status, 1);
  assert.equal(run('--test-concurrency=0').status, 1);
});

test('layer directories take priority over legacy names, keep duplicates by path and skip linked directories', async t => {
  const { discoverTests } = await import('../../scripts/test-discovery.mjs');
  const files = [
    'stage-delivery.test.mjs', 'unit/deep/stage-delivery.test.mjs',
    'integration/z/stage-delivery.test.mjs', 'integration/a/stage-delivery.test.mjs',
    'e2e/features/start-local.test.mjs', 'start-local.test.mjs', 'other.test.mjs',
  ];
  const directory = fixture(t, [...files, 'helpers/fixture.mjs', 'unit/fixture.test.js']);
  const dir = path.join(directory, 'tests');
  symlinkSync(path.join(dir, 'integration'), path.join(dir, 'unit', 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.deepEqual(discoverTests(dir, 'unit'), [files[6], files[1]]);
  assert.deepEqual(discoverTests(dir, 'e2e'), [files[4], files[0]]);
  assert.deepEqual(discoverTests(dir, 'integration'), [files[3], files[2], files[5]]);
  assert.deepEqual(discoverTests(dir, 'all'), [...files].sort());
  assert.throws(() => discoverTests(dir, 'other'), /Unknown test layer/u);
  writeFileSync(path.join(dir, 'helpers', 'misplaced.test.mjs'), '');
  assert.throws(() => discoverTests(dir, 'all'), /helpers\/misplaced\.test\.mjs/u);
});

test('real suite includes every old top-level file and every nested test exactly once', async () => {
  const { discoverTests } = await import('../../scripts/test-discovery.mjs');
  const expected = readdirSync(testsDir, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name.endsWith('.test.mjs'))
    .map(entry => path.relative(testsDir, path.join(entry.parentPath, entry.name)).split(path.sep).join('/')).sort();
  const actual = discoverTests(testsDir, 'all');
  assert.deepEqual(actual, expected);
  assert.deepEqual(actual.filter(file => !file.includes('/')), readdirSync(testsDir).filter(f => f.endsWith('.test.mjs')).sort());
  const [unit, integration, e2e] = layers.map(layer => discoverTests(testsDir, layer));
  assert.deepEqual([...unit, ...integration, ...e2e].sort(), actual);
  assert.ok(unit.includes('unit/test-discovery.test.mjs'));
  for (const file of ['multi-stack-engines-and-runtime', 'phase2-semantic-coverage-and-persistence',
    'root-context-and-report-governance', 'unity-bootstrap']) {
    assert.ok(integration.includes(file + '.test.mjs'), file);
  }
});

test('long Windows commands split without dropping or duplicating files', async () => {
  const { testBatches } = await import('../../scripts/test-discovery.mjs');
  const prefix = ['C:/Program Files/nodejs/node.exe', '--test', '--test-reporter=tap', '--test-concurrency=4'];
  const files = Array.from({ length: 1000 }, (_, i) => 'tests/unit/space here/test-' + i + '.test.mjs');
  const batches = testBatches(prefix, files, 30_000);
  assert.ok(batches.length > 1);
  assert.deepEqual(batches.flat(), files);
  for (const batch of batches) {
    assert.ok([...prefix, ...batch].map(arg => '"' + arg + '"').join(' ').length < 30_000);
  }
  assert.throws(() => testBatches(prefix, ['a'.repeat(30_000)], 30_000), /too long/u);
});
