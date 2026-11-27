/**
 * probe 条件自检：前 N 副对**每个决策**同时查询 A/B，统计条件假阴性。
 *
 * 正式跑之前必须做这一步：条件漏判（A/B 实际改牌但 hit=false）会让受影响样本
 * 偏小、结论失真。所以默认在 deal-run 里强制执行，假阴性 > 0 直接中止。
 */
import { deckForHand } from './rng.js';
import type { ArenaSeed } from './rng.js';
import { runDealSweep } from './deal-arena.js';
import type { DeclarerIdx } from './deal-arena.js';
import { emptyProbeCheckStats, wrapForCheck } from './probe.js';
import type { ProbeCheckStats, ProbeModule } from './probe.js';
import type { HandEvent, Strategy } from './types.js';

/** 两个 HandEvent 逐字段相等（合成腿复制的必须是同一事件）。 */
function sameHandEvent(a: HandEvent, b: HandEvent): boolean {
  const ra = a as unknown as Record<string, unknown>;
  const rb = b as unknown as Record<string, unknown>;
  const keys = Object.keys(ra);
  return keys.length === Object.keys(rb).length && keys.every(k => ra[k] === rb[k]);
}

function summarizeEvent(ev: HandEvent): string {
  return `${ev.finalPts}分/${ev.tricksPlayed}墩 庄胜=${ev.bankerWon} 底分=${ev.bottomPoints}`
    + ` 抠底=${ev.kouDiAdd} 中止=${ev.aborted}/${ev.settled}`;
}

export interface ProbeCheckOptions {
  seed: ArenaSeed;
  /** 检查前多少副（按发牌序号从 0 开始）。 */
  dealCount: number;
  levels: readonly number[];
  strategyA: Strategy;
  strategyB: Strategy;
  declarerSeats: readonly DeclarerIdx[];
  probe: ProbeModule;
  /** false = 跳过跟牌验牌；probe 条件自检本身不依赖验牌，默认保留。 */
  followVerify?: boolean;
  /**
   * true = 同时校验影子短路：本次自检不短路、全部真打，逐三元组断言
   * 「影子判定等价 ⇒ 真打腿与 [B,B] 事件逐字段一致」。
   */
  verifyShadow?: boolean;
}

export function runProbeCheck(o: ProbeCheckOptions): ProbeCheckStats {
  const stats = emptyProbeCheckStats();
  for (let k = 0; k < o.dealCount; k++) {
    const deck = deckForHand(o.seed, 0, k);
    const a = wrapForCheck(o.strategyA, o.strategyB, o.probe, stats, k);
    const b = wrapForCheck(o.strategyB, o.strategyA, o.probe, stats, k);
    const res = runDealSweep({
      seed: o.seed, dealIndex: k, deck, levels: o.levels,
      strategyA: a, strategyB: b,
      declarerSeats: o.declarerSeats,
      shadowProbe: o.probe,
      followVerify: o.followVerify,
      skipLegs: false,
      verifyShadow: o.verifyShadow === true,
      shadowStrategyA: o.strategyA,
    });
    if (!o.verifyShadow) continue;
    // 真打校验：影子判等价的腿必须与 [B,B] 逐字段一致，否则合成的平局是错的。
    for (const t of res.triples) {
      if (!t.shadow) continue;
      for (const leg of ['AB', 'BA'] as const) {
        if ((leg === 'AB' ? t.shadow.ab : t.shadow.ba).diverged) continue;
        stats.shadowChecks += 1;
        const actual = leg === 'AB' ? t.eventAB : t.eventBA;
        if (sameHandEvent(actual, t.eventBB)) continue;
        stats.shadowMismatches += 1;
        if (stats.shadowExamples.length < 10) {
          stats.shadowExamples.push({
            dealIndex: k, level: t.level, declarerIdx: t.declarerIdx, leg,
            actual: summarizeEvent(actual),
            expected: summarizeEvent(t.eventBB),
          });
        }
      }
    }
  }
  return stats;
}
