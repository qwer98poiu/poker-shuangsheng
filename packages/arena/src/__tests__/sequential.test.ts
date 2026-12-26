import { describe, it, expect } from 'vitest';
import {
  calibrateZ, dealCheckpoints,
  sequentialSignificance, stoppingPlan,
} from '../sequential.js';
import {
  checkSignificance, requiredMatchesForSignificance, Z_ONE_SIDED,
} from '../significance.js';

/** 参考值容差（计划约定 ±0.02）。 */
function expectNear(actual: number, expected: number): void {
  expect(Math.abs(actual - expected)).toBeLessThan(0.02);
}

describe('检查点', () => {
  it('deal 默认：3000,4000..10000，K=8', () => {
    expect(dealCheckpoints(3000, 1000, 10000)).toEqual([
      3000, 4000, 5000, 6000, 7000, 8000, 9000, 10000,
    ]);
    expect(dealCheckpoints(3000, 1000, 10000)).toHaveLength(8);
  });

  it('deal 2500 不整除 step：min 边界单独成点，2500,3000..10000，K=9', () => {
    expect(dealCheckpoints(2500, 1000, 10000)).toEqual([
      2500, 3000, 4000, 5000, 6000, 7000, 8000, 9000, 10000,
    ]);
  });

  it('deal min 与 step 对齐时合并', () => {
    expect(dealCheckpoints(3000, 1000, 10000)).toEqual([
      3000, 4000, 5000, 6000, 7000, 8000, 9000, 10000,
    ]);
  });

  it('deal min=max → K=1', () => {
    expect(dealCheckpoints(10000, 1000, 10000)).toEqual([10000]);
  });

  it('deal max 非 step 倍数：max 作为最后一点', () => {
    expect(dealCheckpoints(2500, 1000, 10500)).toEqual([
      2500, 3000, 4000, 5000, 6000, 7000, 8000, 9000, 10000, 10500,
    ]);
  });

  it('deal step>max：min 边界与 max 各检查一次', () => {
    expect(dealCheckpoints(2500, 20000, 10000)).toEqual([2500, 10000]);
  });

  it('dealCheckpoints(0, 1000, 10000)：1000..10000，K=10', () => {
    expect(dealCheckpoints(0, 1000, 10000)).toEqual([
      1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 9000, 10000,
    ]);
  });

  it('退化输入返回空', () => {
    expect(dealCheckpoints(0, 0, 10000)).toEqual([]);
    expect(dealCheckpoints(5000, 1000, 4000)).toEqual([]);
    expect(dealCheckpoints(0, 1000, 0)).toEqual([]);
  });
});

describe('校准 zc', () => {
  it('K=1 退化为名义分位', () => {
    expectNear(calibrateZ([10000], 0.005).zc, 2.57583);
    expectNear(calibrateZ([10000], 0.01).zc, 2.32635);
  });

  it('deal / probe 参考值', () => {
    const cases: Array<[number[], number, number]> = [
      [dealCheckpoints(2500, 1000, 10000), 0.01, 2.8205],
      [dealCheckpoints(0, 1000, 10000), 0.01, 2.8889],
      [dealCheckpoints(2500, 1000, 20000), 0.01, 2.9546],
      [dealCheckpoints(10000, 1000, 20000), 0.01, 2.7363],
      [dealCheckpoints(10000, 1000, 40000), 0.01, 2.9213],
    ];
    for (const [pts, alpha, expected] of cases) {
      expectNear(calibrateZ(pts, alpha).zc, expected);
    }
  });

  it('另一侧 alpha 对照（deal α=0.005）', () => {
    expectNear(calibrateZ(dealCheckpoints(2500, 1000, 10000), 0.005).zc, 3.0544);
    expectNear(calibrateZ(dealCheckpoints(2500, 1000, 20000), 0.005).zc, 3.1838);
  });

  it('检查点越多边界越高（单调性）', () => {
    const a = calibrateZ([10000], 0.01).zc;
    const b = calibrateZ([10000, 20000], 0.01).zc;
    const c = calibrateZ([10000, 20000, 30000], 0.01).zc;
    expect(b).toBeGreaterThan(a);
    expect(c).toBeGreaterThan(b);
  });

  it('K>2048 用等距近似并加安全边际', () => {
    const pts = Array.from({ length: 3000 }, (_, i) => (i + 1) * 1000);
    const r = calibrateZ(pts, 0.01);
    expect(r.approximate).toBe(true);
    expect(r.zc).toBeGreaterThan(calibrateZ([10000], 0.01).zc);
    expect(calibrateZ([10000, 20000], 0.01).approximate).toBe(false);
  });
});

describe('匹配性质与判定/显示分离', () => {
  it('zc >= nominalZ；K=1 退化为名义分位', () => {
    const k1 = stoppingPlan([10000], 0.01, Z_ONE_SIDED, 1).zc;
    expect(k1).toBeGreaterThanOrEqual(Z_ONE_SIDED);
    expect(k1).toBeCloseTo(Z_ONE_SIDED, 3);
    expect(stoppingPlan(dealCheckpoints(2500, 1000, 10000), 0.01, Z_ONE_SIDED, 1).zc)
      .toBeGreaterThanOrEqual(Z_ONE_SIDED);
  });

  it('5135/4865：名义 99% 显著，但序贯 zc 下不显著', () => {
    const plan = stoppingPlan(dealCheckpoints(2500, 1000, 10000), 0.01, Z_ONE_SIDED, 1);
    const nominal = checkSignificance(5135, 4865, 0, 10000, Z_ONE_SIDED);
    const r = sequentialSignificance(5135, 4865, 0, 10000, plan.zc, Z_ONE_SIDED);
    expect(nominal.significant).toBe(true);
    expect(r.significant).toBe(false);
    expect(r.decisionLower).toBeLessThanOrEqual(0.5);
    expect(r.ciLower).toBe(nominal.ciLower); // 展示仍是名义值
    expect(r.leader).toBe('A');
    expect(r.pHat).toBe(0.5135);
    expect(r.zc).toBe(plan.zc);
    expect(r.nominalZ).toBe(Z_ONE_SIDED);
  });

  it('B 领先镜像与完全平局', () => {
    const plan = stoppingPlan(dealCheckpoints(2500, 1000, 10000), 0.01, Z_ONE_SIDED, 1);
    const b = sequentialSignificance(4865, 5135, 0, 10000, plan.zc, Z_ONE_SIDED);
    expect(b.leader).toBe('B');
    expect(b.significant).toBe(false);
    const tie = sequentialSignificance(5000, 5000, 0, 10000, plan.zc, Z_ONE_SIDED);
    expect(tie.leader).toBeNull();
    expect(tie.pHat).toBe(0.5);
    expect(tie.ciLower).toBe(0.5);
    expect(tie.significant).toBe(false);
  });
});

describe('投影（动态目标）', () => {
  it('默认名义 z 不变；传序贯 zc 需要更多样本', () => {
    expect(requiredMatchesForSignificance(5100, 4900, 0, 10000, 1000, 100000)).toBe(17000);
    const plan = stoppingPlan(dealCheckpoints(2500, 1000, 10000), 0.01, Z_ONE_SIDED, 1);
    const withZc = requiredMatchesForSignificance(5100, 4900, 0, 10000, 1000, 100000, plan.zc);
    expect(withZc).toBeGreaterThan(17000);
  });

  it('p̂=0.5032 两种 z 都到 101000', () => {
    const plan = stoppingPlan(dealCheckpoints(2500, 1000, 10000), 0.01, Z_ONE_SIDED, 1);
    expect(requiredMatchesForSignificance(5032, 4968, 0, 10000, 1000, 100000)).toBe(101000);
    expect(requiredMatchesForSignificance(5032, 4968, 0, 10000, 1000, 100000, plan.zc))
      .toBe(101000);
  });
});
