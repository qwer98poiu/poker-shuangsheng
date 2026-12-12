/**
 * 自适应 until-significant 的纯状态机（两个竞技场共用）。
 *
 * 流程（只实现计划的 1–3 步）：
 * 1. pilot（第一个可能检查点 n1）：判一次显著；显著即停。未显著时按实际
 *    wins/draws 推算 requiredPilot（按序贯 zc）：requiredPilot ≤ M 则在
 *    pilot 与 M 之间的每个可能检查点都判显著，否则跳过这些检查。
 * 2. M（最小样本）：判一次显著（n1 = M 时与 pilot 共用）；未显著且领先方
 *    p̂ < p_min（默认 0.502）→ 停（无法分辨）。否则按实际胜率推算 requiredM，
 *    目标 T = min(2×requiredM, C)，T' 为不小于 T 的最小可能检查点。
 * 3. 到 T' 为止每个可能检查点都判显著；显著即停；T' 未显著 → 停
 *    （T' < C 为 adaptive-max，T' = C 为 cap）。
 *
 * zc 在开跑前按可能检查点全集校准，运行期跳过检查不改变 zc。本状态机不读
 * 时钟、不打印；适配层负责在 `shouldTestAdaptive` 为真的检查点计算显著性，
 * 并把 wins/draws 交给 `recordAdaptive`。
 */
import { requiredMatchesForSignificance } from './significance.js';

export type AdaptiveStopReason =
  | 'significant'
  | 'futility-rate'
  | 'adaptive-max'
  | 'cap';

export interface AdaptiveFlowConfig {
  /** pilot：第一个可能检查点。 */
  pilotN: number;
  /** 最小样本 M（对局为第一个 ≥ 2×pairs 的检查点；发牌为 --min-deals）。 */
  minUnits: number;
  /** 反解上限 C（可能检查点）。 */
  cap: number;
  /** 最小效应阈值 p_min（0.5 + δ）。 */
  pMin: number;
  /** 序贯常数边界。 */
  zc: number;
  /** required 推算的向上取整粒度（对局 --step-matches；发牌 --step-deals）。 */
  step: number;
  /** 不小于 x 的最小可能检查点；超过 C 返回 null（调用方按 C 兜底）。 */
  nextCheckpoint(x: number): number | null;
}

export interface AdaptiveCheckpointInput {
  winsA: number;
  winsB: number;
  draws: number;
  significant: boolean;
  leader: 'A' | 'B' | null;
  pHat: number;
}

export interface AdaptivePilotRecord {
  n: number;
  pHat: number;
  /** 按实际 wins/draws 推算的显著所需样本（Infinity = 不可达）。 */
  required: number;
  enabled: boolean;
}

export type AdaptivePhase = 'pilot' | 'pre-min' | 'post-min' | 'done';

export interface AdaptiveFlowState {
  phase: AdaptivePhase;
  pilotEnabled: boolean;
  /** 进度/ETA 的显示目标：M 前为 M，M 后为 T'。 */
  target: number;
  /** M 处确定的 T'；未到 M 为 null。 */
  adaptiveTarget: number | null;
  /** 实际执行判定的次数。 */
  tested: number;
  /** 最近一次判定的检查点 n。 */
  testedAt: number | null;
  stopReason: AdaptiveStopReason | null;
  pilot: AdaptivePilotRecord | null;
  futilityTriggered: boolean;
  /** M 处推算的 requiredM。 */
  minRequired: number | null;
  leader: 'A' | 'B' | null;
  pHat: number;
  /** 最近一步的报告注释（pilot/M 行用）。 */
  note: string | null;
}

export function createAdaptiveFlow(config: AdaptiveFlowConfig): AdaptiveFlowState {
  return {
    phase: 'pilot',
    pilotEnabled: false,
    target: config.minUnits,
    adaptiveTarget: null,
    tested: 0,
    testedAt: null,
    stopReason: null,
    pilot: null,
    futilityTriggered: false,
    minRequired: null,
    leader: null,
    pHat: 0.5,
    note: null,
  };
}

/** 该检查点是否应执行显著性判定（未通过的检查点只推进样本，不判不停）。 */
export function shouldTestAdaptive(
  state: AdaptiveFlowState,
  config: AdaptiveFlowConfig,
  n: number,
): boolean {
  if (state.stopReason !== null || state.phase === 'done') return false;
  switch (state.phase) {
    case 'pilot':
      return n === config.pilotN;
    case 'pre-min':
      if (n === config.minUnits) return true;
      return state.pilotEnabled && n > config.pilotN && n < config.minUnits;
    case 'post-min':
      return true;
    default:
      return false;
  }
}

function fmtRequired(required: number): string {
  return Number.isFinite(required) ? String(required) : '∞';
}

function stop(state: AdaptiveFlowState, reason: AdaptiveStopReason): void {
  state.stopReason = reason;
  state.phase = 'done';
}

/** M 处：显著已在调用前排除；未显著时先判 futility，再定 T'。 */
function handleMin(
  state: AdaptiveFlowState,
  config: AdaptiveFlowConfig,
  n: number,
  required: number,
): void {
  state.minRequired = required;
  if (state.pHat < config.pMin) {
    state.futilityTriggered = true;
    state.note = `min n=${n}: p̂=${state.pHat.toFixed(4)} < ${config.pMin.toFixed(3)} → 停`;
    stop(state, 'futility-rate');
    return;
  }
  const base = Number.isFinite(required) ? required : config.cap;
  const twice = 2 * base;
  const T = Math.min(twice, config.cap);
  const target = config.nextCheckpoint(T) ?? config.cap;
  state.adaptiveTarget = target;
  state.target = target;
  state.phase = 'post-min';
  const why = twice > config.cap
    ? `2×required 超过上限，按 C=${config.cap}`
    : '2×required';
  state.note = `min n=${n}: p̂=${state.pHat.toFixed(4)}, required=${fmtRequired(required)}; 目标 T'=${target}（${why}）`;
  if (n >= target) {
    state.note += ' → 停';
    stop(state, target < config.cap ? 'adaptive-max' : 'cap');
  }
}

/**
 * 在一个实际执行判定的检查点喂入结果，推进状态。
 * 返回本次调用后的 stopReason（未停为 null）。
 */
export function recordAdaptive(
  state: AdaptiveFlowState,
  config: AdaptiveFlowConfig,
  n: number,
  input: AdaptiveCheckpointInput,
): AdaptiveStopReason | null {
  if (state.stopReason !== null) return state.stopReason;
  const required = requiredMatchesForSignificance(
    input.winsA, input.winsB, input.draws, n,
    config.step, config.cap, config.zc,
  );
  state.tested += 1;
  state.testedAt = n;
  state.leader = input.leader;
  state.pHat = input.pHat;
  state.note = null;

  if (state.phase === 'pilot') {
    if (input.significant) {
      state.note = `pilot n=${n}: ★ 显著 → 停`;
      stop(state, 'significant');
      return state.stopReason;
    }
    if (config.pilotN >= config.minUnits) {
      // n1 = M：pilot 与 M 共用一次判定，没有 pre-min 段。
      state.pilot = { n, pHat: input.pHat, required, enabled: false };
      handleMin(state, config, n, required);
      return state.stopReason;
    }
    const enabled = Number.isFinite(required) && required <= config.minUnits;
    state.pilotEnabled = enabled;
    state.pilot = { n, pHat: input.pHat, required, enabled };
    state.phase = 'pre-min';
    state.note = `pilot n=${n}: p̂=${input.pHat.toFixed(4)}, required=${fmtRequired(required)} `
      + `(${enabled ? '≤' : '>'} M=${config.minUnits}) → ${enabled ? '启用' : '跳过'} pre-min 检查`;
    return null;
  }

  if (state.phase === 'pre-min') {
    if (input.significant) {
      state.note = `n=${n}: ★ 显著 → 停`;
      stop(state, 'significant');
      return state.stopReason;
    }
    if (n >= config.minUnits) handleMin(state, config, n, required);
    return state.stopReason;
  }

  if (state.phase === 'post-min') {
    if (input.significant) {
      state.note = `n=${n}: ★ 显著 → 停`;
      stop(state, 'significant');
      return state.stopReason;
    }
    if (state.adaptiveTarget !== null && n >= state.adaptiveTarget) {
      state.note = `n=${n}: 到达目标 T'=${state.adaptiveTarget} 仍未显著 → 停`;
      stop(state, state.adaptiveTarget < config.cap ? 'adaptive-max' : 'cap');
    }
  }
  return state.stopReason;
}

/** 自适应停止原因的 verdict 文案（显著时按 leader 指向策略名）。 */
export function adaptiveVerdict(
  state: AdaptiveFlowState,
  config: AdaptiveFlowConfig,
  nameA: string,
  nameB: string,
): string {
  if (state.stopReason === 'significant') {
    if (state.leader === null) return '无法判定（显著但无领先方）';
    const name = state.leader === 'A' ? nameA : nameB;
    return `${state.leader}（${name}）显著优于对方`;
  }
  if (state.stopReason === 'futility-rate') {
    const lead = state.leader ? '领先方 ' : '';
    return `无法分辨（${lead}p̂=${state.pHat.toFixed(4)} < ${config.pMin.toFixed(3)}）`;
  }
  if (state.stopReason === 'adaptive-max') {
    return `无法分辨（到达自适应上限 T'=${state.adaptiveTarget ?? '—'}）`;
  }
  if (state.stopReason === 'cap') {
    return `无法分辨（到达由 ${config.pMin.toFixed(3)} 反解的上限 C=${config.cap}）`;
  }
  return '无法判定（达到上限仍未显著）';
}

/** 自适应的可能检查点摘要（JSON 用；不展开完整数组）。 */
export function checkpointSummary(
  checkpoints: readonly number[],
  step: number,
): { first: number; last: number; step: number; count: number } {
  return {
    first: checkpoints[0] ?? 0,
    last: checkpoints[checkpoints.length - 1] ?? 0,
    step,
    count: checkpoints.length,
  };
}
