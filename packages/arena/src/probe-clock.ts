/**
 * Probe 的受影响发牌时钟与预算推导。
 *
 * 统计单位是受影响发牌：计划网格 = {s, 2s, …, n_max}（s ≥ 50，
 * s = max(50, round(0.9 × affectedRate × stepDeals))，n_max 是 s 的整数倍）。
 * 判定只用恰好前 k·s 个受影响发牌的精确前缀；余数（未满一个 step）不参与。
 * 若某个计划前缀满足停止判据，且还有零散受影响发牌，则把余数加进来复判，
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
import { sequentialSignificance } from './sequential.js';
import type { SequentialSignificance } from './sequential.js';
import { coreStopKind, ptsSignificance } from './deal-criteria.js';
import type { CoreStopKind, PtsSignificance } from './deal-criteria.js';

export const MIN_PROBE_STEP_AFFECTED = 50;

export interface ProbeBudgetInput {
  /** pilot 的受影响率（0 < q ≤ 1）或 undefined。 */
  affectedRate?: number;
  stepAffected?: number;
  maxAffected?: number;
  maxDeals: number;
  maxDealsGiven: boolean;
  stepDeals: number;
}

export interface ProbeBudget {
  affectedRate?: number;
  stepAffected: number;
  maxAffected: number;
  maxDeals: number;
  stepAffectedSource: 'explicit' | 'derived';
  maxAffectedSource: 'explicit' | 'derived';
  maxDealsSource: 'explicit' | 'derived' | 'default';
  checkpoints: number[];
}

/** 受影响检查点网格：s, 2s, …, n_max。 */
export function probeAffectedCheckpoints(stepAffected: number, maxAffected: number): number[] {
  if (!Number.isInteger(stepAffected) || stepAffected < MIN_PROBE_STEP_AFFECTED) {
    throw new Error(`--probe-step-affected 必须是不小于 ${MIN_PROBE_STEP_AFFECTED} 的整数`);
  }
  if (!Number.isInteger(maxAffected) || maxAffected <= 0 || maxAffected % stepAffected !== 0) {
    throw new Error('--probe-max-affected 必须是 --probe-step-affected 的正整数倍');
  }
  const out: number[] = [];
  for (let n = stepAffected; n <= maxAffected; n += stepAffected) out.push(n);
  return out;
}

/**
 * 解析 probe 预算：缺省时用 --probe-affected-rate 推导 s / n_max / maxDeals。
 * 显式给出的值优先；推导所需输入缺失时报错。
 */
export function resolveProbeBudget(input: ProbeBudgetInput): ProbeBudget {
  const { affectedRate, maxDealsGiven, stepDeals } = input;
  const rateGiven = affectedRate !== undefined;
  if (rateGiven && !(Number.isFinite(affectedRate) && affectedRate > 0 && affectedRate <= 1)) {
    throw new Error('--probe-affected-rate 必须在 (0, 1]');
  }

  let stepAffected: number;
  let stepAffectedSource: 'explicit' | 'derived';
  if (input.stepAffected !== undefined) {
    stepAffected = input.stepAffected;
    stepAffectedSource = 'explicit';
  } else if (rateGiven) {
    stepAffected = Math.max(
      MIN_PROBE_STEP_AFFECTED,
      Math.round(0.9 * affectedRate! * stepDeals),
    );
    stepAffectedSource = 'derived';
  } else {
    throw new Error('probe 模式需要 --probe-affected-rate，或显式给 --probe-step-affected');
  }
  if (!Number.isInteger(stepAffected) || stepAffected < MIN_PROBE_STEP_AFFECTED) {
    throw new Error(`--probe-step-affected 必须是不小于 ${MIN_PROBE_STEP_AFFECTED} 的整数`);
  }

  let maxAffected: number;
  let maxAffectedSource: 'explicit' | 'derived';
  if (input.maxAffected !== undefined) {
    maxAffected = input.maxAffected;
    maxAffectedSource = 'explicit';
  } else if (rateGiven) {
    maxAffected = Math.floor((affectedRate! * input.maxDeals) / stepAffected) * stepAffected;
    if (maxAffected < stepAffected) {
      throw new Error(
        `按 --probe-affected-rate=${affectedRate} 与 --max-deals=${input.maxDeals} `
        + `推导的 --probe-max-affected=${maxAffected} 小于一个检查点 ${stepAffected}；`
        + '请加大 --max-deals、调整 --probe-affected-rate，或显式给 --probe-step-affected/--probe-max-affected',
      );
    }
    maxAffectedSource = 'derived';
  } else {
    throw new Error('probe 模式需要 --probe-affected-rate，或显式给 --probe-max-affected');
  }

  let maxDeals: number;
  let maxDealsSource: 'explicit' | 'derived' | 'default';
  if (maxDealsGiven) {
    maxDeals = input.maxDeals;
    maxDealsSource = 'explicit';
  } else if (maxAffectedSource === 'explicit' && maxAffected !== undefined) {
    if (!rateGiven) {
      throw new Error('只给 --probe-max-affected 而未给 --max-deals 时需要 --probe-affected-rate 来推导 --max-deals');
    }
    maxDeals = Math.ceil((1.1 * maxAffected) / affectedRate!);
    maxDealsSource = 'derived';
  } else {
    maxDeals = input.maxDeals;
    maxDealsSource = 'default';
  }

  const checkpoints = probeAffectedCheckpoints(stepAffected, maxAffected);
  return {
    affectedRate, stepAffected, maxAffected, maxDeals,
    stepAffectedSource, maxAffectedSource, maxDealsSource, checkpoints,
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
  /** 触发判定的计划检查点（k·s）；affected-cap 时为 n_max。 */
  plannedAt: number;
  /** 是否经过零散余数复判。 */
  leftoverRecheck: boolean;
}

/** 受影响发牌前缀的增量累加器（按发牌顺序消费 ProbeDealRecord）。 */
export class ProbeClock {
  readonly stepAffected: number;
  readonly maxAffected: number;
  readonly looks: number;
  readonly checkpoints: number[];
  readonly zc: number;
  private consumed = 0;
  private affected = 0;
  private probe: ProbeStats = emptyProbeStats();
  private probeScenarios: Map<string, ScenarioStats>;
  private snapshots = new Map<number, ProbePrefixSnapshot>();
  private lastTestedK = 0;
  private lastEvaluated: ProbePrefixSnapshot | null = null;

  constructor(
    levels: readonly number[],
    stepAffected: number,
    maxAffected: number,
    zc: number,
  ) {
    this.stepAffected = stepAffected;
    this.maxAffected = maxAffected;
    this.checkpoints = probeAffectedCheckpoints(stepAffected, maxAffected);
    this.looks = this.checkpoints.length;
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

  /** 消费新增记录，并在恰为 s 整数倍的受影响处保存快照。 */
  private ingest(records: readonly ProbeDealRecord[]): void {
    while (this.consumed < records.length && this.affected < this.maxAffected) {
      const r = records[this.consumed];
      this.consumed += 1;
      this.applyRecord(r);
      if (this.affected > 0 && this.affected % this.stepAffected === 0) {
        const k = this.affected / this.stepAffected;
        if (k >= 1 && k <= this.looks && k > this.lastTestedK) {
          this.snapshots.set(k, this.snapshot());
        }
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
   * 在一个总副数检查点评估受影响网格。
   * 未达最小总副样本时只消费记录不判定（达到受影响上限仍返回 affected-cap）。
   */
  checkpoint(records: readonly ProbeDealRecord[], reachedMin: boolean): ProbeStop | null {
    this.ingest(records);
    if (!reachedMin) {
      if (this.affected >= this.maxAffected) {
        const snap = this.snapshots.get(this.looks) ?? this.snapshot();
        this.lastEvaluated = snap;
        return {
          kind: 'affected-cap', snapshot: snap,
          testedAt: this.maxAffected, plannedAt: this.maxAffected, leftoverRecheck: false,
        };
      }
      return null;
    }

    const maxK = Math.min(this.looks, Math.floor(this.affected / this.stepAffected));
    for (let k = this.lastTestedK + 1; k <= maxK; k++) {
      const snap = this.snapshots.get(k);
      if (!snap) continue;
      this.lastTestedK = k;
      this.lastEvaluated = snap;
      const kind = this.stopKind(snap);
      if (kind === null) continue;
      const plannedAt = k * this.stepAffected;
      if (this.affected > plannedAt) {
        const endSnap = this.affected >= this.maxAffected
          ? (this.snapshots.get(this.looks) ?? snap)
          : this.snapshot();
        const endKind = this.stopKind(endSnap);
        if (endKind !== null) {
          this.lastEvaluated = endSnap;
          return {
            kind: endKind, snapshot: endSnap,
            testedAt: endSnap.affectedDeals, plannedAt, leftoverRecheck: true,
          };
        }
        continue;
      }
      return {
        kind, snapshot: snap,
        testedAt: plannedAt, plannedAt, leftoverRecheck: false,
      };
    }

    if (this.affected >= this.maxAffected) {
      const snap = this.snapshots.get(this.looks) ?? this.snapshot();
      this.lastEvaluated = snap;
      return {
        kind: 'affected-cap', snapshot: snap,
        testedAt: this.maxAffected, plannedAt: this.maxAffected, leftoverRecheck: false,
      };
    }
    return null;
  }

  /** 最近一次已评估的计划快照；尚未评估时返回当前累积快照（报告用）。 */
  snapshotForReport(records: readonly ProbeDealRecord[]): ProbePrefixSnapshot {
    this.ingest(records);
    if (this.lastEvaluated) return this.lastEvaluated;
    return this.snapshot();
  }

  get testedLooks(): number {
    return this.lastTestedK;
  }

  /** 供报告/测试的得分差单侧显著性。 */
  static ptsOf(snap: ProbePrefixSnapshot): PtsSignificance {
    const key = scenarioKey({ level: null, suit: 'overall', role: 'overall' });
    return ptsSignificance(snap.probeScenarios.get(key)?.pts);
  }
}
