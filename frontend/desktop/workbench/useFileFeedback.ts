import { useEffect, useState } from 'react';
import { useRunContext } from '../../studio/RunContext';
import { studioApi } from '../../studio/api';
import type { MicroIterateScopeResponse } from '../../studio/types';
import { reason } from '../bridge';
import type { OpenedFile } from './assets';
import type { DesignSelectionPayload } from './HtmlPreviewFrame';

export interface FileLineComment {
  id: string;
  path: string;
  startLine: number;
  endLine: number;
  snippet: string;
  comment: string;
}

export function useFileFeedback(
  file: OpenedFile | undefined,
  version: number,
  setPreviewError: (value: string) => void,
  onComposeFeedback?: (formattedPrompt: string) => void,
) {
  const { project, currentRun: run } = useRunContext();
  const [lineComments, setLineComments] = useState<FileLineComment[]>([]);
  const [scopePreview, setScopePreview] = useState<MicroIterateScopeResponse | null>(null);
  const [scopeBusy, setScopeBusy] = useState(false);
  const [designMode, setDesignMode] = useState(false);
  const [selectedEl, setSelectedEl] = useState<DesignSelectionPayload | null>(null);
  const [designNote, setDesignNote] = useState('');

  useEffect(() => {
    setSelectedEl(null);
    setDesignNote('');
  }, [file?.path, version]);

  const sendDesignSelection = () => {
    if (!selectedEl || !onComposeFeedback) return;
    const styleLines = Object.entries(selectedEl.styles)
      .filter(([, v]) => v && v !== 'none' && v !== 'normal' && v !== '0px')
      .slice(0, 8)
      .map(([k, v]) => `${k}: ${v}`)
      .join('; ');
    const parts = [
      `请针对预览页面 \`${file?.path || selectedEl.sanitizedUrl}\` 中的选中元素做局部界面微调：`,
      `- 选择器：\`${selectedEl.selector || selectedEl.tagName}\``,
      selectedEl.text ? `- 文本内容：${selectedEl.text}` : '',
      styleLines ? `- 当前样式：\`${styleLines}\`` : '',
      selectedEl.outerHtml ? `- HTML 片段：\`${selectedEl.outerHtml.slice(0, 500)}\`` : '',
      `- 修改要求：${designNote.trim() || '请优化此元素的布局、配色与视觉层次'}`,
    ].filter(Boolean);
    onComposeFeedback(parts.join('\n'));
    setDesignMode(false);
    setSelectedEl(null);
    setDesignNote('');
  };

  const handleDispatchLineComments = async (withScope: boolean) => {
    if (!lineComments.length || !onComposeFeedback) return;
    let scopeHeader = '';
    if (withScope && project && run) {
      setScopeBusy(true);
      setPreviewError('');
      try {
        const res = await studioApi.proposeMicroIterateScope(project.id, run.id, {
          candidatePaths: [...new Set(lineComments.map((c) => c.path))],
          annotations: lineComments.map((c) => ({
            path: c.path,
            line: c.startLine,
            endLine: c.endLine,
            comment: c.comment,
          })),
        });
        setScopePreview(res);
        const paths = Array.isArray(res.allowedPaths)
          ? res.allowedPaths
          : (Array.isArray(res.allowedWritePaths) ? res.allowedWritePaths : []);
        scopeHeader = `[micro-iterate-draft scopeId=${res.confirmedScopeId} allowedPaths=${paths.join(', ')}]\n`;
      } catch (e) {
        setPreviewError('微调作用域预检失败（已改用普通反馈格式）：' + reason(e));
      } finally {
        setScopeBusy(false);
      }
    }
    const lines = [
      `${scopeHeader}请针对以下 ${lineComments.length} 处源码行级评论进行定向微调：`,
      '',
      ...lineComments.flatMap((c, i) =>
        [
          `${i + 1}. \`${c.path}\`:L${c.startLine}${c.endLine > c.startLine ? `-L${c.endLine}` : ''}`,
          c.snippet ? `   代码参考：\`${c.snippet.split('\n')[0].trim().slice(0, 140)}\`` : '',
          `   修改意见：${c.comment}`,
        ].filter(Boolean),
      ),
    ];
    onComposeFeedback(lines.join('\n'));
    setLineComments([]);
  };

  return {
    lineComments,
    setLineComments,
    scopePreview,
    scopeBusy,
    designMode,
    setDesignMode,
    selectedEl,
    setSelectedEl,
    designNote,
    setDesignNote,
    sendDesignSelection,
    handleDispatchLineComments,
    onComposeFeedback,
  };
}

export type FileFeedback = ReturnType<typeof useFileFeedback>;
