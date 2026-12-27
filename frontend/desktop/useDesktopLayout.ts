import { useEffect, useState } from 'react';
import { type HistoryTarget } from './SessionHistory';
import { type Pane } from './Engineer';

export function useDesktopLayout() {
  const [historyTarget, setHistoryTarget] = useState<HistoryTarget>();
  const [surface, setSurface] = useState<'chat' | 'studio'>('chat');
  const [openSpaceFirst, setOpenSpaceFirst] = useState(false);
  useEffect(() => {
    if (surface === 'chat') setOpenSpaceFirst(false);
  }, [surface]);
  const [left, setLeft] = useState(true);
  const [right, setRight] = useState(false);
  const [wide, setWide] = useState(false);
  const [panelWidth, setPanelWidth] = useState<number>();
  const [pane, setPane] = useState<Pane>('files');
  const [focus, setFocus] = useState('');
  const [openFilePath, setOpenFilePath] = useState('');
  const [palette, setPalette] = useState(false);
  const [materials, setMaterials] = useState(false);
  const [publication, setPublication] = useState<string>();

  const showPane = (p: Pane, stage = '') => {
    setPane(p);
    setRight(true);
    setFocus(stage);
  };
  const closePane = () => {
    setWide(false);
    setRight(false);
  };

  function sidebar() {
    const hiddenByPanel = right && window.matchMedia('(max-width: 980px)').matches;
    if (hiddenByPanel) closePane();
    setLeft(hiddenByPanel || !left);
  }

  const inspectFile = (path: string) => {
    setOpenFilePath(path);
    showPane('files');
  };

  const showMaterials = (id: string) => {
    setPublication(id);
    setMaterials(true);
  };

  return {
    surface,
    setSurface,
    openSpaceFirst,
    setOpenSpaceFirst,
    historyTarget,
    setHistoryTarget,
    left,
    right,
    wide,
    setWide,
    panelWidth,
    setPanelWidth,
    pane,
    focus,
    setFocus,
    openFilePath,
    setOpenFilePath,
    palette,
    setPalette,
    materials,
    setMaterials,
    publication,
    setPublication,
    showPane,
    closePane,
    sidebar,
    inspectFile,
    showMaterials,
  };
}

export type DesktopLayout = ReturnType<typeof useDesktopLayout>;

export function useDesktopShortcuts(
  layout: DesktopLayout,
  blocked: boolean,
  newSession: () => void,
  input: React.RefObject<HTMLTextAreaElement | null>,
) {
  const { surface, setSurface, sidebar, setPalette, closePane } = layout;
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (
        blocked ||
        e.isComposing ||
        document.querySelector('dialog[open]') ||
        (e.target instanceof Element && e.target.closest('.xterm'))
      )
        return;
      if (e.ctrlKey && e.key === 'b' && surface === 'chat') {
        e.preventDefault();
        sidebar();
      }
      if (e.ctrlKey && e.key === 'k' && surface === 'chat') {
        e.preventDefault();
        setPalette(true);
      }
      if (e.ctrlKey && e.key === 'n') {
        e.preventDefault();
        setSurface('chat');
        newSession();
      }
      if (e.ctrlKey && e.key === 'l' && surface === 'chat') {
        e.preventDefault();
        input.current?.focus();
      }
      if (e.key === 'Escape' && !document.querySelector('.deskPopover')) closePane();
    };
    window.addEventListener('keydown', keys);
    return () => window.removeEventListener('keydown', keys);
  });
}
