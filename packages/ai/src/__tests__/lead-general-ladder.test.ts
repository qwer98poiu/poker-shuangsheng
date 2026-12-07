/**
 * 当前领出主线：庄家方 庄1 → 通用2（不出纯主拖）→ 通用3 →
 * 庄3.5（主拖）→ 通用4 → 通用5+；闲家 通用2/3/4。
 *
 * 庄3.5 限制：庄家 ≥20 禁 A 以上主拖，对家 ≥15 禁 0 分主拖；
 * 无主局不出庄3.5，主拖落回通用6。
 */
import { describe, it, expect } from 'vitest';
import { createCard } from '../model.js';
import { classify, Rank, SpecialSuit, Suit } from '../types.js';
import type { Card, CardSuit, PlayedCards, Trick, TrumpDeclaration } from '../types.js';
import type { AIContext } from '../ai-latest/types.js';
import { minimalContext } from '../ai-latest/types.js';
import { aiLeadPlay } from '../ai-latest/index.js';
import {
  forbidsDeclarerSideMainTractor, hasWorthLeadCards,
} from '../ai-latest/lead.js';

const CFG: TrumpDeclaration = { trumpSuit: Suit.Hearts, level: Rank.Two, declarerIndex: 0 };
const NT: TrumpDeclaration = { ...CFG, trumpSuit: null };

let idSeq = 0;
const c = (suit: CardSuit, rank: number): Card => createCard(suit, rank as Rank, idSeq++);
const joker = (rank: Rank): Card => createCard(SpecialSuit.Joker, rank, idSeq++);
const show = (cards: readonly Card[]): string => cards.map(x => `${x.suit}${x.rank}`).join(',');

const H = Suit.Hearts;
const C = Suit.Clubs;
const S = Suit.Spades;

function ctxOf(
  role: 'declarer' | 'partner' | 'attacker',
  handCount = 25,
  cfg: TrumpDeclaration = CFG,
): AIContext {
  const idx = role === 'declarer' ? 0 : role === 'partner' ? 2 : 1;
  return {
    ...minimalContext(cfg),
    myIndex: idx,
    isDeclarer: role === 'declarer',
    isDeclarerPartner: role === 'partner',
    isAttacker: role === 'attacker',
    handCounts: [handCount, handCount, handCount, handCount] as const,
  };
}

/** 0 分低张主拖 ♥4433 + 副牌填充。 */
const lowTT = (): Card[] => [c(H, 4), c(H, 4), c(H, 3), c(H, 3), c(S, 7), c(S, 8)];
/** 0 分 A 以上主拖：小王对 + 级牌对。 */
const highTT = (): Card[] => [
  joker(Rank.SmallJoker), joker(Rank.SmallJoker), c(H, 2), c(H, 2), c(S, 7), c(S, 8),
];
/** 含分主拖 ♥5544（5 是分牌）。 */
const pointsTT = (): Card[] => [c(H, 5), c(H, 5), c(H, 4), c(H, 4), c(S, 7), c(S, 8)];
/** 副拖拉机 ♣4433 + 填充。 */
const offTractor = (): Card[] => [c(C, 4), c(C, 4), c(C, 3), c(C, 3), c(C, 7), c(S, 8)];
/** 副牌顶张 ♣A。 */
const topOnly = (): Card[] => [c(C, 14), c(C, 7), c(S, 8), c(H, 8)];
/** 庄1 的前置控制张 + 主拖。 */
const drainPlusTT = (): Card[] => [
  c(H, 4), c(H, 4), c(H, 3), c(H, 3), c(C, 14), c(C, 14), c(C, 13), c(C, 13), c(S, 8),
];

describe('领出主线 — 接线与档位', () => {
  it('庄家方：庄1 先于通用2', () => {
    for (const role of ['declarer', 'partner'] as const) {
      const r = aiLeadPlay(drainPlusTT(), ctxOf(role, 20));
      expect(r.tier).toBe('庄1');
      expect(show(r.cards)).toBe('C14,C14,C13,C13');
    }
  });

  it('庄家方：副拖拉机走通用2', () => {
    const r = aiLeadPlay(offTractor(), ctxOf('declarer', 9));
    expect(r.tier).toBe('通用2');
    expect(show(r.cards)).toBe('C4,C4,C3,C3');
  });

  it('庄家方：副牌顶张走通用3', () => {
    const r = aiLeadPlay(topOnly(), ctxOf('declarer', 9));
    expect(r.tier).toBe('通用3');
    expect(show(r.cards)).toBe('C14');
  });

  it('庄家方：通用2 不出纯主拖，主拖后置到庄3.5', () => {
    for (const role of ['declarer', 'partner'] as const) {
      const r = aiLeadPlay(lowTT(), ctxOf(role, 9));
      expect(r.tier).toBe('庄3.5');
      expect(show(r.cards)).toBe('H4,H4,H3,H3');
    }
  });

  it('庄3.5 在通用4 之前', () => {
    // ♣99 是直接断门副对（通用4 候选），主拖应先出。
    const hand = [c(H, 4), c(H, 4), c(H, 3), c(H, 3), c(C, 9), c(C, 9), c(S, 7)];
    const r = aiLeadPlay(hand, ctxOf('declarer', 9));
    expect(r.tier).toBe('庄3.5');
    expect(show(r.cards)).toBe('H4,H4,H3,H3');
  });

  it('闲家：通用2 仍含纯主拖，没有庄3.5', () => {
    const r = aiLeadPlay(lowTT(), ctxOf('attacker', 20));
    expect(r.tier).toBe('通用2');
    expect(show(r.cards)).toBe('H4,H4,H3,H3');
  });
});

describe('庄3.5 — 座位与张数限制', () => {
  it('庄家 ≥20 禁 A 以上主拖，<20 不限', () => {
    const high20 = aiLeadPlay(highTT(), ctxOf('declarer', 20));
    expect(high20.tier).toBe('通用');
    const high19 = aiLeadPlay(highTT(), ctxOf('declarer', 19));
    expect(high19.tier).toBe('庄3.5');
    expect(show(high19.cards)).toBe('J15,J15,H2,H2');
  });

  it('庄家 ≥20 允许 0 分低张主拖', () => {
    const r = aiLeadPlay(lowTT(), ctxOf('declarer', 20));
    expect(r.tier).toBe('庄3.5');
    expect(show(r.cards)).toBe('H4,H4,H3,H3');
  });

  it('对家 ≥15 禁 0 分主拖，<15 不限', () => {
    const low20 = aiLeadPlay(lowTT(), ctxOf('partner', 20));
    expect(low20.tier).toBe('通用');
    const low14 = aiLeadPlay(lowTT(), ctxOf('partner', 14));
    expect(low14.tier).toBe('庄3.5');
    expect(show(low14.cards)).toBe('H4,H4,H3,H3');
  });

  it('对家 ≥15 仍允许含分主拖', () => {
    const r = aiLeadPlay(pointsTT(), ctxOf('partner', 20));
    expect(r.tier).toBe('庄3.5');
    expect(show(r.cards)).toBe('H5,H5,H4,H4');
  });

  it('无主局不出庄3.5，主拖落回通用档', () => {
    const hand = [
      joker(Rank.SmallJoker), joker(Rank.SmallJoker), c(H, 2), c(H, 2), c(S, 7), c(S, 8),
    ];
    const r = aiLeadPlay(hand, ctxOf('declarer', 14, NT));
    expect(r.tier).toBe('通用');
  });

  it('判据函数：按座位与阈值', () => {
    const d = ctxOf('declarer', 20);
    const p = ctxOf('partner', 20);
    const a = ctxOf('attacker', 20);
    const high = highTT().slice(0, 4);
    const low = lowTT().slice(0, 4);
    const points = pointsTT().slice(0, 4);
    expect(forbidsDeclarerSideMainTractor(high, d, 20)).toBe(true);
    expect(forbidsDeclarerSideMainTractor(high, d, 19)).toBe(false);
    expect(forbidsDeclarerSideMainTractor(low, d, 20)).toBe(false);
    expect(forbidsDeclarerSideMainTractor(points, d, 20)).toBe(false);
    expect(forbidsDeclarerSideMainTractor(low, p, 15)).toBe(true);
    expect(forbidsDeclarerSideMainTractor(low, p, 14)).toBe(false);
    expect(forbidsDeclarerSideMainTractor(points, p, 20)).toBe(false);
    expect(forbidsDeclarerSideMainTractor(low, a, 20)).toBe(false);
  });
});

/** 一墩里只有我在某一槽位的出牌，用于构造「我已打出的该门」历史。
 *  领出者与赢家都设为别人，避免触发 0a/0b/0c 的「上一墩我领出」证据。 */
function trickOfMyPlays(myIndex: number, cards: Card[], cfg: TrumpDeclaration = CFG): Trick {
  const lead = (myIndex + 1) % 4;
  const slots = [0, 1, 2, 3].map(() => ({
    cards: [] as Card[], pattern: classify([], cfg), leadSuit: null as CardSuit | null,
  }));
  slots[(myIndex - lead + 4) % 4] = { cards, pattern: classify(cards, cfg), leadSuit: null };
  return {
    plays: slots as [PlayedCards, PlayedCards, PlayedCards, PlayedCards],
    leadPlayerIndex: lead,
    winnerIndex: lead,
    points: 0,
  };
}

/** 初始该门张数 = 当前整手 + 我已打出的该门（不含底牌）。 */
function ctxWithPlayed(
  role: 'declarer' | 'partner' | 'attacker',
  hand: Card[],
  played: Card[],
  cfg: TrumpDeclaration = CFG,
): AIContext {
  const base = ctxOf(role, hand.length, cfg);
  return { ...base, trickHistory: [trickOfMyPlays(base.myIndex, played, cfg)] };
}

/** 同门低点数填充牌（默认等级 2，从 3 起避开 2）。 */
const fillers = (n: number, from = 3): Card[] =>
  Array.from({ length: n }, (_, i) => c(S, from + i));

describe('0d — 整手副牌冒险甩', () => {
  it('K+A 两张：纯单张不设初始门槛，仍甩', () => {
    // 另一张 ♠A 还没现身，最坏情况下会盖住 ♠K；0d 仍整手甩出。
    const hand = [c(S, 13), c(S, 14)];
    for (const role of ['declarer', 'partner', 'attacker'] as const) {
      const r = aiLeadPlay(hand, ctxOf(role, 2));
      expect(r.tier).toBe('0d');
      expect(show(r.cards)).toBe('S13,S14');
    }
  });

  it('带对子的高单整手：次顶张档不设初始门槛，仍甩', () => {
    // 无出牌历史（初始张数 = 当前张数）也甩；有历史照甩，不参与次顶张档判据。
    const cases: Card[][] = [
      [c(S, 12), c(S, 12), c(S, 14)],
      [c(S, 13), c(S, 13), c(S, 14)],
      [c(S, 14), c(S, 14), c(S, 12), c(S, 12), c(S, 13)],
    ];
    for (const hand of cases) {
      expect(aiLeadPlay(hand, ctxOf('declarer', hand.length)).tier).toBe('0d');
      const r = aiLeadPlay(hand, ctxWithPlayed('declarer', hand, fillers(2)));
      expect(r.tier).toBe('0d');
      expect(show(r.cards)).toBe(show(hand));
    }
  });

  it('含对子的 Q 档仍要初始 ≥9；次顶张档不再受初始张数影响', () => {
    // Q + K + K：最小单张 Q 低于次顶张 K，走 Q 档。
    const qMixed = [c(S, 12), c(S, 13), c(S, 13)];
    // 3 + 4 = 7：不到 Q 档门槛 9。
    expect(aiLeadPlay(qMixed, ctxWithPlayed('declarer', qMixed, fillers(4))).tier).not.toBe('0d');
    // 3 + 6 = 9：Q 档。
    expect(aiLeadPlay(qMixed, ctxWithPlayed('declarer', qMixed, fillers(6))).tier).toBe('0d');
    // 对照：K+ 混合手（Q + Q + A）初始 3 + 4 = 7 仍甩。
    const kMixed = [c(S, 12), c(S, 12), c(S, 14)];
    expect(aiLeadPlay(kMixed, ctxWithPlayed('declarer', kMixed, fillers(4))).tier).toBe('0d');
  });

  it('纯单张 Q 档：初始该门 ≥9 才甩', () => {
    const qa = [c(S, 12), c(S, 14)];
    // 2 + 6 = 8：不到 Q 档门槛
    expect(aiLeadPlay(qa, ctxWithPlayed('declarer', qa, fillers(6))).tier).not.toBe('0d');
    // 2 + 7 = 9：Q 档
    expect(aiLeadPlay(qa, ctxWithPlayed('declarer', qa, fillers(7))).tier).toBe('0d');
  });

  it('混合手 Q 档：初始该门 ≥9 才甩', () => {
    const qMixed = [c(S, 12), c(S, 13), c(S, 13)];
    // 3 + 5 = 8：不到 Q 档门槛
    expect(aiLeadPlay(qMixed, ctxWithPlayed('declarer', qMixed, fillers(5)))
      .tier).not.toBe('0d');
    // 3 + 6 = 9：Q 档
    expect(aiLeadPlay(qMixed, ctxWithPlayed('declarer', qMixed, fillers(6))).tier).toBe('0d');
  });

  it('等级 A/K：Q 是次顶张，与 K 同判据', () => {
    const levelA: TrumpDeclaration = { ...CFG, level: Rank.Ace };
    const levelK: TrumpDeclaration = { ...CFG, level: Rank.King };
    // 等级 A：K 是顶张、Q 是次顶张；KK + Q 初始 8 可甩。
    const qa = [c(S, 13), c(S, 13), c(S, 12)];
    expect(aiLeadPlay(qa, ctxWithPlayed('declarer', qa, fillers(5), levelA)).tier).toBe('0d');
    // 等级 2 同一手：Q 低于次顶张 K，初始 8 不够（Q 档要 9）。
    expect(aiLeadPlay(qa, ctxWithPlayed('declarer', qa, fillers(5))).tier).not.toBe('0d');
    // 等级 K：A 是顶张、Q 是次顶张；AA + Q 初始 8 可甩。
    const qk = [c(S, 14), c(S, 14), c(S, 12)];
    expect(aiLeadPlay(qk, ctxWithPlayed('declarer', qk, fillers(5), levelK)).tier).toBe('0d');
  });

  it('纯对子：所有对子 ≥7 即甩，不设初始门槛', () => {
    // AA + QQ（非连续对，牌型为甩）；无出牌历史也甩。
    const big = [c(S, 14), c(S, 14), c(S, 12), c(S, 12)];
    expect(aiLeadPlay(big, ctxOf('declarer', big.length)).tier).toBe('0d');
    // 4 + 3 = 7：初始张数不参与判据，仍甩。
    expect(aiLeadPlay(big, ctxWithPlayed('declarer', big, fillers(3))).tier).toBe('0d');
    // 7 是对子门槛的边界：AA + 77 可甩。
    const boundary = [c(S, 14), c(S, 14), c(S, 7), c(S, 7)];
    expect(aiLeadPlay(boundary, ctxOf('declarer', boundary.length)).tier).toBe('0d');
    // 小对（66 + 44）低于对子门槛，仍不甩。
    const small = [c(S, 6), c(S, 6), c(S, 4), c(S, 4)];
    expect(aiLeadPlay(small, ctxOf('declarer', small.length)).tier).not.toBe('0d');
  });

  it('最小单张低于门槛且无初始张数时不甩', () => {
    const hands = [
      [c(S, 13), c(S, 7)],
      [c(S, 12), c(S, 14)],
      [c(S, 13), c(S, 13), c(S, 12)],
      [c(S, 14), c(S, 14), c(S, 13), c(S, 12)],
      [c(S, 14), c(S, 13), c(S, 7)],
    ];
    for (const hand of hands) {
      expect(aiLeadPlay(hand, ctxOf('declarer', hand.length)).tier).not.toBe('0d');
    }
  });

  it('超过 5 张不甩', () => {
    // 拖拉机 + K/A 单张共 6 张；最小单张满足 K+，但张数超上限。
    const hand = [c(S, 9), c(S, 9), c(S, 10), c(S, 10), c(S, 13), c(S, 14)];
    expect(aiLeadPlay(hand, ctxOf('attacker', 6)).tier).not.toBe('0d');
  });

  it('整手主牌不甩', () => {
    const hand = [c(H, 13), c(H, 14)];
    expect(aiLeadPlay(hand, ctxOf('declarer', 2)).tier).not.toBe('0d');
  });
});

describe('第四家探针 — 与领出同口径', () => {
  it('纯主拖不算“值得出的牌”', () => {
    for (const hand of [lowTT(), highTT()]) {
      for (const role of ['declarer', 'partner', 'attacker'] as const) {
        for (const hc of [9, 20]) {
          expect(hasWorthLeadCards(hand, ctxOf(role, hc))).toBe(false);
        }
      }
    }
  });

  it('副拖与副牌顶张让探针为 true', () => {
    for (const hand of [offTractor(), topOnly()]) {
      for (const role of ['declarer', 'partner', 'attacker'] as const) {
        for (const hc of [9, 20]) {
          expect(hasWorthLeadCards(hand, ctxOf(role, hc))).toBe(true);
        }
      }
    }
  });
});
