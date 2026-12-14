/**
 * Deal 竞技场的核心停止判据（全场景与 probe 共用）。
 *
 * - 正向停止：净升级 A 显著（序贯 zc）且 得分差 A 正向显著（单侧名义 99%，z=2.3263）。
 * - 有害停止：净升级 B 显著（zc）或 得分差 B 显著（单侧名义 99%）。
 * 两者在同一检查点/前缀上判定；B 方向优先（任何 B 显著都报有害）。
 */
import { CORE_SCENARIO, scenarioKey } from './deal-arena.js';
import type { DealStats } from './deal-arena.js';
import { pairedInterval } from './intervals.js';
import type { PairedBucket } from './intervals.js';
import { Z_ONE_SIDED } from './significance.js';
import type { SequentialSignificance } from './sequential.js';

export type CoreStopKind = 'positive' | 'harmful';

export interface PtsSignificance {
  significant: boolean;
  leader: 'A' | 'B' | null;
  mean: number;
  lower: number;
  upper: number;
}

/** 得分差的单侧名义显著性（pairedInterval，默认单侧 99% z=2.3263）。 */
export function ptsSignificance(
  bucket: PairedBucket | undefined,
  z: number = Z_ONE_SIDED,
): PtsSignificance {
  if (!bucket || bucket.n < 2) {
    return {
      significant: false, leader: null,
      mean: bucket && bucket.n > 0 ? bucket.sumD / bucket.n : NaN,
      lower: NaN, upper: NaN,
    };
  }
  const { mean, lower, upper } = pairedInterval(bucket, z);
  if (lower > 0) return { significant: true, leader: 'A', mean, lower, upper };
  if (upper < 0) return { significant: true, leader: 'B', mean, lower, upper };
  return { significant: false, leader: null, mean, lower, upper };
}

/** 核心场景得分差配对桶（全场景用 scenarios，probe 用 probeScenarios）。 */
export function corePtsBucket(stats: DealStats, probe = false): PairedBucket | undefined {
  const map = probe ? stats.probeScenarios : stats.scenarios;
  return map.get(scenarioKey(CORE_SCENARIO))?.pts;
}

/** 核心停止判据：返回 positive / harmful / null。 */
export function coreStopKind(
  net: SequentialSignificance,
  pts: PairedBucket | undefined,
  zPts: number = Z_ONE_SIDED,
): CoreStopKind | null {
  const ps = ptsSignificance(pts, zPts);
  if ((net.leader === 'B' && net.significant) || ps.leader === 'B') return 'harmful';
  if (net.leader === 'A' && net.significant && ps.leader === 'A') return 'positive';
  return null;
}

/** 核心停止判据（从 DealStats 取核心 pts 桶）。 */
export function coreStopKindForStats(
  stats: DealStats,
  net: SequentialSignificance,
  zPts: number = Z_ONE_SIDED,
): CoreStopKind | null {
  return coreStopKind(net, corePtsBucket(stats), zPts);
}
