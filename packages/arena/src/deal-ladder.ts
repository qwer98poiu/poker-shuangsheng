/**
 * Deal 竞技场的样本阶梯（主循环）。
 *
 * 与 CLI 分离：`deal-run.ts` 在模块加载时执行 `main()`，测试 import 它会直接跑 CLI；
 * 这里只放与进程/IO 无关的循环逻辑，批量跑牌、时钟、输出经 `deps` 注入。
 *
 * 统计单位 = 发牌。进度行每 `PROGRESS_DEALS` 副刷新一次；每 `--step-deals` 副
 * 检查一次发牌口径的显著性并输出保留行；显著且达到最小样本即停。
 *
 * 目标（进度基准）是纯显示状态：最小样本边界先重估一次，之后每
 * `TARGET_RETARGET_CHECKS` 个显著性检查点重估一次；候选相对当前目标变化超过
 * ±33% 才采纳，目标被跑满时立即重估。最小样本边界同时是一次检查/停止点——
 * 显著但未满最小样本时，到达下限的那一刻就停，不等下一个 step 检查点。
 */
import { mergeDealStats } from './deal-arena.js';
import type { DealStats } from './deal-arena.js';
import { requiredMatchesForSignificance, Z } from './significance.js';
import { coreStopKind, coreStopKindForStats, corePtsBucket, ptsSignificance } from './deal-criteria.js';
import type { CoreStopKind } from './deal-criteria.js';
import type { PairedBucket } from './intervals.js';
import type { ProbeStop } from './probe-clock.js';
import type { SignificanceResult } from './significance.js';
import { sequentialSignificance } from './sequential.js';
import type { SequentialSignificance } from './sequential.js';
import { formatDuration, estimateRemaining } from './progress.js';
import type { ProgressLines } from './progress.js';
import { reviseTarget, TARGET_RETARGET_CHECKS } from './target.js';
import { recordAdaptive, shouldTestAdaptive } from './until-significant.js';
import type { AdaptiveFlowConfig, AdaptiveFlowState } from './until-significant.js';

/** 工作分块粒度（发牌数）：一批最多跑这么多副，也是最小样本的下限。 */
export const BATCH_DEALS = 25;

/** 进度行刷新节奏（发牌数），与整体竞技场的每 100 场一致。 */
export const PROGRESS_DEALS = 100;

/** 自适应 until-significant 的运行时（配置 + 可变状态）。 */
export interface AdaptiveLadder {
  config: AdaptiveFlowConfig;
  flow: AdaptiveFlowState;
}

export interface DealLadderArgs {
  workers: number;
  minDeals: number;
  stepDeals: number;
  maxDeals: number;
  /** 自适应 until-significant（= 旧 --until-significant；普通模式为 false）。 */
  untilSignificant: boolean;
  /** 自适应模式：pilot/M/T′ 状态机；提供时 maxDeals 不再作为上限。 */
  adaptive?: AdaptiveLadder;
  /** 序贯判定边界；默认 Z（保持旧行为）。 */
  zc?: number;
  /** 展示用名义 z；默认 Z。 */
  nominalZ?: number;
}

/** probe 受影响子集的显著性快照（sticky 行成对展示用）。 */
export interface ProbeStatus {
  leader: 'A' | 'B' | null;
  pHat: number;
  ciLower: number;
  significant: boolean;
  affectedDeals: number;
  acceptedDeals: number;
  /** A 的得分（dealA + 0.5×dealDraw），合并重放用。 */
  scoreA: number;
}

/** probe 受影响子集在某个可停检查点的累计快照。 */
export interface ProbeCheckpointRecord {
  n: number;
  scoreA: number;
  status: ProbeStatus;
}

/** 一次可停检查点的累计快照（写入 JSON meta.significance.history）。 */
export interface DealCheckpointRecord {
  /** 累计发牌数（主口径 n）。 */
  n: number;
  /** A 的得分：dealA + 0.5×dealDraw。 */
  scoreA: number;
  outcome: SequentialSignificance;
  probe: ProbeCheckpointRecord | null;
}

export type StopTrigger =
  | 'global-positive' | 'global-harmful'
  | 'probe-positive' | 'probe-harmful' | 'probe-affected-cap'
  | 'deals-cap';

/** 阶梯的可变状态：CLI 的中断处理与结果输出在循环外读它。 */
export interface DealLadderState {
  acc: DealStats;
  outcome: SequentialSignificance;
  /** 当前目标发牌数（达标未显著时被推算上调）。 */
  target: number;
  interrupted: boolean;
  /** 每个可停检查点的累计快照。 */
  history: DealCheckpointRecord[];
  /** 停止触发源（非自适应模式）；报告口径据此选择。 */
  stopTrigger?: StopTrigger | null;
  /** probe 时钟触发停止时的判定快照。 */
  probeStop?: ProbeStop | null;
}

export interface DealLadderDeps {
  /** 跑 [dealStart, dealStart+dealCount) 副，返回该批统计（由循环 merge）。 */
  runBatch(dealStart: number, dealCount: number): Promise<DealStats>;
  /** 自运行开始的毫秒数（测试注入假时钟）。 */
  elapsedMs(): number;
  /** 进度行与显著性行的输出端。 */
  lines: ProgressLines;
  /** probe 模式：受影响发牌已显著（99% 下界 > 0.5）。 */
  probeStopSignificant?(): boolean;
  /** probe 受影响子集的显著性快照；null/未提供 = 不打印。 */
  probeStatus?(): ProbeStatus | null;
  /**
   * probe 模式的目标推算（总发牌单位）；null/未提供 = 按总胜率推算。
   * 改牌子集显著所需样本换算回总发牌数，进度与 ETA 才对应实际早停点。
   */
  probeProjectTarget?(): { target: number; why: string } | null;
  /** probe 受影响时钟：在总副数检查点评估受影响网格；返回停止信息或 null。 */
  probeOnCheckpoint?(info: { reachedMin: boolean; atCap: boolean }): ProbeStop | null;
  /** probe 受影响数已达 --probe-max-affected（批内提前结束）。 */
  probeCapReached?(): boolean;
}

/**
 * 发牌口径显著性：A 对多则 A 胜，B 对多则 B 胜，相等算平（平局折 0.5）。
 * 展示用 nominalZ（默认 Z），判定用 zc（默认 Z）。
 */
export function dealOutcome(
  acc: DealStats,
  zc: number = Z,
  nominalZ: number = Z,
): SequentialSignificance {
  const b = acc.dealOutcome;
  return sequentialSignificance(b.a, b.b, b.draw, b.n, zc, nominalZ);
}

/**
 * 核心结论文本：需净升级（zc）且得分差（单侧名义）同时为正才判显著更优；
 * 任一 B 显著判有害；其余按各指标状态写出。probe 口径用 verdictFromCore。
 */
export function verdictFromCore(
  net: SequentialSignificance,
  ptsBucket: PairedBucket | undefined,
  nameA: string,
  nameB: string,
): string {
  return verdictFromParts(net, ptsBucket, nameA, nameB);
}

function verdictFromParts(
  cmp: SequentialSignificance,
  ptsBucket: PairedBucket | undefined,
  nameA: string,
  nameB: string,
): string {
  const ps = ptsSignificance(ptsBucket);
  const netSig = cmp.leader !== null && cmp.significant ? cmp.leader : null;
  if (coreStopKind(cmp, ptsBucket) === 'harmful') {
    if (netSig === 'B' && ps.leader === 'B') return `B（${nameB}）显著更优（有害）`;
    if (netSig === 'B') return `B（${nameB}）净升级显著领先（有害）`;
    return `B（${nameB}）得分差显著领先（有害）`;
  }
  if (netSig === 'A' && ps.leader === 'A') return `A（${nameA}）显著优于对方`;
  if (netSig === 'A' && ps.leader !== 'A') return `A（${nameA}）净升级显著但得分差未显著`;
  if (ps.leader === 'A' && netSig !== 'A') return `A（${nameA}）得分差显著但净升级未显著`;
  if (!cmp.leader) return '双方净升级持平';
  const who = cmp.leader === 'A' ? nameA : nameB;
  if (!cmp.significant) return `${cmp.leader}（${who}）领先但未达显著`;
  return `${cmp.leader}（${who}）领先但未达联合显著`;
}

export function verdictOf(
  acc: DealStats,
  nameA: string,
  nameB: string,
  zc: number = Z,
  nominalZ: number = Z,
): string {
  const cmp = dealOutcome(acc, zc, nominalZ);
  return verdictFromParts(cmp, corePtsBucket(acc), nameA, nameB);
}

/**
 * 按当前胜率推算显著所需发牌数（动态目标，与整体竞技场同一函数同一口径）。
 * 中止局已结算，不再有「作废」折算；p̂ ≤ 0.5 或推算值超过上限时取上限。
 */
export function projectTarget(
  acc: DealStats,
  stepDeals: number,
  maxDeals: number,
  zc: number = Z,
): { target: number; why: string } {
  const n = acc.dealOutcome.n;
  if (n === 0) return { target: maxDeals, why: '尚无发牌，按上限计' };
  const required = requiredMatchesForSignificance(
    acc.dealOutcome.a, acc.dealOutcome.b, acc.dealOutcome.draw, n, stepDeals, maxDeals, zc,
  );
  const p = dealOutcome(acc).pHat;
  if (!Number.isFinite(required)) {
    return { target: maxDeals, why: `当前 p̂=${p.toFixed(4)} 未过半，显著性不可达，按上限计` };
  }
  if (required > maxDeals) {
    return { target: maxDeals, why: `按当前 p̂=${p.toFixed(4)} 推算需 ${required} 副，超过上限，按上限计` };
  }
  return { target: required, why: `按当前 p̂=${p.toFixed(4)} 推算显著所需（向上取整到 ${stepDeals} 的倍数）` };
}

/**
 * 每次显著性检查后是否立即停止：已满最小样本，且核心停止判据成立
 * （净升级 zc 显著且得分差单侧名义显著；任一方向 B 显著也为有害停止）。
 */
export function shouldStopAfterCheck(
  outcome: SequentialSignificance,
  acc: DealStats,
  minDeals: number,
): boolean {
  return acc.acceptedDeals >= minDeals && coreStopKindForStats(acc, outcome) !== null;
}

/**
 * probe 模式是否应停止：已满最小样本且受影响发牌显著。
 * 受影响子集为空时 checkSignificance 返回不显著，不会误停。
 */
export function shouldStopForProbe(
  acc: DealStats,
  minDeals: number,
  probeStopSignificant?: () => boolean,
): boolean {
  return acc.acceptedDeals >= minDeals && probeStopSignificant?.() === true;
}

/** sticky 行里的显著性状态词（成对展示时不带「继续」后缀）。 */
function statusToken(significant: boolean, reachedMin: boolean): string {
  if (!significant) return '未显著';
  return reachedMin ? '★显著' : '★显著·样本未满';
}

/**
 * 样本阶梯主循环：跑到最近的检查点 → 显著即停；未显著则在固定节奏上重估目标。
 *
 * 检查点 = stepDeals 的整数倍 ∪ 最小样本边界（只作为一次额外检查点）∪ 上限。
 * 最小样本边界保证「显著但未满最小样本」在到达下限的那一刻就停，不必等到
 * 下一个 step 检查点。目标只是进度/ETA 的显示基准，不参与停止判定。
 */
export async function runDealLadder(
  args: DealLadderArgs,
  state: DealLadderState,
  deps: DealLadderDeps,
): Promise<void> {
  const { lines } = deps;
  const zc = args.zc ?? Z;
  const nominalZ = args.nominalZ ?? Z;
  const policy = { step: args.stepDeals, max: args.maxDeals };
  const adaptive = args.adaptive ?? null;
  // 自适应模式的相位边界与上限来自状态机（M、C）；普通模式沿用 --min/--max。
  const minUnits = adaptive ? adaptive.config.minUnits : args.minDeals;
  let nextDeal = 0;
  let nextChunk = BATCH_DEALS;
  let nextProgress = PROGRESS_DEALS;
  let nextSignificance = args.stepDeals;
  state.target = minUnits;
  // 最小样本边界先重估一次，之后每 TARGET_RETARGET_CHECKS 个显著性检查点一次
  let retargeted = false;
  let checksSinceRetarget = 0;

  /** 进度行：原地覆盖上一行（显著性行自带进度信息，不重复输出）。 */
  const printProgress = (): void => {
    const elapsedMs = deps.elapsedMs();
    const eta = formatDuration(estimateRemaining(elapsedMs, state.acc.acceptedDeals, state.target));
    const abortNote = state.acc.abortedHands > 0
      ? `（已中止 ${state.acc.abortedHands} 小局）`
      : '';
    lines.progress(
      `发牌 ${state.acc.acceptedDeals} 副${abortNote}`
      + ` | 进度 ${((state.acc.acceptedDeals / state.target) * 100).toFixed(1)}%`
      + ` | 已用 ${formatDuration(elapsedMs)} | 预计剩余 ${eta} | 目标 ${state.target} 副`,
    );
  };

  /**
   * 目标重估：最小样本边界先重估，之后每 TARGET_RETARGET_CHECKS 个检查点一次；
   * 候选相对当前目标变化超过 ±33% 才采纳（死区），当前样本已跑满目标时跳过死区。
   */
  const maybeRetarget = (): void => {
    const force = state.acc.acceptedDeals >= state.target;
    const due = !retargeted || checksSinceRetarget >= TARGET_RETARGET_CHECKS || force;
    if (!due) return;
    const probeProj = deps.probeProjectTarget?.() ?? null;
    const proj = probeProj ?? projectTarget(state.acc, args.stepDeals, args.maxDeals, zc);
    const rev = reviseTarget(state.target, proj.target, policy, force);
    if (rev.changed) {
      if (probeProj) {
        const p = deps.probeStatus?.() ?? null;
        const detail = p && p.affectedDeals > 0
          ? `改牌 p̂=${p.pHat.toFixed(4)}，99% CI 下界=${p.ciLower.toFixed(4)}`
          : '尚无实际改牌';
        lines.sticky(
          `probe 尚未显著（${detail}），目标调整: ${state.target} → ${rev.target} 副（${proj.why}）`,
        );
      } else {
        lines.sticky(
          `总胜率尚未显著（p̂=${state.outcome.pHat.toFixed(4)}，99% CI 下界=${state.outcome.ciLower.toFixed(4)}）`
          + `，目标调整: ${state.target} → ${rev.target} 副（${proj.why}）`,
        );
      }
      state.target = rev.target;
    }
    retargeted = true;
    checksSinceRetarget = 0;
  };

  for (;;) {
    if (state.interrupted) break;
    // 最近的检查点：下一个显著性检查点、最小样本边界（若未到）、上限。
    // 自适应模式到 M 后上限改为 T′（到 M 前按 C），普通模式仍为 --max-deals。
    const minBoundary = state.acc.acceptedDeals < minUnits ? minUnits : Infinity;
    const limit = adaptive
      ? (adaptive.flow.adaptiveTarget ?? adaptive.config.cap)
      : args.maxDeals;
    const stopAt = Math.min(nextSignificance, minBoundary, limit);
    while (state.acc.acceptedDeals < stopAt && !state.interrupted) {
      const aim = Math.min(nextChunk, stopAt);
      const attempts = Math.max(1, aim - state.acc.acceptedDeals);
      const W = args.workers;
      const chunk = Math.ceil(attempts / W);
      const tasks: Promise<DealStats>[] = [];
      for (let i = 0; i < W; i++) {
        const start = nextDeal + i * chunk;
        const count = Math.min(chunk, attempts - i * chunk);
        if (count <= 0) break;
        tasks.push(deps.runBatch(start, count));
      }
      const results = await Promise.all(tasks);
      for (const r of results) state.acc = mergeDealStats(state.acc, r);
      nextDeal += attempts;
      nextChunk += BATCH_DEALS;
      // 让出一个宏任务，让 --workers 1 时也能收到 SIGINT。
      await new Promise<void>(resolve => setImmediate(resolve));

      const progressDue = state.acc.acceptedDeals >= nextProgress;
      const significanceDue = state.acc.acceptedDeals >= nextSignificance;
      if (progressDue) {
        nextProgress = (Math.floor(state.acc.acceptedDeals / PROGRESS_DEALS) + 1) * PROGRESS_DEALS;
      }
      if (progressDue && !significanceDue) printProgress();
      if (!adaptive && deps.probeCapReached?.() === true) break;
    }
    if (state.interrupted) break;

    const probeCapBreak = !adaptive
      && state.acc.acceptedDeals < stopAt
      && deps.probeCapReached?.() === true;
    if (probeCapBreak) {
      const reachedMin = state.acc.acceptedDeals >= minUnits;
      const pStop = deps.probeOnCheckpoint?.({ reachedMin, atCap: true }) ?? null;
      if (pStop) {
        state.probeStop = pStop;
        state.stopTrigger = pStop.kind === 'positive' ? 'probe-positive'
          : pStop.kind === 'harmful' ? 'probe-harmful' : 'probe-affected-cap';
      } else {
        state.stopTrigger = 'probe-affected-cap';
      }
      lines.sticky(`probe 受影响发牌达到上限：发牌 ${state.acc.acceptedDeals} 副，停止`);
      break;
    }

    state.outcome = dealOutcome(state.acc, zc, nominalZ);
    const reachedMin = state.acc.acceptedDeals >= minUnits;
    const atSignificance = state.acc.acceptedDeals >= nextSignificance;
    const probe = deps.probeStatus?.() ?? null;
    // 自适应：pilot 判 required > M 时跳过 pilot→M 之间的检查（不判、不停、不记录）。
    const tested = adaptive
      ? shouldTestAdaptive(adaptive.flow, adaptive.config, state.acc.acceptedDeals)
      : true;
    if (atSignificance) {
      nextSignificance = (Math.floor(state.acc.acceptedDeals / args.stepDeals) + 1) * args.stepDeals;
    }
    if (!tested) continue;

    if (adaptive) {
      recordAdaptive(adaptive.flow, adaptive.config, state.acc.acceptedDeals, {
        winsA: state.acc.dealOutcome.a,
        winsB: state.acc.dealOutcome.b,
        draws: state.acc.dealOutcome.draw,
        significant: state.outcome.significant,
        leader: state.outcome.leader,
        pHat: state.outcome.pHat,
      });
      state.target = adaptive.flow.target;
    }

    // 普通模式只在达到最小样本后记录 history；自适应记录每个实际判定的检查点。
    if (adaptive || reachedMin) {
      const b = state.acc.dealOutcome;
      state.history.push({
        n: state.acc.acceptedDeals,
        scoreA: b.a + 0.5 * b.draw,
        outcome: state.outcome,
        probe: probe
          ? { n: probe.affectedDeals, scoreA: probe.scoreA, status: probe }
          : null,
      });
    }
    if (adaptive || atSignificance) {
      const elapsedMs = deps.elapsedMs();
      const eta = formatDuration(estimateRemaining(elapsedMs, state.acc.acceptedDeals, state.target));
      const abortNote = state.acc.abortedHands > 0
        ? `（已中止 ${state.acc.abortedHands} 小局）`
        : '';
      const base = `发牌 ${state.acc.acceptedDeals} 副${abortNote}`;
      const tail = ` | 进度 ${((state.acc.acceptedDeals / state.target) * 100).toFixed(1)}%`
        + ` | 已用 ${formatDuration(elapsedMs)} | 预计剩余 ${eta} | 目标 ${state.target} 副`;
      const adaptiveNote = adaptive?.flow.note ? ` | ${adaptive.flow.note}` : '';
      if (probe) {
        const rate = probe.acceptedDeals > 0 ? (probe.affectedDeals / probe.acceptedDeals) * 100 : 0;
        const affected = probe.affectedDeals > 0;
        const fmt = (v: number): string => affected ? v.toFixed(4) : '—';
        const probeLeader = affected ? (probe.leader ?? '—') : '—';
        const probeStatus = affected ? statusToken(probe.significant, reachedMin) : '—';
        lines.sticky(
          `${base} | 改牌 ${probe.affectedDeals} 副（${rate.toFixed(2)}%）${tail}`
          + ` | leader=${probeLeader}/${state.outcome.leader ?? '—'}`
          + ` p̂=${fmt(probe.pHat)}/${state.outcome.pHat.toFixed(4)}`
          + ` | 99% CI 下界=${fmt(probe.ciLower)}/${state.outcome.ciLower.toFixed(4)}`
          + ` | ${probeStatus}/${statusToken(state.outcome.significant, reachedMin)}（改牌/全局）`,
        );
      } else {
        const status = adaptive
          ? (state.outcome.significant ? '★ 显著' : '未显著')
          : state.outcome.significant
            ? (reachedMin ? '★ 显著' : '★ 显著（未达最小样本，继续）')
            : '未显著，继续';
        lines.sticky(
          `${base}${tail} | leader=${state.outcome.leader ?? '—'} p̂=${state.outcome.pHat.toFixed(4)} `
          + `| 99% CI 下界=${state.outcome.ciLower.toFixed(4)} | ${status}${adaptiveNote}`,
        );
      }
    }

    if (adaptive) {
      if (adaptive.flow.stopReason !== null) break;
      continue;
    }
    const globalKind = reachedMin ? coreStopKindForStats(state.acc, state.outcome) : null;
    if (globalKind !== null) {
      state.stopTrigger = globalKind === 'positive' ? 'global-positive' : 'global-harmful';
      break;
    }
    const pStopRaw = deps.probeOnCheckpoint?.({ reachedMin, atCap: false }) ?? null;
    const pStop = pStopRaw && (reachedMin || pStopRaw.kind === 'affected-cap') ? pStopRaw : null;
    if (pStop) {
      state.probeStop = pStop;
      state.stopTrigger = pStop.kind === 'positive' ? 'probe-positive'
        : pStop.kind === 'harmful' ? 'probe-harmful' : 'probe-affected-cap';
      lines.sticky(`probe 受影响发牌停止判定（${pStop.kind}，受影响 ${pStop.testedAt} 副）：发牌 ${state.acc.acceptedDeals} 副`);
      break;
    }
    if (deps.probeStopSignificant && shouldStopForProbe(state.acc, minUnits, deps.probeStopSignificant)) {
      lines.sticky(`probe 受影响发牌已显著（99% 下界 > 0.5），提前停止：发牌 ${state.acc.acceptedDeals} 副`);
      return;
    }
    if (state.acc.acceptedDeals >= args.maxDeals) {
      state.stopTrigger = 'deals-cap';
      break;
    }
    if (reachedMin && !state.outcome.significant) {
      if (atSignificance) checksSinceRetarget += 1;
      maybeRetarget();
    }
  }
}
