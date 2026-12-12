/**
 * 自适应 until-significant 的上限反解。
 *
 * 上限 C 定义为「真实 p = p_min 时，按序贯常数边界刚好显著所需的样本数」，
 * 向上取到可能检查点。zc 依赖可能检查点的数量 K = K(C)，required 又依赖 zc，
 * 因此用固定点迭代求解：
 *
 *   C_0 = 用名义 z 估算的 required，向上取到可能检查点
 *   repeat:
 *     points = possibleCheckpoints(n1 … C)
 *     zc     = calibrateZ(points, alpha).zc
 *     req    = requiredAtRate(p_min, M, zc)      // 从 M 起按 p_min 缩放
 *     C_next = 向上取到可能检查点(req)
 *   until C_next == C
 *
 * 可能检查点 = 运行期间有可能执行显著性判定的全部位置：
 * - 对局：`generalArenaCheckpoints(0, step, C)` 的全部停点（含 pilot n1）；
 * - 发牌：`dealCheckpoints(0, step, C)` 的 step 倍数，并上最小样本 M 与 C。
 *
 * zc 只按可能检查点全集校准一次；运行期少看若干检查点不会改变 zc（对同一个
 * zc，少看检查只会降低越界概率，99% 口径不变）。
 */
import { checkSignificance } from './significance.js';
import {
  calibrateZ, dealCheckpoints, generalArenaCheckpoints,
} from './sequential.js';

/** 固定点迭代次数上限；不收敛时取较大的 C 重算一次。 */
const MAX_CAP_ITERATIONS = 8;
/** required 扫描上限：真实 p 在 p_min 附近时不会接近这个量级；超过即报错。 */
export const MAX_ADAPTIVE_SCAN = 50_000_000;
/** 综合竞技场的进度/批次粒度（场），与 run.ts 的 PROGRESS_MATCHES 一致。 */
const GENERAL_PROGRESS = 100;

export type AdaptiveArena = 'general' | 'deal';

export interface AdaptiveCapArgs {
  arena: AdaptiveArena;
  /** 最小样本 M（对局为第一个 ≥ 2×pairs 的检查点；发牌为 --min-deals）。 */
  minUnits: number;
  /** 检查点/取整粒度（对局 --step-matches；发牌 --step-deals）。 */
  step: number;
  /** 每方向显著性水平（对局 0.005；发牌 0.01）。 */
  alphaOneSided: number;
  /** 最小效应阈值 p_min（0.5 + δ）。 */
  pMin: number;
  /** 展示用名义 z；反解与运行时 zc 都取 max(校准值, 名义值)。 */
  nominalZ: number;
  /** required 扫描上限，默认 MAX_ADAPTIVE_SCAN。 */
  maxScan?: number;
}

export interface AdaptiveCapResult {
  /** 反解上限 C（本身是可能检查点）。 */
  cap: number;
  /** 可能检查点数量 K。 */
  looks: number;
  /** 按全部可能检查点校准的常数边界。 */
  zc: number;
  /** K > 2048 时 calibrateZ 走抽样近似路径。 */
  approximate: boolean;
  /** 固定点迭代次数。 */
  iterations: number;
  /** 是否收敛（false = 达到迭代上限后取较大的 C）。 */
  converged: boolean;
  /** 可能检查点全集（升序）。 */
  checkpoints: number[];
  /** 第一个可能检查点（pilot n1）。 */
  pilotN: number;
}

/** 两个正整数的最大公约数。 */
function gcd(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y > 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x;
}

/** 综合竞技场的检查点粒度：既是 step 的倍数，也落在 100 场批次的栅格上。 */
export function generalCheckpointGranularity(step: number, progress = GENERAL_PROGRESS): number {
  return (step / gcd(step, progress)) * progress;
}

/**
 * 综合竞技场的可能检查点（含 pilot n1）。
 * 直接从 0 开始，minMatches 传 0；M 由调用方单独定位。
 */
export function possibleGeneralCheckpoints(
  minMatches: number,
  stepMatches: number,
  capMatches: number,
  progressMatches = GENERAL_PROGRESS,
): number[] {
  return generalArenaCheckpoints(minMatches, stepMatches, capMatches, progressMatches);
}

/**
 * 发牌竞技场的可能检查点：step 倍数，并上最小样本 M 与上限 C（排序去重）。
 * M 即使不是 step 倍数，也是运行期的一个停点（min 边界）。
 */
export function possibleDealCheckpoints(
  minDeals: number,
  stepDeals: number,
  capDeals: number,
): number[] {
  const set = new Set<number>(dealCheckpoints(0, stepDeals, capDeals));
  set.add(minDeals);
  set.add(capDeals);
  return [...set].filter(n => n > 0 && n <= capDeals).sort((a, b) => a - b);
}

/** 可能检查点全集（按竞技场、M、step、C 统一入口）。 */
export function possibleCheckpoints(
  arena: AdaptiveArena,
  minUnits: number,
  step: number,
  cap: number,
): number[] {
  return arena === 'general'
    ? possibleGeneralCheckpoints(0, step, cap, GENERAL_PROGRESS)
    : possibleDealCheckpoints(minUnits, step, cap);
}

/**
 * 从 currentN 的实际 wins/draws 出发，按比例缩放到 n，返回第一个显著的最小整数 n
 * （至多 maxN）。p̂ ≤ 0.5 时返回 Infinity；到 maxN 仍未显著时返回 maxN + 1。
 *
 * 与 `requiredMatchesForSignificance(..., step=1)` 同口径：后者按 step 扫描，
 * 这里用二分求精确交点（固定 p 下 Wilson 下界随 n 单调），再向上取到可能检查点。
 */
export function requiredAtRate(
  winsA: number,
  winsB: number,
  draws: number,
  currentN: number,
  z: number,
  maxN: number = MAX_ADAPTIVE_SCAN,
): number {
  if (currentN <= 0) return Infinity;
  const scoreA = winsA + 0.5 * draws;
  const scoreB = winsB + 0.5 * draws;
  const p = Math.max(scoreA, scoreB) / currentN;
  if (p <= 0.5) return Infinity;

  const significantAt = (n: number): boolean => {
    const scale = n / currentN;
    return checkSignificance(winsA * scale, winsB * scale, draws * scale, n, z).significant;
  };
  if (!significantAt(maxN)) return maxN + 1;

  let lo = currentN;
  let hi = Math.max(currentN, maxN);
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (significantAt(mid)) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

/** 把样本数向上取到可能检查点（且不小于最小样本 M）。 */
function ceilToPossible(
  arena: AdaptiveArena,
  minUnits: number,
  step: number,
  units: number,
): number {
  if (arena === 'deal') {
    // M 本身是可能检查点（min 边界），即使不是 step 倍数。
    return units <= minUnits ? minUnits : Math.ceil(units / step) * step;
  }
  const g = generalCheckpointGranularity(step);
  return Math.ceil(Math.max(minUnits, units) / g) * g;
}

/**
 * 反解自适应上限 C（固定点迭代），并返回可能检查点与 zc。
 *
 * 对局的可能检查点粒度是 lcm(step, 100)，C 也取该粒度的倍数；发牌取 step 倍数
 * （M 本身单独保留为可能检查点）。M 大于反解上限时抛错——最小样本已超过
 * p_min 所需的预算，自适应流程没有意义。
 */
export function adaptiveCap(args: AdaptiveCapArgs): AdaptiveCapResult {
  const { arena, minUnits, step, alphaOneSided, pMin, nominalZ } = args;
  const maxScan = args.maxScan ?? MAX_ADAPTIVE_SCAN;
  if (!(pMin > 0.5 && pMin < 1)) throw new Error(`p_min 必须在 (0.5, 1)：${pMin}`);
  if (!(step >= 1) || !(minUnits >= 1)) throw new Error('minUnits/step 必须 ≥ 1');

  // C_0：名义 z 下 p_min 所需样本，向上取到可能检查点。
  // 用精确的 p_min×M 而不是四舍五入后的整数胜场：小样本下取整会把 p̂ 拉回
  // 0.5（例如 M=100、p_min=0.502），使反解无意义。checkSignificance 接受
  // 分数计分，缩放后仍是同一个 p。
  const nominalReq = requiredAtRate(
    pMin * minUnits, (1 - pMin) * minUnits, 0, minUnits, nominalZ, maxScan,
  );
  if (!Number.isFinite(nominalReq)) {
    throw new Error(`p_min=${pMin} 下无法达到显著（检查 p_min 与 minUnits）`);
  }
  if (nominalReq > maxScan) {
    throw new Error(`p_min=${pMin} 的反解样本超过扫描上限 ${maxScan}`);
  }
  let cap = ceilToPossible(arena, minUnits, step, nominalReq);

  const winsAtMin = pMin * minUnits;
  const lossesAtMin = minUnits - winsAtMin;
  let zc = nominalZ;
  let approximate = false;
  let points: number[] = possibleCheckpoints(arena, minUnits, step, cap);
  let iterations = 0;
  let converged = false;
  let lastNext = cap;

  for (; iterations < MAX_CAP_ITERATIONS; iterations++) {
    points = possibleCheckpoints(arena, minUnits, step, cap);
    const cal = calibrateZ(points, alphaOneSided);
    zc = Math.max(cal.zc, nominalZ);
    approximate = cal.approximate;

    const req = requiredAtRate(winsAtMin, lossesAtMin, 0, minUnits, zc, maxScan);
    if (!Number.isFinite(req)) {
      throw new Error(`p_min=${pMin}、zc=${zc.toFixed(3)} 下无法达到显著`);
    }
    if (req > maxScan) {
      throw new Error(`p_min=${pMin}、zc=${zc.toFixed(3)} 的反解样本超过扫描上限 ${maxScan}`);
    }
    lastNext = ceilToPossible(arena, minUnits, step, req);
    if (lastNext === cap) {
      converged = true;
      break;
    }
    cap = lastNext;
  }

  if (!converged) {
    // 不收敛时取较大的 C 重算一次；只在这里重新校准，不再要求方程闭合。
    cap = Math.max(cap, lastNext);
    points = possibleCheckpoints(arena, minUnits, step, cap);
    const cal = calibrateZ(points, alphaOneSided);
    zc = Math.max(cal.zc, nominalZ);
    approximate = cal.approximate;
  }

  if (cap > maxScan) {
    throw new Error(`反解上限 C=${cap} 超过扫描上限 ${maxScan}`);
  }

  return {
    cap,
    looks: points.length,
    zc,
    approximate,
    iterations: iterations + 1,
    converged,
    checkpoints: points,
    pilotN: points[0] ?? minUnits,
  };
}
