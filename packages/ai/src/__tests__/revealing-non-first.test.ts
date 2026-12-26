import { describe, it, expect } from 'vitest';
import { Rank, Suit } from '../types.js';
import type { Card, CardSuit } from '../types.js';
import { createCard } from '../model.js';
import { aiTryReveal } from '../ai-latest/index.js';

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
