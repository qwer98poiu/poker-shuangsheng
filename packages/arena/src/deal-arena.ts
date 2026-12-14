/**
 * Deal 竞技场的核心（纯计算，无 IO）。
 *
 * 统计单位是**发牌**。每（副, 等级）按 `declarerSeats` 指定的庄位逐个坐庄
 * （默认固定 P0；`all` = 四庄位轮转）；每个庄位打三腿（同一 deck、同一 level、同一庄位）：
 *
 *   AB = [A,B]  A 当庄、B 当闲 → 闲家分 pAB（B 的防守表现）
 *   BA = [B,A]  B 当庄、A 当闲 → 闲家分 pBA（A 的防守表现）
 *   BB = [B,B]  四家都 B          → 闲家分 pBB（公共基准）
 *
 * 两项指标各有三种角色口径，正数都表示 A 更好：
 *   总体   tier(pBA) − tier(pAB)     分差 pBA − pAB      （AB 对 BA）
 *   庄家   tier(pBB) − tier(pAB)     分差 pBB − pAB      （AB 对 BB）
 *   闲家   tier(pBA) − tier(pBB)     分差 pBA − pBB      （BA 对 BB）
 *
 * 场景 = 等级 × 主牌 × 角色。等级=总体时主牌与角色可组合（9 种）；单等级行只
 * 细分主牌（角色=总体）。主牌口径按**被比较的两条腿**的实际 `trumpSuit` 判定：
 * 两条腿都为有主 / 都为无主才计入有主 / 无主行，混合只进“主牌=总体”行。
 *
 * 净升级按发牌多数决：一副牌内该场景的合格三元组按符号计数，多者胜、相等算平；
 * 显著性检验跑在这组「发牌胜负」计数上（平局折 0.5）。分差先按副求合格三元组
 * 均值、再跨副汇总，n 的单位是发牌。没有合格三元组的发牌不计入该场景。
 *
 * 中止小局不整组作废：`playHand` 已按肇事方给出结算分（见 abort-settlement.ts），
 * 这里照常使用，并把 `settledHands / settledByBanker / settledByAttacker` 计入诊断。
 */
import { Rank } from '@poker/engine';
import type { Card } from '@poker/engine';
import { deckAt, deckForHand } from './rng.js';
import type { ArenaSeed } from './rng.js';
import { playHand, dealtHands } from './match.js';
import type { HandEvent, Strategy } from './types.js';
import {
  createStats, addHandStats, mergeStats, toJSON as statsToJSON, fromJSON as statsFromJSON,
} from './stats.js';
import type { StrategyStats } from './stats.js';
import { tierOf, emptyTier, addTier } from './tier.js';
import type { TierBucket } from './tier.js';
import { emptyPaired, addPaired, mergePaired } from './intervals.js';
import type { PairedBucket } from './intervals.js';
import {
  LegShadowTracker, ProbeTracker, canShadowLegs, emptyProbeStats, mergeProbeStats,
} from './probe.js';
import type { LegShadowStats, ProbeModule, ProbeStats } from './probe.js';

export const ALL_DECLARER_SEATS: readonly DeclarerIdx[] = [0, 1, 2, 3];
/** 默认固定 P0 坐庄：每副每等级 1 个三元组，等手数下有 4 倍独立发牌。 */
export const DEFAULT_DECLARER_SEATS: readonly DeclarerIdx[] = [0];
export const HANDS_PER_TRIPLE = 3;

/**
 * 解析 `--declarer-seats`：`all` = P0..P3 轮转；否则逗号分隔的 0..3。
 * 去重、升序；非法项报错并指出该项。
 */
export function parseDeclarerSeats(spec: string): DeclarerIdx[] {
  const trimmed = spec.trim();
  if (trimmed === '') throw new Error('--declarer-seats 不能为空（可用 0 或 all）');
  if (trimmed.toLowerCase() === 'all') return [...ALL_DECLARER_SEATS];

  const out = new Set<DeclarerIdx>();
  for (const raw of trimmed.split(',')) {
    const token = raw.trim();
    if (token === '') throw new Error(`--declarer-seats 含空项: 「${spec}」`);
    if (!/^[0-3]$/.test(token)) {
      throw new Error(`--declarer-seats 非法庄位: ${token}（可用 0..3，或 all）`);
    }
    out.add(Number(token) as DeclarerIdx);
  }
  return [...out].sort((a, b) => a - b);
}

export type DeclarerIdx = 0 | 1 | 2 | 3;
export type LegKind = 'AB' | 'BA' | 'BB';
export type Outcome = 'a' | 'b' | 'draw';

export interface TripleMetrics {
  tierNorthStar: number;
  tierDeclarerGain: number;
  tierDefenderGain: number;
  ptsNorthStar: number;
  ptsDeclarerGain: number;
  ptsDefenderGain: number;
  /** sign(tierNorthStar)。 */
  outcome: Outcome;
}

export interface Triple {
  level: number;
  declarerIdx: DeclarerIdx;
  /** 三条腿的闲家最终分（已含中止结算）。 */
  ab: number;
  ba: number;
  bb: number;
  metrics: TripleMetrics;
  eventAB: HandEvent;
  eventBA: HandEvent;
  eventBB: HandEvent;
  /** 该三元组里已结算的中止腿数。 */
  settledHands: number;
  /** probe：AB 腿里 A 是否实际改了牌。未启用 probe 或未改牌时为 undefined。 */
  changedAB?: boolean;
  /** probe：BA 腿里 A 是否实际改了牌。 */
  changedBA?: boolean;
  /** probe 影子判定；未启用 probe 或短路/校验时为 undefined。 */
  shadow?: { ab: LegShadowStats; ba: LegShadowStats };
}

export type ScenarioSuit = 'overall' | 'suited' | 'nt';
export type ScenarioRole = 'overall' | 'declarer' | 'defender';

/** 场景：等级（null = 总体）× 主牌 × 角色。等级行恒为 role='overall'。 */
export interface Scenario {
  level: number | null;
  suit: ScenarioSuit;
  role: ScenarioRole;
}

/** 一个场景的统计：发牌级净升级三分类 + 按副均值的分差配对桶。 */
export interface ScenarioStats {
  tier: TierBucket;
  pts: PairedBucket;
}

/** probe 逐副场景增量（用于按受影响前缀重放 probeScenarios）。 */
export interface ProbeScenarioUpdate {
  key: string;
  outcome: Outcome;
  ptsMean: number;
}

/**
 * probe 逐副记录（按发牌顺序）。只记录有 probe 活动（命中/改牌/受影响）的发牌；
 * 用于在主循环里按精确的「前 k 个受影响发牌」前缀重算受影响统计。
 */
export interface ProbeDealRecord {
  hits: number;
  changedDecisions: number;
  affected: boolean;
  /** 受影响发牌的发牌多数决结果；未受影响为 null。 */
  outcome: Outcome | null;
  affectedTriples: number;
  tripleA: number;
  tripleB: number;
  tierSum: number;
  ptsSum: number;
  /** 该副对 probeScenarios 的增量（仅受影响时有）。 */
  scenarios: ProbeScenarioUpdate[];
}

/** 北极星场景：全部等级、主牌=总体、角色=总体。 */
export const CORE_SCENARIO: Scenario = { level: null, suit: 'overall', role: 'overall' };

export function scenarioKey(s: Scenario): string {
  return `${s.level === null ? '*' : s.level}|${s.suit}|${s.role}`;
}

/**
 * 报告中的场景矩阵：等级=总体时 3 主牌 × 3 角色 = 9 种；多等级时每个等级
 * 再出 3 个主牌行（角色=总体）。单等级不展开等级行。
 */
export function scenariosForLevels(levels: readonly number[]): Scenario[] {
  const out: Scenario[] = [];
  for (const suit of ['overall', 'suited', 'nt'] as const) {
    for (const role of ['overall', 'declarer', 'defender'] as const) {
      out.push({ level: null, suit, role });
    }
  }
  if (levels.length > 1) {
    for (const level of levels) {
      for (const suit of ['overall', 'suited', 'nt'] as const) {
        out.push({ level, suit, role: 'overall' });
      }
    }
  }
  return out;
}

/** 该三元组在场景下“被比较的两条腿”。 */
function comparedLegs(t: Triple, role: ScenarioRole): [HandEvent, HandEvent] {
  if (role === 'declarer') return [t.eventAB, t.eventBB];
  if (role === 'defender') return [t.eventBA, t.eventBB];
  return [t.eventAB, t.eventBA];
}

function legsMatchSuit(legs: readonly [HandEvent, HandEvent], suit: ScenarioSuit): boolean {
  if (suit === 'overall') return true;
  return legs.every(ev => suit === 'suited' ? ev.trumpSuit !== null : ev.trumpSuit === null);
}

/** 三元组是否进入该场景（等级 + 被比较两腿的主牌类型）。 */
export function tripleInScenario(t: Triple, s: Scenario): boolean {
  if (s.level !== null && t.level !== s.level) return false;
  return legsMatchSuit(comparedLegs(t, s.role), s.suit);
}

function tierOfRole(t: Triple, role: ScenarioRole): number {
  if (role === 'declarer') return t.metrics.tierDeclarerGain;
  if (role === 'defender') return t.metrics.tierDefenderGain;
  return t.metrics.tierNorthStar;
}

function ptsOfRole(t: Triple, role: ScenarioRole): number {
  if (role === 'declarer') return t.metrics.ptsDeclarerGain;
  if (role === 'defender') return t.metrics.ptsDefenderGain;
  return t.metrics.ptsNorthStar;
}

export interface DealRunConfig {
  /** 64 位 base seed；发牌 k = 链 0 的 deck 流第 k 次抽取。 */
  seed: ArenaSeed;
  levels: readonly number[];
  strategyA: Strategy;
  strategyB: Strategy;
  /** 坐庄的座位；默认固定 P0，`ALL_DECLARER_SEATS` = 四庄位轮转。 */
  declarerSeats?: readonly DeclarerIdx[];
  /** 可选 probe 条件：只统计命中且 A 实际改牌的发牌/三元组。 */
  probe?: ProbeModule;
  /** false = 跳过跟牌验牌（调用方保证跟牌合法）；领出与甩牌判据保留。 */
  followVerify?: boolean;
  /**
   * probe 短路：影子判定未改牌的腿直接合成 [B,B] 的结果（需要 probe）。
   * 依赖 probe 条件无假阴性，正式跑前必须有 --probe-check 真打校验。
   */
  skipLegs?: boolean;
  /** 校验模式：不短路，但把影子判定随三元组返回（probe-check 真打校验用）。 */
  verifyShadow?: boolean;
  /**
   * 影子判定里 A 面用的策略；默认 strategyA。probe-check 传原始 A，
   * 避免影子调用触发自检 wrapper 的重复计数。
   */
  shadowStrategyA?: Strategy;
  /**
   * 影子判定用的条件模块；默认 probe。probe-check 单独传入，
   * 避免为了影子而启用真实腿上的 ProbeTracker（会重复计数自检比较）。
   */
  shadowProbe?: ProbeModule;
}

export interface DealSweepOptions extends DealRunConfig {
  dealIndex: number;
  /**
   * 已从链 0 的 deck 流抽到的这一副牌。连续发牌时由 `runDealDeals` 传入，
   * 避免按 dealIndex 重放整条流；缺省时由 seed + dealIndex 现场重放。
   */
  deck?: Card[];
}

export interface DealSweepResult {
  dealIndex: number;
  triples: Triple[];
  /** 实际执行的腿数（短路合成的腿不计入）。 */
  handsPlayed: number;
  abortedHands: number;
  settledHands: number;
  settledByBanker: number;
  settledByAttacker: number;
  tricksPlayed: number;
  /** 被短路合成为 [B,B] 结果的腿数。 */
  skippedLegs: number;
  /** 至少有一条腿被短路的三元组数。 */
  skippedTriples: number;
  /** probe 计数；未启用时为 undefined（测试里的合成结果也可省略）。 */
  probe?: ProbeStats;
}

/** 由三条腿的闲家分拼出六项指标与北极星三分类。 */
export function tripleMetrics(ab: number, ba: number, bb: number): TripleMetrics {
  const tAB = tierOf(ab);
  const tBA = tierOf(ba);
  const tBB = tierOf(bb);
  const tierNorthStar = tBA - tAB;
  return {
    tierNorthStar,
    tierDeclarerGain: tBB - tAB,
    tierDefenderGain: tBA - tBB,
    ptsNorthStar: ba - ab,
    ptsDeclarerGain: bb - ab,
    ptsDefenderGain: ba - bb,
    outcome: signOf(tierNorthStar),
  };
}

export function signOf(d: number): Outcome {
  return d > 0 ? 'a' : d < 0 ? 'b' : 'draw';
}

/**
 * 策略落位：`[A,B]` / `[B,A]` 描述的是**角色**（第一个 = 庄家策略），
 * 不是字面元组。座位 0/2 用 strategies[0]，1/3 用 strategies[1]。
 */
export function strategiesForLeg(
  declarerIdx: DeclarerIdx,
  leg: LegKind,
  strategyA: Strategy,
  strategyB: Strategy,
): [Strategy, Strategy] {
  const declarer = leg === 'AB' ? strategyA : strategyB;
  const defender = leg === 'BA' ? strategyA : strategyB;
  return declarerIdx % 2 === 0 ? [declarer, defender] : [defender, declarer];
}

/** 该腿里策略 A 所在的奇偶队；BB 腿没有 A，返回 null。 */
export function aParityForLeg(declarerIdx: DeclarerIdx, leg: LegKind): 0 | 1 | null {
  if (leg === 'BB') return null;
  const declarerParity = (declarerIdx % 2) as 0 | 1;
  return leg === 'AB' ? declarerParity : ((1 - declarerParity) as 0 | 1);
}

/** 四家任一人的 25 张手牌里同时有两张大王或两张小王。底牌不算（亮主在拿底牌前）。 */
export function hasJokerPairDeal(deck: Card[]): boolean {
  return dealtHands(deck).some(hand =>
    hand.filter(c => c.rank === Rank.BigJoker).length >= 2
    || hand.filter(c => c.rank === Rank.SmallJoker).length >= 2);
}

function emptySweep(dealIndex: number): DealSweepResult {
  return {
    dealIndex, triples: [],
    handsPlayed: 0, abortedHands: 0, settledHands: 0,
    settledByBanker: 0, settledByAttacker: 0, tricksPlayed: 0,
    skippedLegs: 0, skippedTriples: 0,
    probe: emptyProbeStats(),
  };
}

/** 把一条实际执行的腿计入执行量诊断。 */
function countPlayedHand(out: DealSweepResult, ev: HandEvent): void {
  out.handsPlayed += 1;
  out.tricksPlayed += ev.tricksPlayed;
  if (!ev.aborted) return;
  out.abortedHands += 1;
  if (!ev.settled) return;
  out.settledHands += 1;
  if (ev.abortCause === 'banker') out.settledByBanker += 1;
  else out.settledByAttacker += 1;
}

/**
 * 跑一副牌的全部等级、配置庄位。每个三元组先打 [B,B]（公共基准），再打 [A,B]/[B,A]。
 *
 * probe 短路（`skipLegs`）时，[B,B] 的同一趟还兼任影子对局：按座位奇偶把每个决策归到
 * AB/BA 的 A 面，在 BB 状态上调用 A 与 B 比较。判定未改牌的腿直接用 [B,B] 的事件合成，
 * 不实际执行——等价前提见 `LegShadowTracker`。
 */
export function runDealSweep(o: DealSweepOptions): DealSweepResult {
  const deck = o.deck ?? deckForHand(o.seed, 0, o.dealIndex);
  const declarerSeats = o.declarerSeats ?? DEFAULT_DECLARER_SEATS;
  if (declarerSeats.length === 0) throw new Error('declarerSeats 不能为空');
  const out = emptySweep(o.dealIndex);
  const probeStats = emptyProbeStats();
  out.probe = probeStats;
  const probe = o.probe;
  const shadowProbe = o.shadowProbe ?? probe;
  const shadowA = o.shadowStrategyA ?? o.strategyA;
  // 影子的亮主调用时机必须与真打一致；不一致时退化为完整三腿（不短路）。
  const shadowEnabled = shadowProbe !== undefined
    && (o.skipLegs === true || o.verifyShadow === true)
    && canShadowLegs(shadowA, o.strategyB);
  const skipLegs = shadowEnabled && probe !== undefined && o.skipLegs === true;
  /** 本副所有三元组的胜负（不受是否改牌影响），供发牌多数决。 */
  let allTripleA = 0;
  let allTripleB = 0;
  let sweepChanged = false;

  for (const level of o.levels) {
    for (const declarerIdx of declarerSeats) {
      const base = {
        deck, handIndex: level, declarerIdx, level, attackerLevel: level, isFirstHand: false,
      };
      const shadow = shadowEnabled
        ? new LegShadowTracker(shadowProbe!, shadowA, declarerIdx)
        : null;
      const eventBB = playHand({
        ...base,
        strategies: strategiesForLeg(declarerIdx, 'BB', o.strategyA, shadow ? shadow.wrap(o.strategyB) : o.strategyB),
        followVerify: o.followVerify,
      });
      countPlayedHand(out, eventBB);

      const playLeg = (leg: 'AB' | 'BA'): { ev: HandEvent; changed: boolean; skipped: boolean } => {
        if (skipLegs && shadow && shadow.clean(leg)) {
          // 合成腿没有 A 的真实决策：用影子沿 BB 轨迹的命中数补齐 probe.hits 口径，
          // 使同一 seed 的 hits/changedDecisions 与不短路时一致（changed 恒为 0）。
          probeStats.hits += shadow.hits(leg);
          return { ev: { ...eventBB }, changed: false, skipped: true };
        }
        const tracker = probe ? new ProbeTracker(probe, o.strategyB, probeStats) : null;
        const stratA = tracker ? tracker.wrap(o.strategyA) : o.strategyA;
        const ev = playHand({
          ...base, strategies: strategiesForLeg(declarerIdx, leg, stratA, o.strategyB),
          followVerify: o.followVerify,
        });
        return { ev, changed: tracker?.takeChanged() ?? false, skipped: false };
      };

      const ab = playLeg('AB');
      const ba = playLeg('BA');
      if (!ab.skipped) countPlayedHand(out, ab.ev);
      if (!ba.skipped) countPlayedHand(out, ba.ev);
      if (ab.skipped) out.skippedLegs += 1;
      if (ba.skipped) out.skippedLegs += 1;
      if (ab.skipped || ba.skipped) out.skippedTriples += 1;

      const metrics = tripleMetrics(ab.ev.finalPts, ba.ev.finalPts, eventBB.finalPts);
      const settledHands = [ab.ev, ba.ev, eventBB]
        .filter(ev => ev.aborted && ev.settled).length;
      out.triples.push({
        level, declarerIdx,
        ab: ab.ev.finalPts, ba: ba.ev.finalPts, bb: eventBB.finalPts,
        metrics, eventAB: ab.ev, eventBA: ba.ev, eventBB, settledHands,
        changedAB: ab.changed || undefined,
        changedBA: ba.changed || undefined,
        shadow: shadow ? { ab: { ...shadow.ab }, ba: { ...shadow.ba } } : undefined,
      });

      if (metrics.tierNorthStar > 0) allTripleA += 1;
      else if (metrics.tierNorthStar < 0) allTripleB += 1;

      if (ab.changed || ba.changed) {
        sweepChanged = true;
        probeStats.affectedTriples += 1;
        if (metrics.tierNorthStar > 0) probeStats.tripleA += 1;
        else if (metrics.tierNorthStar < 0) probeStats.tripleB += 1;
        probeStats.tierSum += metrics.tierNorthStar;
        probeStats.ptsSum += metrics.ptsNorthStar;
      }
    }
  }

  if (sweepChanged) {
    probeStats.affectedDeals += 1;
    if (allTripleA > allTripleB) probeStats.dealA += 1;
    else if (allTripleB > allTripleA) probeStats.dealB += 1;
    else probeStats.dealDraw += 1;
  }

  return out;
}

// ---- stats ----

/** 三元组级三分类 + 六项按副均值桶。 */
export interface DealSplitStats {
  tierNorthStar: PairedBucket;
  tierDeclarerGain: PairedBucket;
  tierDefenderGain: PairedBucket;
  ptsNorthStar: PairedBucket;
  ptsDeclarerGain: PairedBucket;
  ptsDefenderGain: PairedBucket;
  /** 三元组级北极星三分类。 */
  outcome: TierBucket;
  /** 三元组级旧 solo「庄家升级」。 */
  tierDeclarer: TierBucket;
  /** 三元组级旧 solo「闲家升级」。 */
  tierDefender: TierBucket;
  triples: number;
}

/**
 * 小局分析里胜率类指标的逐副配对差（A 胜率 − B 胜率）。
 * 每副牌只加一次；两条腿都有可用样本才计。
 */
export interface WinRateStats {
  overall: PairedBucket;
  banker: PairedBucket;
  attacker: PairedBucket;
  bankerByLevel: Map<number, PairedBucket>;
  attackerByLevel: Map<number, PairedBucket>;
}

export interface DealStats {
  overall: DealSplitStats;
  levels: Map<number, DealSplitStats>;
  seats: Map<DeclarerIdx, DealSplitStats>;
  /** (等级 × 庄位) 交叉桶，键 `${level}:${seat}`。 */
  levelSeats: Map<string, DealSplitStats>;
  /** 场景矩阵（见 scenariosForLevels）；发牌级净升级 + 按副分差。 */
  scenarios: Map<string, ScenarioStats>;
  /** probe：与 scenarios 同键，但只收「本场景内相关 A 腿实际改牌」的发牌。 */
  probeScenarios: Map<string, ScenarioStats>;
  /** 小局分析胜率类指标的逐副配对桶。 */
  winRates: WinRateStats;
  /** 发牌口径：多数决。驱动显著性。 */
  dealOutcome: TierBucket;
  /** probe 统计；未启用 probe 时为空桶。 */
  probe: ProbeStats;
  /** probe 逐副记录（仅 probe 模式且逐副启用记录时非空；用于受影响前缀判定）。 */
  probeRecords: ProbeDealRecord[];
  /** 80 分口径，只喂 AB/BA 两腿。 */
  statsA: StrategyStats;
  statsB: StrategyStats;
  handWinsA: number;
  handWinsB: number;
  acceptedDeals: number;
  handsPlayed: number;
  abortedHands: number;
  settledHands: number;
  settledByBanker: number;
  settledByAttacker: number;
  tricksPlayed: number;
  /** 被短路合成 [B,B] 结果的腿数（仅 probe 短路时非零）。 */
  skippedLegs: number;
  /** 至少有一条腿被短路的三元组数。 */
  skippedTriples: number;
}

const emptySplit = (): DealSplitStats => ({
  tierNorthStar: emptyPaired(),
  tierDeclarerGain: emptyPaired(),
  tierDefenderGain: emptyPaired(),
  ptsNorthStar: emptyPaired(),
  ptsDeclarerGain: emptyPaired(),
  ptsDefenderGain: emptyPaired(),
  outcome: emptyTier(),
  tierDeclarer: emptyTier(),
  tierDefender: emptyTier(),
  triples: 0,
});

const emptyScenarioStats = (): ScenarioStats => ({ tier: emptyTier(), pts: emptyPaired() });

function emptyWinRates(levels: readonly number[]): WinRateStats {
  return {
    overall: emptyPaired(),
    banker: emptyPaired(),
    attacker: emptyPaired(),
    bankerByLevel: new Map(levels.map(lv => [lv, emptyPaired()])),
    attackerByLevel: new Map(levels.map(lv => [lv, emptyPaired()])),
  };
}

export function createDealStats(
  levels: readonly number[],
  declarerSeats: readonly DeclarerIdx[] = DEFAULT_DECLARER_SEATS,
): DealStats {
  if (declarerSeats.length === 0) throw new Error('declarerSeats 不能为空');
  const levelSeats = new Map<string, DealSplitStats>();
  for (const level of levels) {
    for (const seat of declarerSeats) levelSeats.set(`${level}:${seat}`, emptySplit());
  }
  const scenarios = new Map<string, ScenarioStats>();
  const probeScenarios = new Map<string, ScenarioStats>();
  for (const scenario of scenariosForLevels(levels)) {
    scenarios.set(scenarioKey(scenario), emptyScenarioStats());
    probeScenarios.set(scenarioKey(scenario), emptyScenarioStats());
  }
  return {
    overall: emptySplit(),
    levels: new Map(levels.map(lv => [lv, emptySplit()])),
    seats: new Map(declarerSeats.map(seat => [seat, emptySplit()])),
    levelSeats,
    scenarios,
    probeScenarios,
    winRates: emptyWinRates(levels),
    dealOutcome: emptyTier(),
    probe: emptyProbeStats(),
    probeRecords: [],
    statsA: createStats(),
    statsB: createStats(),
    handWinsA: 0,
    handWinsB: 0,
    acceptedDeals: 0,
    handsPlayed: 0,
    abortedHands: 0,
    settledHands: 0,
    settledByBanker: 0,
    settledByAttacker: 0,
    tricksPlayed: 0,
    skippedLegs: 0,
    skippedTriples: 0,
  };
}

/** 三元组的六项均值（按副汇总用）。 */
export function meanTripleMetrics(triples: readonly Triple[]): Omit<TripleMetrics, 'outcome'> {
  const n = triples.length;
  const sum = (pick: (m: TripleMetrics) => number): number =>
    triples.reduce((s, t) => s + pick(t.metrics), 0) / n;
  return {
    tierNorthStar: sum(m => m.tierNorthStar),
    tierDeclarerGain: sum(m => m.tierDeclarerGain),
    tierDefenderGain: sum(m => m.tierDefenderGain),
    ptsNorthStar: sum(m => m.ptsNorthStar),
    ptsDeclarerGain: sum(m => m.ptsDeclarerGain),
    ptsDefenderGain: sum(m => m.ptsDefenderGain),
  };
}

/** 把一个分组的三元组并进 split：三分类逐三元组，六项均值每副只记一次。 */
function addSplit(split: DealSplitStats, triples: readonly Triple[]): void {
  if (triples.length === 0) return;
  for (const t of triples) {
    addTier(split.outcome, t.metrics.outcome);
    addTier(split.tierDeclarer, signOf(t.metrics.tierDeclarerGain));
    addTier(split.tierDefender, signOf(t.metrics.tierDefenderGain));
    split.triples += 1;
  }
  const mean = meanTripleMetrics(triples);
  addPaired(split.tierNorthStar, mean.tierNorthStar);
  addPaired(split.tierDeclarerGain, mean.tierDeclarerGain);
  addPaired(split.tierDefenderGain, mean.tierDefenderGain);
  addPaired(split.ptsNorthStar, mean.ptsNorthStar);
  addPaired(split.ptsDeclarerGain, mean.ptsDeclarerGain);
  addPaired(split.ptsDefenderGain, mean.ptsDefenderGain);
}

function getOrCreate<T>(map: Map<T, DealSplitStats>, key: T): DealSplitStats {
  let split = map.get(key);
  if (!split) { split = emptySplit(); map.set(key, split); }
  return split;
}

function getOrCreatePaired<K>(map: Map<K, PairedBucket>, key: K): PairedBucket {
  let bucket = map.get(key);
  if (!bucket) { bucket = emptyPaired(); map.set(key, bucket); }
  return bucket;
}

/**
 * 该三元组在场景角色下是否发生过「相关 A 腿改牌」：
 * 庄家行看 AB（A 庄），闲家行看 BA（A 闲），总体行看任一腿。
 */
function tripleChangedForRole(t: Triple, role: ScenarioRole): boolean {
  if (role === 'declarer') return t.changedAB === true;
  if (role === 'defender') return t.changedBA === true;
  return t.changedAB === true || t.changedBA === true;
}

/**
 * 场景统计：每副牌在每个场景内只记一次。
 * 净升级 = 合格三元组按符号多数决（多者胜、相等平）；分差 = 合格三元组均值。
 * 没有任何合格三元组的发牌不进该场景（分母只数参与本场景的发牌）。
 *
 * probe 版（probeScenarios）用同一套按副聚合，只把样本缩到「本场景内有相关腿改牌」
 * 的发牌：分子仍是该副在场景内的多数决/均值，只缩分母。核心场景因此与
 * probe.dealA/B/draw 逐数一致。
 */
function addScenarioStats(acc: DealStats, triples: readonly Triple[]): ProbeScenarioUpdate[] {
  const updates: ProbeScenarioUpdate[] = [];
  const levels = [...acc.levels.keys()];
  for (const scenario of scenariosForLevels(levels)) {
    const key = scenarioKey(scenario);
    const split = acc.scenarios.get(key);
    if (!split) continue;
    const eligible = triples.filter(t => tripleInScenario(t, scenario));
    if (eligible.length === 0) continue;

    let a = 0;
    let b = 0;
    for (const t of eligible) {
      const d = tierOfRole(t, scenario.role);
      if (d > 0) a += 1;
      else if (d < 0) b += 1;
    }
    const outcome: Outcome = a > b ? 'a' : b > a ? 'b' : 'draw';
    const ptsMean = eligible.reduce((sum, t) => sum + ptsOfRole(t, scenario.role), 0) / eligible.length;
    addTier(split.tier, outcome);
    addPaired(split.pts, ptsMean);

    if (scenario.level === null && scenario.suit === 'overall' && scenario.role === 'overall') {
      addTier(acc.dealOutcome, outcome);
    }

    if (!eligible.some(t => tripleChangedForRole(t, scenario.role))) continue;
    const probeSplit = acc.probeScenarios.get(key);
    if (!probeSplit) continue;
    addTier(probeSplit.tier, outcome);
    addPaired(probeSplit.pts, ptsMean);
    updates.push({ key, outcome, ptsMean });
  }
  return updates;
}

interface RateTally {
  aWins: number;
  aHands: number;
  bWins: number;
  bHands: number;
}

const emptyRateTally = (): RateTally => ({ aWins: 0, aHands: 0, bWins: 0, bHands: 0 });

/** AB = A 当庄，BA = B 当庄；未结算中止腿与 80 分口径一样不进分母。 */
function tallyRates(triples: readonly Triple[]): {
  overall: RateTally;
  banker: RateTally;
  attacker: RateTally;
} {
  const overall = emptyRateTally();
  const banker = emptyRateTally();
  const attacker = emptyRateTally();
  for (const t of triples) {
    const ab = t.eventAB;
    const ba = t.eventBA;
    if (!(ab.aborted && !ab.settled)) {
      const aWin = ab.bankerWon ? 1 : 0;
      overall.aWins += aWin;
      overall.aHands += 1;
      overall.bWins += 1 - aWin;
      overall.bHands += 1;
      banker.aWins += aWin;
      banker.aHands += 1;
      attacker.bWins += 1 - aWin;
      attacker.bHands += 1;
    }
    if (!(ba.aborted && !ba.settled)) {
      const bWin = ba.bankerWon ? 1 : 0;
      overall.aWins += 1 - bWin;
      overall.aHands += 1;
      overall.bWins += bWin;
      overall.bHands += 1;
      banker.bWins += bWin;
      banker.bHands += 1;
      attacker.aWins += 1 - bWin;
      attacker.aHands += 1;
    }
  }
  return { overall, banker, attacker };
}

function addRateDiff(bucket: PairedBucket, tally: RateTally): void {
  if (tally.aHands === 0 || tally.bHands === 0) return;
  addPaired(bucket, tally.aWins / tally.aHands - tally.bWins / tally.bHands);
}

/** 小局分析胜率类指标的逐副配对差（每副只加一次）。 */
function addWinRates(acc: DealStats, triples: readonly Triple[]): void {
  const all = tallyRates(triples);
  addRateDiff(acc.winRates.overall, all.overall);
  addRateDiff(acc.winRates.banker, all.banker);
  addRateDiff(acc.winRates.attacker, all.attacker);

  const byLevel = new Map<number, Triple[]>();
  for (const t of triples) {
    const group = byLevel.get(t.level);
    if (group) group.push(t); else byLevel.set(t.level, [t]);
  }
  for (const [level, group] of byLevel) {
    const rates = tallyRates(group);
    addRateDiff(getOrCreatePaired(acc.winRates.bankerByLevel, level), rates.banker);
    addRateDiff(getOrCreatePaired(acc.winRates.attackerByLevel, level), rates.attacker);
  }
}

/** 把一副牌的扫描结果并进累加器。 */
export function addDealSweep(acc: DealStats, res: DealSweepResult, recordProbe = false): void {
  acc.acceptedDeals += 1;
  if (res.probe) acc.probe = mergeProbeStats(acc.probe, res.probe);
  acc.handsPlayed += res.handsPlayed;
  acc.abortedHands += res.abortedHands;
  acc.settledHands += res.settledHands;
  acc.settledByBanker += res.settledByBanker;
  acc.settledByAttacker += res.settledByAttacker;
  acc.tricksPlayed += res.tricksPlayed;
  acc.skippedLegs += res.skippedLegs;
  acc.skippedTriples += res.skippedTriples;

  const triples = res.triples;
  if (triples.length === 0) return; // 理论上不会：keep 的等级总会产出 4 个三元组

  addSplit(acc.overall, triples);

  const byLevel = new Map<number, Triple[]>();
  const bySeat = new Map<DeclarerIdx, Triple[]>();
  const byLevelSeat = new Map<string, Triple[]>();
  for (const t of triples) {
    const ls = byLevel.get(t.level);
    if (ls) ls.push(t); else byLevel.set(t.level, [t]);
    const ss = bySeat.get(t.declarerIdx);
    if (ss) ss.push(t); else bySeat.set(t.declarerIdx, [t]);
    const key = `${t.level}:${t.declarerIdx}`;
    const lss = byLevelSeat.get(key);
    if (lss) lss.push(t); else byLevelSeat.set(key, [t]);
  }
  for (const [level, group] of byLevel) addSplit(getOrCreate(acc.levels, level), group);
  for (const [seat, group] of bySeat) addSplit(getOrCreate(acc.seats, seat), group);
  for (const [key, group] of byLevelSeat) addSplit(getOrCreate(acc.levelSeats, key), group);

  const probeScenarioUpdates = addScenarioStats(acc, triples);
  addWinRates(acc, triples);

  if (recordProbe && res.probe) {
    const p = res.probe;
    const affected = p.affectedDeals > 0;
    if (p.hits > 0 || p.changedDecisions > 0 || affected) {
      const outcome: Outcome | null = affected
        ? (p.dealA > 0 ? 'a' : p.dealB > 0 ? 'b' : 'draw')
        : null;
      acc.probeRecords.push({
        hits: p.hits,
        changedDecisions: p.changedDecisions,
        affected,
        outcome,
        affectedTriples: p.affectedTriples,
        tripleA: p.tripleA,
        tripleB: p.tripleB,
        tierSum: p.tierSum,
        ptsSum: p.ptsSum,
        scenarios: affected ? probeScenarioUpdates : [],
      });
    }
  }

  // 80 分口径（只喂 AB/BA）。
  for (const t of triples) {
    const parityAB = (t.declarerIdx % 2) as 0 | 1;
    const parityBA = (1 - parityAB) as 0 | 1;
    addHandStats(acc.statsA, t.eventAB, parityAB);
    addHandStats(acc.statsB, t.eventAB, (1 - parityAB) as 0 | 1);
    addHandStats(acc.statsA, t.eventBA, parityBA);
    addHandStats(acc.statsB, t.eventBA, (1 - parityBA) as 0 | 1);

    for (const [ev, aParity] of [
      [t.eventAB, parityAB] as const,
      [t.eventBA, parityBA] as const,
    ]) {
      if (ev.aborted && !ev.settled) continue;
      const aIsBanker = ev.teamBanker === aParity;
      const aWon = aIsBanker ? ev.bankerWon : !ev.bankerWon;
      if (aWon) acc.handWinsA += 1;
      else acc.handWinsB += 1;
    }
  }
}

/** 跑一段连续区间的发牌，合并进一个累加器。 */
export function runDealDeals(
  seed: ArenaSeed,
  dealStart: number,
  dealCount: number,
  levels: readonly number[],
  strategyA: Strategy,
  strategyB: Strategy,
  declarerSeats: readonly DeclarerIdx[] = DEFAULT_DECLARER_SEATS,
  probe?: ProbeModule,
  followVerify = true,
  skipLegs = false,
): DealStats {
  const acc = createDealStats(levels, declarerSeats);
  // 进程内游标：与逐 dealIndex 重放逐副等价；连续区间只前进差值，不在每个
  // batch 上从序号 0 重放（后者使长跑成本随 deal 序号线性增长）。
  for (let k = dealStart; k < dealStart + dealCount; k++) {
    addDealSweep(acc, runDealSweep({
      seed, dealIndex: k, deck: deckAt(seed, 0, k), levels, strategyA, strategyB,
      declarerSeats, probe, followVerify, skipLegs,
    }), probe !== undefined);
  }
  return acc;
}

// ---- merge / JSON ----

function mergeTier(a: TierBucket, b: TierBucket): TierBucket {
  return { n: a.n + b.n, a: a.a + b.a, b: a.b + b.b, draw: a.draw + b.draw };
}

export function mergeSplit(a: DealSplitStats, b: DealSplitStats): DealSplitStats {
  return {
    tierNorthStar: mergePaired(a.tierNorthStar, b.tierNorthStar),
    tierDeclarerGain: mergePaired(a.tierDeclarerGain, b.tierDeclarerGain),
    tierDefenderGain: mergePaired(a.tierDefenderGain, b.tierDefenderGain),
    ptsNorthStar: mergePaired(a.ptsNorthStar, b.ptsNorthStar),
    ptsDeclarerGain: mergePaired(a.ptsDeclarerGain, b.ptsDeclarerGain),
    ptsDefenderGain: mergePaired(a.ptsDefenderGain, b.ptsDefenderGain),
    outcome: mergeTier(a.outcome, b.outcome),
    tierDeclarer: mergeTier(a.tierDeclarer, b.tierDeclarer),
    tierDefender: mergeTier(a.tierDefender, b.tierDefender),
    triples: a.triples + b.triples,
  };
}

function mergeSplitMap<K>(a: Map<K, DealSplitStats>, b: Map<K, DealSplitStats>): Map<K, DealSplitStats> {
  const out = new Map<K, DealSplitStats>();
  for (const [k, v] of a) out.set(k, mergeSplit(emptySplit(), v));
  for (const [k, v] of b) {
    const cur = out.get(k);
    out.set(k, cur ? mergeSplit(cur, v) : mergeSplit(emptySplit(), v));
  }
  return out;
}

function mergeScenarioMap(
  a: Map<string, ScenarioStats>,
  b: Map<string, ScenarioStats>,
): Map<string, ScenarioStats> {
  const out = new Map<string, ScenarioStats>();
  const mergeInto = (into: ScenarioStats | undefined, from: ScenarioStats): ScenarioStats => ({
    tier: mergeTier(into?.tier ?? emptyTier(), from.tier),
    pts: mergePaired(into?.pts ?? emptyPaired(), from.pts),
  });
  for (const [k, v] of a) out.set(k, mergeInto(undefined, v));
  for (const [k, v] of b) out.set(k, mergeInto(out.get(k), v));
  return out;
}

function mergePairedMap<K>(a: Map<K, PairedBucket>, b: Map<K, PairedBucket>): Map<K, PairedBucket> {
  const out = new Map<K, PairedBucket>();
  for (const [k, v] of a) out.set(k, mergePaired(emptyPaired(), v));
  for (const [k, v] of b) out.set(k, mergePaired(out.get(k) ?? emptyPaired(), v));
  return out;
}

function mergeWinRates(a: WinRateStats, b: WinRateStats): WinRateStats {
  return {
    overall: mergePaired(a.overall, b.overall),
    banker: mergePaired(a.banker, b.banker),
    attacker: mergePaired(a.attacker, b.attacker),
    bankerByLevel: mergePairedMap(a.bankerByLevel, b.bankerByLevel),
    attackerByLevel: mergePairedMap(a.attackerByLevel, b.attackerByLevel),
  };
}

export function mergeDealStats(a: DealStats, b: DealStats): DealStats {
  const levels = mergeSplitMap(a.levels, b.levels);
  const sortedLevels = new Map([...levels.entries()].sort((x, y) => x[0] - y[0]));
  return {
    overall: mergeSplit(a.overall, b.overall),
    levels: sortedLevels,
    seats: mergeSplitMap(a.seats, b.seats),
    levelSeats: mergeSplitMap(a.levelSeats, b.levelSeats),
    scenarios: mergeScenarioMap(a.scenarios, b.scenarios),
    probeScenarios: mergeScenarioMap(a.probeScenarios, b.probeScenarios),
    winRates: mergeWinRates(a.winRates, b.winRates),
    dealOutcome: mergeTier(a.dealOutcome, b.dealOutcome),
    probe: mergeProbeStats(a.probe, b.probe),
    probeRecords: [...a.probeRecords, ...b.probeRecords],
    statsA: mergeStats(a.statsA, b.statsA),
    statsB: mergeStats(a.statsB, b.statsB),
    handWinsA: a.handWinsA + b.handWinsA,
    handWinsB: a.handWinsB + b.handWinsB,
    acceptedDeals: a.acceptedDeals + b.acceptedDeals,
    handsPlayed: a.handsPlayed + b.handsPlayed,
    abortedHands: a.abortedHands + b.abortedHands,
    settledHands: a.settledHands + b.settledHands,
    settledByBanker: a.settledByBanker + b.settledByBanker,
    settledByAttacker: a.settledByAttacker + b.settledByAttacker,
    tricksPlayed: a.tricksPlayed + b.tricksPlayed,
    skippedLegs: a.skippedLegs + b.skippedLegs,
    skippedTriples: a.skippedTriples + b.skippedTriples,
  };
}

function splitToJSON(s: DealSplitStats): Record<string, unknown> {
  return {
    tierNorthStar: { ...s.tierNorthStar },
    tierDeclarerGain: { ...s.tierDeclarerGain },
    tierDefenderGain: { ...s.tierDefenderGain },
    ptsNorthStar: { ...s.ptsNorthStar },
    ptsDeclarerGain: { ...s.ptsDeclarerGain },
    ptsDefenderGain: { ...s.ptsDefenderGain },
    outcome: { ...s.outcome },
    tierDeclarer: { ...s.tierDeclarer },
    tierDefender: { ...s.tierDefender },
    triples: s.triples,
  };
}

function splitFromJSON(j: Record<string, any>): DealSplitStats {
  const bucket = (v: PairedBucket): PairedBucket => ({ ...v });
  return {
    tierNorthStar: bucket(j.tierNorthStar),
    tierDeclarerGain: bucket(j.tierDeclarerGain),
    tierDefenderGain: bucket(j.tierDefenderGain),
    ptsNorthStar: bucket(j.ptsNorthStar),
    ptsDeclarerGain: bucket(j.ptsDeclarerGain),
    ptsDefenderGain: bucket(j.ptsDefenderGain),
    outcome: { ...j.outcome },
    tierDeclarer: { ...j.tierDeclarer },
    tierDefender: { ...j.tierDefender },
    triples: j.triples,
  };
}

function splitMapToJSON<K extends string | number>(m: Map<K, DealSplitStats>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of m) out[String(k)] = splitToJSON(v);
  return out;
}

function scenarioToJSON(s: ScenarioStats): Record<string, unknown> {
  return { tier: { ...s.tier }, pts: { ...s.pts } };
}

function scenarioFromJSON(j: Record<string, any>): ScenarioStats {
  return { tier: { ...j.tier }, pts: { ...j.pts } };
}

function scenarioMapToJSON(m: Map<string, ScenarioStats>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of m) out[k] = scenarioToJSON(v);
  return out;
}

function pairedMapToJSON<K extends string | number>(m: Map<K, PairedBucket>): Record<string, PairedBucket> {
  const out: Record<string, PairedBucket> = {};
  for (const [k, v] of m) out[String(k)] = { ...v };
  return out;
}

function pairedMapFromJSON<K extends string | number>(
  o: Record<string, PairedBucket> | undefined,
  key: (raw: string) => K,
): Map<K, PairedBucket> {
  const out = new Map<K, PairedBucket>();
  for (const [k, v] of Object.entries(o ?? {})) out.set(key(k), { ...v });
  return out;
}

function winRatesToJSON(w: WinRateStats): Record<string, unknown> {
  return {
    overall: { ...w.overall },
    banker: { ...w.banker },
    attacker: { ...w.attacker },
    bankerByLevel: pairedMapToJSON(w.bankerByLevel),
    attackerByLevel: pairedMapToJSON(w.attackerByLevel),
  };
}

function winRatesFromJSON(j: Record<string, any>): WinRateStats {
  return {
    overall: { ...j.overall },
    banker: { ...j.banker },
    attacker: { ...j.attacker },
    bankerByLevel: pairedMapFromJSON(j.bankerByLevel, Number),
    attackerByLevel: pairedMapFromJSON(j.attackerByLevel, Number),
  };
}

export interface DealStatsJSONOptions {
  /**
   * 是否写入 worker 合并用的内部字段（逐副配对桶 `winRates`）。
   * 最终导出的结果 JSON 不含它；只有子进程回传统计时需要。
   */
  includeInternal?: boolean;
}

export function dealStatsToJSON(
  s: DealStats,
  options: DealStatsJSONOptions = {},
): Record<string, unknown> {
  const levels: Record<string, unknown> = {};
  for (const [k, v] of s.levels) levels[String(k)] = splitToJSON(v);
  const seats: Record<string, unknown> = {};
  for (const [k, v] of s.seats) seats[String(k)] = splitToJSON(v);
  return {
    version: 2,
    overall: splitToJSON(s.overall),
    levels,
    seats,
    levelSeats: splitMapToJSON(s.levelSeats),
    scenarios: scenarioMapToJSON(s.scenarios),
    probeScenarios: scenarioMapToJSON(s.probeScenarios),
    ...(options.includeInternal ? { winRates: winRatesToJSON(s.winRates) } : {}),
    dealOutcome: { ...s.dealOutcome },
    probe: { ...s.probe },
    ...(options.includeInternal ? { probeRecords: s.probeRecords } : {}),
    statsA: statsToJSON(s.statsA),
    statsB: statsToJSON(s.statsB),
    handWinsA: s.handWinsA,
    handWinsB: s.handWinsB,
    acceptedDeals: s.acceptedDeals,
    handsPlayed: s.handsPlayed,
    abortedHands: s.abortedHands,
    settledHands: s.settledHands,
    settledByBanker: s.settledByBanker,
    settledByAttacker: s.settledByAttacker,
    tricksPlayed: s.tricksPlayed,
    skippedLegs: s.skippedLegs,
    skippedTriples: s.skippedTriples,
  };
}

export function dealStatsFromJSON(j: Record<string, any>): DealStats {
  const levels = new Map<number, DealSplitStats>();
  for (const [k, v] of Object.entries((j.levels ?? {}) as Record<string, Record<string, any>>)) {
    levels.set(Number(k), splitFromJSON(v));
  }
  const seats = new Map<DeclarerIdx, DealSplitStats>();
  for (const [k, v] of Object.entries((j.seats ?? {}) as Record<string, Record<string, any>>)) {
    seats.set(Number(k) as DeclarerIdx, splitFromJSON(v));
  }
  const levelSeats = new Map<string, DealSplitStats>();
  for (const [k, v] of Object.entries((j.levelSeats ?? {}) as Record<string, Record<string, any>>)) {
    levelSeats.set(k, splitFromJSON(v));
  }
  const sortedLevels = new Map([...levels.entries()].sort((x, y) => x[0] - y[0]));
  const scenarios = new Map<string, ScenarioStats>();
  for (const [k, v] of Object.entries((j.scenarios ?? {}) as Record<string, Record<string, any>>)) {
    scenarios.set(k, scenarioFromJSON(v));
  }
  const probeScenarios = new Map<string, ScenarioStats>();
  for (const [k, v] of Object.entries((j.probeScenarios ?? {}) as Record<string, Record<string, any>>)) {
    probeScenarios.set(k, scenarioFromJSON(v));
  }
  if (scenarios.size === 0) {
    for (const scenario of scenariosForLevels([...sortedLevels.keys()])) {
      scenarios.set(scenarioKey(scenario), emptyScenarioStats());
    }
  }
  if (probeScenarios.size === 0) {
    for (const scenario of scenariosForLevels([...sortedLevels.keys()])) {
      probeScenarios.set(scenarioKey(scenario), emptyScenarioStats());
    }
  }
  return {
    overall: splitFromJSON(j.overall),
    levels: sortedLevels,
    seats: new Map([...seats.entries()].sort((x, y) => x[0] - y[0])),
    levelSeats,
    scenarios,
    probeScenarios,
    winRates: j.winRates ? winRatesFromJSON(j.winRates) : emptyWinRates([...sortedLevels.keys()]),
    dealOutcome: { ...j.dealOutcome },
    probe: j.probe ? { ...emptyProbeStats(), ...j.probe } : emptyProbeStats(),
    probeRecords: Array.isArray(j.probeRecords) ? j.probeRecords as ProbeDealRecord[] : [],
    statsA: statsFromJSON(j.statsA),
    statsB: statsFromJSON(j.statsB),
    handWinsA: j.handWinsA,
    handWinsB: j.handWinsB,
    acceptedDeals: j.acceptedDeals,
    handsPlayed: j.handsPlayed,
    abortedHands: j.abortedHands,
    settledHands: j.settledHands,
    settledByBanker: j.settledByBanker,
    settledByAttacker: j.settledByAttacker,
    tricksPlayed: j.tricksPlayed,
    skippedLegs: j.skippedLegs ?? 0,
    skippedTriples: j.skippedTriples ?? 0,
  };
}
