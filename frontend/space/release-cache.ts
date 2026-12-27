import { short } from './ui';
import type { LocalRecord } from './local-releases';
import type { Version, Work } from './types';

const STORE = 'releases';
export const sortRecords = (rows: LocalRecord[]) => rows.sort((a, b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0)
  || b.label.localeCompare(a.label, 'zh-CN', { numeric: true }));
export async function cache(mode: 'put' | 'remove' | 'list', item?: LocalRecord): Promise<LocalRecord[]> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('hanser-local-evidence', 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction(STORE, mode === 'list' ? 'readonly' : 'readwrite');
      const rows = tx.objectStore(STORE);
      if (mode === 'put' && item) rows.put(item);
      if (mode === 'remove' && item) rows.delete(item.id);
      const query = rows.getAll();
      tx.oncomplete = () => { db.close(); resolve(query.result); };
      tx.onabort = () => { db.close(); reject(tx.error); };
    };
  });
}

export const loadedName = (r: LocalRecord) => (r.label || r.title) + ' · ' + short(r.commit || r.run);
export function fileStatus(r: LocalRecord, matched?: Version) {
  if (r.kind === 'archive' && matched?.archive && r.zipHash && r.zipHash !== matched.archive) return 'failed';
  if (!r.proofs.length) return 'unknown';
  return r.proofs.some(p => p.status === 'failed') ? 'failed' : r.proofs.every(p => p.status === 'passed') ? 'passed' : 'unknown';
}

export function matchRelease(r: LocalRecord, works: Work[]) {
  return works.flatMap(w => w.versions).find(v => v.id === r.run && (!r.project || v.projectId === r.project) && v.candidate && v.candidate === r.commit);
}
