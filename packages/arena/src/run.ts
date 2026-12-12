/**
 * 策略竞技场 CLI.
 *
 * 用法:
 *   npm run arena -w packages/arena -- --pairs 5000 --seed 42 --workers 4
 *   npm run arena -w packages/arena -- --benchmark 200
 *
 * 流程：至少跑 --pairs 对决（=2×pairs 场对局），随后每追加 --step-matches
 * 场检查一次 99% 显著性；显著即停，否则继续直到 --max-matches 上限（无法判定）。
 */
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import { runPairs } from './run-pairs.js';
import { defaultWorkerCount, splitPairs } from './workers.js';
import { strategyByName } from './strategies.js';
import { ChildPool } from './child-pool.js';
import type { WorkerResult } from './child-pool.js';
import { createStats, mergeStats, fromJSON, toJSON, handWinRate } from './stats.js';
import type { StrategyStats } from './stats.js';
import { requiredMatchesForSignificance, Z } from './significance.js';
import { generalArenaCheckpoints, sequentialSignificance, stoppingPlan } from './sequential.js';
import type { SequentialSignificance, SequentialPlan } from './sequential.js';
import { adaptiveCap, generalCheckpointGranularity } from './adaptive-cap.js';
import type { AdaptiveCapResult } from './adaptive-cap.js';
import {
  adaptiveVerdict, checkpointSummary, createAdaptiveFlow, recordAdaptive,
  shouldTestAdaptive,
} from './until-significant.js';
import type {
  AdaptiveFlowConfig, AdaptiveFlowState, AdaptiveStopReason,
} from './until-significant.js';
import { reviseTarget, TARGET_RETARGET_CHECKS } from './target.js';
import { formatDuration, estimateRemaining, buildCheckpointDoc, ProgressLines } from './progress.js';
import { upgradeLinesForMatch, formatUpgrade } from './upgrade-log.js';
import type { UpgradeLine } from './upgrade-log.js';
import { levelLabel } from './level-label.js';
import { renderTable, perLevelSpecs, rowsFrom, ratioText } from './report.js';
import type { MetricSpec, TableRow } from './report.js';
import { playMatch } from './match.js';
import { normalizeSeed, randomSeed } from './rng.js';
import type { MatchResult } from './types.js';

const ARENA_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ARENA_ROOT, 'results');

/** 非 TTY（重定向到文件/管道）时进度行逐行打印、表格不染色。 */
const STDOUT_TTY = process.stdout.isTTY === true;

const lines = new ProgressLines(STDOUT_TTY, {
  write: (s): void => { process.stdout.write(s); },
  log: (s): void => { console.log(s); },
});

/** 每个可停检查点的累计快照（JSON meta.significance.history）。 */
interface ArenaCheckpointRecord {
  n: number;
  /** A 的得分：wins + 0.5×draws。 */
  scoreA: number;
  leader: 'A' | 'B' | null;
  pHat: number;
  ciLower: number;
  significant: boolean;
  decisionLower: number;
}

interface Args {
  pairs: number;        // 初始对决数（最小样本）
  maxMatches: number;   // 对局上限
  stepMatches: number;  // 每次追加的对局数
  /** 64 位 base seed 的规范形式（0x + 16 位十六进制）。 */
  seed: string;
  workers: number;
  benchmark: number;    // 0 = 关闭
  detailPair: number | null; // 非空时只输出该对决的升级记录后退出
  strategyA: string;
  strategyB: string;
  out: string | null;   // null = 默认路径; '' = 不导出
  /** 自适应 until-significant：pilot → M 复估 → 到 T'/C 停。 */
  untilSignificant: boolean;
  /** 自适应模式的最小可检出效应 δ（p_min = 0.5 + δ）。 */
  minEffect: number;
  /** 正式跑跳过跟牌验牌（只跳过 validateFollow）；benchmark/detail-pair 不允许。 */
  skipFollowVerify: boolean;
}

function printUsage(): void {
  console.log(`用法: npm run arena -w packages/arena -- [选项]
  --pairs N          最小样本（=2N 场对局，自适应模式下即 M），默认 5000
  --until-significant 自适应：pilot 后按 p_min 复估；p̂<p_min 即停，
                     否则上限 = min(2×required, C)；C 由 --min-effect 反解
                     （不能与 --max-matches 同用）
  --min-effect D     自适应模式的最小可检出效应 δ，默认 0.002（p_min=0.502）
  --max-matches N    对局上限，默认 100000（须 ≥ 2×pairs；自适应模式禁用）
  --step-matches N   显著性检查与检查点的间隔场数，默认 1000
  --seed SEED        64 位随机种子（十进制或 0x 十六进制），默认随机
  --workers W        worker 进程数，默认 min(8, 物理核数)（1 = 进程内）
  --benchmark N      跑 N 场对局测速后退出
  --detail-pair N    输出第 N 个对决的镜像两场升级记录后退出
  --skip-follow-verify 正式跑跳过跟牌验牌（只跳过 validateFollow；领出/甩牌照常验）；
                     仅供提速样本，不能与 --benchmark / --detail-pair 同用
  --strategy-a NAME  策略 A，默认 ai-latest
  --strategy-b NAME  策略 B，默认 ai-1128
  --out PATH         JSON 导出路径，默认 results/arena-<时间>.json
  --no-json          不导出 JSON
  -h, --help         显示帮助

进度: 每 100 场原地刷新一行（含预估剩余时间，覆盖上一行）；每 stepMatches 场
      （默认 1000）输出显著性结果（leader/p̂/99% CI）——该行保留在屏幕上直到
      下一处显著性结果刷新，并写入 results/checkpoint.json；
      达到最小样本（默认 10000 场）且显著即停止；Ctrl+C 保存部分结果后优雅退出。
显著性: 停止与 verdict 用按 K 校准的序贯常数边界 zc（双侧整体 1%，每方向 0.5%）；
        K 由 --pairs/--step-matches/--max-matches 决定，开跑前定好；p̂ 与
        99% CI 为名义展示值。
自适应: --until-significant 先跑 pilot 判一次，未显著时按 p̂ 决定是否启用
        pilot→M 之间的检查；到 M 仍未显著且 p̂ < p_min 即停（无法分辨），
        否则跑到 T' = min(2×required, C)（C 由 --min-effect 反解）；跳过检查
        不改变 zc。自适应模式关闭下面的目标重估。
目标（普通模式）: 最小样本后第一次检查先重估，之后每 5 个检查点重估一次；
        推算所需相对当前目标变化超过 33% 才更新（目标始终是 stepMatches 的
        整数倍），目标跑满时立即重估。`);
}

function parseArgs(argv: string[]): Args {
  const args: Args = {
    pairs: 5000,
    maxMatches: 100000,
    stepMatches: 1000,
    seed: randomSeed(),
    workers: defaultWorkerCount(),
    benchmark: 0,
    detailPair: null,
    strategyA: 'ai-latest',
    strategyB: 'ai-1128',
    out: null,
    untilSignificant: false,
    minEffect: 0.002,
    skipFollowVerify: false,
  };
  let maxMatchesGiven = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const val = (): string => {
      const v = argv[i + 1];
      if (v === undefined) throw new Error(`${a} 需要参数值`);
      i += 1;
      return v;
    };
    switch (a) {
      case '--pairs': args.pairs = parseInt(val(), 10); break;
      case '--until-significant': args.untilSignificant = true; break;
      case '--min-effect': args.minEffect = parseFloat(val()); break;
      case '--max-matches':
        args.maxMatches = parseInt(val(), 10);
        maxMatchesGiven = true;
        break;
      case '--step-matches': args.stepMatches = parseInt(val(), 10); break;
      case '--seed': args.seed = normalizeSeed(val()); break;
      case '--workers': args.workers = parseInt(val(), 10); break;
      case '--benchmark': args.benchmark = parseInt(val(), 10); break;
      case '--detail-pair': args.detailPair = parseInt(val(), 10); break;
      case '--skip-follow-verify': args.skipFollowVerify = true; break;
      case '--strategy-a': args.strategyA = val(); break;
      case '--strategy-b': args.strategyB = val(); break;
      case '--out': args.out = val(); break;
      case '--no-json': args.out = ''; break;
      case '-h':
      case '--help':
        printUsage();
        process.exit(0);
        break;
      default:
        throw new Error(`未知参数: ${a}`);
    }
  }
  if (args.pairs < 1) throw new Error('--pairs 必须 ≥ 1');
  if (!(args.minEffect > 0 && args.minEffect < 0.5)) {
    throw new Error('--min-effect δ 必须在 (0, 0.5)');
  }
  if (args.untilSignificant) {
    if (maxMatchesGiven) {
      throw new Error('自适应模式的 C 由 --min-effect 反解，不能再给 --max-matches；'
        + '需要固定上限请去掉 --until-significant');
    }
  } else if (args.maxMatches < 2 * args.pairs) {
    throw new Error(`--max-matches (${args.maxMatches}) 必须 ≥ 2×pairs (${2 * args.pairs})`);
  }
  if (args.workers < 1) throw new Error('--workers 必须 ≥ 1');
  if (args.stepMatches < 2) throw new Error('--step-matches 必须 ≥ 2（镜像对决按对计数）');
  if (args.skipFollowVerify && args.benchmark > 0) {
    throw new Error('--skip-follow-verify 不能与 --benchmark 同用：基准测量保留验牌');
  }
  if (args.skipFollowVerify && args.detailPair !== null) {
    throw new Error('--skip-follow-verify 不能与 --detail-pair 同用：升级记录保留验牌');
  }
  return args;
}

// ---- child-process pool ----
// worker 池见 child-pool.ts：独立成模块，测试 import 它不会触发本文件的 main()。

// ---- reporting ----

function printUpgradeTable(
  m1: MatchResult, m2: MatchResult,
  nameA: string, nameB: string, seed: string, pairIndex: number,
): void {
  const l1 = upgradeLinesForMatch(m1.events, 0); // 对局1: A 坐 0/2 号位
  const l2 = upgradeLinesForMatch(m2.events, 1); // 对局2: A 坐 1/3 号位
  const maxHands = Math.max(l1.length, l2.length);
  const fmt = (l: UpgradeLine | undefined): string => l
    ? `${l.banker}   ${levelLabel(l.levelA).padStart(2)}  ${levelLabel(l.levelB).padStart(2)}  ${String(l.finalPts).padStart(3)}  ${formatUpgrade(l)}`
    : '—';
  console.log(`\n对决 ${pairIndex}（seed=${seed}）| A=${nameA}  B=${nameB}（同一副牌的两场镜像）`);
  console.log('手 | 对局1: 庄家 A级 B级 得分 升级            | 对局2: 庄家 A级 B级 得分 升级');
  for (let i = 0; i < maxHands; i++) {
    console.log(`${String(i).padStart(2)} | ${fmt(l1[i])} | ${fmt(l2[i])}`);
  }
  console.log(`中止小局: 对局1=${m1.abortedHands}（已结算 ${m1.settledHands}）  对局2=${m2.abortedHands}（已结算 ${m2.settledHands}）`);
}

/**
 * A/B 对比表的数据行。方向约定（用户确认）：
 * - high：胜率（两种口径）、各类胜率、保底/抠底成功、抠底平均加分、平均每局赢得张数
 * - low：台上平均失分、胜出时对方平均等级（赢得越早、对手等级越低，说明越早拿下）
 * - neutral：当庄频率、扣底平均分数、扣绝一门频率、抠底频率、领出类、各局均量
 */
function comparisonRows(accA: StrategyStats, accB: StrategyStats): TableRow[] {
  const hands = accA.handsPlayed;
  const winRate = (s: StrategyStats): { n: number; d: number } =>
    ({ n: s.matches.won + 0.5 * s.matches.drawn, d: s.matches.played });
  const specs: MetricSpec[] = [
    ['胜率（整场口径）', winRate(accA), winRate(accB), 'high'],
    ['胜率（小局口径）', handWinRate(accA), handWinRate(accB), 'high'],
    ['胜出时对方平均等级', accA.matches.oppLevel, accB.matches.oppLevel, 'low'],
    ['当庄频率', { n: accA.banker.hands, d: hands }, { n: accB.banker.hands, d: hands }, 'neutral'],
    ['台上胜率', { n: accA.banker.wins, d: accA.banker.hands }, { n: accB.banker.wins, d: accB.banker.hands }, 'high'],
    ...perLevelSpecs('台上', accA.banker.perLevel, accB.banker.perLevel),
    ['台上打有主胜率', accA.banker.trumpHands, accB.banker.trumpHands, 'high'],
    ['台上打NT胜率', accA.banker.ntHands, accB.banker.ntHands, 'high'],
    ['台上平均失分', accA.banker.avgLoss, accB.banker.avgLoss, 'low'],
    ['台上扣底平均分数', accA.banker.avgBottomPts, accB.banker.avgBottomPts, 'neutral'],
    ['台上扣绝一门频率', accA.banker.killSuitFreq, accB.banker.killSuitFreq, 'neutral'],
    ['庄家保底频率', accA.banker.keepBottom, accB.banker.keepBottom, 'high'],
    ['台下胜率', { n: accA.attacker.wins, d: accA.attacker.hands }, { n: accB.attacker.wins, d: accB.attacker.hands }, 'high'],
    ...perLevelSpecs('台下', accA.attacker.perLevel, accB.attacker.perLevel),
    ['台下打有主胜率', accA.attacker.trumpHands, accB.attacker.trumpHands, 'high'],
    ['台下打NT胜率', accA.attacker.ntHands, accB.attacker.ntHands, 'high'],
    ['抠底频率', accA.attacker.kouDiFreq, accB.attacker.kouDiFreq, 'neutral'],
    ['抠底成功频率', accA.attacker.kouDiSuccess, accB.attacker.kouDiSuccess, 'high'],
    ['闲家抠底平均加分', accA.attacker.avgKouDi, accB.attacker.avgKouDi, 'high'],
    ['每墩胜率', accA.tricks.won, accB.tricks.won, 'high'],
    // leads 的 d 存的是总墩数，本指标分母是小局数
    ['每局平均领出次数', { n: accA.tricks.leads.n, d: hands }, { n: accB.tricks.leads.n, d: hands }, 'neutral'],
    ['每局平均每墩领出张数', accA.tricks.leadCards, accB.tricks.leadCards, 'neutral'],
    ['平均每局赢得张数', accA.tricks.cardsWon, accB.tricks.cardsWon, 'high'],
  ];
  return rowsFrom(specs);
}

function printReport(
  nameA: string, nameB: string, seed: string, matches: number, pairs: number,
  elapsedMs: number, outcome: SequentialSignificance | null, verdict: string,
  accA: StrategyStats, accB: StrategyStats,
): void {
  const globalHands = accA.handsPlayed;
  const globalTricks = accA.tricks.won.d;
  lines.endLine(); // 先与原地进度行断开
  console.log('\n' + '='.repeat(64));
  console.log('策略竞技场报告');
  console.log('='.repeat(64));
  console.log(`A: ${nameA}    B: ${nameB}    seed=${seed}`);
  console.log(`对局数: ${matches} 场（${pairs} 对决）  耗时 ${(elapsedMs / 1000).toFixed(0)}s`);
  console.log(`结论: ${verdict}`);
  if (outcome && outcome.n > 0) {
    console.log(`  leader=${outcome.leader}  p̂=${outcome.pHat.toFixed(4)}  99% CI 下界=${outcome.ciLower.toFixed(4)}  (n=${outcome.n})`);
    console.log(`  序贯判定: zc=${outcome.zc.toFixed(3)}  decisionLower=${outcome.decisionLower.toFixed(4)}  ${outcome.significant ? '显著' : '未显著'}`);
  }
  console.log('\n全局指标（双方共享）:');
  console.log(`  平均小局数/场: ${ratioText({ n: globalHands, d: matches })}`);
  console.log(`  每局平均墩数: ${ratioText({ n: globalTricks, d: globalHands })}`);
  console.log(`  平局(封顶)场次: ${accA.matches.drawn}   中止小局: ${accA.abortedHands}（已结算 ${accA.settledHands}，A 致因 ${accA.abortCaused} / B 致因 ${accB.abortCaused}）`);

  console.log('\n对比表（绿 = 该侧更优；相等都标绿；中性指标不染色）:');
  for (const line of renderTable(
    ['指标', `策略A（${nameA}）`, `策略B（${nameB}）`],
    comparisonRows(accA, accB),
    STDOUT_TTY,
  )) {
    console.log(line);
  }
  console.log('='.repeat(64));
}

// ---- main ----

async function runBenchmark(args: Args, stratA: ReturnType<typeof strategyByName>, stratB: ReturnType<typeof strategyByName>): Promise<void> {
  const pairs = Math.max(1, Math.ceil(args.benchmark / 2));
  const matches = pairs * 2;
  const t0 = Date.now();
  let accA = createStats();
  let pool: ChildPool | null = null;
  try {
    if (args.workers > 1) {
      pool = await ChildPool.create(
        args.workers, 'child-run.ts',
        [String(args.seed), args.strategyA, args.strategyB, '1'],
        { describeTask: t => `对决 ${t.pairStart}..${t.pairStart + t.pairCount - 1}` },
      );
      const results = await Promise.all(
        splitPairs(pairs, args.workers).map(c => pool!.submit({ pairStart: c.pairStart, pairCount: c.pairCount })),
      );
      for (const r of results) accA = mergeStats(accA, fromJSON(r.statsA));
    } else {
      accA = runPairs(args.seed, 0, pairs, stratA, stratB).statsA;
    }
  } finally {
    pool?.close();
  }
  const ms = Date.now() - t0;
  const hands = accA.handsPlayed;
  console.log(
    `基准: ${matches} 场对局 / ${hands} 小局, ${ms}ms → ` +
    `${(ms / matches).toFixed(1)} ms/场, ${(hands / matches).toFixed(1)} 小局/场, ` +
    `${(ms / Math.max(1, hands)).toFixed(2)} ms/小局 | workers=${args.workers}`,
  );
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const stratA = strategyByName(args.strategyA);
  const stratB = strategyByName(args.strategyB);

  if (args.benchmark > 0) {
    await runBenchmark(args, stratA, stratB);
    return;
  }

  if (args.skipFollowVerify) {
    console.log('⚠️ 跟牌验牌已关闭（只跳过 validateFollow）；结果仅供提速样本，不应作为全验牌口径的证据。');
  }

  if (args.detailPair !== null) {
    const m1 = playMatch({ seed: args.seed, pairIndex: args.detailPair, strategies: [stratA, stratB], captureEvents: true });
    const m2 = playMatch({ seed: args.seed, pairIndex: args.detailPair, strategies: [stratB, stratA], captureEvents: true });
    printUpgradeTable(m1, m2, args.strategyA, args.strategyB, args.seed, args.detailPair);
    return;
  }

  const PROGRESS_MATCHES = 100;
  const CHECKPOINT_MATCHES = args.stepMatches;
  const pMin = 0.5 + args.minEffect;
  let adaptiveCapResult: AdaptiveCapResult | null = null;
  let adaptiveFlowConfig: AdaptiveFlowConfig | null = null;
  let adaptiveFlow: AdaptiveFlowState | null = null;
  let plan: SequentialPlan;
  let maxMatches: number;
  let minMatches: number;
  let targetMatches: number;

  if (args.untilSignificant) {
    // 最小样本 M = 第一个 ≥ 2×pairs 的可能检查点（step 与 100 场批次的公共栅格）。
    const g = generalCheckpointGranularity(CHECKPOINT_MATCHES, PROGRESS_MATCHES);
    minMatches = Math.ceil((2 * args.pairs) / g) * g;
    adaptiveCapResult = adaptiveCap({
      arena: 'general',
      minUnits: minMatches,
      step: CHECKPOINT_MATCHES,
      alphaOneSided: 0.005,
      pMin,
      nominalZ: Z,
    });
    maxMatches = adaptiveCapResult.cap;
    plan = {
      method: 'sequential-constant-boundary',
      alphaOneSided: 0.005,
      sides: 2,
      nominalZ: Z,
      zc: adaptiveCapResult.zc,
      looks: adaptiveCapResult.looks,
      checkpoints: adaptiveCapResult.checkpoints,
      approximate: adaptiveCapResult.approximate,
    };
    adaptiveFlowConfig = {
      pilotN: adaptiveCapResult.pilotN,
      minUnits: minMatches,
      cap: maxMatches,
      pMin,
      zc: adaptiveCapResult.zc,
      step: CHECKPOINT_MATCHES,
      nextCheckpoint: (x): number | null => {
        if (x > maxMatches) return null;
        return Math.min(Math.max(minMatches, Math.ceil(x / g) * g), maxMatches);
      },
    };
    adaptiveFlow = createAdaptiveFlow(adaptiveFlowConfig);
    targetMatches = minMatches;
    console.log(
      `自适应 until-significant: δ=${args.minEffect} (p_min=${pMin.toFixed(3)}); `
      + `反解上限 C=${maxMatches} 场 (K=${plan.looks}, zc=${plan.zc.toFixed(3)}); `
      + `最小样本 M=${minMatches} 场, pilot n=${adaptiveFlowConfig.pilotN} 场; 跳过的检查不改变 zc`,
    );
    if (adaptiveCapResult.approximate) {
      console.log('⚠️ K > 2048：zc 与 C 走抽样近似路径（JSON 标 capApproximate）');
    }
  } else {
    minMatches = 2 * args.pairs;
    maxMatches = args.maxMatches;
    plan = stoppingPlan(
      generalArenaCheckpoints(minMatches, CHECKPOINT_MATCHES, maxMatches, PROGRESS_MATCHES),
      0.005,
      Z,
      2,
    );
    targetMatches = minMatches;
    console.log(
      `显著性: 序贯常数边界 zc=${plan.zc.toFixed(3)}（K=${plan.looks} 次可停检查；`
      + `双侧整体 ${(plan.sides * plan.alphaOneSided * 100).toFixed(1)}%，`
      + `每方向 ${(plan.alphaOneSided * 100).toFixed(1)}%）；p̂/双侧 99% CI 为名义展示值`,
    );
  }
  const flow = adaptiveFlow;
  const flowConfig = adaptiveFlowConfig;
  const capInfo = adaptiveCapResult;

  const t0 = Date.now();
  const startedAt = new Date().toISOString();
  const maxPairs = Math.floor(maxMatches / 2);
  // 三档粒度（用户约定）：
  // - 进度条每 100 场更新一次（含预估剩余时间）
  // - 每 stepMatches 场（默认 1000）输出显著性结果（leader/p̂/99% CI）并写入检查点
  // - 普通模式：达到最小样本（2×pairs，默认 10000 场）且显著时才停止；此后未
  //   显著时按当前胜率推算目标（每 5 个检查点重估，±33% 死区）。自适应模式：
  //   pilot → M 复估 → 到 T'/C 停，关闭目标重估。
  let retargeted = false;
  let checksSinceRetarget = 0;
  let accA = createStats();
  let accB = createStats();
  let pairsDone = 0;
  let outcome: SequentialSignificance | null = null;
  let verdict = '无法判定（达到上限仍未显著）';
  let interrupted = false;
  const history: ArenaCheckpointRecord[] = [];

  let pool: ChildPool | null = null;

  /** 显著性元数据：自适应模式带 C/K/zc/pilot/futility/T'，普通模式保持原样。 */
  const significanceMeta = (withCheckpoints: boolean): Record<string, unknown> => {
    if (flow && capInfo) {
      return {
        method: plan.method,
        mode: 'adaptive-until-significant',
        alphaOneSided: plan.alphaOneSided,
        sides: plan.sides,
        nominalZ: plan.nominalZ,
        minEffect: args.minEffect,
        pMin,
        cap: maxMatches,
        capIterations: capInfo.iterations,
        capConverged: capInfo.converged,
        capApproximate: capInfo.approximate,
        looks: plan.looks,
        zc: plan.zc,
        possibleCheckpoints: checkpointSummary(
          plan.checkpoints,
          generalCheckpointGranularity(CHECKPOINT_MATCHES, PROGRESS_MATCHES),
        ),
        pilot: flow.pilot,
        futility: { rate: pMin, triggered: flow.futilityTriggered },
        adaptiveTarget: flow.adaptiveTarget,
        approximate: plan.approximate,
      };
    }
    return {
      method: plan.method,
      alphaOneSided: plan.alphaOneSided,
      sides: plan.sides,
      nominalZ: plan.nominalZ,
      looks: plan.looks,
      zc: plan.zc,
      approximate: plan.approximate,
      ...(withCheckpoints ? { checkpoints: plan.checkpoints } : {}),
    };
  };

  const writeCheckpoint = (): void => {
    const doc = buildCheckpointDoc(
      {
        seed: args.seed,
        strategyA: args.strategyA,
        strategyB: args.strategyB,
        minMatches,
        untilSignificant: args.untilSignificant,
        maxMatches,
        stepMatches: args.stepMatches,
        followVerify: !args.skipFollowVerify,
        startedAt,
        significance: significanceMeta(false),
        ...(flow ? {
          adaptive: {
            phase: flow.phase,
            pilotEnabled: flow.pilotEnabled,
            target: flow.target,
            adaptiveTarget: flow.adaptiveTarget,
            tested: flow.tested,
            stopReason: flow.stopReason,
          },
        } : {}),
      },
      pairsDone,
      toJSON(accA) as Record<string, unknown>,
      toJSON(accB) as Record<string, unknown>,
      new Date().toISOString(),
    );
    fs.mkdirSync(OUT_DIR, { recursive: true });
    fs.writeFileSync(path.join(OUT_DIR, 'checkpoint.json'), JSON.stringify(doc, null, 2), 'utf-8');
  };

  const writeJsonReport = (partial: boolean): void => {
    if (args.out === '') return;
    const outPath = args.out ?? path.join(OUT_DIR, `arena-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    const doc = {
      meta: {
        seed: args.seed,
        strategyA: args.strategyA,
        strategyB: args.strategyB,
        minMatches,
        untilSignificant: args.untilSignificant,
        maxMatches,
        stepMatches: args.stepMatches,
        followVerify: !args.skipFollowVerify,
        createdAt: startedAt,
        partial,
        significance: { ...significanceMeta(true), history },
      },
      outcome: outcome
        ? {
            verdict,
            significant: outcome.significant,
            leader: outcome.leader,
            n: outcome.n,
            pHat: outcome.pHat,
            ciLower: outcome.ciLower,
            z: Z,
            decisionZ: outcome.zc,
            decisionLower: outcome.decisionLower,
            looks: plan.looks,
            nominalZ: plan.nominalZ,
            pairsEvaluated: pairsDone,
            ...(flow ? {
              stopReason: interrupted ? 'sigint' : flow.stopReason,
              cap: maxMatches,
              pMin,
              adaptiveTarget: flow.adaptiveTarget,
              looksTested: flow.tested,
              testedAt: flow.testedAt,
            } : {}),
          }
        : null,
      global: {
        handsPerMatch: { n: accA.handsPlayed, d: pairsDone * 2 },
        tricksPerHand: { n: accA.tricks.won.d, d: accA.handsPlayed },
        draws: accA.matches.drawn,
        cappedMatches: accA.matches.drawn,
        abortedHands: accA.abortedHands,
        settledHands: accA.settledHands,
        abortCausedA: accA.abortCaused,
        abortCausedB: accB.abortCaused,
      },
      strategies: {
        A: { name: args.strategyA, ...toJSON(accA) },
        B: { name: args.strategyB, ...toJSON(accB) },
      },
    };
    fs.writeFileSync(outPath, JSON.stringify(doc, null, 2), 'utf-8');
    console.log(`\n📄 JSON 已导出: ${outPath}`);
  };

  // SIGINT 优雅退出：先写检查点 + 部分报告，再退出，不丢数据
  const onInterrupt = (): void => {
    if (interrupted) return;
    interrupted = true;
    lines.endLine();
    console.log('⏹ 收到中断信号，保存部分结果…');
    outcome = sequentialSignificance(
      accA.matches.won, accB.matches.won, accA.matches.drawn, accA.matches.played, plan.zc, Z,
    );
    verdict = '已中止（SIGINT，部分结果）';
    writeCheckpoint();
    writeJsonReport(true);
    printReport(args.strategyA, args.strategyB, args.seed, pairsDone * 2, pairsDone, Date.now() - t0, outcome, verdict, accA, accB);
    ChildPool.killAll();
    process.exit(130);
  };
  process.on('SIGINT', onInterrupt);

  const followVerify = !args.skipFollowVerify;
  pool = args.workers > 1
    ? await ChildPool.create(
        args.workers, 'child-run.ts',
        [String(args.seed), args.strategyA, args.strategyB, followVerify ? '1' : '0'],
        { describeTask: t => `对决 ${t.pairStart}..${t.pairStart + t.pairCount - 1}` },
      )
    : null;

  while (pairsDone < maxPairs && !interrupted) {
    const batch = Math.min(PROGRESS_MATCHES / 2, maxPairs - pairsDone);
    const W = args.workers;
    const chunkLen = Math.ceil(batch / W);
    const tasks: Promise<WorkerResult>[] = [];
    for (let i = 0; i < W; i++) {
      const start = pairsDone + i * chunkLen;
      const count = Math.min(chunkLen, batch - i * chunkLen);
      if (count <= 0) break;
      if (pool) {
        tasks.push(pool.submit({ pairStart: start, pairCount: count }));
      } else {
        const { statsA, statsB } = runPairs(args.seed, start, count, stratA, stratB, followVerify);
        tasks.push(Promise.resolve({ id: 0, statsA: toJSON(statsA) as Record<string, any>, statsB: toJSON(statsB) as Record<string, any> }));
      }
    }
    const results = await Promise.all(tasks);
    for (const r of results) {
      accA = mergeStats(accA, fromJSON(r.statsA));
      accB = mergeStats(accB, fromJSON(r.statsB));
    }
    pairsDone += batch;
    const matches = pairsDone * 2;
    const elapsedMs = Date.now() - t0;
    const eta = formatDuration(estimateRemaining(elapsedMs, matches, targetMatches));

    const atCheckpoint = matches % CHECKPOINT_MATCHES === 0 || pairsDone >= maxPairs;
    const printProgress = (): void => {
      // 普通进度行（每 100 场）：原地覆盖上一行，进度/ETA 以 targetMatches 计算
      lines.progress(
        `已完赛 ${matches} 场（${pairsDone} 对决）| 进度 ${((matches / targetMatches) * 100).toFixed(1)}% ` +
        `| 已用 ${formatDuration(elapsedMs)} | 预计剩余 ${eta} | 目标 ${targetMatches} 场`,
      );
    };
    if (!atCheckpoint) {
      printProgress();
      continue;
    }
    // 自适应模式下被跳过的检查点（pilot 判 required > M）：只推进样本，不判不停。
    if (flow && flowConfig && !shouldTestAdaptive(flow, flowConfig, matches)) {
      printProgress();
      continue;
    }

    // 每 stepMatches 场（默认 1000）或运行结束：输出显著性结果 + 写入检查点
    outcome = sequentialSignificance(
      accA.matches.won, accB.matches.won, accA.matches.drawn, accA.matches.played, plan.zc, Z,
    );
    const leader = outcome.leader ?? '—';
    const reachedMin = matches >= minMatches;
    let status: string;
    if (flow) {
      status = outcome.significant ? '★ 显著' : '未显著，继续';
    } else {
      const nominalOnly = !outcome.significant && outcome.ciLower > 0.5;
      status = outcome.significant
        ? (reachedMin ? '★ 显著' : '★ 显著（未达最小样本，继续）')
        : nominalOnly
          ? '未显著（名义下界>0.5，序贯未过）'
          : '未显著，继续';
    }
    // 普通模式只在达到最小样本后记录 history；自适应记录每个实际判定的检查点。
    if (flow || reachedMin) {
      history.push({
        n: matches,
        scoreA: accA.matches.won + 0.5 * accA.matches.drawn,
        leader: outcome.leader,
        pHat: outcome.pHat,
        ciLower: outcome.ciLower,
        significant: outcome.significant,
        decisionLower: outcome.decisionLower,
      });
    }

    // 自适应：推进状态机（pilot / pre-min / M / post-min），M 处把目标改为 T′。
    let adaptiveStop: AdaptiveStopReason | null = null;
    if (flow && flowConfig) {
      adaptiveStop = recordAdaptive(flow, flowConfig, matches, {
        winsA: accA.matches.won,
        winsB: accB.matches.won,
        draws: accA.matches.drawn,
        significant: outcome.significant,
        leader: outcome.leader,
        pHat: outcome.pHat,
      });
      targetMatches = flow.target;
    }

    // 普通模式的动态进度基准：达到最小样本且未显著时，按当前胜率推算显著所需
    // 总场数；第一次检查先重估，之后每 TARGET_RETARGET_CHECKS 个检查点一次，
    // 目标跑满时立即重估；候选变化超过 ±33% 才采纳。自适应模式关闭此逻辑。
    let targetNote = '';
    if (!flow && reachedMin && !outcome.significant) {
      checksSinceRetarget += 1;
      const force = matches >= targetMatches;
      const due = !retargeted || checksSinceRetarget >= TARGET_RETARGET_CHECKS || force;
      if (due) {
        const required = requiredMatchesForSignificance(
          accA.matches.won, accB.matches.won, accA.matches.drawn, matches,
          CHECKPOINT_MATCHES, args.maxMatches, plan.zc,
        );
        const rev = reviseTarget(
          targetMatches, required, { step: CHECKPOINT_MATCHES, max: args.maxMatches }, force,
        );
        if (rev.changed) {
          const p = outcome.pHat;
          const why = !Number.isFinite(required)
            ? `当前 p̂=${p.toFixed(4)} 未过半，显著性不可达，按上限计`
            : required > args.maxMatches
              ? `按当前 p̂=${p.toFixed(4)} 推算需 ${required} 场，超过上限，按上限计`
              : `按当前 p̂=${p.toFixed(4)} 推算显著所需（向上取整到 ${CHECKPOINT_MATCHES} 的倍数）`;
          targetNote = `目标调整: ${targetMatches} → ${rev.target} 场（${why}）`;
          targetMatches = rev.target;
        }
        retargeted = true;
        checksSinceRetarget = 0;
      }
    }

    // 显著性行：覆盖当前进度行后保留，直到下一处显著性结果刷新
    const pilotNote = flow?.note ? ` | ${flow.note}` : '';
    lines.sticky(
      `已完赛 ${matches} 场（${pairsDone} 对决）| 进度 ${((matches / targetMatches) * 100).toFixed(1)}% ` +
      `| 已用 ${formatDuration(elapsedMs)} | 预计剩余 ${eta} | 目标 ${targetMatches} 场 ` +
      `| leader=${leader} p̂=${outcome.pHat.toFixed(4)} | 99% CI 下界=${outcome.ciLower.toFixed(4)} | ${status}` +
      pilotNote + (targetNote ? ` | ${targetNote}` : ''),
    );
    writeCheckpoint();

    // 停止判定：普通模式为「达到最小样本且显著」；自适应由状态机给出停止原因。
    if (flow) {
      if (adaptiveStop) {
        verdict = adaptiveVerdict(flow, flowConfig!, args.strategyA, args.strategyB);
        break;
      }
    } else if (outcome.significant && reachedMin) {
      verdict = `${outcome.leader}（${outcome.leader === 'A' ? args.strategyA : args.strategyB}）显著优于对方`;
      break;
    }
  }
  pool?.close();

  const elapsedMs = Date.now() - t0;
  if (!interrupted) {
    if (flow) {
      const reason = flow.stopReason === 'significant' ? '显著'
        : flow.stopReason === 'futility-rate' ? '无法分辨（p̂ < p_min）'
          : flow.stopReason === 'adaptive-max' ? '到达自适应上限 T′'
            : flow.stopReason === 'cap' ? '到达由 p_min 反解的上限 C'
              : '达到上限仍未显著';
      console.log(`\n停止原因: ${reason}; 实际判定 ${flow.tested} 次; 上限 C=${maxMatches}`);
    }
    printReport(args.strategyA, args.strategyB, args.seed, pairsDone * 2, pairsDone, elapsedMs, outcome, verdict, accA, accB);
    writeJsonReport(false);
  }
}

main().catch(e => {
  console.error(`❌ ${e instanceof Error ? e.message : e}`);
  ChildPool.killAll(); // 池启动失败时不留孤儿子进程
  process.exit(1);
});
