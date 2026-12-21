/**
 * Deal 竞技场的样本阶梯（主循环）。
 *
 * 与 CLI 分离：`deal-run.ts` 在模块加载时执行 `main()`，测试 import 它会直接跑 CLI；
 * 这里只放与进程/IO 无关的循环逻辑，批量跑牌、时钟、输出经 `deps` 注入。
 *
 * 统计单位 = 发牌。进度行每 `PROGRESS_DEALS` 副刷新一次；min-deals 之前只在总副数
 * step 格点输出参考行（不判定显著性）；到达 min-deals 后才开始全场景判定，并在这时
 * 惰性构造 probe 网格。之后两套网格独立判定：全场景只在总副数 step 格点判定，
 * probe 每跨过一个受影响检查点即判定，未触发停止时不输出，触发停止（含 affected-cap）
 * 时输出带 CI 的进度行并停止。max-deals 处全场景冻结（不再判定），
 * 若 probe 尚未停止则继续追加发牌并在每个 probe 格点输出，最多再发 max-deals 副。
 *
 * 目标（进度基准）是纯显示状态：最小样本边界先重估一次，之后每
 * `TARGET_RETARGET_CHECKS` 个显著性检查点重估一次；候选相对当前目标变化超过
 * ±33% 才采纳，目标被跑满时立即重估。最小样本边界同时是一次检查/停止点。
 */
import { mergeDealStats } from './deal-arena.js';
import type { DealStats } from './deal-arena.js';
import { requiredMatchesForSignificance, Z } from './significance.js';
import { coreStopKind, coreStopKindForStats, corePtsBucket, ptsSignificance } from './deal-criteria.js';
import type { PairedBucket } from './intervals.js';
import type { ProbeStop } from './probe-clock.js';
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
  /** 当前目标发牌数（达标未显著时被推算上调）。 */
  target: number;
  interrupted: boolean;
  /** 每个可停检查点的累计快照。 */
  history: DealCheckpointRecord[];
  /** 停止触发源（非自适应模式）；报告口径据此选择。 */
  stopTrigger?: StopTrigger | null;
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
  /**
   * probe 模式的目标推算（总发牌单位）；null/未提供 = 按总胜率推算。
   * 改牌子集显著所需样本换算回总发牌数，进度与 ETA 才对应实际早停点。
   */
  probeProjectTarget?(): { target: number; why: string } | null;
  /** min-deals 边界初始化 probe 网格；返回 inert=true 表示 s=0 立即停止。 */
  probeOnMinDeals?(): { inert: boolean } | null;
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

/** sticky 行里的显著性状态词（成对展示时不带「继续」后缀）。 */
function statusToken(significant: boolean, reachedMin: boolean): string {
  if (!significant) return '未显著';
  return reachedMin ? '★显著' : '★显著·样本未满';
}

function triggerForProbeStop(kind: ProbeStop['kind']): StopTrigger {
  return kind === 'positive' ? 'probe-positive'
    : kind === 'harmful' ? 'probe-harmful' : 'probe-affected-cap';
}

/**
 * 样本阶梯主循环：跑到最近的检查点 → 显著即停；未显著则在固定节奏上重估目标。
 *
 * 检查点 = stepDeals 的整数倍 ∪ 最小样本边界 ∪ 上限。最小样本之前只输出参考行，
 * 不判定显著性；之后全场景与 probe 两套网格独立判定。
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
  state.frozenAt = state.frozenAt ?? null;
  state.frozenOutcome = state.frozenOutcome ?? null;
  // 最小样本边界先重估一次，之后每 TARGET_RETARGET_CHECKS 个显著性检查点一次
  let retargeted = false;
  let checksSinceRetarget = 0;
  const probeEnabled = deps.probeStatus !== undefined || deps.probeOnMinDeals !== undefined
    || deps.probePoll !== undefined;
  // 有真正 probe 网格（min-deals 构造 / 受影响检查点轮询）才启用冻结与续跑。
  const probeGrid = deps.probeOnMinDeals !== undefined || deps.probePoll !== undefined;
  let probeInitialized = false;
  let probeActive = probeEnabled;
  let probeEverEvaluated = false;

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
    if (state.frozenAt != null) return;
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

  /** 成对 sticky 行（改牌/全局）。 */
  const emitPaired = (
    probe: ProbeStatus,
    globalOutcome: SequentialSignificance,
    probeToken: string,
    globalToken: string,
  ): void => {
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
      + ` | ${probeToken}/${globalToken}（改牌/全局）`,
    );
  };

  const probeTokenOf = (p: ProbeStatus): string =>
    p.affectedDeals > 0 ? statusToken(p.significant, true) : '—';

  /** probe 事件里打印一个检查点结果（不处理停止；停止由调用方按优先级处理）。 */
  const printProbeTick = (
    tick: ProbeCheckpointResult,
    globalOutcome: SequentialSignificance,
    globalToken: string,
  ): void => {
    probeEverEvaluated = true;
    emitPaired(tick.status, globalOutcome, probeTokenOf(tick.status), globalToken);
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
    // 自适应模式到 M 后上限改为 T′（到 M 前按 C），普通模式仍为 --max-deals；
    // 全场景冻结后只跑 probe，上限为 2 × max-deals。
    const minBoundary = !frozen && state.acc.acceptedDeals < minUnits ? minUnits : Infinity;
    const limit = adaptive
      ? (adaptive.flow.adaptiveTarget ?? adaptive.config.cap)
      : (frozen ? args.maxDeals * 2 : args.maxDeals);
    const stopAt = frozen ? limit : Math.min(nextSignificance, minBoundary, limit);
    let probeStoppedMidLoop = false;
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

      // probe 网格：批边界独立评估新跨过的受影响检查点（不在总副格点上等待）。
      // 若本批恰好到达 stopAt（总副格点 / min 边界 / 上限），推迟到主事件里与全局合并。
      if (
        !adaptive && probeActive && state.acc.acceptedDeals >= minUnits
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

    if (adaptive) {
      state.outcome = dealOutcome(state.acc, zc, nominalZ);
      const reachedMin = state.acc.acceptedDeals >= minUnits;
      const atSignificance = state.acc.acceptedDeals >= nextSignificance;
      const probe = deps.probeStatus?.() ?? null;
      const tested = shouldTestAdaptive(adaptive.flow, adaptive.config, state.acc.acceptedDeals);
      if (atSignificance) {
        nextSignificance = (Math.floor(state.acc.acceptedDeals / args.stepDeals) + 1) * args.stepDeals;
      }
      if (!tested) continue;
      recordAdaptive(adaptive.flow, adaptive.config, state.acc.acceptedDeals, {
        winsA: state.acc.dealOutcome.a,
        winsB: state.acc.dealOutcome.b,
        draws: state.acc.dealOutcome.draw,
        significant: state.outcome.significant,
        leader: state.outcome.leader,
        pHat: state.outcome.pHat,
      });
      state.target = adaptive.flow.target;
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
      const elapsedMs = deps.elapsedMs();
      const eta = formatDuration(estimateRemaining(elapsedMs, state.acc.acceptedDeals, state.target));
      const abortNote = state.acc.abortedHands > 0
        ? `（已中止 ${state.acc.abortedHands} 小局）`
        : '';
      const base = `发牌 ${state.acc.acceptedDeals} 副${abortNote}`;
      const tail = ` | 进度 ${((state.acc.acceptedDeals / state.target) * 100).toFixed(1)}%`
        + ` | 已用 ${formatDuration(elapsedMs)} | 预计剩余 ${eta} | 目标 ${state.target} 副`;
      const adaptiveNote = adaptive.flow.note ? ` | ${adaptive.flow.note}` : '';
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
        const status = state.outcome.significant ? '★ 显著' : '未显著';
        lines.sticky(
          `${base}${tail} | leader=${state.outcome.leader ?? '—'} p̂=${state.outcome.pHat.toFixed(4)} `
          + `| 99% CI 下界=${state.outcome.ciLower.toFixed(4)} | ${status}${adaptiveNote}`,
        );
      }
      if (adaptive.flow.stopReason !== null) break;
      continue;
    }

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

    // min-deals 之前：只在总副数 step 格点输出参考行，不判定显著性、不入停止逻辑。
    if (!reachedMin) {
      if (atSignificance) {
        const probe = deps.probeStatus?.() ?? null;
        if (probe) {
          emitPaired(probe, state.outcome, '参考（未判定）', '参考（未判定）');
        } else {
          const elapsedMs = deps.elapsedMs();
          const eta = formatDuration(estimateRemaining(elapsedMs, state.acc.acceptedDeals, state.target));
          const abortNote = state.acc.abortedHands > 0
            ? `（已中止 ${state.acc.abortedHands} 小局）`
            : '';
          const base = `发牌 ${state.acc.acceptedDeals} 副${abortNote}`;
          const tail = ` | 进度 ${((state.acc.acceptedDeals / state.target) * 100).toFixed(1)}%`
            + ` | 已用 ${formatDuration(elapsedMs)} | 预计剩余 ${eta} | 目标 ${state.target} 副`;
          lines.sticky(
            `${base}${tail} | leader=${state.outcome.leader ?? '—'} p̂=${state.outcome.pHat.toFixed(4)} `
            + '| 99% CI 下界=' + state.outcome.ciLower.toFixed(4) + ' | 参考（未判定）',
          );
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
      // 未触发停止的 probe 格点静默；本事件照常输出全局判定行。
      // 触发停止（含 affected-cap）的检查点先输出带 CI 的进度行，再停。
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
      emitPaired(probe, state.outcome, probeToken, globalToken);
    } else {
      const elapsedMs = deps.elapsedMs();
      const eta = formatDuration(estimateRemaining(elapsedMs, state.acc.acceptedDeals, state.target));
      const abortNote = state.acc.abortedHands > 0
        ? `（已中止 ${state.acc.abortedHands} 小局）`
        : '';
      const base = `发牌 ${state.acc.acceptedDeals} 副${abortNote}`;
      const tail = ` | 进度 ${((state.acc.acceptedDeals / state.target) * 100).toFixed(1)}%`
        + ` | 已用 ${formatDuration(elapsedMs)} | 预计剩余 ${eta} | 目标 ${state.target} 副`;
      const status = state.outcome.significant ? '★ 显著' : '未显著，继续';
      lines.sticky(
        `${base}${tail} | leader=${state.outcome.leader ?? '—'} p̂=${state.outcome.pHat.toFixed(4)} `
        + `| 99% CI 下界=${state.outcome.ciLower.toFixed(4)} | ${status}`,
      );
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
      state.target = args.maxDeals * 2;
      lines.sticky(
        `全场景统计冻结于 ${args.maxDeals} 副；probe 尚未停止，继续追加发牌（上限 ${args.maxDeals * 2} 副）`,
      );
      continue main;
    }

    if (!state.outcome.significant) {
      if (atSignificance) checksSinceRetarget += 1;
      maybeRetarget();
    }
  }
}
