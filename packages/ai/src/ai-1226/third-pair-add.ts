/**
 * 第三家「领出含对（不含拖拉机）且第二家没盖过」加分规则（P1）。
 *
 * 独立模块避免 helpers / position-policy 之间的循环依赖。
 */
import type { Card, ComboClass } from '../types.js';
import { cardPointsFromRank } from '../types.js';
import { getEffectiveRank } from '../model.js';
import { detectTractors } from '../pattern/index.js';
import type { AIContext } from './types.js';
import { canBeat } from './utils.js';
import { pointOrder } from './add-score.js';
import { pickAddOrFullPairs } from './position-policy.js';

export function isThirdPairAddLead(
  tmWin: boolean, position: string, leadCombo: ComboClass,
): boolean {
  return tmWin && position === 'third'
    && leadCombo.pairCount > 0 && !leadCombo.hasTractor;
}

/**
 * P1 对子槽 add/full 选择：分别生成 add 与 full 两套对子候选，按对子牌分 +
 * 本墩可见分 + 已定牌计入本队 40 分台阶，只有闲家且 full 的台阶严格更高才采用
 * full；庄家方只用 add。
 */
export function selectThirdPairAddPairs(
  pairs: readonly Card[][],
  count: number,
  ctx: AIContext,
  leadCombo: ComboClass,
  poolCards?: readonly Card[],
  opts?: { fixedCards?: readonly Card[] },
): { pairs: Card[][]; mode: 'add' | 'full' } {
  const picked = pickAddOrFullPairs(
    ctx, leadCombo,
    mode => pickThirdPairAddPairs(pairs, count, ctx, leadCombo.cards, mode, poolCards),
    { fixedCards: opts?.fixedCards },
  );
  return { pairs: picked.pairs, mode: picked.full ? 'full' : 'add' };
}

/**
 * P1 对子槽选牌：含分对优先（10 > K > 5），同分先不盖队友，必要时允许盖队友。
 * add 模式同分时优先不拆拖拉机；full 模式忽略结构，直接在全部对子里取。
 */
export function pickThirdPairAddPairs(
  pairs: readonly Card[][],
  count: number,
  ctx: AIContext,
  leadCards: Card[],
  mode: 'add' | 'full',
  poolCards?: readonly Card[],
): Card[][] {
  if (count <= 0 || pairs.length === 0) return [];
  const tractorIds = new Set(
    (poolCards ? detectTractors([...poolCards], ctx) : []).flat().map(c => c.id),
  );
  const best = ctx.bestSoFar;
  const rows = pairs.map((pair, idx) => {
    const points = pair.reduce((s, c) => s + cardPointsFromRank(c.rank), 0);
    return {
      pair,
      idx,
      hasPoints: points > 0,
      pointRank: pointOrder(pair[0]),
      safe: !best || !canBeat(pair, best, leadCards, ctx),
      inTractor: tractorIds.has(pair[0].id) || tractorIds.has(pair[1].id),
      rank: getEffectiveRank(pair[0], ctx),
    };
  });
  rows.sort((a, b) => {
    if (a.hasPoints !== b.hasPoints) return a.hasPoints ? -1 : 1;
    if (a.hasPoints && a.pointRank !== b.pointRank) return a.pointRank - b.pointRank;
    if (a.safe !== b.safe) return a.safe ? -1 : 1;
    if (mode === 'add' && a.inTractor !== b.inTractor) return a.inTractor ? 1 : -1;
    if (a.rank !== b.rank) return a.rank - b.rank;
    return a.idx - b.idx;
  });
  return rows.slice(0, Math.min(count, rows.length)).map(r => r.pair);
}
