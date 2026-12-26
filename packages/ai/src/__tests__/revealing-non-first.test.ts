import { describe, it, expect } from 'vitest';
import { Rank, Suit } from '../types.js';
import type { Card, CardSuit } from '../types.js';
import { createCard } from '../model.js';
import { aiTryReveal, chooseNonFirstReveal, DEFAULT_NON_FIRST_REVEAL_OPTIONS } from '../ai-latest/index.js';
import { handSeed } from '../ai-latest/reveal-policy.js';

const LEVEL = 5;

function nonLevelCards(suit: CardSuit, count: number, startIdx = 0): Card[] {
  const ranks = [Rank.Three, Rank.Four, Rank.Six, Rank.Seven, Rank.Eight, Rank.Nine];
  return Array.from({ length: count }, (_, i) => createCard(suit, ranks[i % ranks.length], startIdx + i));
}

describe('非首局亮主：默认等待与最长非级牌花色', () => {
  it('非首局单张级牌且非级牌不足阈值 → 等待，不立即亮', () => {
    const hand = [createCard(Suit.Spades, LEVEL, 0), ...nonLevelCards(Suit.Spades, 3)];
    expect(aiTryReveal(hand, hand, 1, LEVEL, null, { isFirstHand: false })).toBeNull();
  });

  it('非首局达到 4 张非级牌 → 亮该花色', () => {
    const hand = [createCard(Suit.Spades, LEVEL, 0), ...nonLevelCards(Suit.Spades, 4)];
    expect(aiTryReveal(hand, hand, 1, LEVEL, null, { isFirstHand: false })?.suit).toBe(Suit.Spades);
  });

  it('多门可亮时按非级牌长度选，级牌本身不算长度', () => {
    // 黑桃：级牌对(2 张) + 1 张非级；红桃：单级牌 + 4 张非级 → 应选红桃
    const hand = [
      createCard(Suit.Spades, LEVEL, 0),
      createCard(Suit.Spades, LEVEL, 1),
      ...nonLevelCards(Suit.Spades, 1),
      createCard(Suit.Hearts, LEVEL, 0),
      ...nonLevelCards(Suit.Hearts, 4),
    ];
    expect(aiTryReveal(hand, hand, 1, LEVEL, null, { isFirstHand: false })?.suit).toBe(Suit.Hearts);
  });

  it('最后一张牌仍无人亮 → 即使不足阈值也亮最长的合法花色', () => {
    const hand: Card[] = [
      createCard(Suit.Spades, LEVEL, 0),
      ...nonLevelCards(Suit.Spades, 1),
      ...nonLevelCards(Suit.Hearts, 23, 10),
    ];
    expect(hand).toHaveLength(25);
    expect(aiTryReveal(hand, hand, 1, LEVEL, null, { isFirstHand: false })?.suit).toBe(Suit.Spades);
  });
});

describe('非首局亮主：反主只换更长的花色', () => {
  it('对手亮的花色比自己的对子花色更长 → 不反', () => {
    const hand = [
      createCard(Suit.Hearts, LEVEL, 0),
      createCard(Suit.Hearts, LEVEL, 1),
      ...nonLevelCards(Suit.Hearts, 1),
      ...nonLevelCards(Suit.Spades, 3),
    ];
    const result = aiTryReveal(hand, hand, 1, LEVEL, {
      playerIndex: 0, suit: Suit.Spades, strength: 1,
    }, { isFirstHand: false });
    expect(result).toBeNull();
  });

  it('自己的对子花色严格更长 → 反主', () => {
    const hand = [
      createCard(Suit.Hearts, LEVEL, 0),
      createCard(Suit.Hearts, LEVEL, 1),
      ...nonLevelCards(Suit.Hearts, 3),
      ...nonLevelCards(Suit.Spades, 2),
    ];
    const result = aiTryReveal(hand, hand, 1, LEVEL, {
      playerIndex: 0, suit: Suit.Spades, strength: 1,
    }, { isFirstHand: false });
    expect(result?.suit).toBe(Suit.Hearts);
  });

  it('同长度不反（张数目标下无收益）', () => {
    const hand = [
      createCard(Suit.Hearts, LEVEL, 0),
      createCard(Suit.Hearts, LEVEL, 1),
      ...nonLevelCards(Suit.Hearts, 2),
      ...nonLevelCards(Suit.Spades, 2),
    ];
    expect(aiTryReveal(hand, hand, 1, LEVEL, {
      playerIndex: 0, suit: Suit.Spades, strength: 1,
    }, { isFirstHand: false })).toBeNull();
  });
});

describe('非首局亮主：无主与自保', () => {
  it('纯张数目标下只有对王、无有主候选时不主动亮无主', () => {
    const hand = [
      createCard('J', Rank.BigJoker, 0),
      createCard('J', Rank.BigJoker, 1),
    ];
    expect(aiTryReveal(hand, hand, 1, LEVEL, null, { isFirstHand: false })).toBeNull();
  });

  it('有长花色候选时即使有对王也不亮无主', () => {
    const hand = [
      createCard('J', Rank.BigJoker, 0),
      createCard('J', Rank.BigJoker, 1),
      createCard(Suit.Clubs, LEVEL, 0),
      ...nonLevelCards(Suit.Clubs, 4),
    ];
    expect(aiTryReveal(hand, hand, 1, LEVEL, null, { isFirstHand: false })?.suit).toBe(Suit.Clubs);
  });

  it('自己亮单张且同花色有对子 → 自保到对子', () => {
    const hand = [
      createCard(Suit.Hearts, LEVEL, 0),
      createCard(Suit.Hearts, LEVEL, 1),
      ...nonLevelCards(Suit.Hearts, 2),
    ];
    const result = aiTryReveal(hand, hand, 1, LEVEL, {
      playerIndex: 1, suit: Suit.Hearts, strength: 1,
    }, { isFirstHand: false });
    expect(result?.suit).toBe(Suit.Hearts);
    expect(result?.reason).toContain('自保');
  });
});

describe('首局亮主保持原策略', () => {
  it('首局上下文仍立即亮/亮无主', () => {
    const single = [createCard(Suit.Diamonds, LEVEL, 0)];
    expect(aiTryReveal(single, single, 1, LEVEL, null, { isFirstHand: true })?.suit)
      .toBe(Suit.Diamonds);
    const jokers = [
      createCard('J', Rank.BigJoker, 0),
      createCard('J', Rank.BigJoker, 1),
    ];
    expect(aiTryReveal(jokers, jokers, 1, LEVEL, null, { isFirstHand: true })?.suit).toBeNull();
  });
});

describe('非首局亮主：发牌结束（末张）反无主', () => {
  const OPP_HEARTS = { playerIndex: 1, suit: Suit.Hearts, strength: 1 };
  const END_CONTEXT = { isFirstHand: false, dealIndex: 99 };

  function endgameHand(opts: {
    bigJokers?: number;
    smallJokers?: number;
    levelCards?: number;
    levelSuit?: CardSuit;
    currentNonLevel: number;
  }): Card[] {
    const cards: Card[] = [];
    let id = 0;
    for (let i = 0; i < (opts.bigJokers ?? 0); i++) cards.push(createCard('J', Rank.BigJoker, id++));
    for (let i = 0; i < (opts.smallJokers ?? 0); i++) cards.push(createCard('J', Rank.SmallJoker, id++));
    for (let i = 0; i < (opts.levelCards ?? 0); i++) {
      cards.push(createCard(opts.levelSuit ?? Suit.Clubs, LEVEL, id++));
    }
    const ranks = [Rank.Three, Rank.Four, Rank.Six, Rank.Seven, Rank.Eight, Rank.Nine];
    for (let i = 0; i < opts.currentNonLevel; i++) cards.push(createCard(Suit.Hearts, ranks[i % ranks.length], id++));
    const suits = [Suit.Spades, Suit.Diamonds, Suit.Clubs];
    for (let i = 0; cards.length < 25; i++) {
      cards.push(createCard(suits[i % suits.length], ranks[i % ranks.length], id++));
    }
    return cards;
  }

  it('条件满足：对手亮主、常主3张、当前主花色非级牌5张 → 反无主', () => {
    const hand = endgameHand({ bigJokers: 2, levelCards: 1, currentNonLevel: 5 });
    expect(hand).toHaveLength(25);
    const result = aiTryReveal(hand, hand, 0, LEVEL, OPP_HEARTS, END_CONTEXT);
    expect(result?.suit).toBeNull();
    expect(result?.reason).toContain('反无主');
  });

  it('未到发牌结束（dealIndex 98）不反无主', () => {
    const hand = endgameHand({ bigJokers: 2, levelCards: 1, currentNonLevel: 5 });
    expect(aiTryReveal(hand, hand, 0, LEVEL, OPP_HEARTS, {
      isFirstHand: false, dealIndex: 98,
    })).toBeNull();
  });

  it('常主不足（仅对王共2张）不反无主', () => {
    const hand = endgameHand({ bigJokers: 2, currentNonLevel: 5 });
    expect(aiTryReveal(hand, hand, 0, LEVEL, OPP_HEARTS, END_CONTEXT)).toBeNull();
  });

  it('当前主花色非级牌6张且手牌种子为偶数 → 反无主', () => {
    const hand = endgameHand({ bigJokers: 2, levelCards: 1, levelSuit: Suit.Clubs, currentNonLevel: 6 });
    expect(handSeed(hand) & 1).toBe(0);
    const result = aiTryReveal(hand, hand, 0, LEVEL, OPP_HEARTS, END_CONTEXT);
    expect(result?.suit).toBeNull();
    expect(result?.reason).toContain('手牌种子偶');
  });

  it('当前主花色非级牌6张且手牌种子为奇数 → 不反无主', () => {
    const hand = endgameHand({ bigJokers: 2, levelCards: 1, levelSuit: Suit.Diamonds, currentNonLevel: 6 });
    expect(handSeed(hand) & 1).toBe(1);
    expect(aiTryReveal(hand, hand, 0, LEVEL, OPP_HEARTS, END_CONTEXT)).toBeNull();
  });

  it('当前主花色非级牌7张（种子为偶数）→ 超过半档上限，不反无主', () => {
    const hand = endgameHand({ bigJokers: 2, levelCards: 1, levelSuit: Suit.Clubs, currentNonLevel: 7 });
    expect(handSeed(hand) & 1).toBe(0);
    expect(aiTryReveal(hand, hand, 0, LEVEL, OPP_HEARTS, END_CONTEXT)).toBeNull();
  });

  it('当前主花色非级牌5张且手牌种子为奇数 → 仍总是反无主', () => {
    const hand = endgameHand({ bigJokers: 2, levelCards: 1, levelSuit: Suit.Diamonds, currentNonLevel: 5 });
    expect(handSeed(hand) & 1).toBe(1);
    const result = aiTryReveal(hand, hand, 0, LEVEL, OPP_HEARTS, END_CONTEXT);
    expect(result?.suit).toBeNull();
    expect(result?.reason).not.toContain('手牌种子');
  });

  it('手牌种子只依赖规范化多重集合，忽略顺序与副本 id', () => {
    const hand = endgameHand({ bigJokers: 2, levelCards: 1, levelSuit: Suit.Diamonds, currentNonLevel: 6 });
    expect(handSeed(hand)).toBe(1691089671);
    const reordered = [...hand].reverse().map((c, i) => ({ ...c, id: `copy-${i}` }));
    expect(handSeed(reordered)).toBe(1691089671);
  });

  it('省略 halfMaxCurrentNonLevel 时6张不反无主', () => {
    const hand = endgameHand({ bigJokers: 2, levelCards: 1, levelSuit: Suit.Clubs, currentNonLevel: 6 });
    const options = {
      ...DEFAULT_NON_FIRST_REVEAL_OPTIONS,
      counterNT: { minCommonTrumps: 3, maxCurrentNonLevel: 5, opponentOnly: true },
    };
    expect(chooseNonFirstReveal(hand, 0, LEVEL, OPP_HEARTS, options, END_CONTEXT)).toBeNull();
  });

  it('队友亮主不反无主', () => {
    const hand = endgameHand({ bigJokers: 2, levelCards: 1, currentNonLevel: 5 });
    const result = aiTryReveal(hand, hand, 0, LEVEL, {
      playerIndex: 2, suit: Suit.Hearts, strength: 1,
    }, END_CONTEXT);
    expect(result).toBeNull();
  });

  it('自己的当前亮主不能自反成无主', () => {
    const hand = endgameHand({ bigJokers: 2, levelCards: 1, currentNonLevel: 5 });
    const result = aiTryReveal(hand, hand, 0, LEVEL, {
      playerIndex: 0, suit: Suit.Hearts, strength: 1,
    }, END_CONTEXT);
    expect(result).toBeNull();
  });

  it('当前主已为无主时不重复反无主', () => {
    const hand = endgameHand({ bigJokers: 2, levelCards: 1, currentNonLevel: 5 });
    const result = aiTryReveal(hand, hand, 0, LEVEL, {
      playerIndex: 1, suit: null, strength: 3,
    }, END_CONTEXT);
    expect(result).toBeNull();
  });

  it('对小王反对手对级牌（力量3 > 2）→ 反无主', () => {
    const hand = endgameHand({ smallJokers: 2, levelCards: 1, currentNonLevel: 5 });
    const result = aiTryReveal(hand, hand, 0, LEVEL, {
      playerIndex: 1, suit: Suit.Hearts, strength: 2,
    }, END_CONTEXT);
    expect(result?.suit).toBeNull();
    expect(result?.reason).toContain('反无主');
  });

  it('存在严格更长的有主候选时优先反有主', () => {
    const hand = [
      createCard('J', Rank.BigJoker, 0),
      createCard('J', Rank.BigJoker, 1),
      createCard(Suit.Spades, LEVEL, 2),
      createCard(Suit.Spades, LEVEL, 3),
      ...nonLevelCards(Suit.Hearts, 5, 100),
      ...nonLevelCards(Suit.Spades, 6, 200),
      ...nonLevelCards(Suit.Diamonds, 10, 300),
    ];
    expect(hand).toHaveLength(25);
    const result = aiTryReveal(hand, hand, 0, LEVEL, OPP_HEARTS, END_CONTEXT);
    expect(result?.suit).toBe(Suit.Spades);
  });

  it('counterNT 阈值可通过选项覆盖', () => {
    const hand = endgameHand({ bigJokers: 2, levelCards: 1, currentNonLevel: 5 });
    const options = {
      ...DEFAULT_NON_FIRST_REVEAL_OPTIONS,
      counterNT: { minCommonTrumps: 4, maxCurrentNonLevel: 5, opponentOnly: true },
    };
    expect(chooseNonFirstReveal(hand, 0, LEVEL, OPP_HEARTS, options, END_CONTEXT)).toBeNull();
    expect(chooseNonFirstReveal(
      hand, 0, LEVEL, OPP_HEARTS, DEFAULT_NON_FIRST_REVEAL_OPTIONS, END_CONTEXT,
    )?.suit).toBeNull();
  });
});
