/**
 * Unified avoid-points card selector (统一避分选牌器).
 *
 * Pure selection only: callers decide *whether* to avoid / how many cards are
 * needed and pass the remaining legal pool (forced same-suit cards already
 * removed). Tiers, in order:
 *
 *   1  off-suit non-point singles (suited: whole-suit dumps then per-card
 *      with 留门保护; NT: unified NT key)
 *   2  off-suit non-point pairs (suited: mixed with tier 1 under 拆对留大;
 *      NT: same key, 拆对留大)
 *   3  off-suit single 5 (at most one per play)
 *   4  off-suit no-point tractors (whole maximal segments)
 *   5  trump below-A non-point singles (suited only)
 *   6  trump below-A non-point pairs (suited only)
 *   7  trump below-A non-point tractors (suited only)
 *   8  trump A / non-point level cards (NT: non-point level cards)
 *   9  point cards (5 group before 10/K; off-suit before trump; single >
 *      whole pair > break pair; non-level before level; 10 before K)
 *  10  jokers (small before big; single before pair; break only if needed)
 *
 * Every comparator ends with SHCD (SUIT_ORDER order) then card id, so the
 * result never depends on the input hand order.
 */
import type { Card, CardSuit, Suit, TrumpDeclaration } from '../types.js';
import { Rank, SpecialSuit, SUIT_ORDER, isPointRank } from '../types.js';
import { getEffectiveRank, isTrump } from '../model.js';
import { detectTractors } from '../pattern/index.js';
import type { AIContext } from './types.js';
import { minimalContext } from './types.js';
import { unitize, aceEff, type Unit } from './units.js';
import { computeOffSuitControls } from './bottom-controls.js';
import { computeActiveLongSuit, knownOutOfPlay } from './suit-memory.js';
import { topRankForSuit } from './drain.js';
import { breaksPairIn } from './utils.js';

export interface AvoidSelectOptions {
  /** Visible points in the current trick (lead + current best). Kept for
   *  caller compatibility; the current ladder does not use it. */
  visiblePoints?: number;
  /** Do not break pairs/tractors; only whole units may be consumed. Used by
   *  the fourth-seat no-seize discard path. */
  wholeUnitsOnly?: boolean;
  /** Pool consists of whole same-suit pair candidates (pair slots). Skips
   *  off-suit whole-suit dumps and never splits pairs; offline callers pair
   *  the returned cards back into slots. */
  pairSlots?: boolean;
}

interface NtKeys {
  controls: ReadonlySet<string>;
  longSuit: Suit | null;
}

interface LadderState {
  readonly ctx: AIContext;
  readonly suited: boolean;
  readonly wholeUnitsOnly: boolean;
  readonly pairSlots: boolean;
  readonly visiblePoints: number;
  readonly initialPool: readonly Card[];
  pool: Card[];
  need: number;
  picked: Card[];
  ntCache: NtKeys | null;
}

function cmpStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function suitIndex(suit: CardSuit): number {
  if (suit === SpecialSuit.Joker) return SUIT_ORDER.length;
  const idx = SUIT_ORDER.indexOf(suit as Suit);
  return idx < 0 ? SUIT_ORDER.length : idx;
}

function isJokerRank(rank: Rank): boolean {
  return rank === Rank.SmallJoker || rank === Rank.BigJoker;
}

function toAIContext(ctx: AIContext | TrumpDeclaration): AIContext {
  if ('myIndex' in ctx) return ctx;
  return minimalContext(ctx);
}

/** Effective-rank ordering: eff asc, level single-before-pair tiebreak, SHCD, id. */
function cardOrder(state: LadderState, a: Card, b: Card): number {
  const ea = getEffectiveRank(a, state.ctx);
  const eb = getEffectiveRank(b, state.ctx);
  if (ea !== eb) return ea - eb;
  if (a.rank === state.ctx.level && b.rank === state.ctx.level) {
    const ap = breaksPairIn(state.pool, a) ? 1 : 0;
    const bp = breaksPairIn(state.pool, b) ? 1 : 0;
    if (ap !== bp) return ap - bp;
  }
  const sa = suitIndex(a.suit);
  const sb = suitIndex(b.suit);
  if (sa !== sb) return sa - sb;
  return cmpStr(a.id, b.id);
}

function buildNtKeys(hand: readonly Card[], ctx: AIContext): NtKeys {
  const longSuit = computeActiveLongSuit([...hand], ctx);
  const topOf = (s: Suit): Rank => topRankForSuit(s, ctx, longSuit);
  const exclude = longSuit !== null ? knownOutOfPlay(ctx, longSuit) : [];
  const infos = computeOffSuitControls([...hand], ctx, exclude, topOf);
  const controls = new Set<string>();
  for (const info of infos) {
    for (const c of info.tier1) controls.add(c.id);
    for (const c of info.tier2) controls.add(c.id);
  }
  return { controls, longSuit };
}

function ntKeys(state: LadderState): NtKeys {
  if (state.ntCache === null) state.ntCache = buildNtKeys(state.initialPool, state.ctx);
  return state.ntCache;
}

function ntKey(c: Card, k: NtKeys, state: LadderState): number[] {
  const control = k.controls.has(c.id) ? 1 : 0;
  const low = c.rank <= Rank.Nine ? 0 : 1;
  const long = k.longSuit !== null && c.suit === k.longSuit ? 1 : 0;
  return [control, low, long, getEffectiveRank(c, state.ctx), suitIndex(c.suit)];
}

/** NT key ordering: control last, ≤9 before J+, non-long before long, eff, SHCD, id. */
function ntOrder(state: LadderState, a: Card, b: Card): number {
  const k = ntKeys(state);
  const ka = ntKey(a, k, state);
  const kb = ntKey(b, k, state);
  for (let i = 0; i < ka.length; i++) {
    if (ka[i] !== kb[i]) return ka[i] - kb[i];
  }
  if (a.rank === state.ctx.level && b.rank === state.ctx.level) {
    const ap = breaksPairIn(state.pool, a) ? 1 : 0;
    const bp = breaksPairIn(state.pool, b) ? 1 : 0;
    if (ap !== bp) return ap - bp;
  }
  const sa = suitIndex(a.suit);
  const sb = suitIndex(b.suit);
  if (sa !== sb) return sa - sb;
  return cmpStr(a.id, b.id);
}

function takeCards(state: LadderState, cards: readonly Card[]): void {
  if (cards.length === 0) return;
  const fresh: Card[] = [];
  const ids = new Set<string>();
  for (const c of cards) {
    if (ids.has(c.id) || !inPool(state, c)) continue;
    ids.add(c.id);
    fresh.push(c);
  }
  if (fresh.length === 0) return;
  state.picked.push(...fresh);
  state.pool = state.pool.filter(c => !ids.has(c.id));
  state.need -= fresh.length;
}

function inPool(state: LadderState, c: Card): boolean {
  return state.pool.some(x => x.id === c.id);
}

function offSuitNonPoint(c: Card, state: LadderState): boolean {
  return !isTrump(c, state.ctx) && !isPointRank(c.rank);
}

function isProtectedSingle(state: LadderState, c: Card): boolean {
  // 留门保护：candidate is the last non-point card of its off-suit suit and
  // the suit still holds point cards.
  const suitCards = state.pool.filter(x =>
    x.suit === c.suit && !isTrump(x, state.ctx));
  const otherNonPoints = suitCards.filter(x => x.id !== c.id && !isPointRank(x.rank));
  if (otherNonPoints.length > 0) return false;
  return suitCards.some(x => isPointRank(x.rank));
}

// ---- Tier 1 / 2: off-suit non-point singles & pairs ----

function takeWholeSuits(state: LadderState, mode: 'pureSingles' | 'zeroNoTractor'): void {
  if (!state.suited) return;
  while (state.need > 0) {
    const groups = new Map<Suit, Card[]>();
    for (const c of state.pool) {
      if (isTrump(c, state.ctx)) continue;
      const s = c.suit as Suit;
      const g = groups.get(s);
      if (g) g.push(c);
      else groups.set(s, [c]);
    }
    const candidates: { suit: Suit; cards: Card[] }[] = [];
    for (const [suit, g] of groups) {
      if (g.length === 0 || g.length > state.need) continue;
      if (!g.every(c => !isPointRank(c.rank))) continue;
      if (mode === 'pureSingles') {
        // 没有任何对子/拖拉机：同点数最多 1 张（同花色同点数即对子）
        if (new Set(g.map(c => c.rank)).size !== g.length) continue;
      } else if (detectTractors(g, state.ctx).length > 0) {
        continue;
      }
      candidates.push({ suit, cards: g });
    }
    if (candidates.length === 0) break;
    candidates.sort((a, b) => {
      if (a.cards.length !== b.cards.length) return a.cards.length - b.cards.length;
      const ma = Math.max(...a.cards.map(c => getEffectiveRank(c, state.ctx)));
      const mb = Math.max(...b.cards.map(c => getEffectiveRank(c, state.ctx)));
      if (ma !== mb) return ma - mb;
      const si = suitIndex(a.suit) - suitIndex(b.suit);
      if (si !== 0) return si;
      return cmpStr(a.cards[0].id, b.cards[0].id);
    });
    takeCards(state, candidates[0].cards);
  }
}

/** Leave the largest cards for the given ordering (拆对留大). */
function takeMixedLeaveLargest(
  state: LadderState, cards: Card[], mode: 'eff' | 'nt',
): void {
  if (cards.length === 0 || state.need <= 0) return;
  const need = Math.min(state.need, cards.length);
  const leaveCount = cards.length - need;
  const primary = (c: Card): number[] =>
    mode === 'nt' ? ntKey(c, ntKeys(state), state) : [getEffectiveRank(c, state.ctx)];
  const cmpPrimary = (a: Card, b: Card): number => {
    const pa = primary(a);
    const pb = primary(b);
    for (let i = 0; i < pa.length; i++) {
      if (pa[i] !== pb[i]) return pa[i] - pb[i];
    }
    return 0;
  };
  const byLeave = cards.slice().sort((a, b) => {
    // larger primary first (kept in hand)
    const p = cmpPrimary(b, a);
    if (p !== 0) return p;
    // equal: leave the earlier SHCD suit (留 SHCD 靠前者)
    const sa = suitIndex(a.suit);
    const sb = suitIndex(b.suit);
    if (sa !== sb) return sa - sb;
    return cmpStr(a.id, b.id);
  });
  const leaveIds = new Set(byLeave.slice(0, leaveCount).map(c => c.id));
  const picked = cards.filter(c => !leaveIds.has(c.id));
  picked.sort((a, b) => mode === 'nt' ? ntOrder(state, a, b) : cardOrder(state, a, b));
  takeCards(state, picked);
}

function groupUnitsNoTractor(cards: readonly Card[]): Unit[] {
  const byKey = new Map<string, Card[]>();
  for (const c of cards) {
    const key = `${String(c.suit)}-${c.rank}`;
    const g = byKey.get(key);
    if (g) g.push(c);
    else byKey.set(key, [c]);
  }
  const units: Unit[] = [];
  for (const g of byKey.values()) {
    const sorted = [...g].sort((a, b) => cmpStr(a.id, b.id));
    const pairs = Math.floor(sorted.length / 2);
    for (let i = 0; i < pairs; i++) {
      units.push({ kind: 'pair', cards: [sorted[i * 2], sorted[i * 2 + 1]], card: sorted[i * 2] });
    }
    if (sorted.length % 2 === 1) {
      const last = sorted[sorted.length - 1];
      units.push({ kind: 'single', cards: [last], card: last });
    }
  }
  return units;
}

/** Whole-unit exact cover (no pair breaking); falls back to greedy fill. */
function takeMixedWholeUnits(
  state: LadderState, cards: Card[], mode: 'eff' | 'nt',
): void {
  if (cards.length === 0 || state.need <= 0) return;
  const cmpCard = (a: Card, b: Card): number =>
    mode === 'nt' ? ntOrder(state, a, b) : cardOrder(state, a, b);
  const units = groupUnitsNoTractor(cards);
  const singles = units.filter(u => u.kind === 'single')
    .sort((a, b) => cmpCard(a.card, b.card));
  const pairs = units.filter(u => u.kind === 'pair')
    .sort((a, b) => cmpCard(a.card, b.card));
  const total = cards.length;
  const need = Math.min(state.need, total);
  if (need >= total) {
    takeCards(state, cards.slice().sort(cmpCard));
    return;
  }

  interface Option { cards: Card[]; singlesUsed: number }
  const options: Option[] = [];
  const maxPairs = Math.min(pairs.length, Math.floor(need / 2));
  for (let x = 0; x <= maxPairs; x++) {
    const y = need - 2 * x;
    if (y < 0 || y > singles.length) continue;
    const chosen = [
      ...singles.slice(0, y).flatMap(u => u.cards),
      ...pairs.slice(0, x).flatMap(u => u.cards),
    ];
    options.push({ cards: chosen.slice().sort(cmpCard), singlesUsed: y });
  }
  if (options.length > 0) {
    // Prefer leaving larger cards: compare played cards sorted large-first.
    const bigFirst = (a: Card, b: Card): number => cmpCard(b, a);
    const primaryOf = (c: Card): number[] =>
      mode === 'nt' ? ntKey(c, ntKeys(state), state) : [getEffectiveRank(c, state.ctx)];
    const cmpPlayed = (a: Option, b: Option): number => {
      const ca = a.cards.slice().sort(bigFirst);
      const cb = b.cards.slice().sort(bigFirst);
      for (let i = 0; i < ca.length; i++) {
        const pa = primaryOf(ca[i]);
        const pb = primaryOf(cb[i]);
        for (let j = 0; j < pa.length; j++) {
          if (pa[j] !== pb[j]) return pa[j] - pb[j];
        }
        const si = suitIndex(ca[i].suit) - suitIndex(cb[i].suit);
        if (si !== 0) return si;
        const idc = cmpStr(ca[i].id, cb[i].id);
        if (idc !== 0) return idc;
      }
      if (a.singlesUsed !== b.singlesUsed) return b.singlesUsed - a.singlesUsed;
      return 0;
    };
    options.sort(cmpPlayed);
    takeCards(state, options[0].cards);
    return;
  }
  // No exact cover: greedily consume whole units that fit.
  const allUnits = [...singles, ...pairs].sort((a, b) =>
    cmpCard(a.card, b.card) || (a.kind === b.kind ? 0 : a.kind === 'single' ? -1 : 1));
  for (const u of allUnits) {
    if (state.need <= 0) break;
    if (u.cards.length <= state.need && u.cards.every(c => inPool(state, c))) {
      takeCards(state, u.cards);
    }
  }
}

function tier12(state: LadderState): void {
  if (state.need <= 0) return;
  if (state.suited && !state.pairSlots) {
    takeWholeSuits(state, 'pureSingles');
    takeWholeSuits(state, 'zeroNoTractor');
  }
  if (state.need <= 0) return;

  const units = unitize(state.pool, state.ctx);
  const singlesAll = units
    .filter(u => u.kind === 'single' && offSuitNonPoint(u.card, state))
    .map(u => u.card);
  const pairsAll = units
    .filter(u => u.kind === 'pair' && !u.inTractor && offSuitNonPoint(u.card, state));
  const pairCards = pairsAll.flatMap(u => u.cards);

  if (state.suited) {
    if (singlesAll.length >= state.need) {
      while (state.need > 0) {
        const cur = unitize(state.pool, state.ctx)
          .filter(u => u.kind === 'single' && offSuitNonPoint(u.card, state))
          .map(u => u.card)
          .sort((a, b) => cardOrder(state, a, b));
        if (cur.length === 0) break;
        const unprotected = cur.filter(c => !isProtectedSingle(state, c));
        takeCards(state, [(unprotected.length > 0 ? unprotected : cur)[0]]);
      }
      return;
    }
    const protectedIds = new Set(
      singlesAll.filter(c => isProtectedSingle(state, c)).map(c => c.id));
    const unprotectedSingles = singlesAll.filter(c => !protectedIds.has(c.id));
    const usableSingles = (unprotectedSingles.length + pairCards.length >= state.need)
      ? unprotectedSingles
      : singlesAll;
    const cards = [...usableSingles, ...pairCards];
    if (state.wholeUnitsOnly) takeMixedWholeUnits(state, cards, 'eff');
    else takeMixedLeaveLargest(state, cards, 'eff');
    return;
  }

  // NT: unified NT key, no whole-suit branches, no 留门保护.
  if (singlesAll.length >= state.need) {
    while (state.need > 0) {
      const cur = unitize(state.pool, state.ctx)
        .filter(u => u.kind === 'single' && offSuitNonPoint(u.card, state))
        .map(u => u.card)
        .sort((a, b) => ntOrder(state, a, b));
      if (cur.length === 0) break;
      takeCards(state, [cur[0]]);
    }
    return;
  }
  const cards = [...singlesAll, ...pairCards];
  if (state.wholeUnitsOnly) takeMixedWholeUnits(state, cards, 'nt');
  else takeMixedLeaveLargest(state, cards, 'nt');
}

// ---- Tier 3: off-suit single 5 ----

function tier3(state: LadderState): void {
  if (state.need <= 0) return;
  const units = unitize(state.pool, state.ctx);
  const fives = units.filter(u =>
    u.kind === 'single' && !isTrump(u.card, state.ctx) && u.card.rank === Rank.Five);
  if (fives.length === 0) return;
  const onlyPointInSuit = (c: Card): boolean => {
    const suitCards = state.pool.filter(x => x.suit === c.suit && !isTrump(x, state.ctx));
    const points = suitCards.filter(x => isPointRank(x.rank));
    return points.length === 1 && points[0].id === c.id;
  };
  const preferred = fives.filter(u => onlyPointInSuit(u.card));
  const pool = preferred.length > 0 ? preferred : fives;
  pool.sort((a, b) =>
    suitIndex(a.card.suit) - suitIndex(b.card.suit)
    || cmpStr(a.card.id, b.card.id));
  takeCards(state, [pool[0].card]);
}

// ---- Tier 4: off-suit no-point tractors ----

function compareCardLists(state: LadderState, a: Card[], b: Card[]): number {
  const sa = a.slice().sort((x, y) => cardOrder(state, x, y));
  const sb = b.slice().sort((x, y) => cardOrder(state, x, y));
  const n = Math.min(sa.length, sb.length);
  for (let i = 0; i < n; i++) {
    const c = cardOrder(state, sa[i], sb[i]);
    if (c !== 0) return c;
  }
  if (sa.length !== sb.length) return sa.length - sb.length;
  return cmpStr(sa[0]?.id ?? '', sb[0]?.id ?? '');
}

function takeWholeUnitSegments(state: LadderState, segments: Card[][]): void {
  while (state.need > 0) {
    const fitting = segments.filter(s =>
      s.length <= state.need && s.length > 0 && s.every(c => inPool(state, c)));
    if (fitting.length === 0) break;
    const exact = findExactSubset(fitting, state.need);
    if (exact) {
      for (const s of exact) takeCards(state, s);
      break;
    }
    takeCards(state, fitting[0]);
  }
}

function findExactSubset(segments: Card[][], target: number): Card[][] | null {
  // detectTractors 会返回重叠的段（如 7-8 与 8-9 共享 8 对），精确覆盖必须只挑
  // 互不相交的段，否则同一张牌会被计两次、出牌出现重复卡。
  const idSets = segments.map(s => new Set(s.map(c => c.id)));
  const used = new Set<string>();
  const chosen: Card[][] = [];
  const search = (i: number, remaining: number): boolean => {
    if (remaining === 0) return true;
    if (i >= segments.length || remaining < 0) return false;
    const seg = segments[i];
    if (seg.length <= remaining
        && [...idSets[i]].every(id => !used.has(id))) {
      chosen.push(seg);
      for (const id of idSets[i]) used.add(id);
      if (search(i + 1, remaining - seg.length)) return true;
      chosen.pop();
      for (const id of idSets[i]) used.delete(id);
    }
    return search(i + 1, remaining);
  };
  return search(0, target) ? chosen : null;
}

function tier4(state: LadderState): void {
  if (state.need <= 0) return;
  const tractors = detectTractors(state.pool, state.ctx)
    .filter(t => t.every(c => !isTrump(c, state.ctx) && !isPointRank(c.rank)));
  if (tractors.length === 0) return;
  tractors.sort((a, b) => compareCardLists(state, a, b));
  takeWholeUnitSegments(state, tractors);
}

// ---- Tiers 5-7: trump below A (suited only) ----

function tier5(state: LadderState): void {
  if (!state.suited || state.need <= 0) return;
  const ace = aceEff(state.ctx);
  const units = unitize(state.pool, state.ctx);
  const singles = units
    .filter(u => u.kind === 'single' && isTrump(u.card, state.ctx)
      && !isPointRank(u.card.rank) && u.card.rank !== state.ctx.level
      && getEffectiveRank(u.card, state.ctx) < ace)
    .map(u => u.card)
    .sort((a, b) => cardOrder(state, a, b));
  for (const c of singles) {
    if (state.need <= 0) break;
    if (inPool(state, c)) takeCards(state, [c]);
  }
}

function tier6(state: LadderState): void {
  if (!state.suited || state.need <= 0) return;
  const ace = aceEff(state.ctx);
  const units = unitize(state.pool, state.ctx);
  const pairs = units
    .filter(u => u.kind === 'pair' && !u.inTractor && isTrump(u.card, state.ctx)
      && !isPointRank(u.card.rank) && u.card.rank !== state.ctx.level
      && getEffectiveRank(u.card, state.ctx) < ace)
    .sort((a, b) => cardOrder(state, a.card, b.card));
  while (state.need > 0) {
    const avail = pairs.filter(p => p.cards.every(c => inPool(state, c)));
    if (avail.length === 0) break;
    const p = avail[0];
    if (state.need >= 2) {
      takeCards(state, p.cards);
    } else if (!state.wholeUnitsOnly) {
      const card = p.cards.slice().sort((a, b) => cmpStr(a.id, b.id))[0];
      takeCards(state, [card]);
    } else {
      break;
    }
  }
}

function tier7(state: LadderState): void {
  if (!state.suited || state.need <= 0) return;
  const ace = aceEff(state.ctx);
  const tractors = detectTractors(state.pool, state.ctx)
    .filter(t => t.every(c => isTrump(c, state.ctx) && !isPointRank(c.rank)
      && c.rank !== state.ctx.level && getEffectiveRank(c, state.ctx) < ace));
  if (tractors.length === 0) return;
  // 2.4 structure order: long tractors (>2 pairs) before 2-pair; among long,
  // shortest first; then smallest edge pair; SHCD.
  const edgeEff = (t: Card[]): number =>
    Math.min(...t.map(c => getEffectiveRank(c, state.ctx)));
  tractors.sort((a, b) => {
    const pa = a.length / 2;
    const pb = b.length / 2;
    const sa = pa > 2 ? 0 : 1;
    const sb = pb > 2 ? 0 : 1;
    if (sa !== sb) return sa - sb;
    if (pa !== pb) return pa - pb;
    const ea = edgeEff(a);
    const eb = edgeEff(b);
    if (ea !== eb) return ea - eb;
    return compareCardLists(state, a, b);
  });
  takeWholeUnitSegments(state, tractors);
}

// ---- Tier 8: trump A / non-point level cards ----

function tier8(state: LadderState): void {
  if (state.need <= 0) return;
  const ace = aceEff(state.ctx);
  if (state.pairSlots) {
    while (state.need >= 2) {
      const units = unitize(state.pool, state.ctx);
      const pairs = units
        .filter(u => u.kind === 'pair'
          && isTrump(u.card, state.ctx)
          && !isJokerRank(u.card.rank)
          && !isPointRank(u.card.rank)
          && (getEffectiveRank(u.card, state.ctx) >= ace
            || u.card.rank === state.ctx.level))
        .sort((a, b) =>
          (getEffectiveRank(a.card, state.ctx) - getEffectiveRank(b.card, state.ctx))
          || (suitIndex(a.card.suit) - suitIndex(b.card.suit))
          || cmpStr(a.card.id, b.card.id));
      if (pairs.length === 0) break;
      takeCards(state, pairs[0].cards);
    }
    return;
  }
  while (state.need > 0) {
    const units = unitize(state.pool, state.ctx);
    const singleIds = new Set(
      units.filter(u => u.kind === 'single').flatMap(u => u.cards.map(c => c.id)));
    const cands = state.pool.filter(c =>
      isTrump(c, state.ctx)
      && !isJokerRank(c.rank)
      && !isPointRank(c.rank)
      && (getEffectiveRank(c, state.ctx) >= ace || c.rank === state.ctx.level));
    if (cands.length === 0) break;
    cands.sort((a, b) => {
      const ea = getEffectiveRank(a, state.ctx);
      const eb = getEffectiveRank(b, state.ctx);
      if (ea !== eb) return ea - eb;
      const sa = singleIds.has(a.id) ? 0 : 1;
      const sb = singleIds.has(b.id) ? 0 : 1;
      if (sa !== sb) return sa - sb;
      const si = suitIndex(a.suit) - suitIndex(b.suit);
      if (si !== 0) return si;
      return cmpStr(a.id, b.id);
    });
    takeCards(state, [cands[0]]);
  }
}

// ---- Tier 9: point cards ----

function tier9(state: LadderState): void {
  while (state.need > 0) {
    const units = unitize(state.pool, state.ctx);
    const candidates = units.filter(u => isPointRank(u.card.rank));
    if (candidates.length === 0) break;
    interface Entry {
      unit: Unit;
      levelPoint: number;
      group: number;
      trumpGroup: number;
      unitClass: number;
      levelFlag: number;
      rankOrder: number;
      eff: number;
      suit: number;
      id: string;
    }
    const entries: Entry[] = candidates.map(u => {
      const c = u.card;
      const unitClass = u.kind === 'single' ? 0 : (state.need >= 2 ? 1 : 2);
      return {
        unit: u,
        levelPoint: c.rank === state.ctx.level ? 1 : 0,
        group: c.rank === Rank.Five ? 0 : 1,
        trumpGroup: isTrump(c, state.ctx) ? 1 : 0,
        unitClass,
        levelFlag: c.rank === state.ctx.level ? 1 : 0,
        rankOrder: c.rank === Rank.Ten ? 0 : c.rank === Rank.King ? 1 : 0,
        eff: getEffectiveRank(c, state.ctx),
        suit: suitIndex(c.suit),
        id: c.id,
      };
    });
    entries.sort((a, b) =>
      (a.levelPoint - b.levelPoint)
      || (a.group - b.group)
      || (a.trumpGroup - b.trumpGroup)
      || (a.unitClass - b.unitClass)
      || (a.levelFlag - b.levelFlag)
      || (a.rankOrder - b.rankOrder)
      || (a.eff - b.eff)
      || (a.suit - b.suit)
      || cmpStr(a.id, b.id));
    let taken = false;
    for (const e of entries) {
      const u = e.unit;
      if (u.kind === 'single') {
        if (inPool(state, u.card)) {
          takeCards(state, [u.card]);
          taken = true;
          break;
        }
      } else if (state.need >= 2) {
        if (u.cards.every(c => inPool(state, c))) {
          takeCards(state, u.cards);
          taken = true;
          break;
        }
      } else if (!state.wholeUnitsOnly) {
        const card = u.cards.slice().sort((a, b) => cmpStr(a.id, b.id))[0];
        if (inPool(state, card)) {
          takeCards(state, [card]);
          taken = true;
          break;
        }
      }
    }
    if (!taken) break;
  }
}

// ---- Tier 10: jokers ----

function tier10(state: LadderState): void {
  while (state.need > 0) {
    const units = unitize(state.pool, state.ctx)
      .filter(u => isJokerRank(u.card.rank));
    if (units.length === 0) break;
    interface Entry {
      unit: Unit;
      rankOrder: number;
      kindClass: number;
      suit: number;
      id: string;
    }
    const entries: Entry[] = units.map(u => ({
      unit: u,
      rankOrder: u.card.rank === Rank.BigJoker ? 1 : 0,
      kindClass: u.kind === 'single' ? 0 : 1,
      suit: suitIndex(u.card.suit),
      id: u.card.id,
    }));
    entries.sort((a, b) =>
      (a.rankOrder - b.rankOrder)
      || (a.kindClass - b.kindClass)
      || (a.suit - b.suit)
      || cmpStr(a.id, b.id));
    let taken = false;
    for (const e of entries) {
      const u = e.unit;
      if (u.kind === 'single') {
        if (inPool(state, u.card)) {
          takeCards(state, [u.card]);
          taken = true;
          break;
        }
      } else if (state.need >= 2) {
        if (u.cards.every(c => inPool(state, c))) {
          takeCards(state, u.cards);
          taken = true;
          break;
        }
      } else if (!state.wholeUnitsOnly) {
        const card = u.cards.slice().sort((a, b) => cmpStr(a.id, b.id))[0];
        if (inPool(state, card)) {
          takeCards(state, [card]);
          taken = true;
          break;
        }
      }
    }
    if (!taken) break;
  }
}

function fallback(state: LadderState): void {
  if (state.need <= 0) return;
  const rest = state.pool.slice().sort((a, b) => cardOrder(state, a, b));
  takeCards(state, rest.slice(0, state.need));
}

/**
 * Select `need` cards from `pool` in unified avoid-ladder order. `pool` is the
 * remaining legal candidate set after forced cards were removed.
 */
export function selectAvoid(
  pool: readonly Card[],
  need: number,
  ctxIn: AIContext | TrumpDeclaration,
  opts: AvoidSelectOptions = {},
): Card[] {
  const ctx = toAIContext(ctxIn);
  const cards = [...pool];
  const target = Math.min(Math.max(0, need), cards.length);
  if (target === 0) return [];
  const state: LadderState = {
    ctx,
    suited: ctx.trumpSuit !== null,
    wholeUnitsOnly: opts.wholeUnitsOnly === true || opts.pairSlots === true,
    pairSlots: opts.pairSlots === true,
    visiblePoints: opts.visiblePoints ?? 0,
    initialPool: cards,
    pool: cards,
    need: target,
    picked: [],
    ntCache: null,
  };
  tier12(state);
  tier3(state);
  tier4(state);
  if (state.suited) {
    tier5(state);
    tier6(state);
    tier7(state);
  }
  tier8(state);
  tier9(state);
  tier10(state);
  if (state.need > 0 && !state.wholeUnitsOnly) fallback(state);
  return state.picked;
}
