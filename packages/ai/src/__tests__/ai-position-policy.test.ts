import { describe, it, expect } from 'vitest';
import { Suit } from '../types.js';
import { createCard, isTrump } from '../model.js';
import { classify } from '../pattern/index.js';
import type { Card, CardSuit, TrumpDeclaration } from '../types.js';
import type { AIContext } from '../ai-latest/types.js';
import {
  sortDiscards, pickDiscards, selectFillers, selectAddOrFullFillers, pickAddOrFullDiscards,
  pickAddOrFullPairs, pickFlushFollowCards,
  fullAddCrossesTier, hasStrongFollowUp, visibleTrickPoints, secondShouldAvoid, defense80,
  leadHasPoints, pickTrumpByTier, pickNoSeizeDiscards,
} from '../ai-latest/position-policy.js';
import { discardNonTrump, padWithDiscards } from '../ai-latest/helpers.js';

const cfg2: TrumpDeclaration = { declarerIndex: 0, trumpSuit: Suit.Spades, level: 2 };
const cfg5: TrumpDeclaration = { declarerIndex: 0, trumpSuit: Suit.Hearts, level: 5 };
const cfg10: TrumpDeclaration = { declarerIndex: 0, trumpSuit: Suit.Hearts, level: 10 };
function c(s: CardSuit, r: number, i: number): Card { return createCard(s, r, i); }

function ctxOf(cfg: TrumpDeclaration, over: Partial<AIContext> = {}): AIContext {
  return {
    declarerIndex: 0, trumpSuit: cfg.trumpSuit, level: cfg.level,
    myIndex: 1, isDeclarer: false, isDeclarerPartner: false, isAttacker: false,
    attackerPoints: 0, throwPenalties: [0, 0] as const,
    handCounts: [25, 25, 25, 25], trickHistory: [],
    reveals: [], playCount: 1, leadPlayerIndex: 0, bestSoFar: null,
    trickPlays: [],
    ntState: null, bottomCards: [], debug: false,
    ...over,
  };
}

/** 排序后各牌按顺序出现（断言顺序列表）。 */
function orderOf(sorted: Card[], hand: Card[]): string[] {
  return sorted.map(card => `${card.suit}${card.rank}`);
}

describe('sortDiscards avoid（统一避分梯子）', () => {
  it('副非分单 < 副非分对 < 主A下非分单 < 主牌A/级牌 < 5 组 < 10/K 组', () => {
    const hand = [
      c('H', 10, 1),            // 副分单 10
      c('D', 13, 2),            // 副分单 K
      c('S', 3, 3),             // 主A下非分单（主花色 ♠）
      c('S', 5, 4),             // 主牌单 5（分牌）
      c('H', 8, 5), c('H', 8, 6),     // 副非分对
      c('D', 5, 7), c('D', 5, 8),     // 副分对
      c('C', 3, 9),             // 副非分单
      c('S', 12, 10), c('S', 12, 11), // 主A下非分对（Q）
      c('S', 10, 12), c('S', 10, 13), // 主牌分对 10
      c('S', 14, 14),           // 主牌A
    ];
    const sorted = sortDiscards(hand, cfg2, 'avoid');
    const order = orderOf(sorted, hand);
    const idx = (s: string) => order.indexOf(s);
    expect(order.length).toBe(hand.length);
    expect(idx('C3')).toBeLessThan(idx('H8'));
    expect(idx('H8')).toBeLessThan(idx('S3'));
    expect(idx('S3')).toBeLessThan(idx('S12'));
    expect(idx('S12')).toBeLessThan(idx('S14'));
    expect(idx('S14')).toBeLessThan(idx('D5'));
    // 5 组先于 10/K 组；同组内副牌先于主牌
    expect(idx('D5')).toBeLessThan(idx('H10'));
    expect(idx('H10')).toBeLessThan(idx('D13'));
    expect(idx('D13')).toBeLessThan(idx('S10'));
    expect(idx('S5')).toBeLessThan(idx('H10'));
  });

  it('分等级牌归第 9 档，在非分类级牌之后', () => {
    const hand = [
      c('S', 2, 1),   // 主级牌 2（非分）→ 第 8 档
      c('S', 5, 2),   // 主牌 5（分牌）→ 第 9 档
      c('C', 3, 3),   // 副非分单 → 第 1 档
    ];
    const sorted = sortDiscards(hand, cfg2, 'avoid');
    const order = orderOf(sorted, hand);
    expect(order.indexOf('C3')).toBeLessThan(order.indexOf('S2'));
    expect(order.indexOf('S2')).toBeLessThan(order.indexOf('S5'));
  });

  it('副牌级牌分归入第 9 档 5 组，在非分副牌之后', () => {
    const hand = [
      c('D', 2, 1),   // 副牌级牌（打2，非分）→ 第 8 档
      c('D', 3, 2),   // 副非分单 → 第 1 档
    ];
    const sorted = sortDiscards(hand, cfg2, 'avoid');
    expect(orderOf(sorted, hand)).toEqual(['D3', 'D2']);
  });
});

describe('sortDiscards open（第二家原则6）', () => {
  it('类别顺序：副单 < 副对 < 主A下单 < 主A下对 < 主A或更大，分非分一视同仁', () => {
    const hand = [
      c('H', 10, 1),            // 副单（分）
      c('S', 14, 2),            // 主牌A
      c('S', 3, 3),             // 主A下单
      c('D', 5, 4), c('D', 5, 5),     // 副对（分）
      c('S', 12, 6), c('S', 12, 7),   // 主A下对
    ];
    const sorted = sortDiscards(hand, cfg2, 'open');
    const order = orderOf(sorted, hand);
    // 副单（H10）先于副对（D5）
    expect(order.indexOf('H10')).toBeLessThan(order.indexOf('D5'));
    // 副对先于主A下单
    expect(order.indexOf('D5')).toBeLessThan(order.indexOf('S3'));
    // 主A下单先于主A下对
    expect(order.indexOf('S3')).toBeLessThan(order.indexOf('S12'));
    // 主牌A 最后
    expect(order[order.length - 1]).toBe('S14');
  });
});

describe('sortDiscards add（第三家原则6）', () => {
  it('类别顺序：副10 < 副K < 副5 < 其他非分副 < 主10 < 主K < 主5 < 主牌分对 < 其他主牌', () => {
    const hand = [
      c('S', 14, 1),            // 主牌A（其他主牌）
      c('H', 10, 2),            // 副10
      c('D', 13, 3),            // 副K
      c('D', 5, 4),             // 副5
      c('C', 3, 5),             // 其他非分副
      c('S', 10, 6),            // 主10（非常主，打2）
      c('S', 13, 7),            // 主K
      c('S', 5, 8),             // 主5
      c('S', 9, 9), c('S', 9, 10),    // 主牌非分对（其他主牌）
    ];
    const sorted = sortDiscards(hand, cfg2, 'add');
    const order = orderOf(sorted, hand);
    const idx = (s: string) => order.indexOf(s);
    expect(order[0]).toBe('H10');
    expect(idx('H10')).toBeLessThan(idx('D13'));
    expect(idx('D13')).toBeLessThan(idx('D5'));
    expect(idx('D5')).toBeLessThan(idx('C3'));
    expect(idx('C3')).toBeLessThan(idx('S10'));
    expect(idx('S10')).toBeLessThan(idx('S13'));
    expect(idx('S13')).toBeLessThan(idx('S5'));
    expect(idx('S5')).toBeLessThan(idx('S9'));
    expect(idx('S9')).toBeLessThan(idx('S14'));
  });

  it('级牌分主牌不算"非常主"（打5时主5归其他主牌），主牌分对单独一类', () => {
    const hand = [
      c('H', 5, 1),             // 主牌5 但 5 是级牌（常主分）→ 其他主牌
      c('H', 10, 2),            // 主10（非常主，打5）
      c('H', 13, 3), c('H', 13, 4),   // 主牌K对（分对）
      c('S', 10, 5),            // 副10
    ];
    const sorted = sortDiscards(hand, cfg5, 'add');
    const order = orderOf(sorted, hand);
    // 副10 最先；主10（非常主）在级牌分 H5 之前；主牌分对 H13 也在级牌分 H5 之前
    expect(order[0]).toBe('S10');
    expect(order.indexOf('H10')).toBeLessThan(order.indexOf('H13'));
    expect(order.indexOf('H13')).toBeLessThan(order.indexOf('H5'));
  });

  it('所有副牌花色一视同仁（10 优先于其他花色的 K）', () => {
    const hand = [
      c('H', 13, 1),            // 副K
      c('C', 10, 2),            // 另一花色副10
    ];
    const sorted = sortDiscards(hand, cfg2, 'add');
    expect(orderOf(sorted, hand)[0]).toBe('C10');
  });

  it('修正规格：副5单 < 副牌分对（非拖拉机）< 其他非分副', () => {
    const hand = [
      c('H', 5, 1),             // 副5单
      c('C', 10, 2), c('C', 10, 3),   // 副10对（独立，非拖拉机）
      c('D', 3, 4),             // 其他非分副
    ];
    const sorted = sortDiscards(hand, cfg2, 'add');
    const order = orderOf(sorted, hand);
    expect(order.indexOf('H5')).toBeLessThan(order.indexOf('C10'));
    expect(order.indexOf('C10')).toBeLessThan(order.indexOf('D3'));
  });

  it('副牌分对类内 10>K>5（分高在前，同分 rank 大在前）', () => {
    const hand = [
      c('H', 13, 1), c('H', 13, 2),   // 副K对
      c('C', 10, 3), c('C', 10, 4),   // 副10对
      c('D', 5, 5), c('D', 5, 6),     // 副5对
    ];
    const sorted = sortDiscards(hand, cfg2, 'add');
    const order = orderOf(sorted, hand);
    expect(order.indexOf('C10')).toBeLessThan(order.indexOf('H13'));
    expect(order.indexOf('H13')).toBeLessThan(order.indexOf('D5'));
  });

  it('副牌分对（拆拖拉机）排在其他非分副之后', () => {
    // C-10-10 + C-9-9 组成拖拉机：C10 对（分对）与 C9 对（非分对）都需拆拖拉机才能用
    const hand = [
      c('C', 10, 1), c('C', 10, 2), c('C', 9, 3), c('C', 9, 4),  // 拖拉机
      c('D', 3, 5),             // 其他非分副（非拖拉机）
      c('H', 5, 6),             // 副5单
    ];
    const sorted = sortDiscards(hand, cfg2, 'add');
    const order = orderOf(sorted, hand);
    expect(order.indexOf('H5')).toBeLessThan(order.indexOf('D3'));
    expect(order.indexOf('D3')).toBeLessThan(order.indexOf('C10'));
    expect(order.indexOf('C10')).toBeLessThan(order.indexOf('C9')); // 分对先于非分对
  });

  it('非拖拉机非分对先于拖拉机非分对', () => {
    const hand = [
      c('C', 9, 1), c('C', 9, 2), c('C', 8, 3), c('C', 8, 4), // 8-9 拖拉机
      c('D', 3, 5), c('D', 3, 6),                            // 非拖拉机非分对
    ];
    const sorted = sortDiscards(hand, cfg2, 'add');
    const order = orderOf(sorted, hand);
    expect(order.indexOf('D3')).toBeLessThan(order.indexOf('C9'));
    expect(order.indexOf('D3')).toBeLessThan(order.indexOf('C8'));
    expect(order.indexOf('C8')).toBeLessThan(order.indexOf('C9')); // 非分档内升序
  });

  it('拆拖拉机类内：10 > K > 5 > 非分，非分档拆最小', () => {
    const hand = [
      c('C', 13, 1), c('C', 13, 2), c('C', 12, 3), c('C', 12, 4), // K-Q 拖拉机
      c('D', 5, 5), c('D', 5, 6), c('D', 4, 7), c('D', 4, 8),     // 4-5 拖拉机
      c('H', 9, 9), c('H', 9, 10), c('H', 8, 11), c('H', 8, 12),  // 8-9 拖拉机
    ];
    const sorted = sortDiscards(hand, cfg2, 'add');
    const order = orderOf(sorted, hand);
    expect(order.indexOf('C13')).toBeLessThan(order.indexOf('D5'));
    expect(order.indexOf('D5')).toBeLessThan(order.indexOf('D4'));
    expect(order.indexOf('D4')).toBeLessThan(order.indexOf('H8'));
    expect(order.indexOf('H8')).toBeLessThan(order.indexOf('H9'));
    expect(order.indexOf('H9')).toBeLessThan(order.indexOf('C12'));
  });

  it('主牌分对（非常主）< A以下主牌非分单 < A以下主牌非分对 < 常主分单 < 其他主牌', () => {
    // ♠ 主、打10：S10 是常主分单（级牌且是分牌）
    const cfg10S: TrumpDeclaration = { declarerIndex: 0, trumpSuit: Suit.Spades, level: 10 };
    const hand = [
      c('S', 13, 1), c('S', 13, 2),   // 主K对（非常主分对）
      c('S', 3, 3),             // A以下主牌非分单
      c('S', 4, 4), c('S', 4, 5),     // A以下主牌非分对
      c('S', 10, 6),            // 常主分单
      c('S', 14, 7),            // 其他主牌（A）
    ];
    const sorted = sortDiscards(hand, cfg10S, 'add');
    const order = orderOf(sorted, hand);
    expect(order.indexOf('S13')).toBeLessThan(order.indexOf('S3'));
    expect(order.indexOf('S3')).toBeLessThan(order.indexOf('S4'));
    expect(order.indexOf('S4')).toBeLessThan(order.indexOf('S10'));
    expect(order.indexOf('S10')).toBeLessThan(order.indexOf('S14'));
  });

  it('常主分对归其他主牌（打5时 主5对 在 常主分单 之后）', () => {
    const hand = [
      c('S', 5, 1), c('S', 5, 2),     // 常主分对（打5：S5 是级牌）
      c('H', 5, 3),             // 常主分单（H5 级牌）
      c('S', 10, 4),            // 主10（非常主分单）
    ];
    const sorted = sortDiscards(hand, cfg5, 'add');
    const order = orderOf(sorted, hand);
    // 主10（非常主）< 常主分单 < 常主分对（其他主牌）
    expect(order.indexOf('S10')).toBeLessThan(order.indexOf('H5'));
    expect(order.indexOf('H5')).toBeLessThan(order.indexOf('S5'));
  });
});

describe('sortDiscards full（第三家原则7）', () => {
  it('类别顺序：副10 < 副K < 主10 < 主K < 常主10/K < 副5 < 主5 < 其他非分副 < 其他主牌', () => {
    const hand = [
      c('S', 10, 1),            // 主10（打2，非常主）
      c('H', 10, 2),            // 副10
      c('H', 13, 3),            // 副K
      c('D', 5, 4),             // 副5
      c('S', 5, 5),             // 主5
      c('C', 3, 6),             // 其他非分副
      c('S', 14, 7),            // 其他主牌（A）
      c('H', 11, 8),            // 副J（其他非分副）
    ];
    const sorted = sortDiscards(hand, cfg2, 'full');
    const order = orderOf(sorted, hand);
    const idx = (s: string) => order.indexOf(s);
    expect(order[0]).toBe('H10');
    expect(idx('H13')).toBeLessThan(idx('S10'));
    expect(idx('S10')).toBeLessThan(idx('D5'));
    expect(idx('D5')).toBeLessThan(idx('S5'));
    expect(idx('S5')).toBeLessThan(idx('C3'));
    expect(idx('C3')).toBeLessThan(idx('H11'));
    expect(idx('H11')).toBeLessThan(idx('S14'));
  });

  it('打10时级牌10归其他主牌，排在副K、副5之后', () => {
    const hand = [
      c('S', 10, 1),            // 主花色级牌10（其他主牌）
      c('D', 10, 2),            // 副牌级牌10（其他主牌，打10时四花色级牌都算主牌）
      c('H', 13, 3),            // 副K
      c('C', 5, 4),             // 副5
    ];
    const sorted = sortDiscards(hand, cfg10, 'full');
    const order = orderOf(sorted, hand);
    const idx = (s: string) => order.indexOf(s);
    expect(idx('H13')).toBeLessThan(idx('C5'));
    expect(idx('C5')).toBeLessThan(idx('S10'));
    expect(idx('C5')).toBeLessThan(idx('D10'));
  });
});

describe('sortDiscards forbid（由统一避分梯子替代）', () => {
  it('与 avoid 使用同一梯子：非分副 < 非分主 < 5 组 < 10/K 组', () => {
    const hand = [
      c('H', 10, 1),            // 副10
      c('H', 13, 2),            // 副K
      c('C', 5, 3),             // 副5
      c('S', 5, 4),             // 主5
      c('C', 3, 5),             // 非分副
      c('S', 3, 6),             // 非分主
      c('S', 10, 7),            // 主10
      c('S', 13, 8),            // 主K
    ];
    const sorted = sortDiscards(hand, cfg2, 'forbid');
    const order = orderOf(sorted, hand);
    const idx = (s: string) => order.indexOf(s);
    expect(order[0]).toBe('C3');
    // 统一梯子：副 5（第 3 档）先于主 A 以下非分单张（第 5 档）
    expect(idx('C3')).toBeLessThan(idx('C5'));
    expect(idx('C5')).toBeLessThan(idx('S3'));
    expect(idx('S3')).toBeLessThan(idx('S5'));
    expect(idx('S5')).toBeLessThan(idx('H10'));
    expect(idx('H10')).toBeLessThan(idx('H13'));
    expect(idx('H13')).toBeLessThan(idx('S10'));
    expect(idx('S10')).toBeLessThan(idx('S13'));
  });

  it('同组同牌别非常主先于常主（打10时主K 先于主10 级牌）', () => {
    const hand = [
      c('S', 10, 1),            // 主10（级牌，打10）
      c('S', 13, 2),            // 主K（非常主）
    ];
    const sorted = sortDiscards(hand, cfg10, 'forbid');
    const order = orderOf(sorted, hand);
    expect(order[0]).toBe('S13');
  });
});

describe('pickDiscards 整对与拆对', () => {
  it('need=1 时不拆对：优先非分单张，无单张才兜底拆对', () => {
    const hand = [c('H', 10, 1), c('H', 10, 2), c('C', 3, 3)];
    const picked = pickDiscards(hand, 1, cfg2, 'avoid');
    expect(picked.map(x => x.rank)).toEqual([3]);
  });

  it('need=1 只有对子时兜底拆对（跟牌强制）', () => {
    const hand = [c('H', 10, 1), c('H', 10, 2)];
    const picked = pickDiscards(hand, 1, cfg2, 'avoid');
    expect(picked.length).toBe(1);
    expect(picked[0].rank).toBe(10);
  });

  it('need=2 时整对垫出（不拆）', () => {
    const hand = [c('H', 10, 1), c('H', 10, 2), c('C', 3, 3)];
    const picked = pickDiscards(hand, 2, cfg2, 'avoid');
    expect(picked.map(x => x.rank).sort((a, b) => a - b)).toEqual([3, 10]);
  });

  it('NT 分等级牌归第 9 档：5 组优先，不落到级牌 10', () => {
    const cfgNT10: TrumpDeclaration = { declarerIndex: 0, trumpSuit: null, level: 10 };
    const hand = [
      c('H', 10, 1),                    // 级牌（无主下是主牌分）
      c('H', 13, 2),                    // 副分单 K
      c('H', 8, 3), c('H', 12, 4),      // 副非分单
      c('C', 5, 5), c('C', 3, 6), c('C', 6, 7), c('C', 4, 8), c('C', 9, 9),
      c('H', 5, 10), c('H', 5, 11),     // 副分对 5
    ];
    const picked = pickDiscards(hand, 9, cfgNT10, 'avoid');
    expect(picked.length).toBe(9);
    expect(picked.some(x => x.suit === 'H' && x.rank === 5)).toBe(true);
    expect(picked.some(x => x.suit === 'H' && x.rank === 10)).toBe(false);
    expect(picked.reduce((s, x) => s + (x.rank === 5 ? 5 : (x.rank === 10 || x.rank === 13 ? 10 : 0)), 0)).toBe(15);
  });
});

describe('selectFillers 垫牌花色', () => {
  it('open 模式：优先张数最少的副牌花色整门垫出', () => {
    const hand = [
      c('H', 3, 1), c('H', 4, 2), c('H', 5, 3),  // ♥ 3张
      c('D', 10, 4), c('D', 11, 5),              // ♦ 2张（最少）
      c('S', 14, 6),                              // 主牌A（兜底）
    ];
    const picked = selectFillers(hand, 3, cfg2, 'open');
    // 张数最少的 ♦（2张整门）+ 还需1张 → 从 ♥ 截断
    expect(picked.length).toBe(3);
    expect(picked.filter(x => x.suit === 'D').length).toBe(2);
    expect(picked.some(x => x.suit === 'H')).toBe(true);
    expect(picked.some(x => isTrump(x, cfg2))).toBe(false); // 主牌不垫
  });

  it('avoid 模式：类别优先（非分副牌先于分牌），可混合多花色', () => {
    const hand = [
      c('H', 10, 1), c('H', 10, 2),   // 副分对（2张花色）
      c('C', 3, 3),                    // 副非分单（1张花色）
    ];
    const picked = selectFillers(hand, 2, cfg2, 'avoid');
    // 非分单 C3 优先，然后才轮到 ♥
    expect(picked.map(x => x.rank)).toContain(3);
  });

  it('副牌不够时主牌兜底', () => {
    const hand = [
      c('C', 3, 1),
      c('S', 14, 2), c('S', 10, 3),
    ];
    const picked = selectFillers(hand, 3, cfg2, 'open');
    expect(picked.length).toBe(3);
    expect(picked.some(x => isTrump(x, cfg2))).toBe(true);
  });
});

describe('谓词', () => {
  it('hasStrongFollowUp：有拖拉机或有可甩副牌', () => {
    const ctx = ctxOf(cfg2);
    // 有拖拉机（♠ 主：D3D3D4D4 是副牌拖拉机）
    const withTractor = [c('D', 3, 1), c('D', 3, 2), c('D', 4, 3), c('D', 4, 4), c('C', 2, 5)];
    expect(hasStrongFollowUp(withTractor, ctx)).toBe(true);
    // 无可甩（单张凑不满3张同花色）
    const weak = [c('D', 3, 1), c('C', 4, 2), c('S', 2, 3)];
    expect(hasStrongFollowUp(weak, ctx)).toBe(false);
  });

  it('secondShouldAvoid：手牌 >15 张', () => {
    const small = Array.from({ length: 15 }, (_, i) => c('C', (i % 10) + 3, i));
    const big = Array.from({ length: 16 }, (_, i) => c('C', (i % 10) + 3, i));
    expect(secondShouldAvoid(small)).toBe(false);
    expect(secondShouldAvoid(big)).toBe(true);
  });

  it('visibleTrickPoints：领出 + 当前最大（非领出时）', () => {
    const lead = [c('H', 10, 1)]; // 10分
    const ctx = ctxOf(cfg2, {
      bestSoFar: { cards: [c('H', 5, 2)], playerIndex: 1 }, // 5分
      leadPlayerIndex: 0,
      trickPlays: [],
    });
    expect(visibleTrickPoints(ctx, lead)).toBe(15);
    // 当前最大是领出者 → 不重复计
    const ctx2 = ctxOf(cfg2, { bestSoFar: { cards: lead, playerIndex: 0 }, leadPlayerIndex: 0 });
    expect(visibleTrickPoints(ctx2, lead)).toBe(10);
  });

  it('defense80：庄家方且已出含分、闲家得分 + 已出分 >= 80', () => {
    const lead = [c('H', 10, 1)];
    const ctx = ctxOf(cfg2, { attackerPoints: 75, isAttacker: false, bestSoFar: { cards: lead, playerIndex: 0 } });
    expect(defense80(ctx, lead)).toBe(true);
    const ctx2 = ctxOf(cfg2, { attackerPoints: 65, isAttacker: false, bestSoFar: { cards: lead, playerIndex: 0 } });
    expect(defense80(ctx2, lead)).toBe(false);
    // 闲家方不算防御
    const ctx3 = ctxOf(cfg2, { attackerPoints: 75, isAttacker: true, bestSoFar: { cards: lead, playerIndex: 0 } });
    expect(defense80(ctx3, lead)).toBe(false);
  });

  it('leadHasPoints：领出或当前最大含分', () => {
    const ctx = ctxOf(cfg2);
    const combo = { type: 'single' as const, cards: [c('H', 10, 1)], length: 1, pairCount: 0, tractors: [], hasTractor: false };
    expect(leadHasPoints(combo, ctx)).toBe(true);
    const combo2 = { ...combo, cards: [c('H', 3, 2)] };
    expect(leadHasPoints(combo2, ctx)).toBe(false);
    const ctx2 = ctxOf(cfg2, { bestSoFar: { cards: [c('D', 5, 3)], playerIndex: 1 } });
    expect(leadHasPoints(combo2, ctx2)).toBe(true);
  });
});

describe('pickTrumpByTier（主牌档位筛选）', () => {
  // 主 ♥、级 2：主牌为 王 / 2 / ♥ 各 rank
  const cfgH2: TrumpDeclaration = { declarerIndex: 0, trumpSuit: Suit.Hearts, level: 2 };

  it('空池返回 null', () => {
    expect(pickTrumpByTier([], 'fourth', cfgH2)).toBeNull();
    expect(pickTrumpByTier([], 'mid', cfgH2)).toBeNull();
  });

  it('fourth：分牌单张 > 拆分牌散对（10♥ 对不拆，先出 5♥ 单）', () => {
    const pool = [c('H', 5, 0), c('H', 10, 1), c('H', 10, 2)];
    expect(pickTrumpByTier(pool, 'fourth', cfgH2)!.id).toBe('H-5-0');
  });

  it('mid：不区分分牌与非分，只按 A 以下单张取最小', () => {
    const pool = [c('H', 5, 0), c('H', 9, 1), c('H', 7, 2), c('H', 7, 3)];
    // 5 是最小单张（mid 里分牌不吃香），7 是对子不拆
    expect(pickTrumpByTier(pool, 'mid', cfgH2)!.id).toBe('H-5-0');
  });

  it('同一手牌两种模式给出不同答案：♥5♥5 对 + ♥9 单', () => {
    const pool = [c('H', 5, 0), c('H', 5, 1), c('H', 9, 2)];
    // fourth：分牌档先命中 → 拆 ♥5 对
    expect(pickTrumpByTier(pool, 'fourth', cfgH2)!.id).toBe('H-5-0');
    // mid：A 以下单张优先 → ♥9，不拆对
    expect(pickTrumpByTier(pool, 'mid', cfgH2)!.id).toBe('H-9-2');
  });

  it('fourth：A 以下非分单张 > A 以下非分散对（不拆散对）', () => {
    const pool = [c('H', 7, 0), c('H', 7, 1), c('H', 9, 2)];
    expect(pickTrumpByTier(pool, 'fourth', cfgH2)!.id).toBe('H-9-2');
  });

  it('fourth：散对 > 含分拖拉机 > 不含分拖拉机', () => {
    // ♥8♥8♥9♥9 是不含分拖拉机；♥3♥3 是散对
    const withPair = [c('H', 3, 0), c('H', 3, 1), c('H', 8, 2), c('H', 8, 3), c('H', 9, 4), c('H', 9, 5)];
    expect(pickTrumpByTier(withPair, 'fourth', cfgH2)!.id).toBe('H-3-0');
    // 无散对时：含分拖拉机（♥10♥10♥J♥J）先于不含分拖拉机（♥8♥8♥9♥9）
    const tractors = [c('H', 10, 0), c('H', 10, 1), c('H', 11, 2), c('H', 11, 3),
      c('H', 8, 4), c('H', 8, 5), c('H', 9, 6), c('H', 9, 7)];
    expect(pickTrumpByTier(tractors, 'fourth', cfgH2)!.id).toBe('H-10-0');
  });

  it('fourth：含 A 的拖拉机整段归末档，不按成员拆档', () => {
    // ♥K♥K♥A♥A 与散对 ♥3♥3 并存 → 出散对成员，不动拖拉机
    const pool = [c('H', 13, 0), c('H', 13, 1), c('H', 14, 2), c('H', 14, 3),
      c('H', 3, 4), c('H', 3, 5)];
    expect(pickTrumpByTier(pool, 'fourth', cfgH2)!.id).toBe('H-3-4');
  });

  it('fourth：A 与常主（王/级牌）最后才动，从小到大', () => {
    const pool = [c('J', 16, 0), c('S', 2, 1), c('H', 14, 2)];
    // 主牌 A（♥A）< 副级牌（♠2） < 大王
    expect(pickTrumpByTier(pool, 'fourth', cfgH2)!.id).toBe('H-14-2');
  });

  it('fourth：级牌本身是分牌时（级10）按分牌档，先于 A 与非分常主', () => {
    const cfgH10: TrumpDeclaration = { declarerIndex: 0, trumpSuit: Suit.Hearts, level: 10 };
    // ♠10 是副级牌（常主）且 rank 10 为分牌；♥A 是主牌 A；♥3 是非分主牌
    expect(pickTrumpByTier([c('H', 14, 0), c('S', 10, 1), c('H', 3, 2)], 'fourth', cfgH10)!.id)
      .toBe('S-10-1');
    // 分常主同样「单张优先于拆对」
    expect(pickTrumpByTier([c('H', 10, 0), c('H', 10, 1), c('S', 10, 2)], 'fourth', cfgH10)!.id)
      .toBe('S-10-2');
  });
});

describe('pickNoSeizeDiscards（第四家不抢无分墩的垫牌）', () => {
  // cfg2：♠ 主（级牌 2）→ 副牌花色 ♥/♣/♦
  it('按 avoid 梯子取：副非分单先于主A下非分单，同类内从小到大', () => {
    const hand = [c('C', 3, 0), c('D', 4, 1), c('S', 8, 2)];
    expect(pickNoSeizeDiscards(hand, 2, ctxOf(cfg2))!.map(x => x.id))
      .toEqual(['C-3-0', 'D-4-1']);
  });

  it('一切主对不得动用：整对 → null；拆对凑数 → null；拖拉机成员 → null', () => {
    expect(pickNoSeizeDiscards([c('S', 8, 0), c('S', 8, 1)], 1, ctxOf(cfg2))).toBeNull();
    // 主对 + 非分副单：need 2 时不能拆主对补第二张
    expect(pickNoSeizeDiscards([c('S', 8, 0), c('S', 8, 1), c('C', 4, 2)], 2, ctxOf(cfg2)))
      .toBeNull();
    // 主拖拉机成员同禁
    expect(pickNoSeizeDiscards([c('S', 8, 0), c('S', 8, 1), c('S', 9, 2), c('S', 9, 3)],
      1, ctxOf(cfg2))).toBeNull();
  });

  it('主分牌 / 主牌 A 或更大不得垫 → null', () => {
    expect(pickNoSeizeDiscards([c('S', 5, 0)], 1, ctxOf(cfg2))).toBeNull();   // 主分单
    expect(pickNoSeizeDiscards([c('S', 14, 0)], 1, ctxOf(cfg2))).toBeNull();  // 主牌 A
    expect(pickNoSeizeDiscards([c('J', 16, 0)], 1, ctxOf(cfg2))).toBeNull();  // 大王（常主）
  });

  it('副分单：非庄家不得垫；庄家可垫（≤10 分且闲家不过 80）', () => {
    const hand = [c('S', 14, 0), c('C', 10, 1)];
    expect(pickNoSeizeDiscards(hand, 1, ctxOf(cfg2))).toBeNull();
    const declarer = { isDeclarer: true, isDeclarerPartner: false, isAttacker: false };
    expect(pickNoSeizeDiscards(hand, 1, ctxOf(cfg2, { ...declarer, attackerPoints: 0 }))!
      .map(x => x.id)).toEqual(['C-10-1']);
  });

  it('庄家副分上限：闲家 70 可垫 5 分（75<80）；75 分不能垫（80 不允许）；10 分同理', () => {
    const declarer = { isDeclarer: true, isDeclarerPartner: false, isAttacker: false };
    const h5 = [c('S', 14, 0), c('C', 5, 1)];
    // 注：主牌 A 本身不可垫（禁用档），这里它只用来占位保证手牌形状
    expect(pickNoSeizeDiscards(h5, 1, ctxOf(cfg2, { ...declarer, attackerPoints: 70 }))!
      .map(x => x.id)).toEqual(['C-5-1']);
    expect(pickNoSeizeDiscards(h5, 1, ctxOf(cfg2, { ...declarer, attackerPoints: 75 })))
      .toBeNull();
    expect(pickNoSeizeDiscards([c('S', 14, 0), c('C', 10, 1)], 1,
      ctxOf(cfg2, { ...declarer, attackerPoints: 70 }))).toBeNull();
    // 累计 20 分超 ≤10 分上限
    expect(pickNoSeizeDiscards([c('C', 10, 0), c('D', 10, 1)], 2,
      ctxOf(cfg2, { ...declarer, attackerPoints: 0 }))).toBeNull();
  });

  it('副非分对整对可垫（不拆对）；放不下就跳过', () => {
    const hand = [c('C', 3, 0), c('C', 3, 1)];
    expect(pickNoSeizeDiscards(hand, 2, ctxOf(cfg2))!.map(x => x.id))
      .toEqual(['C-3-0', 'C-3-1']);
    expect(pickNoSeizeDiscards(hand, 1, ctxOf(cfg2))).toBeNull(); // 不拆对凑数
  });

  it('凑不满 need 返回 null（调用方据此照常毙）', () => {
    expect(pickNoSeizeDiscards([c('C', 4, 0)], 2, ctxOf(cfg2))).toBeNull();
  });

  it('NT：常主（级牌/王）一律不得垫，凑数也不用主牌补', () => {
    const nt2: TrumpDeclaration = { declarerIndex: 0, trumpSuit: null, level: 2 };
    // 只有一张副牌 → 第二张宁可空缺（调用方改为毙）也不用级牌 ♠2 补
    expect(pickNoSeizeDiscards([c('S', 2, 0), c('C', 4, 1)], 2, ctxOf(nt2))).toBeNull();
    // 级牌为 A 的边界：此时 aceEff 取 800，仍不得垫
    const ntA: TrumpDeclaration = { declarerIndex: 0, trumpSuit: null, level: 14 };
    expect(pickNoSeizeDiscards([c('D', 14, 0), c('C', 4, 1)], 2, ctxOf(ntA))).toBeNull();
    // 副牌够 → 照常取，且不碰常主
    expect(pickNoSeizeDiscards([c('S', 2, 0), c('C', 4, 1), c('D', 6, 2)], 2, ctxOf(nt2))!
      .map(x => x.id)).toEqual(['C-4-1', 'D-6-2']);
  });
});

describe('selectAddOrFullFillers（add/full 候选按 40 台阶比较）', () => {
  // cfg2：♠ 主、级 2；副牌 ♥/♣/♦。领出 ♥ 对子无分，visible=0。
  const leadPair = classify([c('H', 3, 200), c('H', 3, 201)], cfg2);

  it('近台阶但 full 只拆对拿同分不跨档 → 仍取 add', () => {
    // ap=30（距 40 台阶 10）：add = ♦K（10 分，不拆 ♣10 对）→ 40 档 1；
    // full = 拆 ♣10 对取一张 ♣10（10 分）→ 同为档 1 → 不跨档，取 add。
    const hand = [c('C', 10, 1), c('C', 10, 2), c('C', 5, 3), c('D', 13, 4)];
    const ctx = ctxOf(cfg2, { isAttacker: true, attackerPoints: 30 });
    const r = selectAddOrFullFillers(hand, 1, ctx, leadPair, { hand });
    expect(r.mode).toBe('add');
    expect(r.cards.map(x => x.id)).toEqual(['D-13-4']);
  });

  it('远离台阶但 full 实际跨 40 → 取 full', () => {
    // ap=20（距 40 台阶 20）：add = ♣10+♣5（15 分）→ 35 档 0；
    // full = ♣10+♠10（20 分，主 10）→ 40 档 1 → 跨档取 full。
    const hand = [c('C', 10, 1), c('C', 5, 2), c('C', 5, 3), c('S', 10, 4)];
    const ctx = ctxOf(cfg2, { isAttacker: true, attackerPoints: 20 });
    const r = selectAddOrFullFillers(hand, 2, ctx, leadPair, { hand });
    expect(r.mode).toBe('full');
    expect(r.cards.map(x => x.id).sort()).toEqual(['C-10-1', 'S-10-4']);
  });

  it('庄家方只取 add，不比较 full', () => {
    const hand = [c('C', 10, 1), c('C', 5, 2), c('C', 5, 3), c('S', 10, 4)];
    const ctx = ctxOf(cfg2, { isAttacker: false, attackerPoints: 20 });
    const r = selectAddOrFullFillers(hand, 2, ctx, leadPair, { hand });
    expect(r.mode).toBe('add');
    expect(r.cards.map(x => x.id)).toEqual(['C-10-1', 'C-5-2']);
  });

  it('fixedCards 已定牌计入跨档：25+5=30(档0) vs 25+5+10=40(档1)', () => {
    const ctx = ctxOf(cfg2, { isAttacker: true, attackerPoints: 25 });
    expect(fullAddCrossesTier(ctx, leadPair, [c('C', 5, 1)], [c('D', 10, 2)])).toBe(false);
    expect(fullAddCrossesTier(ctx, leadPair, [c('C', 5, 1)], [c('D', 10, 2)], [c('H', 5, 3)])).toBe(true);
  });
});

describe('pickAddOrFullDiscards（pickDiscards 语义 add/full 候选按 40 台阶比较）', () => {
  // cfg2：♠ 主、级 2。手牌：♣10 对 + ♦5（need=1：add 选 ♦5，拆对 full 选 ♣10）。
  const hand = [c('C', 10, 1), c('C', 10, 2), c('D', 5, 3)];
  const lead3 = classify([c('H', 3, 200)], cfg2);
  const lead10 = classify([c('H', 10, 200)], cfg2);

  it('本墩可见分计入跨档：ap20+可见10 → add 的 5 分不跨档、full 的 10 分跨 40 选 full', () => {
    const ctx = ctxOf(cfg2, { isAttacker: true, attackerPoints: 20, bestSoFar: null });
    const r = pickAddOrFullDiscards(hand, 1, ctx, lead10);
    expect(r.mode).toBe('full');
    expect(r.cards.map(x => x.id)).toEqual(['C-10-1']);
  });

  it('无可见分 ap20：add 与 full 同为档 0 → 保持 add（不拆 ♣10 对）', () => {
    const ctx = ctxOf(cfg2, { isAttacker: true, attackerPoints: 20, bestSoFar: null });
    const r = pickAddOrFullDiscards(hand, 1, ctx, lead3);
    expect(r.mode).toBe('add');
    expect(r.cards.map(x => x.id)).toEqual(['D-5-3']);
  });

  it('近台阶但 full 不跨档：ap30+可见10 → 同为档 1 保持 add', () => {
    const ctx = ctxOf(cfg2, { isAttacker: true, attackerPoints: 30, bestSoFar: null });
    const r = pickAddOrFullDiscards(hand, 1, ctx, lead10);
    expect(r.mode).toBe('add');
    expect(r.cards.map(x => x.id)).toEqual(['D-5-3']);
  });

  it('庄家方只取 add，不比较 full', () => {
    const ctx = ctxOf(cfg2, { isAttacker: false, attackerPoints: 20, bestSoFar: null });
    const r = pickAddOrFullDiscards(hand, 1, ctx, lead10);
    expect(r.mode).toBe('add');
    expect(r.cards.map(x => x.id)).toEqual(['D-5-3']);
  });

  it('fixedCards 已定牌计入跨档：ap20 + 固定 10 分 → full 跨 40', () => {
    const ctx = ctxOf(cfg2, { isAttacker: true, attackerPoints: 20, bestSoFar: null });
    expect(pickAddOrFullDiscards(hand, 1, ctx, lead3)).toEqual({ cards: [c('D', 5, 3)], mode: 'add' });
    const r = pickAddOrFullDiscards(hand, 1, ctx, lead3, { fixedCards: [c('H', 10, 0)] });
    expect(r.mode).toBe('full');
    expect(r.cards.map(x => x.id)).toEqual(['C-10-1']);
  });
});

describe('discardNonTrump / padWithDiscards（垫牌 add/full 候选按 40 台阶比较）', () => {
  const lead3 = classify([c('H', 3, 200)], cfg2);
  const lead10 = classify([c('H', 10, 200)], cfg2);

  it('discardNonTrump：无可见分保持 add（♦5），本墩可见 10 分使 full（♣10）跨档', () => {
    const hand = [c('C', 10, 1), c('C', 10, 2), c('D', 5, 3), c('D', 3, 4), c('S', 2, 5), c('S', 5, 6)];
    const ctx0 = ctxOf(cfg2, { isAttacker: true, attackerPoints: 20, myIndex: 3, playCount: 3, bestSoFar: null });
    expect(discardNonTrump(hand, 1, ctx0, 'fourth', true, lead3).cards.map(x => x.id))
      .toEqual(['D-5-3']);
    expect(discardNonTrump(hand, 1, ctx0, 'fourth', true, lead10).cards.map(x => x.id))
      .toEqual(['C-10-1']);
  });

  it('discardNonTrump：近台阶但 full 不跨档（ap30+可见10）保持 add', () => {
    const hand = [c('C', 10, 1), c('C', 10, 2), c('D', 5, 3), c('D', 3, 4), c('S', 2, 5), c('S', 5, 6)];
    const ctx = ctxOf(cfg2, { isAttacker: true, attackerPoints: 30, myIndex: 3, playCount: 3, bestSoFar: null });
    expect(discardNonTrump(hand, 1, ctx, 'fourth', true, lead10).cards.map(x => x.id))
      .toEqual(['D-5-3']);
  });

  it('discardNonTrump：庄家方只取 add，不选 full 拆对', () => {
    const hand = [c('C', 10, 1), c('C', 10, 2), c('D', 5, 3), c('D', 3, 4), c('S', 2, 5), c('S', 5, 6)];
    const ctx = ctxOf(cfg2, { isAttacker: false, attackerPoints: 20, myIndex: 3, playCount: 3, bestSoFar: null });
    expect(discardNonTrump(hand, 1, ctx, 'fourth', true, lead10).cards.map(x => x.id))
      .toEqual(['D-5-3']);
  });

  it('padWithDiscards：已打的固定主牌分计入跨档，ap20+♠10=30 → full 拆 ♣10', () => {
    const hand = [c('S', 10, 0), c('C', 10, 1), c('C', 10, 2), c('D', 5, 3), c('D', 3, 4)];
    const myTrump = [c('S', 10, 0)];
    const ctx = ctxOf(cfg2, { isAttacker: true, attackerPoints: 20, myIndex: 2, playCount: 2, bestSoFar: null });
    const r = padWithDiscards(hand, myTrump, 2, ctx, true, 'third', lead3);
    expect(r.cards.map(x => x.id)).toEqual(['S-10-0', 'C-10-1']);
    expect(r.reason).toContain('加分');
  });

  it('padWithDiscards：近台阶但 full 不跨档（ap30+固定10=40）保持 add', () => {
    const hand = [c('S', 10, 0), c('C', 10, 1), c('C', 10, 2), c('D', 5, 3), c('D', 3, 4)];
    const ctx = ctxOf(cfg2, { isAttacker: true, attackerPoints: 30, myIndex: 2, playCount: 2, bestSoFar: null });
    expect(padWithDiscards(hand, [c('S', 10, 0)], 2, ctx, true, 'third', lead3).cards.map(x => x.id))
      .toEqual(['S-10-0', 'D-5-3']);
  });

  it('padWithDiscards：庄家方只取 add，不选 full 拆对', () => {
    const hand = [c('S', 10, 0), c('C', 10, 1), c('C', 10, 2), c('D', 5, 3), c('D', 3, 4)];
    const ctx = ctxOf(cfg2, { isAttacker: false, attackerPoints: 20, myIndex: 2, playCount: 2, bestSoFar: null });
    expect(padWithDiscards(hand, [c('S', 10, 0)], 2, ctx, true, 'third', lead3).cards.map(x => x.id))
      .toEqual(['S-10-0', 'D-5-3']);
  });

  it('padWithDiscards：第二家队友大走 add/full，固定主牌 10 分计入跨档 → full 拆 ♣10', () => {
    const hand = [c('S', 10, 0), c('C', 10, 1), c('C', 10, 2), c('D', 5, 3), c('D', 3, 4)];
    const leadTrumpPair = classify([c('S', 3, 200), c('S', 3, 201)], cfg2);
    const ctx = ctxOf(cfg2, { isAttacker: true, attackerPoints: 20, myIndex: 1, playCount: 1, bestSoFar: null });
    const r = padWithDiscards(hand, [c('S', 10, 0)], 2, ctx, true, 'second', leadTrumpPair);
    expect(r.cards.map(x => x.id)).toEqual(['S-10-0', 'C-10-1']);
    expect(r.reason).toContain('加分');
  });

  it('padWithDiscards：第二家近台阶但 full 不跨档（ap30+固定10=40）保持 add', () => {
    const hand = [c('S', 10, 0), c('C', 10, 1), c('C', 10, 2), c('D', 5, 3), c('D', 3, 4)];
    const leadTrumpPair = classify([c('S', 3, 200), c('S', 3, 201)], cfg2);
    const ctx = ctxOf(cfg2, { isAttacker: true, attackerPoints: 30, myIndex: 1, playCount: 1, bestSoFar: null });
    expect(padWithDiscards(hand, [c('S', 10, 0)], 2, ctx, true, 'second', leadTrumpPair).cards.map(x => x.id))
      .toEqual(['S-10-0', 'D-5-3']);
  });

  it('padWithDiscards：第二家庄家方只取 add，不选 full 拆对', () => {
    const hand = [c('S', 10, 0), c('C', 10, 1), c('C', 10, 2), c('D', 5, 3), c('D', 3, 4)];
    const leadTrumpPair = classify([c('S', 3, 200), c('S', 3, 201)], cfg2);
    const ctx = ctxOf(cfg2, { isAttacker: false, attackerPoints: 20, myIndex: 1, playCount: 1, bestSoFar: null });
    expect(padWithDiscards(hand, [c('S', 10, 0)], 2, ctx, true, 'second', leadTrumpPair).cards.map(x => x.id))
      .toEqual(['S-10-0', 'D-5-3']);
  });
});

describe('pickFlushFollowCards（0a/0b 安全领出加分按 add/full 候选比较）', () => {
  const leadPair = classify([c('H', 3, 200), c('H', 3, 201)], cfg2);
  const lead10 = classify([c('H', 10, 200)], cfg2);
  // 非主仅 ♣5（不够 need=2）→ 池含主牌：add = ♣5+♠10（15），full = ♠10+♠K（20）。
  const hand = [c('C', 5, 1), c('S', 10, 2), c('S', 13, 3), c('S', 3, 4)];

  it('远离台阶但 full 实际跨 40 → 取 full', () => {
    const ctx = ctxOf(cfg2, { isAttacker: true, attackerPoints: 22 });
    const r = pickFlushFollowCards(hand, 2, ctx, leadPair, true, 0);
    expect(r.added).toBe(true);
    expect(r.cards.map(x => x.id)).toEqual(['S-10-2', 'S-13-3']);
  });

  it('近台阶但 full 不跨档（ap30）→ 保持 add', () => {
    const ctx = ctxOf(cfg2, { isAttacker: true, attackerPoints: 30 });
    const r = pickFlushFollowCards(hand, 2, ctx, leadPair, true, 0);
    expect(r.added).toBe(true);
    expect(r.cards.map(x => x.id)).toEqual(['C-5-1', 'S-10-2']);
  });

  it('庄家方只取 add，不比较 full', () => {
    const ctx = ctxOf(cfg2, { isAttacker: false, attackerPoints: 22 });
    const r = pickFlushFollowCards(hand, 2, ctx, leadPair, true, 0);
    expect(r.cards.map(x => x.id)).toEqual(['C-5-1', 'S-10-2']);
  });

  it('本墩可见分计入跨档：ap14 无可见分保持 add，可见 10 分 → full', () => {
    const ctx = ctxOf(cfg2, { isAttacker: true, attackerPoints: 14 });
    expect(pickFlushFollowCards(hand, 2, ctx, leadPair, true, 0).cards.map(x => x.id))
      .toEqual(['C-5-1', 'S-10-2']);
    expect(pickFlushFollowCards(hand, 2, ctx, lead10, true, 10).cards.map(x => x.id))
      .toEqual(['S-10-2', 'S-13-3']);
  });

  it('池限制保留：非主够 need 时 full 也不选主牌', () => {
    const pooled = [c('C', 5, 1), c('D', 3, 2), c('S', 10, 3), c('S', 13, 4)];
    const ctx = ctxOf(cfg2, { isAttacker: true, attackerPoints: 22 });
    expect(pickFlushFollowCards(pooled, 2, ctx, leadPair, true, 0).cards.map(x => x.id))
      .toEqual(['C-5-1', 'D-3-2']);
  });

  it('NT 记牌器安全：full 为凑分拆 5 对也不取主级牌 ♠2', () => {
    const ntCfg: TrumpDeclaration = { declarerIndex: 0, trumpSuit: null, level: 2 };
    const ntLead = classify([c('H', 3, 200)], ntCfg);
    const ntHand = [
      c('C', 10, 1), c('C', 10, 2), c('D', 5, 3), c('D', 5, 4), c('D', 3, 5), c('S', 2, 6),
    ];
    const ctx = ctxOf(ntCfg, { isAttacker: true, attackerPoints: 17 });
    const r = pickFlushFollowCards(ntHand, 3, ctx, ntLead, true, 0);
    expect(r.cards.map(x => x.id)).toEqual(['C-10-1', 'C-10-2', 'D-5-3']);
    expect(r.cards.some(x => x.id === 'S-2-6')).toBe(false);
  });
});


describe('pickAddOrFullPairs（对子 add/full 候选按 40 台阶比较）', () => {
  const lead3 = classify([c('H', 3, 200)], cfg2);
  const lead10 = classify([c('H', 10, 200)], cfg2);
  const zeroPair = [c('C', 3, 1), c('C', 3, 2)];         // 0 分对
  const tenPair = [c('D', 5, 3), c('D', 5, 4)];          // 10 分对
  const twentyPair = [c('C', 10, 5), c('C', 10, 6)];     // 20 分对

  it('本墩可见分计入跨档：ap20+可见10 → add 0 分不跨、full 20 分跨 40 选 full', () => {
    const ctx = ctxOf(cfg2, { isAttacker: true, attackerPoints: 20 });
    const r = pickAddOrFullPairs(ctx, lead10, m => [m === 'full' ? twentyPair : zeroPair]);
    expect(r.full).toBe(true);
    expect(r.pairs).toEqual([twentyPair]);
  });

  it('无可见分 ap20：add 0 分与 full 10 分同为档 0 → 保持 add', () => {
    const ctx = ctxOf(cfg2, { isAttacker: true, attackerPoints: 20 });
    const r = pickAddOrFullPairs(ctx, lead3, m => [m === 'full' ? tenPair : zeroPair]);
    expect(r.full).toBe(false);
    expect(r.pairs).toEqual([zeroPair]);
  });

  it('近台阶仍不跨档：ap30+可见10 → add 10 分与 full 20 分同为档 1 保持 add', () => {
    const ctx = ctxOf(cfg2, { isAttacker: true, attackerPoints: 30 });
    const r = pickAddOrFullPairs(ctx, lead10, m => [m === 'full' ? twentyPair : tenPair]);
    expect(r.full).toBe(false);
    expect(r.pairs).toEqual([tenPair]);
  });

  it('庄家方只用 add，不调用 full 选择器', () => {
    const ctx = ctxOf(cfg2, { isAttacker: false, attackerPoints: 20 });
    const modes: string[] = [];
    const r = pickAddOrFullPairs(ctx, lead10, m => {
      modes.push(m);
      return [m === 'full' ? twentyPair : zeroPair];
    });
    expect(modes).toEqual(['add']);
    expect(r.full).toBe(false);
    expect(r.pairs).toEqual([zeroPair]);
  });

  it('fixedCards 已定牌计入跨档：ap20 + 固定 10 分 → full 跨 40', () => {
    const ctx = ctxOf(cfg2, { isAttacker: true, attackerPoints: 20 });
    const r = pickAddOrFullPairs(ctx, lead3,
      m => [m === 'full' ? twentyPair : zeroPair],
      { fixedCards: [c('H', 10, 0)] });
    expect(r.full).toBe(true);
    expect(r.pairs).toEqual([twentyPair]);
  });

  it('full 候选为空时退回 add', () => {
    const ctx = ctxOf(cfg2, { isAttacker: true, attackerPoints: 30 });
    const r = pickAddOrFullPairs(ctx, lead10, m => (m === 'full' ? [] : [zeroPair]));
    expect(r.full).toBe(false);
    expect(r.pairs).toEqual([zeroPair]);
  });
});
