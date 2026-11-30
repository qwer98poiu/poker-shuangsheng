import { useEffect, useState } from 'react';
import type { RefObject } from 'react';

/** 画布固定尺寸：所有组件必须在此范围内，超出即用户无法点击。 */
export const CANVAS_W = 1280;
export const CANVAS_H = 720;

/** 自动缩小的下限：更小的窗口不再缩，改为滚动/拖拽查看画布任意部分。 */
export const MIN_SCALE = 0.5;

/**
 * 视口小于画布时等比缩小（取宽高比中较小的一边），封底 MIN_SCALE；
 * 视口 ≥ 画布时保持 1（只缩不放）。
 */
export function computeCanvasScale(vw: number, vh: number): number {
  return Math.max(MIN_SCALE, Math.min(1, vw / CANVAS_W, vh / CANVAS_H));
}

export interface ViewportSize {
  w: number;
  h: number;
}

/** 视口尺寸（innerWidth/innerHeight），resize 时更新。 */
export function useViewportSize(): ViewportSize {
  const [size, setSize] = useState<ViewportSize>(() => ({ w: window.innerWidth, h: window.innerHeight }));
  useEffect(() => {
    const onResize = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return size;
}

/**
 * 起手落在这些元素上不拖拽平移，保留其原有的点击/拖选行为。
 * 手牌容器整体排除：其 mousedown 会启动框选，平移会与之互相干扰。
 */
const PAN_BLOCKED = [
  'button', 'input', 'select', 'textarea', 'a', 'summary', 'label',
  '.card', '.hand-card-wrapper', '.player-hand-container',
  '.review-overlay', '.bottom-view', '.debug-menu',
].join(', ');

/**
 * 画布溢出视口（0.5× 封底后）时，左键拖动空白处平移：滚动位置跟随指针位移。
 * 内容未溢出时不接管；滚动条/滚轮走原生滚动。
 */
export function useCanvasPan(ref: RefObject<HTMLDivElement>): void {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let pan: { x: number; y: number; left: number; top: number } | null = null;

    const onMouseDown = (e: MouseEvent) => {
      if (e.button !== 0 || pan) return;
      const overflows = el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight;
      if (!overflows) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest(PAN_BLOCKED)) return;
      pan = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop };
      document.body.classList.add('canvas-panning');
      e.preventDefault(); // 阻止拖动时选中文本
    };
    const onMouseMove = (e: MouseEvent) => {
      if (!pan) return;
      el.scrollLeft = pan.left - (e.clientX - pan.x);
      el.scrollTop = pan.top - (e.clientY - pan.y);
    };
    const onMouseUp = () => {
      if (!pan) return;
      pan = null;
      document.body.classList.remove('canvas-panning');
    };

    el.addEventListener('mousedown', onMouseDown);
    // move/up 绑在 document：指针移出视口也继续平移
    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onMouseUp);
    return () => {
      el.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', onMouseUp);
      document.body.classList.remove('canvas-panning');
    };
  }, [ref]);
}
