import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse } from 'acorn';

const root = fileURLToPath(new URL('../../lib/', import.meta.url));

function localImports(file) {
  const source = readFileSync(path.join(root, file), 'utf8');
  const targets = new Set();
  function visit(node) {
    if (!node?.type) return;
    const spec = node.source?.value;
    if (typeof spec === 'string' && spec.startsWith('.') && spec.endsWith('.mjs')) {
      targets.add(path.posix.join(path.posix.dirname(file), spec));
    }
    for (const child of Object.values(node)) {
      if (Array.isArray(child)) child.forEach(visit);
      else if (child?.type) visit(child);
    }
  }
  visit(parse(source, { ecmaVersion: 'latest', sourceType: 'module' }));
  return targets;
}

function moduleGraph() {
  const files = readdirSync(root, { recursive: true })
    .map(name => name.split(path.sep).join('/'))
    .filter(name => name.endsWith('.mjs') && !name.includes('/templates/'));
  return new Map(files.map(file => [file, localImports(file)]));
}

function importCycles(graph) {
  const seen = new Set();
  const stack = [];
  const cycles = [];
  function visit(file) {
    const index = stack.indexOf(file);
    if (index !== -1) {
      cycles.push([...stack.slice(index), file].join(' -> '));
      return;
    }
    if (seen.has(file)) return;
    seen.add(file);
    stack.push(file);
    for (const target of graph.get(file) ?? []) visit(target);
    stack.pop();
  }
  for (const file of graph.keys()) visit(file);
  return cycles;
}

const graph = moduleGraph();

test('local library imports, including literal dynamic imports, have no cycles', () => {
  assert.ok(graph.has('agentic/workflow/brownfield-runner.mjs'));
  assert.ok(graph.has('runtime/unreal-toolchain.mjs'));
  assert.deepEqual(importCycles(graph), []);
});

test('project space domain rules do not pull in the HTTP layer', () => {
  const violations = [];
  for (const [file, deps] of graph) {
    if (!file.startsWith('project-space/')) continue;
    for (const dep of deps) if (dep.startsWith('server/')) violations.push([file, dep]);
  }
  assert.deepEqual(violations, []);
});

test('repository layer checks do not load the coding entry point', () => {
  const deps = graph.get('agentic/workflow/layer-checks.mjs');
  assert.ok(deps);
  assert.equal(deps.has('agentic/brownfield.mjs'), false);
});
