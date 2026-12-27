/**
 * Add-points discard planner (加分垫牌规划器).
 *
 * Replaces the greedy add ladder for the third/fourth seats with a tiered
 * selection:
 *
 *   P1  副牌 10/K 单张或非拖对
 *   P2  副牌 5 单张或非拖对
 *   P3  副牌非分单张
 *   P4  副牌非分非拖对（有主局可按花色整门垫出）
 *   P5  副牌拖拉机
 *   P6  主牌非常主分牌（10/K/5，排除拖拉机）
 *   P7  主牌 A 以下非分单张
 *   P8  主牌 A 以下非分非拖对
 *   P9  主牌 A 以下拖拉机
 *   P10 常主分单
 *   P11 其他主牌
 *
 * Whole-unit selection comes first (exact cover when the tier is a point
 * tier); a pair is broken only when no whole-unit combination covers the
 * remaining cards, and then the odd gap is filled by a lower-tier single when
 * one exists (P1 → 5 single → non-point single → break a 10/K pair).
 *
 * The planner deliberately does not import `position-policy.ts` or
 * `helpers.ts` to keep the dependency graph acyclic.
 */
import type { Card, Suit, TrumpDeclaration } from '../types.js';
import { Rank, SUIT_ORDER, cardPointsFromRank, isPointRank } from '../types.js';
import { getEffectiveRank, isTrump } from '../model.js';
import { detectTractors } from '../pattern/index.js';
import type { AIContext } from './types.js';
import { minimalContext } from './types.js';
import { unitize, aceEff, type Unit } from './units.js';
import { addCategory, pointOrder } from './add-score.js';
import { computeOffSuitControls } from './bottom-controls.js';
import { computeActiveLongSuit, knownOutOfPlay } from './suit-memory.js';
import { topRankForSuit } from './drain.js';
import { canBeat } from './utils.js';

export type AddPlanMode = 'suited' | 'nt';

export interface AddPlanOptions {
  /** Full current hand, used for the "suit total in hand" tie-breaks. */
  hand?: readonly Card[];
  /** Defaults to NT when ctx.trumpSuit is null, suited otherwise. */
  mode?: AddPlanMode;
  /** 吊主垫副牌：force the NT-style P3/P4 even in a suited game. */
  padMode?: boolean;
  /** Only consumed by `pickVoidSuitCards`; kept here for call-site plumbing. */
  allowWholeSuitDump?: boolean;
}

export type AddPlanTag = string;

export interface AddPlanTrace {
  tag: AddPlanTag;
  pool: readonly Card[];
  need: number;
  picked: readonly Card[];
  /** Mode/pad flags at the planning call, for analysis-side pool grouping. */
  mode: AddPlanMode;
  padMode: boolean;
  /** Hand seen by the planner (suit counts / NT controls). */
  hand: readonly Card[];
}

export interface AddPlanResult {
  cards: Card[];
  tags: AddPlanTag[];
}

let traceSink: ((t: AddPlanTrace) => void) | null = null;

/** Dev/analysis hook. Production calls leave it null and pay one null check. */
export function setAddPlanTraceSink(sink: ((t: AddPlanTrace) => void) | null): void {
  traceSink = sink;
}

interface State {
  ctx: AIContext;
  hand: readonly Card[];
  mode: AddPlanMode;
  padMode: boolean;
  tags: AddPlanTag[];
  used: Set<string>;
  /** Full-planner only: tractor memberships computed on the complete hand. */
  tractorIds?: ReadonlySet<string>;
}

// ---- Small helpers ----

function suitIdxOf(c: Card): number {
  const i = SUIT_ORDER.indexOf(c.suit as Suit);
  return i < 0 ? SUIT_ORDER.length : i;
}

function isOffSuit(c: Card, ctx: TrumpDeclaration): boolean {
  return !isTrump(c, ctx);
}

/** Non-trump cards of the card's suit currently in hand. */
function suitCount(hand: readonly Card[], c: Card, ctx: TrumpDeclaration): number {
  return hand.filter(x => x.suit === c.suit && !isTrump(x, ctx)).length;
}

function totalCards(units: readonly Unit[]): number {
  return units.reduce((s, u) => s + u.cards.length, 0);
}

function pointsOf(cards: readonly Card[]): number {
  return cards.reduce((s, c) => s + cardPointsFromRank(c.rank), 0);
}

function takeUnits(state: State, units: readonly Unit[]): void {
  for (const u of units) for (const c of u.cards) state.used.add(c.id);
}

function takeCards(state: State, cards: readonly Card[]): void {
  for (const c of cards) state.used.add(c.id);
}

function availableUnits(units: readonly Unit[], state: State): Unit[] {
  return units.filter(u => u.cards.every(c => !state.used.has(c.id)));
}

/** Unitize a selection pool while preserving tractor membership from the full hand. */
function unitsForState(cards: readonly Card[], ctx: TrumpDeclaration, state: State): Unit[] {
  if (!state.tractorIds) return unitize([...cards], ctx);
  const units = unitize([...cards]);
  for (const u of units) {
    if (u.kind === 'pair') u.inTractor = state.tractorIds.has(u.cards[0].id);
  }
  return units;
}

function emit(
  state: State, tag: AddPlanTag, pool: readonly Card[], need: number, picked: readonly Card[],
): void {
  state.tags.push(tag);
  traceSink?.({ tag, pool, need, picked, mode: state.mode, padMode: state.padMode, hand: state.hand });
}

/**
 * Exact cover with units of size 1/2. Maximises the number of singles, then
 * picks concrete units by `cmp`. Returns null only when no parity-feasible
 * cover exists (no singles and an odd `need`).
 */
export function exactCover(
  units: readonly Unit[], need: number, cmp: (a: Unit, b: Unit) => number,
): Unit[] | null {
  if (need <= 0) return [];
  const singles = units.filter(u => u.cards.length === 1).slice().sort(cmp);
  const pairs = units.filter(u => u.cards.length === 2).slice().sort(cmp);
  let x = Math.min(singles.length, need);
  if ((need - x) % 2 !== 0) x -= 1;
  while (x >= 0 && (need - x) / 2 > pairs.length) x -= 2;
  if (x < 0) return null;
  const y = (need - x) / 2;
  return [...singles.slice(0, x), ...pairs.slice(0, y)];
}

/** Whole-unit greedy consumption; leaves a gap when no remaining unit fits. */
function consumeWhole(
  state: State, units: readonly Unit[], need: number, cmp: (a: Unit, b: Unit) => number,
): { picked: Unit[]; remaining: number } {
  const sorted = availableUnits(units, state).slice().sort(cmp);
  const picked: Unit[] = [];
  let used = 0;
  for (const u of sorted) {
    if (used + u.cards.length <= need) {
      picked.push(u);
      takeUnits(state, [u]);
      used += u.cards.length;
    }
    if (used === need) break;
  }
  return { picked, remaining: need - used };
}

// ---- Comparators ----

function rankAsc(ctx: TrumpDeclaration): (a: Unit, b: Unit) => number {
  return (a, b) => {
    const d = getEffectiveRank(a.card, ctx) - getEffectiveRank(b.card, ctx);
    if (d !== 0) return d;
    const s = suitIdxOf(a.card) - suitIdxOf(b.card);
    if (s !== 0) return s;
    return a.kind === b.kind ? 0 : a.kind === 'single' ? -1 : 1;
  };
}

function p1Compare(
  hand: readonly Card[], ctx: TrumpDeclaration,
): (a: Unit, b: Unit) => number {
  return (a, b) => {
    const sa = suitCount(hand, a.card, ctx);
    const sb = suitCount(hand, b.card, ctx);
    if (sa !== sb) return sa - sb;
    const pa = pointOrder(a.card);
    const pb = pointOrder(b.card);
    if (pa !== pb) return pa - pb;
    const si = suitIdxOf(a.card) - suitIdxOf(b.card);
    if (si !== 0) return si;
    return a.kind === b.kind ? 0 : a.kind === 'single' ? -1 : 1;
  };
}

function p2Compare(
  hand: readonly Card[], ctx: TrumpDeclaration,
): (a: Unit, b: Unit) => number {
  return (a, b) => {
    const sa = suitCount(hand, a.card, ctx);
    const sb = suitCount(hand, b.card, ctx);
    if (sa !== sb) return sa - sb;
    const si = suitIdxOf(a.card) - suitIdxOf(b.card);
    if (si !== 0) return si;
    return a.kind === b.kind ? 0 : a.kind === 'single' ? -1 : 1;
  };
}

/** P5 off-suit unit order: existing add class-6 order (point 10>K>5, then
 *  non-point ascending), whole pairs/tractor members as units. */
function p5Compare(ctx: TrumpDeclaration): (a: Unit, b: Unit) => number {
  return (a, b) => {
    const ca = addCategory(a, ctx);
    const cb = addCategory(b, ctx);
    if (ca !== cb) return ca - cb;
    const pa = pointOrder(a.card);
    const pb = pointOrder(b.card);
    if (pa !== pb) return pa - pb;
    if (pa === 3) {
      const r = a.card.rank - b.card.rank;
      if (r !== 0) return r;
    }
    const e = getEffectiveRank(a.card, ctx) - getEffectiveRank(b.card, ctx);
    return e !== 0 ? e : suitIdxOf(a.card) - suitIdxOf(b.card);
  };
}

interface NtKeys {
  controls: ReadonlySet<string>;
  longSuit: Suit | null;
}

function ntKey(c: Card, k: NtKeys): number[] {
  const control = k.controls.has(c.id) ? 1 : 0;
  const low = c.rank <= Rank.Nine ? 0 : 1;
  const long = k.longSuit !== null && c.suit === k.longSuit ? 1 : 0;
  return [control, low, long, c.rank, suitIdxOf(c)];
}

function ntCompare(k: NtKeys): (a: Unit, b: Unit) => number {
  return (a, b) => {
    const ka = ntKey(a.card, k);
    const kb = ntKey(b.card, k);
    for (let i = 0; i < ka.length; i++) {
      if (ka[i] !== kb[i]) return ka[i] - kb[i];
    }
    return a.kind === b.kind ? 0 : a.kind === 'single' ? -1 : 1;
  };
}

function ntKeys(hand: readonly Card[], ctx: AIContext): NtKeys {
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

function ntTag(c: Card, k: NtKeys): AddPlanTag {
  if (k.controls.has(c.id)) return 'NT-control';
  const long = k.longSuit !== null && c.suit === k.longSuit ? 'long' : 'nonlong';
  const band = c.rank <= Rank.Nine ? 'low' : 'high';
  return `NT-noncontrol-${long}-${band}`;
}

// ---- Off-suit tiers ----

function pointUnits(units: readonly Unit[], ranks: readonly Rank[]): Unit[] {
  return units.filter(u => ranks.includes(u.card.rank as Rank) && !u.inTractor);
}

function sortedUnits(units: readonly Unit[], cmp: (a: Unit, b: Unit) => number): Unit[] {
  return units.slice().sort(cmp);
}

/** Pick the next unused pair from a tier, by the tier comparator. */
function nextPair(units: readonly Unit[], state: State, cmp: (a: Unit, b: Unit) => number): Unit | null {
  const pairs = availableUnits(units, state).filter(u => u.cards.length === 2).sort(cmp);
  return pairs.length > 0 ? pairs[0] : null;
}

/** Suited P3 single order: only-singles suits first, fewer cards, SHCD, rank. */
function suitedSingleCompare(
  pool: readonly Unit[], hand: readonly Card[], ctx: TrumpDeclaration,
): (a: Unit, b: Unit) => number {
  const suitGroups = new Map<Suit, Unit[]>();
  for (const u of pool) {
    const s = u.card.suit as Suit;
    const g = suitGroups.get(s);
    if (g) g.push(u); else suitGroups.set(s, [u]);
  }
  const suitKey = (u: Unit): number[] => {
    const g = suitGroups.get(u.card.suit as Suit) ?? [u];
    const onlySingles = g.every(x => x.cards.length === 1) ? 0 : 1;
    return [onlySingles, suitCount(hand, u.card, ctx), suitIdxOf(u.card)];
  };
  return (a, b) => {
    const ka = suitKey(a);
    const kb = suitKey(b);
    for (let i = 0; i < ka.length; i++) {
      if (ka[i] !== kb[i]) return ka[i] - kb[i];
    }
    return getEffectiveRank(a.card, ctx) - getEffectiveRank(b.card, ctx);
  };
}

/** The best non-point off-suit single for an odd gap, or null. */
function gapSingle(
  restUnits: readonly Unit[], state: State, k: NtKeys | null,
  hand: readonly Card[], ctx: AIContext,
): Unit | null {
  const avail = availableUnits(restUnits, state);
  const singles = avail.filter(u => u.cards.length === 1);
  if (singles.length === 0) return null;
  if (k !== null) {
    return singles.slice().sort(ntCompare(k))[0];
  }
  return singles.slice().sort(suitedSingleCompare(avail, hand, ctx))[0];
}

/** Consume a point tier with exact cover; returns a remaining gap (0/1). */
function consumePointTier(
  state: State, units: readonly Unit[], need: number,
  cmp: (a: Unit, b: Unit) => number, prefix: string, pool: readonly Card[],
): { picked: Unit[]; remaining: number; gap: boolean } {
  if (need <= 0) return { picked: [], remaining: 0, gap: false };
  const avail = availableUnits(units, state);
  if (avail.length === 0) return { picked: [], remaining: need, gap: false };
  const total = totalCards(avail);
  if (total < need) {
    takeUnits(state, avail);
    emit(state, `${prefix}-all`, pool, need, avail.flatMap(u => u.cards));
    return { picked: avail, remaining: need - total, gap: false };
  }
  const cover = exactCover(avail, need, cmp);
  if (cover !== null) {
    takeUnits(state, cover);
    const hasPair = cover.some(u => u.cards.length === 2);
    const tag = prefix === 'P1'
      ? (hasPair ? 'P1-exact-cover' : 'P1-single-only')
      : (hasPair ? 'P2-pair' : 'P2-single');
    emit(state, tag, pool, need, cover.flatMap(u => u.cards));
    return { picked: cover, remaining: 0, gap: false };
  }
  // No cover: no singles and an odd need. Take floor(need/2) pairs, leave 1.
  const pairs = sortedUnits(avail.filter(u => u.cards.length === 2), cmp);
  const take = pairs.slice(0, Math.floor(need / 2));
  takeUnits(state, take);
  emit(state, `${prefix}-gap`, pool, need, take.flatMap(u => u.cards));
  return { picked: take, remaining: 1, gap: true };
}

/**
 * Resolve a 1-card gap after a point tier: 5 single → non-point single →
 * break a pair from the active tier.
 */
function fillPointGap(
  state: State, activeUnits: readonly Unit[], p2Units: readonly Unit[],
  restUnits: readonly Unit[], needTotal: number, prefix: string,
  cmp: (a: Unit, b: Unit) => number, k: NtKeys | null,
): number {
  const pool = [...state.hand];
  if (prefix === 'P1') {
    const five = availableUnits(p2Units, state)
      .filter(u => u.cards.length === 1)
      .sort(p2Compare(state.hand, state.ctx));
    if (five.length > 0) {
      takeUnits(state, [five[0]]);
      emit(state, 'P1-gap-5-single', pool, needTotal, five[0].cards);
      return 0;
    }
  }
  const single = gapSingle(restUnits, state, k, state.hand, state.ctx);
  if (single !== null) {
    takeUnits(state, [single]);
    emit(state, `${prefix}-gap-nonpoint-single`, pool, needTotal, single.cards);
    return 0;
  }
  const pair = nextPair(activeUnits, state, cmp);
  if (pair !== null) {
    takeCards(state, [pair.cards[0]]);
    emit(state, `${prefix}-gap-break-pair`, pool, needTotal, [pair.cards[0]]);
    return 0;
  }
  return 1;
}

/**
 * Off-suit P3/P4 for suited games: whole-suit void first, then suit-first
 * whole-unit selection, and only then a forced pair split.
 */
function suitedRest(
  state: State, restUnits: readonly Unit[], need: number,
  pool: readonly Card[], hand: readonly Card[], ctx: AIContext,
  tractorSuits: ReadonlySet<Suit>,
): number {
  let remaining = need;
  const suitHasTractor = (s: Suit): boolean => tractorSuits.has(s);
  const groupsOf = (units: readonly Unit[]): Map<Suit, Unit[]> => {
    const m = new Map<Suit, Unit[]>();
    for (const u of units) {
      const s = u.card.suit as Suit;
      const g = m.get(s);
      if (g) g.push(u); else m.set(s, [u]);
    }
    return m;
  };

  // P4 whole-suit void: remainingNeed > suit's non-point cards, no tractor.
  while (remaining > 0) {
    const groups = groupsOf(availableUnits(restUnits, state));
    const candidates: { suit: Suit; units: Unit[]; n: number }[] = [];
    for (const [suit, units] of groups) {
      const n = totalCards(units);
      if (n > 0 && remaining > n && !suitHasTractor(suit)) {
        candidates.push({ suit, units, n });
      }
    }
    if (candidates.length === 0) break;
    candidates.sort((a, b) => (a.n - b.n) || (suitIdxOf(a.units[0].card) - suitIdxOf(b.units[0].card)));
    const g = candidates[0];
    takeUnits(state, g.units);
    emit(state, 'P4-whole-suit', pool, remaining, g.units.flatMap(u => u.cards));
    remaining -= g.n;
  }

  // Suit-first: only-singles suits first, fewer cards, SHCD; exact cover inside.
  let splitGroup: Unit[] | null = null;
  while (remaining > 0) {
    const groups = groupsOf(availableUnits(restUnits, state));
    const ranked = [...groups.entries()].map(([suit, units]) => ({
      suit, units,
      onlySingles: units.every(u => u.cards.length === 1),
      n: totalCards(units),
      count: suitCount(hand, units[0].card, ctx),
    })).sort((a, b) =>
      (a.onlySingles === b.onlySingles ? 0 : a.onlySingles ? -1 : 1)
      || (a.count - b.count)
      || (suitIdxOf(a.units[0].card) - suitIdxOf(b.units[0].card)));
    let progressed = false;
    for (const g of ranked) {
      if (g.n <= remaining) {
        takeUnits(state, g.units);
        emit(state, g.onlySingles ? 'P3-only-singles-suit' : 'P3-fewer-suit',
          pool, remaining, g.units.flatMap(u => u.cards));
        remaining -= g.n;
        progressed = true;
        break;
      }
      const cover = exactCover(g.units, remaining, rankAsc(ctx));
      if (cover !== null) {
        takeUnits(state, cover);
        const hasPair = cover.some(u => u.cards.length === 2);
        emit(state, hasPair ? 'P4-pair'
          : (g.onlySingles ? 'P3-only-singles-suit' : 'P3-fewer-suit'),
        pool, remaining, cover.flatMap(u => u.cards));
        remaining = 0;
        progressed = true;
        break;
      }
      if (splitGroup === null) splitGroup = g.units;
    }
    if (!progressed) break;
  }

  if (remaining > 0 && splitGroup !== null) {
    const pairs = sortedUnits(availableUnits(splitGroup, state).filter(u => u.cards.length === 2), rankAsc(ctx));
    const picked: Card[] = [];
    for (const p of pairs) {
      if (picked.length + 2 <= remaining) {
        picked.push(...p.cards);
        takeUnits(state, [p]);
      }
      if (picked.length === remaining) break;
    }
    if (picked.length < remaining) {
      const rest = sortedUnits(availableUnits(splitGroup, state), rankAsc(ctx))
        .flatMap(u => u.cards)
        .filter(c => !state.used.has(c.id));
      for (const c of rest) {
        if (picked.length >= remaining) break;
        picked.push(c);
        takeCards(state, [c]);
      }
    }
    emit(state, 'P4-split-keep-larger', pool, remaining, picked);
    remaining = 0;
  }
  return remaining;
}

/** Off-suit P3/P4 for NT (and the pad path): cross-suit unified ladder. */
function ntRest(
  state: State, restUnits: readonly Unit[], need: number,
  pool: readonly Card[], k: NtKeys,
): number {
  const avail = availableUnits(restUnits, state);
  const total = totalCards(avail);
  const cmp = ntCompare(k);
  if (total <= need) {
    takeUnits(state, avail);
    for (const u of avail) emit(state, ntTag(u.card, k), pool, need, u.cards);
    return need - total;
  }
  const cover = exactCover(avail, need, cmp);
  if (cover !== null) {
    takeUnits(state, cover);
    for (const u of cover) emit(state, ntTag(u.card, k), pool, need, u.cards);
    return 0;
  }
  // No cover: no singles and odd need. Split the smallest pair.
  const pair = sortedUnits(avail.filter(u => u.cards.length === 2), cmp)[0];
  if (pair) {
    takeCards(state, [pair.cards[0]]);
    emit(state, ntTag(pair.card, k), pool, need, [pair.cards[0]]);
    return 0;
  }
  return need;
}

function offSuitPlan(state: State, pool: readonly Card[], need: number): number {
  const ctx = state.ctx;
  const hand = state.hand;
  const off = pool.filter(c => isOffSuit(c, ctx));
  const units = unitsForState(off, ctx, state);
  const p1 = pointUnits(units, [Rank.Ten, Rank.King]);
  const p2 = pointUnits(units, [Rank.Five]);
  const p1Cmp = p1Compare(hand, ctx);
  const p2Cmp = p2Compare(hand, ctx);
  const rest = units.filter(u =>
    isOffSuit(u.card, ctx) && !isPointRank(u.card.rank) && !u.inTractor);
  const tractorSuits = new Set<Suit>(
    units.filter(u => u.inTractor).map(u => u.card.suit as Suit));
  const useNt = state.mode === 'nt' || state.padMode;
  const k = useNt ? ntKeys(hand, ctx) : null;

  // Trace marker for the 吊主 pad path (main trump already forced); the tier
  // tags below say which ladder actually fired.
  if (state.padMode) emit(state, 'pad-P1-P5', pool, need, []);

  let remaining = need;
  const first = consumePointTier(state, p1, remaining, p1Cmp, 'P1', pool);
  remaining = first.remaining;
  if (first.gap) return fillPointGap(state, p1, p2, rest, need, 'P1', p1Cmp, k);
  if (remaining === 0) return 0;

  const second = consumePointTier(state, p2, remaining, p2Cmp, 'P2', pool);
  remaining = second.remaining;
  if (second.gap) return fillPointGap(state, p2, p2, rest, need, 'P2', p2Cmp, k);
  if (remaining === 0) return 0;

  const remainingBeforeRest = remaining;
  const usedBeforeRest = new Set(state.used);
  const tagsBeforeRest = state.tags.length;

  if (useNt) {
    remaining = ntRest(state, rest, remaining, pool, k!);
    if (state.padMode) emit(state, 'pad-NT-style-P3P4', pool, need, []);
  } else {
    remaining = suitedRest(state, rest, remaining, pool, hand, ctx, tractorSuits);
  }

  if (remaining > 0) {
    // Whole-unit backtrack: a P3/P4 partial pick can leave an odd gap that P5
    // would fill by splitting a pair, while a no-split cover (e.g. a whole 5
    // pair inside a tractor) exists. Prefer the no-split cover.
    const free = units.filter(u => u.cards.every(c => !usedBeforeRest.has(c.id)));
    const freeRest = rest.filter(u => u.cards.every(c => !usedBeforeRest.has(c.id)));
    const p5Cmp = p5Compare(ctx);
    const suitedSingle = suitedSingleCompare(freeRest, hand, ctx);
    const tierOf = (u: Unit): number => {
      if (u.cards.length === 1 && !isPointRank(u.card.rank)) return 0;
      if (u.cards.length === 2 && !u.inTractor && !isPointRank(u.card.rank)) return 1;
      return 2;
    };
    const wholeCmp = (a: Unit, b: Unit): number => {
      const ta = tierOf(a);
      const tb = tierOf(b);
      if (ta !== tb) return ta - tb;
      if (ta === 0) return useNt ? ntCompare(k!)(a, b) : suitedSingle(a, b);
      if (ta === 1) return useNt ? ntCompare(k!)(a, b) : rankAsc(ctx)(a, b);
      return p5Cmp(a, b);
    };
    const cover = exactCover(free, remainingBeforeRest, wholeCmp);
    if (cover !== null) {
      state.used = new Set(usedBeforeRest);
      state.tags.length = tagsBeforeRest;
      for (const u of cover) {
        takeUnits(state, [u]);
        if (u.cards.length === 1) {
          if (useNt) {
            emit(state, ntTag(u.card, k!), pool, remainingBeforeRest, u.cards);
          } else {
            const suitPool = freeRest.filter(x => x.card.suit === u.card.suit);
            const tag = suitPool.every(x => x.cards.length === 1)
              ? 'P3-only-singles-suit' : 'P3-fewer-suit';
            emit(state, tag, pool, remainingBeforeRest, u.cards);
          }
        } else if (!u.inTractor && !isPointRank(u.card.rank)) {
          emit(state, 'P4-pair', pool, remainingBeforeRest, u.cards);
        } else {
          emit(state, 'P5-tractor', pool, remainingBeforeRest, u.cards);
        }
      }
      emit(state, 'whole-unit-cover', pool, remainingBeforeRest, cover.flatMap(u => u.cards));
      remaining = 0;
    }
  }
  if (remaining === 0) return 0;

  // P5: off-suit tractors / leftovers. Existing add class-6 order: point 10>K>5,
  // then non-point ascending, whole pairs only; a forced odd gap breaks a pair.
  const p5Cmp = p5Compare(ctx);
  const p5Res = consumeWhole(state, availableUnits(units, state), remaining, p5Cmp);
  for (const u of p5Res.picked) emit(state, 'P5-tractor', pool, need, u.cards);
  remaining = p5Res.remaining;
  if (remaining > 0) {
    const pair = nextPair(units, state, p5Cmp);
    if (pair !== null) {
      takeCards(state, [pair.cards[0]]);
      emit(state, 'P5-tractor', pool, need, [pair.cards[0]]);
      remaining -= 1;
    }
  }
  return remaining;
}

// ---- Trump tiers ----

function belowAce(c: Card, ctx: TrumpDeclaration): boolean {
  return getEffectiveRank(c, ctx) < aceEff(ctx);
}

/** P6 order: point 10>K>5, single before pair at the same rank, then eff/suit. */
function p6Compare(ctx: TrumpDeclaration): (a: Unit, b: Unit) => number {
  return (a, b) => {
    const d = pointOrder(a.card) - pointOrder(b.card);
    if (d !== 0) return d;
    const k = (a.kind === 'single' ? 0 : 1) - (b.kind === 'single' ? 0 : 1);
    if (k !== 0) return k;
    const e = getEffectiveRank(a.card, ctx) - getEffectiveRank(b.card, ctx);
    if (e !== 0) return e;
    return suitIdxOf(a.card) - suitIdxOf(b.card);
  };
}

function trumpPlan(state: State, pool: readonly Card[], need: number): number {
  const ctx = state.ctx;
  const units = unitsForState(pool, ctx, state);
  let remaining = need;

  // P6: non-level point cards, tractor pairs excluded.
  const p6 = units.filter(u =>
    isPointRank(u.card.rank) && u.card.rank !== ctx.level && !u.inTractor);
  const p6Cmp = p6Compare(ctx);
  const p6Res = consumeWhole(state, p6, remaining, p6Cmp);
  for (const u of p6Res.picked) {
    emit(state, `P6-${u.card.rank === Rank.Ten ? '10' : u.card.rank === Rank.King ? 'K' : '5'}`,
      pool, need, u.cards);
    emit(state, u.kind === 'single' ? 'P6-single' : 'P6-pair', pool, need, u.cards);
  }
  remaining = p6Res.remaining;
  if (remaining === 0) return 0;

  // P7: below-A non-level non-point singles.
  const p7 = units.filter(u =>
    u.kind === 'single' && !isPointRank(u.card.rank) && u.card.rank !== ctx.level
    && belowAce(u.card, ctx));
  const p7Res = consumeWhole(state, p7, remaining, rankAsc(ctx));
  for (const u of p7Res.picked) emit(state, 'P7-single', pool, need, u.cards);
  remaining = p7Res.remaining;
  if (remaining === 0) return 0;

  // P8: below-A non-level non-point non-tractor pairs.
  const p8 = units.filter(u =>
    u.kind === 'pair' && !isPointRank(u.card.rank) && u.card.rank !== ctx.level
    && !u.inTractor && belowAce(u.card, ctx));
  const p8Res = consumeWhole(state, p8, remaining, rankAsc(ctx));
  for (const u of p8Res.picked) emit(state, 'P8-pair', pool, need, u.cards);
  remaining = p8Res.remaining;
  if (remaining === 0) return 0;

  // P9: below-A tractors (whole tractor segments).
  const tractors = detectTractors(pool.filter(c => !state.used.has(c.id)), ctx)
    .filter(t => t.every(c => belowAce(c, ctx)))
    .sort((a, b) => {
      const pa = pointsOf(a);
      const pb = pointsOf(b);
      if (pb !== pa) return pb - pa;
      return Math.min(...a.map(c => getEffectiveRank(c, ctx)))
        - Math.min(...b.map(c => getEffectiveRank(c, ctx)));
    });
  const p9: Unit[] = [];
  for (const t of tractors) {
    const cards = t.filter(c => !state.used.has(c.id));
    for (let i = 0; i + 1 < cards.length; i += 2) {
      p9.push({ kind: 'pair', cards: [cards[i], cards[i + 1]], card: cards[i], inTractor: true });
    }
    if (p9.reduce((s, u) => s + u.cards.length, 0) >= remaining) break;
  }
  const p9Res = consumeWhole(state, p9, remaining, (a, b) => {
    const e = getEffectiveRank(a.card, ctx) - getEffectiveRank(b.card, ctx);
    return e !== 0 ? e : suitIdxOf(a.card) - suitIdxOf(b.card);
  });
  for (const u of p9Res.picked) emit(state, 'P9-tractor', pool, need, u.cards);
  remaining = p9Res.remaining;
  if (remaining === 0) return 0;

  // P10: level-point singles.
  const p10 = units.filter(u =>
    u.kind === 'single' && u.card.rank === ctx.level && isPointRank(u.card.rank));
  const p10Res = consumeWhole(state, p10, remaining, rankAsc(ctx));
  for (const u of p10Res.picked) emit(state, 'P10-level-point-single', pool, need, u.cards);
  remaining = p10Res.remaining;
  if (remaining === 0) return 0;

  // P11: everything else (A, jokers, level non-point, level pairs, A tractors).
  const rest = units.filter(u => u.cards.every(c => !state.used.has(c.id)));
  const restRes = consumeWhole(state, rest, remaining, (a, b) => {
    const ca = addCategory(a, ctx);
    const cb = addCategory(b, ctx);
    if (ca !== cb) return ca - cb;
    const e = getEffectiveRank(a.card, ctx) - getEffectiveRank(b.card, ctx);
    return e !== 0 ? e : suitIdxOf(a.card) - suitIdxOf(b.card);
  });
  for (const u of restRes.picked) emit(state, 'P11-other', pool, need, u.cards);
  remaining = restRes.remaining;
  if (remaining === 0) return 0;

  // Final fallback: break the highest-priority remaining pair.
  const leftovers = availableUnits(units, state)
    .filter(u => u.cards.length === 2)
    .sort((a, b) => {
      const ca = addCategory(a, ctx);
      const cb = addCategory(b, ctx);
      if (ca !== cb) return ca - cb;
      return getEffectiveRank(a.card, ctx) - getEffectiveRank(b.card, ctx);
    });
  if (leftovers.length > 0) {
    const u = leftovers[0];
    const cards = u.cards.slice(0, remaining);
    takeCards(state, cards);
    emit(state, 'P11-other', pool, need, cards);
    remaining -= cards.length;
  }
  return remaining;
}

// ---- Full add-points planner (3 buckets, add rules inside each) ----

/**
 * Macro buckets: 1 = 10/K, 2 = 5, 3 = non-point / other trump.
 * Level cards of a point rank (e.g. level 5/10/K) are treated like other
 * trump: they are routed to bucket 3 instead of being hoisted into a point
 * bucket.
 */
function pointBucketOf(c: Card, ctx: TrumpDeclaration): 1 | 2 | 3 {
  if (c.rank === ctx.level && isPointRank(c.rank)) return 3;
  if (c.rank === Rank.Ten || c.rank === Rank.King) return 1;
  if (c.rank === Rank.Five) return 2;
  return 3;
}

/** Sub-tier inside the 10/K or 5 bucket (level point cards go to bucket 3). */
function pointSubtier(u: Unit, ctx: TrumpDeclaration): number {
  if (!isTrump(u.card, ctx)) return u.inTractor ? 2 : 1;
  return u.inTractor ? 4 : 3; // 3 主牌非级非拖, 4 主牌非级拖拉机
}

function pointTractorCompare(ctx: TrumpDeclaration): (a: Unit, b: Unit) => number {
  return (a, b) => {
    const p = pointOrder(a.card) - pointOrder(b.card);
    if (p !== 0) return p;
    const e = getEffectiveRank(a.card, ctx) - getEffectiveRank(b.card, ctx);
    if (e !== 0) return e;
    const s = suitIdxOf(a.card) - suitIdxOf(b.card);
    if (s !== 0) return s;
    return a.kind === b.kind ? 0 : a.kind === 'single' ? -1 : 1;
  };
}

/**
 * Fill `need` from one tier. If the tier has at most `need` cards, take all
 * (priority order) and return the leftover need; otherwise fill exactly
 * `need` from this tier (exact cover when requested, else whole units then
 * break the best remaining pair).
 */
function selectFromTier(
  units: readonly Unit[], need: number,
  cmp: (a: Unit, b: Unit) => number, exact: boolean,
): { cards: Card[]; remaining: number } {
  if (need <= 0 || units.length === 0) return { cards: [], remaining: need };
  const total = totalCards(units);
  const sorted = units.slice().sort(cmp);
  if (total <= need) {
    return { cards: sorted.flatMap(u => u.cards), remaining: need - total };
  }
  if (exact) {
    const cover = exactCover(units, need, cmp);
    if (cover !== null) return { cards: cover.flatMap(u => u.cards), remaining: 0 };
  }
  let left = need;
  const picked: Card[] = [];
  const skippedPairs: Unit[] = [];
  for (const u of sorted) {
    if (left === 0) break;
    if (u.cards.length <= left) {
      picked.push(...u.cards);
      left -= u.cards.length;
    } else if (u.cards.length === 2) {
      skippedPairs.push(u);
    }
  }
  for (const u of skippedPairs) {
    if (left === 0) break;
    const take = Math.min(left, u.cards.length);
    picked.push(...u.cards.slice(0, take));
    left -= take;
  }
  return { cards: picked, remaining: left };
}

/** Point bucket (10/K or 5): process add sub-tiers until `need` is filled. */
function selectPointBucket(
  cards: readonly Card[], need: number, ctx: TrumpDeclaration,
  hand: readonly Card[], tractorIds: ReadonlySet<string>, bucket: 1 | 2,
): Card[] {
  const units = unitize([...cards]);
  for (const u of units) {
    if (u.kind === 'pair') u.inTractor = tractorIds.has(u.cards[0].id);
  }
  const byTier = new Map<number, Unit[]>();
  for (const u of units) {
    const tier = pointSubtier(u, ctx);
    const list = byTier.get(tier);
    if (list) list.push(u); else byTier.set(tier, [u]);
  }
  let left = need;
  const picked: Card[] = [];
  for (let tier = 1; tier <= 4 && left > 0; tier++) {
    const tierUnits = byTier.get(tier);
    if (!tierUnits || tierUnits.length === 0) continue;
    const cmp = tier === 1
      ? (bucket === 1 ? p1Compare(hand, ctx) : p2Compare(hand, ctx))
      : tier === 3
        ? p6Compare(ctx)
        : pointTractorCompare(ctx);
    const res = selectFromTier(tierUnits, left, cmp, tier === 1);
    picked.push(...res.cards);
    left = res.remaining;
  }
  return picked;
}

/** Non-point bucket: run the existing add planner on the bucket with full-hand structure. */
function selectNonPointFull(
  cards: readonly Card[], need: number, ctx: AIContext, hand: readonly Card[],
  mode: AddPlanMode, padMode: boolean, tractorIds: ReadonlySet<string>,
): Card[] {
  if (need <= 0) return [];
  const state: State = {
    ctx, hand, mode, padMode, tags: [], used: new Set<string>(), tractorIds,
  };
  const nonTrump = cards.filter(c => !isTrump(c, ctx));
  const trump = cards.filter(c => isTrump(c, ctx));
  const needOff = Math.min(need, nonTrump.length);
  const offRemaining = needOff > 0 ? offSuitPlan(state, nonTrump, needOff) : 0;
  let remaining = need - needOff + offRemaining;
  if (remaining > 0) remaining = trumpPlan(state, trump, remaining);
  const out = cards.filter(c => state.used.has(c.id));
  if (out.length < need) {
    for (const c of cards) {
      if (out.length >= need) break;
      if (!state.used.has(c.id)) { out.push(c); state.used.add(c.id); }
    }
  }
  return out.slice(0, need);
}

/**
 * Full add-points selection: 10/K, then 5, then non-point/other-trump (level
 * point cards are deferred to the last bucket). Each bucket uses the add
 * rules restricted to that bucket; a bucket with fewer cards than the
 * remaining need is taken whole and the next bucket continues. Tractor
 * membership is always computed on the complete hand, not the bucket subset.
 */
export function planFullCards(
  pool: readonly Card[], need: number, ctxInput: AIContext | TrumpDeclaration,
  opts?: AddPlanOptions,
): Card[] {
  if (need <= 0) return [];
  const ctx = normalizeCtx(ctxInput);
  const hand = opts?.hand ?? pool;
  const mode = opts?.mode ?? (ctx.trumpSuit === null ? 'nt' : 'suited');
  const padMode = opts?.padMode ?? false;
  const tractorIds = new Set(detectTractors([...hand], ctx).flat().map(c => c.id));
  const buckets: Card[][] = [[], [], []];
  for (const c of pool) buckets[pointBucketOf(c, ctx) - 1].push(c);
  let remaining = need;
  const picked: Card[] = [];
  for (const cards of buckets) {
    if (remaining <= 0) break;
    if (cards.length === 0) continue;
    const bucket = pointBucketOf(cards[0], ctx);
    const take = Math.min(remaining, cards.length);
    if (bucket === 3) {
      picked.push(...selectNonPointFull(cards, take, ctx, hand, mode, padMode, tractorIds));
    } else {
      picked.push(...selectPointBucket(cards, take, ctx, hand, tractorIds, bucket));
    }
    remaining -= take;
  }
  if (remaining > 0) {
    // Safety net: never return fewer cards than requested.
    for (const c of pool) {
      if (remaining <= 0) break;
      if (!picked.includes(c)) { picked.push(c); remaining--; }
    }
  }
  return picked;
}

/** Full-mode cross-unit order (used by `sortDiscards('full')`). */
export function compareFullPriority(
  a: Unit, b: Unit, ctx: TrumpDeclaration, hand: readonly Card[],
): number {
  const ba = pointBucketOf(a.card, ctx);
  const bb = pointBucketOf(b.card, ctx);
  if (ba !== bb) return ba - bb;
  if (ba === 3) {
    const ca = addCategory(a, ctx);
    const cb = addCategory(b, ctx);
    if (ca !== cb) return ca - cb;
  } else {
    const ta = pointSubtier(a, ctx);
    const tb = pointSubtier(b, ctx);
    if (ta !== tb) return ta - tb;
    const cmp = ta === 1
      ? (ba === 1 ? p1Compare(hand, ctx) : p2Compare(hand, ctx))
      : ta === 3
        ? p6Compare(ctx)
        : pointTractorCompare(ctx);
    const d = cmp(a, b);
    if (d !== 0) return d;
  }
  const e = getEffectiveRank(a.card, ctx) - getEffectiveRank(b.card, ctx);
  if (e !== 0) return e;
  const s = suitIdxOf(a.card) - suitIdxOf(b.card);
  if (s !== 0) return s;
  return a.kind === b.kind ? 0 : a.kind === 'single' ? -1 : 1;
}

// ---- Public API ----

function normalizeCtx(ctx: AIContext | TrumpDeclaration): AIContext {
  return 'myIndex' in ctx ? ctx : minimalContext(ctx);
}

function makeState(
  ctx: AIContext | TrumpDeclaration, opts: AddPlanOptions | undefined, pool: readonly Card[],
): State {
  const full = normalizeCtx(ctx);
  return {
    ctx: full,
    hand: opts?.hand ?? pool,
    mode: opts?.mode ?? (full.trumpSuit === null ? 'nt' : 'suited'),
    padMode: opts?.padMode ?? false,
    tags: [],
    used: new Set<string>(),
  };
}

export function planAddCardsDetailed(
  pool: readonly Card[], need: number, ctx: AIContext | TrumpDeclaration, opts?: AddPlanOptions,
): AddPlanResult {
  if (need <= 0) return { cards: [], tags: [] };
  const state = makeState(ctx, opts, pool);
  const nonTrump = pool.filter(c => !isTrump(c, ctx));
  const trump = pool.filter(c => isTrump(c, ctx));
  const needOff = Math.min(need, nonTrump.length);
  const offRemaining = needOff > 0 ? offSuitPlan(state, nonTrump, needOff) : 0;
  let remaining = need - needOff + offRemaining;
  if (remaining > 0) {
    remaining = trumpPlan(state, trump, remaining);
  }
  const cards: Card[] = [];
  for (const c of pool) if (state.used.has(c.id)) cards.push(c);
  // Safety net: every caller guarantees enough cards, but an unhandled tier
  // gap must never return fewer than `need` (that would be an illegal play).
  if (cards.length < need) {
    for (const c of pool) {
      if (cards.length >= need) break;
      if (!state.used.has(c.id)) { cards.push(c); state.used.add(c.id); }
    }
  }
  // Preserve a deterministic order close to the old sorter: point first.
  cards.sort((a, b) => {
    const ca = addCategory({ kind: 'single', cards: [a], card: a }, ctx);
    const cb = addCategory({ kind: 'single', cards: [b], card: b }, ctx);
    if (ca !== cb) return ca - cb;
    const e = getEffectiveRank(a, ctx) - getEffectiveRank(b, ctx);
    return e !== 0 ? e : suitIdxOf(a) - suitIdxOf(b);
  });
  return { cards: cards.slice(0, need), tags: state.tags };
}

export function planAddCards(
  pool: readonly Card[], need: number, ctx: AIContext | TrumpDeclaration, opts?: AddPlanOptions,
): Card[] {
  return planAddCardsDetailed(pool, need, ctx, opts).cards;
}

export function planAddOffSuit(
  pool: readonly Card[], need: number, ctx: AIContext | TrumpDeclaration,
  opts: AddPlanOptions & { mode: AddPlanMode },
): Card[] {
  if (need <= 0) return [];
  const state = makeState(ctx, opts, pool);
  offSuitPlan(state, pool, need);
  return pool.filter(c => state.used.has(c.id)).slice(0, need);
}

export function planAddTrump(
  pool: readonly Card[], need: number, ctx: AIContext | TrumpDeclaration,
): Card[] {
  if (need <= 0) return [];
  const full = normalizeCtx(ctx);
  const state: State = {
    ctx: full, hand: pool, mode: 'suited', padMode: false, tags: [], used: new Set<string>(),
  };
  trumpPlan(state, pool, need);
  return pool.filter(c => state.used.has(c.id)).slice(0, need);
}

// ---- Analysis helper: candidate pool grouped by priority ----

export interface AddPoolGroup {
  /** Priority label (P1–P11, NT-*, or 同花色对子·…). */
  label: string;
  cards: Card[];
}

export interface DescribeAddPoolOptions {
  mode?: AddPlanMode;
  padMode?: boolean;
  /** Full hand for suit counts / NT controls; defaults to `pool`. */
  hand?: readonly Card[];
  /** Trace tag; `in-suit-*` tags use the in-suit grouping instead of P1–P11. */
  tag?: AddPlanTag;
}

const NT_POOL_ORDER = [
  'NT-noncontrol-nonlong-low',
  'NT-noncontrol-long-low',
  'NT-noncontrol-nonlong-high',
  'NT-noncontrol-long-high',
  'NT-control',
] as const;

function groupUnits(
  label: string, units: readonly Unit[], cmp: (a: Unit, b: Unit) => number,
): AddPoolGroup | null {
  if (units.length === 0) return null;
  return { label, cards: units.slice().sort(cmp).flatMap(u => u.cards) };
}

/** Human-readable candidate pool grouped by the add-priority tiers. Analysis
 *  only: production selection is `planAddCards`/`planAddTrump`. */
export function describeAddPool(
  pool: readonly Card[], ctxInput: AIContext | TrumpDeclaration,
  opts?: DescribeAddPoolOptions,
): AddPoolGroup[] {
  const ctx = normalizeCtx(ctxInput);
  const hand = opts?.hand ?? pool;
  const mode = opts?.mode ?? (ctx.trumpSuit === null ? 'nt' : 'suited');
  const padMode = opts?.padMode ?? false;
  const useNt = mode === 'nt' || padMode;
  const tag = opts?.tag ?? '';
  const groups: AddPoolGroup[] = [];
  const push = (g: AddPoolGroup | null): void => { if (g) groups.push(g); };

  if (tag.startsWith('in-suit-')) {
    const units = unitize([...pool], ctx);
    if (tag.startsWith('in-suit-pair-')) {
      const cmp = (a: Unit, b: Unit): number => {
        const d = pointOrder(a.card) - pointOrder(b.card);
        if (d !== 0) return d;
        const e = getEffectiveRank(a.card, ctx) - getEffectiveRank(b.card, ctx);
        return e !== 0 ? e : suitIdxOf(a.card) - suitIdxOf(b.card);
      };
      push(groupUnits('同花色对子·10', units.filter(u => u.card.rank === Rank.Ten), cmp));
      push(groupUnits('同花色对子·K', units.filter(u => u.card.rank === Rank.King), cmp));
      push(groupUnits('同花色对子·5', units.filter(u => u.card.rank === Rank.Five), cmp));
      push(groupUnits('同花色对子·非分',
        units.filter(u => !isPointRank(u.card.rank)), cmp));
    } else {
      push(groupUnits('同花色拖拉机', units, rankAsc(ctx)));
    }
    return groups;
  }

  const off = pool.filter(c => !isTrump(c, ctx));
  const trump = pool.filter(c => isTrump(c, ctx));

  if (off.length > 0) {
    const units = unitize(off, ctx);
    const p1 = units.filter(u =>
      (u.card.rank === Rank.Ten || u.card.rank === Rank.King) && !u.inTractor);
    const p2 = units.filter(u => u.card.rank === Rank.Five && !u.inTractor);
    const used = new Set<Unit>([...p1, ...p2]);
    const rest = units.filter(u => !used.has(u));
    push(groupUnits('P1 副牌 10/K（非拖对/单）', p1, p1Compare(hand, ctx)));
    push(groupUnits('P2 副牌 5（非拖对/单）', p2, p2Compare(hand, ctx)));

    if (useNt) {
      const k = ntKeys(hand, ctx);
      const byTag = new Map<string, Unit[]>();
      for (const u of rest) {
        if (u.inTractor) continue;
        const t = ntTag(u.card, k);
        const list = byTag.get(t);
        if (list) list.push(u); else byTag.set(t, [u]);
      }
      for (const t of NT_POOL_ORDER) push(groupUnits(t, byTag.get(t) ?? [], ntCompare(k)));
      push(groupUnits('P5 副牌拖拉机', rest.filter(u => u.inTractor), p5Compare(ctx)));
    } else {
      const p3 = rest.filter(u =>
        u.cards.length === 1 && !isPointRank(u.card.rank) && !u.inTractor);
      const p4 = rest.filter(u =>
        u.cards.length === 2 && !isPointRank(u.card.rank) && !u.inTractor);
      push(groupUnits('P3 非分单张', p3, suitedSingleCompare(rest, hand, ctx)));
      push(groupUnits('P4 非分对（非拖）', p4, rankAsc(ctx)));
      push(groupUnits('P5 副牌拖拉机', rest.filter(u => u.inTractor), p5Compare(ctx)));
    }
    const shown = new Set(groups.flatMap(g => g.cards.map(c => c.id)));
    const leftover = off.filter(c => !shown.has(c.id));
    if (leftover.length > 0) push({ label: 'P5 副牌其他', cards: leftover });
  }

  if (trump.length > 0) {
    const units = unitize(trump, ctx);
    const aceTractor = new Set<string>();
    for (const t of detectTractors(trump, ctx)) {
      if (t.some(c => getEffectiveRank(c, ctx) >= aceEff(ctx))) {
        for (const c of t) aceTractor.add(c.id);
      }
    }
    const p6 = units.filter(u =>
      isPointRank(u.card.rank) && u.card.rank !== ctx.level && !u.inTractor);
    const p7 = units.filter(u =>
      u.cards.length === 1 && !isPointRank(u.card.rank)
      && u.card.rank !== ctx.level && belowAce(u.card, ctx));
    const p8 = units.filter(u =>
      u.cards.length === 2 && !isPointRank(u.card.rank)
      && u.card.rank !== ctx.level && !u.inTractor && belowAce(u.card, ctx));
    const p9 = units.filter(u =>
      u.inTractor && u.cards.every(c => !aceTractor.has(c.id)) && belowAce(u.card, ctx));
    const p10 = units.filter(u =>
      u.cards.length === 1 && u.card.rank === ctx.level && isPointRank(u.card.rank));
    const assigned = new Set<Unit>([...p6, ...p7, ...p8, ...p9, ...p10]);
    const p11 = units.filter(u => !assigned.has(u));
    const p11Cmp = (a: Unit, b: Unit): number => {
      const ca = addCategory(a, ctx);
      const cb = addCategory(b, ctx);
      if (ca !== cb) return ca - cb;
      const e = getEffectiveRank(a.card, ctx) - getEffectiveRank(b.card, ctx);
      return e !== 0 ? e : suitIdxOf(a.card) - suitIdxOf(b.card);
    };
    push(groupUnits('P6 主牌 10/K/5（非常主，非拖）', p6, p6Compare(ctx)));
    push(groupUnits('P7 主牌 A 以下非分单', p7, rankAsc(ctx)));
    push(groupUnits('P8 主牌 A 以下非分对（非拖）', p8, rankAsc(ctx)));
    push(groupUnits('P9 主牌 A 以下拖拉机', p9, rankAsc(ctx)));
    push(groupUnits('P10 常主分单', p10, rankAsc(ctx)));
    push(groupUnits('P11 其他主牌', p11, p11Cmp));
  }
  return groups;
}

// ---- In-suit pair / tractor (add, non-beat) ----

function rankTag(c: Card): string {
  return c.rank === Rank.Ten ? '10' : c.rank === Rank.King ? 'K' : c.rank === Rank.Five ? '5' : 'nonpoint';
}

/** Add-mode pair slot: point pair 10>K>5, then smallest non-point pair.
 *  `avoidBeating` (third seat) first drops pairs that would beat the teammate. */
export function pickAddInSuitPair(
  pairs: readonly Card[][], ctx: AIContext, leadCards: Card[],
  opts?: { avoidBeating?: boolean },
): Card[] {
  if (pairs.length === 0) return [];
  let candidates = pairs;
  if (opts?.avoidBeating && ctx.bestSoFar) {
    const safe = pairs.filter(p => !canBeat(p, ctx.bestSoFar, leadCards, ctx));
    if (safe.length > 0) candidates = safe;
  }
  const points = candidates.filter(p => isPointRank(p[0].rank));
  const pool = points.length > 0 ? points : candidates;
  const chosen = pool.slice().sort((a, b) => {
    if (isPointRank(a[0].rank) && isPointRank(b[0].rank)) {
      const d = pointOrder(a[0]) - pointOrder(b[0]);
      if (d !== 0) return d;
    }
    const e = getEffectiveRank(a[0], ctx) - getEffectiveRank(b[0], ctx);
    if (e !== 0) return e;
    return suitIdxOf(a[0]) - suitIdxOf(b[0]);
  })[0];
  emit({
    ctx, hand: pairs.flat(), mode: 'suited', padMode: false, tags: [], used: new Set(),
  }, `in-suit-pair-${rankTag(chosen[0])}`, pairs.flat(), 2, chosen);
  return chosen;
}

/**
 * Add-mode tractor slot: the required pair count is fixed by the lead.
 * Enumerate every contiguous segment of `reqPairs` pairs, take the most
 * points, tie-break by the smallest segment.
 */
export function pickAddTractor(
  candidates: readonly Card[][], reqPairs: number, ctx: AIContext,
): Card[] | null {
  interface Seg { cards: Card[]; points: number; low: number; high: number; suit: number; }
  const segs: Seg[] = [];
  for (const t of candidates) {
    const pairs: Card[][] = [];
    for (let i = 0; i + 1 < t.length; i += 2) pairs.push([t[i], t[i + 1]]);
    for (let s = 0; s + reqPairs <= pairs.length; s++) {
      const cards = pairs.slice(s, s + reqPairs).flat();
      if (cards.length !== reqPairs * 2) continue;
      segs.push({
        cards,
        points: pointsOf(cards),
        low: Math.min(...cards.map(c => getEffectiveRank(c, ctx))),
        high: Math.max(...cards.map(c => getEffectiveRank(c, ctx))),
        suit: suitIdxOf(cards[0]),
      });
    }
  }
  if (segs.length === 0) return null;
  segs.sort((a, b) => (b.points - a.points) || (a.low - b.low) || (a.high - b.high) || (a.suit - b.suit));
  const chosen = segs[0];
  const tie = segs.length > 1 && segs[1].points === chosen.points;
  emit({
    ctx, hand: candidates.flat(), mode: 'suited', padMode: false, tags: [], used: new Set(),
  }, tie ? 'in-suit-tractor-tie-smallest' : 'in-suit-tractor-most-points',
  candidates.flat(), reqPairs * 2, chosen.cards);
  return chosen.cards;
}
