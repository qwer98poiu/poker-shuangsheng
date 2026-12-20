import { describe, it, expect } from 'vitest';
import { deckForHand, normalizeSeed } from '../rng.js';
import { naturalDeclaration } from '../match.js';
import { engineStrategy, ai1122Strategy } from '../strategies.js';
import { dealStatsFromJSON, dealStatsToJSON, runDealDeals, runDealSweep } from '../deal-arena.js';
import type { DealStats } from '../deal-arena.js';
import { emptyProbeCheckStats } from '../probe.js';
import type { ProbeModule } from '../probe.js';
import { runProbeCheck } from '../probe-check.js';
import type { Strategy } from '../types.js';

const seed = normalizeSeed('0x0000000000000001');

const always: ProbeModule = { name: 'always', hit: () => true };
const never: ProbeModule = { name: 'never', hit: () => false };
const followOnly: ProbeModule = { name: 'follow', hit: d => d.kind === 'follow' };

/** 去掉执行量字段后的统计快照；短路跑与全量跑必须逐项相等。 */
function statsSnapshot(s: DealStats): Record<string, unknown> {
  const json = dealStatsToJSON(s, { includeInternal: true }) as Record<string, unknown>;
  const {
    handsPlayed: _handsPlayed, tricksPlayed: _tricksPlayed,
    abortedHands: _abortedHands, settledHands: _settledHands,
    settledByBanker: _settledByBanker, settledByAttacker: _settledByAttacker,
    skippedLegs: _skippedLegs, skippedTriples: _skippedTriples,
    ...rest
  } = json;
  return rest;
}

/**
 * 扣底差一条牌的策略：领出/跟牌与 engineStrategy 完全相同，只有 AB 腿的扣底不同。
 * `never` 条件不比较领出/跟牌，影子只靠扣底判定 AB 已改牌。
 */
const shiftedBottom: Strategy = {
  ...engineStrategy,
  name: 'shifted-bottom',
  chooseBottom: (hand, config) => {
    const r = engineStrategy.chooseBottom(hand, config);
    const ids = new Set(r.discard.map(c => c.id));
    const kept = hand.filter(c => !ids.has(c.id));
    if (kept.length === 0) return r;
    return { ...r, discard: [...r.discard.slice(0, 7), kept[0]] };
  },
};

describe('probe 短路：A==B 时只打 BB', () => {
  it('每条腿影子判等价：只执行 BB，统计与不短路逐项一致，hits 口径不变', () => {
    const full = runDealDeals(seed, 0, 1, [2, 5], engineStrategy, engineStrategy, [0], followOnly, true, false);
    const skipped = runDealDeals(seed, 0, 1, [2, 5], engineStrategy, engineStrategy, [0], followOnly, true, true);

    expect(full.handsPlayed).toBe(6);      // 2 等级 × 3 腿
    expect(skipped.handsPlayed).toBe(2);   // 2 等级 × 1 腿（BB）
    expect(skipped.skippedTriples).toBe(2);
    expect(skipped.skippedLegs).toBe(4);   // 每三元组 AB、BA 各一条
    expect(dealStatsFromJSON(dealStatsToJSON(skipped)).skippedLegs).toBe(4);

    expect(skipped.probe.hits).toBe(full.probe.hits);
    expect(skipped.probe.hits).toBeGreaterThan(0);
    expect(skipped.probe.changedDecisions).toBe(0);
    expect(skipped.probe.affectedDeals).toBe(0);
    expect(skipped.probe.affectedTriples).toBe(0);

    expect(statsSnapshot(skipped)).toEqual(statsSnapshot(full));
  });
});

describe('probe 短路：条件覆盖每个决策时与全量跑一致', () => {
  it('A≠B + always：影子逐决策比较，跳过与真打的统计逐项相等', () => {
    const full = runDealDeals(seed, 0, 2, [2], engineStrategy, ai1122Strategy, [0], always, true, false);
    const skipped = runDealDeals(seed, 0, 2, [2], engineStrategy, ai1122Strategy, [0], always, true, true);

    // always 覆盖每个决策，clean 的腿必然与 BB 等价，任何统计差异都说明短路错了。
    expect(statsSnapshot(skipped)).toEqual(statsSnapshot(full));
    expect(skipped.probe.hits).toBe(full.probe.hits);
    expect(skipped.probe.changedDecisions).toBe(full.probe.changedDecisions);
    expect(skipped.probe.affectedTriples).toBe(full.probe.affectedTriples);
    expect(skipped.skippedLegs).toBe(full.handsPlayed - skipped.handsPlayed);
  });
});

describe('probe 短路：亮主/扣底无条件比较', () => {
  it('扣底不同 → AB 真打、BA 合成；影子判定与合成事件正确', () => {
    const res = runDealSweep({
      seed, dealIndex: 0, levels: [2],
      strategyA: shiftedBottom, strategyB: engineStrategy,
      probe: never, skipLegs: true,
    });
    expect(res.triples).toHaveLength(1);
    const t = res.triples[0];
    expect(t.shadow).toEqual({ ab: { hits: 0, diverged: true }, ba: { hits: 0, diverged: false } });
    expect(res.skippedLegs).toBe(1);
    expect(res.skippedTriples).toBe(1);
    // 合成腿复制 BB 的完整事件。
    expect(t.eventBA).toEqual(t.eventBB);
    expect(t.ba).toBe(t.bb);
  });

  it('亮主不同：该腿真打，短路跑与全量跑统计一致', () => {
    // 找一副 BB 会亮出有主牌的牌；A 永不亮主 → 庄家奇偶的 AB 腿必须真打。
    let dealIndex = -1;
    for (let k = 0; k < 50; k++) {
      const decl = naturalDeclaration(
        deckForHand(seed, 0, k), 0, 2, false, [engineStrategy, engineStrategy],
      );
      if (decl.trumpSuit !== null) { dealIndex = k; break; }
    }
    expect(dealIndex).toBeGreaterThanOrEqual(0);

    const neverReveal: Strategy = {
      ...engineStrategy, name: 'never-reveal', revealsOnlyWhenEffective: true,
      tryReveal: () => null,
    };
    const full = runDealDeals(seed, dealIndex, 1, [2], neverReveal, engineStrategy, [0], never, true, false);
    const skipped = runDealDeals(seed, dealIndex, 1, [2], neverReveal, engineStrategy, [0], never, true, true);

    expect(statsSnapshot(skipped)).toEqual(statsSnapshot(full));
    // 亮主差异只出现在一个奇偶；两条腿不可能都被合成为平局。
    const res = runDealSweep({
      seed, dealIndex, levels: [2], strategyA: neverReveal, strategyB: engineStrategy,
      probe: never, skipLegs: true,
    });
    const t = res.triples[0];
    expect(t.shadow?.ab.diverged || t.shadow?.ba.diverged).toBe(true);
    expect(res.skippedLegs).toBeLessThan(2);
  });

  it('revealsOnlyWhenEffective 不一致时不启用影子（退化为完整三腿）', () => {
    const uneven: Strategy = { ...engineStrategy, revealsOnlyWhenEffective: false };
    const res = runDealSweep({
      seed, dealIndex: 0, levels: [2],
      strategyA: uneven, strategyB: engineStrategy,
      probe: always, skipLegs: true,
    });
    expect(res.skippedLegs).toBe(0);
    expect(res.skippedTriples).toBe(0);
    expect(res.handsPlayed).toBe(3);
    expect(res.triples[0].shadow).toBeUndefined();
  });
});

describe('probe-check：影子真打校验', () => {
  it('A==B：全部 clean 腿都与真打事件一致', () => {
    const check = runProbeCheck({
      seed, dealCount: 1, levels: [2], strategyA: engineStrategy, strategyB: engineStrategy,
      declarerSeats: [0], probe: followOnly, verifyShadow: true,
    });
    expect(check.shadowChecks).toBe(2); // 1 副 × 1 等级 × AB/BA
    expect(check.shadowMismatches).toBe(0);
    expect(check.shadowExamples).toEqual([]);
  });

  it('A≠B + always：clean 腿为真等价，校验 0 不一致', () => {
    // 仅扣底不同：AB 腿影子分歧，BA 腿（庄家为 B）决策完全一致，作为 clean 腿校验。
    const check = runProbeCheck({
      seed, dealCount: 1, levels: [2], strategyA: shiftedBottom, strategyB: engineStrategy,
      declarerSeats: [0], probe: always, verifyShadow: true,
    });
    expect(check.shadowMismatches).toBe(0);
    expect(check.shadowChecks).toBeGreaterThan(0);
  });

  it('不启用校验时 shadowChecks 保持为 0', () => {
    const check = runProbeCheck({
      seed, dealCount: 1, levels: [2], strategyA: engineStrategy, strategyB: engineStrategy,
      declarerSeats: [0], probe: always,
    });
    expect(check.shadowChecks).toBe(0);
    expect(emptyProbeCheckStats().shadowMismatches).toBe(0);
  });
});
