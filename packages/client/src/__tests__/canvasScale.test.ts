import { describe, it, expect } from 'vitest';
import {
  CANVAS_W, CANVAS_H, MIN_SCALE, PORTRAIT_CANVAS, LAYOUT_CANVAS,
  chooseLayout, computeCanvasScale, layoutScale, rawFitScale,
} from '../components/canvasViewport.js';

describe('computeCanvasScale — 横版画布等比缩放', () => {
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
    expect(LAYOUT_CANVAS.landscape).toEqual({ w: 1280, h: 720 });
    expect(LAYOUT_CANVAS.portrait).toEqual({ w: 720, h: 786 });
  });
});

describe('layoutScale — 竖版只按窗口宽度缩放', () => {
  it('高度不参与：窗口再矮也不缩，宽度决定比例', () => {
    expect(layoutScale('portrait', 720, 1280)).toBe(1);
    expect(layoutScale('portrait', 720, 100)).toBe(1);
    expect(layoutScale('portrait', 1440, 300)).toBe(1); // 只缩不放
  });

  it('宽度不足时等比缩小，封底 0.5', () => {
    expect(layoutScale('portrait', 360, 1000)).toBe(0.5);
    expect(layoutScale('portrait', 300, 1000)).toBe(MIN_SCALE);
    expect(layoutScale('portrait', 540, 1000)).toBe(0.75);
  });

  it('横版仍是宽高取小', () => {
    expect(layoutScale('landscape', 960, 540)).toBe(0.75);
    expect(layoutScale('landscape', 2000, 540)).toBe(0.75);
    expect(layoutScale('landscape', 1280, 720)).toBe(1);
  });
});

describe('rawFitScale — 原始缩放比例（不封顶/不封底）', () => {
  it('两套画布各自取宽高比的较小边', () => {
    expect(rawFitScale(1400, 2000, LAYOUT_CANVAS.portrait)).toBeCloseTo(1400 / 720);
    expect(rawFitScale(1400, 2000, LAYOUT_CANVAS.landscape)).toBeCloseTo(1400 / 1280);
  });
});

describe('chooseLayout — 按窗口形状自动选择横/竖版', () => {
  it('更高 → 竖版，更宽 → 横版，正方形回落横版', () => {
    expect(chooseLayout(1280, 720, null)).toBe('landscape');
    expect(chooseLayout(1920, 1080, null)).toBe('landscape');
    expect(chooseLayout(1024, 768, null)).toBe('landscape');
    expect(chooseLayout(2000, 1400, null)).toBe('landscape');
    expect(chooseLayout(720, 1280, null)).toBe('portrait');
    expect(chooseLayout(390, 844, null)).toBe('portrait');
    expect(chooseLayout(900, 1200, null)).toBe('portrait');
    expect(chooseLayout(1400, 2000, null)).toBe('portrait');
    expect(chooseLayout(1000, 1000, null)).toBe('landscape');
  });

  it('滞回：高/宽需超过另一侧 5% 才切换', () => {
    // 1000×1040：高 +4% → 保持横版；1000×1055：高 +5.5% → 切竖版
    expect(chooseLayout(1000, 1040, 'landscape')).toBe('landscape');
    expect(chooseLayout(1000, 1055, 'landscape')).toBe('portrait');
    // 1040×1000：宽 +4% → 保持竖版；1080×1000：宽 +8% → 切横版
    expect(chooseLayout(1040, 1000, 'portrait')).toBe('portrait');
    expect(chooseLayout(1080, 1000, 'portrait')).toBe('landscape');
  });

  it('正方形窗口保持当前朝向', () => {
    expect(chooseLayout(1000, 1000, 'portrait')).toBe('portrait');
    expect(chooseLayout(1000, 1000, 'landscape')).toBe('landscape');
  });
});

describe('PORTRAIT_CANVAS — 竖版设计尺寸', () => {
  it('宽度 720（18 张一行），高度 786（信息带 + 3 行分牌预留，可超过横版 720）', () => {
    expect(PORTRAIT_CANVAS.w).toBe(720);
    expect(PORTRAIT_CANVAS.h).toBe(786);
  });
});
