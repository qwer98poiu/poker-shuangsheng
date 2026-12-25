/**
 * 清对（领出优先级 0）与"第三家跟清对"——利用上一墩出牌信息。
 *
 * 基础模块测试按 CLAUDE.md 要求逐项穷举：
 *   视角（P0-P3）× 副花色（♠♣♦）× 每个配牌者（三个座位）× 跟出的对数（0/1/2）。
 *
 * 核心推论：领出含对牌型时，跟牌者若手上有该花色对子就必须出对
 * （checkPairFollow / computeIdealFollow 的 minTotalPairs = min(fillCap, needed)），
 * 故"实出对数 < 领出要求对数"⇒ 该家该花色对子已出光。
 *
 * 注意 `Suit` 的键是复数（`Suit.Spades` 等）；写 `Suit.Spade` 会得到 undefined，
 * 与 `trumpSuit: undefined` 相配时 `isTrump` 会判定"全牌皆主"、静默测到另一条分支。
 */
import { describe, it, expect } from 'vitest';
import { createCard, isTrump } from '../model.js';
import { Suit, Rank, SpecialSuit, cardPointsFromRank, GamePhase, createInitialState } from '../types.js';
import type {
  Card, CardSuit, GameState, PlayedCards, PlayerState, Trick, TrumpDeclaration,
} from '../types.js';
import { classify } from '../pattern/index.js';
import { validateThrow } from '../leading/index.js';
import { validateFollow } from '../following/index.js';
import { compareTwo } from '../comparing/index.js';
import type { AIContext } from '../ai-latest/types.js';
import { minimalContext } from '../ai-latest/types.js';
import { computeLongSuit } from '../ai-latest/suit-memory.js';
import {
  detectFlushEvidence, tryLeadFlushThrow, isFlushFollow, avoidBeatingTeammate,
  detectDrainedSuit, tryLeadDrainedSuitThrow, evaluateDrainedSuitLead,
  detectTeammateSafeLead, detectTrumpDrain, tryLeadTrumpDump, tryLeadWholeSuitDump,
} from '../ai-latest/flush-detector.js';
import type { NTTrumpState } from '../ai-latest/types.js';
import { canAddPoints } from '../ai-latest/helpers.js';
import { aiLeadPlay, aiFollowPlay, buildAIContext } from '../ai-latest/index.js';

// ---- 夹具 ----

const CFG: TrumpDeclaration = { trumpSuit: Suit.Hearts, level: Rank.Two, declarerIndex: 0 };

let idSeq = 0;
const c = (suit: CardSuit, rank: number): Card => createCard(suit, rank as Rank, idSeq++);

const SIDE_SUITS = [Suit.Spades, Suit.Clubs, Suit.Diamonds] as const;
const SUIT_CN: Record<string, string> = { S: '♠', C: '♣', D: '♦' };

/** 证据墩的领出：同花色两对，非连续 → classify 得 throw（reqPairs=2, leadLen=4）。 */
const leadOf = (s: CardSuit): Card[] => [c(s, 14), c(s, 14), c(s, 9), c(s, 9)];
/** 跟 0 对，跟满 4 张。 */
const noPair = (s: CardSuit): Card[] => [c(s, 13), c(s, 12), c(s, 11), c(s, 7)];
/** 跟 1 对（< reqPairs）。 */
const onePair = (s: CardSuit): Card[] => [c(s, 13), c(s, 13), c(s, 12), c(s, 11)];
/** 跟 2 对（== reqPairs，信息不足）。 */
const twoPair = (s: CardSuit): Card[] => [c(s, 13), c(s, 13), c(s, 12), c(s, 12)];
/** 短牌：该花色只有 2 张，其余用主牌补（主牌不属于该花色组）。 */
const shortOf = (s: CardSuit): Card[] => [c(s, 13), c(s, 12), c(Suit.Hearts, 6), c(Suit.Hearts, 7)];
/** 缺门：该花色 0 张。 */
const voidOf = (): Card[] => [c(Suit.Hearts, 6), c(Suit.Hearts, 7), c(Suit.Hearts, 8), c(Suit.Hearts, 9)];

/** 一对领出的证据墩：领出 2 张，跟牌 2 张。 */
const leadPairOf = (s: CardSuit): Card[] => [c(s, 14), c(s, 14)];
/** 跟 0 对，跟满 2 张。 */
const noPairTwo = (s: CardSuit): Card[] => [c(s, 13), c(s, 12)];
/** 跟 1 对（== reqPairs，信息不足）。 */
const onePairTwo = (s: CardSuit): Card[] => [c(s, 13), c(s, 13)];
/** 短牌：该花色只有 1 张，另 1 张用主牌补。 */
const shortOfTwo = (s: CardSuit): Card[] => [c(s, 13), c(Suit.Hearts, 6)];
/** 缺门：该花色 0 张（2 张主牌）。 */
const voidOfTwo = (): Card[] => [c(Suit.Hearts, 6), c(Suit.Hearts, 7)];

/** 一墩（plays 按出牌顺序，[0] 为领出）。 */
function trickOf(leadIdx: number, winIdx: number, plays: Card[][]): Trick {
  return {
    plays: plays.map(cards => ({
      cards,
      pattern: classify(cards, CFG),
      leadSuit: cards.every(x => isTrump(x, CFG)) ? null : (cards[0].suit as CardSuit),
    })) as [PlayedCards, PlayedCards, PlayedCards, PlayedCards],
    leadPlayerIndex: leadIdx,
    winnerIndex: winIdx,
    points: plays.flat().reduce((s, x) => s + cardPointsFromRank(x.rank), 0),
  };
}

interface CtxOpts {
  myIndex?: number;
  history?: Trick[];
  playCount?: number;
  leadPlayerIndex?: number;
  trickPlays?: { cards: Card[] }[];
  bestSoFar?: { cards: Card[]; playerIndex: number } | null;
  attackerPoints?: number;
  throwPenalties?: readonly [number, number];
  /** 无主局：传 NT 记牌器状态并把 trumpSuit 置 null。 */
  ntState?: NTTrumpState;
  /** 庄家可见的底牌（knownOutOfPlay 的跨墩记忆）。 */
  bottomCards?: Card[];
}

/** 只填 possibleTrumps/maxTrumpCounts 的 NT 记牌器状态（其余字段本组测试不读）。 */
function ntStateOf(possible: Record<number, Record<string, number>>): NTTrumpState {
  const slots: (Record<string, number> | null)[] = [null, {}, {}, {}, {}];
  const maxes: [number, number, number, number] = [0, 0, 0, 0];
  for (const [idx, rec] of Object.entries(possible)) {
    slots[Number(idx)] = rec;
    let t = 0;
    for (const n of Object.values(rec)) t += Math.min(n, 2);
    maxes[Number(idx)] = t;
  }
  return {
    knownTrumpsPerPlayer: [[], [], [], []],
    playersWithNoTrump: new Set(),
    totalTrumps: 12,
    opponentTrumpCount: 0,
    remainingBigJokers: 2,
    remainingSmallJokers: 2,
    allUnseenJokersOnOurSide: false,
    allUnseenBigJokersOnOurSide: false,
    possibleTrumps: slots,
    isFullyDetermined: false,
    canFormPair: [false, false, false, false],
    canHaveJoker: [false, false, false, false],
    canHaveBigJoker: [false, false, false, false],
    canHaveSmallJoker: [false, false, false, false],
    minTrumpCounts: [0, 0, 0, 0],
    maxTrumpCounts: maxes,
  };
}

function ctxOf(o: CtxOpts = {}): AIContext {
  const myIndex = o.myIndex ?? 0;
  const declIdx = CFG.declarerIndex;
  return {
    ...CFG,
    trumpSuit: o.ntState ? null : CFG.trumpSuit,
    myIndex,
    isDeclarer: myIndex === declIdx,
    isDeclarerPartner: myIndex === (declIdx + 2) % 4,
    isAttacker: myIndex % 2 !== declIdx % 2,
    attackerPoints: o.attackerPoints ?? 0,
    throwPenalties: o.throwPenalties ?? [0, 0],
    handCounts: [20, 20, 20, 20],
    trickHistory: o.history ?? [],
    reveals: [],
    playCount: o.playCount ?? 0,
    leadPlayerIndex: o.leadPlayerIndex ?? myIndex,
    trickPlays: o.trickPlays ?? [],
    bestSoFar: o.bestSoFar ?? null,
    ntState: o.ntState ?? null,
    bottomCards: o.bottomCards ?? null,
    debug: false,
  };
}

/** 标准证据墩：`hero` 领出该花色两对、赢下，三家都跟满 4 张且都没出满对数。 */
function evidenceTrick(hero: number, suit: CardSuit): Trick {
  return trickOf(hero, hero, [leadOf(suit), noPair(suit), noPair(suit), noPair(suit)]);
}

// ---- 1. 正向穷举：视角 × 花色 ----

describe('detectFlushEvidence — 正向穷举（4 视角 × 3 副花色）', () => {
  for (const hero of [0, 1, 2, 3]) {
    for (const suit of SIDE_SUITS) {
      it(`P${hero} 领出 ${SUIT_CN[suit]} 两对并赢下，三家各 0 对且跟满 → 有证据`, () => {
        const ctx = ctxOf({ myIndex: hero, history: [evidenceTrick(hero, suit)] });
        expect(detectFlushEvidence(ctx, hero)).toEqual({ suit, leadLen: 4, reqPairs: 2 });
      });
    }
  }
});

// ---- 2. G1 穷举：视角 × 目标座位 × 跟出的对数 ----

describe('detectFlushEvidence — G1 显式 checkPartnerPairs（每个配牌者各跟 0/1/2 对，阈值 = reqPairs）', () => {
  for (const hero of [0, 1, 2, 3]) {
    for (let slot = 1; slot <= 3; slot++) {
      const target = (hero + slot) % 4;
      const isPartner = slot === 2;
      const cases: [number, Card[]][] = [
        [0, noPair(Suit.Spades)],   // 0 < 2 → 对子已绝
        [1, onePair(Suit.Spades)],  // 1 < 2 → 对子已绝
        [2, twoPair(Suit.Spades)],  // 2 == 2 → 信息不足
      ];
      for (const [pairs, play] of cases) {
        const expected = isPartner
          ? { suit: Suit.Spades, leadLen: 4, reqPairs: 2,
            partnerPairStatus: pairs === 2 ? 'unknown' as const : 'none' as const }
          : pairs === 2 ? null : { suit: Suit.Spades, leadLen: 4, reqPairs: 2,
            partnerPairStatus: 'none' as const };
        it(`P${hero} 视角、P${target}（${isPartner ? '队友' : '对手'}）跟 ${pairs} 对 → `
          + (expected === null ? '无证据' : `队友${expected.partnerPairStatus}`), () => {
          const plays = [leadOf(Suit.Spades), noPair(Suit.Spades), noPair(Suit.Spades), noPair(Suit.Spades)];
          plays[slot] = play;
          const ctx = ctxOf({ myIndex: hero, history: [trickOf(hero, hero, plays)] });
          const ev = detectFlushEvidence(ctx, hero, { checkPartnerPairs: true });
          expect(ev).toEqual(expected);
        });
      }
    }
  }
});

// ---- 2b. 1 对证据：默认只查两个对手，第三家由 checkPartnerPairs 显式开启 ----

describe('detectFlushEvidence — 1 对正向穷举（4 视角 × 3 副花色）', () => {
  for (const hero of [0, 1, 2, 3]) {
    for (const suit of SIDE_SUITS) {
      it(`P${hero} 领出 ${SUIT_CN[suit]} 一对并赢下，三家各跟 2 张且都没对 → 有证据`, () => {
        const plays = [leadPairOf(suit), noPairTwo(suit), noPairTwo(suit), noPairTwo(suit)];
        const ctx = ctxOf({ myIndex: hero, history: [trickOf(hero, hero, plays)] });
        expect(detectFlushEvidence(ctx, hero)).toEqual({ suit, leadLen: 2, reqPairs: 1 });
      });
    }
  }
});

describe('detectFlushEvidence — 1 对 G1（checkPartnerPairs 开启时三家同口径）', () => {
  for (const hero of [0, 1, 2, 3]) {
    for (let slot = 1; slot <= 3; slot++) {
      const target = (hero + slot) % 4;
      const isPartner = slot === 2;
      const cases: [number, Card[]][] = [
        [0, noPairTwo(Suit.Spades)],   // 0 < 1 → 对子已绝
        [1, onePairTwo(Suit.Spades)],  // 1 == 1 → 信息不足
      ];
      for (const [pairs, play] of cases) {
        const expected = isPartner
          ? { suit: Suit.Spades, leadLen: 2, reqPairs: 1,
            partnerPairStatus: pairs === 1 ? 'unknown' as const : 'none' as const }
          : pairs === 1 ? null : { suit: Suit.Spades, leadLen: 2, reqPairs: 1,
            partnerPairStatus: 'none' as const };
        it(`P${hero} 视角、P${target}（${isPartner ? '队友' : '对手'}）跟 ${pairs} 对 → `
          + (expected === null ? '无证据' : `队友${expected.partnerPairStatus}`), () => {
          const plays = [leadPairOf(Suit.Spades), noPairTwo(Suit.Spades),
            noPairTwo(Suit.Spades), noPairTwo(Suit.Spades)];
          plays[slot] = play;
          const ctx = ctxOf({ myIndex: hero, history: [trickOf(hero, hero, plays)] });
          const ev = detectFlushEvidence(ctx, hero, { checkPartnerPairs: true });
          expect(ev).toEqual(expected);
        });
      }
    }
  }
});

describe('detectFlushEvidence — 1 对默认口径：第三家跟过一对不影响证据', () => {
  for (const hero of [0, 1, 2, 3]) {
    it(`P${hero} 视角、队友跟 1 对 → 有证据（未开启 checkPartnerPairs）`, () => {
      const plays = [leadPairOf(Suit.Spades), noPairTwo(Suit.Spades),
        onePairTwo(Suit.Spades), noPairTwo(Suit.Spades)];
      // 队友 = hero + 2；若 hero 是 1/3，slot 2 对应 (hero+2)%4 仍是队友
      const ctx = ctxOf({ myIndex: hero, history: [trickOf(hero, hero, plays)] });
      expect(detectFlushEvidence(ctx, hero)).toEqual({ suit: Suit.Spades, leadLen: 2, reqPairs: 1 });
    });
  }
});

describe('detectFlushEvidence — 1 对 G2（短牌/缺门只对对手生效，第三家豁免）', () => {
  for (const hero of [0, 1, 2, 3]) {
    for (let slot = 1; slot <= 3; slot++) {
      const target = (hero + slot) % 4;
      const isPartner = slot === 2;
      const cases: [string, Card[]][] = [
        ['短牌（跟 1 张 < 2）', shortOfTwo(Suit.Spades)],
        ['缺门（跟 0 张）', voidOfTwo()],
      ];
      for (const [label, play] of cases) {
        it(`P${hero} 视角、P${target} ${label} → ${isPartner ? '仍触发（队友豁免）' : '不触发（可能用主对毙）'}`, () => {
          const plays = [leadPairOf(Suit.Spades), noPairTwo(Suit.Spades),
            noPairTwo(Suit.Spades), noPairTwo(Suit.Spades)];
          plays[slot] = play;
          const ctx = ctxOf({ myIndex: hero, history: [trickOf(hero, hero, plays)] });
          const ev = detectFlushEvidence(ctx, hero);
          if (isPartner) expect(ev).toEqual({ suit: Suit.Spades, leadLen: 2, reqPairs: 1 });
          else expect(ev).toBeNull();
        });
      }
    }
  }
});

describe('detectFlushEvidence — 第三家自己对数：由 checkPartnerPairs / skipPartnerPairCheck 控制', () => {
  // 两对领出，第三家跟满两对（队友的 G1 不满足）。
  const trick = () => trickOf(0, 0, [
    leadOf(Suit.Spades), noPair(Suit.Spades), twoPair(Suit.Spades), noPair(Suit.Spades),
  ]);

  it('默认（只查对手）：第三家有 2 对不影响证据', () => {
    expect(detectFlushEvidence(ctxOf({ myIndex: 0, history: [trick()] }), 0))
      .toEqual({ suit: Suit.Spades, leadLen: 4, reqPairs: 2 });
  });

  it('领出 ≥2 对甩牌时 checkPartnerPairs：第三家有 2 对 → 队友状态 unknown', () => {
    expect(detectFlushEvidence(ctxOf({ myIndex: 0, history: [trick()] }), 0,
      { checkPartnerPairs: true }))
      .toEqual({ suit: Suit.Spades, leadLen: 4, reqPairs: 2, partnerPairStatus: 'unknown' });
  });

  it('跟牌侧 skipPartnerPairCheck：即使 checkPartnerPairs 也不看第三家', () => {
    expect(detectFlushEvidence(ctxOf({ myIndex: 0, history: [trick()] }), 0,
      { checkPartnerPairs: true, skipPartnerPairCheck: true }))
      .toEqual({ suit: Suit.Spades, leadLen: 4, reqPairs: 2 });
  });
});

// ---- 3. G2 穷举：视角 × 目标座位 × 短牌/缺门（队友豁免） ----

describe('detectFlushEvidence — G2（短牌/缺门只对对手生效，第三家豁免）', () => {
  for (const hero of [0, 1, 2, 3]) {
    const partner = (hero + 2) % 4;
    for (let slot = 1; slot <= 3; slot++) {
      const target = (hero + slot) % 4;
      const isPartner = target === partner;
      const cases: [string, Card[]][] = [
        ['短牌（跟 2 张 < 4）', shortOf(Suit.Spades)],
        ['缺门（跟 0 张）', voidOf()],
      ];
      for (const [label, play] of cases) {
        it(`P${hero} 视角、P${target} ${label} → ${isPartner ? '仍触发（队友豁免）' : '不触发（可能用主对毙）'}`, () => {
          const plays = [leadOf(Suit.Spades), noPair(Suit.Spades), noPair(Suit.Spades), noPair(Suit.Spades)];
          plays[slot] = play;
          const ctx = ctxOf({ myIndex: hero, history: [trickOf(hero, hero, plays)] });
          const ev = detectFlushEvidence(ctx, hero);
          if (isPartner) expect(ev).toEqual({ suit: Suit.Spades, leadLen: 4, reqPairs: 2 });
          else expect(ev).toBeNull();
        });
      }
    }
  }
});

// ---- 4. 负向：领出/赢家/牌型/历史 ----

describe('detectFlushEvidence — 负向场景', () => {
  const full = () => [leadOf(Suit.Spades), noPair(Suit.Spades), noPair(Suit.Spades), noPair(Suit.Spades)];

  it('Trick 有，但领出者不是 hero → null', () => {
    const ctx = ctxOf({ myIndex: 0, history: [trickOf(1, 1, full())] });
    expect(detectFlushEvidence(ctx, 0)).toBeNull();
  });

  it('领出者是 hero 但赢家不是 hero → null', () => {
    const ctx = ctxOf({ myIndex: 0, history: [trickOf(0, 1, full())] });
    expect(detectFlushEvidence(ctx, 0)).toBeNull();
  });

  it('trickHistory 为空（ensureContext 兼容路径）→ null', () => {
    expect(detectFlushEvidence(ctxOf({ myIndex: 0, history: [] }), 0)).toBeNull();
  });

  it('myIndex 为 -1 → null', () => {
    expect(detectFlushEvidence(ctxOf({ myIndex: -1, history: [evidenceTrick(0, Suit.Spades)] }), -1)).toBeNull();
  });

  it('hero 传 -1 → null', () => {
    expect(detectFlushEvidence(ctxOf({ myIndex: 0, history: [evidenceTrick(0, Suit.Spades)] }), -1)).toBeNull();
  });

  it('主牌领出（含主牌对）→ null', () => {
    const t = trickOf(0, 0, [
      [c(Suit.Hearts, 9), c(Suit.Hearts, 9), c(Suit.Hearts, 8), c(Suit.Hearts, 8)],
      [c(Suit.Clubs, 4), c(Suit.Clubs, 5), c(Suit.Clubs, 6), c(Suit.Clubs, 7)],
      [c(Suit.Clubs, 8), c(Suit.Clubs, 9), c(Suit.Clubs, 10), c(Suit.Clubs, 11)],
      [c(Suit.Diamonds, 3), c(Suit.Diamonds, 4), c(Suit.Diamonds, 5), c(Suit.Diamonds, 6)],
    ]);
    expect(detectFlushEvidence(ctxOf({ myIndex: 0, history: [t] }), 0)).toBeNull();
  });

  it('全单领出（reqPairs = 0）→ null', () => {
    const t = trickOf(0, 0, [
      [c(Suit.Spades, 14), c(Suit.Spades, 13), c(Suit.Spades, 12), c(Suit.Spades, 11)],
      noPair(Suit.Spades), noPair(Suit.Spades), noPair(Suit.Spades),
    ]);
    expect(detectFlushEvidence(ctxOf({ myIndex: 0, history: [t] }), 0)).toBeNull();
  });

  it('单张领出（leadLen 1）→ null', () => {
    const t = trickOf(0, 0, [
      [c(Suit.Spades, 14)],
      [c(Suit.Spades, 13)], [c(Suit.Spades, 12)], [c(Suit.Spades, 11)],
    ]);
    expect(detectFlushEvidence(ctxOf({ myIndex: 0, history: [t] }), 0)).toBeNull();
  });

  it('该花色级牌不算该花色（领出 ♠ 但对子含级牌时仍是主牌组）', () => {
    // ♠2 是级牌 → 主牌，suitGroup 判成 _TRUMP_，与 ♠A 不同组 → 不构成同组领出
    const t = trickOf(0, 0, [
      [c(Suit.Spades, 2), c(Suit.Spades, 2), c(Suit.Spades, 9), c(Suit.Spades, 9)],
      noPair(Suit.Spades), noPair(Suit.Spades), noPair(Suit.Spades),
    ]);
    expect(detectFlushEvidence(ctxOf({ myIndex: 0, history: [t] }), 0)).toBeNull();
  });
});

// ---- 5. 领出清对：tryLeadFlushThrow ----

describe('tryLeadFlushThrow — 把该门剩下的对一次性甩出', () => {
  const ev = () => ctxOf({ myIndex: 0, history: [evidenceTrick(0, Suit.Spades)] });

  it('剩 3 对 → 全部甩出，理由精确', () => {
    const hand = [
      c(Suit.Spades, 8), c(Suit.Spades, 8), c(Suit.Spades, 6), c(Suit.Spades, 6),
      c(Suit.Spades, 3), c(Suit.Spades, 3), c(Suit.Hearts, 7), c(Suit.Clubs, 4),
    ];
    const r = tryLeadFlushThrow(hand, ev())!;
    expect(r.cards.map(x => `${x.suit}${x.rank}`)).toEqual(['S8', 'S8', 'S6', 'S6', 'S3', 'S3']);
    expect(r.reason).toBe('甩♠副牌(对子已绝，3对)');
  });

  it('剩 2 对且连续 → 牌型为拖拉机', () => {
    const hand = [c(Suit.Spades, 8), c(Suit.Spades, 8), c(Suit.Spades, 7), c(Suit.Spades, 7), c(Suit.Hearts, 7)];
    const r = tryLeadFlushThrow(hand, ev())!;
    expect(classify(r.cards, CFG).type).toBe('tractor');
  });

  it('剩 2 对且非连续 → 牌型为甩牌，且引擎判合法（无人持该花色对）', () => {
    const hand = [c(Suit.Spades, 8), c(Suit.Spades, 8), c(Suit.Spades, 5), c(Suit.Spades, 5), c(Suit.Hearts, 7)];
    const r = tryLeadFlushThrow(hand, ev())!;
    expect(classify(r.cards, CFG).type).toBe('throw');
    const otherHands = [
      [c(Suit.Spades, 13), c(Suit.Spades, 12), c(Suit.Clubs, 4), c(Suit.Clubs, 6)],
      [c(Suit.Spades, 11), c(Suit.Spades, 10), c(Suit.Diamonds, 3), c(Suit.Diamonds, 4)],
      [c(Suit.Spades, 9), c(Suit.Spades, 7), c(Suit.Clubs, 5), c(Suit.Clubs, 7)],
    ];
    expect(validateThrow(r.cards, hand, otherHands, CFG).valid).toBe(true);
  });

  it('对照：某个对手持该花色更大的对 → 引擎判非法', () => {
    const hand = [c(Suit.Spades, 8), c(Suit.Spades, 8), c(Suit.Spades, 5), c(Suit.Spades, 5), c(Suit.Hearts, 7)];
    const r = tryLeadFlushThrow(hand, ev())!;
    const otherHands = [
      [c(Suit.Spades, 13), c(Suit.Spades, 13), c(Suit.Clubs, 4), c(Suit.Clubs, 6)],
      [c(Suit.Spades, 11), c(Suit.Spades, 10), c(Suit.Diamonds, 3), c(Suit.Diamonds, 4)],
      [c(Suit.Spades, 9), c(Suit.Spades, 7), c(Suit.Clubs, 5), c(Suit.Clubs, 7)],
    ];
    expect(validateThrow(r.cards, hand, otherHands, CFG).valid).toBe(false);
  });

  it('只剩 1 对 → 出这一对（0b 一对）', () => {
    const hand = [c(Suit.Spades, 8), c(Suit.Spades, 8), c(Suit.Spades, 6), c(Suit.Hearts, 7)];
    const r = tryLeadFlushThrow(hand, ev())!;
    expect(r.cards.map(x => `${x.suit}${x.rank}`)).toEqual(['S8', 'S8']);
    expect(r.reason).toBe('出♠对子（对子已绝）');
  });

  it('该花色 0 对 → null', () => {
    const hand = [c(Suit.Spades, 8), c(Suit.Spades, 6), c(Suit.Hearts, 7)];
    expect(tryLeadFlushThrow(hand, ev())).toBeNull();
  });

  it('该花色级牌（主牌）不计入该门，但该门剩一对 → 出这对', () => {
    const hand = [c(Suit.Spades, 2), c(Suit.Spades, 2), c(Suit.Spades, 6), c(Suit.Spades, 6)];
    const r = tryLeadFlushThrow(hand, ev())!;
    expect(r.cards.map(x => `${x.suit}${x.rank}`)).toEqual(['S6', 'S6']);
    expect(r.reason).toBe('出♠对子（对子已绝）');
  });

  it('1 对证据：第三家（队友）跟过一对不影响', () => {
    const plays = [leadPairOf(Suit.Spades), noPairTwo(Suit.Spades),
      onePairTwo(Suit.Spades), noPairTwo(Suit.Spades)];
    const ctx = ctxOf({ myIndex: 0, history: [trickOf(0, 0, plays)] });
    const hand = [c(Suit.Spades, 3), c(Suit.Spades, 3), c(Suit.Hearts, 7)];
    const r = tryLeadFlushThrow(hand, ctx)!;
    expect(r.cards.map(x => `${x.suit}${x.rank}`)).toEqual(['S3', 'S3']);
    expect(r.reason).toBe('出♠对子（对子已绝）');
  });

  it('1 对证据 + 剩 2 对 + 队友跟过一对 → 不甩，先出分对 5', () => {
    const plays = [leadPairOf(Suit.Spades), noPairTwo(Suit.Spades),
      onePairTwo(Suit.Spades), noPairTwo(Suit.Spades)];
    const ctx = ctxOf({ myIndex: 0, history: [trickOf(0, 0, plays)] });
    const hand = [
      c(Suit.Spades, 8), c(Suit.Spades, 8), c(Suit.Spades, 5), c(Suit.Spades, 5),
      c(Suit.Hearts, 7),
    ];
    const r = tryLeadFlushThrow(hand, ctx)!;
    expect(r.cards.map(x => `${x.suit}${x.rank}`)).toEqual(['S5', 'S5']);
    expect(r.reason).toBe('出♠对子（队友对子未证绝）');
  });

  it('无主：1 对证据 + 剩 2 对 + 队友跟过一对 → 同样先出一对', () => {
    const plays = [leadPairOf(Suit.Spades), noPairTwo(Suit.Spades),
      onePairTwo(Suit.Spades), noPairTwo(Suit.Spades)];
    const ctx = ctxOf({
      myIndex: 0, history: [trickOf(0, 0, plays)], ntState: ntStateOf({}),
    });
    const hand = [
      c(Suit.Spades, 8), c(Suit.Spades, 8), c(Suit.Spades, 5), c(Suit.Spades, 5),
      c(Suit.Hearts, 7),
    ];
    const r = tryLeadFlushThrow(hand, ctx)!;
    expect(r.cards.map(x => `${x.suit}${x.rank}`)).toEqual(['S5', 'S5']);
    expect(r.reason).toBe('出♠对子（队友对子未证绝）');
  });

  it('1 对证据 + 剩 2 对 + 队友跟 0 对 → 甩出两对', () => {
    const plays = [leadPairOf(Suit.Spades), noPairTwo(Suit.Spades),
      noPairTwo(Suit.Spades), noPairTwo(Suit.Spades)];
    const ctx = ctxOf({ myIndex: 0, history: [trickOf(0, 0, plays)] });
    const hand = [
      c(Suit.Spades, 8), c(Suit.Spades, 8), c(Suit.Spades, 5), c(Suit.Spades, 5),
      c(Suit.Hearts, 7),
    ];
    const r = tryLeadFlushThrow(hand, ctx)!;
    expect(r.cards.map(x => `${x.suit}${x.rank}`)).toEqual(['S8', 'S8', 'S5', 'S5']);
    expect(r.reason).toBe('甩♠副牌(对子已绝，2对)');
  });

  it('2 对证据 + 剩 1 对 + 队友跟过两对 → 仍出一对（一对是普通领出，不查队友）', () => {
    const plays = [leadOf(Suit.Spades), noPair(Suit.Spades),
      twoPair(Suit.Spades), noPair(Suit.Spades)];
    const ctx = ctxOf({ myIndex: 0, history: [trickOf(0, 0, plays)] });
    const hand = [c(Suit.Spades, 3), c(Suit.Spades, 3), c(Suit.Hearts, 7)];
    const r = tryLeadFlushThrow(hand, ctx)!;
    expect(r.cards.map(x => `${x.suit}${x.rank}`)).toEqual(['S3', 'S3']);
    expect(r.reason).toBe('出♠对子（对子已绝）');
  });

  it('2 对证据 + 剩 2 对 + 队友跟过两对 → 不甩，先出分对 5', () => {
    const plays = [leadOf(Suit.Spades), noPair(Suit.Spades),
      twoPair(Suit.Spades), noPair(Suit.Spades)];
    const ctx = ctxOf({ myIndex: 0, history: [trickOf(0, 0, plays)] });
    const hand = [
      c(Suit.Spades, 8), c(Suit.Spades, 8), c(Suit.Spades, 5), c(Suit.Spades, 5),
      c(Suit.Hearts, 7),
    ];
    const r = tryLeadFlushThrow(hand, ctx)!;
    expect(r.cards.map(x => `${x.suit}${x.rank}`)).toEqual(['S5', 'S5']);
    expect(r.reason).toBe('出♠对子（队友对子未证绝）');
  });

describe('tryLeadFlushThrow — 队友对子状态未知时先出的一对', () => {
  /** 上一墩我领一对并赢下；两个对手各跟 0 对、队友跟 1 对 → 队友对子状态 unknown。 */
  const unknownPartner = () => ctxOf({
    myIndex: 0,
    history: [trickOf(0, 0, [
      leadPairOf(Suit.Spades), noPairTwo(Suit.Spades),
      onePairTwo(Suit.Spades), noPairTwo(Suit.Spades),
    ])],
  });

  const sp = (rank: number) => c(Suit.Spades, rank);

  function leadPair(hand: Card[], ctx: AIContext): { cards: Card[]; reason: string } {
    const r = tryLeadFlushThrow(hand, ctx)!;
    const lead = classify(r.cards, CFG);
    expect(lead.type).toBe('pair');
    expect(validateFollow(r.cards, hand, r.cards, lead, Suit.Spades, CFG).valid).toBe(true);
    return r;
  }

  it('独立分对按领出侧 K > 10 > 5 选 K', () => {
    const hand = [sp(13), sp(13), sp(10), sp(10), sp(5), sp(5), c(Suit.Hearts, 7)];
    const r = leadPair(hand, unknownPartner());
    expect(r.cards.map(x => `${x.suit}${x.rank}`)).toEqual(['S13', 'S13']);
    expect(r.reason).toBe('出♠对子（队友对子未证绝）');
  });

  it('无独立分对时取最大独立非分对', () => {
    const hand = [sp(14), sp(14), sp(11), sp(11), sp(8), sp(8), sp(4), sp(4), c(Suit.Hearts, 7)];
    const r = leadPair(hand, unknownPartner());
    expect(r.cards.map(x => `${x.suit}${x.rank}`)).toEqual(['S14', 'S14']);
  });

  it('有独立对时不拆拖拉机（即使拖拉机里有分对）', () => {
    const hand = [sp(11), sp(11), sp(6), sp(6), sp(5), sp(5), c(Suit.Hearts, 7)];
    expect(classify(hand.slice(2, 6), CFG).type).toBe('tractor');
    const r = leadPair(hand, unknownPartner());
    expect(r.cards.map(x => `${x.suit}${x.rank}`)).toEqual(['S11', 'S11']);
  });

  it('没有独立对时从拖拉机对里拆：分对按 K > 10 > 5', () => {
    const hand = [sp(13), sp(13), sp(12), sp(12), sp(10), sp(10), sp(9), sp(9), c(Suit.Hearts, 7)];
    expect(classify(hand.slice(0, 4), CFG).type).toBe('tractor');
    expect(classify(hand.slice(4, 8), CFG).type).toBe('tractor');
    const r = leadPair(hand, unknownPartner());
    expect(r.cards.map(x => `${x.suit}${x.rank}`)).toEqual(['S13', 'S13']);
  });

  it('没有独立对、拖拉机也无分对时取最大非分对', () => {
    const hand = [sp(8), sp(8), sp(7), sp(7), sp(4), sp(4), sp(3), sp(3), c(Suit.Hearts, 7)];
    expect(classify(hand.slice(0, 4), CFG).type).toBe('tractor');
    expect(classify(hand.slice(4, 8), CFG).type).toBe('tractor');
    const r = leadPair(hand, unknownPartner());
    expect(r.cards.map(x => `${x.suit}${x.rank}`)).toEqual(['S8', 'S8']);
  });
});

  it('1 对证据：第二家跟过一对 → 无证据', () => {
    const plays = [leadPairOf(Suit.Spades), onePairTwo(Suit.Spades),
      noPairTwo(Suit.Spades), noPairTwo(Suit.Spades)];
    const ctx = ctxOf({ myIndex: 0, history: [trickOf(0, 0, plays)] });
    const hand = [c(Suit.Spades, 3), c(Suit.Spades, 3), c(Suit.Hearts, 7)];
    expect(tryLeadFlushThrow(hand, ctx)).toBeNull();
  });

  it('1 对证据：第四家跟过一对 → 无证据', () => {
    const plays = [leadPairOf(Suit.Spades), noPairTwo(Suit.Spades),
      noPairTwo(Suit.Spades), onePairTwo(Suit.Spades)];
    const ctx = ctxOf({ myIndex: 0, history: [trickOf(0, 0, plays)] });
    const hand = [c(Suit.Spades, 3), c(Suit.Spades, 3), c(Suit.Hearts, 7)];
    expect(tryLeadFlushThrow(hand, ctx)).toBeNull();
  });

  it('非领出（playCount != 0）→ null', () => {
    const hand = [c(Suit.Spades, 8), c(Suit.Spades, 8), c(Suit.Spades, 6), c(Suit.Spades, 6)];
    expect(tryLeadFlushThrow(hand, ctxOf({ myIndex: 0, playCount: 1, history: [evidenceTrick(0, Suit.Spades)] }))).toBeNull();
  });

  it('无证据（无历史）→ null', () => {
    const hand = [c(Suit.Spades, 8), c(Suit.Spades, 8), c(Suit.Spades, 6), c(Suit.Spades, 6)];
    expect(tryLeadFlushThrow(hand, ctxOf({ myIndex: 0 }))).toBeNull();
  });
});

// ---- 6. 第三家跟清对：isFlushFollow ----

describe('isFlushFollow — 第三家跟"队友清对领出"', () => {
  const thirdCtx = () => ctxOf({
    myIndex: 2, playCount: 2, leadPlayerIndex: 0, history: [evidenceTrick(0, Suit.Spades)],
  });
  const k = (cards: Card[]) => classify(cards, CFG);

  it('第三家 + 全对领出 + 同花色 → true', () => {
    expect(isFlushFollow(thirdCtx(), k([c(Suit.Spades, 8), c(Suit.Spades, 8), c(Suit.Spades, 6), c(Suit.Spades, 6)]))).toBe(true);
  });

  it('领出只有一对 → true（0b 一对）', () => {
    expect(isFlushFollow(thirdCtx(), k([c(Suit.Spades, 8), c(Suit.Spades, 8)]))).toBe(true);
  });

  it('第三家上一墩自己跟过两对 → 仍 true（不考虑第三家自己）', () => {
    const ctx = ctxOf({
      myIndex: 2, playCount: 2, leadPlayerIndex: 0,
      history: [trickOf(0, 0, [
        leadOf(Suit.Spades), noPair(Suit.Spades), twoPair(Suit.Spades), noPair(Suit.Spades),
      ])],
    });
    expect(isFlushFollow(ctx, k([c(Suit.Spades, 8), c(Suit.Spades, 8)]))).toBe(true);
  });

  it('领出 3 对（多于证据 2 对）→ 仍 true', () => {
    expect(isFlushFollow(thirdCtx(), k([
      c(Suit.Spades, 8), c(Suit.Spades, 8), c(Suit.Spades, 6),
      c(Suit.Spades, 6), c(Suit.Spades, 5), c(Suit.Spades, 5),
    ]))).toBe(true);
  });

  it('领出 1 对 + 2 单张 → false（含单张的甩牌可被第四家单张盖过）', () => {
    expect(isFlushFollow(thirdCtx(), k([c(Suit.Spades, 8), c(Suit.Spades, 8), c(Suit.Spades, 6), c(Suit.Spades, 3)]))).toBe(false);
  });

  it('领出 2 对 + 1 单张 → false', () => {
    expect(isFlushFollow(thirdCtx(), k([
      c(Suit.Spades, 8), c(Suit.Spades, 8), c(Suit.Spades, 6), c(Suit.Spades, 6), c(Suit.Spades, 3),
    ]))).toBe(false);
  });

  it('领出全单（4 张单）→ false', () => {
    expect(isFlushFollow(thirdCtx(), k([c(Suit.Spades, 8), c(Suit.Spades, 7), c(Suit.Spades, 6), c(Suit.Spades, 3)]))).toBe(false);
  });

  it('连续对（拖拉机）→ true', () => {
    expect(isFlushFollow(thirdCtx(), k([c(Suit.Spades, 8), c(Suit.Spades, 8), c(Suit.Spades, 7), c(Suit.Spades, 7)]))).toBe(true);
  });

  it('花色与证据花色不同 → false', () => {
    expect(isFlushFollow(thirdCtx(), k([c(Suit.Clubs, 8), c(Suit.Clubs, 8), c(Suit.Clubs, 6), c(Suit.Clubs, 6)]))).toBe(false);
  });

  it('领出者不是队友（P1 视角，领出者 P0 是对手）→ false', () => {
    const ctx = ctxOf({ myIndex: 1, playCount: 1, leadPlayerIndex: 0, history: [evidenceTrick(0, Suit.Spades)] });
    expect(isFlushFollow(ctx, k([c(Suit.Spades, 8), c(Suit.Spades, 8), c(Suit.Spades, 6), c(Suit.Spades, 6)]))).toBe(false);
  });

  it('主牌领出 → false', () => {
    expect(isFlushFollow(thirdCtx(), k([c(Suit.Hearts, 9), c(Suit.Hearts, 9), c(Suit.Hearts, 8), c(Suit.Hearts, 8)]))).toBe(false);
  });

  it('无证据（无历史）→ false', () => {
    const ctx = ctxOf({ myIndex: 2, playCount: 2, leadPlayerIndex: 0 });
    expect(isFlushFollow(ctx, k([c(Suit.Spades, 8), c(Suit.Spades, 8), c(Suit.Spades, 6), c(Suit.Spades, 6)]))).toBe(false);
  });
});

// ---- 7. 加分钩子：canAddPoints ----

describe('canAddPoints — 第三家清对领出转为加分（含守卫不变）', () => {
  const leadCards = [c(Suit.Spades, 8), c(Suit.Spades, 8), c(Suit.Spades, 6), c(Suit.Spades, 6)];
  const combo = classify(leadCards, CFG);
  const base = (extra: Partial<CtxOpts> = {}) => ctxOf({
    myIndex: 2, playCount: 2, leadPlayerIndex: 0, history: [evidenceTrick(0, Suit.Spades)], ...extra,
  });

  it('无证据时，非顶张对领出不加分（原行为）', () => {
    const ctx = ctxOf({ myIndex: 2, playCount: 2, leadPlayerIndex: 0 });
    expect(canAddPoints(true, 'third', combo, ctx)).toBe(false);
  });

  it('有证据时，同一领出改为加分', () => {
    expect(canAddPoints(true, 'third', combo, base())).toBe(true);
  });

  it('1 对证据 + 队友出一对 → 加分', () => {
    const pairLead = [c(Suit.Spades, 8), c(Suit.Spades, 8)];
    const pairCombo = classify(pairLead, CFG);
    const ctx = ctxOf({
      myIndex: 2, playCount: 2, leadPlayerIndex: 0,
      history: [trickOf(0, 0, [
        leadPairOf(Suit.Spades), noPairTwo(Suit.Spades),
        onePairTwo(Suit.Spades), noPairTwo(Suit.Spades),
      ])],
    });
    expect(canAddPoints(true, 'third', pairCombo, ctx)).toBe(true);
  });

  it('第三家上一墩自己跟过两对 → 仍加分（不看第三家）', () => {
    const ctx = ctxOf({
      myIndex: 2, playCount: 2, leadPlayerIndex: 0,
      history: [trickOf(0, 0, [
        leadOf(Suit.Spades), noPair(Suit.Spades), twoPair(Suit.Spades), noPair(Suit.Spades),
      ])],
    });
    expect(canAddPoints(true, 'third', combo, ctx)).toBe(true);
  });

  it('守卫：队友未大（第二家已毙）→ 仍不加分', () => {
    const ruff = [c(Suit.Hearts, 9), c(Suit.Hearts, 9), c(Suit.Clubs, 4), c(Suit.Clubs, 5)];
    const ctx = ctxOf({
      myIndex: 2, playCount: 2, leadPlayerIndex: 0, history: [evidenceTrick(0, Suit.Spades)],
      bestSoFar: { cards: ruff, playerIndex: 1 },
    });
    expect(canAddPoints(false, 'third', combo, ctx)).toBe(false);
  });

  it('取消 70/75 禁分：庄家方且闲家得分 + 本墩已出分 = 70 → 仍可加分', () => {
    // 领出 ♠8♠8♠6♠6 无分，bestSoFar 即领出者（不重复计）→ vis = 0，故 70 + 0 = 70
    const ctx = ctxOf({
      myIndex: 2, playCount: 2, leadPlayerIndex: 0, history: [evidenceTrick(0, Suit.Spades)],
      attackerPoints: 70,
      throwPenalties: [0, 0],
      bestSoFar: { cards: leadCards, playerIndex: 0 },
    });
    expect(canAddPoints(true, 'third', combo, ctx)).toBe(true);
  });

  it('取消 70/75 禁分：庄家方且闲家得分 >= 75 → 仍可加分', () => {
    const ctx = ctxOf({
      myIndex: 2, playCount: 2, leadPlayerIndex: 0, history: [evidenceTrick(0, Suit.Spades)], attackerPoints: 75,
      throwPenalties: [0, 0],
    });
    expect(canAddPoints(true, 'third', combo, ctx)).toBe(true);
  });
});

// ---- 8. 第三家不得盖过队友 ----

describe('avoidBeatingTeammate — 第三家不得抢队友的牌', () => {
  const leadCards = [c(Suit.Spades, 8), c(Suit.Spades, 8), c(Suit.Spades, 6), c(Suit.Spades, 6)];
  const combo = classify(leadCards, CFG);
  const thirdCtx = () => ctxOf({
    myIndex: 2, playCount: 2, leadPlayerIndex: 0, history: [evidenceTrick(0, Suit.Spades)],
    bestSoFar: { cards: leadCards, playerIndex: 0 },
  });
  const show = (a: Card[]) => a.map(x => `${x.suit}${x.rank}`).join(',');

  it('没有盖过队友 → 原样返回', () => {
    const h = [c(Suit.Hearts, 10), c(Suit.Hearts, 9), c(Suit.Hearts, 13), c(Suit.Hearts, 3)];
    expect(show(avoidBeatingTeammate(h, h, leadCards, combo, thirdCtx()))).toBe('H10,H9,H13,H3');
  });

  it('两对主牌会盖过队友 → 换出一张，保留牌权', () => {
    const h = [c(Suit.Hearts, 10), c(Suit.Hearts, 10), c(Suit.Hearts, 13), c(Suit.Hearts, 13), c(Suit.Hearts, 9), c(Suit.Hearts, 3)];
    const sel = h.slice(0, 4);
    const ctx = thirdCtx();
    expect(compareTwo(leadCards, sel, leadCards, CFG)).toBe('second'); // 前提：确实盖过
    const out = avoidBeatingTeammate(sel, h, leadCards, combo, ctx);
    expect(compareTwo(leadCards, out, leadCards, CFG)).toBe('first');  // 结果：不再盖过
    expect(show(out)).toBe('H10,H10,H13,H3');
  });

  it('例外 1：手牌恰为两对主牌、无法避免 → 原样返回（不得不毙）', () => {
    const h = [c(Suit.Hearts, 10), c(Suit.Hearts, 10), c(Suit.Hearts, 13), c(Suit.Hearts, 13)];
    expect(show(avoidBeatingTeammate(h, h, leadCards, combo, thirdCtx()))).toBe('H10,H10,H13,H13');
  });

  it('例外 2：闲家本墩一次加分到 80 → 允许盖过队友把分打出去', () => {
    const h = [c(Suit.Hearts, 10), c(Suit.Hearts, 10), c(Suit.Hearts, 13), c(Suit.Hearts, 13), c(Suit.Hearts, 9), c(Suit.Hearts, 3)];
    const sel = h.slice(0, 4);
    // P1 是闲家（declarer 0），领出者是队友 P3 —— 证据墩也必须由 P3 领出并赢下
    const ctx = ctxOf({
      myIndex: 1, playCount: 2, leadPlayerIndex: 3, history: [evidenceTrick(3, Suit.Spades)],
      attackerPoints: 60,
      throwPenalties: [0, 0],
      bestSoFar: { cards: leadCards, playerIndex: 3 },
    });
    expect(isFlushFollow(ctx, combo)).toBe(true); // 前提成立，否则本用例会因提前返回而空转
    expect(show(avoidBeatingTeammate(sel, h, leadCards, combo, ctx))).toBe('H10,H10,H13,H13');
  });

  it('闲家但加满也到不了 80 → 仍换牌', () => {
    const h = [c(Suit.Hearts, 10), c(Suit.Hearts, 10), c(Suit.Hearts, 13), c(Suit.Hearts, 13), c(Suit.Hearts, 9), c(Suit.Hearts, 3)];
    const sel = h.slice(0, 4);
    const ctx = ctxOf({
      myIndex: 1, playCount: 2, leadPlayerIndex: 3, history: [evidenceTrick(3, Suit.Spades)],
      attackerPoints: 30,
      throwPenalties: [0, 0],
      bestSoFar: { cards: leadCards, playerIndex: 3 },
    });
    expect(show(avoidBeatingTeammate(sel, h, leadCards, combo, ctx))).toBe('H10,H10,H13,H3');
  });

  it('队友未大（第二家已毙）→ 本约束不适用，原样返回', () => {
    const h = [c(Suit.Hearts, 10), c(Suit.Hearts, 10), c(Suit.Hearts, 13), c(Suit.Hearts, 13), c(Suit.Hearts, 9)];
    const sel = h.slice(0, 4);
    const ruff = [c(Suit.Hearts, 2), c(Suit.Hearts, 2), c(Suit.Clubs, 4), c(Suit.Clubs, 5)];
    const ctx = ctxOf({
      myIndex: 2, playCount: 2, leadPlayerIndex: 0, history: [evidenceTrick(0, Suit.Spades)],
      bestSoFar: { cards: ruff, playerIndex: 1 },
    });
    expect(show(avoidBeatingTeammate(sel, h, leadCards, combo, ctx))).toBe('H10,H10,H13,H13');
  });

  it('非清对场景（无证据）→ 原样返回', () => {
    const h = [c(Suit.Hearts, 10), c(Suit.Hearts, 10), c(Suit.Hearts, 13), c(Suit.Hearts, 13)];
    const ctx = ctxOf({ myIndex: 2, playCount: 2, leadPlayerIndex: 0, bestSoFar: { cards: leadCards, playerIndex: 0 } });
    expect(show(avoidBeatingTeammate(h, h, leadCards, combo, ctx))).toBe('H10,H10,H13,H13');
  });
});

// ---- 9. 端到端 ----

describe('端到端 — aiLeadPlay / aiFollowPlay', () => {
  it('领出：上一墩验对后，把该门剩下的对一次性甩出', () => {
    const hand = [
      c(Suit.Spades, 8), c(Suit.Spades, 8), c(Suit.Spades, 6), c(Suit.Spades, 6),
      c(Suit.Spades, 3), c(Suit.Spades, 3), c(Suit.Hearts, 7), c(Suit.Clubs, 4),
    ];
    const r = aiLeadPlay(hand, ctxOf({ myIndex: 0, history: [evidenceTrick(0, Suit.Spades)] }));
    expect(r.cards.map(x => `${x.suit}${x.rank}`)).toEqual(['S8', 'S8', 'S6', 'S6', 'S3', 'S3']);
    expect(r.reason).toBe('甩♠副牌(对子已绝，3对)');
  });

  it('跟牌（甩牌领出）：第三家缺门全主，两对主牌不抢队友的牌', () => {
    const leadCards = [c(Suit.Spades, 10), c(Suit.Spades, 10), c(Suit.Spades, 4), c(Suit.Spades, 4)];
    const hand = [
      c(Suit.Hearts, 10), c(Suit.Hearts, 10), c(Suit.Hearts, 13),
      c(Suit.Hearts, 13), c(Suit.Hearts, 9), c(Suit.Hearts, 3),
    ];
    const ctx = ctxOf({
      myIndex: 2, playCount: 2, leadPlayerIndex: 0, history: [evidenceTrick(0, Suit.Spades)],
      trickPlays: [{ cards: leadCards }], bestSoFar: { cards: leadCards, playerIndex: 0 },
    });
    const r = aiFollowPlay(hand, leadCards, Suit.Spades, ctx);
    expect(compareTwo(leadCards, r.cards, leadCards, CFG)).toBe('first'); // 未盖过队友
    // 只有主牌、没有非主分牌 → 不加分，垫非分牌（H10 对不可避免地被整单元选中）
    expect(r.cards.map(x => `${x.suit}${x.rank}`)).toEqual(['H3', 'H9', 'H10', 'H10']);
    expect(r.reason).not.toContain('加分');
  });

  it('跟牌（一对领出）：第三家缺门时不再"一对 J 以下就毙队友"', () => {
    const leadCards = [c(Suit.Spades, 9), c(Suit.Spades, 9)];
    const hand = [c(Suit.Hearts, 10), c(Suit.Hearts, 10), c(Suit.Hearts, 13), c(Suit.Hearts, 3)];
    const ctx = ctxOf({
      myIndex: 2, playCount: 2, leadPlayerIndex: 0, history: [evidenceTrick(0, Suit.Spades)],
      trickPlays: [{ cards: leadCards }], bestSoFar: { cards: leadCards, playerIndex: 0 },
    });
    const r = aiFollowPlay(hand, leadCards, Suit.Spades, ctx);
    expect(compareTwo(leadCards, r.cards, leadCards, CFG)).toBe('first');
    expect(r.cards.map(x => `${x.suit}${x.rank}`)).toEqual(['H3', 'H13']);
  });

  it('跟牌（一对领出）：第二家已毙 → 恢复原规则（不再受清对约束）', () => {
    const leadCards = [c(Suit.Spades, 9), c(Suit.Spades, 9)];
    const ruff = [c(Suit.Hearts, 2), c(Suit.Hearts, 2)];
    const hand = [c(Suit.Hearts, 10), c(Suit.Hearts, 10), c(Suit.Hearts, 13), c(Suit.Hearts, 3)];
    const ctx = ctxOf({
      myIndex: 2, playCount: 2, leadPlayerIndex: 0, history: [evidenceTrick(0, Suit.Spades)],
      trickPlays: [{ cards: leadCards }, { cards: ruff }], bestSoFar: { cards: ruff, playerIndex: 1 },
    });
    const r = aiFollowPlay(hand, leadCards, Suit.Spades, ctx);
    expect(r.cards.map(x => `${x.suit}${x.rank}`)).toEqual(['H3', 'H13']);
  });

  it('跟牌（一对领出）：第三家P1有分对时优先出分对，允许盖过队友', () => {
    const leadCards = [c(Suit.Spades, 9), c(Suit.Spades, 9)];
    const hand = [
      c(Suit.Spades, 5), c(Suit.Spades, 5),
      c(Suit.Spades, 10), c(Suit.Spades, 10),
      c(Suit.Hearts, 3), c(Suit.Clubs, 4),
    ];
    const ctx = ctxOf({
      myIndex: 2, playCount: 2, leadPlayerIndex: 0,
      history: [trickOf(0, 0, [
        leadPairOf(Suit.Spades), noPairTwo(Suit.Spades),
        onePairTwo(Suit.Spades), noPairTwo(Suit.Spades),
      ])],
      trickPlays: [{ cards: leadCards }],
      bestSoFar: { cards: leadCards, playerIndex: 0 },
    });
    const r = aiFollowPlay(hand, leadCards, Suit.Spades, ctx);
    expect(r.cards.map(x => `${x.suit}${x.rank}`)).toEqual(['S10', 'S10']);
    expect(compareTwo(leadCards, r.cards, leadCards, CFG)).toBe('second');
  });

  it('跟牌（一对领出）：第三家缺门、有副分牌 → 加副分，不毙队友', () => {
    const leadCards = [c(Suit.Spades, 9), c(Suit.Spades, 9)];
    const hand = [
      c(Suit.Diamonds, 5), c(Suit.Diamonds, 10),
      c(Suit.Hearts, 3), c(Suit.Hearts, 4),
    ];
    const ctx = ctxOf({
      myIndex: 2, playCount: 2, leadPlayerIndex: 0,
      history: [trickOf(0, 0, [
        leadPairOf(Suit.Spades), noPairTwo(Suit.Spades),
        onePairTwo(Suit.Spades), noPairTwo(Suit.Spades),
      ])],
      trickPlays: [{ cards: leadCards }],
      bestSoFar: { cards: leadCards, playerIndex: 0 },
    });
    const r = aiFollowPlay(hand, leadCards, Suit.Spades, ctx);
    expect(r.cards.every(x => x.suit === Suit.Diamonds)).toBe(true);
    expect(compareTwo(leadCards, r.cards, leadCards, CFG)).toBe('first');
    expect(r.reason).toContain('加分');
  });

  it('ensureContext 兼容路径（裸 TrumpDeclaration）不抛错且不触发清对', () => {
    const hand = [c(Suit.Spades, 8), c(Suit.Spades, 8), c(Suit.Spades, 6), c(Suit.Spades, 6)];
    const r = aiLeadPlay(hand, { trumpSuit: Suit.Hearts, level: Rank.Two, declarerIndex: 0 });
    expect(r.reason).not.toContain('对子已绝');
  });
});

// ================================================================
// 整门已绝 → 下一墩全甩（领出优先级 0 的第二支，仅无主）
// ================================================================
// 上一墩我领出某副花色、三家跟完**一张都没出该花色**（跟牌强制出尽 ⇒ 三家全缺门）、
// 我赢下 → 该门剩下的全在我手上，本墩把它一次性甩出去。甩出去引擎不会判罚
// （validateThrow 只看同花色组，三家该门一张没有 ⇒ 必然合法），风险只有被主牌毙——
// 2026-10-12 起不再据此拦截，门槛同时放宽到 ≥ 2 张（允许两张单牌组成的甩牌）。

const DRAIN_SUIT = Suit.Spades;
/** 证据墩：hero 领 ♠ 两对，三家全缺 ♠。 */
const drainedTrick = (hero: number): Trick =>
  trickOf(hero, hero, [leadOf(DRAIN_SUIT), voidOf(), voidOf(), voidOf()]);

describe('detectDrainedSuit — 整门已绝（无主）', () => {
  for (const hero of [0, 1, 2, 3]) {
    for (const suit of SIDE_SUITS) {
      it(`P${hero} 领 ${SUIT_CN[suit]}、三家全缺、自己赢下 → 有证据`, () => {
        const t = trickOf(hero, hero, [leadOf(suit), voidOf(), voidOf(), voidOf()]);
        const ctx = ctxOf({ myIndex: hero, history: [t], ntState: ntStateOf({}) });
        expect(detectDrainedSuit(ctx, hero)).toEqual({ suit });
      });
    }
  }

  for (let slot = 1; slot <= 3; slot++) {
    it(`第 ${slot} 家跟满 4 张 → 无证据（该家手上还有这门）`, () => {
      const plays: Card[][] = [leadOf(DRAIN_SUIT), voidOf(), voidOf(), voidOf()];
      plays[slot] = noPair(DRAIN_SUIT);
      const ctx = ctxOf({ history: [trickOf(0, 0, plays)], ntState: ntStateOf({}) });
      expect(detectDrainedSuit(ctx, 0)).toBeNull();
    });

    it(`第 ${slot} 家只跟 1 张（< 领出 4 张）→ 有证据（跟不满 ⇒ 出尽 ⇒ 已缺门）`, () => {
      const plays: Card[][] = [leadOf(DRAIN_SUIT), voidOf(), voidOf(), voidOf()];
      plays[slot] = [c(DRAIN_SUIT, 7), ...voidOf().slice(0, 3)];
      const ctx = ctxOf({ history: [trickOf(0, 0, plays)], ntState: ntStateOf({}) });
      expect(detectDrainedSuit(ctx, 0)).toEqual({ suit: DRAIN_SUIT });
    });
  }

  it('领一对、三家各跟 1 张该花色 + 垫 1 张 → 有证据', () => {
    // 跟牌强制出尽：手上只有 1 张就必须把它出掉，跟完即缺门（引擎实测合法）
    const plays: Card[][] = [
      [c(DRAIN_SUIT, 13), c(DRAIN_SUIT, 13)],
      [c(DRAIN_SUIT, 7), c(Suit.Hearts, 6)],
      [c(DRAIN_SUIT, 8), c(Suit.Hearts, 7)],
      [c(DRAIN_SUIT, 9), c(Suit.Hearts, 8)],
    ];
    const ctx = ctxOf({ history: [trickOf(0, 0, plays)], ntState: ntStateOf({}) });
    expect(detectDrainedSuit(ctx, 0)).toEqual({ suit: DRAIN_SUIT });
  });

  it('自己没有赢下这墩 → 无证据', () => {
    const t = trickOf(0, 1, [leadOf(DRAIN_SUIT), voidOf(), voidOf(), voidOf()]);
    expect(detectDrainedSuit(ctxOf({ history: [t], ntState: ntStateOf({}) }), 0)).toBeNull();
  });

  it('领出的是主牌 → 无证据（只认副牌）', () => {
    const trumpLead = [c(Suit.Hearts, 6), c(Suit.Hearts, 6)];
    const t = trickOf(0, 0, [trumpLead, voidOf(), voidOf(), voidOf()]);
    expect(detectDrainedSuit(ctxOf({ history: [t], ntState: ntStateOf({}) }), 0)).toBeNull();
  });
});

describe('tryLeadDrainedSuitThrow — 全甩', () => {
  const threeSingles = [c(DRAIN_SUIT, 13), c(DRAIN_SUIT, 12), c(DRAIN_SUIT, 11), c(Suit.Diamonds, 3)];
  const withPair = [c(DRAIN_SUIT, 13), c(DRAIN_SUIT, 13), c(DRAIN_SUIT, 12), c(DRAIN_SUIT, 11)];
  const twoCards = [c(DRAIN_SUIT, 13), c(DRAIN_SUIT, 12), c(Suit.Diamonds, 3)];
  const tractor = [c(DRAIN_SUIT, 13), c(DRAIN_SUIT, 13), c(DRAIN_SUIT, 12), c(DRAIN_SUIT, 12)];

  it('纯单张甩牌（3 张）→ 全甩', () => {
    const ctx = ctxOf({ myIndex: 0, playCount: 0, history: [drainedTrick(0)], ntState: ntStateOf({}) });
    const r = tryLeadDrainedSuitThrow(threeSingles, ctx);
    expect(r?.cards.map(x => x.id)).toEqual(threeSingles.slice(0, 3).map(x => x.id));
    expect(r?.reason).toBe('甩♠副牌(该门已绝，3张)');
  });

  it('第二家、第四家都可能毙 → 仍全甩（不再查被毙）', () => {
    const ctx = ctxOf({ myIndex: 0, playCount: 0, history: [drainedTrick(0)],
      ntState: ntStateOf({ 1: { 'H-2': 2, 'C-2': 1 }, 3: { 'H-2': 2, 'C-2': 1 } }) });
    const r = tryLeadDrainedSuitThrow(threeSingles, ctx);
    expect(r?.cards.map(x => x.id)).toEqual(threeSingles.slice(0, 3).map(x => x.id));
    expect(r?.reason).toBe('甩♠副牌(该门已绝，3张)');
  });

  it('含对 → 同样全甩', () => {
    const ctx = ctxOf({ myIndex: 0, playCount: 0, history: [drainedTrick(0)],
      ntState: ntStateOf({ 1: { 'H-2': 2, 'C-2': 1 }, 3: { 'H-2': 2, 'C-2': 1 } }) });
    const r = tryLeadDrainedSuitThrow(withPair, ctx);
    expect(r?.reason).toBe('甩♠副牌(该门已绝，4张)');
  });

  it('两张单牌组成的甩牌 → 全甩（门槛 ≥ 2）', () => {
    const ctx = ctxOf({ myIndex: 0, playCount: 0, history: [drainedTrick(0)], ntState: ntStateOf({}) });
    const r = tryLeadDrainedSuitThrow(twoCards, ctx);
    expect(r?.cards.map(x => x.id)).toEqual(twoCards.slice(0, 2).map(x => x.id));
    expect(r?.reason).toBe('甩♠副牌(该门已绝，2张)');
  });

  it('只剩 1 张该门牌 → 不走这条通道（出单，不是甩）', () => {
    const oneCard = [c(DRAIN_SUIT, 13), c(Suit.Diamonds, 3)];
    const ctx = ctxOf({ myIndex: 0, playCount: 0, history: [drainedTrick(0)], ntState: ntStateOf({}) });
    expect(tryLeadDrainedSuitThrow(oneCard, ctx)).toBeNull();
  });

  it('剩余是单一牌型（拖拉机）→ 不走这条通道', () => {
    const ctx = ctxOf({ myIndex: 0, playCount: 0, history: [drainedTrick(0)], ntState: ntStateOf({}) });
    expect(tryLeadDrainedSuitThrow(tractor, ctx)).toBeNull();
  });

  it('有主局 + 0 对（纯单张）→ 门槛拒绝，不走这条通道', () => {
    const ctx = ctxOf({ myIndex: 0, playCount: 0, history: [drainedTrick(0)] });
    expect(tryLeadDrainedSuitThrow(threeSingles, ctx)).toBeNull();
    expect(evaluateDrainedSuitLead(threeSingles, ctx))
      .toEqual({ kind: 'rejected', suit: DRAIN_SUIT });
  });

  it('三家跟不满（各跟 1 张 + 垫 1 张）→ 同样全甩', () => {
    const plays: Card[][] = [
      [c(DRAIN_SUIT, 13), c(DRAIN_SUIT, 13)],
      [c(DRAIN_SUIT, 7), c(Suit.Hearts, 6)],
      [c(DRAIN_SUIT, 8), c(Suit.Hearts, 7)],
      [c(DRAIN_SUIT, 9), c(Suit.Hearts, 8)],
    ];
    const hand = [c(DRAIN_SUIT, 12), c(DRAIN_SUIT, 12), c(DRAIN_SUIT, 11), c(DRAIN_SUIT, 10)];
    const ctx = ctxOf({ myIndex: 0, playCount: 0, history: [trickOf(0, 0, plays)], ntState: ntStateOf({}) });
    const r = tryLeadDrainedSuitThrow(hand, ctx);
    expect(r?.cards.map(x => x.id)).toEqual(hand.map(x => x.id));
    expect(r?.reason).toBe('甩♠副牌(该门已绝，4张)');
  });

  it('不是领出（playCount > 0）→ 不触发', () => {
    const ctx = ctxOf({ myIndex: 0, playCount: 1, history: [drainedTrick(0)], ntState: ntStateOf({}) });
    expect(tryLeadDrainedSuitThrow(threeSingles, ctx)).toBeNull();
  });

  it('执有的牌不在手上/无证据 → 不触发', () => {
    const ctx = ctxOf({ myIndex: 0, playCount: 0, history: [], ntState: ntStateOf({}) });
    expect(tryLeadDrainedSuitThrow(threeSingles, ctx)).toBeNull();
  });
});

describe('0b 去 G2：有主/无主同口径', () => {
  /** 上一墩 hero 领 ♠ 两对；P2 短门（只跟 2 张 ♠）、P3 缺门。 */
  const g2Trick = (): Trick =>
    trickOf(0, 0, [leadOf(DRAIN_SUIT), noPair(DRAIN_SUIT), shortOf(DRAIN_SUIT), voidOf()]);
  const flushHand = [c(DRAIN_SUIT, 10), c(DRAIN_SUIT, 10), c(DRAIN_SUIT, 8), c(DRAIN_SUIT, 8)];

  it('无主：对手短门不拦截', () => {
    const ctx = ctxOf({ myIndex: 0, playCount: 0, history: [g2Trick()], ntState: ntStateOf({}) });
    expect(detectFlushEvidence(ctx, 0, { skipOpponentFullFollow: true }))
      .toEqual({ suit: DRAIN_SUIT, leadLen: 4, reqPairs: 2 });
    expect(tryLeadFlushThrow(flushHand, ctx)?.reason).toBe('甩♠副牌(对子已绝，2对)');
  });

  it('有主：对手短门同样不拦截（G2 已去除）', () => {
    const ctx = ctxOf({ myIndex: 0, playCount: 0, history: [g2Trick()] });
    // 底层证据函数仍可按参数要求 G2（供 V1 消融使用）
    expect(detectFlushEvidence(ctx, 0)).toBeNull();
    expect(detectFlushEvidence(ctx, 0, { skipOpponentFullFollow: true }))
      .toEqual({ suit: DRAIN_SUIT, leadLen: 4, reqPairs: 2 });
    expect(tryLeadFlushThrow(flushHand, ctx)?.reason).toBe('甩♠副牌(对子已绝，2对)');
  });

  it('有主一对：对手短门不再要求跟满，出一对', () => {
    const t = trickOf(0, 0, [leadPairOf(DRAIN_SUIT), noPairTwo(DRAIN_SUIT),
      shortOfTwo(DRAIN_SUIT), voidOfTwo()]);
    const ctx = ctxOf({ myIndex: 0, playCount: 0, history: [t] });
    const hand = [c(DRAIN_SUIT, 8), c(DRAIN_SUIT, 8), c(Suit.Hearts, 7)];
    const r = tryLeadFlushThrow(hand, ctx)!;
    expect(r.cards.map(x => x.id)).toEqual(hand.slice(0, 2).map(x => x.id));
    expect(r.reason).toBe('出♠对子（对子已绝）');
  });

  it('isFlushFollow 有主/无主都不检查 G2（与领出侧同口径）', () => {
    const nt = ctxOf({ myIndex: 2, leadPlayerIndex: 0, playCount: 0,
      history: [g2Trick()], ntState: ntStateOf({}) });
    expect(isFlushFollow(nt, classify(leadOf(DRAIN_SUIT), { ...CFG, trumpSuit: null }))).toBe(true);
    const suited = ctxOf({ myIndex: 2, leadPlayerIndex: 0, playCount: 0, history: [g2Trick()] });
    expect(isFlushFollow(suited, classify(leadOf(DRAIN_SUIT), CFG))).toBe(true);
  });
});

// ---- 5b. 0a 扩展到有主局：按对子数 / 已出张数设门槛 ----

/** 一张不相关的完成墩，用来累计"每人已出张数"；不参与证据判定。 */
function padTrick(len: number): Trick {
  const play = (suit: CardSuit, base: number) =>
    Array.from({ length: len }, (_, i) => c(suit, base - i));
  return trickOf(0, 0, [
    play(Suit.Clubs, 13), play(Suit.Diamonds, 13),
    play(Suit.Clubs, 8), play(Suit.Diamonds, 8),
  ]);
}

describe('tryLeadDrainedSuitThrow — 有主门槛', () => {
  const sp = (rank: number) => c(DRAIN_SUIT, rank);
  /** 0 对：三张单张的甩牌。 */
  const singles = [sp(13), sp(12), sp(11)];
  /** 1 对 + 2 单张 → throw。 */
  const onePairThrow = [sp(13), sp(13), sp(12), sp(11)];
  /** 2 对（K/J 不连续）+ 2 单张 → throw。 */
  const twoPairThrow = [sp(13), sp(13), sp(11), sp(11), sp(10), sp(9)];

  it('已出 12 张：1 对 → 拒绝', () => {
    const ctx = ctxOf({
      myIndex: 0, playCount: 0,
      history: [padTrick(4), padTrick(4), drainedTrick(0)],
    });
    expect(tryLeadDrainedSuitThrow(onePairThrow, ctx)).toBeNull();
    expect(evaluateDrainedSuitLead(onePairThrow, ctx))
      .toEqual({ kind: 'rejected', suit: DRAIN_SUIT });
  });

  it('已出 13 张：1 对 → 甩出', () => {
    const ctx = ctxOf({
      myIndex: 0, playCount: 0,
      history: [padTrick(5), padTrick(4), drainedTrick(0)],
    });
    const r = tryLeadDrainedSuitThrow(onePairThrow, ctx)!;
    expect(r.cards.map(x => x.id)).toEqual(onePairThrow.map(x => x.id));
    expect(r.reason).toBe('甩♠副牌(该门已绝，4张)');
    expect(validateThrow(r.cards, onePairThrow, [[], [], []], CFG).valid).toBe(true);
  });

  it('0 对：即使已出 19 张也拒绝', () => {
    const ctx = ctxOf({
      myIndex: 0, playCount: 0,
      history: [padTrick(5), padTrick(5), padTrick(5), drainedTrick(0)],
    });
    expect(tryLeadDrainedSuitThrow(singles, ctx)).toBeNull();
    expect(evaluateDrainedSuitLead(singles, ctx))
      .toEqual({ kind: 'rejected', suit: DRAIN_SUIT });
  });

  it('≥2 对：不论已出张数都甩', () => {
    const ctx = ctxOf({ myIndex: 0, playCount: 0, history: [drainedTrick(0)] });
    const r = tryLeadDrainedSuitThrow(twoPairThrow, ctx)!;
    expect(r.cards.map(x => x.id)).toEqual(twoPairThrow.map(x => x.id));
    expect(r.reason).toBe('甩♠副牌(该门已绝，6张)');
    expect(validateThrow(r.cards, twoPairThrow, [[], [], []], CFG).valid).toBe(true);
  });

  it('恰好 12 张（边界内）→ 拒绝；13 张才放行', () => {
    const at12 = ctxOf({
      myIndex: 0, playCount: 0, history: [padTrick(5), padTrick(3), drainedTrick(0)],
    });
    expect(tryLeadDrainedSuitThrow(onePairThrow, at12)).toBeNull();
    const at13 = ctxOf({
      myIndex: 0, playCount: 0, history: [padTrick(5), padTrick(4), drainedTrick(0)],
    });
    expect(tryLeadDrainedSuitThrow(onePairThrow, at13)).not.toBeNull();
  });
});

// ---- 5c. 第三家：0a/0b 统一“队友安全领出”判定 ----

describe('detectTeammateSafeLead — 0a/0b 统一判定', () => {
  const thirdCtx = (history: Trick[]) => ctxOf({
    myIndex: 2, playCount: 2, leadPlayerIndex: 0, history,
  });
  const k = (cards: Card[]) => classify(cards, CFG);

  it('0b 全对领出 → flush', () => {
    const lead = [c(Suit.Spades, 8), c(Suit.Spades, 8), c(Suit.Spades, 6), c(Suit.Spades, 6)];
    expect(detectTeammateSafeLead(thirdCtx([evidenceTrick(0, Suit.Spades)]), k(lead)))
      .toEqual({ kind: 'flush', suit: Suit.Spades });
  });

  it('0a 含单张的甩牌 → drained', () => {
    const lead = [c(Suit.Spades, 8), c(Suit.Spades, 8), c(Suit.Spades, 6), c(Suit.Spades, 3)];
    expect(detectTeammateSafeLead(thirdCtx([drainedTrick(0)]), k(lead)))
      .toEqual({ kind: 'drained', suit: Suit.Spades });
  });

  it('0a 全对甩牌也归 drained（证据更强）', () => {
    const lead = [c(Suit.Spades, 8), c(Suit.Spades, 8), c(Suit.Spades, 6), c(Suit.Spades, 6)];
    expect(detectTeammateSafeLead(thirdCtx([drainedTrick(0)]), k(lead)))
      .toEqual({ kind: 'drained', suit: Suit.Spades });
  });

  it('0b 证据 + 含单张领出 → null（可被第四家单张盖过）', () => {
    const lead = [c(Suit.Spades, 8), c(Suit.Spades, 8), c(Suit.Spades, 6), c(Suit.Spades, 3)];
    expect(detectTeammateSafeLead(thirdCtx([evidenceTrick(0, Suit.Spades)]), k(lead))).toBeNull();
  });

  it('领出者不是队友 → null', () => {
    const lead = [c(Suit.Spades, 8), c(Suit.Spades, 8), c(Suit.Spades, 6), c(Suit.Spades, 6)];
    const ctx = ctxOf({ myIndex: 2, playCount: 2, leadPlayerIndex: 1,
      history: [evidenceTrick(1, Suit.Spades)] });
    expect(detectTeammateSafeLead(ctx, k(lead))).toBeNull();
  });

});

describe('第三家跟 0a：加分、不得盖过队友', () => {
  const lead = [c(Suit.Spades, 8), c(Suit.Spades, 8), c(Suit.Spades, 6), c(Suit.Spades, 3)];
  const combo = classify(lead, CFG);
  const ctx = () => ctxOf({
    myIndex: 2, playCount: 2, leadPlayerIndex: 0, history: [drainedTrick(0)],
    bestSoFar: { cards: lead, playerIndex: 0 },
  });

  it('canAddPoints 第三家：0a 领出直接加分', () => {
    expect(canAddPoints(true, 'third', combo, ctx())).toBe(true);
  });

  it('avoidBeatingTeammate 覆盖 0a：主牌盖过队友时换牌', () => {
    const hand = [c(Suit.Hearts, 10), c(Suit.Hearts, 10), c(Suit.Hearts, 13),
      c(Suit.Hearts, 9), c(Suit.Hearts, 8), c(Suit.Hearts, 3)];
    const sel = hand.slice(0, 4); // 1 对 + 2 单张，可换出一张拆掉对子
    expect(compareTwo(lead, sel, lead, CFG)).toBe('second');
    const out = avoidBeatingTeammate(sel, hand, lead, combo, ctx());
    expect(compareTwo(lead, out, lead, CFG)).toBe('first');
  });

  it('例外 2：闲家本墩一次加分到 80 → 0a 也允许盖过队友', () => {
    const h = [c(Suit.Hearts, 10), c(Suit.Hearts, 10), c(Suit.Hearts, 13), c(Suit.Hearts, 13),
      c(Suit.Hearts, 9), c(Suit.Hearts, 3)];
    const sel = h.slice(0, 4);
    const attackerCtx = ctxOf({
      myIndex: 1, playCount: 2, leadPlayerIndex: 3, history: [drainedTrick(3)],
      attackerPoints: 60,
      bestSoFar: { cards: lead, playerIndex: 3 },
    });
    expect(detectTeammateSafeLead(attackerCtx, combo)?.kind).toBe('drained');
    expect(avoidBeatingTeammate(sel, h, lead, combo, attackerCtx)).toEqual(sel);
  });

  it('跟牌：缺门且主牌不够毙 → 加副牌分，不盖队友', () => {
    const hand = [
      c(Suit.Diamonds, 5), c(Suit.Diamonds, 10),
      c(Suit.Hearts, 13), c(Suit.Hearts, 9), c(Suit.Hearts, 8),
    ];
    const followCtx = ctxOf({
      myIndex: 2, playCount: 2, leadPlayerIndex: 0, history: [drainedTrick(0)],
      trickPlays: [{ cards: lead }], bestSoFar: { cards: lead, playerIndex: 0 },
    });
    const r = aiFollowPlay(hand, lead, Suit.Spades, followCtx);
    expect(r.cards.some(c => c.suit === Suit.Diamonds && c.rank === 10)).toBe(true);
    expect(compareTwo(lead, r.cards, lead, CFG)).toBe('first');
    expect(r.reason).toContain('加分');
  });
});

describe('第三家跟 0a：加分按 add/full 候选比较', () => {
  const leadTrac = [c(Suit.Spades, 8), c(Suit.Spades, 8), c(Suit.Spades, 6), c(Suit.Spades, 6)];
  const leadThrow = [c(Suit.Spades, 8), c(Suit.Spades, 8), c(Suit.Spades, 6), c(Suit.Spades, 3)];

  const hand = () => [
    c(Suit.Clubs, 10), c(Suit.Clubs, 10), c(Suit.Diamonds, 13),
    c(Suit.Clubs, 5), c(Suit.Clubs, 5), c(Suit.Diamonds, 3),
    c(Suit.Hearts, 3), c(Suit.Hearts, 4), c(Suit.Hearts, 6), c(Suit.Hearts, 7),
  ];

  /** myIndex=2、领出者 P0（队友）：闲家需把 declarer 设为 P1，庄家方保持 P0。 */
  function followCtx(lead: Card[], attackerPoints: number, attacker: boolean): AIContext {
    const base = ctxOf({
      myIndex: 2, playCount: 2, leadPlayerIndex: 0, history: [drainedTrick(0)],
      trickPlays: [{ cards: lead }], bestSoFar: { cards: lead, playerIndex: 0 },
      attackerPoints,
    });
    return attacker
      ? { ...base, declarerIndex: 1, isDeclarerPartner: false, isAttacker: true }
      : base;
  }

  const show = (cards: Card[]) => cards.map(x => `${x.suit}${x.rank}`);

  it('拖拉机领出：ap8 时 full 跨 40（35 分）取代 add（30 分），且不盖队友', () => {
    const h = hand();
    const ctx = followCtx(leadTrac, 8, true);
    const r = aiFollowPlay(h, leadTrac, Suit.Spades, ctx);
    expect(show(r.cards)).toEqual(['D13', 'C10', 'C10', 'C5']);
    expect(compareTwo(leadTrac, r.cards, leadTrac, CFG)).toBe('first');
    expect(r.reason).toContain('加分');
    expect(validateFollow(r.cards, h, leadTrac, classify(leadTrac, CFG), Suit.Spades, CFG).valid)
      .toBe(true);
  });

  it('拖拉机领出：ap12 时同为 40 台阶 → 保持 add（30 分）', () => {
    const h = hand();
    const ctx = followCtx(leadTrac, 12, true);
    const r = aiFollowPlay(h, leadTrac, Suit.Spades, ctx);
    expect(show(r.cards)).toEqual(['C10', 'C10', 'D13', 'D3']);
    expect(r.reason).toContain('加分');
  });

  it('拖拉机领出：庄家方只用 add（ap8 也不取 full）', () => {
    const h = hand();
    const ctx = followCtx(leadTrac, 8, false);
    const r = aiFollowPlay(h, leadTrac, Suit.Spades, ctx);
    expect(show(r.cards)).toEqual(['C10', 'C10', 'D13', 'D3']);
  });

  it('甩副牌路径同样走 add/full 比较：ap8 取 full，ap12 保持 add', () => {
    const h = hand();
    const full = aiFollowPlay(h, leadThrow, Suit.Spades, followCtx(leadThrow, 8, true));
    expect(show(full.cards)).toEqual(['D13', 'C10', 'C10', 'C5']);
    expect(full.reason).toContain('加分');
    const h2 = hand();
    const add = aiFollowPlay(h2, leadThrow, Suit.Spades, followCtx(leadThrow, 12, true));
    expect(show(add.cards)).toEqual(['C10', 'C10', 'D13', 'D3']);
  });
});

// ---- 6. 0b 不适用于无主长花色（确认口径 6） ----

describe('tryLeadFlushThrow — 无主长花色排除', () => {
  /** 无主长花色：♠ AAKKQQ J 10 9（9 张、7 控制）。 */
  const longHand = [
    c(Suit.Spades, 14), c(Suit.Spades, 14), c(Suit.Spades, 13), c(Suit.Spades, 13),
    c(Suit.Spades, 12), c(Suit.Spades, 12), c(Suit.Spades, 11), c(Suit.Spades, 10),
    c(Suit.Spades, 9),
  ];

  /** 无主局 + 上一墩验出 ♠ 对子已绝（0b 的触发证据）。 */
  function ntCtx(): AIContext {
    return {
      ...minimalContext({ declarerIndex: 0, trumpSuit: null, level: Rank.Two }),
      myIndex: 0, isDeclarer: true, isDeclarerPartner: false, isAttacker: false,
      handCounts: [9, 20, 20, 20] as const, trickHistory: [evidenceTrick(0, Suit.Spades)],
      ntState: null,
    };
  }

  it('传长花色 → 不触发（该门的甩牌交给长花色层按 T1 分阶段处理）', () => {
    expect(computeLongSuit(longHand, ntCtx())).toBe(Suit.Spades);
    expect(tryLeadFlushThrow(longHand, ntCtx(), Suit.Spades)).toBeNull();
  });

  it('同一证据不传长花色 → 照旧触发（证明排除确实起作用）', () => {
    const r = tryLeadFlushThrow(longHand, ntCtx())!;
    expect(r.reason).toContain('对子已绝');
  });

  it('传别的花色 → 照旧触发（只排长花色一门）', () => {
    const r = tryLeadFlushThrow(longHand, ntCtx(), Suit.Hearts)!;
    expect(r.reason).toContain('对子已绝');
  });

  it('函数本身无状态：不传 skipSuit 即有主/无长花色的原行为', () => {
    const suited = ctxOf({ myIndex: 0, history: [evidenceTrick(0, Suit.Spades)] });
    const hand = [
      c(Suit.Spades, 8), c(Suit.Spades, 8), c(Suit.Spades, 6), c(Suit.Spades, 6),
      c(Suit.Spades, 3), c(Suit.Spades, 3), c(Suit.Hearts, 7), c(Suit.Clubs, 4),
    ];
    expect(tryLeadFlushThrow(hand, suited)!.reason).toBe('甩♠副牌(对子已绝，3对)');
  });

  it('接线：有主局的领出阶梯照旧走 0b（调用方不传长花色）', () => {
    const suited = ctxOf({ myIndex: 0, history: [evidenceTrick(0, Suit.Spades)] });
    const hand = [
      c(Suit.Spades, 8), c(Suit.Spades, 8), c(Suit.Spades, 6), c(Suit.Spades, 6),
      c(Suit.Spades, 3), c(Suit.Spades, 3), c(Suit.Hearts, 7), c(Suit.Clubs, 4),
    ];
    expect(aiLeadPlay(hand, suited).reason).toBe('甩♠副牌(对子已绝，3对)');
  });
});

// ================================================================
// 0c：手牌全主 + 三家已无主 → 整手甩出（一墩结束本局）
// ================================================================
// 跟牌强制出尽：领主牌时手上主牌不足领出张数必须全部打出，故"实出 < 领出"⇒ 已无主。
// 三家都没主 ⇒ 整手主牌甩牌必然合法（validateThrow 只看同组阻断）且必赢；四家手牌
// 数相同，一墩打完四家同时清空，本局立即结束。无主局额外允许 NT 记牌器的跨墩推断。

/** 全主手牌：7 张、含两对（H5/H10），整体是甩牌而非单一牌型。 */
const trumpHand = (): Card[] => [
  c(Suit.Hearts, 5), c(Suit.Hearts, 5),
  c(Suit.Hearts, 10), c(Suit.Hearts, 10),
  c(Suit.Hearts, 9), c(Suit.Hearts, 7), c(Suit.Hearts, 6),
];

/** n 张无主副牌（指定花色，rank 从 base 向下；调用方避开级牌 2）。 */
const offSuitCards = (n: number, base = 7, suit: CardSuit = Suit.Clubs): Card[] =>
  Array.from({ length: n }, (_, i) => c(suit, base - i));

/** 主牌领出牌型：单张 / 对子 / 拖拉机 / 甩牌。 */
const TRUMP_LEAD_SHAPES: [string, Card[]][] = [
  ['单张', [c(Suit.Hearts, 8)]],
  ['对子', [c(Suit.Hearts, 8), c(Suit.Hearts, 8)]],
  ['拖拉机', [c(Suit.Hearts, 8), c(Suit.Hearts, 8), c(Suit.Hearts, 7), c(Suit.Hearts, 7)]],
  ['甩牌', [c(Suit.Hearts, 8), c(Suit.Hearts, 8), c(Suit.Hearts, 6), c(Suit.Hearts, 5)]],
];

describe('detectTrumpDrain — 正向穷举（4 视角 × 4 种主牌领出牌型）', () => {
  for (const hero of [0, 1, 2, 3]) {
    for (const [label, lead] of TRUMP_LEAD_SHAPES) {
      it(`P${hero} 领主${label}、三家都垫副牌 → 有证据`, () => {
        const plays = [lead, offSuitCards(lead.length), offSuitCards(lead.length), offSuitCards(lead.length)];
        const ctx = ctxOf({ myIndex: hero, history: [trickOf(hero, hero, plays)] });
        expect(detectTrumpDrain(ctx, hero)).toEqual({ leadLen: lead.length });
      });
    }
  }
});

describe('detectTrumpDrain — 实出主牌 < 领出张数（跟牌强制出尽）', () => {
  for (const hero of [0, 1, 2, 3]) {
    it(`P${hero} 领对子、某家跟 1 张主 + 1 张副牌 → 有证据`, () => {
      const plays = [
        TRUMP_LEAD_SHAPES[1][1],
        [c(Suit.Hearts, 3), c(Suit.Clubs, 6)],
        offSuitCards(2, 5), offSuitCards(2, 4),
      ];
      const ctx = ctxOf({ myIndex: hero, history: [trickOf(hero, hero, plays)] });
      expect(detectTrumpDrain(ctx, hero)).toEqual({ leadLen: 2 });
    });
  }

  it('领甩牌、某家只跟 2 张主 + 2 张副牌 → 有证据', () => {
    const lead = TRUMP_LEAD_SHAPES[3][1];
    const plays = [
      lead,
      [c(Suit.Hearts, 3), c(Suit.Hearts, 4), c(Suit.Clubs, 6), c(Suit.Clubs, 5)],
      offSuitCards(4, 9), offSuitCards(4, 8),
    ];
    const ctx = ctxOf({ myIndex: 0, history: [trickOf(0, 0, plays)] });
    expect(detectTrumpDrain(ctx, 0)).toEqual({ leadLen: 4 });
  });
});

describe('detectTrumpDrain — 任一家跟满主牌张数 → 无证据', () => {
  const fullFollow: [number, Card[]][] = [
    [1, [c(Suit.Hearts, 3), c(Suit.Hearts, 4)]],
    [2, [c(Suit.Hearts, 3), c(Suit.Hearts, 4), c(Suit.Hearts, 5), c(Suit.Hearts, 6)]],
  ];
  for (let slot = 1; slot <= 3; slot++) {
    for (const [shapeIdx, trumps] of fullFollow) {
      it(`第 ${slot} 家在${TRUMP_LEAD_SHAPES[shapeIdx][0]}领出时跟满 ${trumps.length} 张主 → 无证据`, () => {
        const lead = TRUMP_LEAD_SHAPES[shapeIdx][1];
        const plays = [lead, offSuitCards(lead.length), offSuitCards(lead.length), offSuitCards(lead.length)];
        plays[slot] = trumps;
        const ctx = ctxOf({ myIndex: 0, history: [trickOf(0, 0, plays)] });
        expect(detectTrumpDrain(ctx, 0)).toBeNull();
      });
    }
  }
});

describe('detectTrumpDrain — 负向场景', () => {
  const pairPlays = () => [
    TRUMP_LEAD_SHAPES[1][1], offSuitCards(2, 7), offSuitCards(2, 6), offSuitCards(2, 5),
  ];

  it('领出者不是 hero → null', () => {
    const ctx = ctxOf({ myIndex: 0, history: [trickOf(1, 1, pairPlays())] });
    expect(detectTrumpDrain(ctx, 0)).toBeNull();
  });

  it('hero 没赢下这墩 → null', () => {
    const ctx = ctxOf({ myIndex: 0, history: [trickOf(0, 1, pairPlays())] });
    expect(detectTrumpDrain(ctx, 0)).toBeNull();
  });

  it('领出含副牌 → null', () => {
    const plays = [
      [c(Suit.Hearts, 8), c(Suit.Clubs, 8)], offSuitCards(2, 7), offSuitCards(2, 6), offSuitCards(2, 5),
    ];
    const ctx = ctxOf({ myIndex: 0, history: [trickOf(0, 0, plays)] });
    expect(detectTrumpDrain(ctx, 0)).toBeNull();
  });

  it('trickHistory 为空 → null', () => {
    expect(detectTrumpDrain(ctxOf({ myIndex: 0 }), 0)).toBeNull();
  });

  it('myIndex 为 -1 → null', () => {
    const ctx = ctxOf({ myIndex: -1, history: [trickOf(0, 0, pairPlays())] });
    expect(detectTrumpDrain(ctx, -1)).toBeNull();
  });

  it('hero 传 -1 → null', () => {
    const ctx = ctxOf({ myIndex: 0, history: [trickOf(0, 0, pairPlays())] });
    expect(detectTrumpDrain(ctx, -1)).toBeNull();
  });
});

/** 上一墩 P0 领主牌对子并赢下、三家都垫副牌（0c 的证据墩）。 */
const trumpDrainTrick = (): Trick =>
  trickOf(0, 0, [
    TRUMP_LEAD_SHAPES[1][1], offSuitCards(2, 7), offSuitCards(2, 6), offSuitCards(2, 5),
  ]);

describe('tryLeadTrumpDump — 手牌全主时整手甩出', () => {
  const evCtx = (extra: CtxOpts = {}) =>
    ctxOf({ myIndex: 0, history: [trumpDrainTrick()], ...extra });

  it('全主 7 张 + 上一墩证据 → 整手，理由精确', () => {
    const hand = trumpHand();
    const r = tryLeadTrumpDump(hand, evCtx())!;
    expect(r.cards.map(x => x.id)).toEqual(hand.map(x => x.id));
    expect(r.reason).toBe('甩主牌(三家已无主，7张)');
  });

  it('整手甩牌引擎判合法（三家都没有主牌）', () => {
    const hand = trumpHand();
    const others = [
      offSuitCards(7, 14, Suit.Clubs),
      offSuitCards(7, 14, Suit.Diamonds),
      offSuitCards(7, 14, Suit.Spades),
    ];
    expect(validateThrow(hand, hand, others, CFG).valid).toBe(true);
  });

  it('整手恰好一对 → 出主对理由', () => {
    const hand = [c(Suit.Hearts, 5), c(Suit.Hearts, 5)];
    expect(tryLeadTrumpDump(hand, evCtx())?.reason).toBe('出主对(三家已无主)');
  });

  it('整手恰好拖拉机 → 出主拖拉机理由', () => {
    const hand = [c(Suit.Hearts, 5), c(Suit.Hearts, 5), c(Suit.Hearts, 4), c(Suit.Hearts, 4)];
    expect(tryLeadTrumpDump(hand, evCtx())?.reason).toBe('出主拖拉机(2对，三家已无主)');
  });

  it('手牌含副牌 → null', () => {
    const hand = [...trumpHand(), c(Suit.Clubs, 4)];
    expect(tryLeadTrumpDump(hand, evCtx())).toBeNull();
  });

  it('只剩 1 张 → null（交给原有单张档）', () => {
    expect(tryLeadTrumpDump([c(Suit.Hearts, 5)], evCtx())).toBeNull();
  });

  it('无证据 → null', () => {
    expect(tryLeadTrumpDump(trumpHand(), ctxOf({ myIndex: 0 }))).toBeNull();
  });

  it('不是领出（playCount > 0）→ null', () => {
    expect(tryLeadTrumpDump(trumpHand(), evCtx({ playCount: 1 }))).toBeNull();
  });

  it('NT 记牌器证明三家都没主、无需上一墩证据 → 整手甩出', () => {
    const hand = [c(Suit.Spades, 2), c(Suit.Hearts, 2), c(Suit.Clubs, 2), c(SpecialSuit.Joker, 16)];
    const ctx = ctxOf({ myIndex: 0, ntState: ntStateOf({}) });
    const r = tryLeadTrumpDump(hand, ctx)!;
    expect(r.cards.map(x => x.id)).toEqual(hand.map(x => x.id));
    expect(r.reason).toBe('甩主牌(三家已无主，4张)');
  });

  it('NT 记牌器显示某对手仍可能持主 → null', () => {
    const hand = [c(Suit.Spades, 2), c(Suit.Hearts, 2), c(Suit.Clubs, 2), c(SpecialSuit.Joker, 16)];
    const ctx = ctxOf({ myIndex: 0, ntState: ntStateOf({ 1: { 'H-2': 1 } }) });
    expect(tryLeadTrumpDump(hand, ctx)).toBeNull();
  });

  it('NT 记牌器显示队友仍可能持主（也盖得住甩牌）→ null', () => {
    const hand = [c(Suit.Spades, 2), c(Suit.Hearts, 2), c(Suit.Clubs, 2), c(SpecialSuit.Joker, 16)];
    const ctx = ctxOf({ myIndex: 0, ntState: ntStateOf({ 2: { 'H-2': 1 } }) });
    expect(tryLeadTrumpDump(hand, ctx)).toBeNull();
  });
});

describe('端到端 — aiLeadPlay 走 0c', () => {
  it('有证据时整手领出，tier=0c，公开理由改写为最后手牌', () => {
    const hand = trumpHand();
    const r = aiLeadPlay(hand, ctxOf({ myIndex: 0, history: [trumpDrainTrick()] }));
    expect(r.tier).toBe('0c');
    expect(r.cards.map(x => x.id)).toEqual(hand.map(x => x.id));
    expect(r.reason).toBe('最后7张手牌，必出');
  });

  it('同一手牌无证据时仍按通用阶梯出最小主对（不改旧行为）', () => {
    const hand = trumpHand();
    const r = aiLeadPlay(hand, ctxOf({ myIndex: 0 }));
    expect(r.tier).toBe('通用');
    expect(r.cards.map(x => `${x.suit}${x.rank}`)).toEqual(['H5', 'H5']);
  });

  it('无主局：庄家已知底牌含其余常主 → 记牌器推出三家无主，整手甩出', () => {
    // 无主 2 级：常主 = 王 + 四个花色的 2。其余 8 张常主全部在已知底牌里，
    // 庄家视角下三家未现常主为 0。
    const hand = [c(Suit.Spades, 2), c(Suit.Hearts, 2), c(Suit.Clubs, 2), c(SpecialSuit.Joker, 16)];
    const bottom = [
      c(Suit.Spades, 2), c(Suit.Hearts, 2), c(Suit.Clubs, 2), c(SpecialSuit.Joker, 16),
      c(SpecialSuit.Joker, 15), c(SpecialSuit.Joker, 15), c(Suit.Diamonds, 2), c(Suit.Diamonds, 2),
    ];
    const others = [
      [c(Suit.Clubs, 14), c(Suit.Clubs, 13), c(Suit.Clubs, 12), c(Suit.Clubs, 11)],
      [c(Suit.Diamonds, 14), c(Suit.Diamonds, 13), c(Suit.Diamonds, 12), c(Suit.Diamonds, 11)],
      [c(Suit.Spades, 14), c(Suit.Spades, 13), c(Suit.Spades, 12), c(Suit.Spades, 11)],
    ];
    const mkPlayer = (name: string, idx: number, cards: Card[]): PlayerState =>
      ({ name, index: idx, hand: cards, isHuman: false });
    const state: GameState = {
      ...createInitialState([
        mkPlayer('P0', 0, hand), mkPlayer('P1', 1, others[0]),
        mkPlayer('P2', 2, others[1]), mkPlayer('P3', 3, others[2]),
      ], 0, 2, false),
      phase: GamePhase.Playing,
      trumpDeclaration: { declarerIndex: 0, trumpSuit: null, level: Rank.Two },
      currentPlayerIndex: 0,
      leadPlayerIndex: 0,
      bottomCards: bottom,
    };
    const ctx = buildAIContext(state, 0)!;
    expect(ctx.ntState!.maxTrumpCounts).toEqual([4, 0, 0, 0]);
    const r = aiLeadPlay(hand, ctx);
    expect(r.tier).toBe('0c');
    expect(r.cards.map(x => x.id)).toEqual(hand.map(x => x.id));
    expect(r.reason).toBe('最后4张手牌，必出');
  });
});

// ================================================================
// 0c 增补：整手同一门副牌 → 整手出完、一墩结束本局
// ================================================================
// 两支证据：
//   - 上一墩：自己领该门并赢下、三家都跟不满（`detectDrainedSuit`）；
//   - 长花色记忆（仅无主）：扣掉 knownOutOfPlay（已出牌 + 庄家底牌）后，最坏手
//     盖不过整手。整手副牌不套 0a 的 0 对/1 对门槛；有主局只认上一墩证据。

/** 证据墩：hero 领该门两张单牌、三家全缺（与手牌 rank 不重叠，避免三张同牌）。 */
const drainSinglesTrick = (hero: number, suit: CardSuit): Trick =>
  trickOf(hero, hero, [
    [c(suit, 7), c(suit, 6)],
    voidOfTwo(), voidOfTwo(), voidOfTwo(),
  ]);

describe('tryLeadWholeSuitDump — 上一墩整门已绝（4 视角 × 3 副花色）', () => {
  for (const hero of [0, 1, 2, 3]) {
    for (const suit of SIDE_SUITS) {
      it(`P${hero} 视角 ${SUIT_CN[suit]} 整手 3 张（对+单）→ 整手出，理由精确`, () => {
        const hand = [c(suit, 9), c(suit, 9), c(suit, 8)];
        const ctx = ctxOf({ myIndex: hero, history: [drainSinglesTrick(hero, suit)] });
        const r = tryLeadWholeSuitDump(hand, ctx, null)!;
        expect(r.cards.map(x => x.id)).toEqual(hand.map(x => x.id));
        expect(r.reason).toBe(`甩${SUIT_CN[suit]}副牌(三家已绝，3张)`);
      });
    }
  }
});

describe('tryLeadWholeSuitDump — 牌型与不设门槛', () => {
  const evCtx = (extra: CtxOpts = {}) =>
    ctxOf({ myIndex: 0, history: [drainSinglesTrick(0, DRAIN_SUIT)], ...extra });

  it('整手一对 → 出对子理由', () => {
    const hand = [c(DRAIN_SUIT, 9), c(DRAIN_SUIT, 9)];
    expect(tryLeadWholeSuitDump(hand, evCtx(), null)?.reason).toBe('出♠对子(三家已绝)');
  });

  it('整手拖拉机 → 出拖拉机理由', () => {
    const hand = [c(DRAIN_SUIT, 9), c(DRAIN_SUIT, 9), c(DRAIN_SUIT, 8), c(DRAIN_SUIT, 8)];
    expect(tryLeadWholeSuitDump(hand, evCtx(), null)?.reason).toBe('出♠拖拉机(2对，三家已绝)');
  });

  it('整手 0 对（两张不同单张）→ 仍整手出（0a 的 0 对门槛不适用）', () => {
    const hand = [c(DRAIN_SUIT, 9), c(DRAIN_SUIT, 8)];
    expect(tryLeadWholeSuitDump(hand, evCtx(), null)?.reason).toBe('甩♠副牌(三家已绝，2张)');
  });

  it('整手 1 对且已出 < 13 张 → 仍整手出（0a 的 1 对门槛不适用）', () => {
    const hand = [c(DRAIN_SUIT, 9), c(DRAIN_SUIT, 9), c(DRAIN_SUIT, 8)];
    expect(tryLeadWholeSuitDump(hand, evCtx(), null)).not.toBeNull();
  });

  it('整手甩牌引擎判合法（三家都没有该门）', () => {
    const hand = [c(DRAIN_SUIT, 9), c(DRAIN_SUIT, 9), c(DRAIN_SUIT, 8)];
    const others = [
      [c(Suit.Diamonds, 14)], [c(Suit.Diamonds, 13)], [c(Suit.Diamonds, 12)],
    ];
    expect(validateThrow(hand, hand, others, CFG).valid).toBe(true);
  });
});

describe('tryLeadWholeSuitDump — 负向', () => {
  it('无上一墩证据 → null', () => {
    const hand = [c(DRAIN_SUIT, 9), c(DRAIN_SUIT, 9), c(DRAIN_SUIT, 8)];
    expect(tryLeadWholeSuitDump(hand, ctxOf({ myIndex: 0 }), null)).toBeNull();
  });

  it('证据花色与手牌不同 → null', () => {
    const hand = [c(Suit.Clubs, 9), c(Suit.Clubs, 9), c(Suit.Clubs, 8)];
    const ctx = ctxOf({ myIndex: 0, history: [drainSinglesTrick(0, DRAIN_SUIT)] });
    expect(tryLeadWholeSuitDump(hand, ctx, null)).toBeNull();
  });

  it('手牌含两种花色 → null', () => {
    const hand = [c(DRAIN_SUIT, 9), c(DRAIN_SUIT, 8), c(Suit.Clubs, 7)];
    const ctx = ctxOf({ myIndex: 0, history: [drainSinglesTrick(0, DRAIN_SUIT)] });
    expect(tryLeadWholeSuitDump(hand, ctx, null)).toBeNull();
  });

  it('手牌全主 → null（由 tryLeadTrumpDump 处理）', () => {
    const hand = [c(Suit.Hearts, 9), c(Suit.Hearts, 9), c(Suit.Hearts, 8)];
    const ctx = ctxOf({ myIndex: 0, history: [drainSinglesTrick(0, DRAIN_SUIT)] });
    expect(tryLeadWholeSuitDump(hand, ctx, null)).toBeNull();
  });

  it('只剩 1 张 → null（交给原有单张档）', () => {
    const hand = [c(DRAIN_SUIT, 9)];
    const ctx = ctxOf({ myIndex: 0, history: [drainSinglesTrick(0, DRAIN_SUIT)] });
    expect(tryLeadWholeSuitDump(hand, ctx, null)).toBeNull();
  });

  it('不是领出（playCount > 0）→ null', () => {
    const hand = [c(DRAIN_SUIT, 9), c(DRAIN_SUIT, 9), c(DRAIN_SUIT, 8)];
    const ctx = ctxOf({
      myIndex: 0, playCount: 1, history: [drainSinglesTrick(0, DRAIN_SUIT)],
    });
    expect(tryLeadWholeSuitDump(hand, ctx, null)).toBeNull();
  });

  it('上一墩某家跟满该门 → 无证据，null', () => {
    const plays: Card[][] = [
      [c(DRAIN_SUIT, 7), c(DRAIN_SUIT, 6)],
      [c(DRAIN_SUIT, 5), c(DRAIN_SUIT, 4)],
      voidOfTwo(), voidOfTwo(),
    ];
    const ctx = ctxOf({ myIndex: 0, history: [trickOf(0, 0, plays)] });
    const hand = [c(DRAIN_SUIT, 9), c(DRAIN_SUIT, 9), c(DRAIN_SUIT, 8)];
    expect(tryLeadWholeSuitDump(hand, ctx, null)).toBeNull();
  });
});

// ---- 无主长花色：未见牌盖不过整手 ----

/** 长花色 ♠ 10 张（AA KK QQ JJ TT）；未见 ♠ 全是 9 以下 → 整手盖不过。 */
const wholeLongHand = (): Card[] => [
  c(Suit.Spades, 14), c(Suit.Spades, 14), c(Suit.Spades, 13), c(Suit.Spades, 13),
  c(Suit.Spades, 12), c(Suit.Spades, 12), c(Suit.Spades, 11), c(Suit.Spades, 11),
  c(Suit.Spades, 10), c(Suit.Spades, 10),
];

/** 同门 11 张（AA KK QQ JJ TT + 单 9）：拖拉机 + 单张 → 甩牌牌型，仍盖不过。 */
const wholeLongThrowHand = (): Card[] => [...wholeLongHand(), c(Suit.Spades, 9)];

/** 同门 12 张但单张 8 会被未见 9 盖过 → 整手不合法。 */
const blockedLongHand = (): Card[] => [
  c(Suit.Spades, 14), c(Suit.Spades, 14), c(Suit.Spades, 13), c(Suit.Spades, 13),
  c(Suit.Spades, 12), c(Suit.Spades, 12), c(Suit.Spades, 11), c(Suit.Spades, 11),
  c(Suit.Spades, 10), c(Suit.Spades, 10), c(Suit.Spades, 9), c(Suit.Spades, 8),
];

function ntWholeCtx(extra: Omit<CtxOpts, 'ntState'> = {}): AIContext {
  return ctxOf({ myIndex: 0, ntState: ntStateOf({}), ...extra });
}

describe('tryLeadWholeSuitDump — 无主长花色放宽到未见牌盖不过', () => {
  it('未见牌都盖不过整手（纯拖拉机）→ 整手出，理由精确', () => {
    const hand = wholeLongHand();
    const r = tryLeadWholeSuitDump(hand, ntWholeCtx(), Suit.Spades)!;
    expect(r.cards.map(x => x.id)).toEqual(hand.map(x => x.id));
    expect(r.reason).toBe('出♠拖拉机(5对，未见牌盖不过)');
  });

  it('未见牌都盖不过整手（甩牌牌型）→ 整手出，理由精确', () => {
    const hand = wholeLongThrowHand();
    const r = tryLeadWholeSuitDump(hand, ntWholeCtx(), Suit.Spades)!;
    expect(r.cards.map(x => x.id)).toEqual(hand.map(x => x.id));
    expect(r.reason).toBe('甩♠副牌(未见牌盖不过，11张)');
  });

  it('未见 9 盖得过单张 8 → null', () => {
    expect(tryLeadWholeSuitDump(blockedLongHand(), ntWholeCtx(), Suit.Spades)).toBeNull();
  });

  it('只认当前长花色：传 null 或不传该门 → null', () => {
    expect(tryLeadWholeSuitDump(wholeLongHand(), ntWholeCtx(), null)).toBeNull();
    expect(tryLeadWholeSuitDump(wholeLongHand(), ntWholeCtx(), Suit.Hearts)).toBeNull();
  });

  it('庄家底牌里的 9/8 已出局 → 未见牌盖不过，整手出', () => {
    const ctx = ntWholeCtx({ bottomCards: [c(Suit.Spades, 9), c(Suit.Spades, 8)] });
    expect(tryLeadWholeSuitDump(blockedLongHand(), ctx, Suit.Spades)).not.toBeNull();
  });

  it('已出牌的 9/8 已出局 → 未见牌盖不过，整手出', () => {
    // 上一墩是主牌领出，detectDrainedSuit 不会触发，只验证 knownOutOfPlay 的跨墩累积。
    const history = [trickOf(0, 0, [
      [c(Suit.Hearts, 6)], [c(Suit.Spades, 9)], [c(Suit.Spades, 8)], [c(Suit.Hearts, 10)],
    ])];
    const ctx = ntWholeCtx({ history });
    expect(tryLeadWholeSuitDump(blockedLongHand(), ctx, Suit.Spades)).not.toBeNull();
  });

  it('有主局不用长花色记忆：底牌排除 9/8 也不整手出', () => {
    const ctx = ctxOf({ myIndex: 0, bottomCards: [c(Suit.Spades, 9), c(Suit.Spades, 8)] });
    expect(tryLeadWholeSuitDump(blockedLongHand(), ctx, null)).toBeNull();
  });

  it('有主局即使传入长花色也不整手出（只认上一墩证据）', () => {
    const ctx = ctxOf({ myIndex: 0, bottomCards: [c(Suit.Spades, 9), c(Suit.Spades, 8)] });
    expect(tryLeadWholeSuitDump(blockedLongHand(), ctx, Suit.Spades)).toBeNull();
  });
});

describe('端到端 — aiLeadPlay 走 0c 整手副牌', () => {
  it('上一墩整门已绝、整手 0 对 → tier=0c（0a 会拒绝，0c 补上）', () => {
    const hand = [c(DRAIN_SUIT, 9), c(DRAIN_SUIT, 8)];
    const r = aiLeadPlay(hand, ctxOf({ myIndex: 0, history: [drainSinglesTrick(0, DRAIN_SUIT)] }));
    expect(r.tier).toBe('0c');
    expect(r.cards.map(x => x.id)).toEqual(hand.map(x => x.id));
    expect(r.reason).toBe('最后2张手牌，必出');
  });

  it('上一墩整门已绝、整手一对（0b 无对子证据）→ tier=0c', () => {
    const hand = [c(DRAIN_SUIT, 9), c(DRAIN_SUIT, 9)];
    const r = aiLeadPlay(hand, ctxOf({ myIndex: 0, history: [drainSinglesTrick(0, DRAIN_SUIT)] }));
    expect(r.tier).toBe('0c');
    expect(r.reason).toBe('出最后一对');
  });

  it('无主局长花色未见牌盖不过 → tier=0c', () => {
    const hand = wholeLongHand();
    const mkPlayer = (name: string, idx: number, cards: Card[]): PlayerState =>
      ({ name, index: idx, hand: cards, isHuman: false });
    const offHand = (base: number, suit: CardSuit): Card[] =>
      [c(suit, base), c(suit, base - 1), c(suit, base - 2), c(suit, base - 3),
        c(suit, base - 4), c(suit, base - 5), c(suit, base - 6), c(suit, base - 7),
        c(suit, base - 8), c(suit, base - 9)];
    const bottom = [
      c(Suit.Hearts, 3), c(Suit.Hearts, 4), c(Suit.Hearts, 5), c(Suit.Hearts, 6),
      c(Suit.Hearts, 7), c(Suit.Hearts, 8), c(Suit.Hearts, 9), c(Suit.Hearts, 10),
    ];
    const state: GameState = {
      ...createInitialState([
        mkPlayer('P0', 0, hand), mkPlayer('P1', 1, offHand(14, Suit.Clubs)),
        mkPlayer('P2', 2, offHand(14, Suit.Diamonds)), mkPlayer('P3', 3, offHand(14, Suit.Clubs)),
      ], 0, 2, false),
      phase: GamePhase.Playing,
      trumpDeclaration: { declarerIndex: 0, trumpSuit: null, level: Rank.Two },
      currentPlayerIndex: 0,
      leadPlayerIndex: 0,
      bottomCards: bottom,
    };
    const ctx = buildAIContext(state, 0)!;
    expect(computeLongSuit(hand, ctx)).toBe(Suit.Spades);
    const r = aiLeadPlay(hand, ctx);
    expect(r.tier).toBe('0c');
    expect(r.cards.map(x => x.id)).toEqual(hand.map(x => x.id));
    expect(r.reason).toBe('最后10张手牌，必出');
  });
});
