/**
 * Throw detector - finds guaranteed off-suit throw combinations.
 *
 * Algorithm: for each off-suit, construct a "worst-case" hand containing
 * all remaining cards of that suit (not in my hand) concentrated in one player.
 * Then check which of my singles/pairs/tractors beat the corresponding
 * patterns in that worst-case hand.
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
  const worstCase = worstCaseSuitHand(suitCards, suit, config, exclude);

  // Extract components from both my cards and worst case
  const myComps = extractComponents(suitCards, config);
  const worstComps = extractComponents(worstCase, config);

  // Find which of my components can beat the worst case
  return findThrowableInSuit(suitCards, myComps, worstComps, worstCase, config);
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
 * Find which cards in my hand can be thrown.
 * Check singles, pairs, and tractors from highest to lowest -
 * anything that beats the worst case is throwable.
 */
function findThrowableInSuit(
  _myCards: Card[],
  myComps: ReturnType<typeof extractComponents>,
  worstComps: ReturnType<typeof extractComponents>,
  worstCase: Card[],
  config: TrumpDeclaration,
): Card[] {
  const result: Card[] = [];
  const usedIds = new Set<string>();

  // Check tractors: not throwable only if worst case has a strictly higher tractor
  for (const myTr of myComps.tractors) {
    if (myTr.some(c => usedIds.has(c.id))) continue;
    const n = myTr.length / 2;
    const worstMax = findBestTractorOfLength(worstComps.tractors, n, config);
    if (worstMax === null || !cardGreater(worstMax, maxCard(myTr, config), config)) {
      myTr.forEach(c => usedIds.add(c.id));
      result.push(...myTr);
    }
  }

  // Check pairs: not throwable only if worst case has a strictly higher pair
  for (const myPair of myComps.pairs) {
    if (myPair.some(c => usedIds.has(c.id))) continue;
    const worstMax = findBestPairOrTractorCard(worstComps, myPair[0], config);
    if (worstMax === null || !cardGreater(worstMax, myPair[0], config)) {
      myPair.forEach(c => usedIds.add(c.id));
      result.push(...myPair);
    }
  }

  // Check singles: any worst-case card (even from pairs/tractors) can
  // be played as a single to block the throw. Must check ALL worst cards.
  for (const s of myComps.singles) {
    if (usedIds.has(s.id)) continue;
    const blocked = worstCase.some(c => cardGreater(c, s, config));
    if (!blocked) {
      usedIds.add(s.id);
      result.push(s);
    }
  }

  return result;
}

function maxCard(cards: Card[], config: TrumpDeclaration): Card {
  return cards.reduce((best, c) => cardGreater(c, best, config) ? c : best);
}

function findBestTractorOfLength(
  tractors: Card[][],
  pairCount: number,
  config: TrumpDeclaration,
): Card | null {
  let best: Card | null = null;
  for (const t of tractors) {
    if (t.length / 2 >= pairCount) {
      const sub = t.slice(0, pairCount * 2);
      const m = maxCard(sub, config);
      if (best === null || cardGreater(m, best, config)) best = m;
    }
  }
  return best;
}

function findBestPairOrTractorCard(
  comps: ReturnType<typeof extractComponents>,
  _myCard: Card,
  config: TrumpDeclaration,
): Card | null {
  let best: Card | null = null;
  // Check standalone pairs
  for (const p of comps.pairs) {
    if (best === null || cardGreater(p[0], best, config)) best = p[0];
  }
  // Check cards in tractors (they're part of pairs too)
  for (const t of comps.tractors) {
    for (const c of t) {
      if (best === null || cardGreater(c, best, config)) best = c;
    }
  }
  return best;
}
