/**
 * Add-points category ladder, extracted from `catOf` so the planner and the
 * legacy sorter share one classifier without a circular import.
 *
 * The numbers are "small = dump first" and only meaningful inside the add
 * mode. `position-policy.catOf` delegates its `'add'` branch here.
 */
import type { Card, TrumpDeclaration } from '../types.js';
import { Rank, isPointRank } from '../types.js';
import { getEffectiveRank, isTrump } from '../model.js';
import { aceEff, type Unit } from './units.js';

/** Point-card dump order: 10 > K > 5; non-point last (only used within point tiers). */
export function pointOrder(c: Pick<Card, 'rank'>): number {
  return c.rank === Rank.Ten ? 0 : c.rank === Rank.King ? 1 : c.rank === Rank.Five ? 2 : 3;
}

/**
 * Add-mode category (1 = first). Mirrors the legacy ladder:
 *   副10 < 副K < 副5 < 副分对(非拖) < 其他非分副 < 拆拖
 *   < 主10 < 主K < 主5 < 主分对 < A下主非分单 < A下主非分对
 *   < 常主分单 < 其他主牌
 */
export function addCategory(u: Unit, ctx: TrumpDeclaration): number {
  const c = u.card;
  const tr = isTrump(c, ctx);
  const pts = isPointRank(c.rank);
  const eff = getEffectiveRank(c, ctx);
  const ace = aceEff(ctx);
  const lvl = c.rank === ctx.level;
  const single = u.kind === 'single';
  const pair = u.kind === 'pair';

  if (!tr && single && c.rank === Rank.Ten) return 1;
  if (!tr && single && c.rank === Rank.King) return 2;
  if (!tr && single && c.rank === Rank.Five) return 3;
  if (!tr && pair && pts && !u.inTractor) return 4;
  if (!tr && !u.inTractor && !pts) return 5;
  if (!tr && u.inTractor) return 6;
  if (tr && single && c.rank === Rank.Ten && !lvl) return 7;
  if (tr && single && c.rank === Rank.King && !lvl) return 8;
  if (tr && single && c.rank === Rank.Five && !lvl) return 9;
  if (tr && pair && pts && !lvl) return 10;
  if (tr && single && !pts && eff < ace) return 11;
  if (tr && pair && !pts && eff < ace) return 12;
  if (tr && single && pts && lvl) return 13;
  return 14;
}
