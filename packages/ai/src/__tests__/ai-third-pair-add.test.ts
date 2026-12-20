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

function thirdWin(lead: Card[]): AIContext {
  return {
    declarerIndex: 0, trumpSuit: cfg2.trumpSuit, level: cfg2.level,
    myIndex: 2, isDeclarer: false, isDeclarerPartner: false,
    isAttacker: false, attackerPoints: 0, throwPenalties: [0, 0],
    handCounts: [25, 25, 25, 25], trickHistory: [], reveals: [],
    playCount: 2, leadPlayerIndex: 0, trickPlays: [],
    bestSoFar: { cards: lead, playerIndex: 0 },
    ntState: null, bottomCards: [], debug: false,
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
