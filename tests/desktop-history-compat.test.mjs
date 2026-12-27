import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as history from '../desktop/session-history.mjs';
import { ProjectStore } from '../lib/core/store.mjs';
import { SqliteLedger, SqliteProjectStore } from '../lib/core/sqlite-store.mjs';

function temp(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'history-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('desktop honors explicit homes, then populated profiles, ignoring empty startup databases', t => {
  const root = temp(t);
  const current = path.join(root, 'HANSER Desktop');
  const old = path.join(root, 'Taskflow Desktop');
  const resolve = (env = {}) => history.desktopHome(root, env);
  assert.equal(resolve(), current);
  mkdirSync(old);
  writeFileSync(path.join(old, 'desktop.json'), '{}');
  new SqliteLedger(path.join(current, 'projects', 'hanser.sqlite')).open().close();
  assert.equal(resolve(), old);
  assert.equal(resolve({ TASKFLOW_DESKTOP_HOME: root }), root);
  assert.equal(resolve({ HANSER_DESKTOP_HOME: current, TASKFLOW_DESKTOP_HOME: root }), current);
  writeFileSync(path.join(current, 'projects', '00000000-0000-0000-0000-000000000000.json'), '{}');
  assert.equal(resolve(), current);
});

test('preserve current SQLite-only projects when both profiles exist', async t => {
  const root = temp(t);
  const current = path.join(root, 'HANSER Desktop');
  mkdirSync(path.join(root, 'Taskflow Desktop', 'projects'), { recursive: true });
  writeFileSync(path.join(root, 'Taskflow Desktop', 'desktop.json'), '{}');
  const store = await new SqliteProjectStore(path.join(current, 'projects')).init();
  try {
    await store.create({ name: 'current', source: { filename: 'a.md', content: 'test' } });
    assert.equal(history.desktopHome(root, {}), current);
  } finally { store.close(); }
});

test('both stores reopen legacy ledger, prefer existing current ledger and use new name on fresh installs', async t => {
  const dir = temp(t);
  const current = path.join(dir, 'hanser.sqlite');
  const old = path.join(dir, 'taskflow.sqlite');
  assert.equal(new ProjectStore(dir).ledger.dbPath, current);
  new SqliteLedger(old).open().close();
  const store = await new SqliteProjectStore(dir).init();
  try {
    assert.equal(store.ledger.dbPath, old);
    await store.create({ name: 'legacy', source: { filename: 'a.md', content: 'test' } });
  } finally { store.close(); }
  const reopened = await new ProjectStore(dir).init();
  try { assert.equal(reopened.list()[0].name, 'legacy'); }
  finally { reopened.ledger.close(); }
  new SqliteLedger(current).open().close();
  assert.equal(new ProjectStore(dir).ledger.dbPath, current);
});
