import { describe, it, expect } from 'vitest';
import {
  MIN_PROBE_STEP_AFFECTED, ProbeClock, probeAffectedCheckpoints, resolveProbeBudget,
} from '../probe-clock.js';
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

describe('probe 预算解析', () => {
  it('q + max-deals 推导 stepAffected / maxAffected', () => {
    const b = resolveProbeBudget({
      affectedRate: 0.01, maxDeals: 20000, maxDealsGiven: true, stepDeals: 1000,
    });
    expect(b.stepAffected).toBe(50);
    expect(b.maxAffected).toBe(200);
    expect(b.checkpoints).toEqual([50, 100, 150, 200]);
    expect(b.stepAffectedSource).toBe('derived');
    expect(b.maxAffectedSource).toBe('derived');
    expect(b.maxDealsSource).toBe('explicit');
  });

  it('0.9*q*stepDeals 大于 50 时按公式；再向下取整到 s 倍数', () => {
    const b = resolveProbeBudget({
      affectedRate: 0.1, maxDeals: 10000, maxDealsGiven: true, stepDeals: 1000,
    });
    expect(b.stepAffected).toBe(90);
    expect(b.maxAffected).toBe(990);
    expect(b.checkpoints.length).toBe(11);
  });

  it('只给 max-affected：由 q 推导 max-deals（1.1 倍安全阀）', () => {
    const b = resolveProbeBudget({
      affectedRate: 0.01, maxAffected: 500, maxDeals: 10000, maxDealsGiven: false, stepDeals: 1000,
    });
    expect(b.stepAffected).toBe(50);
    expect(b.maxDeals).toBe(Math.ceil(1.1 * 500 / 0.01));
    expect(b.maxDealsSource).toBe('derived');
    expect(b.maxAffectedSource).toBe('explicit');
  });

  it('全部显式时不依赖 affected-rate', () => {
    const b = resolveProbeBudget({
      stepAffected: 60, maxAffected: 180, maxDeals: 5000, maxDealsGiven: true, stepDeals: 1000,
    });
    expect(b.checkpoints).toEqual([60, 120, 180]);
    expect(b.affectedRate).toBeUndefined();
  });

  it('参数校验', () => {
    expect(() => resolveProbeBudget({
      maxDeals: 10000, maxDealsGiven: true, stepDeals: 1000,
    })).toThrow(/--probe-affected-rate/);
    expect(() => resolveProbeBudget({
      affectedRate: 0, maxDeals: 10000, maxDealsGiven: true, stepDeals: 1000,
    })).toThrow(/probe-affected-rate/);
    expect(() => resolveProbeBudget({
      stepAffected: 49, maxAffected: 98, maxDeals: 10000, maxDealsGiven: true, stepDeals: 1000,
    })).toThrow(/不小于 50/);
    expect(() => resolveProbeBudget({
      affectedRate: 0.01, maxAffected: 75, maxDeals: 10000, maxDealsGiven: true, stepDeals: 1000,
    })).toThrow(/整数倍/);
    expect(() => resolveProbeBudget({
      affectedRate: 0.0001, maxDeals: 100, maxDealsGiven: true, stepDeals: 1000,
    })).toThrow(/小于一个检查点/);
    expect(() => probeAffectedCheckpoints(MIN_PROBE_STEP_AFFECTED, 120)).toThrow(/整数倍/);
  });
});

describe('ProbeClock：受影响前缀与停止', () => {
  const grid = probeAffectedCheckpoints(50, 100);
  const zc = 2.7;

  function clock() {
    return new ProbeClock([2], 50, 100, zc);
  }

  it('只在恰好 50 个受影响前缀判定；达最小样本前不判', () => {
    const c = clock();
    const records = many(45, 5);
    expect(c.checkpoint(records, false)).toBeNull();
    const stop = c.checkpoint(records, true);
    expect(stop).not.toBeNull();
    expect(stop!.kind).toBe('positive');
    expect(stop!.plannedAt).toBe(50);
    expect(stop!.testedAt).toBe(50);
    expect(stop!.snapshot.affectedDeals).toBe(50);
    expect(stop!.snapshot.probe.dealA).toBe(45);
    expect(stop!.snapshot.probe.dealB).toBe(5);
    expect(c.testedLooks).toBe(1);
  });

  it('已有零散余数时加余数复判：仍显著才停，报告用余数前缀', () => {
    const c = clock();
    const records = many(45, 6); // 51 受影响，第 1 个检查点 45/5 显著
    const stop = c.checkpoint(records, true);
    expect(stop).not.toBeNull();
    expect(stop!.kind).toBe('positive');
    expect(stop!.plannedAt).toBe(50);
    expect(stop!.testedAt).toBe(51);
    expect(stop!.leftoverRecheck).toBe(true);
    expect(stop!.snapshot.affectedDeals).toBe(51);
    expect(stop!.snapshot.probe.dealA).toBe(45);
    expect(stop!.snapshot.probe.dealB).toBe(6);
  });

  it('余数把显著性冲掉时不停止', () => {
    const c = clock();
    const records = many(45, 54); // 99 受影响：50 前缀显著，99 前缀不显著
    expect(c.checkpoint(records, true)).toBeNull();
    expect(c.testedLooks).toBe(1);
  });

  it('B 方向显著也停（有害）', () => {
    const c = clock();
    const stop = c.checkpoint(many(5, 45), true);
    expect(stop).not.toBeNull();
    expect(stop!.kind).toBe('harmful');
    expect(stop!.plannedAt).toBe(50);
  });

  it('达到 maxAffected 未显著 → affected-cap，快照为 n_max 前缀', () => {
    const c = clock();
    const stop = c.checkpoint(many(30, 30, 40), true);
    expect(stop).not.toBeNull();
    expect(stop!.kind).toBe('affected-cap');
    expect(stop!.plannedAt).toBe(100);
    expect(stop!.testedAt).toBe(100);
    expect(stop!.snapshot.affectedDeals).toBe(100);
  });

  it('跨多个检查点按顺序评估：第一个检查点不显著、第二个显著', () => {
    const c = clock();
    // 前 50 不显著（25/25），后 50 全 A → 100 前缀 75/25 显著
    const records = [...many(25, 25), ...many(50, 0)];
    const stop = c.checkpoint(records, true);
    expect(stop).not.toBeNull();
    expect(stop!.kind).toBe('positive');
    expect(stop!.plannedAt).toBe(100);
    expect(stop!.testedAt).toBe(100);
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
});
