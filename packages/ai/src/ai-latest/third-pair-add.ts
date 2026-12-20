/**
 * 第三家「领出含对（不含拖拉机）且第二家没盖过」加分规则（P1）。
 *
 * 独立模块避免 helpers / position-policy 之间的循环依赖；临时竞技场快照只改
 * `THIRD_PAIR_ADD_POLICY` 一行即可切换 add/full 消融口径。
 */
import type { Card, ComboClass } from '../types.js';
import { cardPointsFromRank } from '../types.js';
import { getEffectiveRank } from '../model.js';
import { detectTractors } from '../pattern/index.js';
import type { AIContext } from './types.js';
import { canBeat } from './utils.js';
import { pointOrder } from './add-score.js';
import { visibleTrickPoints } from './position-policy.js';

/** 加分选牌模式：闲家接近 40 台阶用 full（全力加分），其余用 add。 */
export function addFillMode(ctx: AIContext, visiblePoints = 0): 'add' | 'full' {
  if (!ctx.isAttacker) return 'add';
  const pts = ctx.attackerPoints + visiblePoints;
  const next = Math.floor(pts / 40) * 40 + 40;
  return next - pts <= 10 ? 'full' : 'add';
}

/** mixed = 既有 add/full 阈值规则；add/full = 消融：新增加分一律用该模式。 */
export type ThirdPairAddPolicy = 'mixed' | 'add' | 'full';
export const THIRD_PAIR_ADD_POLICY: ThirdPairAddPolicy = 'mixed';

export function isThirdPairAddLead(
  tmWin: boolean, position: string, leadCombo: ComboClass,
): boolean {
  return tmWin && position === 'third'
    && leadCombo.pairCount > 0 && !leadCombo.hasTractor;
}

export function forcedThirdPairAddMode(): 'add' | 'full' | null {
  return THIRD_PAIR_ADD_POLICY === 'mixed' ? null : THIRD_PAIR_ADD_POLICY;
}

/** 本分支给 P1 新增加分选牌用的模式：mixed 沿用既有阈值口径。 */
export function thirdPairAddMode(
  ctx: AIContext, leadCombo: ComboClass,
): 'add' | 'full' {
  const forced = forcedThirdPairAddMode();
  if (forced) return forced;
  return addFillMode(ctx, visibleTrickPoints(ctx, leadCombo.cards));
}

/** 既有加分分支（mixed 下保留旧阈值，消融时强制 add/full）。 */
export function thirdPairAddModeFromLegacy(
  ctx: AIContext, leadCombo: ComboClass, legacy: 'add' | 'full',
): 'add' | 'full' {
  return forcedThirdPairAddMode() ?? legacy;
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
