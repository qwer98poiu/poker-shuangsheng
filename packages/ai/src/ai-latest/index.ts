/**
 * AI module - leading, following, revealing, bottom exchange strategies.
 *
 * All exported functions accept either AIContext (full game state) or
 * plain TrumpDeclaration (for backward compatibility).
 */
import type { Card, CardSuit, ComboClass } from '../types.js';
import { Rank, SpecialSuit, Suit, SUIT_ORDER, isPointRank } from '../types.js';
import type { TrumpDeclaration } from '../types.js';
import { isTrump, getEffectiveRank } from '../model.js';
import { findAllPairs, detectTractors, classify as classifyCombo } from '../pattern/index.js';
import { compareTwo, matchPattern } from '../comparing/index.js';
import type { AIContext } from './types.js';
import {
  getPositionInTrick, isTeammateWinning,
  groupBySuit, suitLabelCn,
} from './utils.js';
import { isOnlyLegalPlay } from '../following/index.js';
import { canRevealOrOverride } from '../revealing/index.js';
import {
  aiChooseBottomCards as aiChooseBottomImpl,
  BOTTOM_DECISION_HAND_SIZE,
} from './bottom-strategy.js';
import { annotateReason } from './reason.js';
import {
  discardNonTrump, secondShouldAvoidFollowing,
  canAddPointsWithProvenUnbeatable, canAddOnTeammateTopLead,
} from './helpers.js';
import {
  followTrumpLead,
  trumpKill, followTrumpThrow, rule1KillMode, isBeatingTrumpKill,
} from './follow-trump.js';
import { probeDeclineKill } from './no-seize.js';
import { detectTeammateSafeLead, avoidBeatingTeammate } from './flush-detector.js';
import { followOffSuit, followOffSuitThrow } from './follow-offsuit.js';
import {
  pickDiscards, selectFillers, selectAddOrFullFillers, shouldBreakPairForPoints,
  pickBestAddCards, pickFlushFollowCards, visibleTrickPoints,
  isCleanAvoidLead, hasStrongFollowUpAfter, leadHasPoints, type DiscardMode,
} from './position-policy.js';
import { _aiLeadPlay } from './lead.js';
import type { LeadTier } from './lead.js';
import { isThirdPairAddLead } from './third-pair-add.js';
import {
  chooseNonFirstReveal,
  type RevealContext,
} from './reveal-policy.js';

// ---- Public API ----

export interface AIResult<T> {
  decision: T;
  reason: string;
}

export { groupBySuit };
export { buildAIContext, computeBestSoFar } from './context.js';
export type { AIContext, NTTrumpState, PlayPosition } from './types.js';
export { findThrowableOffSuitCombos } from './throw-detector.js';
export { computeOffSuitControls } from './bottom-controls.js';
export type { OffSuitControlInfo } from './bottom-controls.js';
export { longShape } from './bottom-strategy.js';
export type { RevealContext, NonFirstRevealOptions, CounterNTEndgameOptions } from './reveal-policy.js';
export { DEFAULT_NON_FIRST_REVEAL_OPTIONS, chooseNonFirstReveal } from './reveal-policy.js';

/**
 * try to reveal trump during dealing.
 *
 * 首局（或未传 context）保持原有「能亮就亮」逻辑；非首局走独立的等待/价值
 * 策略（见 reveal-policy.ts）。context 为可选参数，保证历史调用点与基线
 * 快照的 5 参数契约不变。
 */
export function aiTryReveal(
  hand: Card[],
  _dealtCards: Card[],
  playerIndex: number,
  level: number,
  currentReveal: { suit: Suit | null; strength: number; playerIndex?: number } | null,
  context?: RevealContext,
): { suit: Suit | null; reason: string } | null {
  if (context?.isFirstHand === false) {
    return chooseNonFirstReveal(hand, playerIndex, level, currentReveal, undefined, context);
  }
  return aiTryRevealLegacy(hand, _dealtCards, playerIndex, level, currentReveal);
}

function aiTryRevealLegacy(
  hand: Card[],
  _dealtCards: Card[],
  playerIndex: number,
  level: number,
  currentReveal: { suit: Suit | null; strength: number; playerIndex?: number } | null,
): { suit: Suit | null; reason: string } | null {
  // 快速路径：按当前亮主力量判断这手牌是否可能产生一次**会生效**的亮主。
  // 不可能时直接返回 null（例如无人亮主且没有常主、他人已亮对级牌且没有对王、
  // 他人已亮对大王等）。发牌期每家每落一张都会调用一次，这一步省掉后面的所有分支。
  if (!canRevealOrOverride(hand, playerIndex, level, currentReveal)) return null;

  // 一次遍历统计全部常主：大小王 + 各花色级牌。单张与常主对牌都由同一份计数
  // 覆盖（对子 = 计数 >= 2），不再每次调用做 10 次 filter。
  let bigJokers = 0;
  let smallJokers = 0;
  const levelCounts = [0, 0, 0, 0]; // SUIT_ORDER 下标
  for (const c of hand) {
    if (c.rank === Rank.BigJoker) { bigJokers += 1; continue; }
    if (c.rank === Rank.SmallJoker) { smallJokers += 1; continue; }
    if (c.rank === level) {
      const idx = SUIT_ORDER.indexOf(c.suit as Suit);
      if (idx >= 0) levelCounts[idx] += 1;
    }
  }
  const levelCountOf = (suit: Suit): number => levelCounts[SUIT_ORDER.indexOf(suit)] ?? 0;

  // 自己亮的主：自保仅限有主同花色巩固（单张→同花色对子）；无主不可自保，禁止自反
  if (currentReveal?.playerIndex === playerIndex) {
    if (currentReveal.suit !== null
      && currentReveal.strength === 1
      && levelCountOf(currentReveal.suit) >= 2) {
      return { suit: currentReveal.suit, reason: `同花色对${suitLabelCn(currentReveal.suit)}级牌自保` };
    }
    return null;
  }

  // 别人亮的主（或未亮）：按力量亮主/反主。
  // 判据是"自己可亮的最佳力量 > 当前力量"（力量值 4/3 对应 revealing/index.ts 的
  // getRevealOptions：对大王 4、对小王 3）。曾经写成 `currentReveal.strength < 3`，
  // 那等于把对小王(3)与对大王(4)当成同一档：手握对大王也不去反别人的对小王无主，
  // 与引擎 canOverride 的 4 > 3 不一致（对小王遇对小王仍不反，正确）。
  const myJokerStrength = bigJokers >= 2 ? 4 : smallJokers >= 2 ? 3 : 0;
  if (myJokerStrength > (currentReveal?.strength ?? 0)) {
    return { suit: null, reason: currentReveal ? '有对王，反无主' : '有对王，亮无主' };
  }

  // 亮主过程：无人亮主时只能单张亮（不直接亮一对，见 revealStrength）——
  // 对级牌只用于反主（他人已亮单张）；单张亮主由下方单张分支处理
  for (const suit of SUIT_ORDER) {
    if (levelCountOf(suit) >= 2) {
      if (currentReveal && currentReveal.strength < 2) {
        return { suit, reason: `有${suitLabelCn(suit)}级牌对，反主` };
      }
    }
  }

  for (const suit of SUIT_ORDER) {
    if (levelCountOf(suit) >= 1) {
      if (!currentReveal) {
        return { suit, reason: `有${suitLabelCn(suit)}级牌单张，亮主` };
      }
    }
  }

  return null;
}

/**
 * Bottom exchange - delegates to bottom-strategy module.
 *
 * 契约：`hand` 是庄家**拿进 8 张底牌之后**的 33 张手牌（先拿后扣，拿上来的牌
 * 可以再扣回去），不是发到的 25 张。调用点曾长期只喂 25 张，等价于先扣后拿，
 * 而且不报错、静默降级；所以这里硬断言，喂错张数立刻炸而不是悄悄换个问题解。
 */
export function aiChooseBottomCards(
  hand: Card[],
  config: AIContext | TrumpDeclaration,
): { keep: Card[]; discard: Card[]; reason: string } {
  if (hand.length !== BOTTOM_DECISION_HAND_SIZE) {
    throw new Error(
      `扣底决策必须基于 ${BOTTOM_DECISION_HAND_SIZE} 张手牌（发到的 25 张 + 拿进的 8 张底牌），`
      + `实收 ${hand.length} 张`,
    );
  }
  return aiChooseBottomImpl(hand, config);
}

// ---- Leading strategy ----

/** decide what to lead */
export function aiLeadPlay(
  hand: Card[],
  config: AIContext | TrumpDeclaration,
): { cards: Card[]; reason: string; tier: LeadTier } {
  const ctx = ensureContext(config);
  const result = _aiLeadPlay(hand, ctx);
  return {
    cards: result.cards,
    reason: maybeAppendFinal(result.cards, hand, result.reason, ctx),
    tier: result.tier,
  };
}

// ---- Following strategy ----

/** decide what to follow */
export function aiFollowPlay(
  hand: Card[],
  leadCards: Card[],
  leadSuit: CardSuit | null,
  config: AIContext | TrumpDeclaration,
  bestSoFar?: { cards: Card[]; playerIdx: number } | null,
  myIdx?: number,
): { cards: Card[]; reason: string } {
  const ctx = ensureContext(config, bestSoFar, myIdx);
  const result = _aiFollowPlay(hand, leadCards, leadSuit, ctx);
  return { cards: result.cards, reason: maybeAppendFinal(result.cards, hand, result.reason, ctx) };
}

/** Determine reason for a tmWin void-follow card selection. */
function finishTeammateWin(
  cards: Card[], leadCards: Card[], leadCombo: ComboClass, leadLen: number,
  ctx: AIContext, position: string, tmWin: boolean, trumpCards: Card[],
): { cards: Card[]; reason: string } {
  const overkill = !!(ctx.bestSoFar && ctx.bestSoFar.cards.length > 0
    && ctx.bestSoFar.cards.some(c => isTrump(c, ctx)));
  // 盖毙: all trump + pattern matches + beats current winner
  const isKill = overkill && isBeatingTrumpKill(cards, leadCards, ctx);
  if (isKill) {
    const baseReason = overkill ? '盖毙' : '用主牌毙';
    const reason = annotateReason(baseReason, cards, [], trumpCards,
      leadCombo, leadLen, ctx, position, tmWin, true, 'beat_points');
    return { cards, reason };
  }
  // Not a kill → 垫牌 or 垫主牌
  const hasNonTrump = cards.some(c => !isTrump(c, ctx));
  const baseReason = hasNonTrump ? '垫牌' : '垫主牌';
  const hasPoints = cards.some(c => isPointRank(c.rank));
  const intent = hasPoints ? 'add' : 'none';
  const reason = annotateReason(baseReason, cards, [], trumpCards,
    leadCombo, leadLen, ctx, position, tmWin, false, intent);
  return { cards, reason };
}

function _aiFollowPlay(
  hand: Card[],
  leadCards: Card[],
  leadSuit: CardSuit | null,
  ctx: AIContext,
): { cards: Card[]; reason: string } {
  const result = _aiFollowPlayRaw(hand, leadCards, leadSuit, ctx, false);
  if (!shouldRerunAvoidSecond(hand, leadCards, ctx, result)) return result;
  const avoided = _aiFollowPlayRaw(hand, leadCards, leadSuit, ctx, true);
  const best = ctx.bestSoFar;
  if (best && compareTwo(best.cards, avoided.cards, leadCards, ctx) === 'second') {
    return result;
  }
  return avoided;
}

/**
 * 第二家 ≤15 张、盖不过目标领出（对子/含对多张）且原选择含分时，
 * 用统一避分梯子重新选牌（原干净整手替代仅保留触发条件）。
 */
function shouldRerunAvoidSecond(
  hand: Card[], leadCards: Card[], ctx: AIContext,
  result: { cards: Card[]; reason: string },
): boolean {
  if (ctx.myIndex < 0 || hand.length > 15) return false;
  if (getPositionInTrick(ctx) !== 'second') return false;
  const leadCombo = classifyCombo(leadCards, ctx);
  if (!isCleanAvoidLead(leadCombo)) return false;
  if (!result.cards.some(c => isPointRank(c.rank))) return false;
  const best = ctx.bestSoFar;
  if (best && compareTwo(best.cards, result.cards, leadCards, ctx) === 'second') return false;
  return true;
}

function _aiFollowPlayRaw(
  hand: Card[],
  leadCards: Card[],
  leadSuit: CardSuit | null,
  ctx: AIContext,
  forceAvoid = false,
): { cards: Card[]; reason: string } {
  const leadLen = leadCards.length;
  const leadIsTrump = leadCards.every(c => isTrump(c, ctx));
  const leadCombo = classifyCombo(leadCards, ctx);
  const position = ctx.myIndex >= 0 ? getPositionInTrick(ctx) : 'lead';
  const tmWin = isTeammateWinning(ctx);

  // ---- Trump/Joker lead ----
  if (!leadSuit || leadSuit === SpecialSuit.Joker || leadIsTrump) {
    return followTrumpLead(hand, leadCards, leadCombo, ctx, position, tmWin, forceAvoid);
  }

  // ---- Off-suit lead ----
  const leadSuitCards = hand.filter(
    c => c.suit === leadSuit && !isTrump(c, ctx),
  );
  const trumpCards = hand.filter(c => isTrump(c, ctx));

  // Fast path: only one legal play — skip strategy, play forced cards.
  // When lead-suit count equals leadLen, all cards in that suit group
  // must be played (no choice), so sorting and taking all is correct.
  if (leadSuitCards.length === leadLen && isOnlyLegalPlay(leadSuitCards, leadLen, leadCombo, ctx)) {
    const sorted = [...leadSuitCards].sort((a, b) => getEffectiveRank(a, ctx) - getEffectiveRank(b, ctx));
    const cards = sorted.slice(0, leadLen);
    let baseReason: string;
    if (leadCombo.type === 'throw') {
      baseReason = '垫同花色';
    } else if (!matchPattern(leadCards, cards, ctx)) {
      // Cards can't match lead pattern (e.g. two singles vs a pair lead).
      baseReason = '垫同花色';
    } else {
      // Pattern matches — compare ranks via compareTwo (pattern-aware).
      const bestCards = ctx.bestSoFar ? ctx.bestSoFar.cards : leadCards;
      const beating = compareTwo(bestCards, cards, leadCards, ctx) === 'second';
      baseReason = beating ? '同花色出大' : '同花色出小';
    }
    const reason = annotateReason(baseReason, cards, leadSuitCards, trumpCards,
      leadCombo, leadLen, ctx, position, tmWin, false, 'none');
    return { cards, reason };
  }

  // ---- Throw lead (甩牌) ----
  if (leadCombo.type === 'throw') {
    if (leadIsTrump) {
      return followTrumpThrow(hand, leadCards, leadLen, leadCombo, ctx, position, tmWin, forceAvoid);
    }
    return followOffSuitThrow(hand, leadCards, leadSuitCards, trumpCards, leadLen, ctx, position, tmWin, forceAvoid);
  }

  // ---- Standard off-suit follow ----

  // Have enough lead-suit cards
  if (leadSuitCards.length >= leadLen) {
    return followOffSuit(leadSuitCards, leadCards, leadLen, leadCombo, ctx, position, tmWin, trumpCards, hand, forceAvoid);
  }

  // Short-suited - must play all lead-suit cards
  if (leadSuitCards.length > 0) {
    const other = hand.filter(c => !leadSuitCards.includes(c));
    const needed = leadLen - leadSuitCards.length;
    const p1Active = isThirdPairAddLead(tmWin, position, leadCombo)
      && other.some(c => isPointRank(c.rank));
    const oldAdd = canAddOnTeammateTopLead(tmWin, position, leadCombo, hand, ctx);
    const addOk = oldAdd || p1Active;
    const visiblePoints = visibleTrickPoints(ctx, leadCombo.cards);
    let mode: DiscardMode;
    let fill: Card[];
    if (position === 'second') {
      mode = (secondShouldAvoidFollowing(hand, leadCombo, ctx) || forceAvoid) ? 'avoid' : 'open';
      fill = selectFillers(other, needed, ctx, mode, {
        allowBreakPair: shouldBreakPairForPoints(ctx, leadCombo), hand, visiblePoints,
      });
    } else if (addOk) {
      const picked = selectAddOrFullFillers(other, needed, ctx, leadCombo, {
        hand, visiblePoints, fixedCards: leadSuitCards,
      });
      mode = picked.mode;
      fill = picked.cards;
    } else {
      mode = 'avoid';
      fill = selectFillers(other, needed, ctx, mode, {
        allowBreakPair: shouldBreakPairForPoints(ctx, leadCombo), hand, visiblePoints,
      });
    }
    const cards = [...leadSuitCards, ...fill];
    const baseReason = fill.some(c => isTrump(c, ctx))
      ? '同花色不够，垫主牌'
      : fill.some(c => c.suit !== leadSuitCards[0].suit)
        ? '同花色不够，垫其他花色'
        : '垫同花色';
    const isPositioned = position === 'second' || position === 'third' || position === 'fourth';
    const intent = (mode === 'add' || mode === 'full') ? 'add'
      : (mode === 'avoid' && isPositioned) ? 'avoid' : 'none';
    const reason = annotateReason(baseReason, cards, leadSuitCards, trumpCards,
      leadCombo, leadLen, ctx, position, tmWin, false, intent);
    return { cards, reason };
  }

  // Void in lead suit
  if (trumpCards.length >= leadLen) {
    // 0a/0b 领出（优先级 0）：上一墩已验该门已绝/对子已绝，本墩必须归队友。
    // 按加分优先级垫牌，且**不得盖过队友**（牌权一旦易主，剩下的牌就再也兑现不了；
    // 第二家已毙时 tmWin 为 false，走不到这里）。
    if (tmWin && detectTeammateSafeLead(ctx, leadCombo) !== null) {
      const wantAdd = canAddPointsWithProvenUnbeatable(tmWin, position, leadCombo, ctx);
      const { cards: picked, added } = pickFlushFollowCards(
        hand, leadLen, ctx, leadCombo, wantAdd, visibleTrickPoints(ctx, leadCards));
      const cards = avoidBeatingTeammate(picked, hand, leadCards, leadCombo, ctx);
      if (!added) {
        // 不可加分或只有主牌：不加分，同样不得盖过队友
        const reason = annotateReason('垫牌', cards, [], trumpCards,
          leadCombo, leadLen, ctx, position, tmWin, false, 'none');
        return { cards, reason };
      }
      return finishTeammateWin(cards, leadCards, leadCombo, leadLen, ctx, position, tmWin, trumpCards);
    }
    // 队友已大且可加分：按加分优先级选牌（第三家有副牌垫副牌、全主出主分；
    // 第四家全手选可含主牌=毙加分；全力加分能跨 40 台阶时用全力加分优先级）
    const p1Active = isThirdPairAddLead(tmWin, position, leadCombo)
      && hand.some(c => isPointRank(c.rank));
    if (tmWin && (canAddPointsWithProvenUnbeatable(tmWin, position, leadCombo, ctx) || p1Active)) {
      const cards = pickBestAddCards(hand, leadLen, leadCombo, ctx);
      return finishTeammateWin(cards, leadCards, leadCombo, leadLen, ctx, position, tmWin, trumpCards);
    }
    // 第三家第3条特判：领出大（队友）且自己能毙——只有领出一对 J 以下（不含）
    // 才毙最小；领出 >=J 对子或拖拉机不毙（按不能毙垫牌：拖拉机且可加分则加分，
    // 否则一视同仁）
    if (position === 'third' && tmWin && (leadCombo.type === 'pair' || leadCombo.hasTractor)) {
      const maxLeadRank = Math.max(...leadCards.map(c => getEffectiveRank(c, ctx)));
      if (leadCombo.type === 'pair' && maxLeadRank < 11) {
        return trumpKill(trumpCards, hand, leadCards, leadCombo, leadLen, ctx, position, tmWin, { forceAvoid });
      }
      // 走到这里时上面 358 行的条件已为假（tmWin 下不可加分且 P1 未激活），
      // 故恒按不能毙垫牌（open），不存在 add/full 分支。
      const cards = pickDiscards(hand, leadLen, ctx, 'open');
      const reason = annotateReason('垫牌', cards, [], trumpCards,
        leadCombo, leadLen, ctx, position, tmWin, false, 'none');
      return { cards, reason };
    }
    // 第二家/第三家毙牌按第1条三档（强牌最大 / 墩含分不小于A / 最小）；
    // 「强后续」必须在打出毙牌后仍存在（自指排除：拖拉机若由用于毙牌的主牌对组成，
    // 打掉任意一对就散了，不算可兑现的后续），否则退回非强后续档。
    // 第四家与 lead 保持现行为
    if (position === 'second' || position === 'third') {
      const killMode = rule1KillMode(position, tmWin, leadCombo, ctx, hand, leadCards);
      if (killMode === 'max') {
        const strong = trumpKill(trumpCards, hand, leadCards, leadCombo, leadLen, ctx, position, tmWin,
          { killMode: 'max', forceAvoid });
        if (!isBeatingTrumpKill(strong.cards, leadCards, ctx)
            || hasStrongFollowUpAfter(hand, strong.cards, ctx)) {
          return strong;
        }
        const fallbackMode = leadHasPoints(leadCombo, ctx) ? 'a-or-max' : 'auto';
        return trumpKill(trumpCards, hand, leadCards, leadCombo, leadLen, ctx, position, tmWin,
          { killMode: fallbackMode, forceAvoid });
      }
      return trumpKill(trumpCards, hand, leadCards, leadCombo, leadLen, ctx, position, tmWin,
        { killMode, forceAvoid });
    }
    // 第四家：对手大 + 无分墩 + 抢来无牌可领 → 不抢（垫不起则照常毙）
    const declined = probeDeclineKill(
      hand, leadCards, leadCombo, leadLen, ctx, position, tmWin, trumpCards);
    if (declined) return declined;
    return trumpKill(trumpCards, hand, leadCards, leadCombo, leadLen, ctx, position, tmWin, { forceAvoid });
  }

  // Can't fully trump - discard
  return discardNonTrump(hand, leadLen, ctx, position, tmWin, leadCombo, forceAvoid);
}

/** add final-hand suffix to reason if applicable */
function maybeAppendFinal(
  selected: Card[],
  fullHand: Card[],
  baseReason: string,
  ctx?: AIContext,
): string {
  if (selected.length !== fullHand.length) return baseReason;
  if (fullHand.length === 1) return '最后一张手牌，必出';

  // Check for last pair
  const pairs = findAllPairs(selected);
  if (pairs.length > 0 && pairs[0].length === selected.length) {
    return '出最后一对';
  }

  // Check for last tractor
  if (ctx) {
    const tractors = detectTractors(selected, ctx);
    if (tractors.length > 0 && tractors[0].length === selected.length) {
      return `出最后一个拖拉机(${selected.length / 2}对)`;
    }
  }

  return `最后${selected.length}张手牌，必出`;
}


/** Ensure we have an AIContext, converting from TrumpDeclaration if needed. */
function ensureContext(
  config: AIContext | TrumpDeclaration,
  bestSoFar?: { cards: Card[]; playerIdx: number } | null,
  myIdx?: number,
): AIContext {
  if ('myIndex' in config && (config as AIContext).myIndex >= 0) {
    return config as AIContext;
  }
  // Build context from scratch for backward compat.
  const bs = bestSoFar ? { cards: bestSoFar.cards, playerIndex: bestSoFar.playerIdx } : null;
  const idx = myIdx ?? -1;
  const declIdx = config.declarerIndex;
  // Infer position from myIdx relative to lead (default: declarer leads)
  const leadIdx = bs && bs.playerIndex >= 0 ? declIdx : declIdx;
  const pc = idx >= 0 ? (idx - leadIdx + 4) % 4 : 0;
  return {
    declarerIndex: declIdx,
    trumpSuit: config.trumpSuit,
    level: config.level,
    myIndex: idx,
    isDeclarer: idx === declIdx,
    isDeclarerPartner: idx === (declIdx + 2) % 4,
    isAttacker: idx >= 0 ? idx % 2 !== declIdx % 2 : false,
    attackerPoints: 0,
    throwPenalties: [0, 0],
    handCounts: [25, 25, 25, 25] as const,
    trickHistory: [],
    reveals: [],
    playCount: pc,
    leadPlayerIndex: leadIdx,
    trickPlays: [],
    bestSoFar: bs,
    ntState: null,
    bottomCards: [],
    debug: false,
  };
}

// ---- suggestPlay ----

/** suggest plays for human in debug mode */
export function suggestPlay(
  hand: Card[],
  isLeading: boolean,
  leadCombo: ComboClass | null,
  leadSuit: CardSuit | null,
  config: AIContext | TrumpDeclaration,
): { suggested: Card[]; reason: string } | null {
  if (isLeading) {
    const result = aiLeadPlay(hand, config);
    return { suggested: result.cards, reason: result.reason };
  }
  if (leadCombo && leadSuit) {
    const result = aiFollowPlay(hand, leadCombo.cards, leadSuit, config);
    return { suggested: result.cards, reason: result.reason };
  }
  return null;
}
