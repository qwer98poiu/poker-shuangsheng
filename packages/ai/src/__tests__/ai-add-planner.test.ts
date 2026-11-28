import { describe, it, expect, afterEach } from 'vitest';
import { Suit } from '../types.js';
import { createCard } from '../model.js';
import type { Card, CardSuit, TrumpDeclaration } from '../types.js';
import type { AIContext } from '../ai-latest/types.js';
import {
  planAddCards, planAddCardsDetailed, exactCover, setAddPlanTraceSink,
  pickAddInSuitPair, pickAddTractor,
} from '../ai-latest/add-planner.js';
import { unitize } from '../ai-latest/units.js';

const cfgS: TrumpDeclaration = { declarerIndex: 0, trumpSuit: Suit.Spades, level: 2 };
const cfgNT: TrumpDeclaration = { declarerIndex: 0, trumpSuit: null, level: 6 };
const cfgS5: TrumpDeclaration = { declarerIndex: 0, trumpSuit: Suit.Spades, level: 5 };

let idSeq = 0;
function c(s: CardSuit, r: number): Card { return createCard(s, r, idSeq++); }
function ids(cards: readonly Card[]): string[] {
  return cards.map(x => `${x.suit}${x.rank}`).sort();
}
function ctxOf(cfg: TrumpDeclaration, over: Partial<AIContext> = {}): AIContext {
  return {
    declarerIndex: 0, trumpSuit: cfg.trumpSuit, level: cfg.level,
    myIndex: 3, isDeclarer: false, isDeclarerPartner: false, isAttacker: false,
    attackerPoints: 0, throwPenalties: [0, 0] as const,
    handCounts: [25, 25, 25, 25], trickHistory: [],
    reveals: [], playCount: 3, leadPlayerIndex: 0, bestSoFar: null,
    trickPlays: [],
    ntState: null, bottomCards: [], debug: false,
    ...over,
  };
}

afterEach(() => setAddPlanTraceSink(null));

describe('exactCover', () => {
  it('maximises singles (2 singles + 1 pair, need 2 → both singles)', () => {
    const units = unitize([c('H', 10), c('H', 13), c('D', 9), c('D', 9)]);
    const cover = exactCover(units, 2, (a, b) => a.card.rank - b.card.rank)!;
    expect(ids(cover.flatMap(u => u.cards))).toEqual(['H10', 'H13']);
  });

  it('need 1 with only a pair → null (odd gap)', () => {
    const units = unitize([c('D', 9), c('D', 9)]);
    expect(exactCover(units, 1, () => 0)).toBeNull();
  });

  it('need 3 with one single + one pair → both', () => {
    const units = unitize([c('H', 10), c('D', 9), c('D', 9)]);
    const cover = exactCover(units, 3, (a, b) => a.card.rank - b.card.rank)!;
    expect(ids(cover.flatMap(u => u.cards))).toEqual(['D9', 'D9', 'H10']);
  });
});

describe('P1 副牌 10/K', () => {
  it('suit-count tie-break: ♥10 (1-card suit) before ♦K (2-card suit)', () => {
    const hand = [c('H', 10), c('D', 13), c('D', 3), c('C', 9)];
    expect(ids(planAddCards(hand, 1, cfgS))).toEqual(['H10']);
  });

  it('same suit count: 10 before K', () => {
    const hand = [c('H', 10), c('C', 13), c('D', 3)];
    expect(ids(planAddCards(hand, 1, cfgS))).toEqual(['H10']);
  });

  it('whole point pair instead of breaking it (K single + 10 pair, need 2)', () => {
    const hand = [c('H', 13), c('D', 10), c('D', 10), c('C', 3)];
    expect(ids(planAddCards(hand, 2, cfgS))).toEqual(['D10', 'D10']);
  });

  it('odd gap → 5 single before breaking a 10/K pair', () => {
    const hand = [c('D', 10), c('D', 10), c('C', 5)];
    expect(ids(planAddCards(hand, 1, cfgS))).toEqual(['C5']);
  });

  it('odd gap → non-point single before breaking a 10/K pair', () => {
    const hand = [c('D', 10), c('D', 10), c('C', 9)];
    expect(ids(planAddCards(hand, 1, cfgS))).toEqual(['C9']);
  });

  it('odd gap with no lower single → breaks a 10/K pair', () => {
    const hand = [c('D', 10), c('D', 10)];
    expect(ids(planAddCards(hand, 1, cfgS))).toEqual(['D10']);
  });
});

describe('P2 副牌 5', () => {
  it('takes the whole 5 pair after P1', () => {
    const hand = [c('H', 10), c('D', 5), c('D', 5), c('C', 3)];
    expect(ids(planAddCards(hand, 3, cfgS))).toEqual(['D5', 'D5', 'H10']);
  });
});

describe('P3/P4 有主局', () => {
  it('fewer-card suit first; whole suit when it fits', () => {
    const hand = [c('H', 10), c('D', 4), c('D', 3)];
    expect(ids(planAddCards(hand, 3, cfgS))).toEqual(['D3', 'D4', 'H10']);
  });

  it('only-singles suit first', () => {
    const hand = [c('H', 11), c('H', 8), c('D', 4), c('D', 4)];
    // P1/P2 empty; H is only singles and is taken whole (2 cards).
    expect(ids(planAddCards(hand, 2, cfgS))).toEqual(['H11', 'H8']);
  });

  it('J single + 99 pair, need 2 → dump the 99 pair whole, keep J', () => {
    const hand = [c('H', 11), c('H', 9), c('H', 9)];
    expect(ids(planAddCards(hand, 2, cfgS))).toEqual(['H9', 'H9']);
  });

  it('odd remaining with only a pair → splits it', () => {
    const hand = [c('H', 9), c('H', 9)];
    expect(ids(planAddCards(hand, 1, cfgS))).toEqual(['H9']);
  });
});

describe('P3/P4 无主局', () => {
  it('non-control low non-long before a control top card', () => {
    const hand = [c('H', 14), c('H', 9), c('D', 4), c('D', 3)];
    expect(ids(planAddCards(hand, 2, cfgNT))).toEqual(['D3', 'D4']);
  });

  it('control top card can be used when no non-control cards remain', () => {
    const hand = [c('H', 14), c('H', 9), c('D', 4), c('D', 3)];
    expect(ids(planAddCards(hand, 4, cfgNT))).toEqual(['D3', 'D4', 'H14', 'H9']);
  });

  it('low cards before high cards (9 before J)', () => {
    const hand = [c('H', 11), c('D', 3), c('C', 9)];
    expect(ids(planAddCards(hand, 1, cfgNT))).toEqual(['D3']);
  });
});

describe('P5 副牌拖拉机', () => {
  it('only tractors left → point 5 pair before 4 pair', () => {
    const hand = [c('H', 10), c('H', 4), c('H', 4), c('H', 5), c('H', 5)];
    expect(ids(planAddCards(hand, 2, cfgS))).toEqual(['H10', 'H5']);
  });

  it('whole-unit backtrack: A single + 5-4 tractor, need 2 → whole 5 pair (no split)', () => {
    const hand = [c('H', 14), c('H', 5), c('H', 5), c('H', 4), c('H', 4)];
    expect(ids(planAddCards(hand, 2, cfgS))).toEqual(['H5', 'H5']);
  });

  it('whole-unit backtrack: same hand in NT', () => {
    const hand = [c('S', 14), c('S', 5), c('S', 5), c('S', 4), c('S', 4)];
    expect(ids(planAddCards(hand, 2, cfgNT))).toEqual(['S5', 'S5']);
  });

  it('whole-unit backtrack: need 4 → keep the whole 5-4 tractor', () => {
    const hand = [c('H', 14), c('H', 5), c('H', 5), c('H', 4), c('H', 4)];
    expect(ids(planAddCards(hand, 4, cfgS))).toEqual(['H4', 'H4', 'H5', 'H5']);
  });
});

describe('P6–P11 主牌', () => {
  it('P6: 10 before K pair before 5 (trump-only pool)', () => {
    const hand = [c('S', 10), c('S', 13), c('S', 13), c('S', 5)];
    expect(ids(planAddCards(hand, 1, cfgS))).toEqual(['S10']);
    expect(ids(planAddCards(hand, 3, cfgS))).toEqual(['S10', 'S13', 'S13']);
  });

  it('P6 excludes tractor pairs; P9 takes the tractor pair', () => {
    const hand = [c('S', 10), c('S', 10), c('S', 11), c('S', 11)];
    expect(ids(planAddCards(hand, 2, cfgS))).toEqual(['S10', 'S10']);
  });

  it('P7 below-A non-point single before P10 level-point single', () => {
    const hand = [c('S', 3), c('S', 4), c('S', 5), c('S', 14)];
    expect(ids(planAddCards(hand, 1, cfgS5))).toEqual(['S3']);
  });

  it('P10 level-point single is used when no P7/P8/P9 cards remain', () => {
    const hand = [c('S', 5), c('S', 14)];
    expect(ids(planAddCards(hand, 1, cfgS5))).toEqual(['S5']);
  });

  it('P11 other trumps: A before big joker', () => {
    const hand = [c('S', 14), c('J', 16)];
    expect(ids(planAddCards(hand, 1, cfgS))).toEqual(['S14']);
  });
});

describe('吊主 pad mode', () => {
  it('suited pad uses NT-style cross-suit selection', () => {
    const hand = [c('H', 11), c('D', 3), c('D', 4)];
    // suited P3: H only-singles suit first (H-J), then D-3.
    expect(ids(planAddCards(hand, 2, cfgS))).toEqual(['D3', 'H11']);
    // padMode: NT-style cross-suit → the two smallest cards D-3, D-4.
    expect(ids(planAddCards(hand, 2, cfgS, { padMode: true }))).toEqual(['D3', 'D4']);
  });
});

describe('in-suit pair / tractor (add, non-beat)', () => {
  const ctx = ctxOf(cfgS);

  it('pair 10 > K > 5', () => {
    const tens = [c('S', 10), c('S', 10)];
    const kings = [c('S', 13), c('S', 13)];
    const fives = [c('S', 5), c('S', 5)];
    expect(ids(pickAddInSuitPair([fives, kings, tens], ctx, []))).toEqual(['S10', 'S10']);
  });

  it('non-point pair when no point pair exists', () => {
    const threes = [c('S', 3), c('S', 3)];
    const fives = [c('S', 5), c('S', 5)];
    expect(ids(pickAddInSuitPair([threes, fives], ctx, []))).toEqual(['S5', 'S5']);
  });

  it('avoidBeating drops pairs that beat the teammate', () => {
    const fives = [c('S', 5), c('S', 5)];
    const tens = [c('S', 10), c('S', 10)];
    const teammate = [c('S', 9), c('S', 9)];
    const beatCtx = { ...ctx, bestSoFar: { cards: teammate, playerIndex: 0 } };
    expect(ids(pickAddInSuitPair([fives, tens], beatCtx, teammate, { avoidBeating: true })))
      .toEqual(['S5', 'S5']);
  });

  it('tractor: most points, tie → smallest segment', () => {
    const t10 = [c('S', 10), c('S', 10), c('S', 11), c('S', 11)];
    const tK = [c('S', 13), c('S', 13), c('S', 12), c('S', 12)];
    expect(ids(pickAddTractor([t10, tK], 2, ctx)!)).toEqual(['S10', 'S10', 'S11', 'S11']);
  });

  it('tractor: required pair count fixed; take the highest-point segment', () => {
    const t = [c('S', 9), c('S', 9), c('S', 10), c('S', 10), c('S', 11), c('S', 11)];
    expect(ids(pickAddTractor([t], 1, ctx)!)).toEqual(['S10', 'S10']);
  });
});

describe('trace tags', () => {
  it('reports the fired tier', () => {
    const tags: string[] = [];
    setAddPlanTraceSink(t => tags.push(t.tag));
    const hand = [c('H', 10), c('D', 13), c('D', 3)];
    planAddCardsDetailed(hand, 1, cfgS);
    expect(tags).toContain('P1-single-only');
  });
});
