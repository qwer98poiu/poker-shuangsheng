/**
 * Deal 竞技场的样本阶梯（主循环）。
 *
 * 与 CLI 分离：`deal-run.ts` 在模块加载时执行 `main()`，测试 import 它会直接跑 CLI；
 * 这里只放与进程/IO 无关的循环逻辑，批量跑牌、时钟、输出经 `deps` 注入。
 *
 * 统计单位 = 发牌。进度行每 `PROGRESS_DEALS` 副刷新一次。两种模式：
 *
 * - 普通（非 until-significant）：min-deals 之前只在总副数 step 格点输出参考行
 *   （不判定显著性）；到达 min-deals 后才开始全场景判定，并在这时惰性构造 probe
 *   网格。之后两套网格独立判定：全场景只在总副数 step 格点判定，probe 每跨过一个
 *   受影响检查点即判定。max-deals 处全场景冻结（不再判定），若 probe 尚未停止则
 *   继续追加发牌并在每个 probe 格点输出，最多再发 max-deals 副。进度目标初始为
 *   min-deals，到达且未停后改为 max-deals（之后不再重估；追加阶段以 max-deals 为
 *   基准，百分比可 >100%）。
 * - until-significant：min-deals 之前不判定；到达 min-deals（M）时按当前胜率
 *   （全局 / probe 受影响时钟）用固定 zc 推算 d，构造 0.5d…2.0d 标准 16 点网格并
 *   截断（见 deal-until-grid.ts），双网格独立判定、终点较小者为主网格；M 处 B 领先、
 *   平局、probe 无受影响发牌或主网格被裁空均立即停「无法分辨」。max-deals 处若主
 *   网格为受影响且尚未到终点则冻结全场景并追加发牌（上限 2×max-deals）。进度目标
 *   在 M 处调整为 zc 推算所需、到达后调整为终点（追加阶段基准为 max-deals）。
 */
import { mergeDealStats } from './deal-arena.js';
import type { DealStats } from './deal-arena.js';
import { Z } from './significance.js';
import { coreStopKind, coreStopKindForStats, corePtsBucket, ptsSignificance } from './deal-criteria.js';
import type { CoreStopKind } from './deal-criteria.js';
import type { PairedBucket } from './intervals.js';
import type { ProbeStop } from './probe-clock.js';
import { sequentialSignificance } from './sequential.js';
import type { SequentialSignificance } from './sequential.js';
import { formatDuration, estimateRemaining } from './progress.js';
import type { ProgressLines } from './progress.js';
import {
  firstTargetDeals, planUntilGrids,
} from './deal-until-grid.js';
import type { DealUntilPlan, UntilStopReason } from './deal-until-grid.js';

/** 工作分块粒度（发牌数）：一批最多跑这么多副，也是最小样本的下限。 */
export const BATCH_DEALS = 25;

/** 进度行刷新节奏（发牌数），与整体竞技场的每 100 场一致。 */
export const PROGRESS_DEALS = 100;

export interface DealLadderArgs {
  workers: number;
  minDeals: number;
  stepDeals: number;
  maxDeals: number;
  /** until-significant：M 处固定网格 + 双时钟（普通模式为 false）。 */
  untilSignificant: boolean;
  /** 序贯判定边界；默认 Z（非 until 旧行为）。 */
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
  | 'probe-inert' | 'probe-extra-cap'
  | 'deals-cap';

/** 一个新到达的 probe 受影响检查点的评估结果（阶梯用）。 */
export interface ProbeCheckpointResult {
  /** 受影响检查点的发牌数。 */
  checkpoint: number;
  /** 该前缀的精确状态。 */
  status: ProbeStatus;
  /** 触发停止的判定；未触发为 null。 */
  stop: ProbeStop | null;
}

/** 阶梯的可变状态：CLI 的中断处理与结果输出在循环外读它。 */
export interface DealLadderState {
  acc: DealStats;
  outcome: SequentialSignificance;
  /** 当前目标发牌数。 */
  target: number;
  interrupted: boolean;
  /** 每个可停检查点的累计快照。 */
  history: DealCheckpointRecord[];
  /** 停止触发源；报告口径据此选择。 */
  stopTrigger?: StopTrigger | null;
  /** until-significant 的停止原因（新枚举）。 */
  stopReason?: UntilStopReason | null;
  /** until-significant 的主网格（M 处确定）。 */
  primaryGrid?: 'global' | 'probe' | null;
  /** probe 时钟触发停止时的判定快照。 */
  probeStop?: ProbeStop | null;
  /** 全场景统计冻结的发牌数（max-deals 后只跑 probe）；未冻结为 null。 */
  frozenAt?: number | null;
  /** 全场景冻结时的判定快照（冻结后续跑的 sticky 全局侧用）。 */
  frozenOutcome?: SequentialSignificance | null;
}

export interface DealLadderDeps {
  /** 跑 [dealStart, dealStart+dealCount) 副，返回该批统计（由循环 merge）。 */
  runBatch(dealStart: number, dealCount: number): Promise<DealStats>;
  /** 自运行开始的毫秒数（测试注入假时钟）。 */
  elapsedMs(): number;
  /** 进度行与显著性行的输出端。 */
  lines: ProgressLines;
  /** probe 受影响子集的累计显著性快照；null/未提供 = 不打印。 */
  probeStatus?(): ProbeStatus | null;
  /** min-deals 边界初始化 probe 网格（非 until）；inert=true 表示 s=0 立即停止。 */
  probeOnMinDeals?(): { inert: boolean } | null;
  /** until-significant：按受影响检查点构造 probe 时钟。 */
  initUntilProbeClock?(checkpoints: number[], zc: number): void;
  /** until-significant：M 处网格计划确定后的回调（供 JSON meta）。 */
  onUntilPlan?(plan: DealUntilPlan): void;
  /** 评估新到达的 probe 受影响检查点（按顺序）；返回本轮新评估结果。 */
  probePoll?(): ProbeCheckpointResult[];
  /** 全场景统计在 max-deals 处冻结时的回调（用于保存全局快照）。 */
  onGlobalFreeze?(): void;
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

/** sticky 行里的显著性状态词（成对展示时不带「继续」后缀）。 */
function statusToken(significant: boolean, reachedMin: boolean): string {
  if (!significant) return '未显著';
  return reachedMin ? '★显著' : '★显著·样本未满';
}

function triggerForProbeStop(kind: ProbeStop['kind']): StopTrigger {
  return kind === 'positive' ? 'probe-positive'
    : kind === 'harmful' ? 'probe-harmful' : 'probe-affected-cap';
}

/** 进度行文本（发牌/进度/用时/ETA/目标）。 */
function progressLine(
  state: DealLadderState,
  deps: DealLadderDeps,
): string {
  const elapsedMs = deps.elapsedMs();
  const eta = formatDuration(estimateRemaining(elapsedMs, state.acc.acceptedDeals, state.target));
  const abortNote = state.acc.abortedHands > 0
    ? `（已中止 ${state.acc.abortedHands} 小局）`
    : '';
  return `发牌 ${state.acc.acceptedDeals} 副${abortNote}`
    + ` | 进度 ${((state.acc.acceptedDeals / state.target) * 100).toFixed(1)}%`
    + ` | 已用 ${formatDuration(elapsedMs)} | 预计剩余 ${eta} | 目标 ${state.target} 副`;
}

/** 成对 sticky 行（改牌/全局）。 */
function emitPaired(
  lines: ProgressLines,
  state: DealLadderState,
  deps: DealLadderDeps,
  probe: ProbeStatus,
  globalOutcome: SequentialSignificance,
  probeToken: string,
  globalToken: string,
  suffix = '',
): void {
  const elapsedMs = deps.elapsedMs();
  const eta = formatDuration(estimateRemaining(elapsedMs, state.acc.acceptedDeals, state.target));
  const abortNote = state.acc.abortedHands > 0
    ? `（已中止 ${state.acc.abortedHands} 小局）`
    : '';
  const base = `发牌 ${state.acc.acceptedDeals} 副${abortNote}`;
  const tail = ` | 进度 ${((state.acc.acceptedDeals / state.target) * 100).toFixed(1)}%`
    + ` | 已用 ${formatDuration(elapsedMs)} | 预计剩余 ${eta} | 目标 ${state.target} 副`;
  const affected = probe.affectedDeals > 0;
  const fmt = (v: number): string => affected ? v.toFixed(4) : '—';
  const probeLeader = affected ? (probe.leader ?? '—') : '—';
  const rate = probe.acceptedDeals > 0 ? (probe.affectedDeals / probe.acceptedDeals) * 100 : 0;
  lines.sticky(
    `${base} | 改牌 ${probe.affectedDeals} 副（${rate.toFixed(2)}%）${tail}`
    + ` | leader=${probeLeader}/${globalOutcome.leader ?? '—'}`
    + ` p̂=${fmt(probe.pHat)}/${globalOutcome.pHat.toFixed(4)}`
    + ` | 99% CI 下界=${fmt(probe.ciLower)}/${globalOutcome.ciLower.toFixed(4)}`
    + ` | ${probeToken}/${globalToken}（改牌/全局）${suffix}`,
  );
}

/** 全局 sticky 行（无 probe 或 probe 未评估时）。 */
function emitGlobal(
  lines: ProgressLines,
  state: DealLadderState,
  deps: DealLadderDeps,
  globalOutcome: SequentialSignificance,
  status: string,
  suffix = '',
): void {
  const elapsedMs = deps.elapsedMs();
  const eta = formatDuration(estimateRemaining(elapsedMs, state.acc.acceptedDeals, state.target));
  const abortNote = state.acc.abortedHands > 0
    ? `（已中止 ${state.acc.abortedHands} 小局）`
    : '';
  const base = `发牌 ${state.acc.acceptedDeals} 副${abortNote}`;
  const tail = ` | 进度 ${((state.acc.acceptedDeals / state.target) * 100).toFixed(1)}%`
    + ` | 已用 ${formatDuration(elapsedMs)} | 预计剩余 ${eta} | 目标 ${state.target} 副`;
  lines.sticky(
    `${base}${tail} | leader=${globalOutcome.leader ?? '—'} p̂=${globalOutcome.pHat.toFixed(4)}`
    + ` | 99% CI 下界=${globalOutcome.ciLower.toFixed(4)} | ${status}${suffix}`,
  );
}

function probeTokenOf(p: ProbeStatus): string {
  return p.affectedDeals > 0 ? statusToken(p.significant, true) : '—';
}

/** 跑一批（workers 轮转 + 合并 + 让出宏任务），返回是否已中断。 */
async function runOneBatch(
  args: DealLadderArgs,
  state: DealLadderState,
  deps: DealLadderDeps,
  ctx: { nextDeal: number; nextChunk: number },
  aim: number,
): Promise<number> {
  const attempts = Math.max(1, aim - state.acc.acceptedDeals);
  const W = args.workers;
  const chunk = Math.ceil(attempts / W);
  const tasks: Promise<DealStats>[] = [];
  for (let i = 0; i < W; i++) {
    const start = ctx.nextDeal + i * chunk;
    const count = Math.min(chunk, attempts - i * chunk);
    if (count <= 0) break;
    tasks.push(deps.runBatch(start, count));
  }
  const results = await Promise.all(tasks);
  for (const r of results) state.acc = mergeDealStats(state.acc, r);
  ctx.nextDeal += attempts;
  ctx.nextChunk += BATCH_DEALS;
  // 让出一个宏任务，让 --workers 1 时也能收到 SIGINT。
  await new Promise<void>(resolve => setImmediate(resolve));
  return attempts;
}

/**
 * 样本阶梯主循环（普通模式）：step 格点判定 + probe 旧网格，max-deals 冻结/追加。
 */
async function runStandardLadder(
  args: DealLadderArgs,
  state: DealLadderState,
  deps: DealLadderDeps,
  zc: number,
  nominalZ: number,
): Promise<void> {
  const { lines } = deps;
  const minUnits = args.minDeals;
  const ctx = { nextDeal: 0, nextChunk: BATCH_DEALS };
  let nextProgress = PROGRESS_DEALS;
  let nextSignificance = args.stepDeals;
  state.target = minUnits;
  state.frozenAt = state.frozenAt ?? null;
  state.frozenOutcome = state.frozenOutcome ?? null;
  const probeEnabled = deps.probeStatus !== undefined || deps.probeOnMinDeals !== undefined
    || deps.probePoll !== undefined;
  // 有真正 probe 网格（min-deals 构造 / 受影响检查点轮询）才启用冻结与续跑。
  const probeGrid = deps.probeOnMinDeals !== undefined || deps.probePoll !== undefined;
  let probeInitialized = false;
  let probeActive = probeEnabled;
  let probeEverEvaluated = false;

  const printProgress = (): void => {
    lines.progress(progressLine(state, deps));
  };

  const printProbeTick = (
    tick: ProbeCheckpointResult,
    globalOutcome: SequentialSignificance,
    globalToken: string,
  ): void => {
    probeEverEvaluated = true;
    emitPaired(lines, state, deps, tick.status, globalOutcome, probeTokenOf(tick.status), globalToken);
  };

  const applyProbeStop = (stop: ProbeStop): void => {
    state.probeStop = stop;
    state.stopTrigger = triggerForProbeStop(stop.kind);
    lines.sticky(
      `probe 受影响发牌停止判定（${stop.kind}，受影响 ${stop.testedAt} 副）：发牌 ${state.acc.acceptedDeals} 副`,
    );
  };

  main: for (;;) {
    if (state.interrupted) break;
    const frozen = state.frozenAt != null;
    // 最近的检查点：下一个显著性检查点、最小样本边界（若未到）、上限。
    // 全场景冻结后只跑 probe，上限为 2 × max-deals。
    const minBoundary = !frozen && state.acc.acceptedDeals < minUnits ? minUnits : Infinity;
    const limit = frozen ? args.maxDeals * 2 : args.maxDeals;
    const stopAt = frozen ? limit : Math.min(nextSignificance, minBoundary, limit);
    let probeStoppedMidLoop = false;
    while (state.acc.acceptedDeals < stopAt && !state.interrupted) {
      const aim = Math.min(ctx.nextChunk, stopAt);
      await runOneBatch(args, state, deps, ctx, aim);

      const progressDue = state.acc.acceptedDeals >= nextProgress;
      const significanceDue = state.acc.acceptedDeals >= nextSignificance;
      if (progressDue) {
        nextProgress = (Math.floor(state.acc.acceptedDeals / PROGRESS_DEALS) + 1) * PROGRESS_DEALS;
      }
      if (progressDue && !significanceDue) printProgress();

      // probe 网格：批边界独立评估新跨过的受影响检查点（不在总副格点上等待）。
      // 若本批恰好到达 stopAt（总副格点 / min 边界 / 上限），推迟到主事件里与全局合并。
      if (
        probeActive && state.acc.acceptedDeals >= minUnits
        && state.acc.acceptedDeals < stopAt
      ) {
        const ticks = deps.probePoll?.() ?? [];
        if (ticks.length > 0) {
          const g = frozen
            ? (state.frozenOutcome ?? state.outcome)
            : dealOutcome(state.acc, zc, nominalZ);
          if (!frozen) state.outcome = g;
          const gToken = statusToken(g.significant, true);
          for (const t of ticks) {
            probeEverEvaluated = true;
            if (t.stop) {
              printProbeTick(t, g, gToken);
              applyProbeStop(t.stop);
              probeStoppedMidLoop = true;
              break;
            }
          }
          if (probeStoppedMidLoop) break;
        }
      }
    }
    if (state.interrupted) break;
    if (probeStoppedMidLoop) break main;

    const isFrozenNow = state.frozenAt != null;
    if (!isFrozenNow) {
      state.outcome = dealOutcome(state.acc, zc, nominalZ);
    } else if (state.frozenOutcome) {
      state.outcome = state.frozenOutcome;
    }
    const reachedMin = state.acc.acceptedDeals >= minUnits;
    const atSignificance = !isFrozenNow && state.acc.acceptedDeals >= nextSignificance;
    if (atSignificance) {
      nextSignificance = (Math.floor(state.acc.acceptedDeals / args.stepDeals) + 1) * args.stepDeals;
    }

    // 全场景冻结后的 probe-only 续跑：只判定 probe 检查点与额外发牌上限。
    if (isFrozenNow) {
      const g = state.frozenOutcome ?? state.outcome;
      const ticks = deps.probePoll?.() ?? [];
      for (const t of ticks) {
        printProbeTick(t, g, statusToken(g.significant, true));
        if (t.stop) {
          applyProbeStop(t.stop);
          break main;
        }
      }
      if (state.acc.acceptedDeals >= args.maxDeals * 2) {
        state.stopTrigger = 'probe-extra-cap';
        lines.sticky(
          `probe 受影响上限未到，达到额外发牌上限 ${args.maxDeals * 2} 副，停止：发牌 ${state.acc.acceptedDeals} 副`,
        );
        break main;
      }
      continue main;
    }

    // min-deals 边界：惰性构造 probe 网格；s=0 立即停止（不判定显著）。
    if (reachedMin && !probeInitialized && deps.probeOnMinDeals) {
      probeInitialized = true;
      const init = deps.probeOnMinDeals();
      if (init?.inert) {
        state.stopTrigger = 'probe-inert';
        lines.sticky(
          `probe 预算: s=0（前 ${minUnits} 副无/几乎无实际改牌），提前停止：发牌 ${state.acc.acceptedDeals} 副`,
        );
        break main;
      }
      probeActive = true;
    }
    // 进度目标：到达最小样本且未停后改为 max-deals（之后不再重估）。
    if (reachedMin && state.target !== args.maxDeals) state.target = args.maxDeals;

    // min-deals 之前：只在总副数 step 格点输出参考行，不判定显著性、不入停止逻辑。
    if (!reachedMin) {
      if (atSignificance) {
        const probe = deps.probeStatus?.() ?? null;
        if (probe) {
          emitPaired(lines, state, deps, probe, state.outcome, '参考（未判定）', '参考（未判定）');
        } else {
          emitGlobal(lines, state, deps, state.outcome, '参考（未判定）');
        }
      }
      continue main;
    }

    const probe = deps.probeStatus?.() ?? null;
    const ticks = deps.probePoll?.() ?? [];
    if (ticks.length > 0 || deps.probePoll === undefined) probeEverEvaluated = true;

    // 普通模式在达到最小样本后记录 history。
    const b = state.acc.dealOutcome;
    state.history.push({
      n: state.acc.acceptedDeals,
      scoreA: b.a + 0.5 * b.draw,
      outcome: state.outcome,
      probe: probe
        ? { n: probe.affectedDeals, scoreA: probe.scoreA, status: probe }
        : null,
    });

    const globalToken = statusToken(state.outcome.significant, reachedMin);
    let probeTickStop: ProbeStop | null = null;
    if (ticks.length > 0) {
      for (const t of ticks) {
        if (t.stop) {
          printProbeTick(t, state.outcome, globalToken);
          probeTickStop = t.stop;
          break;
        }
      }
    }
    if (probeTickStop !== null) {
      // 检查点行与全局判定合并为这一行，不再另打全局行。
    } else if (probe) {
      const probeToken = probe.affectedDeals === 0
        ? '—'
        : (probeEverEvaluated ? statusToken(probe.significant, reachedMin) : '未判定');
      emitPaired(lines, state, deps, probe, state.outcome, probeToken, globalToken);
    } else {
      const status = state.outcome.significant ? '★ 显著' : '未显著，继续';
      emitGlobal(lines, state, deps, state.outcome, status);
    }

    // 全局优先：同一事件全局触发显著停止时不采用 probe 停止。
    const globalKind = coreStopKindForStats(state.acc, state.outcome);
    if (globalKind !== null) {
      state.stopTrigger = globalKind === 'positive' ? 'global-positive' : 'global-harmful';
      break main;
    }
    if (probeTickStop) {
      applyProbeStop(probeTickStop);
      break main;
    }

    if (state.acc.acceptedDeals >= args.maxDeals) {
      if (!probeGrid || !probeActive) {
        state.stopTrigger = 'deals-cap';
        break main;
      }
      // 全场景在 max-deals 处冻结；probe 未停止则进入 probe-only 续跑。
      state.frozenAt = args.maxDeals;
      state.frozenOutcome = state.outcome;
      deps.onGlobalFreeze?.();
      lines.sticky(
        `全场景统计冻结于 ${args.maxDeals} 副；probe 尚未停止，继续追加发牌（上限 ${args.maxDeals * 2} 副）`,
      );
      continue main;
    }
  }
}

const STOP_REASON_TEXT: Record<UntilStopReason, string> = {
  significant: 'A 正向显著',
  harmful: 'B 显著（有害）',
  'inconclusive-b-leads': '无法分辨（min-deals 处 B 领先）',
  'inconclusive-tie': '无法分辨（min-deals 处平局）',
  'inconclusive-no-affected': '无法分辨（probe 无受影响发牌）',
  'inconclusive-grid-empty': '无法分辨（主网格被上限裁空）',
  'inconclusive-endpoint': '无法分辨（到达主网格终点仍未显著）',
  'inconclusive-extra-cap': '无法分辨（追加发牌达到上限仍未到主网格终点）',
  sigint: '已中断',
};

export function untilStopReasonText(reason: UntilStopReason): string {
  return STOP_REASON_TEXT[reason];
}

/**
 * 样本阶梯主循环（until-significant 模式）：固定 16 点网格 + 双时钟（全局 / probe）。
 */
async function runUntilLadder(
  args: DealLadderArgs,
  state: DealLadderState,
  deps: DealLadderDeps,
  zc: number,
  nominalZ: number,
): Promise<void> {
  const { lines } = deps;
  const ctx = { nextDeal: 0, nextChunk: BATCH_DEALS };
  let nextProgress = PROGRESS_DEALS;
  let nextRefStep = args.stepDeals;
  state.target = args.minDeals;
  state.frozenAt = state.frozenAt ?? null;
  state.frozenOutcome = state.frozenOutcome ?? null;
  state.stopReason = null;
  state.primaryGrid = null;

  const probeOn = deps.probeStatus !== undefined || deps.probePoll !== undefined;
  let planned = false;
  let plan: DealUntilPlan | null = null;
  let primary: 'global' | 'probe' | null = null;
  let globalCps: number[] = [];
  let globalIdx = 0;
  let globalDone = true;
  let probeCps: number[] = [];
  let probeDone = true;
  let probeStarted = false;
  let target1Value: number | null = null;
  let target1Set = false;
  let target2Set = false;
  /** 目标调整说明：不单独成行，附在下一条 sticky 行尾部（同综合竞技场）。 */
  let pendingTargetNote = '';
  /** 取出并清空目标调整说明，返回 ` | 目标调整: …` 后缀（无则空串）。 */
  const takeTargetNote = (): string => {
    const note = pendingTargetNote;
    pendingTargetNote = '';
    return note ? ` | ${note}` : '';
  };
  const queueTargetAdjust = (from: number, to: number, why: string): void => {
    if (from === to) return;
    const note = `目标调整: ${from} → ${to} 副（${why}）`;
    pendingTargetNote = pendingTargetNote ? `${pendingTargetNote}；${note}` : note;
  };

  const printProgress = (): void => {
    lines.progress(progressLine(state, deps));
  };

  const currentOutcome = (): SequentialSignificance => {
    if (state.frozenAt != null && state.frozenOutcome) return state.frozenOutcome;
    return dealOutcome(state.acc, zc, nominalZ);
  };

  const pushHistory = (outcome: SequentialSignificance, probe: ProbeStatus | null): void => {
    const b = state.acc.dealOutcome;
    state.history.push({
      n: state.acc.acceptedDeals,
      scoreA: b.a + 0.5 * b.draw,
      outcome,
      probe: probe
        ? { n: probe.affectedDeals, scoreA: probe.scoreA, status: probe }
        : null,
    });
  };

  /** step-deals 格点行（min-deals 前后同节奏；判定仍只在网格检查点）。 */
  const emitStepSticky = (out: SequentialSignificance): void => {
    const probe = deps.probeStatus?.() ?? null;
    const gToken = statusToken(out.significant, true);
    if (probe) {
      emitPaired(lines, state, deps, probe, out, probeTokenOf(probe), gToken, takeTargetNote());
    } else {
      emitGlobal(lines, state, deps, out, gToken, takeTargetNote());
    }
  };

  const advanceStep = (): void => {
    nextRefStep = (Math.floor(state.acc.acceptedDeals / args.stepDeals) + 1) * args.stepDeals;
  };

  /** M 处：早停判定 → 规划双网格 → 进度第一次调整；返回是否停止。 */
  const handleMin = (): boolean => {
    state.outcome = dealOutcome(state.acc, zc, nominalZ);
    const n = state.acc.acceptedDeals;
    if (state.outcome.leader === 'B') {
      state.stopReason = 'inconclusive-b-leads';
      lines.sticky(`min-deals 处 B 领先（p̂=${state.outcome.pHat.toFixed(4)}），无法分辨：发牌 ${n} 副`);
      return true;
    }
    if (state.outcome.leader === null) {
      state.stopReason = 'inconclusive-tie';
      lines.sticky(`min-deals 处平局（p̂=${state.outcome.pHat.toFixed(4)}），无法分辨：发牌 ${n} 副`);
      return true;
    }
    if (probeOn && state.acc.probe.affectedDeals === 0) {
      state.stopReason = 'inconclusive-no-affected';
      state.stopTrigger = 'probe-inert';
      lines.sticky(`probe 前 ${args.minDeals} 副无实际改牌（A_pre=0），无法分辨：发牌 ${n} 副`);
      return true;
    }
    const g = state.acc.dealOutcome;
    const p = state.acc.probe;
    plan = planUntilGrids({
      minDeals: args.minDeals,
      maxDeals: args.maxDeals,
      global: { winsA: g.a, winsB: g.b, draws: g.draw, n: g.n },
      probe: probeOn
        ? { aPre: p.affectedDeals, dealA: p.dealA, dealB: p.dealB, dealDraw: p.dealDraw }
        : null,
      zc,
    });
    deps.onUntilPlan?.(plan);
    primary = plan.primaryGrid;
    state.primaryGrid = primary;
    if (plan.primaryEndpointTotal === null) {
      state.stopReason = 'inconclusive-grid-empty';
      lines.sticky(`主网格被 max-deals 裁空（${primary}），无法分辨：发牌 ${n} 副`);
      return true;
    }
    globalCps = plan.global.checkpoints;
    globalIdx = 0;
    globalDone = globalCps.length === 0;
    if (probeOn && plan.probe && plan.probe.checkpoints.length > 0) {
      probeCps = plan.probe.checkpoints;
      probeDone = false;
      probeStarted = true;
      deps.initUntilProbeClock?.(probeCps, zc);
    } else {
      probeCps = [];
      probeDone = true;
    }
    // 进度第一次调整：zc 推算所需换算总副数，向上取 100，钳在 [minDeals, 主终点]。
    const t1 = firstTargetDeals(plan, args.minDeals);
    if (t1 !== null) {
      if (t1 <= state.acc.acceptedDeals) {
        const prev = state.target;
        state.target = plan.primaryEndpointTotal;
        target2Set = true;
        queueTargetAdjust(prev, state.target, 'zc 推算所需不超过当前样本，直接采用主网格终点');
      } else {
        const prev = state.target;
        state.target = t1;
        target1Value = t1;
        queueTargetAdjust(prev, t1, `主网格${primary === 'probe' ? '受影响' : '全局'} zc 推算所需`);
      }
      target1Set = true;
    }
    return false;
  };

  /** 评估当前 acceptedDeals 上的全局检查点与 probe 检查点；返回是否停止/是否已输出 sticky 行。 */
  const evaluateEvent = (): { stop: boolean; emitted: boolean } => {
    let emitted = false;
    const accepted = state.acc.acceptedDeals;
    const isFrozen = state.frozenAt != null;
    let gReached = false;
    let gKind: CoreStopKind | null = null;
    let gEndpoint = false;
    if (!isFrozen && !globalDone && globalIdx < globalCps.length && accepted >= globalCps[globalIdx]) {
      const cp = globalCps[globalIdx];
      globalIdx += 1;
      gReached = true;
      state.outcome = dealOutcome(state.acc, zc, nominalZ);
      pushHistory(state.outcome, deps.probeStatus?.() ?? null);
      gKind = coreStopKindForStats(state.acc, state.outcome);
      if (gKind === null && globalIdx >= globalCps.length) {
        globalDone = true;
        if (primary === 'global') gEndpoint = true;
      }
      // cp 记录用于日志/排查；实际判定只看 state.outcome 与 gKind。
      void cp;
    } else if (!isFrozen) {
      state.outcome = dealOutcome(state.acc, zc, nominalZ);
    } else if (state.frozenOutcome) {
      state.outcome = state.frozenOutcome;
    }

    let ticks: ProbeCheckpointResult[] = [];
    if (!isFrozen || state.frozenAt != null) {
      // 冻结后只判 probe；未冻结时也判 probe。
      if (probeStarted && !probeDone && deps.probePoll) {
        ticks = deps.probePoll();
      }
    }
    let stopTick: ProbeCheckpointResult | null = null;
    let endpointTick: ProbeCheckpointResult | null = null;
    for (const t of ticks) {
      const out = currentOutcome();
      state.outcome = out;
      pushHistory(out, t.status);
      if (t.stop) {
        if (t.stop.kind === 'affected-cap') endpointTick = t;
        else stopTick = t;
        break;
      }
    }

    const gToken = statusToken(state.outcome.significant, true);
    const probeNow = deps.probeStatus?.() ?? null;

    // 1. 全局显著/有害：同一事件全局优先。
    if (gReached && gKind !== null) {
      if (probeNow) emitPaired(lines, state, deps, probeNow, state.outcome, probeTokenOf(probeNow), gToken, takeTargetNote());
      else emitGlobal(lines, state, deps, state.outcome, gToken, takeTargetNote());
      state.stopTrigger = gKind === 'positive' ? 'global-positive' : 'global-harmful';
      state.stopReason = gKind === 'positive' ? 'significant' : 'harmful';
      return { stop: true, emitted: true };
    }
    // 2. probe 正向/有害停止。
    if (stopTick !== null) {
      emitPaired(
        lines, state, deps, stopTick.status, state.outcome,
        probeTokenOf(stopTick.status), gToken, takeTargetNote(),
      );
      state.probeStop = stopTick.stop;
      state.stopTrigger = triggerForProbeStop(stopTick.stop!.kind);
      state.stopReason = stopTick.stop!.kind === 'positive' ? 'significant' : 'harmful';
      return { stop: true, emitted: true };
    }
    // 3. 全局检查点行（非停止）。
    if (gReached) {
      if (probeNow) emitPaired(lines, state, deps, probeNow, state.outcome, probeTokenOf(probeNow), gToken, takeTargetNote());
      else emitGlobal(lines, state, deps, state.outcome, gToken, takeTargetNote());
      emitted = true;
    }
    // 4. probe 到达终点（ProbeClock 的 affected-cap）。
    if (endpointTick !== null) {
      state.probeStop = endpointTick.stop;
      if (primary === 'probe') {
        state.stopTrigger = 'probe-affected-cap';
        state.stopReason = 'inconclusive-endpoint';
        lines.sticky(
          `probe 受影响网格到达终点（${endpointTick.checkpoint} 副受影响），`
          + `主网格终点仍未显著：发牌 ${accepted} 副`,
        );
        return { stop: true, emitted: true };
      }
      probeDone = true;
    }
    // 5. 主网格为全局且到达终点。
    if (gEndpoint) {
      state.stopReason = 'inconclusive-endpoint';
      lines.sticky(
        `全局网格到达终点（${globalCps[globalCps.length - 1]} 副），仍未显著：发牌 ${accepted} 副`,
      );
      return { stop: true, emitted: true };
    }
    return { stop: false, emitted };
  };

  /** max-deals 处冻结（主网格为受影响）与 2×max-deals 追加上限；返回是否停止/是否已输出 sticky 行。 */
  const handleFreezeAndCap = (): { stop: boolean; emitted: boolean } => {
    const accepted = state.acc.acceptedDeals;
    if (
      state.frozenAt == null && primary === 'probe' && !probeDone
      && accepted >= args.maxDeals
    ) {
      const g = dealOutcome(state.acc, zc, nominalZ);
      state.frozenAt = args.maxDeals;
      state.frozenOutcome = g;
      state.outcome = g;
      state.target = args.maxDeals;
      target2Set = true;
      deps.onGlobalFreeze?.();
      lines.sticky(
        `全场景统计冻结于 ${args.maxDeals} 副；主网格为受影响且未到终点，`
        + `继续追加发牌（上限 ${args.maxDeals * 2} 副）${takeTargetNote()}`,
      );
      return { stop: false, emitted: true };
    }
    if (
      state.frozenAt != null && !probeDone
      && accepted >= args.maxDeals * 2
    ) {
      state.stopTrigger = 'probe-extra-cap';
      state.stopReason = 'inconclusive-extra-cap';
      lines.sticky(
        `达到额外发牌上限 ${args.maxDeals * 2} 副，主网格终点仍未到达：发牌 ${accepted} 副`,
      );
      return { stop: true, emitted: true };
    }
    return { stop: false, emitted: false };
  };

  /** 进度第二次调整：到达第一次目标仍未停时改为主网格终点。 */
  const maybeTarget2 = (): void => {
    if (!planned || !target1Set || target2Set || target1Value === null || plan === null) return;
    if (state.acc.acceptedDeals >= target1Value) {
      const end = plan.primaryEndpointTotal;
      const prev = state.target;
      if (end !== null && end !== prev) {
        state.target = end;
        queueTargetAdjust(prev, end, '主网格终点');
      }
      target2Set = true;
    }
  };

  /**
   * M 之后每个事件点（批次边界/检查点）：先判目标第二次调整与网格判定，
   * 若本事件未输出 sticky 行，且到达 step-deals 格点或进度目标刚更新，
   * 则输出一条 sticky 行（目标调整说明附在其尾部）。返回是否停止。
   */
  const afterPlannedEvent = (): boolean => {
    maybeTarget2();
    const ev = evaluateEvent();
    if (ev.stop) return true;
    const hf = handleFreezeAndCap();
    if (hf.stop) return true;
    const stepDue = state.acc.acceptedDeals >= nextRefStep;
    if (stepDue) advanceStep();
    const targetDue = pendingTargetNote !== '';
    if (!ev.emitted && !hf.emitted && (stepDue || targetDue)) {
      emitStepSticky(currentOutcome());
    }
    return false;
  };

  for (;;) {
    if (state.interrupted) break;
    if (!planned && state.acc.acceptedDeals >= args.minDeals) {
      planned = true;
      if (handleMin()) break;
      // M 处可能立即有计划检查点（min 边界补点 / A_pre），下一轮评估处理。
      if (afterPlannedEvent()) break;
      continue;
    }
    let aimTarget: number;
    if (!planned) {
      aimTarget = Math.min(nextRefStep, args.minDeals);
    } else {
      const nextG = !globalDone && globalIdx < globalCps.length ? globalCps[globalIdx] : Infinity;
      const freezeBoundary = (state.frozenAt == null && primary === 'probe' && !probeDone)
        ? args.maxDeals
        : Infinity;
      const capBoundary = state.frozenAt != null ? args.maxDeals * 2 : Infinity;
      // 进度目标不一定是 step-deals 的整数倍：把它也作为批次边界，
      // 到达时更新目标并输出带「目标调整」说明的 sticky 行。
      const targetBoundary = (target1Set && !target2Set && target1Value !== null)
        ? target1Value
        : Infinity;
      // step-deals 格点也作为批次边界，保证 sticky 行恰好落在整数倍处（同综合竞技场）。
      aimTarget = Math.min(nextG, nextRefStep, targetBoundary, freezeBoundary, capBoundary);
      if (aimTarget <= state.acc.acceptedDeals) {
        if (afterPlannedEvent()) break;
        continue;
      }
    }
    const aim = Math.min(ctx.nextChunk, aimTarget);
    await runOneBatch(args, state, deps, ctx, aim);

    // 进度行。
    if (state.acc.acceptedDeals >= nextProgress) {
      nextProgress = (Math.floor(state.acc.acceptedDeals / PROGRESS_DEALS) + 1) * PROGRESS_DEALS;
      printProgress();
    }
    // min-deals 之前：在 step 格点输出名义参考行（不判定）。
    if (!planned) {
      if (state.acc.acceptedDeals >= nextRefStep && state.acc.acceptedDeals < args.minDeals) {
        advanceStep();
        const out = dealOutcome(state.acc, zc, nominalZ);
        state.outcome = out;
        const probe = deps.probeStatus?.() ?? null;
        if (probe) emitPaired(lines, state, deps, probe, out, '参考（未判定）', '参考（未判定）');
        else emitGlobal(lines, state, deps, out, '参考（未判定）');
      }
      continue;
    }
    if (afterPlannedEvent()) break;
  }
}

/**
 * 样本阶梯主循环：普通模式跑 step 格点与旧 probe 网格；until-significant 走固定 16 点
 * 网格与双时钟。两条路径在 min-deals 之前都只输出参考行，不判定显著性。
 */
export async function runDealLadder(
  args: DealLadderArgs,
  state: DealLadderState,
  deps: DealLadderDeps,
): Promise<void> {
  const zc = args.zc ?? Z;
  const nominalZ = args.nominalZ ?? Z;
  if (args.untilSignificant) {
    await runUntilLadder(args, state, deps, zc, nominalZ);
    return;
  }
  await runStandardLadder(args, state, deps, zc, nominalZ);
}
