/**
 * 竞技场序贯显著性：按可停检查次数 K 校准常数边界 zc，并把「展示」与「判定」分离。
 *
 * 模型：单位为 i.i.d.（对局场 / 发牌），标准化统计量在检查点构成高斯过程
 *   Z_{k+1} | Z_k = x ~ N(ρ x, 1−ρ²),  ρ = sqrt(t_k / t_{k+1})
 * 其中 t_k 是第 k 个检查点的累计单位数。zc 取使「单方向任意一次计划检查越界」
 * 概率 = alphaOneSided 的常数边界；K=1 时退化为 Φ⁻¹(1−alpha)。
 *
 * 展示（p̂ / 名义区间）用 nominalZ，停止与 verdict 用 zc。本模块只服务竞技场
 * 自身；两次运行的事后合并是用户给数据后的一次性分析，不进入主线。
 */
import { checkSignificance } from './significance.js';
import type { SignificanceResult } from './significance.js';

/** 生存概率递推的网格格数（[−8, c] 上的单元质量近似）。 */
const SURVIVAL_CELLS = 192;
/** 递推网格下界；上界为待求边界 c。 */
const GRID_LO = -8;
/** 二分解边界的迭代次数（区间 [0, 8]；24 次已到 5e-7，远细于网格误差）。 */
const BISECTION_ITERS = 24;
/** 抽样近似路径用更粗的网格（安全边际补偿）。 */
const APPROX_CELLS = 96;
/** 超过这个检查点数时用等距抽样近似，并加安全边际。 */
const MAX_LOOKS = 2048;

// ---- normal CDF（表格 + 线性插值，避免每次调用 erf） ----

function erf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  x = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * x);
  const y =
    1 -
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t +
      0.254829592) *
      t *
      Math.exp(-x * x);
  return sign * y;
}

const CDF_LO = -10;
const CDF_HI = 10;
const CDF_N = 200001;
const CDF_STEP = (CDF_HI - CDF_LO) / (CDF_N - 1);
const CDF_TABLE = (() => {
  const t = new Float64Array(CDF_N);
  for (let i = 0; i < CDF_N; i++) {
    t[i] = 0.5 * (1 + erf((CDF_LO + i * CDF_STEP) / Math.SQRT2));
  }
  return t;
})();

function normalCdf(x: number): number {
  if (x <= CDF_LO) return 0;
  if (x >= CDF_HI) return 1;
  const u = (x - CDF_LO) / CDF_STEP;
  const i = Math.floor(u);
  const f = u - i;
  return CDF_TABLE[i] * (1 - f) + CDF_TABLE[i + 1] * f;
}

/** Φ⁻¹(1−alpha)：单次检查的精确分位（二分解，确定性）。 */
function invNormalUpperTail(alpha: number): number {
  let lo = 0;
  let hi = 10;
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    if (normalCdf(mid) < 1 - alpha) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

// ---- 检查点 ----

/**
 * 综合竞技场的可停检查点（场数）。按 run.ts 的真实循环模拟：
 * 每批 `progressMatches/2` 对（默认 50 对 = 100 场），只在
 * `matches % stepMatches === 0` 或跑满上限时检查；达到最小样本前的检查
 * 不会停止，因此不计入可停检查点。
 */
export function generalArenaCheckpoints(
  minMatches: number,
  stepMatches: number,
  maxMatches: number,
  progressMatches = 100,
): number[] {
  const out: number[] = [];
  if (!Number.isFinite(maxMatches) || maxMatches < 2 || progressMatches < 2) return out;
  const maxPairs = Math.floor(maxMatches / 2);
  const batchPairs = Math.floor(progressMatches / 2);
  if (batchPairs < 1 || maxPairs < 1) return out;
  let pairsDone = 0;
  while (pairsDone < maxPairs) {
    pairsDone += Math.min(batchPairs, maxPairs - pairsDone);
    const matches = pairsDone * 2;
    if (
      matches >= minMatches &&
      (pairsDone >= maxPairs || (stepMatches > 0 && matches % stepMatches === 0))
    ) {
      out.push(matches);
    }
  }
  return out;
}

/**
 * Deal 竞技场的可停检查点（发牌数）。按 deal-ladder 的真实循环模拟
 * `stopAt = min(nextSignificance, minBoundary, maxDeals)`；只计入
 * `accepted >= minDeals` 的停点。CLI 要求 min/max 整除 step；默认
 * min=3000, step=1000, max=10000 → [3000, 4000, ..., 10000]（K=8）。
 */
export function dealCheckpoints(
  minDeals: number,
  stepDeals: number,
  maxDeals: number,
): number[] {
  const out: number[] = [];
  if (!Number.isFinite(maxDeals) || maxDeals < 0 || minDeals < 0 || stepDeals < 1) return out;
  if (minDeals > maxDeals) return out;
  let accepted = 0;
  let nextSignificance = stepDeals;
  let guard = 0;
  while (accepted < maxDeals) {
    if (++guard > 1_000_000) break; // 防退化输入死循环
    const minBoundary = accepted < minDeals ? minDeals : Infinity;
    const stopAt = Math.min(nextSignificance, minBoundary, maxDeals);
    if (!(stopAt > accepted)) break;
    accepted = stopAt;
    if (accepted >= minDeals) out.push(accepted);
    if (accepted >= nextSignificance) {
      nextSignificance = (Math.floor(accepted / stepDeals) + 1) * stepDeals;
    }
  }
  return out;
}

// ---- 校准与判定 ----

/**
 * 常数边界下的生存概率：所有检查点都满足 Z_k < c 的概率。
 * 单元质量递推：Z_0 ~ N(0,1) 截断到 [−8, c]，相邻检查按 N(ρx, 1−ρ²) 传递，
 * 每步丢弃越过 c 的质量。
 */
function survivalProbability(
  checkpoints: readonly number[],
  c: number,
  cells = SURVIVAL_CELLS,
): number {
  const K = checkpoints.length;
  if (K === 0) return 1;
  if (!(c > GRID_LO)) return 0;
  const N = cells;
  const lo = GRID_LO;
  const hi = c;
  const h = (hi - lo) / N;
  const centers = new Float64Array(N);
  for (let i = 0; i < N; i++) centers[i] = lo + (i + 0.5) * h;

  let mass = new Float64Array(N);
  let total = 0;
  for (let i = 0; i < N; i++) {
    const a = centers[i] - h / 2;
    const b = Math.min(centers[i] + h / 2, c);
    if (b <= a) continue;
    const m = normalCdf(b) - normalCdf(a);
    if (m <= 0) continue;
    mass[i] = m;
    total += m;
  }

  for (let k = 1; k < K; k++) {
    const rho = Math.sqrt(checkpoints[k - 1] / checkpoints[k]);
    const sigma = Math.sqrt(Math.max(0, 1 - rho * rho));
    const next = new Float64Array(N);
    if (sigma === 0) {
      // 理论上不会发生（检查点严格递增）；退化时按不动。
      next.set(mass);
    } else {
      for (let i = 0; i < N; i++) {
        const mi = mass[i];
        if (mi === 0) continue;
        const mu = rho * centers[i];
        const jlo = Math.max(0, Math.floor((mu - 5 * sigma - lo) / h));
        const jhi = Math.min(N - 1, Math.ceil((mu + 5 * sigma - lo) / h));
        for (let j = jlo; j <= jhi; j++) {
          const a = centers[j] - h / 2;
          const b = Math.min(centers[j] + h / 2, c);
          if (b <= a) continue;
          const p = normalCdf((b - mu) / sigma) - normalCdf((a - mu) / sigma);
          if (p > 0) next[j] += mi * p;
        }
      }
    }
    let s = 0;
    for (let j = 0; j < N; j++) s += next[j];
    mass = next;
    total = s;
  }
  return total;
}

/** 单方向任意一次检查越界的概率（Z_k >= c）。 */
function crossingProbability(
  checkpoints: readonly number[],
  c: number,
  cells = SURVIVAL_CELLS,
): number {
  return 1 - survivalProbability(checkpoints, c, cells);
}

/**
 * 校准常数边界：使「单方向任意一次计划检查 Z_k >= zc」的概率 = alphaOneSided。
 * K=1 返回 Φ⁻¹(1−alpha)；K=0 同样返回该分位（由 stoppingPlan 再与 nominalZ 取 max）。
 * K > 2048 时等距抽样 2048 点并加 0.05 的安全边际，`approximate=true`。
 */
export function calibrateZ(
  checkpoints: readonly number[],
  alphaOneSided: number,
): { zc: number; approximate: boolean } {
  if (checkpoints.length <= 1) {
    return { zc: invNormalUpperTail(alphaOneSided), approximate: false };
  }
  let pts = checkpoints;
  let approximate = false;
  if (pts.length > MAX_LOOKS) {
    const step = (pts.length - 1) / (MAX_LOOKS - 1);
    const sampled: number[] = [];
    for (let i = 0; i < MAX_LOOKS; i++) {
      const idx = Math.round(i * step);
      if (sampled.length === 0 || sampled[sampled.length - 1] !== pts[idx]) sampled.push(pts[idx]);
    }
    pts = sampled;
    approximate = true;
  }
  const cells = approximate ? APPROX_CELLS : SURVIVAL_CELLS;
  let lo = 0;
  let hi = 8;
  while (hi < 16 && crossingProbability(pts, hi, cells) > alphaOneSided) hi *= 1.5;
  for (let i = 0; i < BISECTION_ITERS; i++) {
    const mid = (lo + hi) / 2;
    if (crossingProbability(pts, mid, cells) > alphaOneSided) lo = mid;
    else hi = mid;
  }
  let zc = (lo + hi) / 2;
  if (approximate) zc += 0.05;
  return { zc, approximate };
}

export interface SequentialPlan {
  method: 'sequential-constant-boundary';
  /** 每方向 alpha（双侧时为单方向）。 */
  alphaOneSided: number;
  sides: 1 | 2;
  /** 展示用名义 z（综合 2.576、deal 单侧 2.3263）。 */
  nominalZ: number;
  /** 判定用常数边界；保证 zc >= nominalZ。 */
  zc: number;
  /** 可停检查点数量 K。 */
  looks: number;
  checkpoints: number[];
  approximate: boolean;
}

/** 由检查点与名义 z 构造停止计划；zc 取 max(校准值, nominalZ)。 */
export function stoppingPlan(
  checkpoints: readonly number[],
  alphaOneSided: number,
  nominalZ: number,
  sides: 1 | 2,
): SequentialPlan {
  const { zc, approximate } = calibrateZ(checkpoints, alphaOneSided);
  return {
    method: 'sequential-constant-boundary',
    alphaOneSided,
    sides,
    nominalZ,
    zc: Math.max(zc, nominalZ),
    looks: checkpoints.length,
    checkpoints: [...checkpoints],
    approximate,
  };
}

export interface SequentialSignificance extends SignificanceResult {
  /** 用 zc 判定的 Wilson 下界（显著 iff > 0.5）。 */
  decisionLower: number;
  zc: number;
  nominalZ: number;
}

/**
 * 展示与判定分离：p̂ / ciLower / leader 用名义 z 展示；
 * significant 与 decisionLower 用序贯边界 zc。
 */
export function sequentialSignificance(
  winsA: number,
  winsB: number,
  draws: number,
  n: number,
  zc: number,
  nominalZ: number,
): SequentialSignificance {
  const display = checkSignificance(winsA, winsB, draws, n, nominalZ);
  const decision = checkSignificance(winsA, winsB, draws, n, zc);
  return {
    ...display,
    significant: decision.ciLower > 0.5,
    decisionLower: decision.ciLower,
    zc,
    nominalZ,
  };
}
