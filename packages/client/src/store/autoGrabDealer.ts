import type { Card, Reveal, Suit } from '@poker/engine';
import { canSelfReinforce, getRevealOptions } from '@poker/engine';

export type AutoGrabDecision =
  | { readonly action: 'idle' }
  | { readonly action: 'reveal'; readonly suit: Suit | null };

/**
 * 首局自动抢庄决策（纯函数，供 GameTable 自动化 effect 调用）：
 * 与 AI 首局「能亮就亮」同语义，含对王亮/反无主。发牌期间每落一张新牌调用
 * 一次（与 AI 的 aiTryReveal 同节奏——后亮须严格更高，必须抢先出手才能赢下
 * 平级局），进入亮主阶段后再以完整手牌终评：
 * - 无人亮主：取引擎枚举序第一个选项（对大王 4 → 对小王 3 → 级牌 SHCD）；
 * - 已自亮单张且同门仍有级牌对 → 自保（再亮同花色巩固成对，无主不可自保）；
 * - 他人已亮：有力量严格更高的选项 → 反主（同样取枚举序第一个，对王无主在前）。
 */
export function decideAutoGrabDealer(
  hand: Card[],
  currentReveal: Reveal | null,
  myIndex: number,
  level: number,
): AutoGrabDecision {
  const opts = getRevealOptions(hand, level);
  if (!currentReveal) {
    const first = opts[0];
    return first ? { action: 'reveal', suit: first.suit } : { action: 'idle' };
  }
  if (currentReveal.playerIndex === myIndex) {
    // canSelfReinforce 已保证 suit 非空（无主不可自保），此处仅收窄类型
    return canSelfReinforce(currentReveal, hand, level, myIndex) && currentReveal.suit !== null
      ? { action: 'reveal', suit: currentReveal.suit }
      : { action: 'idle' };
  }
  const beater = opts.find(o => o.strength > currentReveal.strength);
  return beater ? { action: 'reveal', suit: beater.suit } : { action: 'idle' };
}
