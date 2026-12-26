/**
 * Deal 竞技场 `--until-significant` 的固定网格规则（纯函数）。
 *
 * 在 min-deals 边界（M）按当前胜率（受影响的受影响发牌时钟）计算达到序贯显著
 * （固定边界 zc）所需样本 d，构造标准 16 点比例网格 0.5d, 0.6d, …, 2.0d（步长 0.1，
 * 尺度无关），再按 min 边界（M / A_pre）与 max 上限（max-deals / maxAffected）截断：
 * - 小于 min 边界的格点丢弃；只要有被丢的就把边界本身补为首个检查点；
 * - 大于 max 上限的格点丢弃；仍有幸存点时把上限本身补为最后一个检查点；
 *   全部被丢则网格为空（主网格为空即在 M 处停「无法分辨」）。
 *
 * zc 按标准 16 点网格一次校准（单侧 α=0.01，非近似）；截断后检查点不超过 16 个，
 * 同一 zc 偏保守。全场景时钟用全局发牌数，probe 受影响时钟用受影响发牌数；
 * 两个网格各自独立判定，计划终点（换算回总副数）较小者为主网格（相等时受影响为主）。
 */
import { calibrateZ } from './sequential.js';
import { requiredAtRate } from './significance.js';

export const DEAL_UNTIL_ALPHA = 0.01;

/** 标准网格比例：0.5, 0.6, …, 2.0 共 16 点（用整数/10 避免浮点误差）。 */
export const CANONICAL_GRID_RATIOS: readonly number[] = Array.from(
  { length: 16 },
  (_, i) => (i + 5) / 10,
);

export const CANONICAL_GRID = { first: 0.5, last: 2.0, step: 0.1, count: 16 } as const;

/** 标准 16 点网格一次校准的理论边界（2.8734…，非近似）。 */
export const CANONICAL_GRID_ZC = calibrateZ(CANONICAL_GRID_RATIOS, DEAL_UNTIL_ALPHA).zc;

/**
 * 实际使用的固定边界（3.02）。
 *
 * 标准 16 点网格的静态校准值是 2.8734；但 M 处按观测胜率决定 d（从而决定检查点
 * 时刻）属于数据依赖的重估，H0 蒙特卡洛（scripts/calibrate-sequential.ts）在
 * 2.8734 下实测单侧误报率约 1.46%（>1%）。默认配置（N=1000000，seed 3）下
 * 3.02 实测全局 0.986%，受影响 r=0.02/0.1/0.6 为 0.988%/0.989%/0.999%；
 * 更小 max-deals/截断场景更低。
 */
export const DEAL_UNTIL_ZC = 3.02;

/** until-significant 的默认 max-deals（非 until 仍为 10000）。 */
export const DEFAULT_UNTIL_MAX_DEALS = 800000;

/** 全局 d 向上取整粒度。 */
export const GLOBAL_D_ROUNDING = 1000;
/** 受影响 d 向上取整粒度。 */
export const AFFECTED_D_ROUNDING = 10;
/** 受影响 d 下限（检查点 ≥ 50 副受影响）。 */
export const MIN_AFFECTED_D = 100;

export interface UntilGridPlan {
  /** 推算所需样本 d（已取整）；网格为空或无法推算时为 null。 */
  d: number | null;
  checkpoints: number[];
  endpoint: number | null;
}

export interface UntilProbePlan {
  aPre: number;
  rate: number;
  maxAffected: number;
  dAff: number | null;
  checkpoints: number[];
  endpoint: number | null;
  primary: boolean;
}

export interface DealUntilPlan {
  global: UntilGridPlan;
  probe: UntilProbePlan | null;
  primaryGrid: 'global' | 'probe';
  /** 主网格终点换算回总副数（向上取整）；主网格为空为 null。 */
  primaryEndpointTotal: number | null;
  /** 主网格 zc 推算的序贯所需换算回总副数（未取整）；不可用为 null。 */
  primaryRequiredTotal: number | null;
}

export type UntilStopReason =
  | 'significant'
  | 'harmful'
  | 'inconclusive-b-leads'
  | 'inconclusive-tie'
  | 'inconclusive-no-affected'
  | 'inconclusive-grid-empty'
  | 'inconclusive-endpoint'
  | 'inconclusive-extra-cap'
  | 'sigint';

/**
 * 全局时钟的 d：M 处按 zc 推算显著所需，向上取整到 1000。
 * 所需超过 2×maxDeals（或不可达）返回 null（网格判空）。
 */
export function globalUntilD(
  winsA: number,
  winsB: number,
  draws: number,
  n: number,
  maxDeals: number,
  zc: number = DEAL_UNTIL_ZC,
): number | null {
  const req = requiredAtRate(winsA, winsB, draws, n, zc, 2 * maxDeals);
  if (!Number.isFinite(req) || req > 2 * maxDeals) return null;
  return Math.ceil(req / GLOBAL_D_ROUNDING) * GLOBAL_D_ROUNDING;
}

/**
 * 受影响时钟的 d：M 处按 zc 推算显著所需，向上取整到 10 且下限 100。
 * 所需超过 2×maxAffected（或不可达）返回 null（网格判空）。
 */
export function affectedUntilD(
  dealA: number,
  dealB: number,
  dealDraw: number,
  affectedDeals: number,
  maxAffected: number,
  zc: number = DEAL_UNTIL_ZC,
): number | null {
  const req = requiredAtRate(dealA, dealB, dealDraw, affectedDeals, zc, 2 * maxAffected);
  if (!Number.isFinite(req) || req > 2 * maxAffected) return null;
  return Math.max(MIN_AFFECTED_D, Math.ceil(req / AFFECTED_D_ROUNDING) * AFFECTED_D_ROUNDING);
}

/**
 * 由 d 与 min/max 边界构造检查点（升序，1..16 个；空表示网格被 max 裁空或被 d=null 判空）。
 * - q = d/10（整数），网格 P = 5q, 6q, …, 20q；
 * - P 中小于 minBound 的点丢弃；只要有丢弃就把 minBound 补为首个检查点（已有则保留）；
 * - 幸存点全部大于 maxBound → 空；否则大于 maxBound 的点丢弃，有丢弃时补 maxBound 为终点。
 */
export function buildUntilGrid(
  d: number | null,
  minBound: number,
  maxBound: number,
): number[] {
  if (d === null) return [];
  if (!Number.isInteger(d) || d <= 0 || d % 10 !== 0) {
    throw new Error(`d 必须是正的 10 的整数倍：${d}`);
  }
  if (!Number.isFinite(minBound) || !Number.isFinite(maxBound) || minBound < 0 || maxBound < 0) {
    throw new Error('minBound/maxBound 必须是非负有限数');
  }
  const q = d / 10;
  const base: number[] = [];
  for (let k = 5; k <= 20; k++) base.push(k * q);

  const below = base.filter(p => p < minBound);
  const kept1 = base.filter(p => p >= minBound);
  if (below.length > 0 && !kept1.includes(minBound)) kept1.push(minBound);

  const survivors = kept1.filter(p => p <= maxBound);
  if (survivors.length === 0) return [];
  const above = kept1.filter(p => p > maxBound);
  if (above.length > 0 && !survivors.includes(maxBound)) survivors.push(maxBound);
  return survivors.sort((a, b) => a - b);
}

/** 受影响终点（受影响发牌数）换算为总副数（向上取整）。 */
export function affectedEndpointTotal(
  endpoint: number,
  minDeals: number,
  aPre: number,
): number {
  if (aPre <= 0) return Infinity;
  return Math.ceil((endpoint * minDeals) / aPre);
}

/** 计划终点比较：换算到总副数较小者为主网格；相等时受影响为主。 */
export function choosePrimaryGrid(
  global: UntilGridPlan,
  probe: UntilProbePlan | null,
  minDeals: number,
): 'global' | 'probe' {
  if (probe && probe.endpoint !== null && probe.aPre > 0) {
    if (global.endpoint === null) return 'probe';
    const probeTotal = affectedEndpointTotal(probe.endpoint, minDeals, probe.aPre);
    return probeTotal <= global.endpoint ? 'probe' : 'global';
  }
  return 'global';
}

export interface PlanUntilInput {
  minDeals: number;
  maxDeals: number;
  global: { winsA: number; winsB: number; draws: number; n: number };
  probe: { aPre: number; dealA: number; dealB: number; dealDraw: number } | null;
  zc?: number;
}

/** 在 M 处规划全场景与（可选）受影响双网格，并确定主网格与进度换算值。 */
export function planUntilGrids(input: PlanUntilInput): DealUntilPlan {
  const zc = input.zc ?? DEAL_UNTIL_ZC;
  const { minDeals, maxDeals } = input;
  const gd = globalUntilD(
    input.global.winsA, input.global.winsB, input.global.draws, input.global.n, maxDeals, zc,
  );
  const gCps = buildUntilGrid(gd, minDeals, maxDeals);
  const global: UntilGridPlan = {
    d: gd,
    checkpoints: gCps,
    endpoint: gCps.length > 0 ? gCps[gCps.length - 1] : null,
  };

  let probe: UntilProbePlan | null = null;
  if (input.probe) {
    const { aPre, dealA, dealB, dealDraw } = input.probe;
    const rate = minDeals > 0 ? aPre / minDeals : 0;
    const maxAffected = aPre > 0 ? Math.floor(maxDeals * rate) : 0;
    const dAff = aPre > 0
      ? affectedUntilD(dealA, dealB, dealDraw, aPre, maxAffected, zc)
      : null;
    const pCps = aPre > 0 ? buildUntilGrid(dAff, aPre, maxAffected) : [];
    probe = {
      aPre, rate, maxAffected, dAff,
      checkpoints: pCps,
      endpoint: pCps.length > 0 ? pCps[pCps.length - 1] : null,
      primary: false,
    };
  }

  const primaryGrid = choosePrimaryGrid(global, probe, minDeals);
  if (probe) probe.primary = primaryGrid === 'probe';

  let primaryEndpointTotal: number | null = null;
  let primaryRequiredTotal: number | null = null;
  if (primaryGrid === 'global') {
    primaryEndpointTotal = global.endpoint;
    primaryRequiredTotal = global.d;
  } else if (probe) {
    primaryEndpointTotal = probe.endpoint === null
      ? null
      : affectedEndpointTotal(probe.endpoint, minDeals, probe.aPre);
    primaryRequiredTotal = probe.dAff === null || probe.rate <= 0
      ? null
      : probe.dAff / probe.rate;
  }
  return { global, probe, primaryGrid, primaryEndpointTotal, primaryRequiredTotal };
}

/** 进度第一次调整：主网格 zc 推算所需换算总副数，向上取 100，钳在 [minDeals, 主终点]。 */
export function firstTargetDeals(plan: DealUntilPlan, minDeals: number): number | null {
  if (plan.primaryEndpointTotal === null || plan.primaryRequiredTotal === null) return null;
  const rounded = Math.ceil(plan.primaryRequiredTotal / 100) * 100;
  return Math.min(plan.primaryEndpointTotal, Math.max(minDeals, rounded));
}
