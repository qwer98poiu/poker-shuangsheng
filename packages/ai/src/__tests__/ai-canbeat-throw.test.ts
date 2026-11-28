import { describe, it, expect } from 'vitest';
import { Suit } from '../types.js';
import { createCard } from '../model.js';
import { classify, matchPattern } from '../comparing/index.js';
import { canBeat } from '../ai-latest/utils.js';
import type { Card, CardSuit, TrumpDeclaration } from '../types.js';

/**
 * 甩牌领出、比较双方均为主牌（主牌毙副牌甩牌）时，canBeat 必须按引擎的
 * 最长子牌型比较，而不是整手最大点数。领出为副牌，比较的两手全主。
 */
const cfg: TrumpDeclaration = { declarerIndex: 0, trumpSuit: Suit.Hearts, level: 3 };

let idSeq = 0;
function c(s: CardSuit, r: number): Card {
  return createCard(s, r, idSeq++);
}
function ids(cards: readonly Card[]): string[] {
  return cards.map(x => `${x.suit}${x.rank}`).sort();
}
function bestOf(cards: Card[]): { cards: Card[]; playerIndex: number } {
  return { cards, playerIndex: 1 };
}

/** 副牌甩牌领出 S9 S9 S8：对子 9 + 单张 8。 */
function leadPair8(): Card[] {
  return [c('S', 9), c('S', 9), c('S', 8)];
}

/** 副牌甩牌领出 S9 S9 S8 S8 S7：拖拉机 9-8 + 单张 7。 */
function leadTractor(): Card[] {
  return [c('S', 9), c('S', 9), c('S', 8), c('S', 8), c('S', 7)];
}

describe('canBeat: trump killing an off-suit throw uses the engine compare key', () => {
  it('T1 pair component: candidate wins even though its max card is lower', () => {
    const lead = leadPair8();
    const best = bestOf([c('H', 7), c('H', 7), c('H', 14)]);
    const cand = [c('H', 8), c('H', 8), c('H', 6)];
    expect(classify(lead, cfg).type).toBe('throw');
    expect(matchPattern(lead, best.cards, cfg)).toBe(true);
    expect(matchPattern(lead, cand, cfg)).toBe(true);
    expect(ids(best.cards)).toEqual(['H14', 'H7', 'H7']);
    expect(canBeat(cand, best, lead, cfg)).toBe(true);
  });

  it('T2 pair component: candidate loses even though its max card is higher', () => {
    const lead = leadPair8();
    const best = bestOf([c('H', 13), c('H', 13), c('H', 6)]);
    const cand = [c('H', 7), c('H', 7), c('H', 14)];
    expect(matchPattern(lead, best.cards, cfg)).toBe(true);
    expect(matchPattern(lead, cand, cfg)).toBe(true);
    expect(canBeat(cand, best, lead, cfg)).toBe(false);
  });

  it('T3 tractor component: candidate wins on the tractor, not on the single', () => {
    const lead = leadTractor();
    const best = bestOf([c('H', 10), c('H', 10), c('H', 9), c('H', 9), c('H', 14)]);
    const cand = [c('H', 11), c('H', 11), c('H', 12), c('H', 12), c('H', 2)];
    expect(classify(lead, cfg).type).toBe('throw');
    expect(matchPattern(lead, best.cards, cfg)).toBe(true);
    expect(matchPattern(lead, cand, cfg)).toBe(true);
    expect(canBeat(cand, best, lead, cfg)).toBe(true);
  });

  it('T4 tractor component: candidate loses on the tractor, not on the single', () => {
    const lead = leadTractor();
    const best = bestOf([c('H', 11), c('H', 11), c('H', 12), c('H', 12), c('H', 2)]);
    const cand = [c('H', 10), c('H', 10), c('H', 9), c('H', 9), c('H', 14)];
    expect(matchPattern(lead, best.cards, cfg)).toBe(true);
    expect(matchPattern(lead, cand, cfg)).toBe(true);
    expect(canBeat(cand, best, lead, cfg)).toBe(false);
  });

  it('T5 equal compare key does not beat', () => {
    const lead = leadPair8();
    const best = bestOf([c('H', 8), c('H', 8), c('H', 6)]);
    const cand = [c('H', 8), c('H', 8), c('H', 7)];
    expect(matchPattern(lead, best.cards, cfg)).toBe(true);
    expect(matchPattern(lead, cand, cfg)).toBe(true);
    expect(canBeat(cand, best, lead, cfg)).toBe(false);
  });

  it('T6 incomplete follow falls back to the unit max-rank logic', () => {
    const lead = leadPair8();
    const best = bestOf([c('H', 13), c('H', 13), c('H', 6)]);
    const cand = [c('H', 12), c('H', 12)];
    expect(cand.length).toBeLessThan(lead.length);
    expect(canBeat(cand, best, lead, cfg)).toBe(false);
  });
});
