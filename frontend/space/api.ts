import { useCallback, useEffect, useRef, useState } from 'react';
import { requestJson } from '../shared/http';
import type { Catalog, Detail, Pair, Project, Version, Work } from './types';

export function endpoint(pair: Pair, action = '') {
  return '/api/space/' + encodeURIComponent(pair.projectId) + '/' + encodeURIComponent(pair.id) + action;
}
export const keyOf = (v: Pair) => v.projectId + '/' + v.id;
export const imageUrl = (v: Pair, sha: string) => endpoint(v, '/image?sha=' + encodeURIComponent(sha));
export const read = <T,>(url: string, signal?: AbortSignal) =>
  requestJson<T>(url, { cache: 'no-store', signal, timeoutMs: 30000 });
export const post = <T,>(url: string, body: unknown) => requestJson<T>(url, { method: 'POST', body });
export const why = (error: unknown) => error instanceof Error ? error.message : '无法完成此操作';
export const running = (status?: string) => ['queued', 'running', 'starting', 'verifying', 'stop_requested'].includes(status || '');
export const pending = (status?: string) => ['awaiting_prd_approval', 'awaiting_human', 'awaiting_review', 'awaiting_spec'].includes(status || '');
export const resumable = (status?: string) => ['paused', 'interrupted_recoverable'].includes(status || '');

export function groupProjects(projects: Project[]): Work[] {
  const groups = new Map<string, Project[]>();
  for (const p of projects) {
    const key = (p.archived ? 'archive:' : 'active:') + p.group;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(p);
  }
  return [...groups.entries()].map(([group, members]) => {
    const versions = members.flatMap(p => p.versions).sort((a, b) => b.created.localeCompare(a.created));
    const current = versions.find(v => running(v.status) || pending(v.status)) ?? versions[0] as Version | undefined;
    const archived = members.every(p => p.archived);
    const state = archived ? 'archived' : current?.delivered ? 'completed' : !current || running(current.status) || pending(current.status) ? 'active' : 'unfinished';
    const stacks = [...new Set(members.flatMap(p => p.versions.length ? p.versions.map(v => v.stack) : [p.stack]).filter(Boolean))];
    const sharedTitle = versions.map(v => v.title.match(/《([^》]+)》/u)?.[1]).filter(Boolean);
    const title = sharedTitle.length && new Set(sharedTitle).size === 1 ? sharedTitle[0] : '';
    const name = members.find(p => p.title)?.title || title || members[0].name;
    return { group, name, members, versions, current, archived, state, stacks,
      pinned: members.some(p => p.pinned), updated: members[0].updated };
  }).sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updated.localeCompare(a.updated));
}

type Reply<T> = { key: string; value?: T; error?: string };
export function useResource<T>(url: string, revision = 0, interval = 0) {
  const [record, setRecord] = useState<Reply<T>>({ key: '' });
  const pendingRequest = useRef<(() => void) | undefined>(undefined);
  const reload = useCallback(() => pendingRequest.current?.(), []);
  useEffect(() => {
    if (!url) return;
    let stopped = false;
    let timer: number | undefined;
    const controller = new AbortController();
    let fetching = false;
    let repeat = false;
    const get = async () => {
      if (stopped) return;
      if (fetching) { repeat = true; return; }
      window.clearTimeout(timer);
      fetching = true;
      try {
        const value = await read<T>(url, controller.signal);
        if (!stopped) setRecord({ key: url, value });
      } catch (e) {
        if (!stopped) setRecord(prev => ({ key: url, value: prev.key === url ? prev.value : undefined, error: why(e) }));
      } finally {
        fetching = false;
        if (!stopped && (repeat || interval > 0)) timer = window.setTimeout(get, repeat ? 30 : interval);
        repeat = false;
      }
    };
    pendingRequest.current = get;
    void get();
    return () => { pendingRequest.current = undefined; stopped = true; controller.abort(); window.clearTimeout(timer); };
  }, [url, revision, interval]);
  return { data: url && record.key === url ? record.value : undefined,
    error: url && record.key === url ? record.error : undefined, reload };
}

export function useSpaceData(pair: Pair | null, refresh: number, monitoring = false) {
  const catalog = useResource<Catalog>('/api/space', refresh, monitoring ? 4500 : 15000);
  const entry = catalog.data?.projects.find(p => p.id === pair?.projectId)?.versions.find(v => v.id === pair?.id);
  const live = running(entry?.status);
  const url = pair ? endpoint(pair) : '';
  const detail = useResource<Detail>(url, refresh, live ? 6000 : 0);
  const pid = pair?.projectId;
  const rid = pair?.id;
  const ledgerVersion = entry ? [catalog.data?.revision, entry.updated, entry.autoCheck, entry.status].join('|') : '';
  const previous = useRef({ url, value: ledgerVersion });
  useEffect(() => {
    if (previous.current.url === url && previous.current.value !== ledgerVersion) detail.reload();
    previous.current = { url, value: ledgerVersion };
  }, [url, ledgerVersion, detail.reload]);
  const [connected, setConnected] = useState('');
  const { reload } = detail;
  useEffect(() => {
    if (!pid || !rid || !live || !window.EventSource) return;
    const stream = new EventSource('/api/projects/' + encodeURIComponent(pid) + '/runs/' +
      encodeURIComponent(rid) + '/events?sinceSeq=latest');
    let timer: number | undefined;
    const schedule = () => {
      if (timer == null) timer = window.setTimeout(() => { timer = undefined; reload(); }, 850);
    };
    stream.onopen = () => setConnected(url);
    stream.onerror = () => setConnected('');
    for (const name of ['run.status', 'node.status', 'node.log', 'node.artifact', 'checkpoint.created']) {
      stream.addEventListener(name, schedule);
    }
    return () => { stream.close(); setConnected(''); window.clearTimeout(timer); };
  }, [live, url, pid, rid, reload]);
  return { catalog, detail, connected: live && connected === url };
}
