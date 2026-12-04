import { useEffect, useState } from 'react';
import type { RefObject } from 'react';

/** 横版画布固定尺寸：所有组件必须在此范围内，超出即用户无法点击。 */
export const CANVAS_W = 1280;
export const CANVAS_H = 720;

export interface CanvasDims {
  w: number;
  h: number;
}

export const LANDSCAPE_CANVAS: CanvasDims = { w: CANVAS_W, h: CANVAS_H };

/**
 * 竖版设计尺寸：宽 720（一行 18 张手牌 = 682px，两侧留 ~19px）；
 * 高 = 786 = 顶部信息带 124（左上信息块：等级框 + 得分 + 预留 3 行分牌）
 *      + 核心区 662（中部 356：桌布块 306 居中，上下各 25；消息 24 + 操作 48
 *      + debug 30 + 手牌 204），核心区与横版同尺寸、底部对齐。
 * 高度只是设计基准，渲染时只按窗口宽度缩放（见 layoutScale），不够高靠纵向滚动。
 */
export const PORTRAIT_CANVAS: CanvasDims = { w: 720, h: 786 };

export type CanvasLayout = 'landscape' | 'portrait';

export const LAYOUT_CANVAS: Record<CanvasLayout, CanvasDims> = {
  landscape: LANDSCAPE_CANVAS,
  portrait: PORTRAIT_CANVAS,
};

/** 自动缩小的下限：更小的窗口不再缩，改为滚动/拖拽查看画布任意部分。 */
export const MIN_SCALE = 0.5;

/** 朝向切换的滞回带宽（5%）：窗口高/宽需超过另一侧 5% 才切换，避免相切点附近抖动。 */
export const LAYOUT_SWITCH_MARGIN = 0.05;

/** 等比缩放比例（未封顶/未封底）：仅用于横竖版比较。 */
export function rawFitScale(vw: number, vh: number, canvas: CanvasDims = LANDSCAPE_CANVAS): number {
  return Math.min(vw / canvas.w, vh / canvas.h);
}

/**
 * 视口小于画布时等比缩小（取宽高比中较小的一边），封底 MIN_SCALE；
 * 视口 ≥ 画布时保持 1（只缩不放）。
 */
export function computeCanvasScale(
  vw: number,
  vh: number,
  canvas: CanvasDims = LANDSCAPE_CANVAS,
): number {
  return Math.max(MIN_SCALE, Math.min(1, rawFitScale(vw, vh, canvas)));
}

/**
 * 指定朝向的渲染缩放：
 * - 竖版只按窗口宽度（高度不参与；不够高时画布纵向溢出、靠滚动查看）；
 * - 横版沿用宽高取小的等比缩放（0.5× 封底、只缩不放）。
 */
export function layoutScale(layout: CanvasLayout, vw: number, vh: number): number {
  return layout === 'portrait'
    ? Math.max(MIN_SCALE, Math.min(1, vw / PORTRAIT_CANVAS.w))
    : computeCanvasScale(vw, vh, LANDSCAPE_CANVAS);
}

/**
 * 自动选择横/竖版画布：按窗口形状——更高选竖版，更宽选横版；正方形回落横版。
 * 不用“缩放比例谁大”判据：竖版只按窗口宽度缩放、高度靠滚动，与横版的
 * 宽高取小比例不可比（比较会几乎恒选竖版）。已有朝向时加
 * LAYOUT_SWITCH_MARGIN 滞回，避免拖动窗口经过相切点时来回重排。
 */
export function chooseLayout(
  vw: number,
  vh: number,
  current: CanvasLayout | null,
): CanvasLayout {
  if (current === 'landscape') {
    return vh > vw * (1 + LAYOUT_SWITCH_MARGIN) ? 'portrait' : 'landscape';
  }
  if (current === 'portrait') {
    return vw > vh * (1 + LAYOUT_SWITCH_MARGIN) ? 'landscape' : 'portrait';
  }
  return vh > vw ? 'portrait' : 'landscape';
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
export function useCanvasPan(ref: RefObject<HTMLDivElement>, active = true): void {
  useEffect(() => {
    if (!active) return;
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
  }, [ref, active]);
}
