import React from 'react';
import { CANVAS_W, CANVAS_H, computeCanvasScale, type ViewportSize } from './canvasViewport.js';

interface WindowSizeWarningProps {
  size: ViewportSize;
  /** 仅设置阶段显示；进入牌局后加隐藏类淡出（保持挂载以播放过渡）。 */
  visible: boolean;
}

const WindowSizeWarning: React.FC<WindowSizeWarningProps> = ({ size, visible }) => {
  const tooSmall = size.w < CANVAS_W || size.h < CANVAS_H;
  const show = visible && tooSmall;
  const pct = Math.round(computeCanvasScale(size.w, size.h) * 100);

  return (
    <div
      className={`window-warning${show ? '' : ' window-warning-hidden'}`}
      data-testid="window-warning"
      aria-hidden={!show}
    >
      ⚠️ 窗口 {size.w}×{size.h} 小于 {CANVAS_W}×{CANVAS_H}：页面已自动缩小到 {pct}%，建议放大窗口获得最佳体验
    </div>
  );
};

export default WindowSizeWarning;
