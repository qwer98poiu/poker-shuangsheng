import { describe, it, expect } from 'vitest';
import { Rank, SpecialSuit, Suit, isPointRank } from '../types.js';
import { createCard } from '../model.js';
import { classify } from '../pattern/index.js';
import { aiFollowPlay } from '../ai-latest/index.js';
import {
  bestIsUnbeatable, canAddPoints, canAddPointsWithProvenUnbeatable, secondShouldAvoidFollowing,
} from '../ai-latest/helpers.js';
import type { Card, CardSuit, TrumpDeclaration } from '../types.js';
import type { AIContext, NTTrumpState } from '../ai-latest/types.js';

const cfgH5: TrumpDeclaration = { declarerIndex: 0, trumpSuit: Suit.Hearts, level: 5 };
const cfgNT2: TrumpDeclaration = { declarerIndex: 0, trumpSuit: null, level: 2 };

let idSeq = 0;
function c(s: CardSuit, r: number): Card {
  return createCard(s, r, idSeq++);
}
function bj(): Card { return c(SpecialSuit.Joker, Rank.BigJoker); }
function label(cards: readonly Card[]): string[] {
  return cards.map(x => `${x.suit}${x.rank}`).sort();
}

/** 手工 NT 记牌器：`trumps[p]` 是该玩家仍可能持有的主牌 key（如 'S-2'、'J-16'）。 */
function ntState(opts: {
  trumps?: Record<number, Record<string, number>>;
  playersWithNoTrump?: number[];
  remainingBigJokers?: number;
} = {}): NTTrumpState {
  const rec = opts.trumps ?? {};
  const possibleTrumps: (Record<string, number> | null)[] = [0, 1, 2, 3].map(
    p => rec[p] ?? {},
  );
  possibleTrumps.push(null);
  const max = [0, 1, 2, 3].map(p =>
    Object.values(rec[p] ?? {}).reduce((s, n) => s + n, 0));
  const canHaveBigJoker = [0, 1, 2, 3].map(p => (rec[p]?.['J-16'] ?? 0) > 0);
  const canHaveSmallJoker = [0, 1, 2, 3].map(p => (rec[p]?.['J-15'] ?? 0) > 0);
  const canHaveJoker = canHaveBigJoker.map((x, i) => x || canHaveSmallJoker[i]);
  const noTrump = new Set(opts.playersWithNoTrump
    ?? [0, 1, 2, 3].filter(p => max[p] === 0));
  const F = [false, false, false, false] as const;
  return {
    knownTrumpsPerPlayer: [[], [], [], []],
    playersWithNoTrump: noTrump,
    totalTrumps: 12,
    opponentTrumpCount: 0,
    remainingBigJokers: opts.remainingBigJokers ?? canHaveBigJoker.filter(Boolean).length,
    remainingSmallJokers: canHaveSmallJoker.filter(Boolean).length,
    allUnseenJokersOnOurSide: false,
    allUnseenBigJokersOnOurSide: false,
    possibleTrumps,
    isFullyDetermined: false,
    canFormPair: F,
    canHaveJoker,
    canHaveBigJoker,
    canHaveSmallJoker,
    minTrumpCounts: max as [number, number, number, number],
    maxTrumpCounts: max as [number, number, number, number],
  };
}

function ctxOf(o: {
  cfg: TrumpDeclaration;
  myIndex: number;
  lead: Card[];
  leadPlayerIndex?: number;
  best?: { cards: Card[]; playerIndex: number };
  nt?: NTTrumpState | null;
  attackerPoints?: number;
  isAttacker?: boolean;
}): AIContext {
  const leadPlayerIndex = o.leadPlayerIndex ?? 0;
  // `buildAIContext` 的记牌器把 `possibleTrumps[自己]` 置 null（自己的牌已知）；
  // 手工 fixture 也必须一致，否则会掩盖「用记牌器上界判断自己」的 bug。
  const nt = o.nt
    ? {
      ...o.nt,
      possibleTrumps: o.nt.possibleTrumps.map((r, i) => (i === o.myIndex ? null : r)),
    }
    : null;
  return {
    ...o.cfg,
    myIndex: o.myIndex,
    isDeclarer: false,
    isDeclarerPartner: false,
    isAttacker: o.isAttacker ?? o.myIndex % 2 === 1,
    attackerPoints: o.attackerPoints ?? 0,
    throwPenalties: [0, 0],
    handCounts: [25, 25, 25, 25],
    trickHistory: [],
    reveals: [],
    playCount: o.myIndex >= 0 ? ((o.myIndex - leadPlayerIndex + 4) % 4) : 0,
    leadPlayerIndex,
    trickPlays: [{ cards: o.lead }],
    bestSoFar: o.best ?? { cards: o.lead, playerIndex: leadPlayerIndex },
    ntState: nt,
    bottomCards: [],
    debug: false,
  };
}

function follow(hand: Card[], lead: Card[], suit: CardSuit | null, ctx: AIContext) {
  return aiFollowPlay(hand, lead, suit, ctx);
}

describe('bestIsUnbeatable', () => {
  it('trump throws are always unbeatable', () => {
    const lead = [bj(), c('H', 12), c('H', 11)];
    const ctx = ctxOf({ cfg: cfgH5, myIndex: 1, lead });
    expect(bestIsUnbeatable(ctx, classify(lead, cfgH5))).toBe(true);
  });

  it('big-joker single and pair are unbeatable', () => {
    const single = [bj()];
    expect(bestIsUnbeatable(ctxOf({ cfg: cfgH5, myIndex: 1, lead: single }),
      classify(single, cfgH5))).toBe(true);
    const pair = [bj(), bj()];
    expect(bestIsUnbeatable(ctxOf({ cfg: cfgH5, myIndex: 2, lead: pair }),
      classify(pair, cfgH5))).toBe(true);
  });

  it('off-suit lead without trump memory is not proven unbeatable', () => {
    const lead = [c('S', 14)];
    expect(bestIsUnbeatable(ctxOf({ cfg: cfgH5, myIndex: 1, lead }),
      classify(lead, cfgH5))).toBe(false);
  });

  it('NT: off-suit throw is unbeatable when neither opponent can hold trump', () => {
    const lead = [c('S', 5), c('S', 6), c('S', 7)];
    const ctx = ctxOf({
      cfg: cfgNT2, myIndex: 1, lead,
      nt: ntState({ playersWithNoTrump: [0, 1, 2, 3] }),
    });
    expect(bestIsUnbeatable(ctx, classify(lead, cfgNT2))).toBe(true);
    const unknown = ctxOf({
      cfg: cfgNT2, myIndex: 1, lead,
      nt: ntState({ playersWithNoTrump: [] }),
    });
    expect(bestIsUnbeatable(unknown, classify(lead, cfgNT2))).toBe(false);
  });

  it('NT: level single is max only when opponents cannot hold any joker', () => {
    const lead = [c('H', 2)];
    const noJoker = ctxOf({
      cfg: cfgNT2, myIndex: 2, lead,
      nt: ntState({ trumps: { 0: { 'S-2': 1 }, 1: { 'C-2': 1 }, 2: { 'H-2': 1 } } }),
    });
    expect(bestIsUnbeatable(noJoker, classify(lead, cfgNT2))).toBe(true);
    const bjPossible = ctxOf({
      cfg: cfgNT2, myIndex: 2, lead,
      nt: ntState({ trumps: { 1: { 'J-16': 1 } } }),
    });
    expect(bestIsUnbeatable(bjPossible, classify(lead, cfgNT2))).toBe(false);
  });

  it('NT: small-joker single is max only when no opponent can hold a big joker', () => {
    const lead = [c(SpecialSuit.Joker, Rank.SmallJoker)];
    const safe = ctxOf({ cfg: cfgNT2, myIndex: 2, lead, nt: ntState() });
    expect(bestIsUnbeatable(safe, classify(lead, cfgNT2))).toBe(true);
    const danger = ctxOf({
      cfg: cfgNT2, myIndex: 2, lead,
      nt: ntState({ trumps: { 1: { 'J-16': 1 } } }),
    });
    expect(bestIsUnbeatable(danger, classify(lead, cfgNT2))).toBe(false);
  });

  it('NT: second seat must also check the teammate fourth seat', () => {
    const lead = [c(SpecialSuit.Joker, Rank.SmallJoker)];
    // 我的对手 0/2 不可能有 BJ，但队友 3 可能持有 BJ：对手的领出并非「全场不可盖」。
    const teammateBJ = ctxOf({
      cfg: cfgNT2, myIndex: 1, lead,
      nt: ntState({ trumps: { 3: { 'J-16': 1 } } }),
    });
    expect(bestIsUnbeatable(teammateBJ, classify(lead, cfgNT2))).toBe(true);
    expect(bestIsUnbeatable(teammateBJ, classify(lead, cfgNT2), 'others')).toBe(false);
    const hand = [c('C', 2), c(SpecialSuit.Joker, Rank.SmallJoker)];
    expect(secondShouldAvoidFollowing(hand, classify(lead, cfgNT2), teammateBJ)).toBe(false);
  });
});

describe('second seat avoids points on a proven-unbeatable opponent lead', () => {
  it('probe A: big-joker single lead, hand <=15 -> non-point trump', () => {
    const lead = [bj()];
    const hand = [c('H', 10), c('H', 12), c('S', 2), c('S', 4), c('D', 2), c('D', 4)];
    const ctx = ctxOf({ cfg: cfgH5, myIndex: 1, lead });
    const r = follow(hand, lead, SpecialSuit.Joker, ctx);
    expect(r.cards.length).toBe(1);
    expect(r.cards[0].rank).toBe(Rank.Queen); // ♥Q，不是 ♥10
    expect(secondShouldAvoidFollowing(hand, classify(lead, cfgH5), ctx)).toBe(true);
  });

  it('probe C: big-joker trump throw -> avoid mode', () => {
    const lead = [bj(), c('H', 12), c('H', 11)];
    const hand = [c('H', 5), c('H', 6), c('H', 9), c('H', 13), c('S', 4)];
    // 第 9 档排除分等级牌后，非常主分牌 ♥K 先于常主 ♥5。
    const expected = [c('H', 13), c('H', 6), c('H', 9)];
    const ctx = ctxOf({ cfg: cfgH5, myIndex: 1, lead });
    const r = follow(hand, lead, Suit.Hearts, ctx);
    expect(label(r.cards)).toEqual(label(expected));
    expect(r.reason).toContain('少加分');
  });

  it('probe F: NT off-suit throw, all trumps out -> zero-point fill', () => {
    // 级牌 2 是主牌，领出必须避开它，否则不是纯副牌甩牌。
    const lead = [c('S', 3), c('S', 4), c('S', 6)];
    const hand = [c('S', 5), c('S', 7), c('S', 8), c('S', 9), c('H', 2)];
    const ctx = ctxOf({
      cfg: cfgNT2, myIndex: 1, lead,
      nt: ntState({ playersWithNoTrump: [0, 1, 2, 3] }),
    });
    const r = follow(hand, lead, Suit.Spades, ctx);
    expect(r.cards.every(x => !isPointRank(x.rank))).toBe(true);
    expect(label(r.cards)).toEqual(['S7', 'S8', 'S9']);
  });

  it('NT: second seat does not avoid when only the fourth-seat teammate can beat the SJ lead', () => {
    const cfgNT10: TrumpDeclaration = { declarerIndex: 0, trumpSuit: null, level: 10 };
    const lead = [c(SpecialSuit.Joker, Rank.SmallJoker)];
    const hand = [
      c('C', 10), c(SpecialSuit.Joker, Rank.SmallJoker),
      c('S', 3), c('S', 4), c('D', 3), c('D', 4),
    ];
    // 队友 3 可能持 BJ：“全场不可盖”不成立，第二家不避分，照常出级牌 10。
    const teammateBJ = ctxOf({
      cfg: cfgNT10, myIndex: 1, lead,
      nt: ntState({ trumps: { 3: { 'J-16': 1 } } }),
    });
    const notAvoid = follow(hand, lead, SpecialSuit.Joker, teammateBJ);
    expect(notAvoid.cards[0].rank).toBe(Rank.Ten);

    // 所有人都不可能持 BJ：SJ 领出不可盖，第二家避分；但按无主 avoid 规范，
    // 主牌全在末档、级牌(800)先于小王(900)，所以仍出级牌 10，不用小王换分。
    const noBJ = ctxOf({ cfg: cfgNT10, myIndex: 1, lead, nt: ntState() });
    const avoid = follow(hand, lead, SpecialSuit.Joker, noBJ);
    expect(avoid.cards[0].rank).toBe(Rank.Ten);
    expect(avoid.reason).toContain('少加分');
  });
});

describe('third seat adds on a proven-unbeatable teammate lead', () => {
  it('probe K: big-joker lead -> third seat adds a non-level trump point', () => {
    const lead = [bj()];
    const hand = [c('H', 10), c('H', 12), c('H', 7)];
    const ctx = ctxOf({ cfg: cfgH5, myIndex: 2, lead });
    expect(canAddPointsWithProvenUnbeatable(true, 'third', classify(lead, cfgH5), ctx)).toBe(true);
    const r = follow(hand, lead, SpecialSuit.Joker, ctx);
    expect(r.cards.length).toBe(1);
    expect(r.cards[0].rank).toBe(Rank.Ten); // ♥10，不是 0 分的级牌 ♥Q / ♥7
    expect(r.reason).toContain('加分');
  });

  it('NT small-joker lead -> third seat adds a level-point trump when no BJ remains', () => {
    const cfgNT5: TrumpDeclaration = { declarerIndex: 0, trumpSuit: null, level: 5 };
    const lead = [c(SpecialSuit.Joker, Rank.SmallJoker)];
    // 两张主牌（级牌 ♥5 + 小王）避免落入「唯一可出」的 reason 短路。
    const hand = [
      c('H', 5), c(SpecialSuit.Joker, Rank.SmallJoker),
      c('S', 3), c('S', 4),
    ];
    const ctx = ctxOf({
      cfg: cfgNT5, myIndex: 2, lead,
      nt: ntState({ remainingBigJokers: 0 }),
    });
    // 既有 canAddPoints 不认 SJ 为最大；已证明不可盖（无 BJ）放行第三家加分。
    expect(canAddPoints(true, 'third', classify(lead, cfgNT5), ctx)).toBe(false);
    expect(canAddPointsWithProvenUnbeatable(true, 'third', classify(lead, cfgNT5), ctx)).toBe(true);
    const r = follow(hand, lead, SpecialSuit.Joker, ctx);
    expect(r.cards.length).toBe(1);
    expect(r.cards[0].suit).toBe(Suit.Hearts);
    expect(r.cards[0].rank).toBe(Rank.Five);
    expect(r.reason).toContain('加分');
  });

  it('adds points at 75 after the 70/75 ban removal (proven-unbeatable lead)', () => {
    const lead = [bj()];
    const hand = [c('H', 10), c('H', 12), c('H', 7)];
    const ctx = ctxOf({
      cfg: cfgH5, myIndex: 2, lead, attackerPoints: 75, isAttacker: false,
    });
    const combo = classify(lead, cfgH5);
    // 庄家方、闲家已 75 分：取消 70/75 禁分后，已证明不可盖的领出照常加分。
    expect(canAddPoints(true, 'third', combo, ctx)).toBe(true);
    expect(canAddPointsWithProvenUnbeatable(true, 'third', combo, ctx)).toBe(true);
    expect(follow(hand, lead, SpecialSuit.Joker, ctx).cards[0].rank).toBe(Rank.Ten);
  });
});

describe('NT second seat avoids on an off-suit throw nobody on our side can trump', () => {
  const lead = [c('S', 3), c('S', 4), c('S', 6)];
  const hand = [c('S', 5), c('S', 7), c('S', 8), c('S', 9), c('S', 10)];
  const combo = classify(lead, cfgNT2);

  it('second + fourth cannot trump -> avoid, and the follow picks non-point spades', () => {
    const nt = ntState({
      trumps: { 2: { 'H-2': 2 } }, // 第三家（对手）可能有主，“全场不可盖”不成立
      playersWithNoTrump: [0, 1, 3],
    });
    const ctx = ctxOf({ cfg: cfgNT2, myIndex: 1, lead, nt });
    expect(secondShouldAvoidFollowing(hand, combo, ctx)).toBe(true);
    const r = follow(hand, lead, Suit.Spades, ctx);
    expect(label(r.cards)).toEqual(['S7', 'S8', 'S9']);
  });

  it('does not apply to a single off-suit lead', () => {
    const single = [c('S', 7)];
    const nt = ntState({ trumps: { 2: { 'H-2': 2 } }, playersWithNoTrump: [0, 1, 3] });
    const ctx = ctxOf({ cfg: cfgNT2, myIndex: 1, lead: single, nt });
    expect(secondShouldAvoidFollowing(hand, classify(single, cfgNT2), ctx)).toBe(false);
  });

  it('does not apply when the fourth-seat teammate can trump the throw', () => {
    const nt = ntState({
      trumps: { 2: { 'H-2': 2 }, 3: { 'S-2': 1, 'H-2': 1, 'C-2': 1 } },
      playersWithNoTrump: [0, 1],
    });
    const ctx = ctxOf({ cfg: cfgNT2, myIndex: 1, lead, nt });
    expect(secondShouldAvoidFollowing(hand, combo, ctx)).toBe(false);
  });

  it('does not apply when the second seat is void in the lead suit and can trump the throw', () => {
    const nt = ntState({
      trumps: { 1: { 'S-2': 1, 'H-2': 1, 'C-2': 1 }, 2: { 'H-2': 2 } },
      playersWithNoTrump: [0, 3],
    });
    const ctx = ctxOf({ cfg: cfgNT2, myIndex: 1, lead, nt });
    const voidHand = [c('H', 2), c('H', 2), c('C', 2), c('H', 5), c('H', 6)];
    expect(secondShouldAvoidFollowing(voidHand, combo, ctx)).toBe(false);
  });

  it('second void with actual trumps matching the throw must not avoid', () => {
    // 记牌器 possibleTrumps[自己] 恒 null：必须看实际手牌。三张主牌 H2 H2 C2
    // 能按领出的三张单牌甩牌毙掉，避分条件不能触发。
    const nt = ntState({
      trumps: { 1: { 'H-2': 2, 'C-2': 1 }, 2: { 'H-2': 2 } },
      playersWithNoTrump: [0, 3],
    });
    const ctx = ctxOf({ cfg: cfgNT2, myIndex: 1, lead, nt });
    const hand = [c('H', 2), c('H', 2), c('C', 2), c('H', 5), c('H', 6)];
    expect(secondShouldAvoidFollowing(hand, combo, ctx)).toBe(false);
  });

  it('second with lead-suit cards cannot trump even if it holds trumps -> avoid', () => {
    const nt = ntState({
      trumps: { 1: { 'S-2': 1, 'H-2': 1, 'C-2': 1 }, 2: { 'H-2': 2 } },
      playersWithNoTrump: [0, 3],
    });
    const ctx = ctxOf({ cfg: cfgNT2, myIndex: 1, lead, nt });
    const suitedHand = [c('S', 5), c('S', 7), c('S', 8), c('H', 2), c('H', 2)];
    expect(secondShouldAvoidFollowing(suitedHand, combo, ctx)).toBe(true);
  });
});

describe('big-joker kill by second seat: regression', () => {
  it('third seat (opponent) avoids; fourth seat (teammate) adds', () => {
    const lead = [c('S', 7)];
    const best = { cards: [bj()], playerIndex: 1 };
    const hand = [c('S', 10), c('S', 12), c('H', 2), c('D', 2), c('C', 2)];

    const third = ctxOf({ cfg: cfgH5, myIndex: 2, lead, best });
    expect(follow(hand, lead, Suit.Spades, third).cards[0].rank).toBe(Rank.Queen);

    const fourth = ctxOf({ cfg: cfgH5, myIndex: 3, lead, best });
    expect(follow(hand, lead, Suit.Spades, fourth).cards[0].rank).toBe(Rank.Ten);
  });
});
