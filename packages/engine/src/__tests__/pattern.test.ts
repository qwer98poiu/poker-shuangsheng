import { describe, it, expect } from 'vitest';
import { Suit } from '../types.js';
import { createCard } from '../model.js';
import { classify, detectTractors, findAllPairs } from '../pattern/index.js';
import type { CardSuit, TrumpDeclaration } from '../types.js';

const trump5: TrumpDeclaration = { declarerIndex: 0, trumpSuit: Suit.Spades, level: 5 };
const nt2: TrumpDeclaration = { declarerIndex: 0, trumpSuit: null, level: 2 };

function c(suit: CardSuit, rank: number, idx: number) {
  return createCard(suit, rank, idx);
}

describe('Pattern — classify', () => {
  it('single', () => expect(classify([c('H', 14, 0)], trump5).type).toBe('single'));
  // pairCount 只数独立对子：单张不是对子，恒为 0。若单张返回 1，「领出是否
  // 强制跟牌者出对」的判据（pairCount > 0 || hasTractor）对单张即误判为真。
  it('single 的 pairCount = 0（不是占位 1）', () => {
    const r = classify([c('H', 14, 0)], trump5);
    expect(r.pairCount).toBe(0);
    expect(r.tractors).toEqual([]);
    expect(r.hasTractor).toBe(false);
  });
  it('pair', () => {
    const r = classify([c('H', 14, 0), c('H', 14, 1)], trump5);
    expect(r.type).toBe('pair');
    expect(r.pairCount).toBe(1);
  });
  it('simple same-suit tractor', () => {
    const cards = [c('S', 14, 0), c('S', 14, 1), c('S', 13, 2), c('S', 13, 3)];
    const r = classify(cards, trump5);
    expect(r.type).toBe('tractor');
    expect(r.tractors).toHaveLength(1);
    expect(r.tractors[0].pairCount).toBe(2);
  });
  it('throw with standalone pairs', () => {
    const cards = [c('H', 14, 0), c('H', 14, 1), c('H', 10, 2)];
    const r = classify(cards, trump5);
    expect(r.type).toBe('throw');
    expect(r.pairCount).toBe(1);
    expect(r.hasTractor).toBe(false);
  });
});

describe('Pattern — tractors', () => {
  it('BJ+SJ is tractor', () => {
    const t = detectTractors([c('J', 16, 0), c('J', 16, 1), c('J', 15, 2), c('J', 15, 3)], trump5);
    expect(t.length).toBeGreaterThan(0);
  });
  it('SJ+TrumpLevel is tractor', () => {
    const t = detectTractors([c('J', 15, 0), c('J', 15, 1), c('S', 5, 2), c('S', 5, 3)], trump5);
    expect(t.length).toBeGreaterThan(0);
  });
  it('TrumpLevel+OffSuitLevel is tractor', () => {
    const t = detectTractors([c('S', 5, 0), c('S', 5, 1), c('H', 5, 2), c('H', 5, 3)], trump5);
    expect(t.length).toBeGreaterThan(0);
  });
  it('OffSuitLevel+TrumpA is tractor', () => {
    const t = detectTractors([c('H', 5, 0), c('H', 5, 1), c('S', 14, 2), c('S', 14, 3)], trump5);
    expect(t.length).toBeGreaterThan(0);
  });
  it('SJ+Level pair is tractor (NT mode)', () => {
    const t = detectTractors([c('J', 15, 0), c('J', 15, 1), c('H', 2, 2), c('H', 2, 3)], nt2);
    expect(t.length).toBeGreaterThan(0);
  });
  it('BJ+SJ+Level is tractor (NT mode)', () => {
    const t = detectTractors([
      c('J', 16, 0), c('J', 16, 1),
      c('J', 15, 2), c('J', 15, 3),
      c('H', 2, 4), c('H', 2, 5),
    ], nt2);
    expect(t.some(tr => tr.length >= 6)).toBe(true);
  });
  it('two level pairs are NOT a tractor (NT)', () => {
    const t = detectTractors([c('H', 2, 0), c('H', 2, 1), c('S', 2, 2), c('S', 2, 3)], nt2);
    expect(t).toHaveLength(0);
  });
  it('Trumplevel+TrumpleA is NOT a tractor', () => {
    const t = detectTractors([c('S', 5, 0), c('S', 5, 1), c('S', 14, 2), c('S', 14, 3)], trump5);
    expect(t).toHaveLength(0);
  });
  it('skipping level card counts as tractor', () => {
    const t = detectTractors([c('S', 6, 0), c('S', 6, 1), c('S', 4, 2), c('S', 4, 3)], trump5);
    expect(t.length).toBeGreaterThan(0);
  });
  it('non-consecutive is NOT a tractor', () => {
    const t = detectTractors([c('H', 14, 0), c('H', 14, 1), c('H', 10, 2), c('H', 10, 3)], trump5);
    expect(t).toHaveLength(0);
  });
  it('off-level pair + trump A/K merges into a 3-pair tractor', () => {
    // 修复前：crossGroup 链（红桃5+黑桃AA）排在同花色链之后，无法吸收
    // 共享 AA 的 AAKK（mergeChains 锚链尾部黑桃K 与红桃5 不同花色）
    // → 以跨组为基底的 3 连对漏检
    const t = detectTractors([c('H', 5, 0), c('H', 5, 1), c('S', 14, 2), c('S', 14, 3), c('S', 13, 4), c('S', 13, 5)], trump5);
    const six = t.find(x => x.length === 6);
    expect(six?.map(c => c.id).sort()).toEqual(['H-5-0', 'H-5-1', 'S-13-4', 'S-13-5', 'S-14-2', 'S-14-3']);
  });
});

describe('Pattern — findAllPairs order', () => {
  // 排序键是花色字符（C < D < H < J < S，与历史 localeCompare 等价），
  // 同花色内按点数降序。顺序会进入 Components.pairs，影响后续选中哪一对。
  it('groups by suit C<D<H<S then rank descending', () => {
    const pairs = findAllPairs([
      c('S', 5, 0), c('S', 5, 1),
      c('H', 5, 2), c('H', 5, 3),
      c('C', 14, 4), c('C', 14, 5),
      c('D', 5, 6), c('D', 5, 7),
      c('S', 14, 8), c('S', 14, 9),
    ]);
    expect(pairs.map(p => `${p[0].suit}${p[0].rank}`))
      .toEqual(['C14', 'D5', 'H5', 'S14', 'S5']);
  });
});
