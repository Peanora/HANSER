import { imageList } from './images.mjs';
import { randomUUID } from 'node:crypto';
import { dataFields } from '../server/http-utils.mjs';
import { checkedText, requireInput, suggestedGroup } from './common.mjs';

// Keep workflow snapshots immutable. A metadata write must not change project
// ordering, reopen a run or grant access to a deleted project.
const SCHEMA = 'CREATE TABLE IF NOT EXISTS space_records (' +
  'project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,' +
  'run_id TEXT NOT NULL, kind TEXT NOT NULL, revision INTEGER NOT NULL,' +
  'payload TEXT NOT NULL, updated_at TEXT NOT NULL,' +
  'PRIMARY KEY(project_id,run_id,kind))';

function read(db, projectId, runId, kind) {
  const record = db.prepare('SELECT payload, revision FROM space_records WHERE project_id=? AND run_id=? AND kind=?')
    .get(projectId, runId, kind);
  return record ? { ...JSON.parse(record.payload), revision: record.revision } : { revision: 0 };
}

function write(db, projectId, runId, kind, payload, revision) {
  const current = read(db, projectId, runId, kind);
  requireInput(current.revision === revision, '其他窗口已更新记录，请刷新后重试。', 409);
  const statement = db.prepare('INSERT INTO space_records VALUES(?,?,?,?,?,?) ON CONFLICT(project_id,run_id,kind) ' +
    'DO UPDATE SET revision=excluded.revision, payload=excluded.payload, updated_at=excluded.updated_at');
  statement.run(projectId, runId, kind, revision + 1, JSON.stringify(payload), new Date().toISOString());
  return { ...payload, revision: revision + 1 };
}

function resolveGroup(db, project) {
  return read(db, project.id, '', 'work').group || suggestedGroup(project);
}

function validateWork(input) {
  dataFields(input, ['title', 'pinned', 'archived', 'groupWith', 'revision']);
  requireInput(typeof input.archived === 'boolean' && typeof input.pinned === 'boolean');
  return { title: checkedText(input.title, 100), archived: input.archived, pinned: input.pinned };
}

export function openSpaceLedger(store) {
  const db = store.ledger.open().db;
  db.exec(SCHEMA);
  const transact = fn => store.ledger.transaction(fn);
  return {
    // Include edits to appended evidence, even on an otherwise immutable completed run.
    // Poll only the counter, not the bodies of reviews, handoffs, or rule histories.
    revision() {
      return db.prepare('SELECT coalesce(sum(revision), 0) AS value FROM space_records').get().value;
    },
    catalog() {
      const records = new Map();
      for (const row of db.prepare("SELECT * FROM space_records WHERE kind IN ('work','label','watch','origin','automatic-audit')").all()) {
        records.set(row.project_id + '/' + row.run_id + '/' + row.kind, { ...JSON.parse(row.payload), revision: row.revision });
      }
      for (const r of db.prepare("SELECT project_id,run_id,revision,json_extract(payload,'$.pending') AS pending FROM space_records WHERE kind='discussion'").all()) {
        records.set(r.project_id + '/' + r.run_id + '/discussion', { pending: r.pending, revision: r.revision });
      }
      return (pid, rid, kind) => records.get(pid + '/' + rid + '/' + kind) ?? { revision: 0 };
    },
    get: (pid, rid, kind) => read(db, pid, rid, kind),
    save: (pid, rid, kind, body, revision) => transact(tx => write(tx, pid, rid, kind, body, revision)),
    organize(pid, input) {
      const work = validateWork(input);
      return transact(tx => {
        const project = store.get(pid);
        const group = input.groupWith === null ? 'manual-' + randomUUID()
          : input.groupWith === 'auto' ? suggestedGroup(project) : resolveGroup(tx, store.get(input.groupWith));
        return write(tx, pid, '', 'work', { ...work, group }, input.revision);
      });
    },
    organizeGroup(input) {
      dataFields(input, ['projects', 'archived', 'pinned', 'title']);
      const work = validateWork({ ...Object.fromEntries(['title', 'archived', 'pinned'].map(k => [k, input[k]])), groupWith: null, revision: 0 });
      requireInput(Array.isArray(input.projects) && input.projects.length > 0 && input.projects.length <= 500);
      const existing = new Set(input.projects.map(item => resolveGroup(db, store.get(item?.id))));
      const group = existing.size === 1 ? [...existing][0] : 'manual-' + randomUUID();
      return transact(tx => input.projects.map(item => {
        requireInput(item && typeof item === 'object');
        dataFields(item, ['id', 'revision']);
        store.get(item.id);
        return write(tx, item.id, '', 'work', { ...work, group }, item.revision);
      }));
    },
    label(pid, rid, input) {
      const fields = ['label', 'notes', 'favorite', 'revision'];
      if (Object.hasOwn(input, 'cover')) fields.push('cover');
      dataFields(input, fields);
      const cover = input.cover ?? '';
      requireInput(cover === '' || imageList(store.getRun(pid, rid).run).some(s => s.sha256 === cover), '请选择该版本已有的截图。');
      requireInput(typeof input.favorite === 'boolean');
      const value = { label: checkedText(input.label, 48), notes: checkedText(input.notes, 2000), favorite: input.favorite, cover };
      return transact(tx => write(tx, pid, rid, 'label', value, input.revision));
    },
    trackFork(pid, parent, run, folder, branch, commit, context) {
      transact(tx => {
        const work = read(tx, parent.id, '', 'work');
        write(tx, pid, '', 'work', { group: work.group || suggestedGroup(parent), title: work.title || parent.name, archived: false, pinned: !!work.pinned }, 0);
        write(tx, pid, '', 'origin', { projectId: parent.id, runId: run.id, folder, branch, commit, context }, 0);
      });
    },
    append(pid, rid, kind, item, max = 16) {
      return transact(tx => {
        store.getRun(pid, rid);
        const { revision, items = [] } = read(tx, pid, rid, kind);
        const stamped = { ...item, id: randomUUID(), at: new Date().toISOString() };
        write(tx, pid, rid, kind, { items: [stamped, ...items].slice(0, max) }, revision);
        return stamped;
      });
    },
    policies() {
      return db.prepare("SELECT revision,payload FROM space_records WHERE kind='baseline' AND json_extract(payload,'$.enabled')=1").all()
        .map(row => ({ ...JSON.parse(row.payload), revision: row.revision }));
    },
    pin(policy) {
      return transact(tx => {
        const existing = tx.prepare("SELECT 1 FROM space_records WHERE kind='baseline' AND json_extract(payload,'$.enabled')=1 " +
          "AND json_extract(payload,'$.group')=?").get(policy.group);
        requireInput(!existing, '已启用回归基线，需先停用才能更换。', 409);
        const revision = read(tx, policy.projectId, policy.runId, 'baseline').revision;
        return write(tx, policy.projectId, policy.runId, 'baseline', policy, revision);
      });
    },
    watched() {
      return db.prepare("SELECT project_id, run_id, revision, payload FROM space_records WHERE kind='watch' AND json_extract(payload,'$.enabled')=1").all()
        .map(row => ({ pid: row.project_id, rid: row.run_id, ...JSON.parse(row.payload), revision: row.revision }));
    },
  };
}
