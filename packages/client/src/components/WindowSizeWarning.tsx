import React from 'react';
import {
  layoutScale, type CanvasDims, type CanvasLayout, type ViewportSize,
} from './canvasViewport.js';

interface WindowSizeWarningProps {
  size: ViewportSize;
  /** 当前自动选中的画布尺寸（横版 1280×720 / 竖版 720×702）。 */
  canvas: CanvasDims;
  orientation: CanvasLayout;
  /** 仅设置阶段显示；进入牌局后加隐藏类淡出（保持挂载以播放过渡）。 */
  visible: boolean;
}

const WindowSizeWarning: React.FC<WindowSizeWarningProps> = ({
  size, canvas, orientation, visible,
}) => {
  // 竖版只按宽度缩放，高度不足是正常的纵向滚动，不在此提示
  const tooSmall = orientation === 'portrait'
    ? size.w < canvas.w
    : size.w < canvas.w || size.h < canvas.h;
  const show = visible && tooSmall;
  const pct = Math.round(layoutScale(orientation, size.w, size.h) * 100);
  const label = orientation === 'portrait' ? '竖版' : '横版';

  return (
    <div
      className={`window-warning${show ? '' : ' window-warning-hidden'}`}
      data-testid="window-warning"
      aria-hidden={!show}
    >
      {orientation === 'portrait'
        ? `⚠️ 窗口宽 ${size.w} 小于竖版画布宽 ${canvas.w}：已按宽度缩小到 ${pct}%（高度不足可上下滑动）`
        : `⚠️ 窗口 ${size.w}×${size.h} 小于${label}画布 ${canvas.w}×${canvas.h}：页面已自动缩小到 ${pct}%，建议放大窗口获得最佳体验`}
    </div>
  );
};

export default WindowSizeWarning;
