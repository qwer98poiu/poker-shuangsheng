import { describe, it, expect } from 'vitest';
import { createCard, createFullDeck, sortHand } from '@poker/engine';
import type { Card, CardSuit, TrumpDeclaration } from '@poker/engine';
import {
  HAND_ROW_MAX, groupHand, handGroupKey, splitHandRows, handOverlap, suitVariantCardIds,
} from '../components/game/handLayout.js';

let uid = 0;
const c = (s: CardSuit, r: number): Card => createCard(s, r, uid++);
const pair = (s: CardSuit, r: number): Card[] => [c(s, r), c(s, r)];

/** 主♠、级牌 5 的配置；手牌按引擎显示序排好再交给人手断行。 */
const trumpS5: TrumpDeclaration = { declarerIndex: 0, trumpSuit: 'S', level: 5 };
const nt5: TrumpDeclaration = { declarerIndex: 0, trumpSuit: null, level: 5 };

const isPairCut = (cards: readonly Card[], k: number): boolean =>
  cards[k - 1].suit === cards[k].suit && cards[k - 1].rank === cards[k].rank;

describe('groupHand — 按显示序分组（主牌 / S / H / C / D）', () => {
  it('无主局：王与级牌同属主牌组，按 SHCD 排在 S/H/C/D 之前', () => {
    const hand = sortHand([
      c('S', 2), c('H', 5), c('C', 9), c('H', 9),
      c('J', 16), c('J', 15), c('S', 5), c('C', 5),
    ], nt5);
    const groups = groupHand(hand, nt5);
    expect(groups.map(g => g.key)).toEqual(['trump', 'S', 'H', 'C']);
    expect(groups[0].cards.map(x => `${x.suit}${x.rank}`))
      .toEqual(['J16', 'J15', 'S5', 'H5', 'C5']);
    expect(groups[1].cards.map(x => `${x.suit}${x.rank}`)).toEqual(['S2']);
    expect(groups[2].cards.map(x => `${x.suit}${x.rank}`)).toEqual(['H9']);
  });

  it('有主局：主花色整组归入主牌组，其余三门保持 SHCD 序', () => {
    const hand = sortHand([
      c('S', 2), c('S', 14), c('H', 2), c('C', 14), c('D', 9),
    ], trumpS5);
    expect(groupHand(hand, trumpS5).map(g => g.key)).toEqual(['trump', 'H', 'C', 'D']);
    expect(handGroupKey(c('S', 14), trumpS5)).toBe('trump');
    expect(handGroupKey(c('H', 14), trumpS5)).toBe('H');
  });
});

describe('handOverlap — 单行手牌重叠按宽度收紧', () => {
  it('常态重叠 34px（露出 36px）：25/27 张在横版 1040 内不变', () => {
    expect(handOverlap(25, 1040)).toBe(34); // floor(970/24)=40 → 步长上限 36
    expect(handOverlap(27, 1040)).toBe(34); // floor(970/26)=37 → 上限 36
    expect(handOverlap(18, 696)).toBe(34);  // 竖版单行 18 张: floor(626/17)=36
  });

  it('33 张（庄家拿底后）收紧到 40px 重叠：整行 1030 ≤ 1040', () => {
    expect(handOverlap(33, 1040)).toBe(40); // floor(970/32)=30 → 重叠 70-30
    expect(70 + 32 * (70 - handOverlap(33, 1040))).toBe(1030);
    expect(handOverlap(28, 1040)).toBe(35); // floor(970/27)=35 → 重叠 35
  });

  it('容器宽未测到（0）时退回常态；小型盖牌（50px）不收紧', () => {
    expect(handOverlap(33, 0)).toBe(34);
    expect(handOverlap(1, 1040)).toBe(34);
    expect(handOverlap(33, 1040, 50)).toBe(34); // 步长 50-34=16 < fitStep
  });
});

describe('suitVariantCardIds — 相邻同色花色/级牌的变体色标记', () => {
  /** 变体牌按显示序列出（如 ['C4', 'C3']）。 */
  const variantLabels = (cards: readonly Card[]): string[] => {
    const v = suitVariantCardIds(cards);
    return cards.filter(x => v.has(x.id)).map(x => `${x.suit}${x.rank}`);
  };

  it('SHCD 完整四花色红黑交错：无变体', () => {
    const hand = sortHand([c('S', 3), c('H', 3), c('C', 3), c('D', 3)], nt5);
    expect(variantLabels(hand)).toEqual([]);
  });

  it('只剩 ♠ + ♣（♥♦ 已出完）：♣ 整段变体，♠ 不变', () => {
    const hand = sortHand([c('S', 3), c('C', 4), c('C', 3), c('S', 4)], nt5);
    expect(hand.map(x => `${x.suit}${x.rank}`)).toEqual(['S4', 'S3', 'C4', 'C3']);
    expect(variantLabels(hand)).toEqual(['C4', 'C3']);
  });

  it('只剩 ♥ + ♦：♦ 整段变体，♥ 不变', () => {
    const hand = sortHand([c('H', 4), c('D', 3), c('H', 3), c('D', 4)], nt5);
    expect(variantLabels(hand)).toEqual(['D4', 'D3']);
  });

  it('级牌相邻：副级牌 ♠5 ♣5 相邻时 ♣5 变体', () => {
    const hand = sortHand([c('S', 5), c('C', 5), c('S', 3)], nt5);
    expect(hand.map(x => `${x.suit}${x.rank}`)).toEqual(['S5', 'C5', 'S3']);
    expect(variantLabels(hand)).toEqual(['C5']);
  });

  it('主级牌 ♣5（♣ 主）后接副级牌 ♠5：次色在前也标变体', () => {
    const trumpC5: TrumpDeclaration = { declarerIndex: 0, trumpSuit: 'C', level: 5 };
    const hand = sortHand([c('C', 5), c('S', 5), c('H', 5)], trumpC5);
    expect(hand.map(x => `${x.suit}${x.rank}`)).toEqual(['C5', 'S5', 'H5']);
    expect(variantLabels(hand)).toEqual(['C5']);
  });

  it('红对跨组：副级牌 ♦5 后接主花色 ♥（♥ 主）时 ♦5 变体', () => {
    const trumpH5: TrumpDeclaration = { declarerIndex: 0, trumpSuit: 'H', level: 5 };
    const hand = sortHand([c('H', 5), c('C', 5), c('D', 5), c('H', 14)], trumpH5);
    expect(hand.map(x => `${x.suit}${x.rank}`)).toEqual(['H5', 'C5', 'D5', 'H14']);
    expect(variantLabels(hand)).toEqual(['D5']);
  });

  it('大小王不参与：小王（黑）紧邻 ♠ 也不标变体', () => {
    const hand = sortHand([c('J', 15), c('S', 3), c('H', 3)], nt5);
    expect(hand.map(x => `${x.suit}${x.rank}`)).toEqual(['J15', 'S3', 'H3']);
    expect(variantLabels(hand)).toEqual([]);
  });
});

describe('splitHandRows — 一行 18 张，超出按花色组两行', () => {
  it('≤18 张（含恰好 18）单行', () => {
    for (const n of [0, 1, 17, 18]) {
      const cards = createFullDeck().slice(0, n);
      const sorted = sortHand(cards, trumpS5);
      const split = splitHandRows(sorted, trumpS5);
      expect(split.rows).toHaveLength(1);
      expect(split.rows[0]).toHaveLength(n);
      expect(split.splitAt).toBe(n);
    }
  });

  it('19 张两行：前缀上排、后缀下排，两行都 ≤18 且总序不变', () => {
    const sorted = sortHand(createFullDeck().slice(0, 19), trumpS5);
    const split = splitHandRows(sorted, trumpS5);
    expect(split.rows).toHaveLength(2);
    expect(split.rows[0].length + split.rows[1].length).toBe(19);
    expect(split.rows[0].length).toBeLessThanOrEqual(HAND_ROW_MAX);
    expect(split.rows[1].length).toBeLessThanOrEqual(HAND_ROW_MAX);
    expect(split.rows.flat().map(x => x.id)).toEqual(sorted.map(x => x.id));
  });

  it('花色组边界优先于更均匀的组内断点', () => {
    // 主牌组 12 张（王/级牌对）+ S 组 7 张 = 19；组边界 12/7（差 5），
    // 组内 10/9（差 1）可切但会落在主牌组内 —— 仍选组边界。
    const hand = sortHand([
      ...pair('J', 16), ...pair('J', 15),
      ...pair('S', 5), ...pair('H', 5), ...pair('C', 5), ...pair('D', 5),
      c('S', 14), c('S', 13), c('S', 12), c('S', 11), c('S', 10), c('S', 9), c('S', 8),
    ], nt5);
    expect(hand).toHaveLength(19);
    expect(splitHandRows(hand, nt5).splitAt).toBe(12);
  });

  it('组内断开：优先不拆拖拉机，即使切点更不均衡', () => {
    // 19 张全在主牌组（主♠）：A-K-Q 拖拉机 + 10-9-8 拖拉机。
    // 10/9（k=10）最均衡但拆 10-9 拖拉机；8/11（k=8）不拆拖拉机 → 选 8。
    const hand = sortHand([
      c('S', 5),
      ...pair('S', 14), ...pair('S', 13), ...pair('S', 12),
      c('S', 11),
      ...pair('S', 10), ...pair('S', 9), ...pair('S', 8),
      c('S', 7), c('S', 6), c('S', 4), ...pair('S', 3),
    ], trumpS5);
    expect(hand).toHaveLength(19);
    const split = splitHandRows(hand, trumpS5);
    expect(split.splitAt).toBe(8);
    expect(isPairCut(hand, split.splitAt)).toBe(false);
  });

  it('拆对硬禁止：19 张主牌组只会选不拆对的切点', () => {
    // 主♠：A-K-Q-J-10-9-8-7 连续对子 + 级牌单张；任何均衡切点都会拆拖拉机，
    // 但不拆对是硬约束，只能在段首/段尾附近切开（这里取 17）。
    const hand = sortHand([
      c('S', 5),
      ...pair('S', 14), ...pair('S', 13), ...pair('S', 12), ...pair('S', 11),
      ...pair('S', 10), ...pair('S', 9), ...pair('S', 8), ...pair('S', 7),
      c('S', 6), c('S', 4),
    ], trumpS5);
    expect(hand).toHaveLength(19);
    const split = splitHandRows(hand, trumpS5);
    expect(split.splitAt).toBe(17);
    expect(isPairCut(hand, split.splitAt)).toBe(false);
  });

  it('19–33 张全牌切片：两行都 ≤18、不拆对、顺序不变（多种配置）', () => {
    const deck = createFullDeck();
    const configs = [trumpS5, nt5];
    for (const config of configs) {
      for (let n = 19; n <= 33; n++) {
        for (let offset = 0; offset + n <= deck.length; offset += 7) {
          const sorted = sortHand(deck.slice(offset, offset + n), config);
          const split = splitHandRows(sorted, config);
          expect(split.rows).toHaveLength(2);
          expect(split.rows[0].length).toBeLessThanOrEqual(HAND_ROW_MAX);
          expect(split.rows[1].length).toBeLessThanOrEqual(HAND_ROW_MAX);
          expect(split.rows.flat().map(x => x.id)).toEqual(sorted.map(x => x.id));
          expect(isPairCut(sorted, split.splitAt)).toBe(false);
        }
      }
    }
  });
});
