/**
 * Probe 的受影响发牌网格规划与时钟。
 *
 * 网格在 min-deals 边界按前 min-deals 副的受影响密度运行时确定：
 *   m = minDeals / stepDeals，T = maxDeals / stepDeals，
 *   A_pre = 前 min-deals 副（含边界）的累计受影响发牌数，
 *   s = round(A_pre / m)。
 * - s = 0：inert，立即停止（不构造检查点）。
 * - 固定预算（minDeals === maxDeals，m === T）：对边界实际前缀 A_pre 做单次检查（K=1）。
 * - s ≥ 50：stepAffected = s，maxAffected = T·s，检查点 {m·s, (m+1)·s, …, T·s}；
 *   首格点 m·s 若在 min-deals 前已到达，则在边界补判一次。
 * - 1 ≤ s < 50：stepAffected = 50，maxAffected = ceil(T·s/50)·50，跳过已越过的
 *   floor(A_pre/50) 个格点；剩余检查点为 {(skipped+1)·50, …, maxAffected}，
 *   剩余为 0 时退化为对边界实际前缀的单次检查（K=1）。
 *
 * 判定只用恰好落在检查点上的受影响前缀；余数（未满一个 step）不参与，
 * 但若某个计划前缀满足停止判据且还有零散受影响发牌，则把余数加进来复判，
 * 仍满足停止判据才停。
 */
import { scenariosForLevels, scenarioKey } from './deal-arena.js';
import type { ProbeDealRecord } from './deal-arena.js';
import type { ScenarioStats } from './deal-arena.js';
import { emptyPaired, addPaired } from './intervals.js';
import { addTier } from './tier.js';
import { emptyProbeStats } from './probe.js';
import type { ProbeStats } from './probe.js';
import { Z_ONE_SIDED } from './significance.js';
import { calibrateZ, sequentialSignificance } from './sequential.js';
import type { SequentialSignificance } from './sequential.js';
import { coreStopKind } from './deal-criteria.js';
import type { CoreStopKind } from './deal-criteria.js';

export const MIN_PROBE_STEP_AFFECTED = 50;

export interface ProbeGridInput {
  minDeals: number;
  stepDeals: number;
  maxDeals: number;
  /** 到达 min-deals 边界时的累计受影响发牌数（含边界）。 */
  aPre: number;
}

export interface ProbeGridPlan {
  /** 估算步长 s = round(A_pre / m)；s=0 表示 inert。 */
  s: number;
  aPre: number;
  /** 固定预算（minDeals === maxDeals）。 */
  fixedBudget: boolean;
  /** 退化为对边界实际前缀的单次检查（固定预算，或剩余格点为 0）。 */
  singleBoundaryCheck: boolean;
  inert: boolean;
  stepAffected: number;
  maxAffected: number;
  /** s < 50 网格中已越过的 50 格点数。 */
  skipped: number;
  /** 待测的受影响发牌检查点（严格递增）。 */
  checkpoints: number[];
  looks: number;
  zc: number;
  zcApproximate: boolean;
}

/** 在 min-deals 边界规划受影响发牌网格并独立校准 zc（单侧整体 1%）。 */
export function planProbeGrid(input: ProbeGridInput): ProbeGridPlan {
  const { minDeals, stepDeals, maxDeals, aPre } = input;
  if (!Number.isInteger(stepDeals) || stepDeals < 1) {
    throw new Error('stepDeals 必须是正整数');
  }
  if (!Number.isInteger(minDeals) || minDeals < stepDeals || minDeals % stepDeals !== 0) {
    throw new Error('minDeals 必须是 stepDeals 的正整数倍');
  }
  if (!Number.isInteger(maxDeals) || maxDeals < minDeals || maxDeals % stepDeals !== 0) {
    throw new Error('maxDeals 必须是 stepDeals 的整数倍且不小于 minDeals');
  }
  if (!Number.isInteger(aPre) || aPre < 0) {
    throw new Error('aPre 必须是非负整数');
  }
  const m = minDeals / stepDeals;
  const T = maxDeals / stepDeals;
  const fixedBudget = minDeals === maxDeals;
  const s = Math.round(aPre / m);

  if (s === 0) {
    return {
      s: 0, aPre, fixedBudget, singleBoundaryCheck: false, inert: true,
      stepAffected: 0, maxAffected: 0, skipped: 0, checkpoints: [],
      looks: 0, zc: Z_ONE_SIDED, zcApproximate: false,
    };
  }

  if (fixedBudget) {
    const checkpoints = [aPre];
    const cal = calibrateZ(checkpoints, 0.01);
    return {
      s, aPre, fixedBudget: true, singleBoundaryCheck: true, inert: false,
      stepAffected: aPre, maxAffected: aPre, skipped: 0, checkpoints,
      looks: 1, zc: Math.max(cal.zc, Z_ONE_SIDED), zcApproximate: cal.approximate,
    };
  }

  if (s >= MIN_PROBE_STEP_AFFECTED) {
    const stepAffected = s;
    const maxAffected = T * s;
    const checkpoints: number[] = [];
    for (let k = m; k <= T; k++) checkpoints.push(k * s);
    const cal = calibrateZ(checkpoints, 0.01);
    return {
      s, aPre, fixedBudget: false, singleBoundaryCheck: false, inert: false,
      stepAffected, maxAffected, skipped: 0, checkpoints,
      looks: checkpoints.length, zc: Math.max(cal.zc, Z_ONE_SIDED), zcApproximate: cal.approximate,
    };
  }

  const stepAffected = MIN_PROBE_STEP_AFFECTED;
  const gridMax = Math.ceil((T * s) / stepAffected) * stepAffected;
  const totalLooks = gridMax / stepAffected;
  const skipped = Math.min(totalLooks, Math.floor(aPre / stepAffected));
  const remaining = totalLooks - skipped;
  if (remaining <= 0) {
    const checkpoints = [aPre];
    const cal = calibrateZ(checkpoints, 0.01);
    return {
      s, aPre, fixedBudget: false, singleBoundaryCheck: true, inert: false,
      stepAffected, maxAffected: aPre, skipped, checkpoints,
      looks: 1, zc: Math.max(cal.zc, Z_ONE_SIDED), zcApproximate: cal.approximate,
    };
  }
  const checkpoints: number[] = [];
  for (let k = skipped + 1; k <= totalLooks; k++) checkpoints.push(k * stepAffected);
  const cal = calibrateZ(checkpoints, 0.01);
  return {
    s, aPre, fixedBudget: false, singleBoundaryCheck: false, inert: false,
    stepAffected, maxAffected: gridMax, skipped, checkpoints,
    looks: remaining, zc: Math.max(cal.zc, Z_ONE_SIDED), zcApproximate: cal.approximate,
  };
}

export interface ProbePrefixSnapshot {
  affectedDeals: number;
  probe: ProbeStats;
  probeScenarios: Map<string, ScenarioStats>;
}

function emptyScenario(): ScenarioStats {
  return { tier: { n: 0, a: 0, b: 0, draw: 0 }, pts: emptyPaired() };
}

function cloneProbeStats(p: ProbeStats): ProbeStats {
  return { ...p };
}

function cloneScenarios(m: Map<string, ScenarioStats>): Map<string, ScenarioStats> {
  const out = new Map<string, ScenarioStats>();
  for (const [k, v] of m) {
    out.set(k, { tier: { ...v.tier }, pts: { ...v.pts } });
  }
  return out;
}

export interface ProbeStop {
  kind: CoreStopKind | 'affected-cap';
  /** 正式报告/判定使用的受影响前缀快照。 */
  snapshot: ProbePrefixSnapshot;
  /** 判定时的受影响发牌数（计划倍数，或零散复判后的累积数）。 */
  testedAt: number;
  /** 触发判定的计划检查点；affected-cap 时为最后一个检查点。 */
  plannedAt: number;
  /** 是否经过零散余数复判。 */
  leftoverRecheck: boolean;
}

/** 一次新到达的受影响检查点的评估结果。 */
export interface ProbePollEntry {
  /** 检查点的受影响发牌数。 */
  checkpoint: number;
  /** 该检查点的精确前缀快照。 */
  snapshot: ProbePrefixSnapshot;
  /** 触发停止的判定；未触发为 null。 */
  stop: ProbeStop | null;
}

/** 受影响发牌前缀的增量累加器（按发牌顺序消费 ProbeDealRecord）。 */
export class ProbeClock {
  readonly checkpoints: number[];
  readonly looks: number;
  readonly zc: number;
  readonly maxAffected: number;
  private consumed = 0;
  private affected = 0;
  private probe: ProbeStats = emptyProbeStats();
  private probeScenarios: Map<string, ScenarioStats>;
  private snapshots = new Map<number, ProbePrefixSnapshot>();
  private nextSnapIdx = 0;
  private nextTestIdx = 0;
  private lastEvaluated: ProbePrefixSnapshot | null = null;

  constructor(
    levels: readonly number[],
    checkpoints: readonly number[],
    zc: number,
  ) {
    if (checkpoints.length === 0) {
      throw new Error('ProbeClock 需要至少一个检查点');
    }
    for (let i = 0; i < checkpoints.length; i++) {
      const c = checkpoints[i];
      if (!Number.isInteger(c) || c <= 0) {
        throw new Error('受影响检查点必须是正整数');
      }
      if (i > 0 && c <= checkpoints[i - 1]) {
        throw new Error('受影响检查点必须严格递增');
      }
    }
    this.checkpoints = [...checkpoints];
    this.looks = checkpoints.length;
    this.maxAffected = checkpoints[checkpoints.length - 1];
    this.zc = zc;
    this.probeScenarios = new Map();
    for (const scenario of scenariosForLevels(levels)) {
      this.probeScenarios.set(scenarioKey(scenario), emptyScenario());
    }
  }

  private applyRecord(r: ProbeDealRecord): void {
    const p = this.probe;
    p.hits += r.hits;
    p.changedDecisions += r.changedDecisions;
    if (r.affected) {
      p.affectedDeals += 1;
      this.affected += 1;
      if (r.outcome === 'a') p.dealA += 1;
      else if (r.outcome === 'b') p.dealB += 1;
      else if (r.outcome === 'draw') p.dealDraw += 1;
    }
    p.affectedTriples += r.affectedTriples;
    p.tripleA += r.tripleA;
    p.tripleB += r.tripleB;
    p.tierSum += r.tierSum;
    p.ptsSum += r.ptsSum;
    for (const u of r.scenarios) {
      const split = this.probeScenarios.get(u.key);
      if (!split) continue;
      addTier(split.tier, u.outcome);
      addPaired(split.pts, u.ptsMean);
    }
  }

  private snapshot(): ProbePrefixSnapshot {
    return {
      affectedDeals: this.affected,
      probe: cloneProbeStats(this.probe),
      probeScenarios: cloneScenarios(this.probeScenarios),
    };
  }

  /** 消费新增记录，并在恰好到达检查点的受影响处保存快照。 */
  private ingest(records: readonly ProbeDealRecord[]): void {
    while (this.consumed < records.length && this.affected < this.maxAffected) {
      const r = records[this.consumed];
      this.consumed += 1;
      this.applyRecord(r);
      while (
        this.nextSnapIdx < this.checkpoints.length
        && this.checkpoints[this.nextSnapIdx] <= this.affected
      ) {
        if (this.checkpoints[this.nextSnapIdx] === this.affected) {
          this.snapshots.set(this.checkpoints[this.nextSnapIdx], this.snapshot());
        }
        this.nextSnapIdx += 1;
      }
    }
  }

  private netSig(snap: ProbePrefixSnapshot): SequentialSignificance {
    const p = snap.probe;
    return sequentialSignificance(p.dealA, p.dealB, p.dealDraw, p.affectedDeals, this.zc, Z_ONE_SIDED);
  }

  private stopKind(snap: ProbePrefixSnapshot): CoreStopKind | null {
    const p = snap.probe;
    const key = scenarioKey({ level: null, suit: 'overall', role: 'overall' });
    const pts = snap.probeScenarios.get(key)?.pts;
    return coreStopKind(this.netSig(snap), pts);
  }

  /**
   * 消费新增记录并评估所有新到达的受影响检查点（按顺序）。
   * 第一个触发停止判据的检查点返回 stop，之后不再评估后续检查点。
   * 到达最后一个检查点仍不显著时返回 affected-cap。
   */
  poll(records: readonly ProbeDealRecord[]): ProbePollEntry[] {
    this.ingest(records);
    const out: ProbePollEntry[] = [];
    while (
      this.nextTestIdx < this.checkpoints.length
      && this.affected >= this.checkpoints[this.nextTestIdx]
    ) {
      const idx = this.nextTestIdx;
      const cp = this.checkpoints[idx];
      const snap = this.snapshots.get(cp) ?? this.snapshot();
      this.nextTestIdx += 1;
      this.lastEvaluated = snap;
      const kind = this.stopKind(snap);
      let stop: ProbeStop | null = null;
      if (kind !== null) {
        if (this.affected > cp) {
          const lastCp = this.checkpoints[this.checkpoints.length - 1];
          const endSnap = this.affected >= lastCp
            ? (this.snapshots.get(lastCp) ?? snap)
            : this.snapshot();
          const endKind = this.stopKind(endSnap);
          if (endKind !== null) {
            this.lastEvaluated = endSnap;
            stop = {
              kind: endKind, snapshot: endSnap,
              testedAt: endSnap.affectedDeals, plannedAt: cp, leftoverRecheck: true,
            };
          }
        } else {
          stop = {
            kind, snapshot: snap,
            testedAt: cp, plannedAt: cp, leftoverRecheck: false,
          };
        }
      }
      const isLast = idx === this.checkpoints.length - 1;
      if (stop === null && isLast && this.affected >= this.maxAffected) {
        this.lastEvaluated = snap;
        stop = {
          kind: 'affected-cap', snapshot: snap,
          testedAt: this.maxAffected, plannedAt: this.maxAffected, leftoverRecheck: false,
        };
      }
      out.push({ checkpoint: cp, snapshot: snap, stop });
      if (stop !== null) break;
    }
    return out;
  }

  /** 最近一次已评估的计划快照；尚未评估时返回当前累积快照（报告用）。 */
  snapshotForReport(records: readonly ProbeDealRecord[]): ProbePrefixSnapshot {
    this.ingest(records);
    if (this.lastEvaluated) return this.lastEvaluated;
    return this.snapshot();
  }

  get testedLooks(): number {
    return this.nextTestIdx;
  }
}
