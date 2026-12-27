import type { Pair, Panel, Section } from './types';

const params = ['space', 'spaceProject', 'spaceRun', 'spaceTab'] as const;
const validId = /^[a-zA-Z0-9_-]{1,100}$/u;

function page() {
  if (typeof window === 'undefined' || window.location.pathname === '/desktop.html') return null;
  return new URL(window.location.href);
}

export function opensSpace() {
  return Boolean(page()?.searchParams.has('space'));
}

export function readSpaceLocation(sections: Section[], tabs: Panel[]) {
  const q = page()?.searchParams;
  const section = sections.find(s => s === q?.get('space')) ?? 'works';
  const projectId = q?.get('spaceProject') || '';
  const id = q?.get('spaceRun') || '';
  const pair = validId.test(projectId) && validId.test(id) ? { projectId, id } : null;
  const panel = tabs.find(tab => tab === q?.get('spaceTab')) ?? 'overview';
  return { section, pair, panel };
}

// The main studio owns ?project. Keep the selected result separate from its active run.
// Only routing keys belong in a bookmark. Do not persist unsaved content in the URL.
export function writeSpaceLocation(section?: Section, pair?: Pair | null, tab?: Panel) {
  const url = page();
  if (!url) return;
  for (const key of params) url.searchParams.delete(key);
  if (section) url.searchParams.set('space', section);
  if (section && pair && tab && validId.test(pair.projectId) && validId.test(pair.id)) {
    url.searchParams.set('spaceProject', pair.projectId);
    url.searchParams.set('spaceRun', pair.id);
    url.searchParams.set('spaceTab', tab);
  }
  if (url.href !== window.location.href) window.history.replaceState(window.history.state, '', url);
}
