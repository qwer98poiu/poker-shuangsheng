/**
 * Selection units shared by the discard ladders and the add planner.
 *
 * A unit is either one card (single) or two identical cards (pair). Pairs are
 * consumed whole unless a rule explicitly allows breaking them. `inTractor`
 * marks a pair that belongs to a detected tractor, so ladders can protect
 * tractors until their own tier.
 */
import type { Card, TrumpDeclaration } from '../types.js';
import { Rank, Suit } from '../types.js';
import { getEffectiveRank } from '../model.js';
import { detectTractors } from '../pattern/index.js';

export interface Unit {
  kind: 'single' | 'pair';
  cards: Card[];
  card: Card;
  /** Whether this pair sits inside a tractor (only meaningful for pairs). */
  inTractor?: boolean;
}

/** Group equal suit+rank cards into units: even counts become pairs (whole),
 *  the odd leftover becomes a single. */
export function unitize(cards: Card[], ctx?: TrumpDeclaration): Unit[] {
  const groups = new Map<string, Card[]>();
  for (const c of cards) {
    const key = `${c.suit}-${c.rank}`;
    let g = groups.get(key);
    if (!g) { g = []; groups.set(key, g); }
    g.push(c);
  }
  let tractorIds: Set<string> | null = null;
  if (ctx) {
    tractorIds = new Set(detectTractors(cards, ctx).flat().map(c => c.id));
  }
  const units: Unit[] = [];
  for (const g of groups.values()) {
    const pairs = Math.floor(g.length / 2);
    for (let i = 0; i < pairs; i++) {
      units.push({
        kind: 'pair',
        cards: [g[i * 2], g[i * 2 + 1]],
        card: g[i * 2],
        inTractor: tractorIds ? tractorIds.has(g[i * 2].id) : undefined,
      });
    }
    if (g.length % 2 === 1) {
      const last = g[g.length - 1];
      units.push({ kind: 'single', cards: [last], card: last });
    }
  }
  return units;
}

/** Effective rank of the trump Ace ("below trump Ace" threshold). */
export function aceEff(ctx: TrumpDeclaration): number {
  return getEffectiveRank(
    { suit: ctx.trumpSuit ?? Suit.Spades, rank: Rank.Ace, isJoker: false, id: '' } as Card, ctx);
}
