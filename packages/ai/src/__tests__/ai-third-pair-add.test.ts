/**
 * P1：第三家、领出含对（不含拖拉机）且第二家没盖过 → 应加分，允许为分盖过队友。
 */
import { describe, it, expect } from 'vitest';
import { Suit } from '../types.js';
import { createCard } from '../model.js';
import { classify } from '../pattern/index.js';
import { validateFollow } from '../following/index.js';
import { aiFollowPlay } from '../ai-latest/index.js';
import type { Card, CardSuit, TrumpDeclaration } from '../types.js';
import type { AIContext } from '../ai-latest/types.js';

const cfg2: TrumpDeclaration = { declarerIndex: 0, trumpSuit: Suit.Spades, level: 2 };

function c(s: CardSuit, r: number, i: number): Card { return createCard(s, r, i); }

function thirdWin(lead: Card[], over: Partial<AIContext> = {}): AIContext {
  return {
    declarerIndex: 0, trumpSuit: cfg2.trumpSuit, level: cfg2.level,
    myIndex: 2, isDeclarer: false, isDeclarerPartner: false,
    isAttacker: false, attackerPoints: 0, throwPenalties: [0, 0],
    handCounts: [25, 25, 25, 25], trickHistory: [], reveals: [],
    playCount: 2, leadPlayerIndex: 0, trickPlays: [],
    bestSoFar: { cards: lead, playerIndex: 0 },
    ntState: null, bottomCards: [], debug: false,
    ...over,
  };
}

function play(hand: Card[], lead: Card[]): Card[] {
  const ctx = thirdWin(lead);
  const r = aiFollowPlay(hand, lead, lead[0].suit as CardSuit, ctx);
  const vr = validateFollow(r.cards, hand, lead, classify(lead, cfg2), lead[0].suit as CardSuit, cfg2);
  expect(vr.valid).toBe(true);
  return r.cards;
}

describe('P1 第三家领出含对加分', () => {
  it('副牌对子：队友当前最大，优先分对（允许盖过队友）', () => {
    const lead = [c('H', 9, 200), c('H', 9, 201)];
    const hand = [
      c('H', 3, 0), c('H', 3, 1),
      c('H', 10, 2), c('H', 10, 3),
      c('H', 4, 4), c('H', 6, 5),
    ];
    expect(play(hand, lead).map(x => x.id).sort()).toEqual(['H-10-2', 'H-10-3']);
  });

  it('副牌对子：没有分对时仍按原规则跟非分对，不为分拆对', () => {
    const lead = [c('H', 9, 200), c('H', 9, 201)];
    const hand = [
      c('H', 3, 0), c('H', 3, 1),
      c('H', 10, 2), c('H', 4, 3), c('H', 6, 4),
    ];
    expect(play(hand, lead).map(x => x.id).sort()).toEqual(['H-3-0', 'H-3-1']);
  });

  it('副牌含对甩牌：分对 + 分单，优先带分', () => {
    const lead = [c('H', 9, 200), c('H', 9, 201), c('H', 4, 202)];
    const hand = [
      c('H', 10, 0), c('H', 10, 1),
      c('H', 5, 2), c('H', 3, 3), c('H', 6, 4),
    ];
    expect(play(hand, lead).map(x => x.id).sort()).toEqual(['H-10-0', 'H-10-1', 'H-5-2']);
  });

  it('无分可加时保持原规则（非分对仍出最小对）', () => {
    const lead = [c('H', 9, 200), c('H', 9, 201)];
    const hand = [
      c('H', 3, 0), c('H', 3, 1),
      c('H', 4, 2), c('H', 6, 3), c('H', 7, 4),
    ];
    expect(play(hand, lead).map(x => x.id).sort()).toEqual(['H-3-0', 'H-3-1']);
  });

  it('缺门对子：垫副牌分牌，不盖过队友', () => {
    const lead = [c('H', 9, 200), c('H', 9, 201)];
    const hand = [
      c('D', 10, 0), c('D', 5, 1),
      c('C', 3, 2), c('C', 4, 3),
      c('S', 3, 4), c('S', 4, 5),
    ];
    expect(play(hand, lead).map(x => x.id).sort()).toEqual(['D-10-0', 'D-5-1']);
  });
});

describe('阶段C：P1 对子/填充分支按 add/full 候选实际跨档选择', () => {
  const pairLead = [c('H', 12, 200), c('H', 12, 201), c('H', 6, 202), c('H', 6, 203)];
  const pairHand = [
    c('H', 13, 0), c('H', 13, 1),   // K 分对
    c('H', 11, 2), c('H', 11, 3),   // J 独立非分对（add）
    c('H', 3, 4), c('H', 3, 5), c('H', 4, 6), c('H', 4, 7), // 3-4 拖拉机（full）
  ];

  it('对子槽：近 40 台阶但 full 同分不跨档 → 保持 add 独立对（K + J）', () => {
    const ctx = thirdWin(pairLead, { isAttacker: true, attackerPoints: 35 });
    const r = aiFollowPlay(pairHand, pairLead, Suit.Hearts, ctx);
    const vr = validateFollow(r.cards, pairHand, pairLead, classify(pairLead, cfg2), Suit.Hearts, cfg2);
    expect(vr.valid).toBe(true);
    expect(r.cards.map(x => x.id).sort()).toEqual(['H-11-2', 'H-11-3', 'H-13-0', 'H-13-1']);
  });

  it('对子槽：庄家方只用 add，不因近台阶选 full 结构', () => {
    const ctx = thirdWin(pairLead, { isAttacker: false, attackerPoints: 35 });
    const r = aiFollowPlay(pairHand, pairLead, Suit.Hearts, ctx);
    const vr = validateFollow(r.cards, pairHand, pairLead, classify(pairLead, cfg2), Suit.Hearts, cfg2);
    expect(vr.valid).toBe(true);
    expect(r.cards.map(x => x.id).sort()).toEqual(['H-11-2', 'H-11-3', 'H-13-0', 'H-13-1']);
  });

  const trumpLead = [c('S', 3, 200), c('S', 3, 201), c('S', 4, 202)];
  const trumpHand = [
    c('S', 10, 0), c('S', 10, 1),   // 对子槽固定 10 对（20 分）
    c('S', 5, 2), c('S', 5, 3),     // full 拆 5 对补 5 分
    c('S', 6, 4),                   // add 非分单张
  ];

  it('主牌含对甩牌填充：远离 40 台阶但 full 拆 5 对补分实际跨档 → 出 ♠5', () => {
    const ctx = thirdWin(trumpLead, { isAttacker: true, attackerPoints: 15 });
    const r = aiFollowPlay(trumpHand, trumpLead, null, ctx);
    const vr = validateFollow(r.cards, trumpHand, trumpLead, classify(trumpLead, cfg2), null, cfg2);
    expect(vr.valid).toBe(true);
    expect(r.cards.map(x => x.id).sort()).toEqual(['S-10-0', 'S-10-1', 'S-5-2']);
  });

  it('主牌含对甩牌填充：近 40 台阶但 full 只补到同档 → 保持 add 非分单张', () => {
    const ctx = thirdWin(trumpLead, { isAttacker: true, attackerPoints: 30 });
    const r = aiFollowPlay(trumpHand, trumpLead, null, ctx);
    const vr = validateFollow(r.cards, trumpHand, trumpLead, classify(trumpLead, cfg2), null, cfg2);
    expect(vr.valid).toBe(true);
    expect(r.cards.map(x => x.id).sort()).toEqual(['S-10-0', 'S-10-1', 'S-6-4']);
  });
});
