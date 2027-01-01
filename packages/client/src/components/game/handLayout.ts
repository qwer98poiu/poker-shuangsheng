/**
 * 竖版手牌分行（纯展示）：按引擎 sortHand 的显示序切一行/两行。
 *
 * 规则（用户口径）：
 * - 一行容量 HAND_ROW_MAX = 18；不超过则单行。
 * - 超过时单一断点：前缀 = 上排、后缀 = 下排，两行都 ≤18。
 * - 断点优先级：花色组边界 > 组内不拆拖拉机 > 组内可拆拖拉机但不拆对（拆对硬禁止）。
 * - 同级断点取两行张数差最小。
 *
 * 花色组与 sortHand 的显示序一致：主牌（isTrump：王、级牌、主花色）一组，
 * 其余 S/H/C/D 各一组（无主局级牌与王在主牌组）。
 */
import type { Card, CardSuit, TrumpDeclaration } from '@poker/engine';
import { detectTractors, isTrump } from '@poker/engine';

export const HAND_ROW_MAX = 18;

/** 同色对 {♠,♣} / {♥,♦} 里的次色：次色相邻于其主色时改用变体色，主色永远原色。 */
const VARIANT_PRIMARY: Partial<Record<CardSuit, CardSuit>> = {
  C: 'S',
  D: 'H',
};

/**
 * 手牌相邻同色花色/级牌的变体色标记（纯展示）：按整条显示序把同花色的连续牌
 * 看成一段，相邻两段同色（♠/♣ 或 ♥/♦）时，次色段（♣ 或 ♦）整段标为变体色。
 * 大小王自成一段但不参与规则（也不会被标记）。返回需要变体色的牌 id 集合。
 */
export function suitVariantCardIds(cards: readonly Card[]): Set<string> {
  const runs: { suit: CardSuit; ids: string[] }[] = [];
  for (const card of cards) {
    const last = runs[runs.length - 1];
    if (last && last.suit === card.suit) last.ids.push(card.id);
    else runs.push({ suit: card.suit, ids: [card.id] });
  }
  const out = new Set<string>();
  const mark = (run: { ids: string[] }) => { for (const id of run.ids) out.add(id); };
  for (let i = 1; i < runs.length; i++) {
    const prev = runs[i - 1];
    const cur = runs[i];
    if (VARIANT_PRIMARY[cur.suit] === prev.suit) mark(cur);
    else if (VARIANT_PRIMARY[prev.suit] === cur.suit) mark(prev);
  }
  return out;
}

/** 手牌常态：中型牌宽 70px、露出步长 36px（重叠 34px）；AI 盖牌小型牌宽 50px。 */
export const HAND_CARD_W_MEDIUM = 70;
export const HAND_CARD_W_SMALL = 50;
export const HAND_OVERLAP = 34;

/**
 * 单行手牌重叠：常态 34px（露出 36px）；牌多到整行放不下 width 时收紧露出步长，
 * 保证最宽一行仍落进宽度内（横版 33 张在 1040 内 → 步长 30、整行 1030）。
 * width 取手牌容器的 clientWidth；牌数 ≤1 时重叠无意义，返回常态值。
 */
export function handOverlap(
  count: number,
  width: number,
  cardWidth: number = HAND_CARD_W_MEDIUM,
  defaultOverlap: number = HAND_OVERLAP,
): number {
  if (count < 2 || width <= 0) return defaultOverlap;
  const baseStep = cardWidth - defaultOverlap;
  const fitStep = Math.floor((width - cardWidth) / (count - 1));
  const step = Math.max(1, Math.min(baseStep, fitStep));
  return cardWidth - step;
}

export type HandGroupKey = 'trump' | 'S' | 'H' | 'C' | 'D';

export interface HandGroup {
  key: HandGroupKey;
  cards: Card[];
}

/** 牌所属的显示组：主牌组（含王/级牌/主花色）或非主花色 S/H/C/D。 */
export function handGroupKey(card: Card, config: TrumpDeclaration): HandGroupKey {
  if (isTrump(card, config)) return 'trump';
  return card.suit as 'S' | 'H' | 'C' | 'D';
}

/** 把显示序手牌切成连续的花色组（输入须为 sortHand 结果）。 */
export function groupHand(cards: readonly Card[], config: TrumpDeclaration): HandGroup[] {
  const groups: HandGroup[] = [];
  for (const card of cards) {
    const key = handGroupKey(card, config);
    const last = groups[groups.length - 1];
    if (!last || last.key !== key) groups.push({ key, cards: [card] });
    else last.cards.push(card);
  }
  return groups;
}

export interface HandRowSplit {
  rows: Card[][];
  /** 上排张数（切点）；单行时等于总张数。 */
  splitAt: number;
}

/** 组内每一条会拆开拖拉机（连续对子）的切缝位置（切点 = 上排张数）。 */
function tractorBreakPoints(cards: readonly Card[], config: TrumpDeclaration): Set<number> {
  const posById = new Map<string, number>();
  cards.forEach((c, i) => posById.set(c.id, i));
  const out = new Set<number>();
  for (const group of groupHand(cards, config)) {
    for (const tractor of detectTractors(group.cards, config)) {
      let min = Number.POSITIVE_INFINITY;
      let max = -1;
      for (const c of tractor) {
        const i = posById.get(c.id);
        if (i === undefined) continue;
        if (i < min) min = i;
        if (i > max) max = i;
      }
      // 拖拉机在显示序里是连续段：段内每条切缝都算拆拖拉机
      for (let k = min + 1; k <= max; k++) out.add(k);
    }
  }
  return out;
}

/**
 * 按花色组切一到两行。返回顺序保持显示序：rows[0] 是前缀（上排）。
 * 张数 ≤ maxPerRow 时单行。
 */
export function splitHandRows(
  cards: readonly Card[],
  config: TrumpDeclaration,
  maxPerRow: number = HAND_ROW_MAX,
): HandRowSplit {
  const n = cards.length;
  if (n <= maxPerRow) return { rows: [cards.slice()], splitAt: n };

  const lo = Math.max(1, n - maxPerRow);
  const hi = Math.min(maxPerRow, n - 1);

  // 花色组边界（切点 k = 前 k 张整组结束）
  const groupEnds = new Set<number>();
  {
    let acc = 0;
    for (const g of groupHand(cards, config)) {
      acc += g.cards.length;
      if (acc < n) groupEnds.add(acc);
    }
  }
  // 拆对：同花色同点数相邻（对王亦然）——硬禁止
  const pairBreak = new Set<number>();
  for (let k = 1; k < n; k++) {
    const a = cards[k - 1];
    const b = cards[k];
    if (a.suit === b.suit && a.rank === b.rank) pairBreak.add(k);
  }
  const tractorBreak = tractorBreakPoints(cards, config);

  let bestK = -1;
  let bestRank = Number.POSITIVE_INFINITY;
  let bestDiff = Number.POSITIVE_INFINITY;
  for (let k = lo; k <= hi; k++) {
    if (pairBreak.has(k)) continue;
    const rank = groupEnds.has(k) ? 0 : tractorBreak.has(k) ? 2 : 1;
    const diff = Math.abs(n - 2 * k);
    if (rank < bestRank || (rank === bestRank && diff < bestDiff)) {
      bestK = k;
      bestRank = rank;
      bestDiff = diff;
    }
  }
  if (bestK < 0) {
    // 防御兜底：≤36 张时 [lo, hi] 内不可能全是拆对切点（见单测穷举）；
    // 真出现时退化为最均衡切点，仍保证两行都 ≤18。
    bestK = lo;
    for (let k = lo; k <= hi; k++) {
      if (Math.abs(n - 2 * k) < Math.abs(n - 2 * bestK)) bestK = k;
    }
  }
  return { rows: [cards.slice(0, bestK), cards.slice(bestK)], splitAt: bestK };
}
