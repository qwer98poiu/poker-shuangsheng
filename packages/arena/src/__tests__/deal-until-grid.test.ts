import { describe, it, expect } from 'vitest';
import {
  buildUntilGrid, CANONICAL_GRID, CANONICAL_GRID_RATIOS, CANONICAL_GRID_ZC, DEAL_UNTIL_ALPHA,
  DEAL_UNTIL_ZC, affectedUntilD, choosePrimaryGrid, firstTargetDeals, globalUntilD,
  planUntilGrids,
} from '../deal-until-grid.js';
import { calibrateZ } from '../sequential.js';

describe('标准 16 点网格与 zc', () => {
  it('比例 0.5, 0.6, …, 2.0 共 16 点', () => {
    expect(CANONICAL_GRID).toEqual({ first: 0.5, last: 2.0, step: 0.1, count: 16 });
    expect(CANONICAL_GRID_RATIOS).toHaveLength(16);
    expect(CANONICAL_GRID_RATIOS[0]).toBe(0.5);
    expect(CANONICAL_GRID_RATIOS[15]).toBe(2.0);
    for (let i = 1; i < CANONICAL_GRID_RATIOS.length; i++) {
      expect(CANONICAL_GRID_RATIOS[i] - CANONICAL_GRID_RATIOS[i - 1]).toBeCloseTo(0.1, 12);
    }
  });

  it('zc 按标准 16 点网格一次校准（单侧 α=0.01，非近似），约 2.873', () => {
    const cal = calibrateZ(CANONICAL_GRID_RATIOS, DEAL_UNTIL_ALPHA);
    expect(cal.approximate).toBe(false);
    expect(CANONICAL_GRID_ZC).toBe(cal.zc);
    expect(CANONICAL_GRID_ZC).toBeCloseTo(2.8734, 3);
  });

  it('实际固定边界按数据依赖规则 H0 MC 校准（3.02）', () => {
    expect(DEAL_UNTIL_ZC).toBe(3.02);
    expect(DEAL_UNTIL_ZC).toBeGreaterThan(CANONICAL_GRID_ZC);
  });
});

describe('d 推算与取整', () => {
  it('全局 d 向上取整到 1000', () => {
    expect(globalUntilD(530, 470, 0, 1000, 8000)).toBe(3000);
    expect(globalUntilD(520, 480, 0, 1000, 8000)).toBe(6000);
  });

  it('全局所需超过 2×maxDeals 或 p̂ ≤ 0.5 → null', () => {
    expect(globalUntilD(510, 490, 0, 1000, 8000)).toBeNull();
    expect(globalUntilD(500, 500, 0, 1000, 8000)).toBeNull();
  });

  it('受影响 d 向上取整到 10 且下限 100', () => {
    expect(affectedUntilD(55, 45, 0, 100, 800)).toBe(920);
    expect(affectedUntilD(9, 1, 0, 10, 1000)).toBe(100);
    expect(affectedUntilD(500, 500, 0, 1000, 8000)).toBeNull();
  });

  it('受影响所需超过 2×maxAffected → null', () => {
    expect(affectedUntilD(9, 1, 0, 10, 4)).toBeNull();
  });
});

describe('网格构造与截断', () => {
  it('无截断时是标准 16 点', () => {
    expect(buildUntilGrid(1000, 0, 5000)).toEqual([
      500, 600, 700, 800, 900, 1000, 1100, 1200,
      1300, 1400, 1500, 1600, 1700, 1800, 1900, 2000,
    ]);
  });

  it('d=null → 空网格；d 不是 10 的整数倍报错', () => {
    expect(buildUntilGrid(null, 1000, 8000)).toEqual([]);
    expect(() => buildUntilGrid(1001, 0, 5000)).toThrow(/10 的整数倍/);
  });

  it('min 侧截断：丢弃小点并补边界为首个检查点', () => {
    const g = buildUntilGrid(4000, 3000, 8000);
    // P=2000,2400,2800 被丢弃；补 3000；3200..8000 保留 13 点
    expect(g[0]).toBe(3000);
    expect(g).toEqual([
      3000, 3200, 3600, 4000, 4400, 4800, 5200, 5600,
      6000, 6400, 6800, 7200, 7600, 8000,
    ]);
    expect(g).toHaveLength(14);
  });

  it('min 边界与格点重合时不重复补点', () => {
    const g = buildUntilGrid(2000, 1200, 5000);
    expect(g[0]).toBe(1200);
    expect(g.filter(p => p === 1200)).toHaveLength(1);
    expect(g).toHaveLength(15);
  });

  it('min 侧全部被丢弃 → 只剩边界单点', () => {
    expect(buildUntilGrid(100, 300, 1000)).toEqual([300]);
  });

  it('max 侧截断：丢弃大点并补上限为终点', () => {
    expect(buildUntilGrid(1000, 1000, 1500)).toEqual([1000, 1100, 1200, 1300, 1400, 1500]);
    const g = buildUntilGrid(1000, 1000, 1450);
    expect(g).toEqual([1000, 1100, 1200, 1300, 1400, 1450]);
  });

  it('max 侧全部被丢弃 → 空网格', () => {
    expect(buildUntilGrid(3000, 1000, 1400)).toEqual([]);
  });

  it('两侧同时截断，检查点 ≤16', () => {
    const g = buildUntilGrid(4000, 3000, 5000);
    expect(g).toEqual([3000, 3200, 3600, 4000, 4400, 4800, 5000]);
    expect(g.length).toBeLessThanOrEqual(16);
    expect(buildUntilGrid(1000, 0, 1e9)).toHaveLength(16);
  });
});

describe('主网格与进度换算', () => {
  const globalPlan = {
    d: 3000,
    checkpoints: [1500, 1800, 6000],
    endpoint: 6000,
  };

  it('无 probe → 全局为主', () => {
    expect(choosePrimaryGrid(globalPlan, null, 1000)).toBe('global');
  });

  it('终点换算总副数较小者为主；相等时受影响为主', () => {
    const smaller = {
      aPre: 500, rate: 0.5, maxAffected: 4000, dAff: 500,
      checkpoints: [500], endpoint: 1000, primary: false,
    };
    expect(choosePrimaryGrid(globalPlan, smaller, 1000)).toBe('probe');
    const equal = { ...smaller, endpoint: 3000 }; // 3000/0.5 = 6000 == global
    expect(choosePrimaryGrid(globalPlan, equal, 1000)).toBe('probe');
    const larger = { ...smaller, endpoint: 4000 }; // 8000 > 6000
    expect(choosePrimaryGrid(globalPlan, larger, 1000)).toBe('global');
  });

  it('probe 网格为空 → 全局为主；全局为空但 probe 非空 → probe 为主', () => {
    const emptyProbe = {
      aPre: 100, rate: 0.1, maxAffected: 800, dAff: null,
      checkpoints: [], endpoint: null, primary: false,
    };
    expect(choosePrimaryGrid(globalPlan, emptyProbe, 1000)).toBe('global');
    const emptyGlobal = { d: null, checkpoints: [], endpoint: null };
    const probe = {
      aPre: 500, rate: 0.5, maxAffected: 4000, dAff: 500,
      checkpoints: [500, 1000], endpoint: 1000, primary: false,
    };
    expect(choosePrimaryGrid(emptyGlobal, probe, 1000)).toBe('probe');
    expect(choosePrimaryGrid(emptyGlobal, emptyProbe, 1000)).toBe('global');
  });

  it('planUntilGrids：全场景与受影响双网格及主网格标记', () => {
    const plan = planUntilGrids({
      minDeals: 1000, maxDeals: 8000, zc: DEAL_UNTIL_ZC,
      global: { winsA: 530, winsB: 470, draws: 0, n: 1000 },
      probe: { aPre: 500, dealA: 300, dealB: 200, dealDraw: 0 },
    });
    expect(plan.global.d).toBe(3000);
    expect(plan.global.endpoint).toBe(6000);
    expect(plan.probe).not.toBeNull();
    expect(plan.probe!.rate).toBe(0.5);
    expect(plan.probe!.maxAffected).toBe(4000);
    expect(plan.probe!.dAff).toBe(500);
    expect(plan.probe!.checkpoints[0]).toBe(500);
    expect(plan.probe!.endpoint).toBe(1000);
    expect(plan.probe!.primary).toBe(true);
    expect(plan.primaryGrid).toBe('probe');
    expect(plan.primaryEndpointTotal).toBe(2000);
    expect(plan.primaryRequiredTotal).toBe(1000);
  });

  it('firstTargetDeals：向上取 100 并钳制在 [min, 主终点]', () => {
    const plan = planUntilGrids({
      minDeals: 1000, maxDeals: 8000, zc: DEAL_UNTIL_ZC,
      global: { winsA: 530, winsB: 470, draws: 0, n: 1000 },
      probe: null,
    });
    expect(firstTargetDeals(plan, 1000)).toBe(3000);
    const strong = planUntilGrids({
      minDeals: 1000, maxDeals: 8000, zc: DEAL_UNTIL_ZC,
      global: { winsA: 700, winsB: 300, draws: 0, n: 1000 },
      probe: null,
    });
    expect(strong.global.endpoint).toBe(2000);
    expect(firstTargetDeals(strong, 1000)).toBe(1000);
  });
});
