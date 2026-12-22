import { describe, it, expect } from 'vitest';
import { Suit, SpecialSuit, Rank, cardPointsFromRank, isPointRank } from '../types.js';
import { createCard, isTrump, getEffectiveRank } from '../model.js';
import type { Card, CardSuit, TrumpDeclaration } from '../types.js';
import { planFullCards } from '../ai-latest/add-planner.js';
import { unitize, type Unit } from '../ai-latest/units.js';

let idSeq = 0;
function c(s: CardSuit, r: number): Card { return createCard(s, r, idSeq++); }
function ids(cards: readonly Card[]): string[] {
  return cards.map(x => `${x.suit}${x.rank}`);
}
function points(cards: readonly Card[]): number {
  return cards.reduce((s, x) => s + cardPointsFromRank(x.rank), 0);
}

const cfg2: TrumpDeclaration = { declarerIndex: 0, trumpSuit: Suit.Spades, level: 2 };
const cfg5: TrumpDeclaration = { declarerIndex: 0, trumpSuit: Suit.Spades, level: 5 };
const cfg10: TrumpDeclaration = { declarerIndex: 0, trumpSuit: Suit.Spades, level: 10 };
const cfg10H: TrumpDeclaration = { declarerIndex: 0, trumpSuit: Suit.Hearts, level: 10 };
const cfgNT6: TrumpDeclaration = { declarerIndex: 0, trumpSuit: null, level: 6 };
const cfgNT10: TrumpDeclaration = { declarerIndex: 0, trumpSuit: null, level: 10 };

// ---- Legacy full picker (the pre-change scheme), kept only as test oracle ----

function legacyCat(u: Unit, ctx: TrumpDeclaration): number {
  const card = u.card;
  const tr = isTrump(card, ctx);
  const pts = isPointRank(card.rank);
  const lvl = card.rank === ctx.level;
  if (!tr && card.rank === Rank.Ten) return 1;
  if (!tr && card.rank === Rank.King) return 2;
  if (tr && card.rank === Rank.Ten && !lvl) return 3;
  if (tr && card.rank === Rank.King && !lvl) return 4;
  if (tr && (card.rank === Rank.Ten || card.rank === Rank.King) && lvl) return 5;
  if (!tr && card.rank === Rank.Five) return 6;
  if (tr && card.rank === Rank.Five && !lvl) return 7;
  if (!tr && !pts) return 8;
  return 9;
}

function legacyCmp(a: Unit, b: Unit, ctx: TrumpDeclaration): number {
  const ca = legacyCat(a, ctx);
  const cb = legacyCat(b, ctx);
  if (ca !== cb) return ca - cb;
  return getEffectiveRank(a.card, ctx) - getEffectiveRank(b.card, ctx);
}

function legacyFullPick(hand: readonly Card[], need: number, ctx: TrumpDeclaration): Card[] {
  const units = unitize([...hand], ctx).sort((a, b) => legacyCmp(a, b, ctx));
  const picked: Card[] = [];
  const used = new Set<string>();
  for (const u of units) {
    const remaining = need - picked.length;
    if (u.cards.length > remaining) {
      if (u.kind === 'pair' && remaining > 0) {
        picked.push(...u.cards.slice(0, remaining));
        u.cards.slice(0, remaining).forEach(x => used.add(x.id));
        if (picked.length === need) break;
      }
      continue;
    }
    picked.push(...u.cards);
    u.cards.forEach(x => used.add(x.id));
    if (picked.length === need) break;
  }
  if (picked.length < need) {
    const rest = hand.filter(x => !used.has(x.id));
    rest.sort((a, b) => legacyCmp(
      { kind: 'single', cards: [a], card: a },
      { kind: 'single', cards: [b], card: b },
      ctx));
    picked.push(...rest.slice(0, need - picked.length));
  }
  return picked;
}

// ---- deterministic deck/hand generator for the differential check ----

function makeDeck(): Card[] {
  const deck: Card[] = [];
  for (let copy = 0; copy < 2; copy++) {
    for (const s of [Suit.Spades, Suit.Hearts, Suit.Clubs, Suit.Diamonds]) {
      for (let r = 2; r <= 14; r++) deck.push(createCard(s, r, idSeq++));
    }
    deck.push(createCard(SpecialSuit.Joker as CardSuit, Rank.SmallJoker, idSeq++));
    deck.push(createCard(SpecialSuit.Joker as CardSuit, Rank.BigJoker, idSeq++));
  }
  return deck;
}

function lcg(seed: number): () => number {
  let x = seed >>> 0;
  return () => {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    return x / 0x100000000;
  };
}

describe('planFullCards（三档：10/K、5、非分牌）', () => {
  it('10/K bucket uses add P1 tie-break: suit-count → 10>K → suit → single before pair', () => {
    // ♥10 in a 1-card suit vs ♦K in a 3-card suit → ♥10
    const hand = [c('H', 10), c('D', 13), c('D', 4), c('D', 6)];
    expect(ids(planFullCards(hand, 1, cfg2, { hand }))).toEqual(['H10']);
  });

  it('off-suit standalone 10/K before off-suit tractor 10/K', () => {
    // ♥9♥9 ♥10♥10 is a tractor; ♦K single is standalone. Need 1 → standalone ♦K.
    const hand = [c('H', 9), c('H', 9), c('H', 10), c('H', 10), c('D', 13)];
    expect(ids(planFullCards(hand, 1, cfg2, { hand }))).toEqual(['D13']);
  });

  it('tractor membership comes from the full hand, not the 10/K subset', () => {
    // ♦ suit has 4 cards so suitCount ties ♥ (4 cards). If tractor membership
    // were computed on the 10/K subset, ♥10 pair would look standalone and win
    // the 2-card exact cover; with full-hand structure ♦K (tier 1) is taken
    // first and one ♥10 breaks the tractor pair.
    const hand = [
      c('H', 9), c('H', 9), c('H', 10), c('H', 10),
      c('D', 3), c('D', 4), c('D', 6), c('D', 13),
    ];
    const picked = planFullCards(hand, 2, cfg2, { hand });
    expect(picked).toHaveLength(2);
    expect(picked.filter(x => x.suit === Suit.Diamonds && x.rank === 13)).toHaveLength(1);
    expect(picked.filter(x => x.suit === Suit.Hearts)).toHaveLength(1);
  });

  it('非级主牌 10/K before tractor trump 10/K, then level tiers', () => {
    // cfg10: level 10. S10 主级牌; D10/C10/H10 副级牌; K is non-level.
    const hand = [c('S', 13), c('S', 10), c('D', 10), c('C', 10)];
    const picked = planFullCards(hand, 2, cfg10, { hand });
    // First non-level trump K (S13), then 副级牌 singles before 主级牌.
    expect(ids(picked)).toEqual(['S13', 'C10']);
  });

  it('level point cards are deferred to the other-trump bucket', () => {
    // cfg10: D10 pair + S10 single are level cards; in the non-point bucket
    // the add trump ladder takes the level-point single (P10) before the pair.
    const hand = [c('D', 10), c('D', 10), c('S', 10)];
    expect(ids(planFullCards(hand, 1, cfg10, { hand }))).toEqual(['S10']);
    expect(planFullCards(hand, 3, cfg10, { hand })).toHaveLength(3);
  });

  it('deferred level 10/K comes after non-level 5s and off-suit non-points', () => {
    // cfg10: C10 is a level card (other trump), D5 is a 5, H3 is off non-point.
    expect(ids(planFullCards([c('C', 10), c('D', 5), c('H', 3)], 1, cfg10))).toEqual(['D5']);
    // cfg13: K is the level rank; level K is deferred behind off non-points.
    const cfg13: TrumpDeclaration = { declarerIndex: 0, trumpSuit: Suit.Spades, level: 13 };
    expect(ids(planFullCards([c('C', 13), c('H', 3)], 1, cfg13))).toEqual(['H3']);
  });

  it('deferred level 5 comes after off-suit non-points (old level-5 behavior)', () => {
    // cfg5: S5 is 主级牌 5, D3 is an off-suit non-point; D3 is picked first.
    expect(ids(planFullCards([c('S', 5), c('D', 3)], 1, cfg5))).toEqual(['D3']);
  });

  it('副级牌内部 single before pair', () => {
    // cfg10H: ♥ trump, level 10. D10 pair and C10 single are both 副级牌.
    const hand = [c('D', 10), c('D', 10), c('C', 10)];
    expect(ids(planFullCards(hand, 1, cfg10H, { hand }))).toEqual(['C10']);
  });

  it('level 5 cards are treated like other trump; singles P10 before pair P11', () => {
    const hand = [c('H', 5), c('S', 5), c('D', 5), c('D', 5)];
    // cfg5: S trump, level 5; all 5s are level cards, so bucket 2 is empty
    // and they go through the non-point bucket's trump ladder (P10 singles).
    const picked = planFullCards(hand, 2, cfg5, { hand });
    expect(ids(picked)).toEqual(['H5', 'S5']);
  });

  it('non-level 5s before level 5s when level is not 5', () => {
    const hand = [c('H', 5), c('S', 5), c('C', 10)];
    // cfg2: H5 off 5, S5 trump 5, C10 off 10/K → 10/K bucket first
    expect(ids(planFullCards(hand, 2, cfg2, { hand }))).toEqual(['C10', 'H5']);
  });

  it('takes all higher bucket cards before moving to next bucket', () => {
    const hand = [c('H', 5), c('H', 3), c('D', 4), c('C', 6)];
    const picked = planFullCards(hand, 3, cfg2, { hand });
    expect(ids(picked).sort()).toEqual(['C6', 'H3', 'H5']);
  });

  it('non-point bucket uses add rules (off-suit before trump, P3 suit tie-break)', () => {
    const hand = [c('S', 14), c('H', 11), c('C', 3), c('D', 4), c('D', 6)];
    // No points: off-suit non-tractor singles; C3 only-singles suit before H11,
    // D4 is in a 3-card D suit; S14 (trump A) comes last.
    const picked = planFullCards(hand, 4, cfg2, { hand });
    expect(ids(picked).sort()).toEqual(['C3', 'D4', 'D6', 'H11']);
  });

  it('NT: level point cards are deferred behind off-suit non-points', () => {
    // NT level 10: D10/C10/H10/S10 all level cards (trump). With an off-suit
    // non-point H3 also available, the non-point bucket picks H3 first.
    const hand = [c('D', 10), c('D', 10), c('S', 10), c('H', 3)];
    expect(ids(planFullCards(hand, 1, cfgNT10, { hand }))).toEqual(['H3']);
  });

  it('diff oracle: non-level-point configs never score fewer points than the old full', () => {
    const deck = makeDeck();
    const cfgs: TrumpDeclaration[] = [cfg2, cfgNT6];
    const rand = lcg(20261222);
    for (const cfg of cfgs) {
      for (let iter = 0; iter < 40; iter++) {
        // Fisher-Yates prefix sample from the deck.
        const copy = deck.slice();
        const size = 4 + Math.floor(rand() * 13); // 4..16 cards
        for (let i = 0; i < size; i++) {
          const j = i + Math.floor(rand() * (copy.length - i));
          [copy[i], copy[j]] = [copy[j], copy[i]];
        }
        const hand = copy.slice(0, size);
        const need = 1 + Math.floor(rand() * Math.min(8, size));
        const oldPick = legacyFullPick(hand, need, cfg);
        const newPick = planFullCards(hand, need, cfg, { hand });
        expect(newPick).toHaveLength(need);
        expect(points(newPick)).toBeGreaterThanOrEqual(points(oldPick));
      }
    }
  });
});
