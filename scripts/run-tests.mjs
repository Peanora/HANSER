import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { discoverTests, testBatches } from './test-discovery.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TESTS_DIR = path.join(ROOT, 'tests');

const args = process.argv.slice(2);
const layerIdx = args.indexOf('--layer');
const layer = layerIdx >= 0 ? args[layerIdx + 1] ?? '' : 'all';
const reporter = args.includes('--dot') ? 'dot' : 'tap';
// Limit simultaneous test files independently of the workers inside HANSER.
// Browser and sandbox tests can compete for process startup time on a busy host.
const limits = args.filter(arg => arg === '--test-concurrency' || arg.startsWith('--test-concurrency='));
if (limits.length > 1 || (limits.length && !/^--test-concurrency=[1-9]\d*$/u.test(limits[0]))) {
  throw new Error('Pass --test-concurrency=N once, with a positive integer.');
}
const concurrency = limits[0]?.slice('--test-concurrency='.length) ?? (layer === 'e2e' ? '2' : '4');

const selected = discoverTests(TESTS_DIR, layer).map(file => path.join('tests', file));

if (!selected.length) {
  console.error(`No test files matched layer "${layer}".`);
  process.exit(1);
}

console.error(`[run-tests] layer=${layer} files=${selected.length} concurrency=${concurrency}`);
const flags = ['--test', `--test-reporter=${reporter}`, `--test-concurrency=${concurrency}`];
const batches = testBatches([process.execPath, ...flags], selected);
for (const [index, batch] of batches.entries()) {
  if (batches.length > 1) console.error(`[run-tests] batch=${index + 1}/${batches.length} files=${batch.length}`);
  const result = spawnSync(process.execPath, [...flags, ...batch], { cwd: ROOT, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status === null) process.exit(1);
  if (result.status !== 0) process.exitCode = result.status;
}
