/**
 * 非首局亮主策略（发牌期间逐张评估）。
 *
 * 首局仍走原来的「能亮就亮」逻辑；非首局亮主不改变庄家，策略以发牌结束时
 * 自己的期望主牌张数为代理目标：
 * - 同一力量档的可亮花色按非级牌张数选（级牌在任何主花色下都是主牌，属共同项）；
 * - 默认等待，非级牌长度达到阈值才主动亮主，避免第一张级牌一到就锁死短门；
 * - 别人已亮时先比较当前主花色与候选花色的非级牌长度，不无条件反主；
 * - 纯张数目标下无主劣于有主结果，没有合法有主候选时不主动用对王亮/反无主；
 * - 最后一张牌仍无人亮时，用完整手牌选最佳合法花色，不把结果无条件交给自动叫主。
 */
import type { Card, Reveal, Suit } from '../types.js';
import { SpecialSuit } from '../types.js';
import {
  getRevealOptions, revealStrength, canOverride,
} from '../revealing/index.js';
import { suitLabelCn } from './utils.js';

export interface RevealContext {
  readonly isFirstHand: boolean;
  readonly dealIndex?: number;
  readonly reveals?: readonly Reveal[];
}

export interface NonFirstRevealOptions {
  /** 无人亮主时，主动亮主所需的最小非级牌张数（截到最后一张时不受限）。 */
  readonly openMinK: number;
  /** 反主时要求候选花色比当前主花色多出的非级牌张数。 */
  readonly overrideMargin: number;
  /** 纯张数目标下默认关闭：没有有主候选时不主动亮无主。 */
  readonly allowNT: boolean;
  /** 自己亮单张后、同花色有对子时是否立即自保。 */
  readonly selfReinforce: boolean;
}

export const DEFAULT_NON_FIRST_REVEAL_OPTIONS: NonFirstRevealOptions = {
  openMinK: 4,
  overrideMargin: 0,
  allowNT: false,
  selfReinforce: true,
};

interface EffectiveAction {
  readonly suit: Suit | null;
  readonly strength: number;
  readonly reason: string;
}

function nonLevelCounts(hand: readonly Card[], level: number): Record<Suit, number> {
  const counts: Record<Suit, number> = { S: 0, H: 0, C: 0, D: 0 };
  for (const c of hand) {
    if (c.rank === level || c.suit === SpecialSuit.Joker) continue;
    if (c.suit in counts) counts[c.suit as Suit] += 1;
  }
  return counts;
}

/** 与引擎 tryReveal 相同口径的有效动作（同一花色只取枚举出的首个选项）。 */
function effectiveActions(
  hand: readonly Card[],
  playerIndex: number,
  level: number,
  currentReveal: RevealContextCurrent,
): EffectiveAction[] {
  const opts = getRevealOptions(hand as Card[], level);
  const seen = new Set<string>();
  const out: EffectiveAction[] = [];
  for (const opt of opts) {
    const key = String(opt.suit);
    if (seen.has(key)) continue;
    seen.add(key);
    const strength = revealStrength(currentReveal as Reveal | null, opt);
    const candidate: Reveal = { playerIndex, suit: opt.suit, strength };
    if (canOverride(currentReveal as Reveal | null, candidate)) {
      out.push({ suit: opt.suit, strength, reason: opt.reason });
    }
  }
  return out;
}

type RevealContextCurrent = { suit: Suit | null; strength: number; playerIndex?: number } | null;

export function chooseNonFirstReveal(
  hand: readonly Card[],
  playerIndex: number,
  level: number,
  currentReveal: RevealContextCurrent,
  options: NonFirstRevealOptions = DEFAULT_NON_FIRST_REVEAL_OPTIONS,
): { suit: Suit | null; reason: string } | null {
  const actions = effectiveActions(hand, playerIndex, level, currentReveal);
  if (actions.length === 0) return null;

  const k = nonLevelCounts(hand, level);
  const current = currentReveal as Reveal | null;
  const isOwnCurrent = current !== null && current.playerIndex === playerIndex;

  // 自己亮单张后的同花色自保：不改变主花色，只把力量 1 升到 2。
  if (isOwnCurrent && current.strength === 1) {
    if (!options.selfReinforce) return null;
    const reinforce = actions.find(a => a.suit === current.suit && a.strength === 2);
    return reinforce
      ? { suit: reinforce.suit, reason: `同花色对${suitLabelCn(reinforce.suit as Suit)}级牌自保` }
      : null;
  }

  if (!current) {
    let best: { suit: Suit; k: number; reason: string } | null = null;
    for (const a of actions) {
      if (a.suit === null) continue;
      const actionK = k[a.suit];
      if (!best || actionK > best.k) best = { suit: a.suit, k: actionK, reason: a.reason };
    }
    if (best) {
      const lastCard = hand.length >= 25;
      if (best.k < options.openMinK && !lastCard) return null;
      return {
        suit: best.suit,
        reason: lastCard && best.k < options.openMinK
          ? `非首局末张：${suitLabelCn(best.suit)}非级牌${best.k}张，亮主`
          : `非首局：${suitLabelCn(best.suit)}非级牌${best.k}张，亮主`,
      };
    }
    if (options.allowNT) {
      const nt = actions.find(a => a.suit === null);
      if (nt) return { suit: null, reason: '非首局：对王亮无主' };
    }
    return null;
  }

  // 别人已亮（或自己已亮到更高力量，通常无可执行动作）：
  // 只与当前主花色比较非级牌期望，严格更好才反；无主作为 0 非级牌处理。
  const currentK = current.suit === null ? 0 : k[current.suit];
  let best: { suit: Suit; k: number } | null = null;
  for (const a of actions) {
    if (a.suit === null) continue;
    const actionK = k[a.suit];
    if (!best || actionK > best.k) best = { suit: a.suit, k: actionK };
  }
  if (best && best.k > currentK + options.overrideMargin) {
    return {
      suit: best.suit,
      reason: `非首局：${suitLabelCn(best.suit)}非级牌${best.k}张>当前${currentK}张，反主`,
    };
  }
  return null;
}
