import { describe, it, expect } from 'vitest';
import {
  CANVAS_W, CANVAS_H, MIN_SCALE, PORTRAIT_CANVAS, PORTRAIT_CORE_H, LAYOUT_CANVAS,
  chooseLayout, computeCanvasScale, layoutScale, rawFitScale, renderScale,
  type CanvasLayout,
} from '../components/canvasViewport.js';

describe('computeCanvasScale — 横版画布等比缩放', () => {
  it('原生尺寸及更大窗口保持 1（只缩不放）', () => {
    expect(computeCanvasScale(1080, 720)).toBe(1); // 画布原生尺寸
    expect(computeCanvasScale(1280, 720)).toBe(1); // 更宽的窗口
    expect(computeCanvasScale(1920, 1080)).toBe(1);
    expect(computeCanvasScale(2560, 1440)).toBe(1);
  });

  it('取宽高比中较小的一边等比缩小', () => {
    expect(computeCanvasScale(960, 540)).toBe(0.75);     // 宽高同比例
    expect(computeCanvasScale(1000, 700)).toBe(1000 / 1080); // 宽是约束
    expect(computeCanvasScale(2000, 540)).toBe(0.75);    // 高是约束
  });

  it('低于下限封底 0.5（540×360），更小的窗口不再缩', () => {
    expect(computeCanvasScale(540, 360)).toBe(MIN_SCALE);
    expect(computeCanvasScale(500, 400)).toBe(MIN_SCALE);
    expect(computeCanvasScale(400, 300)).toBe(MIN_SCALE);
    expect(computeCanvasScale(0, 0)).toBe(MIN_SCALE);
  });

  it('画布常量与缩放下限自洽', () => {
    expect(CANVAS_W).toBe(1080);
    expect(CANVAS_H).toBe(720);
    expect(MIN_SCALE).toBe(0.5);
    expect(LAYOUT_CANVAS.landscape).toEqual({ w: 1080, h: 720 });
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

describe('renderScale — 窗口够大时整块放大', () => {
  it('横版按整幅铺满放大，宽或高恰好的窗口不放大', () => {
    expect(renderScale('landscape', 1280, 720)).toBe(1); // 高恰好用满
    expect(renderScale('landscape', 1620, 1080)).toBe(1.5);
    expect(renderScale('landscape', 2560, 1440)).toBe(2);
    expect(renderScale('landscape', 960, 540)).toBe(0.75); // 小窗口仍缩
  });

  it('竖版只有整幅画布放得下才放大；放不下时保持现状', () => {
    expect(renderScale('portrait', 1000, 1200)).toBe(1000 / 720); // 整幅 1000×1092
    expect(renderScale('portrait', 900, 900)).toBe(900 / 786);   // 高度是约束
    expect(renderScale('portrait', 720, 1280)).toBe(1);          // 宽恰好用满
    expect(renderScale('portrait', 1024, 768)).toBe(1);          // 整幅高 786 > 768
    expect(renderScale('portrait', 1000, 700)).toBe(1);
  });

  it('不小于名义比例；放大后整幅画布仍放得下', () => {
    const cases: [CanvasLayout, number, number][] = [
      ['landscape', 1620, 1080], ['landscape', 2560, 1440], ['landscape', 1280, 720],
      ['portrait', 1000, 1200], ['portrait', 900, 900], ['portrait', 1024, 768],
    ];
    for (const [layout, vw, vh] of cases) {
      const s = renderScale(layout, vw, vh);
      expect(s).toBeGreaterThanOrEqual(layoutScale(layout, vw, vh));
      if (s > 1) {
        const canvas = LAYOUT_CANVAS[layout];
        expect(canvas.w * s).toBeLessThanOrEqual(vw + 1e-6);
        expect(canvas.h * s).toBeLessThanOrEqual(vh + 1e-6);
      }
    }
  });
});

describe('rawFitScale — 原始缩放比例（不封顶/不封底）', () => {
  it('两套画布各自取宽高比的较小边', () => {
    expect(rawFitScale(1400, 2000, LAYOUT_CANVAS.portrait)).toBeCloseTo(1400 / 720);
    expect(rawFitScale(1400, 2000, LAYOUT_CANVAS.landscape)).toBeCloseTo(1400 / 1080);
  });
});

describe('chooseLayout — 按竖版核心区能否一屏放下选择横/竖版', () => {
  it('竖版核心区放得下且比横版大 → 竖版', () => {
    // 1024×768：竖版 1.0（核心 680×662）vs 横版 0.948（645×628）
    expect(chooseLayout(1024, 768)).toBe('portrait');
    expect(chooseLayout(1000, 800)).toBe('portrait');
    expect(chooseLayout(1000, 1000)).toBe('portrait');
    expect(chooseLayout(720, 720)).toBe('portrait');
    expect(chooseLayout(720, 1280)).toBe('portrait');
    expect(chooseLayout(390, 844)).toBe('portrait');
    // 超宽矮窗口不设额外防护：1280×680 竖版 1.0 vs 横版 0.944
    expect(chooseLayout(1280, 680)).toBe('portrait');
  });

  it('竖版核心区一屏放不下 → 横版（顶部信息带不参与）', () => {
    expect(chooseLayout(1024, 662)).toBe('portrait'); // 662 = 核心区高度
    expect(chooseLayout(1024, 661)).toBe('landscape');
    expect(chooseLayout(800, 600)).toBe('landscape');
    expect(chooseLayout(1280, 600)).toBe('landscape');
  });

  it('相差 5% 以内按窗口形状，结果与之前的朝向无关', () => {
    // 1280×700：竖版 1.0 vs 横版 0.972，差 2.9% → 带内，横向窗口选横版
    expect(chooseLayout(1280, 700)).toBe('landscape');
    // 1400×2000：两者 1:1，纵向窗口选竖版
    expect(chooseLayout(1400, 2000)).toBe('portrait');
    // 1440×900：两者 1:1，横向窗口选横版
    expect(chooseLayout(1440, 900)).toBe('landscape');
    // 同一分辨率往返缩放不改变结果：1280×800 横 → 900×800 竖 → 1280×800 仍横
    expect(chooseLayout(1280, 800)).toBe('landscape');
    expect(chooseLayout(900, 800)).toBe('portrait');
    expect(chooseLayout(1280, 800)).toBe('landscape');
  });

  it('5% 以内按窗口形状：更高竖版、正方形回落横版', () => {
    expect(chooseLayout(1400, 1400)).toBe('landscape'); // 两者 1:1，正方形
    expect(chooseLayout(1100, 800)).toBe('landscape'); // 两者 1:1，窗口更宽
    expect(chooseLayout(1280, 720)).toBe('landscape');
    expect(chooseLayout(1920, 1080)).toBe('landscape');
  });
});

describe('PORTRAIT_CANVAS — 竖版设计尺寸', () => {
  it('宽度 720（18 张一行），高度 786（信息带 + 3 行分牌预留，可超过横版 720）', () => {
    expect(PORTRAIT_CANVAS.w).toBe(720);
    expect(PORTRAIT_CANVAS.h).toBe(786);
    expect(PORTRAIT_CORE_H).toBe(662);
  });
});
