import { describe, it, expect } from 'vitest';
import { ProbeClock, planProbeGrid } from '../probe-clock.js';
import { calibrateZ } from '../sequential.js';
import { Z_ONE_SIDED } from '../significance.js';
import type { ProbeDealRecord } from '../deal-arena.js';
import { scenarioKey } from '../deal-arena.js';
import type { Outcome } from '../deal-arena.js';

const CORE = scenarioKey({ level: null, suit: 'overall', role: 'overall' });

function rec(
  outcome: Outcome | null,
  opts: Partial<ProbeDealRecord> = {},
): ProbeDealRecord {
  const affected = outcome !== null;
  return {
    hits: 1,
    changedDecisions: affected ? 1 : 0,
    affected,
    outcome,
    affectedTriples: affected ? 1 : 0,
    tripleA: outcome === 'a' ? 1 : 0,
    tripleB: outcome === 'b' ? 1 : 0,
    tierSum: outcome === 'a' ? 1 : outcome === 'b' ? -1 : 0,
    ptsSum: outcome === 'a' ? 1 : outcome === 'b' ? -1 : 0,
    scenarios: outcome === null
      ? []
      : [{
        key: CORE,
        outcome,
        ptsMean: outcome === 'a' ? 1 : outcome === 'b' ? -1 : 0,
      }],
    ...opts,
  };
}

function affectedRec(outcome: 'a' | 'b' | 'draw'): ProbeDealRecord {
  return rec(outcome);
}

function many(a: number, b: number, draw = 0): ProbeDealRecord[] {
  const out: ProbeDealRecord[] = [];
  for (let i = 0; i < a; i++) out.push(affectedRec('a'));
  for (let i = 0; i < b; i++) out.push(affectedRec('b'));
  for (let i = 0; i < draw; i++) out.push(affectedRec('draw'));
  return out;
}

describe('probe 网格规划（min-deals 处估算）', () => {
  it('s>=50：检查点从 m·s 起，looks = K_global，zc 按检查点独立校准', () => {
    // min=3000, step=1000, max=10000 → m=3, T=10, K_global=8
    const p = planProbeGrid({ minDeals: 3000, stepDeals: 1000, maxDeals: 10000, aPre: 900 });
    expect(p.s).toBe(300);
    expect(p.fixedBudget).toBe(false);
    expect(p.singleBoundaryCheck).toBe(false);
    expect(p.inert).toBe(false);
    expect(p.stepAffected).toBe(300);
    expect(p.maxAffected).toBe(3000);
    expect(p.skipped).toBe(0);
    expect(p.checkpoints).toEqual([900, 1200, 1500, 1800, 2100, 2400, 2700, 3000]);
    expect(p.looks).toBe(8);
    expect(p.zc).toBe(calibrateZ(p.checkpoints, 0.01).zc);
  });

  it('s>=50 取整：A_pre 不到 m·s 时首格点尚未到达，仍计入网格', () => {
    // aPre=890 → round(890/3)=297 → 首格点 3*297=891 > 890
    const p = planProbeGrid({ minDeals: 3000, stepDeals: 1000, maxDeals: 10000, aPre: 890 });
    expect(p.s).toBe(297);
    expect(p.stepAffected).toBe(297);
    expect(p.maxAffected).toBe(2970);
    expect(p.checkpoints[0]).toBe(891);
    expect(p.checkpoints[p.checkpoints.length - 1]).toBe(2970);
    expect(p.looks).toBe(8);
  });

  it('1<=s<50：步长 50，跳过已越过的格点，looks 变少、zc 按剩余检查点', () => {
    // aPre=130 → s=round(130/3)=43 → maxAffected=ceil(430/50)*50=450
    // skipped=floor(130/50)=2 → 剩余 150..450 共 7 个
    const p = planProbeGrid({ minDeals: 3000, stepDeals: 1000, maxDeals: 10000, aPre: 130 });
    expect(p.s).toBe(43);
    expect(p.stepAffected).toBe(50);
    expect(p.maxAffected).toBe(450);
    expect(p.skipped).toBe(2);
    expect(p.checkpoints).toEqual([150, 200, 250, 300, 350, 400, 450]);
    expect(p.looks).toBe(7);
    expect(p.zc).toBe(calibrateZ(p.checkpoints, 0.01).zc);
    expect(p.singleBoundaryCheck).toBe(false);
  });

  it('1<=s<50 且 A_pre 恰为 50 倍数：跳到下一个格点', () => {
    // aPre=60 → s=20 → maxAffected=ceil(200/50)*50=200 → skipped=floor(60/50)=1
    const p = planProbeGrid({ minDeals: 3000, stepDeals: 1000, maxDeals: 10000, aPre: 60 });
    expect(p.s).toBe(20);
    expect(p.checkpoints).toEqual([100, 150, 200]);
    expect(p.looks).toBe(3);
    expect(p.skipped).toBe(1);
  });

  it('s=0：inert，无检查点', () => {
    const p0 = planProbeGrid({ minDeals: 3000, stepDeals: 1000, maxDeals: 10000, aPre: 0 });
    expect(p0.s).toBe(0);
    expect(p0.inert).toBe(true);
    expect(p0.checkpoints).toEqual([]);
    expect(p0.looks).toBe(0);
    const p1 = planProbeGrid({ minDeals: 3000, stepDeals: 1000, maxDeals: 10000, aPre: 1 });
    expect(p1.s).toBe(0);
    expect(p1.inert).toBe(true);
  });

  it('固定预算（min=max）：对实际前缀单次检查，含 s<50', () => {
    for (const aPre of [3, 250]) {
      const p = planProbeGrid({ minDeals: 1000, stepDeals: 1000, maxDeals: 1000, aPre });
      expect(p.fixedBudget).toBe(true);
      expect(p.singleBoundaryCheck).toBe(true);
      expect(p.inert).toBe(false);
      expect(p.checkpoints).toEqual([aPre]);
      expect(p.maxAffected).toBe(aPre);
      expect(p.looks).toBe(1);
      expect(p.zc).toBeCloseTo(Z_ONE_SIDED, 4);
      expect(p.zc).toBe(calibrateZ([aPre], 0.01).zc);
    }
  });

  it('剩余检查点为 0：退化为边界实际前缀单次检查（K=1）', () => {
    // min=1000, step=1, max=1001 → m=1000, T=1001；aPre=1499 → s=1
    // gridMax=ceil(1001/50)*50=1050 → totalLooks=21，skipped=min(21, 29)=21 → 剩余 0
    const p = planProbeGrid({ minDeals: 1000, stepDeals: 1, maxDeals: 1001, aPre: 1499 });
    expect(p.s).toBe(1);
    expect(p.singleBoundaryCheck).toBe(true);
    expect(p.checkpoints).toEqual([1499]);
    expect(p.maxAffected).toBe(1499);
    expect(p.looks).toBe(1);
    expect(p.zc).toBe(calibrateZ([1499], 0.01).zc);
  });

  it('参数校验', () => {
    expect(() => planProbeGrid({ minDeals: 2500, stepDeals: 1000, maxDeals: 10000, aPre: 0 }))
      .toThrow(/整数倍/);
    expect(() => planProbeGrid({ minDeals: 3000, stepDeals: 1000, maxDeals: 10500, aPre: 0 }))
      .toThrow(/整数倍/);
    expect(() => planProbeGrid({ minDeals: 3000, stepDeals: 1000, maxDeals: 2000, aPre: 0 }))
      .toThrow(/不小于/);
    expect(() => planProbeGrid({ minDeals: 3000, stepDeals: 1000, maxDeals: 10000, aPre: -1 }))
      .toThrow(/非负整数/);
    expect(() => planProbeGrid({ minDeals: 3000, stepDeals: 1000, maxDeals: 10000, aPre: 1.5 }))
      .toThrow(/非负整数/);
  });
});

describe('ProbeClock：受影响前缀与停止', () => {
  const zc = 2.7;

  function clock(checkpoints: number[] = [50, 100]) {
    return new ProbeClock([2], checkpoints, zc);
  }

  it('只在恰好检查点前缀判定；返回精确前缀快照', () => {
    const c = clock();
    const partial = many(44, 5); // 49 受影响，未到 50
    expect(c.poll(partial)).toEqual([]);
    expect(c.testedLooks).toBe(0);
    const ticks = c.poll([...partial, affectedRec('a')]);
    expect(ticks).toHaveLength(1);
    const t = ticks[0];
    expect(t.checkpoint).toBe(50);
    expect(t.stop).not.toBeNull();
    expect(t.stop!.kind).toBe('positive');
    expect(t.stop!.plannedAt).toBe(50);
    expect(t.stop!.testedAt).toBe(50);
    expect(t.snapshot.affectedDeals).toBe(50);
    expect(t.snapshot.probe.dealA).toBe(45);
    expect(t.snapshot.probe.dealB).toBe(5);
    expect(c.testedLooks).toBe(1);
  });

  it('一次 poll 跨过多个检查点时逐个评估（第一个不显著、第二个显著）', () => {
    const c = clock();
    // 前 50 不显著（25/25），后 50 全 A → 100 前缀 75/25 显著
    const records = [...many(25, 25), ...many(50, 0)];
    const ticks = c.poll(records);
    expect(ticks.map(t => t.checkpoint)).toEqual([50, 100]);
    expect(ticks[0].stop).toBeNull();
    expect(ticks[0].snapshot.affectedDeals).toBe(50);
    expect(ticks[0].snapshot.probe.dealA).toBe(25);
    expect(ticks[1].stop).not.toBeNull();
    expect(ticks[1].stop!.kind).toBe('positive');
    expect(ticks[1].stop!.plannedAt).toBe(100);
    expect(ticks[1].stop!.testedAt).toBe(100);
    expect(c.testedLooks).toBe(2);
  });

  it('已有零散余数时加余数复判：仍显著才停，报告用余数前缀', () => {
    const c = clock();
    const records = many(45, 6); // 51 受影响，第 1 个检查点 45/5 显著
    const ticks = c.poll(records);
    expect(ticks).toHaveLength(1);
    const stop = ticks[0].stop!;
    expect(stop.kind).toBe('positive');
    expect(stop.plannedAt).toBe(50);
    expect(stop.testedAt).toBe(51);
    expect(stop.leftoverRecheck).toBe(true);
    expect(stop.snapshot.affectedDeals).toBe(51);
    expect(stop.snapshot.probe.dealA).toBe(45);
    expect(stop.snapshot.probe.dealB).toBe(6);
  });

  it('余数把显著性冲掉时不停止', () => {
    const c = clock();
    const records = many(45, 54); // 99 受影响：50 前缀显著，99 前缀不显著
    const ticks = c.poll(records);
    expect(ticks).toHaveLength(1);
    expect(ticks[0].stop).toBeNull();
    expect(c.testedLooks).toBe(1);
  });

  it('B 方向显著也停（有害）', () => {
    const c = clock();
    const ticks = c.poll(many(5, 45));
    expect(ticks).toHaveLength(1);
    expect(ticks[0].stop!.kind).toBe('harmful');
    expect(ticks[0].stop!.plannedAt).toBe(50);
  });

  it('触发停止后不再评估后续检查点', () => {
    const c = clock();
    // 前 50 全 A 显著，余数（到 100）也显著 → 在 50 计划点复判停下，不再评估 100 格点
    const ticks = c.poll(many(100, 0));
    expect(ticks).toHaveLength(1);
    expect(ticks[0].stop!.plannedAt).toBe(50);
    expect(ticks[0].stop!.testedAt).toBe(100);
    expect(ticks[0].stop!.leftoverRecheck).toBe(true);
    expect(c.testedLooks).toBe(1);
  });

  it('达到 maxAffected 未显著 → affected-cap，快照为最后一个检查点前缀', () => {
    const c = clock();
    const ticks = c.poll(many(30, 30, 40));
    expect(ticks.map(t => t.checkpoint)).toEqual([50, 100]);
    expect(ticks[0].stop).toBeNull();
    const stop = ticks[1].stop!;
    expect(stop.kind).toBe('affected-cap');
    expect(stop.plannedAt).toBe(100);
    expect(stop.testedAt).toBe(100);
    expect(stop.snapshot.affectedDeals).toBe(100);
  });

  it('单检查点（固定预算/边界退化）：未显著 → affected-cap，K=1', () => {
    const c = clock([40]);
    const ticks = c.poll(many(25, 15));
    expect(ticks).toHaveLength(1);
    expect(ticks[0].checkpoint).toBe(40);
    const stop = ticks[0].stop!;
    expect(stop.kind).toBe('affected-cap');
    expect(stop.plannedAt).toBe(40);
    expect(stop.testedAt).toBe(40);
    expect(c.looks).toBe(1);
    expect(c.testedLooks).toBe(1);
  });

  it('非等差检查点（s<50 跳过后剩余网格）按值判定', () => {
    const c = clock([100, 150, 200]);
    const records = many(60, 40); // 前 100 为 60/40 不显著
    const t1 = c.poll(records);
    expect(t1).toHaveLength(1);
    expect(t1[0].checkpoint).toBe(100);
    expect(t1[0].stop).toBeNull();
    const t2 = c.poll([...records, ...many(50, 0)]);
    expect(t2.map(t => t.checkpoint)).toEqual([150]);
    expect(t2[0].stop?.kind ?? null).not.toBe('affected-cap');
  });

  it('未受影响/仅命中的记录不改变受影响计数；逐副场景增量可重放', () => {
    const c = clock();
    const records: ProbeDealRecord[] = [
      rec(null, { hits: 3, changedDecisions: 0, affectedTriples: 0, tripleA: 0, tripleB: 0, tierSum: 0, ptsSum: 0, scenarios: [] }),
      ...many(10, 0),
    ];
    const snap = c.snapshotForReport(records);
    expect(snap.affectedDeals).toBe(10);
    expect(snap.probe.hits).toBe(13);
    expect(snap.probe.changedDecisions).toBe(10);
    expect(snap.probe.affectedTriples).toBe(10);
    expect(snap.probeScenarios.get(CORE)!.tier).toEqual({ n: 10, a: 10, b: 0, draw: 0 });
    expect(snap.probeScenarios.get(CORE)!.pts.n).toBe(10);
  });

  it('构造校验：空检查点 / 非递增 / 非正整数', () => {
    expect(() => new ProbeClock([2], [], 2.7)).toThrow(/至少一个检查点/);
    expect(() => new ProbeClock([2], [50, 50], 2.7)).toThrow(/严格递增/);
    expect(() => new ProbeClock([2], [0, 50], 2.7)).toThrow(/正整数/);
  });
});
