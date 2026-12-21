import { describe, it, expect } from 'vitest';
import { Rank, Suit } from '../types.js';
import { createCard } from '../model.js';
import type { Card, CardSuit, PlayedCards, Trick, TrumpDeclaration } from '../types.js';
import type { AIContext } from '../ai-latest/types.js';
import { selectAvoid } from '../ai-latest/avoid-ladder.js';

const cfgS2: TrumpDeclaration = { declarerIndex: 0, trumpSuit: Suit.Spades, level: 2 };
const cfgNT2: TrumpDeclaration = { declarerIndex: 0, trumpSuit: null, level: 2 };
const cfgH10: TrumpDeclaration = { declarerIndex: 0, trumpSuit: Suit.Hearts, level: 10 };

function cc(s: CardSuit, r: number, i: number): Card {
  return createCard(s, r, i);
}

/** Auto-indexed hand from [suit, rank] spec. */
function hand(spec: [CardSuit, number][]): Card[] {
  return spec.map(([s, r], i) => cc(s, r, i));
}

function ctxOf(cfg: TrumpDeclaration, over: Partial<AIContext> = {}): AIContext {
  return {
    declarerIndex: cfg.declarerIndex, trumpSuit: cfg.trumpSuit, level: cfg.level,
    myIndex: 1, isDeclarer: false, isDeclarerPartner: false, isAttacker: false,
    attackerPoints: 0, throwPenalties: [0, 0] as const,
    handCounts: [25, 25, 25, 25] as const, trickHistory: [], reveals: [],
    playCount: 1, leadPlayerIndex: 0, trickPlays: [], bestSoFar: null,
    ntState: null, bottomCards: [], debug: false,
    ...over,
  };
}

function ids(cards: readonly Card[]): string[] {
  return cards.map(c => c.id).sort();
}

/** A completed trick whose only non-empty play is myIndex's. */
function playedByMe(cards: Card[], myIndex = 1): Trick {
  const pattern = {
    type: 'single' as const, cards, length: cards.length,
    pairCount: 0, tractors: [], hasTractor: false,
  };
  const play = (cs: Card[]): PlayedCards => ({ cards: cs, pattern, leadSuit: null });
  const plays: [PlayedCards, PlayedCards, PlayedCards, PlayedCards] = [
    play([]), play([]), play([]), play([]),
  ];
  plays[myIndex] = play(cards);
  return { plays, leadPlayerIndex: 0, winnerIndex: 0, points: 0 };
}

describe('统一避分选牌器 · 有主局 优先级 1（副牌非分单张）', () => {
  it('整门纯单张：张数少优先，其次最大有效点数，再 SHCD', () => {
    // 三门都是 2 张：H 最大 4、C 最大 4、D 最大 9 → H（SHCD 先于 C）
    const h1 = hand([['H', 3], ['H', 4], ['C', 3], ['C', 4], ['D', 8], ['D', 9]]);
    expect(ids(selectAvoid(h1, 2, ctxOf(cfgS2)))).toEqual(['H-3-0', 'H-4-1']);
    // H 最大 6、C 最大 4 → C 先
    const h2 = hand([['H', 3], ['H', 6], ['C', 3], ['C', 4]]);
    expect(ids(selectAvoid(h2, 2, ctxOf(cfgS2)))).toEqual(['C-3-2', 'C-4-3']);
    // D 只有 1 张（张数少优先）→ D；再回收第二门
    const h3 = hand([['H', 3], ['H', 6], ['C', 4], ['C', 8], ['D', 7]]);
    expect(ids(selectAvoid(h3, 3, ctxOf(cfgS2)))).toEqual([
      'D-7-4', 'H-3-0', 'H-6-1',
    ]);
  });

  it('整门 0 分无拖拉机允许非分对子；有分花色不会整门垫', () => {
    const nonTractor = hand([['C', 3], ['C', 3], ['C', 7]]);
    expect(ids(selectAvoid(nonTractor, 3, ctxOf(cfgS2)))).toEqual([
      'C-3-0', 'C-3-1', 'C-7-2',
    ]);
    // H 门含分（H5）不能整门垫；C 门纯单张先于一切
    const withPoint = hand([['H', 3], ['H', 5], ['C', 6], ['C', 7]]);
    expect(ids(selectAvoid(withPoint, 2, ctxOf(cfgS2)))).toEqual([
      'C-6-2', 'C-7-3',
    ]);
  });

  it('逐张填非分单张：有效点数升序，平局按 SHCD', () => {
    // 两门各 3 张（超过 need=2，不走整门分支）
    const h1 = hand([['H', 3], ['H', 6], ['H', 9], ['C', 4], ['C', 8], ['C', 12]]);
    expect(ids(selectAvoid(h1, 2, ctxOf(cfgS2)))).toEqual(['C-4-3', 'H-3-0']);
    // 同点数 6：H 先于 C
    const h2 = hand([['H', 6], ['H', 7], ['H', 9], ['C', 6], ['C', 7], ['C', 9]]);
    expect(ids(selectAvoid(h2, 2, ctxOf(cfgS2)))).toEqual(['C-6-3', 'H-6-0']);
  });

  it('留门保护：跳过该花色最后一张非分单张；全部受保护时允许取', () => {
    // H3 是 H 门最后一张非分单牌且 H 门仍有分牌 H5 → 跳过，取 C6
    const h1 = hand([['H', 3], ['H', 5], ['C', 6], ['C', 8]]);
    expect(ids(selectAvoid(h1, 1, ctxOf(cfgS2)))).toEqual(['C-6-2']);
    // H3 / D4 均受保护 → 允许取最小的 H3
    const h2 = hand([['H', 3], ['H', 5], ['D', 4], ['D', 5]]);
    expect(ids(selectAvoid(h2, 1, ctxOf(cfgS2)))).toEqual(['H-3-0']);
  });
});

describe('统一避分选牌器 · 有主局 优先级 2（副牌非分对牌）', () => {
  it('拆对留大：J 单 + 99 对 need=2 → 取 99 留 J', () => {
    const h = hand([
      ['H', 11],
      ['H', 7], ['H', 7], ['H', 8], ['H', 8], // H 门拖拉机，避开整门/单张分支
      ['C', 9], ['C', 9],
      ['C', 10], // 让 C 门含分，不走 0 分整门
    ]);
    expect(ids(selectAvoid(h, 2, ctxOf(cfgS2)))).toEqual(['C-9-5', 'C-9-6']);
  });

  it('拆对留大：3 单 + 99 对 need=2 → 取 3+9 留 9', () => {
    const h = hand([
      ['H', 3],
      ['H', 7], ['H', 7], ['H', 8], ['H', 8],
      ['C', 9], ['C', 9],
      ['C', 10],
    ]);
    expect(ids(selectAvoid(h, 2, ctxOf(cfgS2)))).toEqual(['C-9-6', 'H-3-0']);
  });

  it('单张不够再取对（单张先出尽，再拆对补位）', () => {
    const h = hand([['H', 3], ['H', 6], ['C', 9], ['C', 9], ['C', 10]]);
    // H 门 2 张纯单张（need=3 整门垫出）→ 余 1 张从 C9 对补位
    expect(ids(selectAvoid(h, 3, ctxOf(cfgS2)))).toEqual(['C-9-3', 'H-3-0', 'H-6-1']);
  });

  it('整对可放时优先整对（need=2，两个非分单张填满时不动对子）', () => {
    const h = hand([['H', 3], ['H', 6], ['C', 9], ['C', 9], ['C', 10]]);
    expect(ids(selectAvoid(h, 2, ctxOf(cfgS2)))).toEqual(['H-3-0', 'H-6-1']);
  });
});

describe('统一避分选牌器 · 优先级 3（副牌单张 5）', () => {
  it('单张 5 优先，且优先“该花色唯一分牌就是这张 5”的花色', () => {
    const h = hand([['H', 5], ['C', 5], ['C', 10]]);
    expect(ids(selectAvoid(h, 1, ctxOf(cfgS2)))).toEqual(['H-5-0']);
  });

  it('无“唯一分牌”花色时退回任意独立单张 5（SHCD）', () => {
    const h = hand([['H', 5], ['H', 10], ['C', 5], ['C', 10]]);
    expect(ids(selectAvoid(h, 1, ctxOf(cfgS2)))).toEqual(['H-5-0']);
  });

  it('不拆 5 对：有独立单张 5 时取单张', () => {
    const h = hand([['H', 5], ['H', 5], ['C', 5], ['C', 10]]);
    expect(ids(selectAvoid(h, 1, ctxOf(cfgS2)))).toEqual(['C-5-2']);
  });

  it('一次出牌第 3 档最多取一张 5，第二张 5 排在有主副拖拉机之后', () => {
    const h = hand([
      ['H', 5], ['C', 5],
      ['D', 3], ['D', 3], ['D', 4], ['D', 4],
    ]);
    expect(ids(selectAvoid(h, 5, ctxOf(cfgS2)))).toEqual([
      'D-3-2', 'D-3-3', 'D-4-4', 'D-4-5', 'H-5-0',
    ]);
  });

  it('庄家方不再跳过第 3 档：attackerPoints + 可见分 >= 40 也取单张 5', () => {
    const h = hand([['H', 5], ['S', 3]]);
    expect(ids(selectAvoid(h, 1, ctxOf(cfgS2, { attackerPoints: 35 }), { visiblePoints: 5 })))
      .toEqual(['H-5-0']);
    expect(ids(selectAvoid(h, 1, ctxOf(cfgS2, { attackerPoints: 30 }), { visiblePoints: 5 })))
      .toEqual(['H-5-0']);
    expect(ids(selectAvoid(h, 1, ctxOf(cfgS2, {
      isAttacker: true, attackerPoints: 50,
    }), { visiblePoints: 10 }))).toEqual(['H-5-0']);
  });
});

describe('统一避分选牌器 · 优先级 4（副牌无分拖拉机）', () => {
  it('无分拖拉机整段优先于主牌', () => {
    const h = hand([['D', 3], ['D', 3], ['D', 4], ['D', 4], ['S', 7]]);
    expect(ids(selectAvoid(h, 4, ctxOf(cfgS2)))).toEqual([
      'D-3-0', 'D-3-1', 'D-4-2', 'D-4-3',
    ]);
  });

  it('含分拖拉机不在第 4 档：先取主牌 A 以下单张，再按分牌规则取 10 对', () => {
    const h = hand([
      ['D', 9], ['D', 9], ['D', 10], ['D', 10],
      ['S', 7], ['S', 8],
    ]);
    expect(ids(selectAvoid(h, 4, ctxOf(cfgS2)))).toEqual([
      'D-10-2', 'D-10-3', 'S-7-4', 'S-8-5',
    ]);
  });

  it('被迫拆含分拖拉机：先取 10 对，再兜底拆 9 对', () => {
    const h = hand([['D', 9], ['D', 9], ['D', 10], ['D', 10]]);
    expect(ids(selectAvoid(h, 3, ctxOf(cfgS2)))).toEqual([
      'D-10-2', 'D-10-3', 'D-9-0',
    ]);
  });

  it('重叠拖拉机段不重复取牌：7-8-9 的 7-8 与 8-9 段不能同时入精确覆盖', () => {
    // detectTractors 会同时给出 7-8、8-9、7-8-9 三段；需 8 张时旧实现
    // 选 7-8 + 8-9，8 对重复进入出牌，导致手牌张数错位、小局中止。
    const h = hand([
      ['D', 7], ['D', 7], ['D', 8], ['D', 8], ['D', 9], ['D', 9],
      ['S', 3], ['S', 4],
    ]);
    expect(ids(selectAvoid(h, 8, ctxOf(cfgS2)))).toEqual([
      'D-7-0', 'D-7-1', 'D-8-2', 'D-8-3', 'D-9-4', 'D-9-5', 'S-3-6', 'S-4-7',
    ]);
  });
});

describe('统一避分选牌器 · 优先级 5-7（主牌 A 以下，仅限有主局）', () => {
  it('A 以下主牌单张 > 独立对子 > 拖拉机整段', () => {
    const pairHand = hand([['S', 3], ['S', 4], ['S', 4]]);
    expect(ids(selectAvoid(pairHand, 1, ctxOf(cfgS2)))).toEqual(['S-3-0']);
    expect(ids(selectAvoid(pairHand, 3, ctxOf(cfgS2)))).toEqual(['S-3-0', 'S-4-1', 'S-4-2']);

    const tractorHand = hand([
      ['S', 3],
      ['S', 6], ['S', 6], ['S', 7], ['S', 7],
    ]);
    expect(ids(selectAvoid(tractorHand, 5, ctxOf(cfgS2)))).toEqual([
      'S-3-0', 'S-6-1', 'S-6-2', 'S-7-3', 'S-7-4',
    ]);
  });

  it('拖拉机成员不在第 6 档：有独立对先取独立对', () => {
    const h = hand([
      ['S', 6], ['S', 6], ['S', 7], ['S', 7],
      ['S', 4], ['S', 4],
    ]);
    expect(ids(selectAvoid(h, 2, ctxOf(cfgS2)))).toEqual(['S-4-4', 'S-4-5']);
  });

  it('主牌 A 属第 8 档（在分数牌之前），不属严格 A 以下', () => {
    const h = hand([['S', 14], ['H', 10]]);
    expect(ids(selectAvoid(h, 1, ctxOf(cfgS2)))).toEqual(['S-14-0']);
  });

  it('主牌 A 为等级时，副级牌 A 归第 8 档而非 A 以下', () => {
    const cfgHA: TrumpDeclaration = { declarerIndex: 0, trumpSuit: Suit.Hearts, level: 14 };
    const h = hand([['H', 3], ['H', 4], ['H', 4], ['S', 14]]);
    expect(ids(selectAvoid(h, 3, ctxOf(cfgHA)))).toEqual(['H-3-0', 'H-4-1', 'H-4-2']);
  });

  it('无主局跳过 5-7 档：非分级牌归第 8 档，在分数牌之前', () => {
    const h = hand([['S', 2], ['H', 10]]);
    expect(ids(selectAvoid(h, 1, ctxOf(cfgNT2)))).toEqual(['S-2-0']);
  });

  it('整段放不下时被迫拆拖拉机（按有效点数兜底）', () => {
    const h = hand([['S', 6], ['S', 6], ['S', 7], ['S', 7]]);
    expect(ids(selectAvoid(h, 2, ctxOf(cfgS2)))).toEqual(['S-6-0', 'S-6-1']);
  });
});

describe('统一避分选牌器 · 优先级 8（主牌 A 或非分级牌）', () => {
  it('按有效点数从小到大，同级跨花色按 SHCD', () => {
    const h = hand([['S', 14], ['S', 2], ['H', 2], ['D', 2]]);
    // S14 eff 614 < H2/D2 副级牌 700（SHCD H 先）< S2 主级牌 800
    expect(ids(selectAvoid(h, 3, ctxOf(cfgS2)))).toEqual([
      'D-2-3', 'H-2-2', 'S-14-0',
    ]);
  });

  it('NT 同级牌：独立单张先于对子成员，再按 id', () => {
    const h = [
      cc('S', 2, 0),
      cc('H', 2, 1), cc('H', 2, 2),
    ];
    expect(ids(selectAvoid(h, 2, ctxOf(cfgNT2)))).toEqual(['H-2-1', 'S-2-0']);
  });

  it('分等级牌归第 9 档：主 A 先于分等级牌；非常主分牌先于常主分牌', () => {
    const h1 = hand([['H', 14], ['S', 10]]);
    expect(ids(selectAvoid(h1, 1, ctxOf(cfgH10)))).toEqual(['H-14-0']);
    // level 10、♥ 主：♥K 非常主分牌 vs ♠10 副级牌常主分牌 → ♥K
    const h2 = hand([['H', 13], ['S', 10]]);
    expect(ids(selectAvoid(h2, 1, ctxOf(cfgH10)))).toEqual(['H-13-0']);
  });
});

describe('统一避分选牌器 · 优先级 9（分牌）', () => {
  it('5 组先于 10/K 组（主牌单 5 先于副牌单 10）', () => {
    const h = hand([['S', 5], ['H', 10]]);
    expect(ids(selectAvoid(h, 1, ctxOf(cfgS2)))).toEqual(['S-5-0']);
  });

  it('同组内副牌先于主牌', () => {
    const h = hand([['H', 10], ['S', 10]]);
    expect(ids(selectAvoid(h, 1, ctxOf(cfgS2)))).toEqual(['H-10-0']);
  });

  it('同组同牌别：独立单张先于拆对（主牌单 K 先于主牌对 10，need=1）', () => {
    const h = hand([['S', 13], ['S', 10], ['S', 10]]);
    expect(ids(selectAvoid(h, 1, ctxOf(cfgS2)))).toEqual(['S-13-0']);
  });

  it('10 先于 K（同组同单位类）；非常主先于常主', () => {
    const h1 = hand([['S', 10], ['S', 13]]);
    expect(ids(selectAvoid(h1, 1, ctxOf(cfgS2)))).toEqual(['S-10-0']);
    // level 10、♥ 主：♥K 非常主 vs ♠10 级牌常主
    const h2 = hand([['H', 13], ['S', 10]]);
    expect(ids(selectAvoid(h2, 1, ctxOf(cfgH10)))).toEqual(['H-13-0']);
  });

  it('副牌 5 对 vs 副牌单 10 且 need=1 → 5 组先，拆 5 对出一张', () => {
    const h = hand([['H', 5], ['H', 5], ['D', 10]]);
    expect(ids(selectAvoid(h, 1, ctxOf(cfgS2)))).toEqual(['H-5-0']);
  });

  it('分等级牌后置：非级牌分牌先于牌面为 5/10/K 的级牌', () => {
    const cfgH5: TrumpDeclaration = { declarerIndex: 0, trumpSuit: Suit.Hearts, level: 5 };
    const h1 = hand([['H', 5], ['H', 13]]);
    expect(ids(selectAvoid(h1, 1, ctxOf(cfgH5)))).toEqual(['H-13-1']);
    // 副牌 10 先于常主 5：分等级牌不再占据 5 组优先
    const h2 = hand([['S', 10], ['H', 5]]);
    expect(ids(selectAvoid(h2, 1, ctxOf(cfgH5)))).toEqual(['S-10-0']);
  });

  it('多张 5 可用：need=2 取两张单 5', () => {
    const h = hand([['H', 5], ['C', 5]]);
    expect(ids(selectAvoid(h, 2, ctxOf(cfgS2)))).toEqual(['C-5-1', 'H-5-0']);
  });

  it('同组内副牌 10 先于主牌：副牌 10 先于主牌 10', () => {
    // 两门副牌，H 先于 D
    const h = hand([['S', 13], ['H', 10], ['D', 10]]);
    expect(ids(selectAvoid(h, 1, ctxOf(cfgS2)))).toEqual(['H-10-1']);
  });
});

describe('统一避分选牌器 · 优先级 10（王）', () => {
  it('小王总是先于大王，即使要拆对', () => {
    const h = [
      cc('J', Rank.SmallJoker, 0), cc('J', Rank.SmallJoker, 1),
      cc('J', Rank.BigJoker, 2),
    ];
    expect(ids(selectAvoid(h, 1, ctxOf(cfgS2)))).toEqual(['J-15-0']);
  });

  it('王对拆对仅在需要时：need=2 取整对小王，不动大王对', () => {
    const h = [
      cc('J', Rank.SmallJoker, 0), cc('J', Rank.SmallJoker, 1),
      cc('J', Rank.BigJoker, 2), cc('J', Rank.BigJoker, 3),
    ];
    expect(ids(selectAvoid(h, 2, ctxOf(cfgS2)))).toEqual(['J-15-0', 'J-15-1']);
  });

  it('王排在分牌之后', () => {
    const h = [cc('J', Rank.BigJoker, 0), cc('H', 10, 1)];
    expect(ids(selectAvoid(h, 1, ctxOf(cfgS2)))).toEqual(['H-10-1']);
  });
});

describe('统一避分选牌器 · NT key', () => {
  it('≤9 先于 J 以上，同带按有效点数、SHCD', () => {
    const h = hand([['H', 11], ['H', 3], ['H', 9], ['C', 4]]);
    expect(ids(selectAvoid(h, 2, ctxOf(cfgNT2)))).toEqual(['C-4-3', 'H-3-1']);
  });

  it('非长花色先于长花色', () => {
    // 长门 H：AAKKQQJJ 拖拉机控制 + H3；C4 非长
    const h = hand([
      ['H', 14], ['H', 14], ['H', 13], ['H', 13],
      ['H', 12], ['H', 12], ['H', 11], ['H', 11],
      ['H', 3],
      ['C', 4],
    ]);
    expect(ids(selectAvoid(h, 1, ctxOf(cfgNT2)))).toEqual(['C-4-9']);
  });

  it('动态顶张：已打出的高牌扣减后顶张下调，H7 成为控制张最后出', () => {
    const played: Card[] = [];
    let idx = 100;
    for (const r of [14, 13, 12, 11, 10, 9, 8]) {
      played.push(cc('H', r, idx++), cc('H', r, idx++));
    }
    const pool = [cc('H', 7, 0), cc('H', 6, 1), cc('C', 11, 2)];
    const ctx = ctxOf(cfgNT2, { trickHistory: [playedByMe(played)] });
    // 动态顶张 7 → H7 是控制张、H6 非控制低带、CJ 非控制高带；
    // need=2 取 H6 + CJ，留下控制张 H7（若无动态顶张会取 H6 + H7）
    expect(ids(selectAvoid(pool, 2, ctx))).toEqual(['C-11-2', 'H-6-1']);
  });

  it('长花色只剩 1 张单牌时 active 失效（不再算长）', () => {
    // 初始手牌（当前 + 已打）有长门 H；当前只剩 H3 单张 + C4
    const played = hand([
      ['H', 14], ['H', 14], ['H', 13], ['H', 13],
      ['H', 12], ['H', 12], ['H', 11], ['H', 11],
    ]);
    const pool = [cc('H', 3, 50), cc('C', 4, 51)];
    const ctx = ctxOf(cfgNT2, { trickHistory: [playedByMe(played)] });
    // 若 H 仍是长花色，C4（非长）应先于 H3；失效后同带按点数 → H3
    expect(ids(selectAvoid(pool, 1, ctx))).toEqual(['H-3-50']);
  });

  it('长花色只剩 1 对时 active 失效（不再算长）', () => {
    const played = hand([
      ['H', 14], ['H', 14], ['H', 13], ['H', 13],
      ['H', 12], ['H', 12], ['H', 11], ['H', 11],
    ]);
    const pool = [cc('H', 3, 50), cc('H', 3, 51), cc('C', 4, 52)];
    const ctx = ctxOf(cfgNT2, { trickHistory: [playedByMe(played)] });
    // 失效后两张 H3 与 C4 同键（非长），H3 较小 → 取整对 H3 留 C4
    expect(ids(selectAvoid(pool, 2, ctx))).toEqual(['H-3-50', 'H-3-51']);
  });

  it('对子用同一 NT key：非长花色对子先于长花色对子', () => {
    const played = hand([
      ['H', 14], ['H', 14], ['H', 13], ['H', 13],
      ['H', 12], ['H', 12], ['H', 11], ['H', 11],
    ]);
    const pool = [
      cc('H', 3, 50), cc('H', 3, 51),
      cc('H', 5, 52), // 让当前 H 门 ≥3 张，长花色 active
      cc('C', 6, 53), cc('C', 6, 54),
    ];
    const ctx = ctxOf(cfgNT2, { trickHistory: [playedByMe(played)] });
    expect(ids(selectAvoid(pool, 2, ctx))).toEqual(['C-6-53', 'C-6-54']);
  });
});

describe('统一避分选牌器 · 边界与整单位限制', () => {
  it('只从传入候选池选牌，不选池外牌', () => {
    const h = hand([['H', 3], ['H', 10]]);
    const pool = [h[1]];
    expect(ids(selectAvoid(pool, 1, ctxOf(cfgS2)))).toEqual(['H-10-1']);
  });

  it('need 超过候选数时返回全部候选', () => {
    const h = hand([['H', 3], ['H', 10]]);
    expect(ids(selectAvoid(h, 5, ctxOf(cfgS2)))).toEqual(['H-10-1', 'H-3-0']);
  });

  it('wholeUnitsOnly：不拆对，凑不满时返回更少（不抢无分墩用）', () => {
    const pair = hand([['C', 3], ['C', 3]]);
    expect(selectAvoid(pair, 1, ctxOf(cfgS2), { wholeUnitsOnly: true })).toEqual([]);
    expect(ids(selectAvoid(pair, 2, ctxOf(cfgS2), { wholeUnitsOnly: true }))).toEqual([
      'C-3-0', 'C-3-1',
    ]);
  });

  it('pairSlots：整对选牌且不走副牌整门垫出捷径', () => {
    // 普通盘：整门 C8（2 张）先于 H 门（4 张）被垫，再取 H4 → C8+H4。
    // pairSlots：跳过整门分支，按统一梯子取最小的两对 H4、H6。
    const h = hand([['C', 8], ['C', 8], ['H', 4], ['H', 4], ['H', 6], ['H', 6]]);
    expect(ids(selectAvoid(h, 4, ctxOf(cfgS2), { pairSlots: true }))).toEqual([
      'H-4-2', 'H-4-3', 'H-6-4', 'H-6-5',
    ]);
    expect(ids(selectAvoid(h, 1, ctxOf(cfgS2), { pairSlots: true }))).toEqual([]);
  });
});
