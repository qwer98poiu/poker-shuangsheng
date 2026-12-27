/**
 * 非首局亮主策略（发牌期间逐张评估）。
 *
 * 首局仍走原来的「能亮就亮」逻辑；非首局亮主不改变庄家，策略以发牌结束时
 * 自己的期望主牌张数为代理目标：
 * - 同一力量档的可亮花色按非级牌张数选（级牌在任何主花色下都是主牌，属共同项）；
 * - 默认等待，非级牌长度达到阈值才主动亮主，避免第一张级牌一到就锁死短门；
 * - 别人已亮时先比较当前主花色与候选花色的非级牌长度，不无条件反主；
 * - 纯张数目标下无主劣于有主结果，没有合法有主候选时不主动用对王亮/反无主；
 * - 最后一张牌仍无人亮时，用完整手牌选最佳合法花色，不把结果无条件交给自动叫主；
 * - 发牌结束（末张）时保留反无主出口：对手亮主、自己常主足够且当前主花色非级牌较少时，
 *   用对王反无主；≤5 张必反，恰为 6 张时按自己手牌的确定性种子奇偶半概率反，
 *   避免自对弈完全失去无主局。
 */
import type { Card, Reveal, Suit } from '../types.js';
import { Rank, SUIT_ORDER } from '../types.js';
import {
  getRevealOptions, revealStrength, canOverride,
} from '../revealing/index.js';
import { suitLabelCn } from './utils.js';

export interface RevealContext {
  readonly isFirstHand: boolean;
  readonly dealIndex?: number;
  readonly reveals?: readonly Reveal[];
}

export interface CounterNTEndgameOptions {
  /** 末张反无主所需的最小常主张数（大小王 + 全部级牌）。 */
  readonly minCommonTrumps: number;
  /** 末张反无主时必反的当前主花色非级牌上限。 */
  readonly maxCurrentNonLevel: number;
  /**
   * 伪随机反无主的当前主花色非级牌上限：超过 maxCurrentNonLevel 且不超过此值时，
   * 按自己手牌种子奇偶性 50% 触发。省略则不做半档随机。
   */
  readonly halfMaxCurrentNonLevel?: number;
  /** 只反对手亮的主；队友亮主时反无主可能拆掉队友的长套主牌。 */
  readonly opponentOnly: boolean;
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
  /** 发牌结束时的反无主出口（仅非首局末张生效）；不传则使用默认配置。 */
  readonly counterNT?: CounterNTEndgameOptions;
}

const DEFAULT_COUNTER_NT: CounterNTEndgameOptions = {
  minCommonTrumps: 3,
  maxCurrentNonLevel: 5,
  halfMaxCurrentNonLevel: 6,
  opponentOnly: true,
};

export const DEFAULT_NON_FIRST_REVEAL_OPTIONS: NonFirstRevealOptions = {
  openMinK: 4,
  overrideMargin: 0,
  allowNT: false,
  selfReinforce: true,
  counterNT: DEFAULT_COUNTER_NT,
};

interface EffectiveAction {
  readonly suit: Suit | null;
  readonly strength: number;
  readonly reason: string;
}

/**
 * 由自己手牌生成的确定性 32 位种子（FNV-1a + Murmur3 fmix32 雪崩）。
 *
 * 只依赖手牌多重集合：忽略出牌顺序与 Card.id，相同可见手牌得到同一序列。
 * 雪崩混合不可省：FNV 奇数乘法保持最低位不变，否则奇偶性会退化成简单的
 * 手牌编码奇偶和，可能与牌型结构相关。
 */
export function handSeed(hand: readonly Card[]): number {
  const codes: number[] = [];
  for (const c of hand) {
    const suitCode = c.rank === Rank.BigJoker || c.rank === Rank.SmallJoker
      ? 4
      : SUIT_ORDER.indexOf(c.suit as Suit);
    codes.push(suitCode * 17 + c.rank);
  }
  codes.sort((a, b) => a - b);
  let h = 2166136261;
  for (const code of codes) {
    h ^= code;
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 2246822507);
  h ^= h >>> 13;
  h = Math.imul(h, 3266489909);
  h ^= h >>> 16;
  return h >>> 0;
}

function handCounts(
  hand: readonly Card[],
  level: number,
): { nonLevel: Record<Suit, number>; common: number } {
  const nonLevel: Record<Suit, number> = { S: 0, H: 0, C: 0, D: 0 };
  let common = 0;
  for (const c of hand) {
    if (c.rank === Rank.BigJoker || c.rank === Rank.SmallJoker) {
      common += 1;
      continue;
    }
    if (c.rank === level) {
      common += 1;
      continue;
    }
    if (c.suit in nonLevel) nonLevel[c.suit as Suit] += 1;
  }
  return { nonLevel, common };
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
  context?: RevealContext,
): { suit: Suit | null; reason: string } | null {
  const actions = effectiveActions(hand, playerIndex, level, currentReveal);
  if (actions.length === 0) return null;

  const { nonLevel: k, common } = handCounts(hand, level);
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

  // 发牌结束（末张）的反无主出口：只在不反更长有主花色时生效。
  // 对手亮的主通常代表其长套；自己当前主花色非级牌偏少且常主够多时，
  // 改成无主可去掉对手的长套主牌而保留自己的对王/级牌。
  const currentSuit = current.suit;
  if (context?.dealIndex === 99 && currentSuit !== null) {
    const ntCfg = options.counterNT ?? DEFAULT_COUNTER_NT;
    const ntAction = actions.find(a => a.suit === null);
    const ownerOk = !ntCfg.opponentOnly
      || (current.playerIndex !== undefined
        && (current.playerIndex % 2) !== (playerIndex % 2));
    if (ntAction && ownerOk && common >= ntCfg.minCommonTrumps) {
      const currentK = k[currentSuit];
      let shouldCounter = currentK <= ntCfg.maxCurrentNonLevel;
      let seedParity: number | null = null;
      if (!shouldCounter
        && ntCfg.halfMaxCurrentNonLevel !== undefined
        && currentK <= ntCfg.halfMaxCurrentNonLevel) {
        seedParity = handSeed(hand) & 1;
        shouldCounter = seedParity === 0;
      }
      if (shouldCounter) {
        const seedNote = seedParity === null ? '' : `，手牌种子${seedParity === 0 ? '偶' : '奇'}`;
        return {
          suit: null,
          reason: `非首局末张：对王反无主（常主${common}张，当前${suitLabelCn(currentSuit)}非级牌${currentK}张${seedNote}）`,
        };
      }
    }
  }
  return null;
}
