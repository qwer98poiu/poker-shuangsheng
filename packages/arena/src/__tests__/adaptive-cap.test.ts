import { describe, it, expect } from 'vitest';
import {
  adaptiveCap, possibleCheckpoints, possibleDealCheckpoints, possibleGeneralCheckpoints,
  requiredAtRate,
} from '../adaptive-cap.js';
import { calibrateZ } from '../sequential.js';
import {
  requiredMatchesForSignificance, Z, Z_ONE_SIDED,
} from '../significance.js';

/** 计划参考值容差。 */
function expectNear(actual: number, expected: number, tol = 0.02): void {
  expect(Math.abs(actual - expected)).toBeLessThan(tol);
}

/** 测试内复刻 adaptiveCap 的取整：发牌取 step 倍数（M 自身是可能检查点）。 */
function ceilDeal(minUnits: number, step: number, units: number): number {
  return units <= minUnits ? minUnits : Math.ceil(units / step) * step;
}

/** 测试内复刻 adaptiveCap 的取整：对局取 lcm(step,100) 的倍数。 */
function ceilGeneral(minUnits: number, step: number, units: number): number {
  const g = (step / gcd(step, 100)) * 100;
  return Math.ceil(Math.max(minUnits, units) / g) * g;
}

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

describe('可能检查点', () => {
  it('对局：step=250 落在 100 场批次的 500 栅格', () => {
    expect(possibleGeneralCheckpoints(0, 250, 5000)).toEqual([
      500, 1000, 1500, 2000, 2500, 3000, 3500, 4000, 4500, 5000,
    ]);
  });

  it('对局：first/last/count 与 generalArenaCheckpoints 一致', () => {
    const pts = possibleCheckpoints('general', 10000, 1000, 100000);
    expect(pts[0]).toBe(1000);
    expect(pts[pts.length - 1]).toBe(100000);
    expect(pts).toHaveLength(100);
  });

  it('发牌：step 倍数并上最小样本 M（M 不是 step 倍数）', () => {
    expect(possibleDealCheckpoints(2500, 1000, 10000)).toEqual([
      1000, 2000, 2500, 3000, 4000, 5000, 6000, 7000, 8000, 9000, 10000,
    ]);
  });

  it('发牌：M 与 step 对齐时去重', () => {
    const pts = possibleDealCheckpoints(3000, 1000, 10000);
    expect(pts).toEqual([1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 9000, 10000]);
    expect(new Set(pts).size).toBe(pts.length);
  });

  it('发牌：M=cap 时只保留到上限', () => {
    expect(possibleDealCheckpoints(2500, 1000, 2500)).toEqual([1000, 2000, 2500]);
  });
});

describe('requiredAtRate', () => {
  it('与 requiredMatchesForSignificance 在取整后一致', () => {
    const z = Z;
    const exact = requiredAtRate(5100, 4900, 0, 10000, z);
    const stepped = requiredMatchesForSignificance(5100, 4900, 0, 10000, 1000, 100000, z);
    expect(stepped).toBe(17000);
    expect(Math.ceil(exact / 1000) * 1000).toBe(stepped);
  });

  it('p̂ ≤ 0.5 → Infinity；到上限未显著 → maxN + 1', () => {
    expect(requiredAtRate(5000, 5000, 0, 10000, Z)).toBe(Infinity);
    expect(requiredAtRate(5010, 4990, 0, 10000, Z, 20000)).toBe(20001);
  });

  it('平局折半：6000 胜 + 1000 平 = 0.55', () => {
    const exact = requiredAtRate(6000, 3000, 1000, 10000, Z_ONE_SIDED);
    const stepped = requiredMatchesForSignificance(6000, 3000, 1000, 10000, 1000, 200000, Z_ONE_SIDED);
    expect(Math.ceil(exact / 1000) * 1000).toBe(stepped);
  });
});

describe('固定点反解（小配置）', () => {
  it('发牌：C 是 step 倍数，zc 与 calibrateZ 一致，方程闭合', () => {
    const minUnits = 100;
    const step = 10;
    const pMin = 0.55;
    const alpha = 0.01;
    const r = adaptiveCap({
      arena: 'deal', minUnits, step, alphaOneSided: alpha, pMin, nominalZ: Z_ONE_SIDED,
    });
    expect(r.converged).toBe(true);
    expect(r.iterations).toBeLessThanOrEqual(8);
    expect(r.cap % step).toBe(0);
    expect(r.cap).toBeGreaterThanOrEqual(minUnits);

    const pts = possibleDealCheckpoints(minUnits, step, r.cap);
    expect(r.checkpoints).toEqual(pts);
    expect(r.looks).toBe(pts.length);
    expect(r.pilotN).toBe(pts[0]);
    expectNear(r.zc, Math.max(calibrateZ(pts, alpha).zc, Z_ONE_SIDED), 1e-12);

    const wins = pMin * minUnits;
    const req = requiredAtRate(wins, minUnits - wins, 0, minUnits, r.zc);
    expect(ceilDeal(minUnits, step, req)).toBe(r.cap);
  });

  it('对局：C 落在 100 场批次栅格，方程闭合', () => {
    const minUnits = 100;
    const step = 10;
    const pMin = 0.55;
    const alpha = 0.005;
    const r = adaptiveCap({
      arena: 'general', minUnits, step, alphaOneSided: alpha, pMin, nominalZ: Z,
    });
    expect(r.converged).toBe(true);
    expect(r.cap % 100).toBe(0);

    const pts = possibleGeneralCheckpoints(0, step, r.cap, 100);
    expect(r.checkpoints).toEqual(pts);
    expectNear(r.zc, Math.max(calibrateZ(pts, alpha).zc, Z), 1e-12);

    const wins = pMin * minUnits;
    const req = requiredAtRate(wins, minUnits - wins, 0, minUnits, r.zc);
    expect(ceilGeneral(minUnits, step, req)).toBe(r.cap);
  });

  it('K>2048 走近似路径并标记 approximate', () => {
    const minUnits = 1000;
    const step = 1000;
    const r = adaptiveCap({
      arena: 'deal', minUnits, step, alphaOneSided: 0.01, pMin: 0.5005, nominalZ: Z_ONE_SIDED,
    });
    expect(r.looks).toBeGreaterThan(2048);
    expect(r.approximate).toBe(true);
    expect(r.cap).toBeGreaterThan(2048 * step);
  }, 120_000);

  it('反解超过扫描上限时报错，不静默截断', () => {
    expect(() => adaptiveCap({
      arena: 'deal', minUnits: 100, step: 10, alphaOneSided: 0.01,
      pMin: 0.502, nominalZ: Z_ONE_SIDED, maxScan: 100,
    })).toThrow(/扫描上限/);
  });
});
