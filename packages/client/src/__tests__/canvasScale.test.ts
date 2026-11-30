import { describe, it, expect } from 'vitest';
import { CANVAS_W, CANVAS_H, MIN_SCALE, computeCanvasScale } from '../components/canvasViewport.js';

describe('computeCanvasScale — 画布等比缩放', () => {
  it('原生尺寸及更大窗口保持 1（只缩不放）', () => {
    expect(computeCanvasScale(1280, 720)).toBe(1);
    expect(computeCanvasScale(1920, 1080)).toBe(1);
    expect(computeCanvasScale(2560, 1440)).toBe(1);
  });

  it('取宽高比中较小的一边等比缩小', () => {
    expect(computeCanvasScale(960, 540)).toBe(0.75);     // 宽高同比例
    expect(computeCanvasScale(1000, 700)).toBe(0.78125); // 宽是约束
    expect(computeCanvasScale(2000, 540)).toBe(0.75);    // 高是约束
  });

  it('低于下限封底 0.5（640×360），更小的窗口不再缩', () => {
    expect(computeCanvasScale(640, 360)).toBe(MIN_SCALE);
    expect(computeCanvasScale(600, 400)).toBe(MIN_SCALE);
    expect(computeCanvasScale(400, 300)).toBe(MIN_SCALE);
    expect(computeCanvasScale(0, 0)).toBe(MIN_SCALE);
  });

  it('画布常量与缩放下限自洽', () => {
    expect(CANVAS_W).toBe(1280);
    expect(CANVAS_H).toBe(720);
    expect(MIN_SCALE).toBe(0.5);
  });
});
