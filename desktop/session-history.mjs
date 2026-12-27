import path from 'node:path';
import {stat} from 'node:fs/promises';

import { existsSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

// An initial launch creates empty databases before the first session.
function hasHistory(home) {
  if (existsSync(path.join(home, 'desktop.json'))) return true;
  const dir = path.join(home, 'projects');
  if (!existsSync(dir)) return false;
  if (readdirSync(dir).some(file => /^[0-9a-f-]{36}\.json$/u.test(file))) return true;
  for (const name of ['hanser.sqlite', 'taskflow.sqlite']) {
    const file = path.join(dir, name);
    if (!existsSync(file)) continue;
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='projects'").get()
        && db.prepare('SELECT 1 FROM projects LIMIT 1').get()) return true;
    } finally { db.close(); }
  }
  return false;
}

export function desktopHome(appData, env) {
  const override = env.HANSER_DESKTOP_HOME || env.TASKFLOW_DESKTOP_HOME;
  if (override) return path.resolve(override);
  const current = path.join(appData, 'HANSER Desktop');
  const legacy = path.join(appData, 'Taskflow Desktop');
  if (!existsSync(legacy) || hasHistory(current)) return current;
  return hasHistory(legacy) ? legacy : current;
}


function folderKey(dir) {
  const value=path.resolve(dir);
  return process.platform==='win32' ? value.toLowerCase() : value;
}

export function rememberFolder(prefs,dir) {
  const full=path.resolve(dir);
  prefs.recentFolders=[full,...prefs.recentFolders.filter(item=>folderKey(item)!==folderKey(full))].slice(0,20);
}

export function initHistory(prefs) {
  prefs.folders ??= {};
  prefs.trashed ??= [];
  if(!Array.isArray(prefs.recentFolders)) {
    prefs.recentFolders=[];
    for(const dir of Object.values(prefs.folders)) if(typeof dir==='string' && path.isAbsolute(dir)) rememberFolder(prefs,dir);
    const selected=prefs.folders[prefs.selected || '_new'];
    if(selected) rememberFolder(prefs,selected);
  }
  return prefs;
}

export const historyOps=new Set(['trashSession','restoreSession','pick','detach','useRecent','forgetRecent']);

async function setFolder(prefs,id,op,p) {
  if(op==='detach') {
    delete prefs.folders[id];
    return;
  }
  if(op==='useRecent' && !prefs.recentFolders.includes(p.path)) throw Error('目录记录已移除，请重新选择。');
  if(!(await stat(p.path).catch(()=>null))?.isDirectory()) throw Error('目录已移动或无法访问，请重新选择。');
  prefs.folders[id]=p.path;
  rememberFolder(prefs,p.path);
}

export async function changeHistory(prefs,id,op,p={},running=async()=>false) {
  if(op==='forgetRecent') {
    prefs.recentFolders=prefs.recentFolders.filter(dir=>dir!==p.path);
    return;
  }
  if(op==='restoreSession') {
    prefs.trashed=prefs.trashed.filter(key=>key!==id);
    return;
  }
  if(await running(id)) throw Error('任务正在运行，请先暂停，再删除会话或更换目录。');
  if(op==='trashSession') {
    if(id==='_new') throw Error('当前没有可删除的会话。');
    prefs.trashed=[...new Set([id,...prefs.trashed])];
    prefs.pinned=(prefs.pinned || []).filter(key=>key!==id);
    if(prefs.selected===id) delete prefs.selected;
    return;
  }
  if(!['pick','detach','useRecent'].includes(op)) throw Error('不支持的目录操作');
  await setFolder(prefs,id,op,p);
}
