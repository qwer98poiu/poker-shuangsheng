/**
 * 目标（预计样本数）重估策略——纯显示用途，不参与停止判定。
 *
 * 两个竞技场共用同一规则：
 * - 候选 = 按当前胜率推算的显著所需样本，向上取整到 step 的整数倍，
 *   再钳制到上限；上限本身按 step 向下取整，保证除初始最小样本外的目标
 *   都是 step 的整数倍；
 * - 候选相对当前显示目标变化超过 ±33% 才采纳（抑制 p̂ 噪声带来的抖动）；
 * - 候选因「推算不可达 / 超过上限」落在上限时直接采纳（语义是「按上限跑」）；
 * - 目标已被当前样本跑满时，调用方传 force 跳过死区直接采纳。
 */

/** 死区：候选 > 1.33× 或 < 0.67× 当前目标才更新。 */
export const TARGET_DEADBAND = 0.33;

/** 距离最近一次重估多少个显著性检查点后再次重估。 */
export const TARGET_RETARGET_CHECKS = 5;

export interface TargetPolicy {
  /** 目标取整粒度，与显著性检查间隔一致。 */
  step: number;
  /** 竞技场上限（对局数 / 发牌数）。 */
  max: number;
}

/** 显示目标的上限：按 step 向下取整，保证目标始终是 step 的整数倍。 */
export function targetCap(policy: TargetPolicy): number {
  return Math.max(policy.step, Math.floor(policy.max / policy.step) * policy.step);
}

/** 推算值 → 候选目标（step 整数倍 + 钳制上限）；Infinity 表示按上限计。 */
export function candidateTarget(required: number, policy: TargetPolicy): number {
  const cap = targetCap(policy);
  if (!Number.isFinite(required)) return cap;
  return Math.min(Math.ceil(required / policy.step) * policy.step, cap);
}

export interface TargetRevision {
  /** 由推算值得到的候选目标（已取整/钳制）。 */
  candidate: number;
  /** 采纳后的显示目标；changed 为 false 时等于入参 current。 */
  target: number;
  changed: boolean;
}

/**
 * 重估闸门：决定是否采纳新候选，并返回采纳后的目标。
 * force：当前样本已跑满目标时传 true，跳过死区直接采纳。
 */
export function reviseTarget(
  current: number,
  required: number,
  policy: TargetPolicy,
  force = false,
): TargetRevision {
  const candidate = candidateTarget(required, policy);
  if (candidate === current) return { candidate, target: current, changed: false };
  const cap = targetCap(policy);
  const atCap = candidate >= cap && current < cap;
  const outsideBand = candidate > current * (1 + TARGET_DEADBAND)
    || candidate < current * (1 - TARGET_DEADBAND);
  if (force || atCap || outsideBand) return { candidate, target: candidate, changed: true };
  return { candidate, target: current, changed: false };
}
