/**
 * AI follow off-suit strategy — following off-suit leads, throwing,
 * and escalating to trump killing when void.
 *
 * 分位置跟牌规格：第二家/第三家/第四家分别决策；lead（backward-compat）
 * 保留旧逻辑。
 */
import type { Card, ComboClass, Rank } from '../types.js';
import { Suit, isPointRank } from '../types.js';
import { isTrump, getEffectiveRank } from '../model.js';
import { findAllPairs, detectTractors, classify as classifyCombo } from '../pattern/index.js';
import type { AIContext } from './types.js';
import {
  canBeat, maxCardT, discardSort, getTopOffSuitRank, breaksPairIn, pickLowestAvoid,
} from './utils.js';
import { annotateReason } from './reason.js';
import {
  pairKillSort, discardNonTrump, canAddPointsWithProvenUnbeatable, secondShouldAvoidFollowing,
  secondCannotTrumpLead, fourthCannotTrumpLead, tryMatchTractorSlots,
  attackerNearThreshold, analyzePairStructure, pickTractorSplitPair,
  canAddOnTeammateTopLead, teammateLeadIsTopByHand,
  type PairSplitMode,
} from './helpers.js';
import { trumpKill, throwKillMode, isBeatingTrumpKill } from './follow-trump.js';
import { canPlayerTrumpThrow } from './nt-tracking.js';
import { computeActiveLongSuit } from './suit-memory.js';
import { topRankForSuit } from './drain.js';
import { probeDeclineKill, trickHasNoPoints } from './no-seize.js';
import { detectTeammateSafeLead, avoidBeatingTeammate } from './flush-detector.js';
import {
  hasStrongFollowUp, minEff, maxEff, pickDiscards, selectFillers,
  shouldBreakPairForPoints, shouldPreferCleanOnLead,
  pickCleanSameSuitFollow, pickBestAddCards, pickFlushFollowCards,
  visibleTrickPoints, type DiscardMode,
} from './position-policy.js';
import { pickAddInSuitPair } from './add-planner.js';
import { pointOrder } from './add-score.js';

// ---- Follow off-suit lead ----

export function followOffSuit(
  leadSuitCards: Card[],
  leadCards: Card[],
  leadLen: number,
  leadCombo: ComboClass,
  ctx: AIContext,
  position: string,
  tmWin: boolean,
  trumpCards: Card[],
  hand: Card[],
): { cards: Card[]; reason: string } {
  if (leadLen === 1) {
    return followOffSuitSingle(leadSuitCards, leadCombo, ctx, position, tmWin, trumpCards, hand);
  }
  return followOffSuitMulti(leadSuitCards, leadCards, leadLen, leadCombo, ctx, position, tmWin, hand);
}

/** 当前最大牌的有效大小（无 bestSoFar 时视为可盖）。 */
function currentMaxRank(ctx: AIContext): number {
  const bs = ctx.bestSoFar;
  if (bs && bs.cards.length > 0) {
    return Math.max(...bs.cards.map(c => getEffectiveRank(c, ctx)));
  }
  return -1;
}

/** 垫牌/填充类别模式：按位置与手牌数选择。
 *  第三家领出（队友）大但不可加分时，垫牌分非分一视同仁（open）。 */
function fillMode(position: string, tmWin: boolean, hand: Card[], leadCombo: ComboClass, ctx: AIContext): DiscardMode {
  if (position === 'second') return secondShouldAvoidFollowing(hand, leadCombo, ctx) ? 'avoid' : 'open';
  if (tmWin && canAddPointsWithProvenUnbeatable(tmWin, position, leadCombo, ctx)) {
    return (ctx.isAttacker && attackerNearThreshold(ctx, visibleTrickPoints(ctx, leadCombo.cards))) ? 'full' : 'add';
  }
  if (position === 'third' && tmWin) return 'open';
  if (position === 'third' || position === 'fourth') return 'avoid';
  return 'open';
}

function followOffSuitSingle(
  leadSuitCards: Card[],
  leadCombo: ComboClass,
  ctx: AIContext,
  position: string,
  tmWin: boolean,
  trumpCards: Card[],
  hand: Card[],
): { cards: Card[]; reason: string } {
  leadSuitCards.sort((a, b) => getEffectiveRank(b, ctx) - getEffectiveRank(a, ctx));
  const bestRank = currentMaxRank(ctx);

  // ---- Second position（第1条）----
  if (position === 'second') {
    const avoid = secondShouldAvoidFollowing(hand, leadCombo, ctx);
    const beaters = leadSuitCards.filter(c => getEffectiveRank(c, ctx) > bestRank);
    if (beaters.length > 0) {
      // 能盖过：最小牌盖过；避分时非分优先；只有对子时拆最大对
      const beatSingles = beaters.filter(c => !breaksPairIn(leadSuitCards, c));
      let chosen: Card;
      if (beatSingles.length > 0) {
        chosen = avoid
          ? (beatSingles.some(c => !isPointRank(c.rank))
              ? minEff(beatSingles.filter(c => !isPointRank(c.rank)), ctx)
              : minEff(beatSingles, ctx))
          : minEff(beatSingles, ctx);
      } else {
        chosen = maxEff(beaters, ctx);
      }
      const cards = [chosen];
      const reason = annotateReason('同花色出大', cards, leadSuitCards, trumpCards,
        leadCombo, 1, ctx, position, tmWin, false, 'none');
      return { cards, reason };
    }
    // 顶张单张盖不过：不论手牌张数，优先不拆对/拖拉机的非分单张。
    // “尽量”只做到不拆结构；没有这种牌时回落到原选牌。
    const leadIsTop = isTopOffSuitSingle(leadCombo.cards[0], hand, ctx);
    if (leadIsTop) {
      const tractorIds = new Set(detectTractors(leadSuitCards, ctx).flat().map(c => c.id));
      const safeNonPoint = leadSuitCards.filter(c =>
        !isPointRank(c.rank)
        && !breaksPairIn(leadSuitCards, c)
        && !tractorIds.has(c.id));
      if (safeNonPoint.length > 0) {
        const chosen = minEff(safeNonPoint, ctx);
        const cards = [chosen];
        const reason = annotateReason('同花色出小', cards, leadSuitCards, trumpCards,
          leadCombo, 1, ctx, position, tmWin, false, 'avoid');
        return { cards, reason };
      }
    }
    // 盖不过：出最小；避分时非分优先；只有对子时拆最小对
    const singles = leadSuitCards.filter(c => !breaksPairIn(leadSuitCards, c));
    let chosen: Card;
    if (singles.length > 0) {
      chosen = avoid
        ? (singles.some(c => !isPointRank(c.rank))
            ? minEff(singles.filter(c => !isPointRank(c.rank)), ctx)
            : minEff(singles, ctx))
        : minEff(singles, ctx);
    } else {
      chosen = avoid
        ? (leadSuitCards.some(c => !isPointRank(c.rank))
            ? minEff(leadSuitCards.filter(c => !isPointRank(c.rank)), ctx)
            : minEff(leadSuitCards, ctx))
        : minEff(leadSuitCards, ctx);
    }
    const cards = [chosen];
    const intent = avoid ? 'avoid' : 'none';
    const reason = annotateReason('同花色出小', cards, leadSuitCards, trumpCards,
      leadCombo, 1, ctx, position, tmWin, false, intent);
    return { cards, reason };
  }

  // ---- Third position（第1条/第2条）----
  if (position === 'third') {
    const leadIsTop = isBigOffSuitCardLocal(leadCombo.cards[0], ctx);
    const overkill = !!(ctx.bestSoFar && ctx.bestSoFar.cards.some(c => isTrump(c, ctx)));
    const beaters = leadSuitCards.filter(c => getEffectiveRank(c, ctx) > bestRank);

    if (tmWin && (leadIsTop || teammateLeadIsTopByHand(leadCombo, hand, ctx))) {
      // 第1条：领出顶张单张（或仅凭自己手牌即可证为本门顶张）、第二家没毙 →
      // 优先加副牌分（不拆对），没分出最小副牌；庄家方 70/75 禁分等不可加分时出最小副牌
      const addOk = canAddOnTeammateTopLead(tmWin, position, leadCombo, hand, ctx);
      const cards = addOk
        ? pickDiscards(leadSuitCards, 1, ctx, 'add')
        : pickDiscards(leadSuitCards, 1, ctx, 'avoid');
      const reason = annotateReason('同花色出小', cards, leadSuitCards, trumpCards,
        leadCombo, 1, ctx, position, tmWin, false, addOk ? 'add' : 'avoid');
      return { cards, reason };
    }
    if (overkill) {
      // 第二家毙了：不能盖毙 → 出最小副牌且不加分（不拆对，见第二家第 2/5 条）
      const cards = [pickLowestAvoid(leadSuitCards, ctx)];
      const reason = annotateReason('同花色出小', cards, leadSuitCards, trumpCards,
        leadCombo, 1, ctx, position, tmWin, false, 'avoid');
      return { cards, reason };
    }
    if (beaters.length > 0) {
      // 第2条：能盖过领出和第二家 → 出最大牌（顶张是对可拆对，其他情况不拆对）
      const cards = [pickThirdBeating(beaters, leadSuitCards, ctx)];
      const reason = annotateReason('同花色出大', cards, leadSuitCards, trumpCards,
        leadCombo, 1, ctx, position, tmWin, false, 'none');
      return { cards, reason };
    }
    // 盖不过：出最小（不加分）——非分单张优先、不拆对，避免“出小”送分或拆结构
    const cards = [pickLowestAvoid(leadSuitCards, ctx)];
    const reason = annotateReason('同花色出小', cards, leadSuitCards, trumpCards,
      leadCombo, 1, ctx, position, tmWin, false, 'avoid');
    return { cards, reason };
  }

  // ---- Fourth / lead fallback ----
  if (canAddPointsWithProvenUnbeatable(tmWin, position, leadCombo, ctx)) {
    // 加分不拆对：按 add 梯子整对消费；need=1 时放不下的对子跳过，取分单/非分单。
    const cards = pickDiscards(leadSuitCards, 1, ctx, 'add');
    const reason = annotateReason('同花色出小', cards, leadSuitCards, trumpCards,
      leadCombo, 1, ctx, position, tmWin, false, 'add');
    return { cards, reason };
  }

  if (tmWin) {
    // 队友大但禁分（70/75 等）→ 不加分标注（第四家）；按第二家第 2/5 条不拆对
    const cards = [pickLowestAvoid(leadSuitCards, ctx)];
    const intent = position === 'fourth' ? 'avoid' : 'none';
    const reason = annotateReason('同花色出小', cards, leadSuitCards, trumpCards,
      leadCombo, 1, ctx, position, tmWin, false, intent);
    return { cards, reason };
  }

  // Can't beat opponent - play smallest and avoid points.
  // 本分支已确定盖不过：本墩必归对手，跨 40 台阶的前提（本队赢下本墩）不成立，
  // 加分只会把分送给对手。恒按 avoid 排序，不再看 attackerNearThreshold。
  if (!canBeat([leadSuitCards[0]], ctx.bestSoFar, leadCombo.cards, ctx)) {
    // 盖不过：非分单张优先、不拆对（第二家第 2/5 条）
    const cards = [pickLowestAvoid(leadSuitCards, ctx)];
    const shouldAvoid = (position === 'fourth' && !tmWin)
      || (position === 'third' && !tmWin);
    const intent = shouldAvoid ? 'avoid' : 'none';
    const reason = annotateReason('同花色出小', cards, leadSuitCards, trumpCards,
      leadCombo, 1, ctx, position, tmWin, false, intent);
    return { cards, reason };
  }

  // Can beat opponent - play smallest that beats, fourth prefers point cards
  if (ctx.bestSoFar && ctx.bestSoFar.cards.length > 0) {
    const bestRankL = Math.max(...ctx.bestSoFar.cards.map(c => getEffectiveRank(c, ctx)));
    const beaters = leadSuitCards.filter(c => getEffectiveRank(c, ctx) > bestRankL);
    if (beaters.length > 0) {
      const fourthBeat = position === 'fourth' && !tmWin;
      if (fourthBeat) {
        // Fourth beating — prefer point cards
        const pointBeaters = beaters.filter(c => isPointRank(c.rank));
        if (pointBeaters.length > 0) {
          pointBeaters.sort((a, b) => getEffectiveRank(a, ctx) - getEffectiveRank(b, ctx));
          const cards = [pointBeaters[0]];
          const reason = annotateReason('同花色出大', cards, leadSuitCards, trumpCards,
            leadCombo, 1, ctx, position, tmWin, false, 'beat_points');
          return { cards, reason };
        }
      }
      beaters.sort((a, b) => getEffectiveRank(a, ctx) - getEffectiveRank(b, ctx));
      const cards = [beaters[0]];
      // 第四家恒标注：对手大=抢分，队友大盖过=加分
      const intent = fourthBeat ? 'beat_points'
        : (position === 'fourth' && tmWin) ? 'add' : 'none';
      const reason = annotateReason('同花色出大', cards, leadSuitCards, trumpCards,
        leadCombo, 1, ctx, position, tmWin, false, intent);
      return { cards, reason };
    }
  }

  const cards = [leadSuitCards[0]];
  const intent = position === 'fourth' ? (tmWin ? 'add' : 'beat_points') : 'none';
  const reason = annotateReason('同花色出大', cards, leadSuitCards, trumpCards,
    leadCombo, 1, ctx, position, tmWin, false, intent);
  return { cards, reason };
}

/** 顶张判定（A，A为等级时K）。 */
function isBigOffSuitCardLocal(card: Card, ctx: AIContext): boolean {
  return card.rank === getTopOffSuitRank(card.suit as Suit, ctx);
}

/**
 * 副牌顶单判定：非长花色静态；NT 长花色用动态顶张（已出牌 + 庄家底牌排除后）。
 * 与第三章领出侧 `topRankForSuit` 共用口径。
 */
function isTopOffSuitSingle(card: Card, hand: Card[], ctx: AIContext): boolean {
  const suit = card.suit as Suit;
  const longSuit = computeActiveLongSuit(hand, ctx);
  return card.rank === topRankForSuit(suit, ctx, longSuit);
}

/**
 * 第三家第2条：出最大牌；顶张是对可拆对，其他情况不拆对（不看分）。
 * 所有能盖的牌都来自非顶张对时视为盖不过，返回最小能盖的（拆最小对兜底）。
 */
function pickThirdBeating(beaters: Card[], leadSuitCards: Card[], ctx: AIContext): Card {
  const sorted = [...beaters].sort((a, b) => getEffectiveRank(b, ctx) - getEffectiveRank(a, ctx));
  for (const c of sorted) {
    if (!breaksPairIn(leadSuitCards, c)) return c;
  }
  // 全是对子成员：顶张（该花色最大非主牌）成对可拆
  const top = getTopOffSuitRank(sorted[0].suit as Suit, ctx);
  const topCard = sorted.find(c => c.rank === top);
  if (topCard) return topCard;
  return sorted[sorted.length - 1];
}

function minFollowPair(pairs: Card[][], ctx: AIContext): Card[] {
  return pairs.reduce((best, pair) =>
    getEffectiveRank(pair[0], ctx) < getEffectiveRank(best[0], ctx) ? pair : best);
}

function maxFollowPair(pairs: Card[][], ctx: AIContext): Card[] {
  return pairs.reduce((best, pair) =>
    getEffectiveRank(pair[0], ctx) > getEffectiveRank(best[0], ctx) ? pair : best);
}

/**
 * Standalone-pair choice (no tractor needs to be split). Keeps the existing
 * position rules: second/third take the largest beating pair or the smallest
 * pair when nothing beats; fourth prefers a point pair when its default pair
 * already beats, otherwise the smallest non-point pair.
 */
function pickStandalonePair(
  candidates: Card[][],
  position: string,
  needBeat: boolean,
  thirdNoSeize: boolean,
  addPoints: boolean,
  thirdTrickLost: boolean,
  ctx: AIContext,
  leadCards: Card[],
): Card[] {
  if (thirdNoSeize) {
    return addPoints
      ? pickAddInSuitPair(candidates, ctx, leadCards, { avoidBeating: true })
      : minFollowPair(candidates, ctx);
  }
  if (position === 'second' || position === 'third') {
    if (thirdTrickLost) {
      // 第三家盖不过、对手大：本墩必归对手 → 非分对优先。
      const nonPoints = candidates.filter(p => !isPointRank(p[0].rank));
      return minFollowPair(nonPoints.length > 0 ? nonPoints : candidates, ctx);
    }
    return needBeat ? maxFollowPair(candidates, ctx) : minFollowPair(candidates, ctx);
  }

  const nonPoints = candidates.filter(p => !isPointRank(p[0].rank));
  const initial = minFollowPair(nonPoints.length > 0 ? nonPoints : candidates, ctx);
  // 队友已大且本墩可加分：分对即使不盖过队友也要出（加分优先于“不盖队友”）。
  if (addPoints && !needBeat) {
    return pickAddInSuitPair(candidates, ctx, leadCards, { avoidBeating: position === 'third' });
  }
  if (canBeat(initial, ctx.bestSoFar, leadCards, ctx)) {
    const pointBeating = candidates.filter(p =>
      isPointRank(p[0].rank) && canBeat(p, ctx.bestSoFar, leadCards, ctx));
    if (pointBeating.length > 0) return minFollowPair(pointBeating, ctx);
    return initial;
  }
  if (needBeat) {
    const beating = candidates.filter(p => canBeat(p, ctx.bestSoFar, leadCards, ctx));
    const pointBeating = beating.filter(p => isPointRank(p[0].rank));
    return minFollowPair(pointBeating.length > 0 ? pointBeating : beating, ctx);
  }
  return initial;
}

/** Existing pair-set selection, used when no tractor has to be split. */
function legacySelectPairSet(
  pairs: Card[][],
  count: number,
  thirdNoSeize: boolean,
  position: string,
  tmWin: boolean,
  ctx: AIContext,
  leadSuitCards: Card[],
  leadCards: Card[],
  addMode = false,
): Card[][] {
  const sorted = pairs.slice();
  if (addMode) {
    // 三/四家加分、不需要盖过：独立对优先，分对 10>K>5，再最小。
    const tractorIds = new Set(detectTractors(leadSuitCards, ctx).flat().map(c => c.id));
    sorted.sort((a, b) => {
      const at = tractorIds.has(a[0].id) ? 1 : 0;
      const bt = tractorIds.has(b[0].id) ? 1 : 0;
      if (at !== bt) return at - bt;
      const ap = isPointRank(a[0].rank) ? 0 : 1;
      const bp = isPointRank(b[0].rank) ? 0 : 1;
      if (ap !== bp) return ap - bp;
      const po = pointOrder(a[0]) - pointOrder(b[0]);
      if (po !== 0) return po;
      const e = getEffectiveRank(a[0], ctx) - getEffectiveRank(b[0], ctx);
      return e !== 0 ? e : (a[0].suit as string).localeCompare(b[0].suit as string);
    });
    // 第三家加分时不得盖过队友：优先取不出大对；没有安全对才退回全部。
    if (position === 'third' && ctx.bestSoFar) {
      const safe = sorted.filter(p => !canBeat(p, ctx.bestSoFar, leadCards, ctx));
      if (safe.length >= count) return safe.slice(0, count);
    }
    return sorted.slice(0, count);
  }
  if (thirdNoSeize) {
    sorted.sort((a, b) => getEffectiveRank(a[0], ctx) - getEffectiveRank(b[0], ctx));
    return sorted.slice(0, count);
  }
  if (position === 'second' || position === 'third') {
    sorted.sort((a, b) => getEffectiveRank(b[0], ctx) - getEffectiveRank(a[0], ctx));
    let chosen = sorted.slice(0, count);
    if (!canBeat(chosen.flat(), ctx.bestSoFar, leadCards, ctx)) {
      if (position === 'third' && !tmWin) {
        // 第三家盖不过、对手大：其后只有对手第四家，本墩必归对手 → 非分对优先，再取最小。
        sorted.sort((a, b) => {
          const aPts = isPointRank(a[0].rank) ? 100 : 0;
          const bPts = isPointRank(b[0].rank) ? 100 : 0;
          if (aPts !== bPts) return aPts - bPts;
          return getEffectiveRank(a[0], ctx) - getEffectiveRank(b[0], ctx);
        });
      } else {
        sorted.sort((a, b) => getEffectiveRank(a[0], ctx) - getEffectiveRank(b[0], ctx));
      }
      chosen = sorted.slice(0, count);
    }
    return chosen;
  }

  pairKillSort(sorted, leadSuitCards, ctx);
  let chosen = sorted.slice(0, count);
  const pairBeats = canBeat(chosen.flat(), ctx.bestSoFar, leadCards, ctx);
  if (!pairBeats && !(position === 'fourth' && tmWin)) {
    const beating = sorted.filter(p => canBeat(p, ctx.bestSoFar, leadCards, ctx));
    if (beating.length >= count) {
      beating.sort((a, b) => {
        const aPts = isPointRank(a[0].rank) ? 0 : 100;
        const bPts = isPointRank(b[0].rank) ? 0 : 100;
        if (aPts !== bPts) return aPts - bPts;
        return getEffectiveRank(a[0], ctx) - getEffectiveRank(b[0], ctx);
      });
      chosen = beating.slice(0, count);
    }
  } else if (position === 'fourth' && pairBeats) {
    const pointBeating = sorted.filter(p =>
      isPointRank(p[0].rank) && canBeat(p, ctx.bestSoFar, leadCards, ctx));
    if (pointBeating.length >= count) {
      pointBeating.sort((a, b) =>
        getEffectiveRank(a[0], ctx) - getEffectiveRank(b[0], ctx));
      chosen = pointBeating.slice(0, count);
    }
  }
  return chosen;
}

/**
 * Choose the pair slots for a pair lead or a throw's standalone-pair slots.
 *
 * Invariant: the existing "beat if possible" decision is preserved. Only the
 * choice of *which* pair changes: standalone pairs are used before breaking
 * a tractor; when a tractor must be split, `pickTractorSplitPair` applies
 * the follow-side structure/point rules.
 */
function selectFollowPairs(
  myPairs: Card[][],
  leadSuitCards: Card[],
  leadCombo: ComboClass,
  ctx: AIContext,
  position: string,
  tmWin: boolean,
  hand: Card[],
  thirdNoSeize: boolean,
  leadSafe = false,
): Card[][] {
  const count = leadCombo.pairCount;
  if (count <= 0 || myPairs.length === 0) return [];
  const best = ctx.bestSoFar;
  const anyBeat = (pair: Card[]) => canBeat(pair, best, leadCombo.cards, ctx);
  const beatingCount = myPairs.filter(anyBeat).length;

  let mustBeat = false;
  if (!thirdNoSeize && !leadSafe) {
    if (position === 'second' || position === 'third') {
      mustBeat = beatingCount > 0;
    } else if (position === 'fourth') {
      // Fourth only searches for beating pairs when the teammate is not
      // already winning; preserve that decision boundary.
      mustBeat = !tmWin && beatingCount >= count;
    }
  }

  const addPoints = canAddOnTeammateTopLead(tmWin, position, leadCombo, hand, ctx);
  // 第三家、对手大、手里没有能盖的对子：其后只有对手第四家，本墩必归对手，出对不应加分。
  const thirdTrickLost = position === 'third' && !tmWin && beatingCount === 0;
  const addMode = addPoints && !mustBeat && (position === 'third' || position === 'fourth');
  const structure = analyzePairStructure(leadSuitCards, ctx);
  if (count > 1 && structure.standalone.length >= count) {
    const legacy = legacySelectPairSet(structure.standalone, count, thirdNoSeize || leadSafe,
      position, tmWin, ctx, leadSuitCards, leadCombo.cards, addMode);
    if (!mustBeat || canBeat(legacy.flat(), best, leadCombo.cards, ctx)) return legacy;
  }

  const fullAdd = addPoints
    && (position === 'third' || position === 'fourth')
    && ctx.isAttacker
    && attackerNearThreshold(ctx, visibleTrickPoints(ctx, leadCombo.cards));
  const mode: PairSplitMode = thirdNoSeize ? 'open'
    : fullAdd ? 'full'
      : (position === 'second' && !secondShouldAvoidFollowing(hand, leadCombo, ctx)) ? 'open'
        // 第四家对手大、确定要盖：赢墩后取分 → 拆拖拉机时也优先分对
        : (position === 'fourth' && !tmWin && mustBeat) ? 'add'
          : addPoints ? 'add' : 'avoid';

  const remaining = myPairs.slice();
  const chosen: Card[][] = [];
  const used = new Set<string>();
  let needBeat = mustBeat;
  for (let slot = 0; slot < count; slot++) {
    if (remaining.length === 0) break;
    const cardsLeft = leadSuitCards.filter(c => !used.has(c.id));
    const structureLeft = analyzePairStructure(cardsLeft, ctx);
    const pool = needBeat ? remaining.filter(anyBeat) : remaining;
    if (pool.length === 0) break;

    const standaloneCandidates = pool.filter(p => !structureLeft.chainIndex.has(p[0].id));
    let picked = standaloneCandidates.length > 0
      ? pickStandalonePair(standaloneCandidates, position, needBeat, thirdNoSeize || leadSafe,
        addPoints, thirdTrickLost, ctx, leadCombo.cards)
      : pickTractorSplitPair(pool, cardsLeft, ctx, mode);
    if (!picked) picked = minFollowPair(pool, ctx);

    chosen.push(picked);
    picked.forEach(c => used.add(c.id));
    const idx = remaining.findIndex(p =>
      p[0].id === picked[0].id && p[1].id === picked[1].id);
    if (idx >= 0) remaining.splice(idx, 1);
    if (anyBeat(picked)) needBeat = false;
  }

  if (chosen.length < count) {
    return legacySelectPairSet(myPairs, count, thirdNoSeize || leadSafe, position, tmWin, ctx,
      leadSuitCards, leadCombo.cards, addMode);
  }
  if (mustBeat && !canBeat(chosen.flat(), best, leadCombo.cards, ctx)) {
    return legacySelectPairSet(myPairs, count, thirdNoSeize || leadSafe, position, tmWin, ctx,
      leadSuitCards, leadCombo.cards, addMode);
  }
  return chosen;
}

function followOffSuitMulti(
  leadSuitCards: Card[],
  leadCards: Card[],
  leadLen: number,
  leadCombo: ComboClass,
  ctx: AIContext,
  position: string,
  tmWin: boolean,
  hand: Card[],
): { cards: Card[]; reason: string } {
  const myPairs = findAllPairs(leadSuitCards);
  const cleanAvoid = shouldPreferCleanOnLead(hand, position, leadCombo);
  const seize = position === 'second' || position === 'third';
  // 0a/0b 安全领出：第三家自己的对子可以直接跟，但不得盖过队友——
  // 即使手里有强牌也不抢（能出最小对/拖拉机就不出大的）。
  const flushFollow = position === 'third' && tmWin
    && detectTeammateSafeLead(ctx, leadCombo) !== null;
  // 第三家领出更大（队友大）且无强牌 → 不盖（出最小）
  const thirdNoSeize = position === 'third' && tmWin
    && (flushFollow || !hasStrongFollowUp(hand, ctx));
  // 第三家队友大、且仅凭自己手牌即可证领出副牌单/对为本门顶牌 → 不盖，按加分口径选牌。
  // 已经是顶张的领出（canAddPoints 为真）沿用原分支，不去改动它既有的选对方式。
  const thirdLeadSafe = position === 'third' && tmWin
    && !canAddPointsWithProvenUnbeatable(tmWin, position, leadCombo, ctx)
    && teammateLeadIsTopByHand(leadCombo, hand, ctx);

  // Tractor lead - try to match with tractor
  if (leadCombo.hasTractor) {
    const myTractors = detectTractors(leadSuitCards, ctx);
    if (myTractors.length > 0) {
      const addPoints = canAddPointsWithProvenUnbeatable(tmWin, position, leadCombo, ctx);
      const shouldAvoidT = !addPoints
        && ((position === 'fourth' && !tmWin)
          || (position === 'second' && secondShouldAvoidFollowing(hand, leadCombo, ctx))
          || (position === 'third' && !tmWin));
      const ptsStrat = addPoints ? 'add-most-points' : (shouldAvoidT ? 'avoid' : undefined);

      myTractors.sort((a, b) => {
        const aMax = getEffectiveRank(maxCardT(a, ctx), ctx);
        const bMax = getEffectiveRank(maxCardT(b, ctx), ctx);
        return aMax - bMax;
      });
      let picked = tryMatchTractorSlots(leadCombo, myTractors, leadSuitCards, leadLen, ctx, ptsStrat);
      if (seize && !thirdNoSeize) {
        // 第二/三家：能盖就盖最大；最大盖不过 → 出最小
        myTractors.sort((a, b) => {
          const aMax = getEffectiveRank(maxCardT(a, ctx), ctx);
          const bMax = getEffectiveRank(maxCardT(b, ctx), ctx);
          return bMax - aMax;
        });
        picked = tryMatchTractorSlots(leadCombo, myTractors, leadSuitCards, leadLen, ctx, ptsStrat);
        if (picked && !canBeat(picked, ctx.bestSoFar, leadCards, ctx)) {
          myTractors.sort((a, b) => {
            const aMax = getEffectiveRank(maxCardT(a, ctx), ctx);
            const bMax = getEffectiveRank(maxCardT(b, ctx), ctx);
            return aMax - bMax;
          });
          picked = tryMatchTractorSlots(leadCombo, myTractors, leadSuitCards, leadLen, ctx, ptsStrat);
        }
      } else if (seize && thirdNoSeize) {
        // 第三家领出更大且无强牌：不盖，出最小匹配
        picked = tryMatchTractorSlots(leadCombo, myTractors, leadSuitCards, leadLen, ctx, ptsStrat);
      } else if (picked && !canBeat(picked, ctx.bestSoFar, leadCards, ctx)
          && !(position === 'fourth' && tmWin)) {
        // Sort by max rank descending to try finding a beating tractor
        myTractors.sort((a, b) => {
          const aMax = getEffectiveRank(maxCardT(a, ctx), ctx);
          const bMax = getEffectiveRank(maxCardT(b, ctx), ctx);
          return bMax - aMax;
        });
        const alt = tryMatchTractorSlots(leadCombo, myTractors, leadSuitCards, leadLen, ctx, ptsStrat);
        if (alt && canBeat(alt, ctx.bestSoFar, leadCards, ctx)) picked = alt;
      }
      if (picked) {
        // 第四家 !addPoints（对手大）垫牌恒标注不加分
        const intent = addPoints ? 'add' : (shouldAvoidT ? 'avoid' : 'none');
        const beating = canBeat(picked, ctx.bestSoFar, leadCards, ctx);
        const isThrow3 = leadCombo.type === 'throw';
        const baseReason = isThrow3 ? '垫同花色' : (beating ? '同花色出大' : '同花色出小');
        const reason = annotateReason(baseReason, picked, leadSuitCards, [],
          leadCombo, leadLen, ctx, position, tmWin, false, intent);
        return { cards: picked, reason };
      }
    }
    // No tractor - fill with pairs then singles
    if (myPairs.length > 0) {
      pairKillSort(myPairs, leadSuitCards, ctx);
      const chosen = myPairs.flat();
      const used = new Set(chosen.map(c => c.id));
      const rest = leadSuitCards.filter(c => !used.has(c.id));
      const mode = fillMode(position, tmWin, hand, leadCombo, ctx);
      const cards = [...chosen, ...pickDiscards(rest, leadLen - chosen.length, ctx, mode, {
        allowBreakPair: shouldBreakPairForPoints(ctx, leadCombo),
        preferClean: cleanAvoid && !canBeat(chosen, ctx.bestSoFar, leadCards, ctx)
          && !chosen.some(c => isPointRank(c.rank)),
      })].slice(0, leadLen);
      const addPoints = canAddPointsWithProvenUnbeatable(tmWin, position, leadCombo, ctx);
      const intent = addPoints ? 'add' : 'none';
      const reason = annotateReason('垫同花色', cards, leadSuitCards, [],
        leadCombo, leadLen, ctx, position, tmWin, false, intent);
      return { cards, reason };
    }
  }

  // Pair lead / throw-with-pairs - include available pairs.
  if (leadCombo.pairCount > 0 && myPairs.length > 0) {
    const selectedPairs = selectFollowPairs(myPairs, leadSuitCards, leadCombo, ctx,
      position, tmWin, hand, thirdNoSeize, thirdLeadSafe);
    const chosen = selectedPairs.flat();
    if (chosen.length < leadLen) {
      const used = new Set(chosen.map(c => c.id));
      const rest = leadSuitCards.filter(c => !used.has(c.id));
      const mode = fillMode(position, tmWin, hand, leadCombo, ctx);
      chosen.push(...pickDiscards(rest, leadLen - chosen.length, ctx, mode, {
        allowBreakPair: shouldBreakPairForPoints(ctx, leadCombo),
        preferClean: cleanAvoid && !canBeat(chosen, ctx.bestSoFar, leadCards, ctx)
          && !chosen.some(c => isPointRank(c.rank)),
      }));
    }
    const cards = chosen.slice(0, leadLen);
    const beating = canBeat(cards, ctx.bestSoFar, leadCards, ctx);
    const isThrow4 = leadCombo.type === 'throw';
    // 第二家盖不过目标领出且当前含分：整手换成干净 0 分（对槽 + 单张补足）。
    if (cleanAvoid && !beating && cards.some(c => isPointRank(c.rank))) {
      const clean = pickCleanSameSuitFollow(leadSuitCards, leadLen, leadCombo.pairCount, ctx);
      if (clean) {
        const reason = annotateReason(isThrow4 ? '垫同花色' : '同花色出小', clean,
          leadSuitCards, [], leadCombo, leadLen, ctx, position, tmWin, false, 'avoid');
        return { cards: clean, reason };
      }
    }
    const baseReason = isThrow4 ? '垫同花色' : (beating ? '同花色出大' : '同花色出小');
    // 4th position should only avoid if we CANNOT beat (otherwise we're winning)
    const addPoints = canAddPointsWithProvenUnbeatable(tmWin, position, leadCombo, ctx);
    const shouldAvoid = !addPoints
      && ((position === 'fourth' && !tmWin && !beating)
        || (position === 'second' && secondShouldAvoidFollowing(hand, leadCombo, ctx))
        || (position === 'third' && !tmWin && !beating));
    const intent = addPoints ? 'add' : shouldAvoid ? 'avoid' : 'none';
    const reason = annotateReason(baseReason, cards, leadSuitCards, [],
      leadCombo, leadLen, ctx, position, tmWin, false, intent);
    return { cards, reason };
  }

  // Can't match pattern - play smallest
  if (canAddOnTeammateTopLead(tmWin, position, leadCombo, hand, ctx)) {
    leadSuitCards.sort(discardSort(true, ctx, leadSuitCards, ctx));
    const cards = leadSuitCards.slice(0, leadLen);
    const reason = annotateReason('垫同花色', cards, leadSuitCards, [],
      leadCombo, leadLen, ctx, position, tmWin, false, 'add');
    return { cards, reason };
  }

  const mode = fillMode(position, tmWin, hand, leadCombo, ctx);
  const cards = pickDiscards(leadSuitCards, leadLen, ctx, mode, { preferClean: cleanAvoid });
  const thirdAvoid = position === 'third' && !tmWin;
  const fourthAvoid = position === 'fourth' && !tmWin;
  const secondAvoid = position === 'second' && secondShouldAvoidFollowing(hand, leadCombo, ctx);
  const intent = (thirdAvoid || fourthAvoid || secondAvoid) ? 'avoid' : 'none';
  const reason = annotateReason('垫同花色', cards, leadSuitCards, [],
    leadCombo, leadLen, ctx, position, tmWin, false, intent);
  return { cards, reason };
}

// ---- Follow throw off-suit ----

export function followOffSuitThrow(
  hand: Card[],
  leadCards: Card[],
  leadSuitCards: Card[],
  trumpCards: Card[],
  leadLen: number,
  ctx: AIContext,
  position: string,
  tmWin: boolean,
): { cards: Card[]; reason: string } {
  // Must follow suit first, then non-trump, then trump
  if (leadSuitCards.length >= leadLen) {
    // Try to match the throw's pattern (tractors, pairs) first
    const leadCombo = classifyCombo(leadCards, ctx);
    return followOffSuit(leadSuitCards, leadCards, leadLen, leadCombo, ctx, position, tmWin, trumpCards, hand);
  }

  if (leadSuitCards.length > 0) {
    // Partial suit follow
    const remaining = hand.filter(c => !leadSuitCards.includes(c));
    const needed = leadLen - leadSuitCards.length;
    const leadCombo = classifyCombo(leadCards, ctx);
    const mode = fillMode(position, tmWin, hand, leadCombo, ctx);
    // 第二家副牌甩牌、已有领出花色必须跟、且第四家也盖不过 → 本墩必输。
    // 与 `discardNonTrump` 的同一分支一样，允许在末档前拆对少送分。
    const secondThrowAvoid = position === 'second'
      && !tmWin
      && ctx.ntState !== null
      && leadCombo.type === 'throw'
      && secondCannotTrumpLead(leadCombo, hand, ctx)
      && fourthCannotTrumpLead(leadCombo, ctx);
    const fill = selectFillers(remaining, needed, ctx, mode, {
      allowBreakPair: shouldBreakPairForPoints(ctx, leadCombo),
      // 领出花色里已被迫出的分牌无法通过换垫牌去掉，只有 0 分才尝试干净替代。
      preferClean: shouldPreferCleanOnLead(hand, position, leadCombo)
        && !leadSuitCards.some(c => isPointRank(c.rank)),
      breakPairBeforeLastTier: secondThrowAvoid,
      hand,
    });
    const cards = [...leadSuitCards, ...fill];
    const baseReason = fill.some(c => isTrump(c, ctx))
      ? '同花色不够，垫主牌'
      : '同花色不够，垫其他花色';
    const shouldAvoid = mode === 'avoid';
    const addPts = mode === 'add' || mode === 'full';
    const intent = shouldAvoid ? 'avoid' : (addPts ? 'add' : 'none');
    const reason = annotateReason(baseReason, cards, leadSuitCards, trumpCards,
      leadCombo, leadLen, ctx, position, tmWin, false, intent);
    return { cards, reason };
  }

  // Void in lead suit - try to trump the throw.
  // But first: if teammate already wins and we can safely add points,
  // dump points instead of wasting trump.
  if (trumpCards.length >= leadLen) {
    const throwCombo = classifyCombo(leadCards, ctx);
    // 第二家不能用主牌盖过、第四家（队友）也盖不过 → 本墩必输，
    // 不浪费主牌，改垫非分牌。甩牌同花色不可能盖过，只判主牌。
    if (position === 'second'
        && !tmWin
        && secondCannotTrumpLead(throwCombo, hand, ctx)
        && fourthCannotTrumpLead(throwCombo, ctx)) {
      return discardNonTrump(hand, leadLen, ctx, position, tmWin, throwCombo);
    }
    // 0a/0b 领出（优先级 0）：上一墩已验该门已绝/对子已绝，本墩必须归队友 →
    // 垫牌且**不得盖过队友**（牌权易主则剩下的牌再也兑现不了；第二家已毙时
    // tmWin 为 false，走不到这里）
    if (tmWin && detectTeammateSafeLead(ctx, throwCombo) !== null) {
      const wantAdd = canAddPointsWithProvenUnbeatable(tmWin, position, throwCombo, ctx);
      const { cards: picked, added } = pickFlushFollowCards(hand, leadLen, ctx, wantAdd);
      const cards = avoidBeatingTeammate(picked, hand, leadCards, throwCombo, ctx);
      const reason = annotateReason('垫牌', cards, [], trumpCards,
        throwCombo, leadLen, ctx, position, tmWin, false, added ? 'add' : 'none');
      return { cards, reason };
    }
    const addOk = canAddPointsWithProvenUnbeatable(tmWin, position, throwCombo, ctx);
    if (tmWin && addOk) {
      // 垫分（加分）：第三家/第四家按加分优先级选牌（第三家有副牌垫副牌，
      // 全主才出主牌；第四家全手选，可含主牌=毙加分；闲家跨 40 台阶全力加分）
      const cards = pickBestAddCards(hand, leadLen, throwCombo, ctx);
      // 第三家垫出的牌反而盖过队友（手牌接近全主时会拿主牌）→ 放弃加分，退回下面照常毙。
      // 这段兜底原先只长在「NT 第三家甩副牌加分口子」里；该口子的条件已被 canAddPoints 吸收
      // （见 helpers.canAddPoints：无顶张时改判第四家能否毙），故上提到共享路径。
      if (!(position === 'third' && isBeatingTrumpKill(cards, leadCards, ctx))) {
        const reason = annotateReason('垫牌', cards, [], trumpCards,
          throwCombo, leadLen, ctx, position, tmWin, false, 'add');
        return { cards, reason };
      }
    }
    // NT 第三家的"无分墩不毙"：第四家**可能**毙时，本墩没分就不值得花主牌盖过队友
    // （盖了也可能被第四家盖毙，白白送出去），也不给第四家喂分。两处例外照常毙：
    // ① 级牌为分牌且自己是闲家；② 本墩已出牌含分（这墩丢不起）。垫不出不盖过队友的
    // 牌（手牌接近全主）时同样退回照常毙。
    if (tmWin && position === 'third' && ctx.ntState && ctx.myIndex >= 0
        && !(isPointRank(ctx.level as Rank) && ctx.isAttacker)
        && trickHasNoPoints(ctx)
        && canPlayerTrumpThrow((ctx.myIndex + 1) % 4, leadCards, ctx.ntState, ctx)) {
      const cards = pickDiscards(hand, leadLen, ctx, 'avoid');
      if (!isBeatingTrumpKill(cards, leadCards, ctx)) {
        const reason = annotateReason('垫牌', cards, [], trumpCards,
          throwCombo, leadLen, ctx, position, tmWin, false, 'noKill');
        return { cards, reason };
      }
    }
    const killMode = throwKillMode(throwCombo, ctx, leadCards);
    // 第四家：对手大 + 无分墩 + 抢来无牌可领 → 不抢（垫不起则照常毙）
    const declined = probeDeclineKill(
      hand, leadCards, throwCombo, leadLen, ctx, position, tmWin, trumpCards, { killMode });
    if (declined) return declined;
    return trumpKill(trumpCards, hand, leadCards, throwCombo, leadLen, ctx, position, tmWin,
      { killMode });
  }

  // Not enough trump to kill — discard. Pass the throw combo for canAddPoints.
  const throwCombo = classifyCombo(leadCards, ctx);
  return discardNonTrump(hand, leadLen, ctx, position, tmWin, throwCombo);
}
