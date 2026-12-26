/**
 * Deal 竞技场 probe：只统计「条件命中且实际改牌」的发牌。
 *
 * 用法（见 deal-run.ts）：
 *   --probe-module PATH   动态加载临时模块，导出 hit(decision) => boolean
 *   --probe-check N       先在前 N 副的**每个决策**上对比 A/B，假阴性必须为 0
 *
 * 口径：A/B 仍是完整策略对局（A 在 A 队、B 在 B 队）；probe 只在 A 的决策里
 * 命中条件时再调用 B，比较牌是否不同。受影响发牌/三元组统计与显著性检验见
 * deal-arena.ts 的 ProbeStats 与 deal-run.ts 的 probe 报告。
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Card, CardSuit, Suit, TrumpDeclaration } from '@poker/engine';
import type { AIContext, RevealContext } from '@poker/ai';
import type { RevealDecision, Strategy } from './types.js';
import { checkSignificance, Z } from './significance.js';
import type { SignificanceResult } from './significance.js';
import { sequentialSignificance } from './sequential.js';
import type { SequentialSignificance } from './sequential.js';

/** 一次决策的完整输入；probe 条件只依赖这些字段。 */
export interface ProbeDecision {
  readonly kind: 'lead' | 'follow';
  readonly hand: readonly Card[];
  /** 领出时为空数组。 */
  readonly leadCards: readonly Card[];
  readonly leadSuit: CardSuit | null;
  readonly config: AIContext;
}

/** 临时 probe 模块的契约（由 --probe-module 指向的 TS/JS 文件导出）。 */
export interface ProbeModule {
  readonly name?: string;
  hit(decision: ProbeDecision): boolean;
}

/** 与 JSON 兼容的 probe 累加器；跨 worker 合并。 */
export interface ProbeStats {
  /** 条件命中的决策数。 */
  hits: number;
  /** 命中且 A/B 出牌不同的决策数。 */
  changedDecisions: number;
  /** 至少有一次实际改牌的发牌数。 */
  affectedDeals: number;
  /** 至少有一次实际改牌的三元组数。 */
  affectedTriples: number;
  /** 受影响三元组里 A 更好的个数。 */
  tripleA: number;
  /** 受影响三元组里 B 更好的个数。 */
  tripleB: number;
  /** 受影响发牌里 A 更好的个数（三元组多数决）。 */
  dealA: number;
  /** 受影响发牌里 B 更好的个数。 */
  dealB: number;
  /** 受影响发牌里平局个数。 */
  dealDraw: number;
  /** 受影响三元组的 tierNorthStar 之和。 */
  tierSum: number;
  /** 受影响三元组的 ptsNorthStar 之和。 */
  ptsSum: number;
}

export function emptyProbeStats(): ProbeStats {
  return {
    hits: 0, changedDecisions: 0, affectedDeals: 0, affectedTriples: 0,
    tripleA: 0, tripleB: 0, dealA: 0, dealB: 0, dealDraw: 0,
    tierSum: 0, ptsSum: 0,
  };
}

export function mergeProbeStats(a: ProbeStats, b: ProbeStats): ProbeStats {
  return {
    hits: a.hits + b.hits,
    changedDecisions: a.changedDecisions + b.changedDecisions,
    affectedDeals: a.affectedDeals + b.affectedDeals,
    affectedTriples: a.affectedTriples + b.affectedTriples,
    tripleA: a.tripleA + b.tripleA,
    tripleB: a.tripleB + b.tripleB,
    dealA: a.dealA + b.dealA,
    dealB: a.dealB + b.dealB,
    dealDraw: a.dealDraw + b.dealDraw,
    tierSum: a.tierSum + b.tierSum,
    ptsSum: a.ptsSum + b.ptsSum,
  };
}

export function sameCards(a: readonly Card[], b: readonly Card[]): boolean {
  if (a.length !== b.length) return false;
  const ka = a.map(c => c.id).sort().join(',');
  const kb = b.map(c => c.id).sort().join(',');
  return ka === kb;
}

/** 动态加载临时 probe 模块；模块需导出 hit(decision)，可选 name。 */
export async function loadProbeModule(spec: string): Promise<ProbeModule> {
  const abs = path.resolve(spec);
  const mod = await import(pathToFileURL(abs).href) as Record<string, unknown> & {
    default?: Record<string, unknown>;
  };
  const hit = mod.hit ?? mod.default?.hit;
  if (typeof hit !== 'function') {
    throw new Error(`probe 模块必须导出 hit(decision) 函数: ${abs}`);
  }
  const name = (mod.name ?? mod.default?.name) as string | undefined;
  return { name, hit: hit as ProbeModule['hit'] };
}

/**
 * A 侧 probe wrapper：命中时调用一次 B 并比较牌；未命中不调用 B。
 * `changed` 按三元组由 takeChanged() 读取，命中数与改牌数直接累加到 stats。
 */
export class ProbeTracker {
  private changed = false;

  constructor(
    private readonly mod: ProbeModule,
    private readonly baseline: Strategy,
    private readonly stats: ProbeStats,
  ) {}

  wrap(base: Strategy): Strategy {
    return {
      ...base,
      lead: (hand, config) => {
        const a = base.lead(hand, config);
        this.observe({ kind: 'lead', hand, leadCards: [], leadSuit: null, config }, a.cards);
        return a;
      },
      follow: (hand, leadCards, leadSuit, config) => {
        const a = base.follow(hand, leadCards, leadSuit, config);
        this.observe({ kind: 'follow', hand, leadCards, leadSuit, config }, a.cards);
        return a;
      },
    };
  }

  /** 该三元组是否发生过实际改牌；读取后清零。 */
  takeChanged(): boolean {
    const c = this.changed;
    this.changed = false;
    return c;
  }

  private observe(decision: ProbeDecision, actual: readonly Card[]): void {
    if (!this.mod.hit(decision)) return;
    this.stats.hits += 1;
    const alt = decision.kind === 'lead'
      ? this.baseline.lead(decision.hand as Card[], decision.config)
      : this.baseline.follow(
        decision.hand as Card[], decision.leadCards as Card[],
        decision.leadSuit, decision.config,
      );
    if (!sameCards(actual, alt.cards)) {
      this.stats.changedDecisions += 1;
      this.changed = true;
    }
  }
}

/** 一次亮主决策的比较口径：null 与 null 相同，否则比 suit；reason 不参与。 */
function sameReveal(a: RevealDecision | null, b: RevealDecision | null): boolean {
  if (a === null || b === null) return a === b;
  return a.suit === b.suit;
}

/**
 * 影子短路的前提：A/B 的亮主调用时机必须一致。`revealsOnlyWhenEffective` 不同时，
 * 一条腿会在规则上不可能生效的时刻仍然调用策略（并把失败尝试写进 state.reveals），
 * 另一条腿跳过调用，于是「决策相同 ⇒ 状态相同」不再成立。
 */
export function canShadowLegs(a: Strategy, b: Strategy): boolean {
  return (a.revealsOnlyWhenEffective === true) === (b.revealsOnlyWhenEffective === true);
}

/** 一条腿的影子判定。 */
export interface LegShadowStats {
  /** 条件命中的领出/跟牌决策数（无论是否改牌）。 */
  hits: number;
  /** 已发现任何差异（命中改牌、亮主不同或扣底不同）；此后不再比较该腿。 */
  diverged: boolean;
}

/**
 * 两条腿的影子判定：沿 [B,B] 的真实轨迹，把每个决策按座位奇偶归到 AB/BA 的 A 面
 * （AB 的 A 面 = 庄家奇偶，BA 的 A 面 = 另一奇偶），在 BB 状态上调用 A 与 B 比较。
 *
 * 领出/跟牌只在 probe 条件命中时调用 A（与现有 probe 口径一致）；亮主/扣底无条件比较
 * ——它们不在条件模块的语义里，不比较就无法保证两条腿与 [B,B] 等价。
 *
 * 判定为 clean 的腿可以直接用 [B,B] 的结果合成平局；前提是 A/B 决策确定性、
 * `canShadowLegs` 成立、且 probe 条件没有假阴性（由 probe-check 真打校验兜底）。
 */
export class LegShadowTracker {
  readonly ab: LegShadowStats = { hits: 0, diverged: false };
  readonly ba: LegShadowStats = { hits: 0, diverged: false };

  constructor(
    private readonly mod: ProbeModule,
    private readonly a: Strategy,
    private readonly declarerIdx: number,
  ) {}

  /** 该腿未发现任何差异，可直接合成 [B,B] 的结果。 */
  clean(leg: 'AB' | 'BA'): boolean {
    return !this.stats(leg).diverged;
  }

  /** 该腿沿 BB 轨迹的命中决策数（合成平局时用来补齐 probe.hits 口径）。 */
  hits(leg: 'AB' | 'BA'): number {
    return this.stats(leg).hits;
  }

  /** 包在 [B,B] 腿的 B 策略外层：实际执行 B，必要时调用 A 对照。 */
  wrap(base: Strategy): Strategy {
    return {
      ...base,
      lead: (hand, config) => {
        const actual = base.lead(hand, config);
        this.observePlay('lead', hand, [], null, config, actual.cards);
        return actual;
      },
      follow: (hand, leadCards, leadSuit, config) => {
        const actual = base.follow(hand, leadCards, leadSuit, config);
        this.observePlay('follow', hand, leadCards, leadSuit, config, actual.cards);
        return actual;
      },
      tryReveal: (hand, dealt, playerIndex, level, currentReveal, context) => {
        const actual = base.tryReveal(hand, dealt, playerIndex, level, currentReveal, context);
        this.observeReveal(hand, dealt, playerIndex, level, currentReveal, actual, context);
        return actual;
      },
      chooseBottom: (hand, config) => {
        const actual = base.chooseBottom(hand, config);
        this.observeBottom(hand, config, actual.discard);
        return actual;
      },
    };
  }

  private stats(leg: 'AB' | 'BA'): LegShadowStats {
    return leg === 'AB' ? this.ab : this.ba;
  }

  private legOf(seat: number): 'AB' | 'BA' {
    return seat % 2 === this.declarerIdx % 2 ? 'AB' : 'BA';
  }

  private observePlay(
    kind: 'lead' | 'follow',
    hand: readonly Card[],
    leadCards: readonly Card[],
    leadSuit: CardSuit | null,
    config: AIContext,
    actual: readonly Card[],
  ): void {
    const stats = this.stats(this.legOf(config.myIndex));
    if (stats.diverged) return;
    if (!this.mod.hit({ kind, hand, leadCards, leadSuit, config })) return;
    stats.hits += 1;
    const alt = kind === 'lead'
      ? this.a.lead(hand as Card[], config)
      : this.a.follow(hand as Card[], leadCards as Card[], leadSuit, config);
    if (!sameCards(actual, alt.cards)) stats.diverged = true;
  }

  private observeReveal(
    hand: Card[],
    dealt: Card[],
    playerIndex: number,
    level: number,
    currentReveal: { suit: Suit | null; strength: number; playerIndex?: number } | null,
    actual: RevealDecision | null,
    context?: RevealContext,
  ): void {
    const stats = this.stats(this.legOf(playerIndex));
    if (stats.diverged) return;
    const alt = this.a.tryReveal(hand, dealt, playerIndex, level, currentReveal, context);
    if (!sameReveal(actual, alt)) stats.diverged = true;
  }

  private observeBottom(hand: Card[], config: TrumpDeclaration, actualDiscard: Card[]): void {
    // AB 的庄家是 A（扣底由 A 做）；BA 的庄家是 B，与 BB 相同，无需比较。
    const stats = this.ab;
    if (stats.diverged) return;
    const alt = this.a.chooseBottom(hand, config);
    if (!sameCards(actualDiscard, alt.discard)) stats.diverged = true;
  }
}

/** check 模式里一次「A/B 应一致与否」的观测（可直接序列化）。 */
export interface ProbeComparison {
  readonly dealIndex: number;
  readonly kind: 'lead' | 'follow';
  readonly myIndex: number;
  readonly playCount: number;
  readonly level: number;
  readonly trumpSuit: CardSuit | null;
  readonly lead: string;
  readonly hand: string;
  readonly actual: string;
  readonly alternative: string;
  readonly hit: boolean;
}

function fmt(cards: readonly Card[]): string {
  return cards.map(c => `${c.suit}${c.rank}`).join(' ');
}

/** 影子判等但真打不一致的一个样例（短路校验用）。 */
export interface ShadowMismatch {
  readonly dealIndex: number;
  readonly level: number;
  readonly declarerIdx: number;
  readonly leg: 'AB' | 'BA';
  readonly actual: string;
  readonly expected: string;
}

export interface ProbeCheckStats {
  comparisons: number;
  truePositive: number;
  trueNegative: number;
  falsePositive: number;
  falseNegative: number;
  examples: ProbeComparison[];
  /** 影子判定为等价的腿数（真打校验样本）。 */
  shadowChecks: number;
  /** 影子判定等价但真打事件与 [B,B] 不一致的腿数；必须为 0。 */
  shadowMismatches: number;
  shadowExamples: ShadowMismatch[];
}

export function emptyProbeCheckStats(): ProbeCheckStats {
  return {
    comparisons: 0, truePositive: 0, trueNegative: 0,
    falsePositive: 0, falseNegative: 0, examples: [],
    shadowChecks: 0, shadowMismatches: 0, shadowExamples: [],
  };
}

/**
 * check wrapper：每个决策都调用 another 策略一次并对比，用于发现条件假阴性。
 * actual 必须是本局实际采用的策略（A 或 B），another 是对照策略。
 */
export function wrapForCheck(
  base: Strategy,
  another: Strategy,
  mod: ProbeModule,
  stats: ProbeCheckStats,
  dealIndex: number,
): Strategy {
  const observe = (decision: ProbeDecision, actual: readonly Card[], alternative: readonly Card[]): void => {
    const hit = mod.hit(decision);
    const changed = !sameCards(actual, alternative);
    stats.comparisons += 1;
    if (changed && hit) stats.truePositive += 1;
    else if (changed && !hit) {
      stats.falseNegative += 1;
      if (stats.examples.length < 10) {
        stats.examples.push({
          dealIndex,
          kind: decision.kind,
          myIndex: decision.config.myIndex,
          playCount: decision.config.playCount,
          level: decision.config.level,
          trumpSuit: decision.config.trumpSuit,
          lead: fmt(decision.leadCards),
          hand: fmt(decision.hand),
          actual: fmt(actual),
          alternative: fmt(alternative),
          hit,
        });
      }
    } else if (!changed && hit) stats.falsePositive += 1;
    else stats.trueNegative += 1;
  };
  return {
    ...base,
    lead: (hand, config) => {
      const a = base.lead(hand, config);
      const b = another.lead(hand, config);
      observe({ kind: 'lead', hand, leadCards: [], leadSuit: null, config }, a.cards, b.cards);
      return a;
    },
    follow: (hand, leadCards, leadSuit, config) => {
      const a = base.follow(hand, leadCards, leadSuit, config);
      const b = another.follow(hand, leadCards, leadSuit, config);
      observe({ kind: 'follow', hand, leadCards, leadSuit, config }, a.cards, b.cards);
      return a;
    },
  };
}

/**
 * 受影响发牌/三元组的显著性。
 * - deal：序贯判定（用 zc），ciLower 用 nominalZ 展示；
 * - triple：只作诊断，保持名义双侧 99%，不参与停止。
 */
export function probeSignificance(p: ProbeStats, zc: number = Z, nominalZ: number = Z): {
  deal: SequentialSignificance;
  triple: SignificanceResult;
  dealN: number;
  tripleN: number;
} {
  const dealN = p.affectedDeals;
  const tripleN = p.affectedTriples;
  return {
    deal: sequentialSignificance(p.dealA, p.dealB, p.dealDraw, dealN, zc, nominalZ),
    triple: checkSignificance(p.tripleA, p.tripleB, tripleN - p.tripleA - p.tripleB, tripleN, Z),
    dealN,
    tripleN,
  };
}
