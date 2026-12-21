import { describe, it, expect } from 'vitest';
import {
  calibrateZ, dealCheckpoints, generalArenaCheckpoints,
  sequentialSignificance, stoppingPlan,
} from '../sequential.js';
import {
  checkSignificance, requiredMatchesForSignificance, Z, Z_ONE_SIDED,
} from '../significance.js';

/** 参考值容差（计划约定 ±0.02）。 */
function expectNear(actual: number, expected: number): void {
  expect(Math.abs(actual - expected)).toBeLessThan(0.02);
}

describe('检查点', () => {
  it('综合默认：10000..100000 step 1000，K=91', () => {
    const pts = generalArenaCheckpoints(10000, 1000, 100000);
    expect(pts).toHaveLength(91);
    expect(pts[0]).toBe(10000);
    expect(pts[pts.length - 1]).toBe(100000);
    for (let i = 1; i < pts.length; i++) expect(pts[i]).toBeGreaterThan(pts[i - 1]);
  });

  it('step=250：按真实 100 场批次落在 500 的栅格', () => {
    expect(generalArenaCheckpoints(1000, 250, 5000)).toEqual([
      1000, 1500, 2000, 2500, 3000, 3500, 4000, 4500, 5000,
    ]);
  });

  it('min 不对齐：首个可停检查点取到 min 之后的 step 倍数', () => {
    const pts = generalArenaCheckpoints(10100, 1000, 30000);
    expect(pts[0]).toBe(11000);
    expect(pts).toHaveLength(20);
  });

  it('奇数 max 的最终检查点按真实批次计入', () => {
    expect(generalArenaCheckpoints(1000, 3000, 5001)).toEqual([3000, 5000]);
  });

  it('--until-significant：min=0 → K=100', () => {
    expect(generalArenaCheckpoints(0, 1000, 100000)).toHaveLength(100);
  });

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

  it('deal --until-significant：1000..10000，K=10', () => {
    expect(dealCheckpoints(0, 1000, 10000)).toEqual([
      1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 9000, 10000,
    ]);
  });

  it('退化输入返回空（或单个合法点）', () => {
    expect(dealCheckpoints(0, 0, 10000)).toEqual([]);
    expect(dealCheckpoints(5000, 1000, 4000)).toEqual([]);
    expect(dealCheckpoints(0, 1000, 0)).toEqual([]);
    expect(generalArenaCheckpoints(1000, 1000, 0)).toEqual([]);
    expect(generalArenaCheckpoints(1000, 1000, 1000, 0)).toEqual([]);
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

  it('综合参考值', () => {
    expectNear(calibrateZ(generalArenaCheckpoints(10000, 1000, 100000), 0.005).zc, 3.3116);
    expectNear(calibrateZ(generalArenaCheckpoints(0, 1000, 100000), 0.005).zc, 3.4159);
    expectNear(calibrateZ(generalArenaCheckpoints(10000, 1000, 200000), 0.005).zc, 3.4014);
  });

  it('另一侧 alpha 对照（综合 α=0.01 / deal α=0.005）', () => {
    expectNear(calibrateZ(generalArenaCheckpoints(10000, 1000, 100000), 0.01).zc, 3.0832);
    expectNear(calibrateZ(generalArenaCheckpoints(10000, 1000, 200000), 0.01).zc, 3.1763);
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
  it('zc >= nominalZ；K=1 取等号', () => {
    expect(stoppingPlan([10000], 0.005, Z, 2).zc).toBe(Z);
    expect(stoppingPlan(generalArenaCheckpoints(10000, 1000, 100000), 0.005, Z, 2).zc)
      .toBeGreaterThanOrEqual(Z);
    expect(stoppingPlan(dealCheckpoints(2500, 1000, 10000), 0.01, Z_ONE_SIDED, 1).zc)
      .toBeGreaterThanOrEqual(Z_ONE_SIDED);
  });

  it('5135/4865：名义 99% 显著，但序贯 zc 下不显著', () => {
    const plan = stoppingPlan(generalArenaCheckpoints(10000, 1000, 100000), 0.005, Z, 2);
    const nominal = checkSignificance(5135, 4865, 0, 10000, Z);
    const r = sequentialSignificance(5135, 4865, 0, 10000, plan.zc, Z);
    expect(nominal.significant).toBe(true);
    expect(r.significant).toBe(false);
    expect(r.decisionLower).toBeLessThanOrEqual(0.5);
    expect(r.ciLower).toBe(nominal.ciLower); // 展示仍是名义值
    expect(r.leader).toBe('A');
    expect(r.pHat).toBe(0.5135);
    expect(r.zc).toBe(plan.zc);
    expect(r.nominalZ).toBe(Z);
  });

  it('B 领先镜像与完全平局', () => {
    const plan = stoppingPlan(generalArenaCheckpoints(10000, 1000, 100000), 0.005, Z, 2);
    const b = sequentialSignificance(4865, 5135, 0, 10000, plan.zc, Z);
    expect(b.leader).toBe('B');
    expect(b.significant).toBe(false);
    const tie = sequentialSignificance(5000, 5000, 0, 10000, plan.zc, Z);
    expect(tie.leader).toBeNull();
    expect(tie.pHat).toBe(0.5);
    expect(tie.ciLower).toBe(0.5);
    expect(tie.significant).toBe(false);
  });
});

describe('投影（动态目标）', () => {
  it('默认名义 z 不变；传序贯 zc 需要更多样本', () => {
    expect(requiredMatchesForSignificance(5100, 4900, 0, 10000, 1000, 100000)).toBe(17000);
    const plan = stoppingPlan(generalArenaCheckpoints(10000, 1000, 100000), 0.005, Z, 2);
    const withZc = requiredMatchesForSignificance(5100, 4900, 0, 10000, 1000, 100000, plan.zc);
    expect(withZc).toBeGreaterThan(17000);
  });

  it('p̂=0.5032 两种 z 都到 101000', () => {
    const plan = stoppingPlan(generalArenaCheckpoints(10000, 1000, 100000), 0.005, Z, 2);
    expect(requiredMatchesForSignificance(5032, 4968, 0, 10000, 1000, 100000)).toBe(101000);
    expect(requiredMatchesForSignificance(5032, 4968, 0, 10000, 1000, 100000, plan.zc))
      .toBe(101000);
  });
});
