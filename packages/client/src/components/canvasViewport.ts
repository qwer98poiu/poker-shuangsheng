import { useEffect, useState } from 'react';
import type { RefObject } from 'react';

/**
 * 横版画布固定尺寸：所有组件必须在此范围内，超出即用户无法点击。
 * 横向 1080 已容下内容区全部组件（座位卡 140×2 + 桌布 680 + 间距/内边距 60
 * = 1020，两侧各余 30）；核心区（桌布外框 680 + 玩家1手牌）尺寸不变，
 * 画布在更宽的窗口里整块居中。
 */
export const CANVAS_W = 1080;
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
 * 高度只是设计基准，渲染时按窗口铺满（见 renderScale），不够高靠纵向滚动。
 */
export const PORTRAIT_CANVAS: CanvasDims = { w: 720, h: 786 };

/**
 * 竖版核心区高度（桌布 + 玩家1手牌，两版同尺寸、底部对齐）：
 * 786 减去顶部信息带 124。朝向选择要求它在竖版缩放下能一屏放下，
 * 否则竖版首屏看不到完整核心区。
 */
export const PORTRAIT_CORE_H = PORTRAIT_CANVAS.h - 124;

export type CanvasLayout = 'landscape' | 'portrait';

export const LAYOUT_CANVAS: Record<CanvasLayout, CanvasDims> = {
  landscape: LANDSCAPE_CANVAS,
  portrait: PORTRAIT_CANVAS,
};

/** 自动缩小的下限：更小的窗口不再缩，改为滚动/拖拽查看画布任意部分。 */
export const MIN_SCALE = 0.5;

/** 朝向判据的显著优势门槛（5%）：核心区比例需超过另一侧 5% 才算更大；5% 以内按窗口形状。 */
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
 * 指定朝向的名义缩放（朝向判据用，也是放大前的现状比例）：
 * - 竖版只按窗口宽度（高度不参与；不够高时画布纵向溢出、靠滚动查看）；
 * - 横版沿用宽高取小的等比缩放（0.5× 封底、只缩不放）。
 * 实际渲染用 renderScale（窗口够大时会放大）。
 */
export function layoutScale(layout: CanvasLayout, vw: number, vh: number): number {
  return layout === 'portrait'
    ? Math.max(MIN_SCALE, Math.min(1, vw / PORTRAIT_CANVAS.w))
    : computeCanvasScale(vw, vh, LANDSCAPE_CANVAS);
}

/**
 * 实际渲染缩放：取名义比例（layoutScale，≤1×）与整幅画布铺满比例的较大者。
 * - 窗口够大 → 整块放大，铺满可用空间；
 * - 整幅放不下 → 保持名义比例，不因想放大而缩小。
 * 竖版放大要求整幅画布（含顶部信息带）放得下，因此放大不会让核心区之上的
 * 信息带露出变少；高度不足 786 的窗口不放大（与改前一致，信息带靠滚动）。
 * 朝向判据仍用 layoutScale，不受本函数影响。
 */
export function renderScale(layout: CanvasLayout, vw: number, vh: number): number {
  return Math.max(
    MIN_SCALE,
    layoutScale(layout, vw, vh),
    rawFitScale(vw, vh, LAYOUT_CANVAS[layout]),
  );
}

/**
 * 自动选择横/竖版画布：比“核心区（桌布 + 玩家1手牌）能显示多大”。
 * 两版核心区同尺寸；竖版只按窗口宽度缩放、核心区贴画布底部，顶部信息带
 * 允许滚出，所以竖版的核心区比例总是 ≥ 横版。判据实际是：竖版核心区
 * （PORTRAIT_CORE_H × scale）能一屏放下，且比横版大 LAYOUT_SWITCH_MARGIN
 * 以上 → 竖版；放不下 → 横版；其余（1:1 平局或 5% 以内）按窗口形状
 * （更高选竖版，正方形回落横版）。结果只取决于窗口尺寸，与之前的朝向无关。
 */
export function chooseLayout(vw: number, vh: number): CanvasLayout {
  const landscapeScale = layoutScale('landscape', vw, vh);
  const portraitScale = layoutScale('portrait', vw, vh);
  // 竖版核心区一屏放不下（顶部信息带不参与）→ 横版
  if (PORTRAIT_CORE_H * portraitScale > vh) return 'landscape';
  if (portraitScale > landscapeScale * (1 + LAYOUT_SWITCH_MARGIN)) return 'portrait';
  if (landscapeScale > portraitScale * (1 + LAYOUT_SWITCH_MARGIN)) return 'landscape';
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
