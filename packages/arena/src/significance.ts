/**
 * Win-rate significance test.
 *
 * 99% confidence (z = 2.576). p̂ = (wins + 0.5·draws)/n for the leading
 * strategy; significant iff the 99% lower bound of the Wilson score interval
 * for p̂ exceeds 0.5. Wilson is used instead of the plain normal approximation
 * because it stays well-behaved at p̂ = 0 or 1 (the normal formula degenerates
 * to zero width there); at mid-range p̂ the two agree to ~1e-4.
 */
import { wilsonInterval } from './intervals.js';

export { wilsonInterval };

export const Z = 2.576;

/** 单侧 99% 的名义展示 z（deal 竞技场的下限展示用）。 */
export const Z_ONE_SIDED = 2.3263;

export interface SignificanceResult {
  significant: boolean;
  leader: 'A' | 'B' | null;
  pHat: number;
  ciLower: number;
  n: number;
}

export function checkSignificance(
  winsA: number,
  winsB: number,
  draws: number,
  n: number,
  z: number = Z,
): SignificanceResult {
  const scoreA = winsA + 0.5 * draws;
  const scoreB = winsB + 0.5 * draws;
  const leader: 'A' | 'B' | null = scoreA > scoreB ? 'A' : scoreB > scoreA ? 'B' : null;
  if (leader === null || n === 0) {
    return { significant: false, leader, pHat: 0.5, ciLower: 0.5, n };
  }
  const leaderScore = leader === 'A' ? scoreA : scoreB;
  const p = leaderScore / n;

  // Wilson score interval lower bound
  const { lower: ciLower } = wilsonInterval(leaderScore, n, z);

  return { significant: ciLower > 0.5, leader, pHat: p, ciLower, n };
}

/**
 * 按当前胜率推算达到显著所需的总场数（动态进度基准）。
 *
 * 假设当前 p̂ 维持不变（胜/平/负按比例缩放），返回第一个满足显著的场数，
 * 向上取 stepMatches 的整数倍。p̂ ≤ 0.5 时显著性不可达，返回 Infinity；
 * 超过 maxMatches 仍未显著时返回第一个越过上限的倍数（调用方负责钳制并解释）。
 */
export function requiredMatchesForSignificance(
  winsA: number,
  winsB: number,
  draws: number,
  currentN: number,
  stepMatches: number,
  maxMatches: number,
  z: number = Z,
): number {
  const scoreA = winsA + 0.5 * draws;
  const scoreB = winsB + 0.5 * draws;
  const p = Math.max(scoreA, scoreB) / currentN;
  if (p <= 0.5) return Infinity;

  let n = currentN;
  for (; n <= maxMatches; n += stepMatches) {
    // 按原始 wins/draws 分别缩放（checkSignificance 内部会再加 0.5×draws，
    // 若传入合并后的分数会导致 p̂ 被放大）
    const scale = n / currentN;
    const r = checkSignificance(winsA * scale, winsB * scale, draws * scale, n, z);
    if (r.significant) return n;
  }
  return n;
}

/** requiredAtRate 未传 maxN 时的扫描上限。 */
const MAX_REQUIRED_SCAN = 50_000_000;

/**
 * 从 currentN 的实际 wins/draws 出发，按比例缩放到 n，返回第一个显著的最小整数 n
 * （至多 maxN）。p̂ ≤ 0.5 时返回 Infinity；到 maxN 仍未显著时返回 maxN + 1。
 *
 * 与 `requiredMatchesForSignificance(..., step=1)` 同口径：后者按 step 扫描，
 * 这里用二分求精确交点（固定 p 下 Wilson 下界随 n 单调）。
 */
export function requiredAtRate(
  winsA: number,
  winsB: number,
  draws: number,
  currentN: number,
  z: number,
  maxN: number = MAX_REQUIRED_SCAN,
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
