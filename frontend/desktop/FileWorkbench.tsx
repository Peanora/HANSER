import type { AgentTurn } from './assistant/session';
import { useWorkbenchFiles } from './workbench/useWorkbenchFiles';
import { useFileFeedback } from './workbench/useFileFeedback';
import { usePreview, LivePreview } from './workbench/LivePreview';
import { FileViewer } from './workbench/FileViewer';
import { FileExplorer } from './workbench/FileExplorer';
import './file-workbench-enhancements.css';

export type { OpenedFile } from './workbench/assets';
export type { FileLineComment } from './workbench/useFileFeedback';

export function FileWorkbench({
  dir,
  pick,
  turns = [],
  openFilePath,
  onClearOpenFile,
  onComposeFeedback,
}: {
  dir?: string;
  pick: () => void;
  turns?: AgentTurn[];
  openFilePath?: string;
  onClearOpenFile?: () => void;
  onComposeFeedback?: (formattedPrompt: string) => void;
}) {
  // Keep state mounted while switching between the explorer, files and the live preview.
  const files = useWorkbenchFiles(turns, dir, openFilePath, onClearOpenFile);
  const preview = usePreview(files);
  const { file, version } = files;
  const feedback = useFileFeedback(file, version, preview.setPreviewError, onComposeFeedback);

  if (!file) return <FileExplorer dir={dir} pick={pick} files={files} preview={preview} />;
  if (file.type === 'live-url' && file.url) {
    return <LivePreview file={file} files={files} preview={preview} />;
  }
  return <FileViewer file={file} files={files} preview={preview} feedback={feedback} />;
}
