/**
 * Throw detector - finds guaranteed off-suit throw combinations.
 *
 * Algorithm: the "worst-case" hand contains all remaining cards of that suit
 * (not in my hand, not known out of play) concentrated in one player. Instead
 * of materialising and decomposing that hand, the analysis runs on per-rank
 * remaining counts: a pair exists wherever ≥2 copies remain, tractors on
 * consecutive such ranks, singles anywhere a copy remains. Then check which
 * of my singles/pairs/tractors beat the corresponding worst-case component.
 */
import type { Card } from '../types.js';
import { Suit, SUIT_ORDER } from '../types.js';
import type { TrumpDeclaration } from '../types.js';
import { isTrump, createCard } from '../model.js';
import { extractComponents } from '../comparing/index.js';
import { cardGreater } from '../comparing/index.js';

/** All suits for off-suit analysis. */
const OFF_SUITS: Suit[] = [...SUIT_ORDER];

/**
 * Find a throwable off-suit combination in the hand.
 * Returns the throwable cards and a reason string, or null if none found.
 */
export function findThrowableOffSuitCombos(
  hand: Card[],
  config: TrumpDeclaration,
): { cards: Card[]; reason: string } | null {
  let bestCombo: { cards: Card[]; reason: string } | null = null;
  let bestScore = -1;

  for (const suit of OFF_SUITS) {
    if (suit === config.trumpSuit) continue; // skip trump suit

    const mySuitCards = hand.filter(
      c => c.suit === suit && !isTrump(c, config),
    );
    // 静态判据下 2 张不是可甩牌型：两张不同 rank 的单张里，较低那张必被 worst case
    // 盖过（worst case 摊着该门剩下的**全部**牌），剩不下第二个成分；同 rank 两张是
    // 对子、不是甩。故 ≥3 门槛即最小可达张数。
    if (mySuitCards.length < 3) continue;

    const throwableCards = findThrowableSuitCards(mySuitCards, suit, config);

    if (throwableCards.length >= 3) {
      const suitName = { S: '♠', H: '♥', C: '♣', D: '♦' }[suit] || suit;
      const score = throwableCards.length;
      if (score > bestScore) {
        bestScore = score;
        bestCombo = {
          cards: throwableCards,
          reason: `甩${suitName}副牌(${throwableCards.length}张)`,
        };
      }
    }
  }

  return bestCombo;
}

/**
 * Per-suit worst-case throw analysis: which cards of the given off-suit
 * could still be thrown together if all remaining same-suit cards were
 * concentrated in one opponent. Returns the flat list of throwable cards.
 * `suitCards` must contain only non-trump cards of one off-suit.
 *
 * `exclude` lists cards known to be out of play (already played, or sitting
 * in the bottom). They can never block a throw, so dropping them from the
 * worst-case hand tightens the analysis without ever weakening the guarantee
 * — this is what makes the "top" rank dynamic (both Aces gone => K is top).
 */
export function findThrowableSuitCards(
  suitCards: Card[],
  suit: Suit,
  config: TrumpDeclaration,
  exclude: readonly Card[] = [],
): Card[] {
  // 最坏手只用来比较大小，不必真的建牌再分解：按点数统计剩余张数，
  // 已足以确定它的最大对、最大拖拉机与最大单张。见 worstCaseSummary。
  const worst = worstCaseSummary(suitCards, suit, config, exclude);
  const myComps = extractComponents(suitCards, config);
  return findThrowableInSuit(myComps, worst, config);
}

/**
 * Every card of this off-suit that is neither mine nor known to be out of
 * play, lumped into a single hand — the most hostile legal-ish distribution.
 * If a lead survives this hand it survives every real one.
 *
 * Rank counting is used instead of ID matching because test cards and
 * getAllSuitCards may produce different IDs for the same logical card.
 */
export function worstCaseSuitHand(
  suitCards: Card[],
  suit: Suit,
  config: TrumpDeclaration,
  exclude: readonly Card[] = [],
): Card[] {
  const allSuitCards = getAllSuitCards(suit, config.level);
  const myRankCounts = new Map<number, number>();
  for (const c of suitCards) {
    myRankCounts.set(c.rank, (myRankCounts.get(c.rank) || 0) + 1);
  }
  const excludedRankCounts = new Map<number, number>();
  for (const c of exclude) {
    if (c.suit !== suit) continue;
    excludedRankCounts.set(c.rank, (excludedRankCounts.get(c.rank) || 0) + 1);
  }
  return allSuitCards.filter(c => {
    const remaining = myRankCounts.get(c.rank) || 0;
    if (remaining > 0) {
      myRankCounts.set(c.rank, remaining - 1);
      return false; // exclude this copy
    }
    const known = excludedRankCounts.get(c.rank) || 0;
    if (known > 0) {
      excludedRankCounts.set(c.rank, known - 1);
      return false; // known out of play
    }
    return true;
  });
}

/**
 * Generate all cards of a given suit at the given level.
 * Handles the fact that level cards of this suit are trump (excluded).
 *
 * The deck is immutable (每张牌 Object.freeze，且只被 worstCaseSuitHand 的
 * filter 读取)，按（花色, 级牌）缓存后反复调用不再重建 24 张牌。调用方只读：
 * 返回数组本身不得原地修改。
 */
const suitDeckCache = new Map<string, Card[]>();

function getAllSuitCards(suit: Suit, level: number): Card[] {
  const key = `${suit}|${level}`;
  const hit = suitDeckCache.get(key);
  if (hit !== undefined) return hit;
  const cards: Card[] = [];
  let idx = 0;
  // 2 decks
  for (let d = 0; d < 2; d++) {
    for (let r = 2; r <= 14; r++) {
      if (r === level) continue; // level card is trump, not in this suit group
      cards.push(createCard(suit, r, idx++));
    }
  }
  suitDeckCache.set(key, cards);
  return cards;
}

/**
 * 最坏手在比较里只以三种形状出现：对子（rem ≥ 2 的点数）、拖拉机
 * （rem ≥ 2 的连续点数段）、单张（rem > 0 的任意点数）。最坏手就是
 * 「该门所有未现身牌」，所以只按点数统计剩余张数就能完全确定它，
 * 不需要建出 14–23 张牌的数组再做一次牌型分解。
 *
 * `rem[r]` 由 2 减去我持张数与已知出局张数得到；级牌是主、不在该门，
 * 两侧点数在连续段里视为相邻（与 `areConsecutiveSameSuit` 的非级牌规则一致）。
 */
interface WorstCaseSummary {
  /** 最坏手最大对的点数；0 = 没有对。 */
  readonly bestPairRank: number;
  /** 最坏手最大单张的点数；0 = 该门已空。 */
  readonly maxRemainingRank: number;
  /**
   * `bestTractorTop[n]` = 点数段长 ≥ n 对的最坏拖拉机里最高的顶张点数；
   * 0 = 不存在。与旧实现的 `findBestTractorOfLength` 等价：它取每段前 n 对
   * 的最大牌，而拖拉机按点数降序排列，前 n 对的最大牌就是整段的顶张。
   */
  readonly bestTractorTop: Uint8Array;
}

function worstCaseSummary(
  suitCards: readonly Card[],
  suit: Suit,
  config: TrumpDeclaration,
  exclude: readonly Card[],
): WorstCaseSummary {
  const rem = new Uint8Array(15);
  for (let r = 2; r <= 14; r++) {
    if (r !== config.level) rem[r] = 2;
  }
  // 与 worstCaseSuitHand 同口径：先扣我的牌、再扣已知出局牌，每张实体牌只扣一次。
  for (const c of suitCards) {
    if (rem[c.rank] > 0) rem[c.rank]--;
  }
  for (const c of exclude) {
    if (c.suit !== suit) continue;
    if (rem[c.rank] > 0) rem[c.rank]--;
  }

  let bestPairRank = 0;
  let maxRemainingRank = 0;
  const exactRunTop = new Uint8Array(15);
  let runPairs = 0;
  let runTop = 0;
  const closeRun = (): void => {
    if (runPairs >= 2) exactRunTop[runPairs] = Math.max(exactRunTop[runPairs], runTop);
    runPairs = 0;
  };
  for (let r = 2; r <= 14; r++) {
    if (r === config.level) continue; // 级牌不存在于该门，不打断连续段
    const left = rem[r];
    if (left > 0) maxRemainingRank = r;
    if (left >= 2) {
      runPairs++;
      runTop = r;
      bestPairRank = r;
    } else {
      closeRun();
    }
  }
  closeRun();

  // 前缀最大：段长 ≥ n 的最高顶张。
  const bestTractorTop = new Uint8Array(15);
  let running = 0;
  for (let n = 14; n >= 2; n--) {
    if (exactRunTop[n] > running) running = exactRunTop[n];
    bestTractorTop[n] = running;
  }
  return { bestPairRank, maxRemainingRank, bestTractorTop };
}

/**
 * Find which cards in my hand can be thrown.
 * Check tractors, pairs, and singles in that order - a component is
 * throwable unless the worst case has a strictly higher component of the
 * same shape (singles are blocked by any higher remaining card).
 */
function findThrowableInSuit(
  myComps: ReturnType<typeof extractComponents>,
  worst: WorstCaseSummary,
  config: TrumpDeclaration,
): Card[] {
  const result: Card[] = [];
  const usedIds = new Set<string>();

  // 拖拉机：只有更大的同对数拖拉机才能盖。
  for (const myTr of myComps.tractors) {
    if (myTr.some(c => usedIds.has(c.id))) continue;
    const n = myTr.length / 2;
    if (worst.bestTractorTop[n] <= maxCard(myTr, config).rank) {
      myTr.forEach(c => usedIds.add(c.id));
      result.push(...myTr);
    }
  }

  // 对子：最坏手的最大对（含拖拉机内部的牌）更高才被盖。
  for (const myPair of myComps.pairs) {
    if (myPair.some(c => usedIds.has(c.id))) continue;
    if (worst.bestPairRank <= myPair[0].rank) {
      myPair.forEach(c => usedIds.add(c.id));
      result.push(...myPair);
    }
  }

  // 单张：最坏手任何更大的牌都能当单张压。
  for (const s of myComps.singles) {
    if (usedIds.has(s.id)) continue;
    if (worst.maxRemainingRank <= s.rank) {
      usedIds.add(s.id);
      result.push(s);
    }
  }

  return result;
}

function maxCard(cards: Card[], config: TrumpDeclaration): Card {
  return cards.reduce((best, c) => cardGreater(c, best, config) ? c : best);
}
