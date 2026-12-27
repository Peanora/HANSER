export type PlayerFrame = { width: number; height: number; logIssue?: 'resolution' | 'initialization' | null };

export function frameConcern(frame?: PlayerFrame | null) {
  return !!frame && (frame.width !== 1280 || frame.height !== 720 || frame.logIssue === 'initialization');
}

export function frameWarning(frame?: PlayerFrame | null) {
  if (!frame) return '';
  const size = '首帧尺寸 ' + frame.width + ' × ' + frame.height;
  if (frame.logIssue === 'initialization') return size + '。日志记录图形初始化失败，请查看原图并重新验证启动。';
  if (frame.logIssue === 'resolution') return frameConcern(frame)
    ? size + '，与请求的 1280 × 720 不同。启动日志记录了分辨率切换失败，请复核是否截到了错误窗口。'
    : '已留存 1280 × 720 窗口截图，启动日志也记录了分辨率切换失败。请复核独立程序的显示和交互。';
  return frameConcern(frame) ? size + ' 与启动参数 1280 × 720 不同。请核对是否为系统对话框或缩放后的画面。' : '';
}
