/**
 * Shared AI strategy helpers — tactical utilities used by both trump-follow
 * and off-suit-follow modules for pattern evaluation, point management,
 * and card selection.
 */
import type { Card, ComboClass } from '../types.js';
import { Rank, cardPointsFromRank, isPointRank } from '../types.js';
import { isTrump, getEffectiveRank, playOf } from '../model.js';
import { findAllPairs, detectTractors, classify } from '../pattern/index.js';
import { extractComponents, matchPattern } from '../comparing/index.js';
import type { AIContext } from './types.js';
import { isBigOffSuitCard, pairSortAsc, isTeammateWinning } from './utils.js';
import { detectTeammateSafeLead } from './flush-detector.js';
import { canPlayerTrumpThrow } from './nt-tracking.js';
import {
  visibleTrickPoints, selectFillers, selectAddOrFullFillers, secondShouldAvoid,
  shouldBreakPairForPoints, pickDiscards, type DiscardMode,
} from './position-policy.js';
import { pickAddTractor } from './add-planner.js';
import { pointOrder } from './add-score.js';
import { selectAvoid } from './avoid-ladder.js';
import { annotateReason } from './reason.js';
import { isThirdPairAddLead } from './third-pair-add.js';

// ---- Sorting helpers ----

/** Sort pairs for killing/following: non-tractor first (avoid breaking tractors),
 *  then non-point first, then smallest effective rank. */
export function pairKillSort(pairs: Card[][], cards: Card[], ctx: AIContext): void {
  const tractors = detectTractors(cards, ctx);
  const tractorIds = new Set(tractors.flat().map(c => c.id));
  pairs.sort((a, b) => {
    const aTr = tractorIds.has(a[0].id) ? 100 : 0;
    const bTr = tractorIds.has(b[0].id) ? 100 : 0;
    if (aTr !== bTr) return aTr - bTr;
    const aPts = isPointRank(a[0].rank) ? 100 : 0;
    const bPts = isPointRank(b[0].rank) ? 100 : 0;
    if (aPts !== bPts) return aPts - bPts;
    return getEffectiveRank(a[0], ctx) - getEffectiveRank(b[0], ctx);
  });
}

// ---- Tractor-splitting (follow side) ----

export interface TractorChain {
  /** Pairs sorted by effective rank ascending. */
  pairs: Card[][];
}

export interface PairStructure {
  /** Pairs that are not part of any tractor. */
  standalone: Card[][];
  /** Maximal disjoint tractor chains (2+ pairs). */
  chains: TractorChain[];
  /** First card id of a pair → its chain and index in that chain. */
  chainIndex: Map<string, { chain: TractorChain; index: number }>;
}

/**
 * Split a same-suit card pool into standalone pairs and maximal tractor
 * chains. Used only on the follow side for off-suit cards (no cross-group
 * tractors): the input is a single side suit, so level cards are already
 * excluded by the caller.
 */
export function analyzePairStructure(cards: Card[], ctx: AIContext): PairStructure {
  const allPairs = findAllPairs(cards);
  const pairsByRank = new Map<string, Card[][]>();
  for (const pair of allPairs) {
    const key = `${String(pair[0].suit)}-${pair[0].rank}`;
    const group = pairsByRank.get(key);
    if (group) group.push(pair);
    else pairsByRank.set(key, [pair]);
  }

  const candidates = detectTractors(cards, ctx)
    .filter(t => t.length >= 4)
    .slice()
    .sort((a, b) => (b.length - a.length)
      || (Math.min(...a.map(c => getEffectiveRank(c, ctx)))
        - Math.min(...b.map(c => getEffectiveRank(c, ctx)))));

  const used = new Set<string>();
  const chains: TractorChain[] = [];
  const chainIndex = new Map<string, { chain: TractorChain; index: number }>();
  for (const tractor of candidates) {
    const keys = [...new Set(tractor.map(c => `${String(c.suit)}-${c.rank}`))];
    const picked: Card[][] = [];
    let ok = true;
    for (const key of keys) {
      const pair = (pairsByRank.get(key) ?? [])
        .find(p => !used.has(p[0].id) && !picked.includes(p));
      if (!pair) { ok = false; break; }
      picked.push(pair);
    }
    if (!ok || picked.length < 2) continue;
    picked.sort((a, b) => getEffectiveRank(a[0], ctx) - getEffectiveRank(b[0], ctx));
    const chain = { pairs: picked };
    chains.push(chain);
    picked.forEach((pair, index) => {
      used.add(pair[0].id);
      used.add(pair[1].id);
      chainIndex.set(pair[0].id, { chain, index });
    });
  }

  const standalone = allPairs.filter(p => !used.has(p[0].id));
  return { standalone, chains, chainIndex };
}

export type PairSplitMode = 'add' | 'avoid' | 'open' | 'full';

function splitPointOrder(rank: number): number {
  if (rank === Rank.Ten) return 0;
  if (rank === Rank.King) return 1;
  if (rank === Rank.Five) return 2;
  return 3;
}

function minPairByRank(pairs: Card[][], ctx: AIContext): Card[] {
  return pairs.reduce((best, pair) =>
    getEffectiveRank(pair[0], ctx) < getEffectiveRank(best[0], ctx) ? pair : best);
}

function pickPointPair(pairs: Card[][], ctx: AIContext): Card[] {
  return pairs.slice().sort((a, b) => {
    const ap = splitPointOrder(a[0].rank);
    const bp = splitPointOrder(b[0].rank);
    if (ap !== bp) return ap - bp;
    return getEffectiveRank(a[0], ctx) - getEffectiveRank(b[0], ctx);
  })[0];
}

/**
 * Pick one pair from a pool that must be taken out of a tractor.
 *
 * `candidates` may be restricted by the caller (e.g. only pairs that can
 * beat the current best); `cards` is the remaining lead-suit pool used to
 * recover chain structure. Returns null when no candidate belongs to a
 * tractor (the caller falls back to its normal pair order).
 *
 * Follow-side point order is 10 > K > 5 (opposite of the lead side).
 * Structure priority: longer tractors first; when no point edge is present,
 * prefer the shortest long tractor, then its smallest edge. Two-pair
 * tractors are split only when no longer tractor can supply the pair.
 */
export function pickTractorSplitPair(
  candidates: Card[][],
  cards: Card[],
  ctx: AIContext,
  mode: PairSplitMode,
): Card[] | null {
  if (candidates.length === 0) return null;
  const structure = analyzePairStructure(cards, ctx);
  const candidateIds = new Set(candidates.map(p => p[0].id));
  const tractorPairs = candidates.filter(p => structure.chainIndex.has(p[0].id));
  if (tractorPairs.length === 0) return null;

  const chainInfo = structure.chains.map(chain => {
    const edges = chain.pairs.length >= 2
      ? [chain.pairs[0], chain.pairs[chain.pairs.length - 1]]
        .filter(p => candidateIds.has(p[0].id))
      : [];
    const available = chain.pairs.filter(p => candidateIds.has(p[0].id));
    return { length: chain.pairs.length, edges, available };
  });
  const long = chainInfo.filter(c => c.length > 2);
  const short = chainInfo.filter(c => c.length === 2);
  const allEdges = [...long, ...short].flatMap(c => c.edges);

  if (mode === 'full') {
    // Full add-points: ignore structure, take the point pair by 10 > K > 5.
    const points = tractorPairs.filter(p => isPointRank(p[0].rank));
    if (points.length > 0) return pickPointPair(points, ctx);
    return pickTractorSplitPair(candidates, cards, ctx, 'add');
  }

  if (mode === 'add') {
    const longEdges = long.flatMap(c => c.edges);
    const pointLongEdges = longEdges.filter(p => isPointRank(p[0].rank));
    if (pointLongEdges.length > 0) return pickPointPair(pointLongEdges, ctx);
    const longWithEdges = long.filter(c => c.edges.length > 0);
    if (longWithEdges.length > 0) {
      const minLen = Math.min(...longWithEdges.map(c => c.length));
      const pool = longWithEdges.filter(c => c.length === minLen).flatMap(c => c.edges);
      return minPairByRank(pool, ctx);
    }
    const shortEdges = short.flatMap(c => c.edges);
    if (shortEdges.length > 0) {
      const points = shortEdges.filter(p => isPointRank(p[0].rank));
      if (points.length > 0) return pickPointPair(points, ctx);
      const nonPoints = shortEdges.filter(p => !isPointRank(p[0].rank));
      return minPairByRank(nonPoints.length > 0 ? nonPoints : shortEdges, ctx);
    }
    return minPairByRank(tractorPairs, ctx);
  }

  if (mode === 'avoid') {
    const longEdges = long.flatMap(c => c.edges);
    const longNonPointEdges = longEdges.filter(p => !isPointRank(p[0].rank));
    if (longNonPointEdges.length > 0) {
      const minLen = Math.min(...long
        .filter(c => c.edges.some(p => !isPointRank(p[0].rank)))
        .map(c => c.length));
      const pool = long
        .filter(c => c.length === minLen)
        .flatMap(c => c.edges)
        .filter(p => !isPointRank(p[0].rank));
      return minPairByRank(pool, ctx);
    }
    const shortNonPoints = short
      .flatMap(c => c.edges)
      .filter(p => !isPointRank(p[0].rank));
    if (shortNonPoints.length > 0) return minPairByRank(shortNonPoints, ctx);
    // Only a single long tractor with point edges left: break its middle and
    // take the smallest non-point pair (e.g. KKJJ1010 with level Q → JJ).
    const longNonPoints = long
      .flatMap(c => c.available)
      .filter(p => !isPointRank(p[0].rank));
    if (longNonPoints.length > 0) return minPairByRank(longNonPoints, ctx);
    const nonPoints = tractorPairs.filter(p => !isPointRank(p[0].rank));
    return minPairByRank(nonPoints.length > 0 ? nonPoints : tractorPairs, ctx);
  }

  // open: second position with <=15 cards — points and non-points are equal.
  const longEdges = long.flatMap(c => c.edges);
  if (longEdges.length > 0) {
    const minLen = Math.min(...long.filter(c => c.edges.length > 0).map(c => c.length));
    const pool = long
      .filter(c => c.length === minLen)
      .flatMap(c => c.edges);
    return minPairByRank(pool, ctx);
  }
  if (allEdges.length > 0) return minPairByRank(allEdges, ctx);
  return minPairByRank(tractorPairs, ctx);
}

/**
 * Select `count` same-suit pair slots in unified avoid-ladder order.
 *
 * Standalone pairs are chosen first through `selectAvoid(..., { pairSlots: true })`
 * (whole pairs only, no off-suit whole-suit dump shortcut). When standalone pairs
 * are insufficient, the remaining slots fall back to the 2.4 tractor-splitting
 * structure rule (`pickTractorSplitPair(..., 'avoid')`).
 */
export function selectAvoidPairSlots(
  pairs: Card[][],
  count: number,
  ctx: AIContext,
  cards: Card[],
  visiblePoints = 0,
): Card[][] {
  if (count <= 0 || pairs.length === 0) return [];
  const remaining = pairs.slice();
  const chosen: Card[][] = [];
  const used = new Set<string>();
  const takePair = (pair: Card[]): void => {
    chosen.push(pair);
    pair.forEach(c => used.add(c.id));
    const idx = remaining.findIndex(p =>
      p[0].id === pair[0].id && p[1].id === pair[1].id);
    if (idx >= 0) remaining.splice(idx, 1);
  };
  const pickStandaloneWithLadder = (pool: Card[][], slots: number): void => {
    if (slots <= 0 || pool.length === 0) return;
    const flat = pool.flat();
    const picked = selectAvoid(flat, slots * 2, ctx, {
      visiblePoints,
      wholeUnitsOnly: true,
      pairSlots: true,
    });
    const pairByCard = new Map<string, Card[]>();
    for (const p of pool) {
      for (const c of p) pairByCard.set(c.id, p);
    }
    const added = new Set<Card[]>();
    for (const c of picked) {
      if (chosen.length >= count) break;
      const pair = pairByCard.get(c.id);
      if (!pair || added.has(pair)) continue;
      if (!pair.every(x => picked.some(y => y.id === x.id))) continue;
      added.add(pair);
      takePair(pair);
    }
  };

  const structure = analyzePairStructure(cards, ctx);
  const standalone = remaining.filter(p => !structure.chainIndex.has(p[0].id));
  pickStandaloneWithLadder(standalone, Math.min(count, standalone.length));

  while (chosen.length < count && remaining.length > 0) {
    const cardsLeft = cards.filter(c => !used.has(c.id));
    const structureLeft = analyzePairStructure(cardsLeft, ctx);
    const standaloneLeft = remaining.filter(p => !structureLeft.chainIndex.has(p[0].id));
    const before = chosen.length;
    pickStandaloneWithLadder(standaloneLeft, 1);
    if (chosen.length > before) continue;
    const split = pickTractorSplitPair(remaining, cardsLeft, ctx, 'avoid');
    if (split) {
      takePair(split);
    } else {
      takePair(remaining[0]);
    }
  }
  return chosen;
}

// ---- Discard / Pad helpers ----

export function discardNonTrump(
  hand: Card[],
  leadLen: number,
  ctx: AIContext,
  position: string,
  tmWin: boolean,
  leadCombo?: ComboClass,
  forceAvoid = false,
): { cards: Card[]; reason: string } {
  const combo = leadCombo || { type: 'single' as const, cards: [], length: leadLen, pairCount: 0, tractors: [], hasTractor: false };
  // 垫牌类别：第二家按手牌数避分；第三/四家队友大加分，否则避分
  const p1Active = isThirdPairAddLead(tmWin, position, combo)
    && hand.some(c => isPointRank(c.rank));
  const legacyAdd = tmWin && canAddPointsWithProvenUnbeatable(tmWin, position, combo, ctx);
  const addPt = legacyAdd || p1Active;
  const visiblePoints = visibleTrickPoints(ctx, combo.cards);
  let mode: DiscardMode;
  let cards: Card[];
  if (position === 'second') {
    mode = (secondShouldAvoidFollowing(hand, combo, ctx) || forceAvoid) ? 'avoid' : 'open';
    cards = selectFillers(hand, leadLen, ctx, mode, {
      allowBreakPair: shouldBreakPairForPoints(ctx, combo),
      visiblePoints,
    });
  } else if (addPt) {
    const picked = selectAddOrFullFillers(hand, leadLen, ctx, combo, { visiblePoints });
    mode = picked.mode;
    cards = picked.cards;
  } else {
    mode = 'avoid';
    cards = selectFillers(hand, leadLen, ctx, mode, {
      allowBreakPair: shouldBreakPairForPoints(ctx, combo),
      visiblePoints,
    });
  }
  // 第四家恒标注：不加分时（avoid）标注避分；第二/三家保持原样。
  // 本函数内 mode 仅来自上方分支（avoid/open/add/full），不产生 forbid。
  const intent = addPt ? 'add'
    : (position === 'fourth' && mode === 'avoid') ? 'avoid' : 'none';
  // 垫出的全是主牌（缺门不能毙、手牌全主）→ 垫主牌（与 finishTeammateWin 一致）
  const baseReason = cards.every(c => isTrump(c, ctx)) ? '垫主牌' : '垫牌';
  const reason = annotateReason(baseReason, cards, [], [],
    combo, leadLen, ctx, position, tmWin, false, intent);
  return { cards, reason };
}

export function padWithDiscards(
  hand: Card[],
  myTrump: Card[],
  leadLen: number,
  ctx: AIContext,
  tmWin: boolean,
  position: string,
  leadCombo: ComboClass,
  forceAvoid = false,
): { cards: Card[]; reason: string } {
  const nonTrump = hand.filter(c => !isTrump(c, ctx));
  const shouldAvoid = ((position === 'fourth' && !tmWin)
    || (position === 'second' && !tmWin && (isMaxPattern(leadCombo, ctx) || forceAvoid))
    || (position === 'third' && !tmWin)) && !attackerNearThreshold(ctx);
  const need = Math.max(0, leadLen - myTrump.length);
  // 队友大时按加分顺序送分；其余情况按第二家第 5 条 avoid 梯子整对消费，不拆对。
  // 加分时第二/三/四家统一走 add/full 候选比较（padMode：第三/四家加分垫牌用 NT 风格）。
  // “已证明不可盖”只增加第三家的加分判定，不收紧这里的既有加分：队友大仍按加分垫牌。
  const addPts = !shouldAvoid && tmWin;
  const visiblePoints = visibleTrickPoints(ctx, leadCombo.cards);
  const fillers = addPts
    ? selectAddOrFullFillers(nonTrump, need, ctx, leadCombo, {
        hand,
        padMode: true,
        visiblePoints,
        fixedCards: myTrump.slice(0, leadLen),
      }).cards
    : pickDiscards(nonTrump, need, ctx, 'avoid', {
      visiblePoints,
    });
  const cards = [...myTrump, ...fillers].slice(0, leadLen);
  const intent = shouldAvoid ? 'avoid' : (addPts ? 'add' : 'none');
  const reason = annotateReason('主牌不够，垫副牌', cards, myTrump, myTrump,
    leadCombo, leadLen, ctx, position, tmWin, false, intent);
  return { cards, reason };
}

// ---- Point-adding strategy ----

/**
 * 第三家出牌时已落在台面上的主牌张数（已完成各墩 + 本墩前两家的出牌）。
 * 第三家视角下完全可观测，也是「第四家还能不能毙」最直接的代理量。
 */
function playedTrumps(ctx: AIContext): number {
  const seen = [
    ...ctx.trickHistory.flatMap(t => t.plays.flatMap(p => p.cards)),
    ...ctx.trickPlays.flatMap(p => p.cards),
  ];
  return seen.filter(c => isTrump(c, ctx)).length;
}

/** Whether we should add points when teammate is winning.
 *  Fourth: always.
 *  Third: only if lead is max pattern — big card (A/K single or pair),
 *         has tractor, or is a throw. An off-suit throw can never be beaten
 *         in-suit, because the engine validates every throw lead and
 *         force-plays a downgraded sub-pattern when it would be beaten
 *         (game/index.ts), so a throw counts as max when it contains a top
 *         card and — in NT — otherwise too, unless the fourth seat is very
 *         likely to trump it (see the throw branch).
 *  分位置规格：甩副牌含顶张、或（无主下）第四家真毙率过半的形状 → 加分；甩主牌加分。 */
export function canAddPoints(tmWin: boolean, position: string, leadCombo: ComboClass, ctx: AIContext): boolean {
  if (!tmWin) return false;
  // 第四家出完即结算：队友已大时本墩必归我队，加进去的分不可能进闲家账。
  if (position === 'fourth') return true;
  if (position === 'third') {
    // 0a/0b 领出：上一墩已验对手该花色对子已绝（0b）或三家整门已绝（0a），
    // 花色内无法被盖；仍可能被毙，按规格接受该风险 → 加分
    // （不得盖过队友，见 avoidBeatingTeammate）。
    if (detectTeammateSafeLead(ctx, leadCombo) !== null) return true;
    const isTrumpLead = leadCombo.cards.every(c => isTrump(c, ctx));
    if (isTrumpLead) {
      if (leadCombo.hasTractor) return true; // 主拖拉机 → 加分（不要求 isTrumpMax）
      if (leadCombo.type === 'throw') return true; // 甩主牌 → 加分
      return isTrumpMax(leadCombo, ctx);
    }
    if (leadCombo.hasTractor) return true;
    if (leadCombo.type === 'throw') {
      // 甩副牌：含顶张 → 加分（含拖拉机已在 hasTractor 分支提前返回）
      if (leadCombo.cards.some(c => isBigOffSuitCard(c, ctx))) return true;
      // 唯一剩下的风险是「第四家缺门用主牌毙」。
      // 只有无主（有记牌器）时生效：有主局 ntState 为 null，行为完全不变（一律不加分）。
      if (ctx.ntState === null || ctx.myIndex < 0) return false;
      // 记牌器判**毙不了** → 放心加分（原有行为，不变）。
      if (!canPlayerTrumpThrow((ctx.myIndex + 1) % 4, leadCombo.cards, ctx.ntState, ctx)) return true;
      // 记牌器判**能毙**：不再因此不加分。加 K 分的 EV = K(1−2p)（本墩归我队 +K，
      // 被第四家毙 −K），p < 1/2 就该加——而 `canPlayerTrumpThrow` 是刻意保守的上界
      // （证不出凑不出就回 true），它说「能毙」只有约 48% 兑现（有实力率 53.0% → 30.6%，
      // 意愿率恒 86–93%），按它不加分会把该加的分大面积放过。
      // 真正该不加的只有真毙率过半的格：0对2张 / 0对3张 且 台面上主牌 ≤4 张
      // （实测 85.2% / 67.8%）；其余形状与阶段全部低于一半（0对4张 40.6%、1对3张 34.9%…）。
      return !(playedTrumps(ctx) <= 4 && leadCombo.pairCount === 0
        && (leadCombo.length === 2 || leadCombo.length === 3));
    }
    if (leadCombo.type === 'single' || leadCombo.type === 'pair') {
      return leadCombo.cards.every(c => isBigOffSuitCard(c, ctx));
    }
  }
  return false;
}

/**
 * 第三家加分判定：既有 `canAddPoints` 充分条件，或队友当前最大已证明全场不可盖。
 * “已证明不可盖”只增加第三家的充分条件，不收紧任何既有的加分/避分判定。
 */
export function canAddPointsWithProvenUnbeatable(
  tmWin: boolean, position: string, leadCombo: ComboClass, ctx: AIContext,
): boolean {
  if (canAddPoints(tmWin, position, leadCombo, ctx)) return true;
  if (position !== 'third' || !tmWin) return false;
  return bestIsUnbeatable(ctx, leadCombo);
}

/**
 * 毙副牌甩牌时，比较 key 是否落在含大王的那一子牌型上。
 *
 * 引擎 `getCompareKey`：领出含拖拉机 → 取跟牌中「不短于领出最长拖拉机」的拖拉机最大牌；
 * 否则领出含对 → 取独立对最大牌（没有独立对时退回拖拉机最大牌）；再否则取单张最大牌。
 * 大王是全局最大牌，所以上述 key 池里只要出现大王，key 就是大王。与 `canBeat` 的
 * 甩牌分支使用同一 `compareTwo` 口径，这里只用来判断「是否已不可盖」。
 */
function trumpKeyHasBigJoker(leadCards: Card[], bestCards: Card[], ctx: AIContext): boolean {
  const lc = extractComponents(leadCards, ctx);
  const bc = extractComponents(bestCards, ctx);
  const tractorLen = (t: Card[]): number => t.length / 2;
  const hasBigJoker = (cards: Card[]): boolean =>
    cards.some(c => c.rank === Rank.BigJoker);

  if (lc.tractors.length > 0) {
    const minLen = Math.max(...lc.tractors.map(tractorLen));
    const qualified = bc.tractors.filter(t => tractorLen(t) >= minLen);
    if (qualified.length > 0) return qualified.some(hasBigJoker);
  }
  if (lc.pairs.length > 0) {
    const pairCards = bc.pairs.flat();
    if (pairCards.length > 0) return hasBigJoker(pairCards);
    if (bc.tractors.length > 0) return hasBigJoker(bc.tractors.flat());
  }
  if (bc.singles.length > 0) return hasBigJoker(bc.singles);
  return hasBigJoker(bestCards);
}

/**
 * 当前最大是否已经证明全场不可盖。
 *
 * 1. 领出 / 当前最大是甩主牌——引擎对任何跟牌 `matchPattern` 都返回 false；
 * 2. 当前最大含大王——单张/对子/拖拉机按最大牌比较，直接不可盖；毙副牌甩牌的多张主牌
 *    只有大王落在决定比较的子牌型里才算（`trumpKeyHasBigJoker`，与 `canBeat` 的
 *    `compareTwo` 口径一致）；
 * 3. 无主记牌器：
 *    - 主牌单/对：`scope` 指定的玩家不可能再持有更高组合（`ntTrumpLeadIsMaxByMemory`）；
 *    - 副牌甩牌：`scope` 指定的玩家都不可能持有主牌，无人能毙。
 *
 * `scope`：
 * - `opponents`（默认）：只查对手。
 * - `others`：查除自己外的所有人。第二家避分的口径——当前最大属对手，
 *   但第四家是队友；队友若能用 BJ/主牌盖过，本墩未必输，不能据此避分。
 */
export function bestIsUnbeatable(
  ctx: AIContext, leadCombo: ComboClass, scope: 'opponents' | 'others' = 'opponents',
): boolean {
  const best = ctx.bestSoFar;
  if (!best || best.cards.length === 0) return false;
  const leadCards = leadCombo.cards;
  if (leadCards.length === 0) return false;
  const leadIsTrump = leadCards.every(c => isTrump(c, ctx));

  // 1. 甩主牌永远赢
  if (leadCombo.type === 'throw' && leadIsTrump) return true;

  // 2. 大王
  if (best.cards.some(c => c.rank === Rank.BigJoker)) {
    if (leadCombo.type !== 'throw' || leadIsTrump) return true;
    if (best.cards.every(c => isTrump(c, ctx))
        && trumpKeyHasBigJoker(leadCards, best.cards, ctx)) return true;
  }

  const st = ctx.ntState;
  if (!st || ctx.myIndex < 0) return false;
  const considered = scope === 'others'
    ? [0, 1, 2, 3].filter(p => p !== ctx.myIndex)
    : [0, 1, 2, 3].filter(p => p % 2 !== ctx.myIndex % 2);

  // 3a/3b. 主牌单/对的记牌器 max
  if (best.cards.every(c => isTrump(c, ctx))) {
    const bestCombo = classify(best.cards, ctx);
    if ((bestCombo.type === 'single' || bestCombo.type === 'pair')
        && ntTrumpLeadIsMaxByMemory(bestCombo, ctx, considered)) return true;
  }

  // 3c. 副牌甩牌 + 指定玩家都没有主牌
  if (leadCombo.type === 'throw' && !leadIsTrump
      && best.cards.every(c => !isTrump(c, ctx))) {
    if (considered.every(p => st.playersWithNoTrump.has(p))) return true;
  }
  return false;
}

/**
 * 第二家视角：当前最大属对手，且已证明「除自己外所有人」都盖不过。
 * 必须查所有人——第四家是队友，队友能盖过时本墩可能归我队，不能据此避分。
 */
export function secondTrickIsProvenUnbeatable(
  leadCombo: ComboClass, ctx: AIContext,
): boolean {
  if (ctx.myIndex < 0 || isTeammateWinning(ctx)) return false;
  return bestIsUnbeatable(ctx, leadCombo, 'others');
}

/**
 * 第二家副牌甩牌避分的前置：无主局第二家盖不过。
 *
 * 甩牌经引擎验牌，同花色不可能盖过；唯一的盖法是用主牌按甩牌牌型盖。
 * 若自己手里还有领出花色的非主牌，必须先跟同花色、不能改主牌毙，因此一定盖不过；
 * 缺门时用**自己的实际手牌**判断能否按甩牌牌型毙。
 *
 * 不能用 `canPlayerTrumpThrow(ctx.myIndex, ...)`：记牌器的 `possibleTrumps[自己]`
 * 恒为 null（自己的牌已知，不需要上界），该函数会直接返回 false，把所有缺门的
 * 第二家都误判成「盖不过」。
 */
export function secondCannotTrumpLead(
  leadCombo: ComboClass, hand: Card[], ctx: AIContext,
): boolean {
  const st = ctx.ntState;
  if (!st || ctx.myIndex < 0 || ctx.playCount !== 1) return false;
  if (leadCombo.type !== 'throw') return false;
  const leadCards = leadCombo.cards;
  if (leadCards.length === 0 || leadCards.every(c => isTrump(c, ctx))) return false;
  const leadSuit = leadCards[0].suit;
  if (hand.some(c => c.suit === leadSuit && !isTrump(c, ctx))) return true;
  const trumps = hand.filter(c => isTrump(c, ctx));
  if (trumps.length < leadCards.length) return true;
  // `matchPattern` 对副牌甩牌只认全主跟牌，且检查拖拉机/对子覆盖；多出的主牌
  // 只会提供更多成分，因此返回 true 时按牌型能毙；返回 false 才说明凑不出。
  return !matchPattern(leadCards, trumps, ctx);
}

/**
 * 第二家副牌甩牌避分：无主局第四家（队友）不能用主牌盖过。
 * 甩牌同花色不可能盖过，所以只判主牌是正确的；第三家是对手，能否盖不影响避分。
 */
export function fourthCannotTrumpLead(
  leadCombo: ComboClass, ctx: AIContext,
): boolean {
  const st = ctx.ntState;
  if (!st || ctx.myIndex < 0 || ctx.playCount !== 1) return false;
  if (leadCombo.type !== 'throw') return false;
  const leadCards = leadCombo.cards;
  if (leadCards.length === 0 || leadCards.every(c => isTrump(c, ctx))) return false;
  const fourth = (ctx.myIndex + 2) % 4;
  return !canPlayerTrumpThrow(fourth, leadCards, st, ctx);
}

/**
 * 第二家避分：原有「手牌 >15 张」口径，或当前最大属对手且已证明不可盖，
 * 或无主副牌甩牌且第二/第四家都不能用主牌盖过。
 * 这些新增条件都是充分条件；不成立时回落到 `secondShouldAvoid(hand)`。
 * 只用于第二家；第二家的领出者一定是其对手。
 */
export function secondShouldAvoidFollowing(
  hand: Card[], leadCombo: ComboClass, ctx: AIContext,
): boolean {
  if (secondShouldAvoid(hand)) return true;
  if (secondTrickIsProvenUnbeatable(leadCombo, ctx)) return true;
  return secondCannotTrumpLead(leadCombo, hand, ctx) && fourthCannotTrumpLead(leadCombo, ctx);
}

/**
 * 队友领出副牌单张/对子，仅凭**自己手牌**即可断定它已是本门顶牌。
 *
 * 两副牌每个点数 2 张；外面想盖过它需要更高的同型牌：
 * - 单张：每个更高点数我都有 2 张（外面一张都没有）；
 * - 对子：每个更高点数我至少有 1 张（外面凑不出更高对子）。
 * 级牌是本门主牌，跳过；拖拉机/甩牌不在此判据。只看手牌，不查已出牌与底牌。
 */
export function teammateLeadIsTopByHand(
  leadCombo: ComboClass, hand: Card[], ctx: AIContext,
): boolean {
  const cards = leadCombo.cards;
  if (cards.length === 0) return false;
  if (cards.some(c => isTrump(c, ctx))) return false;
  const suit = cards[0].suit;
  if (!cards.every(c => c.suit === suit)) return false;
  const need = leadCombo.type === 'single' ? 2 : leadCombo.type === 'pair' ? 1 : 0;
  if (need === 0) return false;
  const leadRank = Math.max(...cards.map(c => c.rank));
  for (let r = leadRank + 1; r <= Rank.Ace; r++) {
    if (r === ctx.level) continue;
    if (hand.filter(c => c.suit === suit && c.rank === r).length < need) return false;
  }
  return true;
}

/**
 * 第三家队友大、领出副牌单张/对子时的加分判定：既有的顶张口径，或从自己手牌
 * 可证该领出已是本门顶牌。
 */
export function canAddOnTeammateTopLead(
  tmWin: boolean, position: string, leadCombo: ComboClass, hand: Card[], ctx: AIContext,
): boolean {
  if (!tmWin) return false;
  if (canAddPointsWithProvenUnbeatable(tmWin, position, leadCombo, ctx)) return true;
  if (position !== 'third') return false;
  return teammateLeadIsTopByHand(leadCombo, hand, ctx);
}

// ---- Pattern evaluation ----

/** Whether the lead combo is a max pattern — big card, tractor, or throw.
 *  Second position should avoid points when following such a lead. */
export function isMaxPattern(leadCombo: ComboClass, ctx: AIContext): boolean {
  if (leadCombo.hasTractor) return true;
  if (leadCombo.type === 'throw') return true;
  if (leadCombo.type === 'single' || leadCombo.type === 'pair') {
    const isTrumpLead = leadCombo.cards.every(c => isTrump(c, ctx));
    if (isTrumpLead) return isTrumpMax(leadCombo, ctx);
    if (leadCombo.type === 'single') return isBigOffSuitCard(leadCombo.cards[0], ctx);
    return leadCombo.cards.every(c => isBigOffSuitCard(c, ctx));
  }
  return false;
}

export function isTrumpMax(leadCombo: ComboClass, ctx: AIContext): boolean {
  if (leadCombo.cards.some(c => c.rank === Rank.BigJoker)) return true;
  if (leadCombo.cards.length === 2 && leadCombo.cards[0].rank === Rank.SmallJoker) {
    return sideHasBigJoker(ctx);
  }
  return false;
}

/**
 * NT 记牌器：领出的主牌单 / 对 / 甩牌是否已不可能被相关玩家盖过。
 *
 * 无主局的主牌只有四门级牌与王，比大小只看剩下的王：
 * - 含大王 → 不可盖；
 * - 单小王只输大王；对小王只输对大王（剩 ≤1 张大王时凑不出）；
 * - 单 / 对级牌只输王（单/对），相关玩家都不可能有王时即最大；
 * - 甩主牌按引擎规则永远赢（`matchPattern` 对任何跟牌返回 false）。
 * 有主局没有记牌器，返回 false。
 *
 * `considered`：需要证明「不可能盖过」的玩家；默认是 ctx 的对手。第二家避分时传
 * 「除自己外所有人」（含队友第四家），见 `bestIsUnbeatable` 的 `scope`。
 */
export function ntTrumpLeadIsMaxByMemory(
  leadCombo: ComboClass, ctx: AIContext, considered?: readonly number[],
): boolean {
  const st = ctx.ntState;
  if (!st || ctx.myIndex < 0) return false;
  const cards = leadCombo.cards;
  if (cards.length === 0 || !cards.every(c => isTrump(c, ctx))) return false;
  if (leadCombo.type === 'throw') return true;
  if (cards.some(c => c.rank === Rank.BigJoker)) return true;
  if (leadCombo.type !== 'single' && leadCombo.type !== 'pair') return false;

  const isPair = leadCombo.type === 'pair';
  const rank = cards[0].rank;
  const players = considered ?? [0, 1, 2, 3].filter(p => p % 2 !== ctx.myIndex % 2);
  if (rank === Rank.SmallJoker) {
    if (!isPair) return !players.some(p => st.canHaveBigJoker[p]);
    // 对小王：只剩 0/1 张大王时凑不出对；否则要求所有相关玩家都不可能持有大王。
    return st.remainingBigJokers < 2 || !players.some(p => st.canHaveBigJoker[p]);
  }
  if (rank === ctx.level) {
    return !players.some(p => st.canHaveJoker[p]);
  }
  return false;
}

export function sideHasBigJoker(ctx: AIContext): boolean {
  if (ctx.myIndex < 0) return false;
  if (ctx.ntState) {
    const opponents = [0, 1, 2, 3].filter(p => p % 2 !== ctx.myIndex % 2);
    if (opponents.every(p => !ctx.ntState!.canHaveBigJoker[p])) return true;
    if (ctx.ntState!.allUnseenBigJokersOnOurSide) return true;
    return false;
  }
  const ourTeam = new Set([ctx.myIndex, (ctx.myIndex + 2) % 4]);
  for (const trick of ctx.trickHistory) {
    for (let pi = 0; pi < 4; pi++) {
      if (!ourTeam.has(pi)) continue;
      for (const c of playOf(trick, pi).cards) {
        if (c.rank === Rank.BigJoker) return true;
      }
    }
  }
  // Reveal objects don't carry individual card data — we can only check
  // played cards in trick history for Big Joker sightings.
  return false;
}

// ---- Threshold helpers ----

/** Whether the attacker should override shouldAvoid to cross a 40-point
 *  scoring threshold (40, 80, 120). Returns true when attackerPoints
 *  (加上本墩已出分 visiblePts) are within 10 points of the next threshold
 *  and adding any points would cross it. */
export function attackerNearThreshold(ctx: AIContext, visiblePts = 0): boolean {
  if (!ctx.isAttacker) return false;
  const pts = ctx.attackerPoints + visiblePts;
  const next = Math.floor(pts / 40) * 40 + 40;
  return next - pts <= 10;
}

/** 40 分一档的台阶序号。 */
export function attackerTier(points: number): number {
  return Math.floor(points / 40);
}

function cardPointsOf(cards: Card[]): number {
  return cards.reduce((sum, c) => sum + cardPointsFromRank(c.rank), 0);
}

/**
 * 本墩在出候选牌之前已经落下的分数。
 *
 * 有完整 `trickPlays` 时逐手求和（能算上第三家非最大但带分的牌）；
 * 测试或旧上下文只有 `bestSoFar` 时退化为“领出 + 当前最大”。
 */
function trickPointsBefore(ctx: AIContext, leadCards: Card[]): number {
  if (ctx.trickPlays.length > 0) {
    return ctx.trickPlays.reduce((sum, play) => sum + cardPointsOf(play.cards), 0);
  }
  let points = cardPointsOf(leadCards);
  const best = ctx.bestSoFar;
  if (best && best.cards.length > 0 && best.playerIndex !== ctx.leadPlayerIndex) {
    points += cardPointsOf(best.cards);
  }
  return points;
}

/** 赢下本墩后闲家的总分（含候选牌）。 */
export function attackerScoreAfterTrick(
  ctx: AIContext, leadCards: Card[], candidate: Card[],
): number {
  return ctx.attackerPoints + trickPointsBefore(ctx, leadCards) + cardPointsOf(candidate);
}

// ---- Tractor matching ----

/**
 * 拖拉机匹配后的剩余槽：按 add/full 规划器生成候选。
 * 先按领出要求补足必要的对子槽（多余对子可拆），其余用对应规划器选牌。
 */
function pickTractorRemainderAddOrFull(
  leadCombo: ComboClass,
  remaining: Card[],
  pickedLength: number,
  leadLen: number,
  ctx: AIContext,
  mode: 'add' | 'full',
  hand?: Card[],
): Card[] {
  const need = leadLen - pickedLength;
  if (need <= 0) return [];
  const totalLeadPairs = leadCombo.pairCount
    + leadCombo.tractors.reduce((s, t) => s + t.pairCount, 0);
  const neededPairs = Math.max(0, totalLeadPairs - pickedLength / 2);
  const remPairs = findAllPairs(remaining);
  const pairSlots = Math.min(remPairs.length, neededPairs, Math.floor(need / 2));
  const tractorIds = mode === 'add'
    ? new Set(detectTractors(remaining, ctx).flat().map(c => c.id))
    : new Set<string>();
  const sortedPairs = remPairs.slice().sort((a, b) => {
    const ap = isPointRank(a[0].rank) ? 0 : 1;
    const bp = isPointRank(b[0].rank) ? 0 : 1;
    if (ap !== bp) return ap - bp;
    if (ap === 0) {
      const po = pointOrder(a[0]) - pointOrder(b[0]);
      if (po !== 0) return po;
    }
    if (mode === 'add') {
      const at = tractorIds.has(a[0].id) ? 1 : 0;
      const bt = tractorIds.has(b[0].id) ? 1 : 0;
      if (at !== bt) return at - bt;
    }
    const e = getEffectiveRank(a[0], ctx) - getEffectiveRank(b[0], ctx);
    if (e !== 0) return e;
    return (a[0].suit as string).localeCompare(b[0].suit as string);
  });
  const pairCards = sortedPairs.slice(0, pairSlots).flat();
  const usedPairIds = new Set(pairCards.map(c => c.id));
  const rest = remaining.filter(c => !usedPairIds.has(c.id));
  const singleNeed = need - pairCards.length;
  const singles = singleNeed > 0
    ? selectFillers(rest, singleNeed, ctx, mode, {
        hand: hand ?? rest,
        visiblePoints: visibleTrickPoints(ctx, leadCombo.cards),
      })
    : [];
  return [...pairCards, ...singles].slice(0, need);
}

export function tryMatchTractorSlots(
  leadCombo: ComboClass,
  myTractors: Card[][],
  cardPool: Card[],
  leadLen: number,
  ctx: AIContext,
  pointsStrategy?: 'add' | 'avoid' | 'add-most-points',
  opts?: { remainder?: 'add' | 'full'; hand?: Card[] },
): Card[] | null {
  const picked: Card[] = [];
  const usedIds = new Set<string>();

  for (const req of leadCombo.tractors.map(t => t.pairCount)) {
    const available = myTractors.filter(t =>
      t.every(c => !usedIds.has(c.id)) && t.length / 2 >= req,
    );
    if (available.length === 0) {
      // 无 ≥req 的拖拉机：降级取最长的可用拖拉机（与 computeIdealFollow
      // 的 closest-shorter 一致，validateFollow 接受更短拖拉机 + 对子填充；
      // 拆开拖拉机成对子不合法）。手牌无可用拖拉机则跳过该需求。
      const shorter = myTractors
        .filter(t => t.every(c => !usedIds.has(c.id)))
        .sort((a, b) => b.length - a.length);
      if (shorter.length === 0) continue;
      const sel = shorter[0];
      picked.push(...sel);
      sel.forEach(c => usedIds.add(c.id));
      continue;
    }
    if (available.length > 0) {
      if (pointsStrategy === 'add-most-points') {
        // 加分：在满足 req 对的连续子段里取总分最多、同分取最小。
        const chosen = pickAddTractor(available, req, ctx);
        if (chosen) {
          picked.push(...chosen);
          chosen.forEach(c => usedIds.add(c.id));
          continue;
        }
      }
      available.sort((a, b) => {
        if (pointsStrategy === 'add') {
          const aPts = a.some(c => isPointRank(c.rank)) ? 0 : 100;
          const bPts = b.some(c => isPointRank(c.rank)) ? 0 : 100;
          if (aPts !== bPts) return aPts - bPts;
        } else if (pointsStrategy === 'avoid') {
          const aPts = a.some(c => isPointRank(c.rank)) ? 100 : 0;
          const bPts = b.some(c => isPointRank(c.rank)) ? 100 : 0;
          if (aPts !== bPts) return aPts - bPts;
        }
        return (a.length / 2) - (b.length / 2);
      });
      const sel = available[0].slice(0, req * 2);
      picked.push(...sel);
      sel.forEach(c => usedIds.add(c.id));
    }
  }

  if (picked.length === 0) return null;

  const remaining = cardPool.filter(c => !usedIds.has(c.id));
  const need = leadLen - picked.length;
  if (pointsStrategy === 'avoid') {
    // 对牌/拖拉机领出时槽位仍需优先整对，避免 selectAvoid 拆对造成非法跟牌。
    const remPairs = findAllPairs(remaining);
    const pairSlots = Math.min(remPairs.length, Math.floor(need / 2));
    const pairCards = pairSlots > 0
      ? selectAvoidPairSlots(remPairs, pairSlots, ctx, remaining).flat()
      : [];
    const pairIds = new Set(pairCards.map(c => c.id));
    const rest = remaining.filter(c => !pairIds.has(c.id));
    return [
      ...picked,
      ...pairCards,
      ...selectAvoid(rest, Math.max(0, need - pairCards.length), ctx),
    ];
  }
  if (opts?.remainder === 'add' || opts?.remainder === 'full') {
    const fill = pickTractorRemainderAddOrFull(
      leadCombo, remaining, picked.length, leadLen, ctx, opts.remainder, opts.hand,
    );
    return [...picked, ...fill].slice(0, leadLen);
  }
  // Fill remaining: pairs first, then singles (non-point priority)
  const remPairs = findAllPairs(remaining);
  remPairs.sort(pairSortAsc(ctx));
  const fill: Card[] = [];
  for (const p of remPairs) {
    if (picked.length + fill.length + 2 > leadLen) break;
    if (p.some(c => usedIds.has(c.id))) continue;
    fill.push(...p);
    p.forEach(c => usedIds.add(c.id));
  }
  const restSingles = remaining.filter(c => !usedIds.has(c.id));
  restSingles.sort((a, b) => {
    const aPts = isPointRank(a.rank) ? 100 : 0;
    const bPts = isPointRank(b.rank) ? 100 : 0;
    if (aPts !== bPts) return aPts - bPts;
    return getEffectiveRank(a, ctx) - getEffectiveRank(b, ctx);
  });
  const needSingles = leadLen - picked.length - fill.length;
  if (needSingles > 0) fill.push(...restSingles.slice(0, needSingles));

  return [...picked, ...fill];
}
