/**
 * 分位置跟牌策略 —— 跨类别垫牌排序与位置谓词。
 *
 * 实现分位置跟牌规格（第二家/第三家/第四家）中的垫牌优先级与
 * 位置判断：排序类别（avoid/open/add/full；forbid 为旧别名走统一梯子）、强后续判断、
 * 可见分数统计、80 分防御、垫牌花色选择。
 *
 * 排序以"单元"为单位：相同 suit+rank 的两张组成对单元，整体消费
 * （整对垫牌不属于拆对）；对单元放不下所需张数时不拆，最后兜底才拆。
 */
import type { Card, ComboClass, TrumpDeclaration } from '../types.js';
import { Rank, isPointRank } from '../types.js';
import { isTrump, getEffectiveRank } from '../model.js';
import { detectTractors } from '../pattern/index.js';
import { findThrowableOffSuitCombos } from './throw-detector.js';
import { groupBySuit, levelSingleTiebreak, breaksPairIn } from './utils.js';
import type { AIContext } from './types.js';
import { unitize, aceEff, type Unit } from './units.js';
import { addCategory, pointOrder } from './add-score.js';
import { planAddCards, planFullCards, compareFullPriority } from './add-planner.js';
import { selectAvoid } from './avoid-ladder.js';

export { unitize, aceEff } from './units.js';
export type { Unit } from './units.js';

// ---- Position predicates ----

/** 手中有拖拉机或可甩的副牌（强后续手段，出大牌抢权/毙牌的依据）。 */
export function hasStrongFollowUp(hand: Card[], ctx: TrumpDeclaration): boolean {
  if (detectTractors(hand, ctx).length > 0) return true;
  const throwable = findThrowableOffSuitCombos(hand, ctx as AIContext);
  return (throwable?.cards.length ?? 0) > 0;
}

function pointsOf(cards: readonly Card[]): number {
  return cards.reduce(
    (s, c) => s + (isPointRank(c.rank) ? (c.rank === Rank.Five ? 5 : 10) : 0), 0);
}
/** 本墩已出的分数（领出 + 当前最大；当前最大为领出者时不重复计）。
 * context 无完整 trickPlays，此为规格认可的近似。
 */
export function visibleTrickPoints(ctx: AIContext, leadCards: Card[]): number {
  let pts = pointsOf(leadCards);
  const bs = ctx.bestSoFar;
  if (bs && bs.cards.length > 0 && bs.playerIndex !== ctx.leadPlayerIndex) {
    pts += pointsOf(bs.cards);
  }
  return pts;
}

/** 第二家避分：出牌前手牌 >15 张；<=15 张分非分一视同仁。 */
export function secondShouldAvoid(hand: Card[]): boolean {
  return hand.length > 15;
}

/** 目标领出：对子，或 3 张以上含对/拖拉机的甩牌（第二家 ≤15 张避分触发）。 */
export function isCleanAvoidLead(combo: ComboClass): boolean {
  return combo.type === 'pair'
    || (combo.cards.length > 2 && (combo.pairCount > 0 || combo.hasTractor));
}

/** 毙甩牌的 80 分防御（庄家方）：已出含分且闲家得分 + 已出分 >= 80 时全力毙。 */
export function defense80(ctx: AIContext, leadCards: Card[]): boolean {
  if (ctx.isAttacker) return false;
  const vis = visibleTrickPoints(ctx, leadCards);
  return vis > 0 && ctx.attackerPoints + vis >= 80;
}

/** 领出或当前最大是否含分。 */
export function leadHasPoints(leadCombo: ComboClass, ctx: AIContext): boolean {
  if (leadCombo.cards.some(c => isPointRank(c.rank))) return true;
  return !!(ctx.bestSoFar && ctx.bestSoFar.cards.some(c => isPointRank(c.rank)));
}

// ---- Cross-category discard sorting ----

export type DiscardMode = 'avoid' | 'open' | 'add' | 'full' | 'forbid';

/** 有效大小最小/最大的牌；传 pool 时同点数级牌优先不成对的单张。 */
export function minEff(cards: Card[], config: TrumpDeclaration, pool?: Card[]): Card {
  return cards.reduce((best, c) => {
    const d = getEffectiveRank(c, config) - getEffectiveRank(best, config);
    if (d < 0) return c;
    if (d === 0 && pool && levelSingleTiebreak(c, best, pool, config) < 0) return c;
    return best;
  });
}
export function maxEff(cards: Card[], config: TrumpDeclaration, pool?: Card[]): Card {
  return cards.reduce((best, c) => {
    const d = getEffectiveRank(c, config) - getEffectiveRank(best, config);
    if (d > 0) return c;
    if (d === 0 && pool && levelSingleTiebreak(c, best, pool, config) < 0) return c;
    return best;
  });
}

/** 单元类别编号（小 = 先垫）。 */
export function catOf(u: Unit, mode: DiscardMode, ctx: TrumpDeclaration): number {
  const c = u.card;
  const tr = isTrump(c, ctx);
  const eff = getEffectiveRank(c, ctx);
  const ace = aceEff(ctx);
  const single = u.kind === 'single';
  const pair = u.kind === 'pair';

  if (mode === 'avoid' || mode === 'forbid') {
    throw new Error(`catOf(${mode}) 已退役，请使用 selectAvoid`);
  }
  if (mode === 'open') {
    // 第二家原则6：副单 < 副对 < 主A下单 < 主A下对 < 主A或更大
    if (!tr && single) return 1;
    if (!tr && pair) return 2;
    if (tr && eff < ace && single) return 3;
    if (tr && eff < ace && pair) return 4;
    return 5;
  }
  if (mode === 'add') {
    // 第三家原则6：副10 < 副K < 副5 < 副牌分对(非拖拉机，类内10>K>5)
    //   < 其他非分副(非拖拉机) < 拆拖拉机(分对/非分对，类内10>K>5>非分)
    //   < 主10(非常主) < 主K(非常主) < 主5(非常主)
    //   < 主牌分对(非常主) < A以下主牌非分单 < A以下主牌非分对 < 常主分单
    //   < 其他主牌(小→大，不分对单)；所有副牌花色一视同仁
    return addCategory(u, ctx);
  }
  // full 改由 planFullCards / compareFullPriority 按 10/K、5、非分牌三档处理
  throw new Error('catOf(full) 已退役，请使用 full 选牌规划器');
}

// ---- 主牌档位筛选（毙单张 / 第四家吊主单张·队友大） ----

/** 档位模式：fourth = 第四家（毙/盖毙单张、吊主单张队友大）；mid = 第二/三家毙单张。 */
export type TrumpTierMode = 'fourth' | 'mid';

/**
 * 按档位从候选主牌池取一张：档位优先，同档内取最小；池空返回 null。
 *
 * fourth（规格 2.3 第 3 条、第 1 条）：分牌单张（10>K>5）> 拆分牌散对（10>K>5）
 *   > A 以下非分单张 > A 以下非分散对（拆对）> A 以下含分拖拉机（出其中分牌）
 *   > A 以下不含分拖拉机 > A 和常主（升序，不区分单张/对牌/拖拉机）。
 *   分牌含「级牌本身 rank 为 5/10/K」的常主。
 * mid（规格毙牌通用规则·第二/三家，不区分分牌与非分）：A 以下单张 > A 以下散对（拆对）
 *   > A 以下拖拉机 > A 和常主（升序，不区分单张/对牌/拖拉机）。
 *
 * 拖拉机成员一律按拖拉机档归类（含 A 的拖拉机整段归末档，不按成员拆档），
 * 否则 A-K 拖拉机里的 K 会被分牌档抢走、含分拖拉机里的分牌会让拖拉机档永不可达。
 * 「A 以下」= 有效大小 < 主牌 A（级牌与王都算 A 以上）。
 */
export function pickTrumpByTier(
  pool: Card[], mode: TrumpTierMode, ctx: TrumpDeclaration,
): Card | null {
  if (pool.length === 0) return null;

  const unitOf = new Map<string, Unit>();
  for (const u of unitize(pool)) for (const c of u.cards) unitOf.set(c.id, u);
  const tractorOf = new Map<string, Card[]>();
  for (const t of detectTractors(pool, ctx)) for (const c of t) tractorOf.set(c.id, t);
  const ace = aceEff(ctx);

  const tier = (c: Card): number => {
    const eff = getEffectiveRank(c, ctx);
    const tr = tractorOf.get(c.id);
    if (tr) {
      const belowA = tr.every(x => getEffectiveRank(x, ctx) < ace);
      if (mode === 'mid') return belowA ? 2 : 3;
      if (!belowA) return 6;
      return tr.some(x => isPointRank(x.rank)) ? 4 : 5;
    }
    const single = unitOf.get(c.id)!.kind === 'single';
    if (mode === 'mid') {
      if (eff >= ace) return 3;
      return single ? 0 : 1;
    }
    // fourth：分牌档先于「A 和常主」档——rank 为 5/10/K 的常主（级牌）也按分牌算
    if (isPointRank(c.rank)) return single ? 0 : 1;
    if (eff >= ace) return 6;
    return single ? 2 : 3;
  };

  return [...pool].sort((a, b) => {
    const ta = tier(a);
    const tb = tier(b);
    if (ta !== tb) return ta - tb;
    // 仅 fourth 的分牌档（0/1/4）先比 10>K>5，再比有效大小；其余档只比有效大小
    if (mode === 'fourth' && (ta === 0 || ta === 1 || ta === 4)) {
      const d = pointOrder(a) - pointOrder(b);
      if (d !== 0) return d;
    }
    const d = getEffectiveRank(a, ctx) - getEffectiveRank(b, ctx);
    if (d !== 0) return d;
    // 同档同点数（NT 的级牌、A 等）：单张先于对子/拖拉机成员，不拆结构。
    // 没有这条时比较器返回 0，选择退化为依赖池（手牌）顺序——录像手 9 因此
    // 在 D9D9 对 + H9 单里拆对出 D9。
    const sa = unitOf.get(a.id)!.kind === 'single' ? 0 : 1;
    const sb = unitOf.get(b.id)!.kind === 'single' ? 0 : 1;
    return sa - sb;
  })[0];
}

function unitCompare(a: Unit, b: Unit, mode: DiscardMode, ctx: TrumpDeclaration): number {
  const ca = catOf(a, mode, ctx);
  const cb = catOf(b, mode, ctx);
  if (ca !== cb) return ca - cb;
  // 副牌分对/拆拖拉机类内：10 > K > 5 > 非分
  if (mode === 'add' && (ca === 4 || ca === 6)) {
    // 分牌档 10 > K > 5 是策略偏好（不是分值）：10 先垫、K 保留、5 最后；
    // 非分档排在其后，档内按点数升序（拆最弱的非分对）。
    const order = (c: Card): number =>
      c.rank === Rank.Ten ? 0 : c.rank === Rank.King ? 1 : c.rank === Rank.Five ? 2 : 3;
    const d = order(a.card) - order(b.card);
    if (d !== 0) return d;
    if (order(a.card) === 3) return a.card.rank - b.card.rank;
    return b.card.rank - a.card.rank;
  }
  return getEffectiveRank(a.card, ctx) - getEffectiveRank(b.card, ctx);
}

/** 全量类别排序（单元整体排列，不拆对）；avoid/forbid 走 2.5 统一避分梯子。 */
export function sortDiscards(
  hand: Card[], ctx: TrumpDeclaration, mode: DiscardMode,
): Card[] {
  if (mode === 'avoid' || mode === 'forbid') {
    return selectAvoid(hand, hand.length, ctx);
  }
  if (mode === 'full') {
    return unitize(hand, ctx)
      .sort((a, b) => compareFullPriority(a, b, ctx, hand))
      .flatMap(u => u.cards);
  }
  return unitize(hand, ctx)
    .sort((a, b) => unitCompare(a, b, mode, ctx))
    .flatMap(u => u.cards);
}


/**
 * 按类别选 need 张；avoid/forbid 走统一避分梯子，其余模式按类别贪心
 * （open/add/full）。allowBreakPair 时对单元可按单张拆出（闲家跨 40 台阶冲分）。
 */
export function pickDiscards(
  hand: Card[], need: number, ctx: TrumpDeclaration, mode: DiscardMode,
  opts?: {
    allowBreakPair?: boolean;
    visiblePoints?: number;
    wholeUnitsOnly?: boolean;
    /** Full current hand (when `hand` is a subset); used for tractor structure. */
    hand?: readonly Card[];
    padMode?: boolean;
  },
): Card[] {
  if (mode === 'avoid' || mode === 'forbid') {
    return selectAvoid(hand, need, ctx, {
      visiblePoints: opts?.visiblePoints,
      wholeUnitsOnly: opts?.wholeUnitsOnly,
    });
  }
  if (mode === 'full') {
    return planFullCards(hand, need, ctx, {
      hand: opts?.hand ?? hand,
      padMode: opts?.padMode,
    });
  }
  const units = unitize(hand, ctx);
  units.sort((a, b) => unitCompare(a, b, mode, ctx));
  const picked: Card[] = [];
  const used = new Set<string>();
  const allowBreak = !!opts?.allowBreakPair;
  for (let ui = 0; ui < units.length; ui++) {
    const u = units[ui];
    const remaining = need - picked.length;
    if (u.cards.length > remaining) {
      if (allowBreak && u.kind === 'pair' && remaining > 0) {
        picked.push(...u.cards.slice(0, remaining));
        u.cards.slice(0, remaining).forEach(c => used.add(c.id));
        if (picked.length === need) break;
      }
      continue;
    }
    picked.push(...u.cards);
    u.cards.forEach(c => used.add(c.id));
    if (picked.length === need) break;
  }
  if (picked.length < need) {
    const rest = hand.filter(c => !used.has(c.id));
    rest.sort((a, b) => unitCompare(
      { kind: 'single', cards: [a], card: a },
      { kind: 'single', cards: [b], card: b },
      mode, ctx));
    picked.push(...rest.slice(0, need - picked.length));
  }
  return picked;
}

/**
 * 第四家「不抢无分墩」的垫牌：用统一避分梯子取 need 张，但保留可垫池限制。
 *
 * 可垫：副非分（单/对）、主牌 A 以下非分单张（NT 下任何主牌一律不得垫）、
 *   庄家副分（累计 ≤10 分且闲家得分 + 累计副分 < 80；闲家一分不垫）。
 * 禁垫（需要动它们就返回 null，调用方改为毙/盖毙）：一切主对（整对/拆半/拖拉机成员）、
 *   主分牌、主牌 A 或更大、非庄家的副分。整单位消费、不拆对。
 */
export function pickNoSeizeDiscards(
  hand: Card[], need: number, ctx: AIContext,
): Card[] | null {
  const tractorIds = new Set(detectTractors(hand, ctx).flat().map(c => c.id));
  const usable = (c: Card): boolean => {
    if (isTrump(c, ctx)) {
      // NT：主牌只有级牌与王（eff 800/900/1000），没有"主A以下非分单张"这一档，
      // 一律不得垫——若可垫的只剩主牌，那张主牌垫或毙都要花掉（垫=白丢控制张且丢
      // 牌权，毙=花同一张但赢下此墩），落回毙更优。此处显式判 NT，不要靠
      // "eff >= aceEff 在 NT 恒成立"这个算术巧合（级牌为 A 时 aceEff 会变成 800）。
      if (ctx.trumpSuit === null) return false;
      if (breaksPairIn(hand, c) || tractorIds.has(c.id)) return false; // 一切主对
      if (isPointRank(c.rank)) return false;                           // 主分牌
      return getEffectiveRank(c, ctx) < aceEff(ctx);                   // 主A下非分单张
    }
    if (!isPointRank(c.rank)) return true;                             // 副非分（单/对）
    return ctx.isDeclarer;                                             // 副分：仅庄家（上限见下）
  };

  const MAX_OFF_SUIT_POINTS = 10;
  const maxOffPoints = Math.min(MAX_OFF_SUIT_POINTS, 79 - ctx.attackerPoints);
  let pool = hand.filter(usable);
  if (maxOffPoints < 5) {
    pool = pool.filter(c => isTrump(c, ctx) || !isPointRank(c.rank));
  }
  if (pool.length < need) return null;
  for (;;) {
    const picked = selectAvoid(pool, need, ctx, {
      wholeUnitsOnly: true,
      visiblePoints: 0,
    });
    if (picked.length < need) return null;
    let offSuitPoints = 0;
    for (const c of picked) {
      if (!isTrump(c, ctx) && isPointRank(c.rank)) {
        offSuitPoints += c.rank === Rank.Five ? 5 : 10;
      }
    }
    if (offSuitPoints <= maxOffPoints) return picked;
    // 超出副分上限：移除本轮选中的最高分副分单元后重选
    const offending = picked
      .filter(c => !isTrump(c, ctx) && isPointRank(c.rank))
      .sort((a, b) => ((b.rank === Rank.Five ? 5 : 10) - (a.rank === Rank.Five ? 5 : 10))
        || (b.rank - a.rank) || (a.id < b.id ? 1 : -1))[0];
    if (!offending) return null;
    const before = pool.length;
    pool = pool.filter(c => !(c.suit === offending.suit && c.rank === offending.rank));
    if (pool.length === before) return null;
    if (pool.length < need) return null;
  }
}

/** 闲家加分时拆对跨 40 台阶的判定：存在分牌使闲家得分 + 本墩已出分 + 该分牌
 *  跨入更高的 40 台阶（40/80/120）。 */
export function shouldBreakPairForPoints(ctx: AIContext, leadCombo: ComboClass): boolean {
  if (!ctx.isAttacker) return false;
  const vis = visibleTrickPoints(ctx, leadCombo.cards);
  const currTier = Math.floor(ctx.attackerPoints / 40);
  for (const pts of [5, 10]) {
    if (Math.floor((ctx.attackerPoints + vis + pts) / 40) > currTier) return true;
  }
  return false;
}

/** 断门组合：含分副牌花色张数 **恰好等于** need（可整门垫出，这一墩后该花色出绝）
 *  → 该门全部垫出 + 其余按加分垫。多门可选时取张数最少者；无可出绝含分门 → null。
 *  这是旧 `<=` 规则的消融版本；默认开关见 `wholeSuitDumpEnabled`。 */
function pickVoidSuitCards(hand: Card[], need: number, ctx: TrumpDeclaration): Card[] | null {
  const nonTrump = hand.filter(c => !isTrump(c, ctx));
  const suits = groupBySuit(nonTrump)
    .filter(g => g.length === need && g.some(c => isPointRank(c.rank)))
    .sort((a, b) => a.length - b.length);
  if (suits.length === 0) return null;
  const g = suits[0];
  const rest = hand.filter(c => !g.includes(c));
  const fill = planAddCards(rest, need - g.length, ctx, { hand });
  return [...g, ...fill];
}

/** 整门含分消融开关：默认关（新 P1/P2 梯子优先），竞技场对比开/关后定默认值。 */
let wholeSuitDumpEnabled = false;
export function setAddWholeSuitDumpEnabled(enabled: boolean): void {
  wholeSuitDumpEnabled = enabled;
}

/**
 * 0b 跟牌（第三家）：队友领出对子已绝的副牌，第三家缺门时的选牌。
 *
 * - 有非主分牌 → 加分：只在副牌里选；副牌不够领出张数时才动主牌；
 * - 无非主分牌（只有主牌）→ **不加分**，按 avoid 垫非分牌。
 * 返回值 `added` 供理由串使用；"不得盖过队友"由调用方的 `avoidBeatingTeammate` 兜底。
 * 加分时按 add/full 候选比较（full 跨 40 分台阶才采用）。
 */
export function pickFlushFollowCards(
  hand: Card[], need: number, ctx: AIContext, leadCombo: ComboClass,
  wantAdd: boolean, visiblePoints = 0,
): { cards: Card[]; added: boolean } {
  const nonTrump = hand.filter(c => !isTrump(c, ctx));
  const hasOffSuitPoints = nonTrump.some(c => isPointRank(c.rank));
  if (wantAdd && hasOffSuitPoints) {
    const pool = nonTrump.length >= need ? nonTrump : hand;
    const picked = selectAddOrFullFillers(pool, need, ctx, leadCombo, { hand, visiblePoints });
    return { cards: picked.cards, added: true };
  }
  return {
    cards: selectFillers(hand, need, ctx, 'avoid', { visiblePoints }),
    added: false,
  };
}

/**
 * 闲家把 add 候选换成 full 候选是否让本队 40 分台阶严格升高。
 * `fixedCards` 为本次出牌中两候选共有的已定牌（如短门已跟的同花色牌），计入跨档判定。
 */
export function fullAddCrossesTier(
  ctx: AIContext, leadCombo: ComboClass,
  addCards: readonly Card[], fullCards: readonly Card[],
  fixedCards: readonly Card[] = [],
): boolean {
  if (!ctx.isAttacker) return false;
  const vis = visibleTrickPoints(ctx, leadCombo.cards);
  const base = ctx.attackerPoints + vis + pointsOf(fixedCards);
  const tier = (p: number): number => Math.floor((base + p) / 40);
  return tier(pointsOf(fullCards)) > tier(pointsOf(addCards));
}

/**
 * 对子版 add/full 候选比较：分别调用 `select('add')` 与 `select('full')` 生成
 * 对子集，只有闲家且 full 让本队 40 分台阶严格升高时才采用 full；庄家方只用 add。
 */
export function pickAddOrFullPairs(
  ctx: AIContext, leadCombo: ComboClass,
  select: (mode: 'add' | 'full') => Card[][],
  opts?: { fixedCards?: readonly Card[] },
): { pairs: Card[][]; full: boolean } {
  const add = select('add');
  if (!ctx.isAttacker) return { pairs: add, full: false };
  const full = select('full');
  if (full.length > 0
      && fullAddCrossesTier(ctx, leadCombo, add.flat(), full.flat(), opts?.fixedCards)) {
    return { pairs: full, full: true };
  }
  return { pairs: add, full: false };
}

/**
 * 垫牌版 add/full 候选比较（`pickDiscards` 语义）：分别生成 add 与 full 候选，
 * full 允许拆对，只有闲家且 full 让本队 40 分台阶严格升高时才采用 full；
 * 庄家方只用 add。`fixedCards` 为两候选共有的已定牌，计入跨档判定。
 */
export function pickAddOrFullDiscards(
  hand: Card[], need: number, ctx: AIContext, leadCombo: ComboClass,
  opts?: {
    visiblePoints?: number;
    wholeUnitsOnly?: boolean;
    fixedCards?: readonly Card[];
    /** Full current hand (when `hand` is a subset); used for tractor structure. */
    hand?: readonly Card[];
  },
): { cards: Card[]; mode: 'add' | 'full' } {
  const { fixedCards = [], ...discardOpts } = opts ?? {};
  const add = pickDiscards(hand, need, ctx, 'add', discardOpts);
  if (!ctx.isAttacker) return { cards: add, mode: 'add' };
  const full = pickDiscards(hand, need, ctx, 'full', { ...discardOpts, allowBreakPair: true });
  if (fullAddCrossesTier(ctx, leadCombo, add, full, fixedCards)) {
    return { cards: full, mode: 'full' };
  }
  return { cards: add, mode: 'add' };
}

/**
 * 加分选牌：优先含分花色整门垫出（断门，第三/四家加分场景）；
 * 闲家时与"全力加分"（full + 允许拆对）比较，后者跨入更高 40 台阶时采用（闲家全力冲分）。
 */
export function pickBestAddCards(
  hand: Card[], leadLen: number, leadCombo: ComboClass, ctx: AIContext,
): Card[] {
  const base = (wholeSuitDumpEnabled ? pickVoidSuitCards(hand, leadLen, ctx) : null)
    ?? planAddCards(hand, leadLen, ctx, { hand });
  if (!ctx.isAttacker) return base;
  const fullCards = planFullCards(hand, leadLen, ctx, { hand });
  return fullAddCrossesTier(ctx, leadCombo, base, fullCards) ? fullCards : base;
}

/**
 * 垫牌花色选择：avoid/forbid 走 2.5 统一避分梯子（可混合多花色）；
 * open/add/full 时按副牌花色张数升序整门垫出（断门优先），垫不完或副牌
 * 不够时混合多花色，主牌兜底。
 */
export function selectFillers(
  hand: Card[], need: number, ctx: TrumpDeclaration, mode: DiscardMode,
  opts?: {
    allowBreakPair?: boolean;
    /** 本墩可见分（领出 + 当前最大）；当前统一避分梯子不使用。 */
    visiblePoints?: number;
    /** Full current hand (when `hand` is a subset such as non-lead-suit cards). */
    hand?: readonly Card[];
    /** 吊主垫副牌：第三/四家加分垫牌用 NT 风格。 */
    padMode?: boolean;
  },
): Card[] {
  if (mode === 'avoid' || mode === 'forbid') {
    return selectAvoid(hand, need, ctx, { visiblePoints: opts?.visiblePoints });
  }
  if (mode === 'full') {
    // 闲家全力加分：10/K、5、非分牌三档，档内按 add 规则（结构用完整手牌）
    return planFullCards(hand, need, ctx, {
      hand: opts?.hand ?? hand,
      padMode: opts?.padMode,
    });
  }
  if (mode === 'add') {
    // 第三/四家加分：新规划器（P1–P11）；opts.hand 用于花色在手张数。
    return planAddCards(hand, need, ctx, {
      hand: opts?.hand ?? hand,
      padMode: opts?.padMode,
    });
  }
  // open：第二家专属，保持原状。
  const nonTrump = hand.filter(c => !isTrump(c, ctx));
  const suits = groupBySuit(nonTrump);
  suits.sort((a, b) => a.length - b.length);
  const chosen: Card[] = [];
  for (const g of suits) {
    if (chosen.length >= need) break;
    if (chosen.length + g.length <= need) {
      chosen.push(...g);
    } else {
      chosen.push(...pickDiscards(g, need - chosen.length, ctx, mode, opts));
      break;
    }
  }
  if (chosen.length < need) {
    const trumps = hand.filter(c => isTrump(c, ctx));
    chosen.push(...pickDiscards(trumps, need - chosen.length, ctx, mode, opts));
  }
  return sortDiscards(chosen, ctx, mode).slice(0, need);
}

/**
 * 闲家加分填充选牌：分别计算 add 与 full 候选，只有 full 让本队 40 分台阶
 * 严格升高时才采用 full；庄家方只用 add。full 候选允许拆对，由 full 排序自身
 * 决定是否拆对。
 */
export function selectAddOrFullFillers(
  hand: Card[], need: number, ctx: AIContext, leadCombo: ComboClass,
  opts?: {
    hand?: readonly Card[];
    visiblePoints?: number;
    padMode?: boolean;
    /** 本次出牌中已固定、两候选共有的牌（如短门已跟的同花色牌），计入跨档判定。 */
    fixedCards?: readonly Card[];
  },
): { cards: Card[]; mode: 'add' | 'full' } {
  const { fixedCards = [], ...fillOpts } = opts ?? {};
  const add = selectFillers(hand, need, ctx, 'add', fillOpts);
  if (!ctx.isAttacker) return { cards: add, mode: 'add' };
  const full = selectFillers(hand, need, ctx, 'full', { ...fillOpts, allowBreakPair: true });
  if (fullAddCrossesTier(ctx, leadCombo, add, full, fixedCards)) {
    return { cards: full, mode: 'full' };
  }
  return { cards: add, mode: 'add' };
}
