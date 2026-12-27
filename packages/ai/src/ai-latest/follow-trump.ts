/**
 * AI follow-trump strategy — following trump leads, trump killing, and
 * NT (no-trump) trump following.
 */
import type { Card, ComboClass } from '../types.js';
import { Rank, Suit, cardPointsFromRank, isPointRank } from '../types.js';
import { isTrump, getEffectiveRank } from '../model.js';
import { findAllPairs, detectTractors } from '../pattern/index.js';
import { compareTwo, matchPattern } from '../comparing/index.js';
import type { AIContext } from './types.js';
import {
  canBeat, maxCardT, discardSort,
  levelSingleTiebreak, sortPreferLevelSingle,
} from './utils.js';
import { selectAvoid } from './avoid-ladder.js';
import { isOnlyLegalPlay } from '../following/index.js';
import { findThrowableOffSuitCombos } from './throw-detector.js';
import { annotateReason } from './reason.js';
import {
  pairKillSort, discardNonTrump, padWithDiscards,
  canAddPointsWithProvenUnbeatable, secondShouldAvoidFollowing, secondTrickIsProvenUnbeatable, isMaxPattern, tryMatchTractorSlots,
  attackerNearThreshold, attackerScoreAfterTrick, attackerTier,
  analyzePairStructure, pickTractorSplitPair, selectAvoidPairSlots,
  type PairSplitMode,
} from './helpers.js';
import {
  hasStrongFollowUp, hasStrongFollowUpAfter, visibleTrickPoints, leadHasPoints, defense80,
  pickDiscards, secondShouldAvoid, minEff, maxEff,
  selectAddOrFullFillers, fullAddCrossesTier,
  unitize, catOf, aceEff, pickTrumpByTier,
} from './position-policy.js';
import { planFullCards } from './add-planner.js';
import {
  isThirdPairAddLead, selectThirdPairAddPairs,
} from './third-pair-add.js';

// ---- Kill mode ----

/** 毙牌力度：auto=按档位选牌（单张见 pickTrumpByTier；对子/拖拉机见 trumpKill 各分支）；
 *  max=最大主牌毙；a-or-max=不小于A的最小主牌毙（没有则最大）；min=V1 最小能盖档。 */
export type KillMode = 'auto' | 'max' | 'a-or-max' | 'min';

/** 同花色同点数的另一张牌（对子成员判定，与 open 保结构档位一致）。 */
function hasPairPartner(pool: Card[], c: Card): boolean {
  return pool.some(x => x.id !== c.id && x.suit === c.suit && x.rank === c.rank);
}

/**
 * 第二家 <=15 张、单张吊主盖不过且未触发避分（open 路径，非避分场景）：
 * 按计划 0.1「open 保持原样」保留原有保结构选牌，不套用避分梯子：
 * A 以下单张 → A 以下独立对 → A 以下拖拉机 → A 及以上，同档取最小。
 */
function pickSecondOpenTrumpSingle(pool: Card[], ctx: AIContext): Card {
  const tractorIds = new Set(detectTractors(pool, ctx).flat().map(c => c.id));
  const tier = (c: Card): number => {
    if (getEffectiveRank(c, ctx) >= aceEff(ctx)) return 4;
    if (tractorIds.has(c.id)) return 3;
    return hasPairPartner(pool, c) ? 2 : 1;
  };
  const sorted = [...pool].sort((a, b) =>
    (tier(a) - tier(b))
    || (getEffectiveRank(a, ctx) - getEffectiveRank(b, ctx))
    || levelSingleTiebreak(a, b, pool, ctx));
  return sorted[0];
}

/** 第四家队友大时单张主牌加分：档位候选与 full 候选按实际 40 台阶比较。 */
function pickFourthTrumpAddSingle(
  pool: Card[], myTrump: Card[], ctx: AIContext, leadCombo: ComboClass,
): Card {
  const tier = pickTrumpByTier(pool, 'fourth', ctx) ?? pool[0];
  if (!ctx.isAttacker) return tier;
  const full = planFullCards(pool, 1, ctx, { hand: myTrump });
  return full.length > 0 && fullAddCrossesTier(ctx, leadCombo, [tier], full) ? full[0] : tier;
}

/**
 * 第四家单张主牌加分：add/full 选出 0 分时，优先出不成对的副级牌分单张
 * （常主，级 10/K）。级 5 与主级牌仍按原梯子后置；常主对子不拆。
 */
function preferOffSuitLevelPointSingle(
  current: Card | undefined, myTrump: Card[], ctx: AIContext,
): Card | undefined {
  if (!current || cardPointsFromRank(current.rank) > 0) return current;
  const trumpSuit = ctx.trumpSuit;
  if (trumpSuit === null) return current;
  if (ctx.level !== Rank.Ten && ctx.level !== Rank.King) return current;
  const cands = myTrump.filter(c =>
    c.rank === ctx.level
    && cardPointsFromRank(c.rank) === 10
    && c.suit !== trumpSuit
    && !hasPairPartner(myTrump, c));
  if (cands.length === 0) return current;
  cands.sort(discardSort(true, ctx, myTrump, ctx));
  return cands[0];
}

/** 同有效点数平局时的取牌方向：单张先于对子/拖拉机成员（不拆结构）。
 *  `singles` 必须由**整手主牌** unitize 得到——对过滤后的能盖池判定，
 *  会把「拖拉机里只有一张能盖」的牌误当单张。 */
function pickMinEffPreferSingle(cards: Card[], ctx: AIContext, singles: Set<string>): Card {
  const best = minEff(cards, ctx);
  return cards.find(c => getEffectiveRank(c, ctx) === getEffectiveRank(best, ctx)
    && singles.has(c.id)) ?? best;
}

function pickMaxEffPreferSingle(cards: Card[], ctx: AIContext, singles: Set<string>): Card {
  const best = maxEff(cards, ctx);
  return cards.find(c => getEffectiveRank(c, ctx) === getEffectiveRank(best, ctx)
    && singles.has(c.id)) ?? best;
}


/** 毙牌选牌的分牌值：10/K=10 分、5=5 分（级牌除外——常主只在跨 40 分台阶时出）。 */
function killPointVal(c: Card, ctx: AIContext): number {
  return c.rank === ctx.level ? 0 : cardPointsFromRank(c.rank);
}

/** 第四家加分口径的分牌值：级牌（常主）的 5/10/K 也计分。
 *  用于「第四家身后无人、赢墩后取最高分」：常主分牌同样能加分，不能按保底档跳过。 */
function addPointVal(c: Card): number {
  return cardPointsFromRank(c.rank);
}

/** 第1条毙牌三档：有强牌(拖拉机/可甩副牌)用最大主牌毙；
 *  墩含分用不小于A的主牌毙；其他按档位选（see pickTrumpByTier）。 */
export function rule1KillMode(
  position: string, _tmWin: boolean, leadCombo: ComboClass, ctx: AIContext,
  hand: Card[], leadCards: Card[],
): KillMode {
  // V1：第二/三家对副牌对子/拖拉机领出缺门能毙 → 一律最小能盖档（不看强后续/含分）。
  if ((position === 'second' || position === 'third')
      && (leadCombo.type === 'pair' || leadCombo.type === 'tractor')) {
    return 'min';
  }
  if (hasStrongFollowUp(hand, ctx)) return 'max';
  if (leadHasPoints(leadCombo, ctx)) return 'a-or-max';
  return 'auto';
}

/** 毙甩牌：只含单张 → 80 防御用最大、否则不小于A；含对/拖拉机 →
 *  已出含分用最大能毙、否则最小能毙（看最长子牌型）。 */
export function throwKillMode(leadCombo: ComboClass, ctx: AIContext, leadCards: Card[]): KillMode {
  if (leadCombo.pairCount === 0 && !leadCombo.hasTractor) {
    return defense80(ctx, leadCards) ? 'max' : 'a-or-max';
  }
  return visibleTrickPoints(ctx, leadCards) > 0 ? 'max' : 'auto';
}

// ---- Follow trump lead ----

export function followTrumpLead(
  hand: Card[],
  leadCards: Card[],
  leadCombo: ComboClass,
  ctx: AIContext,
  position: string,
  tmWin: boolean,
  forceAvoid = false,
): { cards: Card[]; reason: string } {
  const leadLen = leadCards.length;
  const myTrump = hand.filter(c => isTrump(c, ctx));

  // Fast path: only one legal play — skip strategy, play forced cards.
  if (myTrump.length === leadLen && isOnlyLegalPlay(myTrump, leadLen, leadCombo, ctx)) {
    const sorted = [...myTrump].sort((a, b) => getEffectiveRank(a, ctx) - getEffectiveRank(b, ctx));
    const cards = sorted.slice(0, leadLen);
    let baseReason: string;
    if (!matchPattern(leadCards, cards, ctx)) {
      baseReason = '垫同花色';
    } else {
      const bestCards = ctx.bestSoFar ? ctx.bestSoFar.cards : leadCards;
      const beating = compareTwo(bestCards, cards, leadCards, ctx) === 'second';
      baseReason = beating ? '同花色出大' : '同花色出小';
    }
    const reason = annotateReason(baseReason, cards, myTrump, myTrump,
      leadCombo, leadLen, ctx, position, tmWin, false, 'none');
    return { cards, reason };
  }

  // NT special handling for trump follow
  if (ctx.trumpSuit === null && ctx.ntState) {
    return followNTTrumpLead(hand, leadCards, leadLen, leadCombo, ctx, position, tmWin, forceAvoid);
  }

  // Use bestSoFar's max rank (not leadMax) — someone may have already beaten the lead.
  const bs = ctx.bestSoFar;
  const currentMax = bs && bs.cards.length > 0
    ? Math.max(...bs.cards.map(c => getEffectiveRank(c, ctx)))
    : Math.max(...leadCards.map(c => getEffectiveRank(c, ctx)));

  if (leadLen === 1) {
    // Single trump lead
    if (myTrump.length > 0) {
      const canBeatCards = myTrump.filter(c => getEffectiveRank(c, ctx) > currentMax);

      if (position === 'second') {
        // 第3条：出最小主牌（不一定盖过）；能盖过且有拖拉机或可甩副牌 → 出最大主牌；
        // 「能盖过」是前提：盖不过时本墩必输，出最大主牌只会白送大牌（还可能拆对/拆拖拉机），
        // 没有抢权收益。强后续必须在打出最大主牌后仍存在（自指排除）。
        if (canBeatCards.length > 0 && hasStrongFollowUp(hand, ctx)) {
          canBeatCards.sort((a, b) => (getEffectiveRank(b, ctx) - getEffectiveRank(a, ctx))
            || levelSingleTiebreak(a, b, myTrump, ctx));
          if (hasStrongFollowUpAfter(hand, [canBeatCards[0]], ctx)) {
            const cards = [canBeatCards[0]];
            const reason = annotateReason('同花色出大', cards, myTrump, myTrump,
              leadCombo, 1, ctx, position, tmWin, false, 'none');
            return { cards, reason };
          }
        }
        // 盖不过：触发避分走 2.5 梯子（主牌 5–10 档）；<=15 未触发避分为 open 路径保持原样。
        const trickPts = visibleTrickPoints(ctx, leadCards);
        const handAvoid = secondShouldAvoid(hand);
        const provenAvoid = !handAvoid && secondTrickIsProvenUnbeatable(leadCombo, ctx);
        const chosen = (hand.length <= 15 && !handAvoid && !provenAvoid)
          ? pickSecondOpenTrumpSingle(myTrump, ctx)
          : (selectAvoid(myTrump, 1, ctx, { visiblePoints: trickPts })[0] ?? myTrump[0]);
        const cards = [chosen];
        const intent = (handAvoid || provenAvoid) ? 'avoid' : 'none';
        const reason = annotateReason('同花色出小', cards, myTrump, myTrump,
          leadCombo, 1, ctx, position, tmWin, false, intent);
        return { cards, reason };
      }

      if (position === 'third') {
        // 第4条：出A或更大且盖过前两家；有强牌 → 最大能盖；
        // 有分 → 主级牌或更大；盖不过 → 最小主牌且不加分
        if (canBeatCards.length > 0) {
          // 同有效点数平局时单张先于对子/拖拉机成员（仅打破平局，不改点数选择）。
          // 结构按整手主牌判定，见 pickMinEffPreferSingle 注释。
          const singles = new Set(
            unitize(myTrump, ctx).filter(u => u.kind === 'single')
              .flatMap(u => u.cards.map(c => c.id)),
          );
          // 强后续须在打出最大主牌后仍存在（自指排除），否则回退到非强后续分支。
          const strongPick = hasStrongFollowUp(hand, ctx)
            ? pickMaxEffPreferSingle(canBeatCards, ctx, singles)
            : null;
          let chosen: Card;
          if (strongPick && hasStrongFollowUpAfter(hand, [strongPick], ctx)) {
            chosen = strongPick;
          } else if (visibleTrickPoints(ctx, leadCards) > 0) {
            const lvlEff = getEffectiveRank(
              { suit: ctx.trumpSuit ?? Suit.Spades, rank: ctx.level as Rank, isJoker: false, id: '' } as Card, ctx);
            const lvlOrBigger = canBeatCards.filter(c => getEffectiveRank(c, ctx) >= lvlEff);
            chosen = lvlOrBigger.length > 0
              ? pickMinEffPreferSingle(lvlOrBigger, ctx, singles)
              : pickMaxEffPreferSingle(canBeatCards, ctx, singles);
          } else {
            const big = canBeatCards.filter(c => getEffectiveRank(c, ctx) >= aceEff(ctx));
            chosen = big.length > 0
              ? pickMinEffPreferSingle(big, ctx, singles)
              : pickMaxEffPreferSingle(canBeatCards, ctx, singles);
          }
          const cards = [chosen];
          const reason = annotateReason('同花色出大', cards, myTrump, myTrump,
            leadCombo, 1, ctx, position, tmWin, false, 'none');
          return { cards, reason };
        }
        // 盖不过前两家：避分选牌统一走 2.5 梯子；队友大且可加分走 add/full 候选比较。
        const trickPts = visibleTrickPoints(ctx, leadCards);
        const addPoints = canAddPointsWithProvenUnbeatable(tmWin, position, leadCombo, ctx);
        const chosen = addPoints
          ? (selectAddOrFullFillers(myTrump, 1, ctx, leadCombo, { hand: myTrump }).cards[0] ?? myTrump[0])
          : (selectAvoid(myTrump, 1, ctx, { visiblePoints: trickPts })[0] ?? myTrump[0]);
        const cards = [chosen];
        const reason = annotateReason('同花色出小', cards, myTrump, myTrump,
          leadCombo, 1, ctx, position, tmWin, false, addPoints ? 'add' : 'avoid');
        return { cards, reason };
      }

      // Fourth / lead fallback: existing behavior
      if (canBeatCards.length > 0) {
        if (position === 'fourth' && tmWin) {
          // 队友已大：第四家不需要盖过。加分优先（出主牌分牌中档位最优的一张——
          // 该池不过滤 canBeatCards，加分优先于不盖队友）；
          // 没分可加 → 出不盖过队友的主牌（垫，让队友赢）；
          // 全部大于 currentMax（被迫盖）→ 出能盖中档位最优的，保留大牌。
          // 两池均按 pickTrumpByTier 档位取（保对/保拖拉机），不再裸取最小 eff。
          // 无主下主牌全是常主：非分常主落末档，分常主（级牌 rank 为 5/10/K）仍按
          // 分牌档——即同为分常主时单张先于拆对（同 rank 同分值，保对零代价）。
          const pointTrump = myTrump.filter(c => isPointRank(c.rank));
          if (pointTrump.length > 0) {
            const cards = [pickFourthTrumpAddSingle(pointTrump, myTrump, ctx, leadCombo)];
            const reason = annotateReason('同花色出大', cards, myTrump, myTrump,
              leadCombo, 1, ctx, position, tmWin, false, 'add');
            return { cards, reason };
          }
          const notBeating = myTrump.filter(c => getEffectiveRank(c, ctx) <= currentMax);
          const pool = notBeating.length > 0 ? notBeating : canBeatCards;
          const cards = [pickFourthTrumpAddSingle(pool, myTrump, ctx, leadCombo)];
          const reason = annotateReason(notBeating.length > 0 ? '同花色出小' : '同花色出大',
            cards, myTrump, myTrump, leadCombo, 1, ctx, position, tmWin, false, 'add');
          return { cards, reason };
        }
        if (position === 'fourth') {
          // 第四家、能盖过对手（墩上有分/无分统一）：
          // 最小能盖过是单张 → 出最小单张（显然）；同等级单张优先于对子（不拆对）。
          // 最小能盖过是对子 X → 按"加分不拆对的垫牌优先级"（add 模式类别）：
          //   X 类别 < 更大单张的类别 → 拆 X 出一张盖过；否则出更大单张保留对子。
          const units = unitize(myTrump, ctx)
            .filter(u => getEffectiveRank(u.card, ctx) > currentMax);
          const pairUnits = units.filter(u => u.kind === 'pair');
          const singleUnits = units.filter(u => u.kind === 'single');
          const pairMin = pairUnits.length
            ? Math.min(...pairUnits.map(u => getEffectiveRank(u.card, ctx))) : Infinity;
          const singleMin = singleUnits.length
            ? Math.min(...singleUnits.map(u => getEffectiveRank(u.card, ctx))) : Infinity;
          let chosen: Card;
          // 第四家盖过对手后身后无人：能赢的牌里先取分最高（10>K>5，级牌也计分），
          // 同分优先不拆对，再取最小。没有分牌时退回原有的“最小单张/不拆对”逻辑。
          const pointUnits = units.filter(u => addPointVal(u.card) > 0);
          if (pointUnits.length > 0) {
            chosen = [...pointUnits].sort((a, b) =>
              (addPointVal(b.card) - addPointVal(a.card))
              || ((a.kind === 'pair' ? 1 : 0) - (b.kind === 'pair' ? 1 : 0))
              || (getEffectiveRank(a.card, ctx) - getEffectiveRank(b.card, ctx)))[0].card;
          } else if (singleMin <= pairMin) {
            chosen = minEff(singleUnits.map(u => u.card), ctx);
          } else {
            const X = pairUnits.find(u => getEffectiveRank(u.card, ctx) === pairMin)!;
            const catX = catOf(X, 'add', ctx);
            const biggerSingles = singleUnits
              .filter(u => getEffectiveRank(u.card, ctx) > pairMin)
              .sort((a, b) => (catOf(a, 'add', ctx) - catOf(b, 'add', ctx))
                || (getEffectiveRank(a.card, ctx) - getEffectiveRank(b.card, ctx)));
            const Y = biggerSingles[0];
            chosen = (!Y || catX < catOf(Y, 'add', ctx)) ? X.card : Y.card;
          }
          const cards = [chosen];
          const reason = annotateReason('同花色出大', cards, myTrump, myTrump,
            leadCombo, 1, ctx, position, tmWin, false, 'beat_points');
          return { cards, reason };
        }
        // lead fallback（无位置信息）：最小 A 以上，否则最大（既有行为）
        const bigBeaters = canBeatCards.filter(c => getEffectiveRank(c, ctx) >= aceEff(ctx));
        if (bigBeaters.length > 0) {
          bigBeaters.sort((a, b) => (getEffectiveRank(a, ctx) - getEffectiveRank(b, ctx))
            || levelSingleTiebreak(a, b, myTrump, ctx));
          const cards = [bigBeaters[0]];
          const reason = annotateReason('同花色出大', cards, myTrump, myTrump,
            leadCombo, 1, ctx, position, tmWin, false, 'none');
          return { cards, reason };
        }
        canBeatCards.sort((a, b) => (getEffectiveRank(b, ctx) - getEffectiveRank(a, ctx))
          || levelSingleTiebreak(a, b, myTrump, ctx));
        const cards = [canBeatCards[0]];
        const reason = annotateReason('同花色出大', cards, myTrump, myTrump,
          leadCombo, 1, ctx, position, tmWin, false, 'none');
        return { cards, reason };
      }
      // 盖不过：第四家（对手大，不加分）/lead fallback
      const shouldAvoid = position === 'fourth' && !tmWin && !attackerNearThreshold(ctx, visibleTrickPoints(ctx, leadCards));
      const addPoints = !shouldAvoid && canAddPointsWithProvenUnbeatable(tmWin, position, leadCombo, ctx);
      let pickedAdd: Card | undefined;
      if (addPoints) {
        const picked = selectAddOrFullFillers(myTrump, 1, ctx, leadCombo, { hand: myTrump }).cards[0];
        pickedAdd = preferOffSuitLevelPointSingle(picked, myTrump, ctx);
      } else if (position === 'fourth') {
        // 必输墩垫主牌：统一避分梯子。
        const cards = [selectAvoid(myTrump, 1, ctx, {
          visiblePoints: visibleTrickPoints(ctx, leadCards),
        })[0] ?? myTrump[0]];
        const reason = annotateReason('同花色出小', cards, myTrump, myTrump,
          leadCombo, 1, ctx, position, tmWin, false,
          shouldAvoid ? 'avoid' : (addPoints ? 'add' : 'none'));
        return { cards, reason };
      } else {
        myTrump.sort((a, b) => (getEffectiveRank(a, ctx) - getEffectiveRank(b, ctx))
          || levelSingleTiebreak(a, b, myTrump, ctx));
      }
      const cards = [pickedAdd ?? myTrump[0]];
      const intent = shouldAvoid ? 'avoid' : (addPoints ? 'add' : 'none');
      const reason = annotateReason('同花色出小', cards, myTrump, myTrump,
        leadCombo, 1, ctx, position, tmWin, false, intent);
      return { cards, reason };
    }
    // No trump - discard
    // 只有 canAddPoints 允许时才加分：主牌单张/对子领出须 isTrumpMax，
    // 否则队友只是“暂时大”，第四家随时可盖过（如低主单张领出）。
    const nonTrump = hand.filter(c => !isTrump(c, ctx));
    const addPoints = canAddPointsWithProvenUnbeatable(tmWin, position, leadCombo, ctx);
    let forced: Card[];
    if (addPoints) {
      const picked = selectAddOrFullFillers(nonTrump, 1, ctx, leadCombo, {
        hand,
        padMode: true,
      }).cards;
      forced = picked.length > 0 ? picked : [hand[0]];
    } else {
      // 必输墩垫副牌：统一避分梯子
      const pool = nonTrump.length > 0 ? nonTrump : hand;
      forced = [selectAvoid(pool, 1, ctx, {
        visiblePoints: visibleTrickPoints(ctx, leadCards),
      })[0] ?? pool[0]];
    }
    const reason = annotateReason('垫牌', forced, [], [],
      leadCombo, leadLen, ctx, position, tmWin, false, 'none');
    return { cards: forced, reason };
  }

  // Multi-card trump lead - match pattern
  if (myTrump.length >= leadLen) {
    return matchTrumpPattern(hand, myTrump, leadCards, leadCombo, leadLen, ctx, position, tmWin, forceAvoid);
  }

  // Not enough trump - pad with discards
  return padWithDiscards(hand, myTrump, leadLen, ctx, tmWin, position, leadCombo, forceAvoid);
}

/** 对子总分（10/K=10 分、5=5 分；级牌为 5/10/K 时同样按分牌计）。 */
function pairPoints(p: Card[]): number {
  return p.reduce((s, c) => s + cardPointsFromRank(c.rank), 0);
}

/**
 * 第四家选能盖过的对子（对手大）：优先含最多分且能盖过的（分多在前，
 * 同分取最小能盖过）；尽量不拆拖拉机——拖拉机内的对子仅当外部能盖对子不足时使用。
 */
function pickBeatingPairsForFourth(
  beatingPairs: Card[][], myTrump: Card[], pairCount: number, ctx: AIContext,
): Card[][] {
  const tractors = detectTractors(myTrump, ctx);
  const inTractor = (p: Card[]) => tractors.some(t => t.some(c => c.id === p[0].id));
  const outside = beatingPairs.filter(p => !inTractor(p));
  const pool = outside.length >= pairCount ? outside : beatingPairs;
  pool.sort((a, b) => (pairPoints(b) - pairPoints(a))
    || (getEffectiveRank(a[0], ctx) - getEffectiveRank(b[0], ctx)));
  return pool.slice(0, pairCount);
}

interface FourthPairChoice {
  readonly cards: Card[];
  readonly full: boolean;
}

function isJokerPair(pair: Card[]): boolean {
  return pair[0].rank === Rank.SmallJoker || pair[0].rank === Rank.BigJoker;
}

/** 分对内部的加分偏好：10 > K > 5（同为 10 分时先出 10，保留 K）。 */
function fourthPointOrder(pair: Card[]): number {
  const rank = pair[0].rank;
  if (rank === Rank.Ten) return 0;
  if (rank === Rank.King) return 1;
  if (rank === Rank.Five) return 2;
  return 3;
}

/**
 * 第四家闲家、纯主牌对、本队能赢时的最终选对。
 *
 * add 候选：优先独立对；独立对里先分对（10 > K > 5），没有分对取最小。
 * 级牌对/王对默认保留，只有手里没有非常主对时才被迫使用。
 * full 候选：只从能跨过 add 候选台阶的非常主分对中选；没有才考虑
 * 级牌为 5/10/K 的级牌对。full 可以拆拖拉机，add 不拆。
 */
function chooseFourthTrumpPair(
  myPairs: Card[][],
  myTrump: Card[],
  leadCombo: ComboClass,
  ctx: AIContext,
  tmWin: boolean,
): FourthPairChoice | null {
  if (myPairs.length === 0) return null;

  const best = ctx.bestSoFar;
  const canWin = (pair: Card[]): boolean => tmWin || canBeat(pair, best, leadCombo.cards, ctx);
  const winners = myPairs.filter(canWin);
  if (winners.length === 0) return null;

  const structure = analyzePairStructure(myTrump, ctx);
  const inTractor = (pair: Card[]): boolean => structure.chainIndex.has(pair[0].id);
  const nonLevelNonJoker = (pair: Card[]): boolean =>
    pair[0].rank !== ctx.level && !isJokerPair(pair);
  const lowRank = (a: Card[], b: Card[]): number =>
    getEffectiveRank(a[0], ctx) - getEffectiveRank(b[0], ctx);
  const pointOrder = (a: Card[], b: Card[]): number =>
    fourthPointOrder(a) - fourthPointOrder(b) || lowRank(a, b);

  const nonSpecialWinners = winners.filter(nonLevelNonJoker);
  const levelWinners = winners.filter(p => p[0].rank === ctx.level);
  const addPool = nonSpecialWinners.length > 0
    ? nonSpecialWinners
    : levelWinners.length > 0 ? levelWinners : winners;

  const standalone = addPool.filter(p => !inTractor(p));
  let addCand: Card[];
  if (standalone.length > 0) {
    const pointStandalone = standalone.filter(p => isPointRank(p[0].rank));
    addCand = (pointStandalone.length > 0 ? pointStandalone : standalone)
      .slice()
      .sort(pointStandalone.length > 0 ? pointOrder : lowRank)[0];
  } else {
    addCand = pickTractorSplitPair(addPool, myTrump, ctx, 'add')
      ?? addPool.slice().sort(lowRank)[0];
  }
  if (!addCand || !canWin(addCand)) return null;

  const scoreOf = (pair: Card[]): number =>
    attackerScoreAfterTrick(ctx, leadCombo.cards, pair);
  const tierOf = (pair: Card[]): number => attackerTier(scoreOf(pair));
  const addTier = tierOf(addCand);

  const bestCrossing = (pool: Card[][]): Card[] | null => {
    const crossing = pool.filter(p => tierOf(p) > addTier);
    if (crossing.length === 0) return null;
    return crossing.slice().sort((a, b) => {
      const tierDiff = tierOf(b) - tierOf(a);
      if (tierDiff !== 0) return tierDiff;
      const scoreDiff = scoreOf(b) - scoreOf(a);
      if (scoreDiff !== 0) return scoreDiff;
      const tractorDiff = (inTractor(a) ? 1 : 0) - (inTractor(b) ? 1 : 0);
      if (tractorDiff !== 0) return tractorDiff;
      return pointOrder(a, b);
    })[0];
  };

  const nonLevelPoints = winners.filter(p =>
    nonLevelNonJoker(p) && isPointRank(p[0].rank));
  const levelIsPoint = ctx.level === Rank.Five
    || ctx.level === Rank.Ten || ctx.level === Rank.King;
  const levelPoints = levelIsPoint
    ? winners.filter(p => p[0].rank === ctx.level)
    : [];
  const fullCand = bestCrossing(nonLevelPoints) ?? bestCrossing(levelPoints);
  if (!fullCand || fullCand[0].id === addCand[0].id) {
    return { cards: addCand, full: false };
  }
  return { cards: fullCand, full: true };
}

/**
 * 拆拖拉机（2.4）在主牌对子槽上的实现。
 *
 * 只有当手里没有足够的独立主对、原选择里出现拖拉机对时才生效；独立对保持原选择，
 * 只替换被迫拆开的拖拉机对。外层“能盖就盖/是否加分”的决策不变：原出牌能盖过时，
 * 只在能盖的候选里选；最终仍需仍能盖过才采用。返回 null 表示保持原选择。
 *
 * 主牌拖拉机可跨组（王、级牌、主 A），结构与边缘对按 `detectTractors` 的有效大小判定。
 */
function pickTrumpSplitPairs(
  myPairs: Card[][],
  myTrump: Card[],
  leadCombo: ComboClass,
  ctx: AIContext,
  position: string,
  tmWin: boolean,
  hand: Card[],
  thirdNoSeize: boolean,
  original: Card[],
  /** 只生成该模式的候选（调用方自行与另一候选比较时使用）。 */
  onlyMode?: 'add' | 'full',
): Card[][] | null {
  const count = leadCombo.pairCount;
  if (count <= 0 || original.length !== count * 2) return null;
  const structure = analyzePairStructure(myTrump, ctx);
  if (structure.standalone.length >= count) return null;

  const best = ctx.bestSoFar;
  const anyBeat = (pair: Card[]): boolean => canBeat(pair, best, leadCombo.cards, ctx);
  const mustBeat = canBeat(original, best, leadCombo.cards, ctx);
  const addPoints = canAddPointsWithProvenUnbeatable(tmWin, position, leadCombo, ctx);

  const splitWithMode = (mode: PairSplitMode): Card[][] | null => {
    const remaining = myPairs.slice();
    const used = new Set<string>();
    const chosen: Card[][] = [];
    let needBeat = mustBeat;
    let replaced = false;

    for (let slot = 0; slot < count; slot++) {
      const pair = [original[slot * 2], original[slot * 2 + 1]];
      const inTractor = structure.chainIndex.has(pair[0].id);
      if (!inTractor) {
        chosen.push(pair);
        pair.forEach(c => used.add(c.id));
        const idx = remaining.findIndex(p => p[0].id === pair[0].id);
        if (idx >= 0) remaining.splice(idx, 1);
        continue;
      }

      const cardsLeft = myTrump.filter(c => !used.has(c.id));
      const pool = needBeat ? remaining.filter(anyBeat) : remaining;
      if (pool.length === 0) return null;
      const picked = pickTractorSplitPair(pool, cardsLeft, ctx, mode);
      if (!picked) return null;
      replaced = true;
      chosen.push(picked);
      picked.forEach(c => used.add(c.id));
      const idx = remaining.findIndex(p => p[0].id === picked[0].id);
      if (idx >= 0) remaining.splice(idx, 1);
      if (anyBeat(picked)) needBeat = false;
    }

    if (!replaced) return null;
    if (mustBeat && !canBeat(chosen.flat(), best, leadCombo.cards, ctx)) return null;
    return chosen;
  };

  if (onlyMode) return splitWithMode(onlyMode);
  // thirdNoSeize / second 的 open、avoid 顺序保持原样。
  if (thirdNoSeize) return splitWithMode('open');
  if (addPoints && (position === 'third' || position === 'fourth')) {
    const addCand = splitWithMode('add');
    if (!addCand) return null;
    if (!ctx.isAttacker) return addCand;
    const fullCand = splitWithMode('full');
    if (!fullCand) return addCand;
    return fullAddCrossesTier(ctx, leadCombo, addCand.flat(), fullCand.flat())
      ? fullCand : addCand;
  }
  const mode: PairSplitMode = (position === 'second'
      && !secondShouldAvoidFollowing(hand, leadCombo, ctx)) ? 'open'
    : addPoints ? 'add' : 'avoid';

  return splitWithMode(mode);
}

/**
 * 第三/四家跟主牌/NT 多张对子领出的加分选对（add/full 排序）：
 * 分对优先（10 > K > 5）→ 第三家不盖队友优先 → add 独立对优先/保拖拉机结构，
 * full 忽略拖拉机结构 → 最小有效点数。无点对时仍按最小非分对。
 * 只在加分（addPoints）路径调用；avoid/open 路径保持原逻辑。
 */
function pickTrumpAddPairs(
  myPairs: Card[][],
  count: number,
  ctx: AIContext,
  myTrump: Card[],
  leadCards: Card[],
  position: string,
  mode: 'add' | 'full',
): Card[][] {
  if (count <= 0 || myPairs.length === 0) return [];
  const tractorIds = mode === 'add'
    ? new Set(detectTractors(myTrump, ctx).flat().map(c => c.id))
    : new Set<string>();
  const best = ctx.bestSoFar;
  const rows = myPairs.map((pair, idx) => {
    const points = pairPoints(pair);
    return {
      pair,
      idx,
      hasPoints: points > 0,
      pointRank: fourthPointOrder(pair),
      safe: position !== 'third' || !best || !canBeat(pair, best, leadCards, ctx),
      inTractor: tractorIds.has(pair[0].id) || tractorIds.has(pair[1].id),
      rank: getEffectiveRank(pair[0], ctx),
    };
  });
  rows.sort((a, b) => {
    if (a.hasPoints !== b.hasPoints) return a.hasPoints ? -1 : 1;
    if (a.hasPoints && a.pointRank !== b.pointRank) return a.pointRank - b.pointRank;
    if (a.safe !== b.safe) return a.safe ? -1 : 1;
    if (a.inTractor !== b.inTractor) return a.inTractor ? 1 : -1;
    if (a.rank !== b.rank) return a.rank - b.rank;
    return a.idx - b.idx;
  });
  return rows.slice(0, Math.min(count, rows.length)).map(r => r.pair);
}

/** P1：第三家跟主牌含对（不含拖拉机）且第二家没盖过时的加分选牌。 */
function pickThirdPairAddTrumpFollow(
  myTrump: Card[],
  leadCards: Card[],
  leadCombo: ComboClass,
  leadLen: number,
  ctx: AIContext,
): { cards: Card[]; reason: string } {
  const myPairs = findAllPairs(myTrump);
  const pairCount = Math.min(myPairs.length, leadCombo.pairCount);
  let cards = selectThirdPairAddPairs(
    myPairs, pairCount, ctx, leadCombo, myTrump,
  ).pairs.flat();
  if (cards.length < leadLen) {
    const used = new Set(cards.map(c => c.id));
    const rest = myTrump.filter(c => !used.has(c.id));
    const visiblePoints = visibleTrickPoints(ctx, leadCards);
    const need = leadLen - cards.length;
    const fill = selectAddOrFullFillers(rest, need, ctx, leadCombo, {
      hand: myTrump,
      visiblePoints,
      fixedCards: cards,
    }).cards;
    cards = [...cards, ...fill].slice(0, leadLen);
  }
  const beating = canBeat(cards, ctx.bestSoFar, leadCards, ctx);
  const formsPair = findAllPairs(cards).length >= leadCombo.pairCount;
  const baseReason = leadCombo.type === 'throw' || (!formsPair && leadCombo.pairCount > 0)
    ? '垫同花色'
    : (beating ? '同花色出大' : '同花色出小');
  const reason = annotateReason(baseReason, cards, [], myTrump,
    leadCombo, leadLen, ctx, 'third', true, false, 'add');
  return { cards, reason };
}

export function matchTrumpPattern(
  hand: Card[],
  myTrump: Card[],
  leadCards: Card[],
  leadCombo: ComboClass,
  leadLen: number,
  ctx: AIContext,
  position: string,
  tmWin: boolean,
  forceAvoid = false,
): { cards: Card[]; reason: string } {
  // 第三家第5条：领出（队友）更大时，只有手里有拖拉机或可甩副牌才盖过抢权；
  // 无强牌不盖（出最小）。第二家大时能盖就盖。
  const thirdNoSeize = position === 'third' && tmWin && !hasStrongFollowUp(hand, ctx);

  // Already fully covered: try to use smallest matching pattern
  if (leadCombo.hasTractor) {
    const addPoints = canAddPointsWithProvenUnbeatable(tmWin, position, leadCombo, ctx);
    const shouldAvoidT = !addPoints
      && ((position === 'fourth' && !tmWin)
        || (position === 'second' && (secondShouldAvoidFollowing(hand, leadCombo, ctx) || forceAvoid))
        || (position === 'third' && !tmWin));
    const myTractors = detectTractors(myTrump, ctx);
    if (myTractors.length > 0) {
      // 含最多分且能盖过的优先（第四家能盖过对手）；同分取最小能盖过
      const tractorPoints = (t: Card[]) =>
        t.reduce((s, c) => s + cardPointsFromRank(c.rank), 0);
      // 加分：add 保拖拉机结构（按 add 策略取匹配段），full 可拆长拖拉机取最多分段；
      // 按实际 40 台阶比较，闲家 full 严格跨档才采用，庄家方只用 add。
      const runMatch = (mode: 'add' | 'full' | 'avoid' | undefined): Card[] | null => {
        const ptsStrat = mode === 'full' ? 'add-most-points' : mode;
        const matchOpts = mode === 'add' || mode === 'full'
          ? { remainder: mode, hand } : undefined;
        const tractors = myTractors.slice();
        const sortBy = (desc: boolean): void => {
          tractors.sort((a, b) => {
            const pd = tractorPoints(b) - tractorPoints(a);
            if (pd !== 0) return pd;
            const aMax = getEffectiveRank(maxCardT(a, ctx), ctx);
            const bMax = getEffectiveRank(maxCardT(b, ctx), ctx);
            return desc ? bMax - aMax : aMax - bMax;
          });
        };
        sortBy(false);
        let result = tryMatchTractorSlots(leadCombo, tractors, myTrump, leadLen, ctx, ptsStrat, matchOpts);
        if (result && !canBeat(result, ctx.bestSoFar, leadCards, ctx) && !thirdNoSeize
            && !(position === 'fourth' && tmWin)) {
          // Sort points-first, biggest-last to try finding a beating tractor
          sortBy(true);
          const alt = tryMatchTractorSlots(leadCombo, tractors, myTrump, leadLen, ctx, ptsStrat, matchOpts);
          if (alt && canBeat(alt, ctx.bestSoFar, leadCards, ctx)) result = alt;
        }
        return result;
      };
      let picked: Card[] | null;
      if (addPoints) {
        const addCand = runMatch('add');
        if (!ctx.isAttacker) {
          picked = addCand;
        } else {
          const fullCand = runMatch('full');
          picked = fullCand && addCand
            && fullAddCrossesTier(ctx, leadCombo, addCand, fullCand) ? fullCand : addCand;
          if (!picked) picked = fullCand;
        }
      } else {
        picked = runMatch(shouldAvoidT ? 'avoid' : undefined);
      }
      if (picked) {
        // 第四家 !addPoints（对手大）垫牌恒标注不加分
        const intent = addPoints ? 'add' : (shouldAvoidT ? 'avoid' : 'none');
        const beating = canBeat(picked, ctx.bestSoFar, leadCards, ctx);
        const isThrow = leadCombo.type === 'throw';
        const baseReason = isThrow ? '垫同花色' : (beating ? '同花色出大' : '同花色出小');
        const reason = annotateReason(baseReason, picked, [], myTrump,
          leadCombo, leadLen, ctx, position, tmWin, false, intent);
        return { cards: picked, reason };
      }
    }
    // No tractor - fill with pairs then singles. 避分时对子槽与剩余单张分别走 2.5 梯子；
    // 加分时先出分对；其余保持按大小升序（保留大牌）。
    const pairs = findAllPairs(myTrump);
    let chosen: Card[];
    let fillers: Card[];
    if (shouldAvoidT) {
      const trickPts = visibleTrickPoints(ctx, leadCards);
      const pairSlots = Math.min(pairs.length, Math.floor(leadLen / 2));
      chosen = selectAvoidPairSlots(pairs, pairSlots, ctx, myTrump, trickPts).flat();
      const used = new Set(chosen.map(c => c.id));
      const rest = myTrump.filter(c => !used.has(c.id));
      const need = Math.max(0, leadLen - chosen.length);
      fillers = selectAvoid(rest, need, ctx, { visiblePoints: trickPts });
    } else {
      let chosenPairs: Card[][];
      if (addPoints) {
        const pairSlots = Math.min(
          pairs.length,
          leadCombo.pairCount + leadCombo.tractors.reduce((s, t) => s + t.pairCount, 0),
          Math.floor(leadLen / 2),
        );
        const addPairs = pickTrumpAddPairs(
          pairs, pairSlots, ctx, myTrump, leadCards, position, 'add',
        );
        if (!ctx.isAttacker) {
          chosenPairs = addPairs;
        } else {
          const fullPairs = pickTrumpAddPairs(
            pairs, pairSlots, ctx, myTrump, leadCards, position, 'full',
          );
          chosenPairs = fullPairs.length > 0
            && fullAddCrossesTier(ctx, leadCombo, addPairs.flat(), fullPairs.flat())
            ? fullPairs : addPairs;
        }
      } else {
        pairKillSort(pairs, myTrump, ctx);
        chosenPairs = pairs;
      }
      chosen = chosenPairs.flat();
      const used = new Set(chosen.map(c => c.id));
      const rest = myTrump.filter(c => !used.has(c.id));
      if (addPoints) {
        // 主牌跟牌必须出主：剩余槽按 add/full 候选比较（已选对子为固定牌）。
        const need = Math.max(0, leadLen - chosen.length);
        fillers = need > 0
          ? selectAddOrFullFillers(rest, need, ctx, leadCombo, {
              hand: myTrump,
              fixedCards: chosen,
              visiblePoints: visibleTrickPoints(ctx, leadCards),
            }).cards
          : [];
      } else {
        rest.sort((a, b) => getEffectiveRank(a, ctx) - getEffectiveRank(b, ctx));
        fillers = rest;
      }
    }
    const cards = [...chosen, ...fillers].slice(0, leadLen);
    const intent = addPoints ? 'add' : (shouldAvoidT ? 'avoid' : 'none');
    const reason = annotateReason('垫同花色', cards, [], myTrump,
      leadCombo, leadLen, ctx, position, tmWin, false, intent);
    return { cards, reason };
  }

  if (leadCombo.pairCount > 0) {
    if (isThirdPairAddLead(tmWin, position, leadCombo)
        && myTrump.some(c => isPointRank(c.rank))) {
      return pickThirdPairAddTrumpFollow(myTrump, leadCards, leadCombo, leadLen, ctx);
    }
    const myPairs = findAllPairs(myTrump); pairKillSort(myPairs, myTrump, ctx);
    const addPt = tmWin && canAddPointsWithProvenUnbeatable(tmWin, position, leadCombo, ctx);
    const avoidCandidate = !addPt && (
      (position === 'second' && (secondShouldAvoidFollowing(hand, leadCombo, ctx) || forceAvoid))
      || (position === 'third' && !tmWin)
      || (position === 'fourth' && !tmWin)
    );
    // 第四家闲家、纯主牌对、本队能赢：add/full 两套最终候选，按实际台阶比较。
    const fourthPair = position === 'fourth' && ctx.isAttacker
      && leadCombo.type === 'pair' && leadCombo.pairCount === 1
      ? chooseFourthTrumpPair(myPairs, myTrump, leadCombo, ctx, tmWin)
      : null;
    let fourthFull = false;
    // Has points in trick → use biggest pair to beat
    const hasPoints = (ctx.bestSoFar && ctx.bestSoFar.cards.some(c => isPointRank(c.rank)))
      || leadCards.some(c => isPointRank(c.rank));
    // 第四家队友已大：不因场上有分而出最大对盖队友（加分走下面分牌对分支）
    if (hasPoints && !thirdNoSeize && !(position === 'fourth' && tmWin)) myPairs.sort((a, b) =>
      getEffectiveRank(b[0], ctx) - getEffectiveRank(a[0], ctx));
    let chosen = myPairs.slice(0, leadCombo.pairCount).flat();
    // If pair(s) cannot beat, try finding a pair that can.
    // For fourth position that can beat, prefer point-card pairs.
    // Third position with 领出大 and no strong follow-up: do not seize (keep smallest).
    const pairBeating = canBeat(chosen, ctx.bestSoFar, leadCards, ctx);
    // 第四家队友已大：不需要找能盖的对子盖队友
    if (!pairBeating && !thirdNoSeize && !(position === 'fourth' && tmWin)) {
      const beatingPairs = myPairs.filter(p => canBeat(p, ctx.bestSoFar, leadCards, ctx));
      if (beatingPairs.length >= leadCombo.pairCount) {
        if (position === 'fourth') {
          // 第四家能盖过对手：优先含最多分且能盖过的，然后最小能盖过的；尽量不拆拖拉机
          chosen = pickBeatingPairsForFourth(beatingPairs, myTrump, leadCombo.pairCount, ctx).flat();
        } else {
          beatingPairs.sort((a, b) => {
            if (hasPoints) return getEffectiveRank(b[0], ctx) - getEffectiveRank(a[0], ctx);
            return getEffectiveRank(a[0], ctx) - getEffectiveRank(b[0], ctx);
          });
          chosen = beatingPairs.slice(0, leadCombo.pairCount).flat();
        }
      } else if (hasPoints) {
        // 墩内有分但盖不过 → 出最小（恢复 pairKillSort 升序，规格：不能盖出最小）
        pairKillSort(myPairs, myTrump, ctx);
        chosen = myPairs.slice(0, leadCombo.pairCount).flat();
      }
    } else if (position === 'fourth' && !tmWin) {
      // Fourth can beat — prefer most points first, then smallest beating
      const beatingPairs = myPairs.filter(p => canBeat(p, ctx.bestSoFar, leadCards, ctx));
      if (beatingPairs.length >= leadCombo.pairCount) {
        chosen = pickBeatingPairsForFourth(beatingPairs, myTrump, leadCombo.pairCount, ctx).flat();
      }
    } else if (position === 'fourth') {
      // 第四家队友已大：分对不盖队友也要出（加分优先）。手工分对排序并入
      // pickTrumpAddPairs 的 add 候选；闲家的 add/full 跨档比较在下方第四家分支完成。
      const add = canAddPointsWithProvenUnbeatable(tmWin, position, leadCombo, ctx);
      if (add) {
        const addPairs = pickTrumpAddPairs(
          myPairs, leadCombo.pairCount, ctx, myTrump, leadCards, position, 'add',
        );
        if (addPairs.length >= leadCombo.pairCount) chosen = addPairs.flat();
      } else {
        const pointBeating = myPairs.filter(p =>
          isPointRank(p[0].rank) && canBeat(p, ctx.bestSoFar, leadCards, ctx));
        if (pointBeating.length >= leadCombo.pairCount) {
          pointBeating.sort((a, b) =>
            getEffectiveRank(a[0], ctx) - getEffectiveRank(b[0], ctx));
          chosen = pointBeating.slice(0, leadCombo.pairCount).flat();
        }
      }
    }
    if (fourthPair) {
      chosen = fourthPair.cards;
      fourthFull = fourthPair.full;
    } else if (avoidCandidate && !canBeat(chosen, ctx.bestSoFar, leadCards, ctx)) {
      // 避分对子槽：独立对走 2.5 梯子，需拆拖拉机时保留 2.4 结构规则。
      chosen = selectAvoidPairSlots(
        myPairs, leadCombo.pairCount, ctx, myTrump,
        visibleTrickPoints(ctx, leadCards),
      ).flat();
    } else if (position === 'fourth' && addPt && ctx.isAttacker) {
      // 第四家闲家加分：add（沿用分对/独立对优先 + 保拖拉机结构）与 full
      // （忽略拖拉机结构）两套最终对子候选，按实际 40 台阶比较。
      const addSplit = pickTrumpSplitPairs(myPairs, myTrump, leadCombo, ctx,
        position, tmWin, hand, thirdNoSeize, chosen, 'add');
      const addPairs = addSplit ? addSplit.flat() : chosen.slice();
      const fullPairs = pickTrumpAddPairs(
        myPairs, leadCombo.pairCount, ctx, myTrump, leadCards, position, 'full',
      ).flat();
      if (fullPairs.length > 0
          && fullAddCrossesTier(ctx, leadCombo, addPairs, fullPairs)) {
        chosen = fullPairs;
        fourthFull = true;
      } else {
        chosen = addPairs;
      }
    } else {
      // 2.4 拆拖拉机：主牌对子槽与副牌同一套选对规则。
      const splitPairs = pickTrumpSplitPairs(myPairs, myTrump, leadCombo, ctx,
        position, tmWin, hand, thirdNoSeize, chosen);
      if (splitPairs) chosen = splitPairs.flat();
    }
    if (chosen.length < leadLen) {
      const used = new Set(chosen.map(c => c.id));
      const rest = myTrump.filter(c => !used.has(c.id));
      // 避分时垫牌按第二家第 5 条主牌优先级（非分单 < 分单 < 非分对 < 分对 < A/级牌/王）：
      // 第二家 >15 张避分；第三家第二家大不能盖时避分（尽量不加分，与拖拉机分支一致）；
      // 第四家盖不过时避分。加分时先垫分牌，非分牌取最小（不拆对）。
      const avoidRest = !addPt
        && ((position === 'fourth' && !tmWin)
          || (position === 'second' && (secondShouldAvoidFollowing(hand, leadCombo, ctx) || forceAvoid))
          || (position === 'third' && !tmWin));
      if (addPt) {
        const need = leadLen - chosen.length;
        const addCards = [...rest]
          .sort(discardSort(true, ctx, rest, ctx, need)).slice(0, need);
        let cards = addCards;
        if (ctx.isAttacker && need > 0) {
          const fullCards = planFullCards(rest, need, ctx, { hand: myTrump });
          if (fullCards.length > 0
              && fullAddCrossesTier(ctx, leadCombo, addCards, fullCards, chosen)) {
            cards = fullCards;
          }
        }
        chosen.push(...cards);
      } else {
        if (avoidRest) {
          const need = leadLen - chosen.length;
          chosen.push(...selectAvoid(rest, need, ctx, {
            visiblePoints: visibleTrickPoints(ctx, leadCards),
          }));
        } else {
          rest.sort((a, b) => getEffectiveRank(a, ctx) - getEffectiveRank(b, ctx));
          chosen.push(...rest.slice(0, leadLen - chosen.length));
        }
      }
    }
    const cards = chosen.slice(0, leadLen);
    const formsPair = findAllPairs(cards).length >= leadCombo.pairCount;
    const beating = canBeat(cards, ctx.bestSoFar, leadCards, ctx);
    // 4th position should only avoid if we CANNOT beat (otherwise we're winning)
    // second: avoid by hand size (>15); third: avoid when cannot beat.
    const shouldAvoid = ((position === 'fourth' && !tmWin && !beating)
      || (position === 'second' && secondShouldAvoidFollowing(hand, leadCombo, ctx))
      || (position === 'third' && !tmWin && !beating)) && !attackerNearThreshold(ctx, visibleTrickPoints(ctx, leadCards));
    let baseReason: string;
    if (leadCombo.type === 'throw') {
      baseReason = '垫同花色';
    } else if (!formsPair && leadCombo.pairCount > 0) {
      baseReason = '垫同花色';
    } else {
      baseReason = beating ? '同花色出大' : '同花色出小';
    }
    const intent = addPt ? 'add' : (shouldAvoid ? 'avoid' : 'none');
    let reason = annotateReason(baseReason, cards, myTrump, myTrump,
      leadCombo, leadLen, ctx, position, tmWin, false, intent);
    if (fourthFull) reason += '（全力加分：跨 40 台阶）';
    return { cards, reason };
  }

  // Pure singles: play smallest trump
  // 第二家甩主牌：垫牌（按手牌数避分，已证明不可盖时避分）；第三家甩主牌：垫牌优先加分；
  // 第四家：队友大加分，否则避分（恒标注）。
  let cards2: Card[];
  let intent2: 'add' | 'avoid' | 'none' = 'none';
  if (position === 'second') {
    const avoid2 = secondShouldAvoidFollowing(hand, leadCombo, ctx) || forceAvoid;
    cards2 = pickDiscards(myTrump, leadLen, ctx, avoid2 ? 'avoid' : 'open', {
      visiblePoints: visibleTrickPoints(ctx, leadCards),
    });
    intent2 = avoid2 ? 'avoid' : 'none';
  } else if (position === 'third') {
    cards2 = selectAddOrFullFillers(myTrump, leadLen, ctx, leadCombo, { hand: myTrump }).cards;
    intent2 = 'add';
  } else {
    const addPoints = canAddPointsWithProvenUnbeatable(tmWin, position, leadCombo, ctx);
    if (addPoints) {
      cards2 = selectAddOrFullFillers(myTrump, leadLen, ctx, leadCombo, { hand: myTrump }).cards;
      intent2 = 'add';
    } else {
      cards2 = selectAvoid(myTrump, leadLen, ctx, {
        visiblePoints: visibleTrickPoints(ctx, leadCards),
      });
      intent2 = position === 'fourth' ? 'avoid' : 'none';
    }
  }
  const reason2 = annotateReason('垫同花色', cards2, [], myTrump,
    leadCombo, leadLen, ctx, position, tmWin, false, intent2);
  return { cards: cards2, reason: reason2 };
}

// ---- Trump kill ----

/**
 * 这组牌是否构成"真正盖过当前最大"的毙牌：全主 + 牌型匹配领出 + 盖过当前最大。
 * 当前最大非主牌时，匹配牌型的主牌必然盖过；当前最大是主牌时要求 compareTwo 判胜。
 *
 * 用途一：第四家"不抢无分墩"把 `trumpKill` 的建议出牌分类成"真毙 / 否则垫牌"；
 * 用途二：`finishTeammateWin` 判断队友已大时自己是否在盖毙（那里额外要求已有的最大
 * 是主牌，即 overkill）。
 */
export function isBeatingTrumpKill(
  cards: Card[], leadCards: Card[], ctx: AIContext,
): boolean {
  if (cards.length === 0 || cards.length !== leadCards.length) return false;
  if (!cards.every(c => isTrump(c, ctx))) return false;
  if (!matchPattern(leadCards, cards, ctx)) return false;
  const bs = ctx.bestSoFar;
  if (!bs || bs.cards.length === 0) return true;
  if (!bs.cards.some(c => isTrump(c, ctx))) return true;
  return compareTwo(bs.cards, cards, leadCards, ctx) === 'second';
}

/** Check whether our trump kill actually beats the current best play. */
function canTrumpKillBeat(killCards: Card[], leadCards: Card[], ctx: AIContext): boolean {
  const bs = ctx.bestSoFar;
  if (!bs || bs.cards.length === 0) return true;
  if (!bs.cards.some(c => isTrump(c, ctx))) return true;
  return compareTwo(bs.cards, killCards, leadCards, ctx) === 'second';
}

/** Whether someone before us has already killed with trump — we must overkill. */
function isOverkill(ctx: AIContext): boolean {
  const bs = ctx.bestSoFar;
  return !!(bs && bs.cards.length > 0 && bs.cards.some(c => isTrump(c, ctx)));
}

function trumpKillSingle(
  trumpCards: Card[],
  nonTrump: Card[],
  ctx: AIContext,
  position: string,
  tmWin: boolean,
  leadCombo: ComboClass,
  killMode: KillMode,
): { cards: Card[]; reason: string } {
  const overkill = isOverkill(ctx);
  // 第四家身后无人可盖毙，加分安全：按档位取，分牌档优先；第二/三家身后有人，
  // 加分会冒被盖毙抢分的风险，只保对/保拖拉机、不区分分牌与非分
  const isFourth = position === 'fourth';

  function killReason(cards: Card[], base: string): string {
    // 盖毙 always uses beat_points; 用主牌毙 uses tmWin to decide.
    const intent = base === '盖毙' ? 'beat_points' : (tmWin ? 'add' : 'beat_points');
    return annotateReason(base, cards, [], trumpCards,
      leadCombo, 1, ctx, position, tmWin, true, intent);
  }

  if (overkill) {
    const bestRank = Math.max(...ctx.bestSoFar!.cards.map(c => getEffectiveRank(c, ctx)));
    const canBeatCards = trumpCards.filter(c => getEffectiveRank(c, ctx) > bestRank);
    if (canBeatCards.length > 0) {
      const chosen = killMode === 'max' ? maxEff(canBeatCards, ctx, trumpCards)
        : killMode === 'a-or-max'
          ? (canBeatCards.some(c => getEffectiveRank(c, ctx) >= aceEff(ctx))
              ? minEff(canBeatCards.filter(c => getEffectiveRank(c, ctx) >= aceEff(ctx)), ctx, trumpCards)
              : maxEff(canBeatCards, ctx, trumpCards))
          // 盖毙 auto：在能盖过的牌里按档位取（第四家=分牌档优先，第二/三家=保对/保拖拉机）
          : pickTrumpByTier(canBeatCards, isFourth ? 'fourth' : 'mid', ctx) ?? canBeatCards[0];
      return { cards: [chosen], reason: killReason([chosen], '盖毙') };
    }
    // 盖不过恒标注不加分（第四家）
    if (nonTrump.length > 0) {
      const chosen = tmWin
        ? (nonTrump.sort(discardSort(true, ctx, nonTrump, ctx)), nonTrump[0])
        : (selectAvoid(nonTrump, 1, ctx, {
            visiblePoints: visibleTrickPoints(ctx, leadCombo.cards),
          })[0] ?? nonTrump[0]);
      const cards = [chosen];
      const reason = annotateReason('盖不过，垫副牌', cards, [], trumpCards,
        leadCombo, 1, ctx, position, tmWin, true, 'avoid');
      return { cards, reason };
    }
    // 垫主牌：同点数级牌优先不成对的单张（不拆对）。
    const cards = [sortPreferLevelSingle(trumpCards, ctx)[0]];
    const reason = annotateReason('盖不过，垫主牌', cards, [], trumpCards,
      leadCombo, 1, ctx, position, tmWin, true, 'avoid');
    return { cards, reason };
  }

  // First kill (bestSoFar is off-suit or none)
  let chosen: Card;
  if (killMode === 'max') {
    chosen = maxEff(trumpCards, ctx, trumpCards);
  } else if (killMode === 'a-or-max') {
    const big = trumpCards.filter(c => getEffectiveRank(c, ctx) >= aceEff(ctx));
    chosen = big.length > 0 ? minEff(big, ctx, trumpCards) : maxEff(trumpCards, ctx, trumpCards);
  } else {
    // auto：第四家按档位取（分牌单张 > 拆分牌散对 > A以下非分单张 > A以下非分散对
    // > 含分拖拉机 > 不含分拖拉机 > A和常主），本墩有无分一律先看分牌档；
    // 第二/三家取保对/保拖拉机后的 A 以下单张（不区分分牌与非分）。
    chosen = pickTrumpByTier(trumpCards, isFourth ? 'fourth' : 'mid', ctx) ?? trumpCards[0];
  }
  return { cards: [chosen], reason: killReason([chosen], '用主牌毙') };
}

export function trumpKill(
  trumpCards: Card[],
  hand: Card[],
  leadCards: Card[],
  leadCombo: ComboClass,
  leadLen: number,
  ctx: AIContext,
  position: string,
  tmWin: boolean,
  opts?: { killMode?: KillMode; forceAvoid?: boolean },
): { cards: Card[]; reason: string } {
  const killMode = opts?.killMode ?? 'auto';
  const forceAvoid = opts?.forceAvoid === true;
  const nonTrump = hand.filter(c => !isTrump(c, ctx));
  // 第四家身后无人可盖毙，加分安全：毙牌/盖毙优先选分牌；第二/三家保持最小
  const isFourth = position === 'fourth';

  const hasPoints = leadCards.some(c => isPointRank(c.rank))
    || (ctx.bestSoFar && ctx.bestSoFar.cards.some(c => isPointRank(c.rank))) || false;

  /** Annotate a trump-kill reason: tmWin → add, otherwise beat_points. */
  function killReason(cards: Card[], base: string): string {
    const intent = tmWin ? 'add' : 'beat_points';
    return annotateReason(base, cards, [], trumpCards,
      leadCombo, leadLen, ctx, position, tmWin, true, intent);
  }

  if (leadLen === 1) {
    return trumpKillSingle(trumpCards, nonTrump, ctx, position, tmWin, leadCombo, killMode);
  }

  const overkill = isOverkill(ctx);

  if (leadCombo.hasTractor) {
    const myTractors = detectTractors(trumpCards, ctx);
    if (myTractors.length > 0) {
      myTractors.sort((a, b) => {
        const aMax = getEffectiveRank(maxCardT(a, ctx), ctx);
        const bMax = getEffectiveRank(maxCardT(b, ctx), ctx);
        return aMax - bMax;
      });
      if (killMode === 'max' || killMode === 'a-or-max') {
        myTractors.sort((a, b) => {
          const aMax = getEffectiveRank(maxCardT(a, ctx), ctx);
          const bMax = getEffectiveRank(maxCardT(b, ctx), ctx);
          return bMax - aMax;
        });
      } else if (hasPoints && !overkill && killMode !== 'min') {
        myTractors.reverse();
      }
      let picked = tryMatchTractorSlots(leadCombo, myTractors, trumpCards, leadLen, ctx,
        overkill ? 'add' : undefined); // 盖毙：最长子牌型分最多优先，否则最小能盖
      if (picked && !canTrumpKillBeat(picked, leadCards, ctx)) {
        myTractors.reverse();
        const alt = tryMatchTractorSlots(leadCombo, myTractors, trumpCards, leadLen, ctx,
          overkill ? 'add' : undefined);
        if (alt && canTrumpKillBeat(alt, leadCards, ctx)) picked = alt;
      }
      if (picked && canTrumpKillBeat(picked, leadCards, ctx)) {
        const reason = killReason(picked, overkill ? '盖毙' : '用主牌毙');
        return { cards: picked, reason };
      }
    }
    return discardNonTrump(hand, leadLen, ctx, position, tmWin, leadCombo, forceAvoid);
  }

  if (leadCombo.pairCount > 0) {
    const myPairs = findAllPairs(trumpCards);
    pairKillSort(myPairs, trumpCards, ctx);
    if (killMode === 'max' || killMode === 'a-or-max') {
      myPairs.sort((a, b) =>
        getEffectiveRank(b[0], ctx) - getEffectiveRank(a[0], ctx));
    } else if (overkill) {
      if (isFourth) {
        // 盖毙（规格 2.3 第 3 条·第四家毙牌）：对子槽位要盖过对方最大的对应子牌型——能盖过对方
        // 大对的在前（分最多优先，否则最小能盖），其余按分最多、最小
        const bestPairs = ctx.bestSoFar ? findAllPairs(ctx.bestSoFar.cards) : [];
        const bestPairMax = bestPairs.length > 0
          ? Math.max(...bestPairs.map(p => getEffectiveRank(p[0], ctx))) : -Infinity;
        myPairs.sort((a, b) => {
          const aBeats = getEffectiveRank(a[0], ctx) > bestPairMax ? 0 : 1;
          const bBeats = getEffectiveRank(b[0], ctx) > bestPairMax ? 0 : 1;
          if (aBeats !== bBeats) return aBeats - bBeats;
          const d = killPointVal(b[0], ctx) - killPointVal(a[0], ctx);
          if (d !== 0) return d;
          return getEffectiveRank(a[0], ctx) - getEffectiveRank(b[0], ctx);
        });
      } else {
        // 第二/三家盖毙：最小能盖（身后有人，不冒加分风险）
        myPairs.sort((a, b) =>
          getEffectiveRank(a[0], ctx) - getEffectiveRank(b[0], ctx));
      }
    } else if (isFourth) {
      // 第四家毙牌优先选分牌：独立对优先（不拆拖拉机），再分对优先
      // （10>K>5，级牌也计分，同分取小），无分取最小
      const tractorIds = new Set(detectTractors(trumpCards, ctx).flat().map(c => c.id));
      myPairs.sort((a, b) => {
        const aTr = tractorIds.has(a[0].id) ? 1 : 0;
        const bTr = tractorIds.has(b[0].id) ? 1 : 0;
        if (aTr !== bTr) return aTr - bTr;
        const d = addPointVal(b[0]) - addPointVal(a[0]);
        if (d !== 0) return d;
        return getEffectiveRank(a[0], ctx) - getEffectiveRank(b[0], ctx);
      });
    } else {
      // 第二/三家：保持原行为（最小优先，墩含分时反转取大）；V1 min 不反转
      pairKillSort(myPairs, trumpCards, ctx);
      if (hasPoints && killMode !== 'min') myPairs.reverse();
    }
    if (myPairs.length >= leadCombo.pairCount) {
      let chosen = myPairs.slice(0, leadCombo.pairCount).flat();
      if (!canTrumpKillBeat(chosen, leadCards, ctx)) {
        const beatingPairs = myPairs.filter(p => canTrumpKillBeat(p, leadCards, ctx));
        if (beatingPairs.length >= leadCombo.pairCount) {
          beatingPairs.sort((a, b) =>
            getEffectiveRank(a[0], ctx) - getEffectiveRank(b[0], ctx));
          if (killMode === 'max' || killMode === 'a-or-max') {
            beatingPairs.reverse();
          } else if (isFourth) {
            // 第四家：分最多优先（级牌也计分），否则最小能盖
            beatingPairs.sort((a, b) =>
              (addPointVal(b[0]) - addPointVal(a[0]))
              || (getEffectiveRank(a[0], ctx) - getEffectiveRank(b[0], ctx)));
          } else if (hasPoints && !overkill && killMode !== 'min') {
            beatingPairs.reverse();
          }
          chosen = beatingPairs.slice(0, leadCombo.pairCount).flat();
        }
      }
      if (!canTrumpKillBeat(chosen, leadCards, ctx)) {
        return discardNonTrump(hand, leadLen, ctx, position, tmWin, leadCombo, forceAvoid);
      }
      if (chosen.length === leadLen) {
        const reason = killReason(chosen, overkill ? '盖毙' : '用主牌毙');
        return { cards: chosen, reason };
      }
      const used = new Set(chosen.map(c => c.id));
      const rest = trumpCards.filter(c => !used.has(c.id));
      // 毙牌优先选分牌：填充单张分牌优先（10>K>5，级牌除外，同分取小），无分按最小
      rest.sort((a, b) => (killPointVal(b, ctx) - killPointVal(a, ctx))
        || (getEffectiveRank(a, ctx) - getEffectiveRank(b, ctx)));
      const result = [...chosen, ...rest.slice(0, leadLen - chosen.length)];
      if (canTrumpKillBeat(result, leadCards, ctx)) {
        const reason = killReason(result, overkill ? '盖毙' : '用主牌毙');
        return { cards: result, reason };
      }
      return discardNonTrump(hand, leadLen, ctx, position, tmWin, leadCombo, forceAvoid);
    }
    return discardNonTrump(hand, leadLen, ctx, position, tmWin, leadCombo, forceAvoid);
  }

  // Pure singles
  trumpCards.sort((a, b) => getEffectiveRank(a, ctx) - getEffectiveRank(b, ctx));
  let killKeyIdx = -1;
  if (killMode === 'max') {
    if (overkill) {
      const bestRank = Math.max(...ctx.bestSoFar!.cards.map(c => getEffectiveRank(c, ctx)));
      for (let i = trumpCards.length - 1; i >= 0; i--) {
        if (getEffectiveRank(trumpCards[i], ctx) > bestRank) { killKeyIdx = i; break; }
      }
      if (killKeyIdx < 0) killKeyIdx = 0;
    } else {
      killKeyIdx = trumpCards.length - 1;
    }
  } else if (killMode === 'a-or-max') {
    if (overkill) {
      const bestRank = Math.max(...ctx.bestSoFar!.cards.map(c => getEffectiveRank(c, ctx)));
      const candidates = trumpCards.filter(c =>
        getEffectiveRank(c, ctx) > bestRank && getEffectiveRank(c, ctx) >= aceEff(ctx));
      if (candidates.length > 0) {
        killKeyIdx = trumpCards.indexOf(minEff(candidates, ctx));
      } else {
        for (let i = trumpCards.length - 1; i >= 0; i--) {
          if (getEffectiveRank(trumpCards[i], ctx) > bestRank) { killKeyIdx = i; break; }
        }
        if (killKeyIdx < 0) killKeyIdx = 0;
      }
    } else {
      const big = trumpCards.filter(c => getEffectiveRank(c, ctx) >= aceEff(ctx));
      killKeyIdx = big.length > 0 ? trumpCards.indexOf(minEff(big, ctx)) : trumpCards.length - 1;
    }
  } else if (hasPoints && !overkill) {
    // auto with points in trick: use >=A or biggest
    for (let i = 0; i < trumpCards.length; i++) {
      if (getEffectiveRank(trumpCards[i], ctx) >= aceEff(ctx)) {
        killKeyIdx = i;
        break;
      }
    }
    if (killKeyIdx < 0) killKeyIdx = trumpCards.length - 1;
  } else {
    // auto: smallest that beats (overkill) or smallest
    if (ctx.bestSoFar && ctx.bestSoFar.cards.length > 0) {
      const bestRank = Math.max(...ctx.bestSoFar.cards.map(c => getEffectiveRank(c, ctx)));
      for (let i = 0; i < trumpCards.length; i++) {
        if (getEffectiveRank(trumpCards[i], ctx) > bestRank) {
          killKeyIdx = i;
          break;
        }
      }
    }
    if (killKeyIdx < 0) killKeyIdx = 0;
  }
  const kill: Card[] = [trumpCards[killKeyIdx]];
  // Prefer point cards as fillers — don't waste the chance to add points.
  // But avoid breaking pairs unless necessary (attacker crossing threshold).
  const trumpPairs = findAllPairs(trumpCards);
  const remaining = trumpCards.filter((_, i) => i !== killKeyIdx);
  const pointFillers = remaining.filter(c => isPointRank(c.rank))
    .sort((a, b) => getEffectiveRank(a, ctx) - getEffectiveRank(b, ctx));
  const nonPointFillers = remaining.filter(c => !isPointRank(c.rank))
    .sort((a, b) => getEffectiveRank(a, ctx) - getEffectiveRank(b, ctx));

  function wouldBreakPair(c: Card, selected: Card[]): boolean {
    const pair = trumpPairs.find(p => p.some(x => x.id === c.id));
    if (!pair) return false;
    // Not breaking if both cards of the pair are selected (整对垫出)
    return !pair.every(x => selected.includes(x) || x.id === c.id);
  }

  // Point fillers: break pair only if attacker crosses 40-pt threshold
  for (const c of pointFillers) {
    if (kill.length >= leadLen) break;
    if (wouldBreakPair(c, kill) && !attackerNearThreshold(ctx, visibleTrickPoints(ctx, leadCards))) continue;
    kill.push(c);
  }
  // Non-point fillers: never break pairs
  for (const c of nonPointFillers) {
    if (kill.length >= leadLen) break;
    if (wouldBreakPair(c, kill)) continue;
    kill.push(c);
  }
  // If still need fillers, allow breaking (fallback)
  if (kill.length < leadLen) {
    const used = new Set(kill.map(c => c.id));
    for (const c of remaining) {
      if (kill.length >= leadLen) break;
      if (used.has(c.id)) continue;
      kill.push(c);
    }
  }
  if (canTrumpKillBeat(kill, leadCards, ctx)) {
    const reason = killReason(kill, overkill ? '盖毙' : '用主牌毙');
    return { cards: kill, reason };
  }
  return discardNonTrump(hand, leadLen, ctx, position, tmWin, leadCombo, forceAvoid);
}

// ---- Follow trump throw ----

export function followTrumpThrow(
  hand: Card[],
  leadCards: Card[],
  leadLen: number,
  leadCombo: ComboClass,
  ctx: AIContext,
  position: string,
  tmWin: boolean,
  forceAvoid = false,
): { cards: Card[]; reason: string } {
  const trump = hand.filter(c => isTrump(c, ctx));
  if (trump.length >= leadLen) {
    // 第6条（第二家）/第7条（第三家）：不可能盖过，只能垫牌。
    // 第二家按手牌数避分；第三家甩主牌垫牌优先加分；第四家队友大时加分。
    let cards: Card[];
    let intent: 'add' | 'avoid' | 'none' = 'none';
    if (position === 'second') {
      const avoid = secondShouldAvoidFollowing(hand, leadCombo, ctx) || forceAvoid;
      cards = pickDiscards(trump, leadLen, ctx, avoid ? 'avoid' : 'open', {
        visiblePoints: visibleTrickPoints(ctx, leadCards),
      });
      intent = avoid ? 'avoid' : 'none';
    } else if (position === 'third') {
      cards = selectAddOrFullFillers(trump, leadLen, ctx, leadCombo, { hand }).cards;
      intent = 'add';
    } else if (position === 'fourth') {
      cards = tmWin
        ? selectAddOrFullFillers(trump, leadLen, ctx, leadCombo, { hand }).cards
        : pickDiscards(trump, leadLen, ctx, 'avoid', {
          visiblePoints: visibleTrickPoints(ctx, leadCards),
        });
      intent = tmWin ? 'add' : 'avoid';
    } else {
      trump.sort((a, b) => getEffectiveRank(a, ctx) - getEffectiveRank(b, ctx));
      cards = trump.slice(0, leadLen);
    }
    const reason = annotateReason('同花色出小', cards, [], trump,
      leadCombo, leadLen, ctx, position, tmWin, false, intent);
    return { cards, reason };
  }
  return padWithDiscards(hand, trump, leadLen, ctx, tmWin, position, leadCombo, forceAvoid);
}

// ---- NT trump follow ----

export function followNTTrumpLead(
  hand: Card[],
  leadCards: Card[],
  leadLen: number,
  leadCombo: ComboClass,
  ctx: AIContext,
  position: string,
  tmWin: boolean,
  forceAvoid = false,
): { cards: Card[]; reason: string } {
  const myTrump = hand.filter(c => isTrump(c, ctx));
  const bs = ctx.bestSoFar;
  const currentMax = bs && bs.cards.length > 0
    ? Math.max(...bs.cards.map(c => getEffectiveRank(c, ctx)))
    : Math.max(...leadCards.map(c => getEffectiveRank(c, ctx)));

  if (leadLen === 1) {
    if (myTrump.length > 0) {
      const canBeatCards = myTrump.filter(c => getEffectiveRank(c, ctx) > currentMax);
      if (canBeatCards.length > 0) {
        // Second position: seize lead if hand has strong follow-up (tractor/throw).
        if (position === 'second') {
          const hasTractor = detectTractors(hand, ctx).length > 0;
          const throwResult = findThrowableOffSuitCombos(hand, ctx);
          const hasThrow = (throwResult?.cards.length ?? 0) > 0;
          if (!hasTractor && !hasThrow) {
            myTrump.sort((a, b) => (getEffectiveRank(a, ctx) - getEffectiveRank(b, ctx))
              || levelSingleTiebreak(a, b, myTrump, ctx));
            const cards = [myTrump[0]];
            const reason = annotateReason('同花色出小', cards, myTrump, myTrump,
              leadCombo, 1, ctx, position, tmWin, false, 'none');
            return { cards, reason };
          }
          if (hasTractor) {
            canBeatCards.sort((a, b) => getEffectiveRank(b, ctx) - getEffectiveRank(a, ctx));
          } else {
            const aceRank = getEffectiveRank(
              { suit: ctx.trumpSuit ?? Suit.Spades, rank: Rank.Ace, isJoker: false, id: '' } as Card, ctx);
            const bigBeaters = canBeatCards.filter(c => getEffectiveRank(c, ctx) >= aceRank);
            if (bigBeaters.length > 0) {
              bigBeaters.sort((a, b) => getEffectiveRank(a, ctx) - getEffectiveRank(b, ctx));
              const cards = [bigBeaters[0]];
              const reason = annotateReason('同花色出大', cards, myTrump, myTrump,
                leadCombo, 1, ctx, position, tmWin, false, 'none');
              return { cards, reason };
            }
            canBeatCards.sort((a, b) => getEffectiveRank(b, ctx) - getEffectiveRank(a, ctx));
          }
          const cards = [canBeatCards[0]];
          const reason = annotateReason('同花色出大', cards, myTrump, myTrump,
            leadCombo, 1, ctx, position, tmWin, false, 'none');
          return { cards, reason };
        }

        if (position === 'fourth' && tmWin) {
          // 队友已大：加分优先（出主牌分牌中档位最优的一张）；没分 → 不盖过的主牌中
          // 档位最优，被迫盖时同理。主牌全是常主：非分常主落末档，分常主（级牌 rank
          // 为 5/10/K）仍按分牌档——同为分常主时单张先于拆对（同 rank 同分值，零代价）。
          const pointTrump = myTrump.filter(c => isPointRank(c.rank));
          if (pointTrump.length > 0) {
            const cards = [pickFourthTrumpAddSingle(pointTrump, myTrump, ctx, leadCombo)];
            const reason = annotateReason('同花色出大', cards, myTrump, myTrump,
              leadCombo, 1, ctx, position, tmWin, false, 'add');
            return { cards, reason };
          }
          const notBeating = myTrump.filter(c => getEffectiveRank(c, ctx) <= currentMax);
          const pool = notBeating.length > 0 ? notBeating : canBeatCards;
          const cards = [pickFourthTrumpAddSingle(pool, myTrump, ctx, leadCombo)];
          const reason = annotateReason(notBeating.length > 0 ? '同花色出小' : '同花色出大',
            cards, myTrump, myTrump, leadCombo, 1, ctx, position, tmWin, false, 'add');
          return { cards, reason };
        }
        canBeatCards.sort((a, b) => getEffectiveRank(a, ctx) - getEffectiveRank(b, ctx));
        const cards = [canBeatCards[0]];
        const addPoints = canAddPointsWithProvenUnbeatable(tmWin, position, leadCombo, ctx);
        const intent = addPoints ? 'add' : 'none';
        const reason = annotateReason('同花色出大', cards, myTrump, myTrump,
          leadCombo, 1, ctx, position, tmWin, false, intent);
        return { cards, reason };
      }
      const secondMaxAvoid = position === 'second' && !tmWin && isMaxPattern(leadCombo, ctx);
      const secondProvenAvoid = position === 'second' && secondTrickIsProvenUnbeatable(leadCombo, ctx);
      const shouldAvoid = ((position === 'fourth' && !tmWin)
        || (position === 'second' && !tmWin && (secondMaxAvoid || secondProvenAvoid))
        || (position === 'third' && !tmWin)) && !attackerNearThreshold(ctx, visibleTrickPoints(ctx, leadCards));
      const addPts = !shouldAvoid && tmWin && canAddPointsWithProvenUnbeatable(tmWin, position, leadCombo, ctx);
      let cards: Card[];
      if (addPts) {
        cards = [selectAddOrFullFillers(myTrump, 1, ctx, leadCombo, { hand: myTrump }).cards[0]
          ?? myTrump[0]];
      } else if (shouldAvoid) {
        cards = selectAvoid(myTrump, 1, ctx, {
          visiblePoints: visibleTrickPoints(ctx, leadCards),
        });
      } else {
        myTrump.sort((a, b) => (getEffectiveRank(a, ctx) - getEffectiveRank(b, ctx))
          || levelSingleTiebreak(a, b, myTrump, ctx));
        cards = [myTrump[0]];
      }
      const intent = shouldAvoid ? 'avoid' : (addPts ? 'add' : 'none');
      const reason = annotateReason('同花色出小', cards, myTrump, myTrump,
        leadCombo, 1, ctx, position, tmWin, false, intent);
      return { cards, reason };
    }
    const nonTrump = hand.filter(c => !isTrump(c, ctx));
    let chosen: Card;
    if (nonTrump.length === 0) {
      chosen = hand[0];
    } else if (tmWin) {
      chosen = selectAddOrFullFillers(nonTrump, 1, ctx, leadCombo, {
        hand,
        padMode: true,
      }).cards[0] ?? nonTrump[0];
    } else {
      chosen = selectAvoid(nonTrump, 1, ctx, {
        visiblePoints: visibleTrickPoints(ctx, leadCards),
      })[0] ?? nonTrump[0];
    }
    const forced = [chosen];
    const reason = annotateReason('垫牌', forced, [], [],
      leadCombo, leadLen, ctx, position, tmWin, false, 'none');
    return { cards: forced, reason };
  }

  // Multi-card NT trump lead
  if (myTrump.length >= leadLen) {
    if (isThirdPairAddLead(tmWin, position, leadCombo)
        && myTrump.some(c => isPointRank(c.rank))) {
      return pickThirdPairAddTrumpFollow(myTrump, leadCards, leadCombo, leadLen, ctx);
    }
    if (leadCombo.pairCount > 0 || leadCombo.hasTractor) {
      const myPairs = findAllPairs(myTrump);
      if (myPairs.length > 0) {
        // 对子需求 = 独立对子 + 拖拉机包含的对子（纯拖拉机领出 pairCount=0，
        // 若只看 pairCount 会一个对子都不出 → 拆对出非法跟牌）
        const tractorPairs = leadCombo.tractors.reduce((s, t) => s + t.pairCount, 0);
        const neededPairs = Math.min(myPairs.length, leadCombo.pairCount + tractorPairs);
        const addPoints = canAddPointsWithProvenUnbeatable(tmWin, position, leadCombo, ctx);
        const avoidLead = !addPoints && (
          (position === 'fourth' && !tmWin)
          || (position === 'second' && (secondShouldAvoidFollowing(hand, leadCombo, ctx) || forceAvoid))
          || (position === 'third' && !tmWin)
        );
        const trickPts = visibleTrickPoints(ctx, leadCards);
        let cards: Card[];
        if (avoidLead) {
          const usePairs = selectAvoidPairSlots(
            myPairs, neededPairs, ctx, myTrump, trickPts,
          ).flat();
          const usedIds = new Set(usePairs.map(c => c.id));
          const rest = myTrump.filter(c => !usedIds.has(c.id));
          const need = leadLen - usePairs.length;
          cards = [...usePairs, ...selectAvoid(rest, need, ctx, {
            visiblePoints: trickPts,
          })].slice(0, leadLen);
        } else {
          let usedPairs: Card[][];
          if (addPoints && (position === 'third' || position === 'fourth')) {
            usedPairs = pickTrumpAddPairs(
              myPairs, neededPairs, ctx, myTrump, leadCards, position, 'add',
            );
            if (ctx.isAttacker) {
              const fullPairs = pickTrumpAddPairs(
                myPairs, neededPairs, ctx, myTrump, leadCards, position, 'full',
              );
              if (fullPairs.length > 0
                  && fullAddCrossesTier(ctx, leadCombo, usedPairs.flat(), fullPairs.flat())) {
                usedPairs = fullPairs;
              }
            }
          } else {
            pairKillSort(myPairs, myTrump, ctx);
            usedPairs = myPairs.slice(0, neededPairs);
          }
          const used = usedPairs.flat();
          const usedIds = new Set(used.map(c => c.id));
          const rest = myTrump.filter(c => !usedIds.has(c.id));
          const need = leadLen - used.length;
          let fill: Card[];
          if (addPoints && need > 0) {
            // 无主多张对子剩余槽：加分时也按 add/full 候选比较（已选对子为固定牌），
            // 避分/能盖分支保持原升序。
            fill = selectAddOrFullFillers(rest, need, ctx, leadCombo, {
              hand: myTrump,
              fixedCards: used,
              visiblePoints: trickPts,
            }).cards;
          } else {
            rest.sort((a, b) => (getEffectiveRank(a, ctx) - getEffectiveRank(b, ctx))
              || levelSingleTiebreak(a, b, myTrump, ctx));
            fill = rest;
          }
          cards = [...used, ...fill].slice(0, leadLen);
        }
        const beating = canBeat(cards, ctx.bestSoFar, leadCards, ctx);
        const baseReason = beating ? '同花色出大' : '同花色出小';
        // 第四家恒标注：不加分（对手大）时标注避分
        const intent = addPoints ? 'add' : (position === 'fourth' && !tmWin) ? 'avoid' : 'none';
        const reason = annotateReason(baseReason, cards, [], myTrump,
          leadCombo, leadLen, ctx, position, tmWin, false, intent);
        return { cards, reason };
      }
    }
    // No pattern to match — smallest N trump
    const addPoints = canAddPointsWithProvenUnbeatable(tmWin, position, leadCombo, ctx);
    let cards: Card[];
    if (addPoints) {
      cards = selectAddOrFullFillers(myTrump, leadLen, ctx, leadCombo, {
        hand: myTrump,
        visiblePoints: visibleTrickPoints(ctx, leadCards),
      }).cards;
    } else {
      cards = selectAvoid(myTrump, leadLen, ctx, {
        visiblePoints: visibleTrickPoints(ctx, leadCards),
      });
    }
    const intent = addPoints ? 'add' : (position === 'fourth' && !tmWin) ? 'avoid' : 'none';
    const reason = annotateReason('垫同花色', cards, [], myTrump,
      leadCombo, leadLen, ctx, position, tmWin, false, intent);
    return { cards, reason };
  }

  return padWithDiscards(hand, myTrump, leadLen, ctx, tmWin, position, leadCombo, forceAvoid);
}
