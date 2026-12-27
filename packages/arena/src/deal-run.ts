/**
 * Deal 竞技场 CLI.
 *
 *   npm run arena:deal -w packages/arena -- --seed 42 --level 2,5,10,Q,K,A --workers 4
 *
 * 统计单位 = 发牌。每（副, 等级）按 `--declarer-seats` 坐庄（默认固定 P0；
 * `all` = 四庄位轮转），每个庄位打三腿 [A,B] / [B,A] / [B,B]（同一副牌、同一等级、同一庄位）：
 *   净升级 = tier 口径的总体/庄家/闲家差；得分差 = finalPts 口径的同三种差。
 *   每项再按 等级 × 主牌 × 角色 场景拆分（见 deal-report.ts）。
 * 每副牌按配对升级符号多数决出 A/B/平；显著性以发牌为单位（平局折 0.5）。
 */
import path from 'node:path';
import fs from 'node:fs';
import { strategyByName } from './strategies.js';
import { defaultWorkerCount } from './workers.js';
import { normalizeSeed, randomSeed } from './rng.js';
import { ChildPool, ARENA_ROOT } from './child-pool.js';
import {
  createDealStats, runDealDeals, dealStatsToJSON, dealStatsFromJSON, parseDeclarerSeats,
  DEFAULT_DECLARER_SEATS, CORE_SCENARIO, scenarioKey,
} from './deal-arena.js';
import type { DealStats } from './deal-arena.js';
import type { DeclarerIdx } from './deal-arena.js';
import { printDealReport, findSubScenarioBSignificant } from './deal-report.js';
import { ProgressLines } from './progress.js';
import { levelLabel } from './level-label.js';
import {
  BATCH_DEALS, dealOutcome, runDealLadder, verdictOf, verdictFromCore,
} from './deal-ladder.js';
import type { DealLadderState, ProbeCheckpointResult, ProbeStatus } from './deal-ladder.js';
import { DEFAULT_LEVELS, parseLevels } from './levels.js';
import { canShadowLegs, loadProbeModule, probeSignificance } from './probe.js';
import type { ProbeCheckStats, ProbeModule } from './probe.js';
import { runProbeCheck } from './probe-check.js';
import { Z_ONE_SIDED } from './significance.js';
import { dealCheckpoints, sequentialSignificance, stoppingPlan } from './sequential.js';
import {
  CANONICAL_GRID, DEAL_UNTIL_ALPHA, DEAL_UNTIL_ZC, DEFAULT_UNTIL_MAX_DEALS,
} from './deal-until-grid.js';
import type { DealUntilPlan } from './deal-until-grid.js';
import { planProbeGrid, ProbeClock } from './probe-clock.js';
import type { ProbeGridPlan } from './probe-clock.js';
import { corePtsBucket, coreStopKind, coreStopKindForStats as coreStopKindForStatsLocal, ptsSignificance } from './deal-criteria.js';
import type { CoreStopKind } from './deal-criteria.js';
import { untilStopReasonText } from './deal-ladder.js';

const OUT_DIR = path.join(ARENA_ROOT, 'results');

/** 非 TTY（重定向到文件/管道）时进度行逐行打印、表格不染色。 */
const STDOUT_TTY = process.stdout.isTTY === true;

const lines = new ProgressLines(STDOUT_TTY, {
  write: (s): void => { process.stdout.write(s); },
  log: (s): void => { console.log(s); },
});

interface Args {
  /** 64 位 base seed 的规范形式（0x + 16 位十六进制）。 */
  seed: string;
  workers: number;
  strategyA: string;
  strategyB: string;
  levels: number[];
  declarerSeats: DeclarerIdx[];
  minDeals: number;
  stepDeals: number;
  maxDeals: number;
  out?: string;
  noJson: boolean;
  /** until-significant：M 处按胜率构建固定 16 点网格（支持 probe 双网格）。 */
  untilSignificant: boolean;
  /** 临时 probe 模块路径；undefined = 不启用 probe。 */
  probeModule?: string;
  /** 正式跑前的逐决策自检副数；0 = 跳过（仅调试用）。 */
  probeCheck: number;
  /** 正式跑跳过跟牌验牌（只跳过 validateFollow）；粗筛/pilot 不应传。 */
  skipFollowVerify: boolean;
  /** probe 短路：影子判定未改牌的腿直接合成 [B,B]（默认开启；此开关关闭它）。 */
  noSkipLegs: boolean;
}

function printUsage(): void {
  console.log(`
Deal 竞技场 —— 以发牌为单位，按 --declarer-seats 坐庄；每（副, 等级, 庄位）打三腿
[A,B] / [B,A] / [B,B]

用法: npm run arena:deal -- [选项]

选项:
  --seed SEED          64 位随机种子（十进制或 0x 十六进制），默认随机
  --level LIST         等级（逗号分隔），默认 ${DEFAULT_LEVELS.map(levelLabel).join(',')}；all = 2..A（13 档）
  --declarer-seats S   庄家座位：0 / 0,2 / all（四庄位轮转），默认 0（固定 P0）
  --strategy-a NAME    策略 A，默认 ai-latest
  --strategy-b NAME    策略 B，默认 ai-1226
  --probe-module PATH  启用 probe：临时模块导出 hit(decision) => boolean，
                       只统计条件命中且 A 实际改牌的发牌/三元组
  --probe-check N      正式跑前在前 N 副的每个决策对比 A/B，假阴性必须为 0，
                       并真打校验影子等价；默认 200，短路开启时不能为 0
  --no-skip-legs       probe 短路关闭：影子判定等价的腿也照常真打（默认开启短路）
  --min-deals N        最小样本（until 模式下即 M），默认 3000；非 until 下必须是 --step-deals 的整数倍
  --until-significant  until 模式：min-deals 处按胜率用固定 zc 推算 d 并建 0.5d–2.0d 共 16 点
                       网格（全场景 + probe 受影响双网格）；B 领先/平局/probe 无受影响发牌/
                       主网格被上限裁空即停「无法分辨」；可与 --probe-module 同用
  --step-deals N       显著性检查间隔与 sticky 行格点间隔（单位：副），默认 1000
                       （进度行固定每 100 副刷新一次；until 下决定参考行与 M 后
                       格点 sticky 行的节奏，不参与判定）
  --max-deals N        发牌数上限（单位：副），默认 10000（until 模式默认 ${DEFAULT_UNTIL_MAX_DEALS} 且须 > min-deals）；
                       非 until 须是 --step-deals 的整数倍
  --workers N          子进程数，默认 min(8, 物理核数)；1 = 进程内
  --skip-follow-verify 正式大样本跳过跟牌验牌（只跳过 validateFollow；领出/甩牌照常验）；
                       粗筛与 pilot 不应传，仅供正式跑提速
  --out PATH           结果 JSON 输出路径，默认 results/deal-arena-<时间>.json
  --no-json            不导出 JSON
  -h, --help           显示帮助

每副牌：庄位数 × 等级数 = 镜像对数；每对打 3 腿 = 3 × 庄位数 小局/等级。
默认固定 P0（每副 6 对 / 18 小局）；--declarer-seats all 为四庄位轮转（24 对 / 72 小局）。
核心净升级 = tier([B,A]) − tier([A,B])；每副按符号多数决 A/B/平，显著性以发牌为单位。
报告另按 等级 × 主牌 × 角色 拆分净升级与得分差；完整口径见 packages/arena/README.md。
显著性: 停止与 verdict 用序贯常数边界 zc（单侧整体 1%）；非 until 下 zc 按
       dealCheckpoints(min,step,max) 校准；until 下按标准 16 点网格（0.5d–2.0d）校准
       zc=${DEAL_UNTIL_ZC.toFixed(3)}（标准 16 点网格校准 2.8734，按数据依赖规则 H0 MC 校准至单侧误报率 ≤1%；尺度无关，截断后仍 ≤16 点，保守）；
       单侧 99% 下界为名义展示值。
       停止判据：净升级 A 显著（zc）且得分差 A 正向显著（单侧名义 99%）；
       任一方向 B 显著（净升级 zc 或得分差单侧名义）早停报有害。
probe（非 until）: min-deals 前不做显著性判定；到达 min-deals 时按前 min-deals 副的受影响数
       A_pre 估算 s=round(A_pre/m)（m=min-deals/step-deals）。s=0 立即停止；固定预算
       （min-deals=max-deals）对实际前缀做单次检查；s>=50 网格 {m*s,...,T*s}；
       1<=s<50 按 50 步长跳过已越过的格点。受影响网格与全场景网格独立校准 zc；
       probe 每跨过受影响检查点即判定/输出。max-deals 处全场景冻结，probe 未停止则
       再发最多 max-deals 副（仍未完成以 probe-extra-cap 停止）。
until: min-deals 前不判定；M 处 B 领先/平局、probe A_pre=0、主网格被 max-deals 裁空
       立即停「无法分辨」。d 全局向上取整到 1000，受影响取整到 10 且下限 100；
       双网格各自按 zc 判定，计划终点换算回总副数较小者为主网格（相等时受影响为主）；
       max-deals 处冻结全场景，若主网格为受影响则追加发牌到 2×max-deals。
进度目标: 非 until 初始 min-deals，到达后改为 max-deals；until 在 M 处调整为
       zc 推算所需（向上取 100，钳在 [min-deals, 主网格终点]），到达后调整为
       主网格终点；追加阶段基准为 max-deals（百分比可 >100%）。
中止小局按肇事方结算（不再作废）：庄家中止 → 闲家赢下当前墩和所有剩余墩；
闲家中止 → 按已完成墩的当前分结算。Ctrl+C 保存部分结果后退出。`);
}

function val(argv: string[], i: number, name: string): string {
  const v = argv[i + 1];
  if (v === undefined) throw new Error(`${name} 需要一个参数`);
  return v;
}

function parseArgs(argv: string[]): Args {
  const args: Args = {
    seed: randomSeed(),
    workers: defaultWorkerCount(),
    strategyA: 'ai-latest',
    strategyB: 'ai-1226',
    levels: [...DEFAULT_LEVELS],
    declarerSeats: [...DEFAULT_DECLARER_SEATS],
    minDeals: 3000,
    stepDeals: 1000,
    maxDeals: 10000,
    noJson: false,
    untilSignificant: false,
    probeCheck: 200,
    skipFollowVerify: false,
    noSkipLegs: false,
  };
  let maxDealsGiven = false;
  let probeCheckGiven = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    switch (a) {
      case '--seed': args.seed = normalizeSeed(val(argv, i, a)); i++; break;
      case '--workers': args.workers = parseInt(val(argv, i, a), 10); i++; break;
      case '--strategy-a': args.strategyA = val(argv, i, a); i++; break;
      case '--strategy-b': args.strategyB = val(argv, i, a); i++; break;
      case '--level': args.levels = parseLevels(val(argv, i, a)); i++; break;
      case '--declarer-seats': args.declarerSeats = parseDeclarerSeats(val(argv, i, a)); i++; break;
      case '--min-deals': args.minDeals = parseInt(val(argv, i, a), 10); i++; break;
      case '--until-significant': args.untilSignificant = true; break;
      case '--step-deals': args.stepDeals = parseInt(val(argv, i, a), 10); i++; break;
      case '--max-deals':
        args.maxDeals = parseInt(val(argv, i, a), 10);
        maxDealsGiven = true;
        i++;
        break;
      case '--out': args.out = val(argv, i, a); i++; break;
      case '--no-json': args.noJson = true; break;
      case '--probe-module': args.probeModule = val(argv, i, a); i++; break;
      case '--probe-check': args.probeCheck = parseInt(val(argv, i, a), 10); probeCheckGiven = true; i++; break;
      case '--skip-follow-verify': args.skipFollowVerify = true; break;
      case '--no-skip-legs': args.noSkipLegs = true; break;
      case '-h': case '--help': printUsage(); process.exit(0); break;
      default: throw new Error(`未知参数: ${a}（--help 查看用法）`);
    }
  }
  if (args.untilSignificant && !maxDealsGiven) {
    args.maxDeals = DEFAULT_UNTIL_MAX_DEALS;
  }
  if (args.workers < 1) throw new Error('--workers 必须 ≥ 1');
  if (args.minDeals < BATCH_DEALS) {
    throw new Error(`--min-deals 必须 ≥ ${BATCH_DEALS}`);
  }
  if (args.stepDeals < 1) throw new Error('--step-deals 必须 ≥ 1');
  if (args.untilSignificant) {
    if (args.maxDeals <= args.minDeals) {
      throw new Error(`--until-significant 要求 --max-deals（${args.maxDeals}）> --min-deals（${args.minDeals}）`);
    }
  } else {
    if (args.minDeals % args.stepDeals !== 0) {
      throw new Error(`--min-deals（${args.minDeals}）必须是 --step-deals（${args.stepDeals}）的整数倍`);
    }
    if (args.maxDeals % args.stepDeals !== 0) {
      throw new Error(`--max-deals（${args.maxDeals}）必须是 --step-deals（${args.stepDeals}）的整数倍`);
    }
    if (args.maxDeals < args.minDeals) {
      throw new Error(`--max-deals（${args.maxDeals}）必须 ≥ --min-deals（${args.minDeals}）`);
    }
  }
  if (probeCheckGiven && !args.probeModule) {
    throw new Error('probe 参数需要同时给 --probe-module');
  }
  if (!Number.isInteger(args.probeCheck) || args.probeCheck < 0) {
    throw new Error('--probe-check 必须 ≥ 0');
  }
  if (args.probeModule && !args.noSkipLegs && args.probeCheck === 0) {
    throw new Error('probe 短路开启时 --probe-check 不能为 0（否则没有真打校验）；'
      + '用 --no-skip-legs 关闭短路，或给 --probe-check N');
  }
  return args;
}

async function main(): Promise<void> {
  let args: Args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(`❌ ${(e as Error).message}`);
    process.exit(1);
    return;
  }

  const plan = args.untilSignificant
    ? {
        method: 'until-significant-grid' as const,
        alphaOneSided: DEAL_UNTIL_ALPHA,
        sides: 1 as const,
        nominalZ: Z_ONE_SIDED,
        zc: DEAL_UNTIL_ZC,
        looks: CANONICAL_GRID.count,
        checkpoints: [] as number[],
        approximate: false,
      }
    : stoppingPlan(
        dealCheckpoints(args.minDeals, args.stepDeals, args.maxDeals),
        0.01,
        Z_ONE_SIDED,
        1,
      );

  const stratA = strategyByName(args.strategyA);
  const stratB = strategyByName(args.strategyB);

  if (args.skipFollowVerify) {
    console.log('⚠️ 跟牌验牌已关闭（只跳过 validateFollow）；粗筛/pilot 应保留验牌，此结果用于正式大样本提速。');
  }

  let probe: ProbeModule | undefined;
  if (args.probeModule) {
    try {
      probe = await loadProbeModule(args.probeModule);
    } catch (e) {
      console.error(`❌ ${(e as Error).message}`);
      process.exit(1);
      return;
    }
  }
  const shadowCapable = canShadowLegs(stratA, stratB);
  const skipLegs = probe !== undefined && !args.noSkipLegs && shadowCapable;
  let probeClock: ProbeClock | null = null;
  let probePlan: ProbeGridPlan | null = null;
  let probeZc = args.untilSignificant ? DEAL_UNTIL_ZC : Z_ONE_SIDED;
  let probeApprox = false;
  let untilPlan: DealUntilPlan | null = null;
  if (probe && !args.noSkipLegs && !shadowCapable) {
    console.log('⚠️ 短路已关闭：A/B 的 revealsOnlyWhenEffective 不一致（亮主调用时机不同）。');
  }

  let checkStats: ProbeCheckStats | null = null;
  if (probe && args.probeCheck > 0) {
    console.log(`\nProbe 自检：前 ${args.probeCheck} 副逐决策对比 A/B…`);
    checkStats = runProbeCheck({
      seed: args.seed, dealCount: args.probeCheck, levels: args.levels,
      strategyA: stratA, strategyB: stratB,
      declarerSeats: args.declarerSeats, probe,
      followVerify: !args.skipFollowVerify,
      verifyShadow: skipLegs,
    });
    console.log(`  自检 ${checkStats.comparisons} 个决策：真阳性 ${checkStats.truePositive}，`
      + `假阳性 ${checkStats.falsePositive}，假阴性 ${checkStats.falseNegative}`);
    if (checkStats.falseNegative > 0) {
      for (const e of checkStats.examples) {
        console.log(`  ✗ 发牌 ${e.dealIndex} 第 ${e.playCount + 1} 墩 P${e.myIndex}`
          + `${e.kind === 'lead' ? '领出' : '跟牌'} 领=[${e.lead}] 手=[${e.hand}]`
          + ` A=[${e.actual}] B=[${e.alternative}]`);
      }
      console.error(`❌ probe 条件有 ${checkStats.falseNegative} 个假阴性`
        + '（A/B 实际改牌但 hit=false）；先修正条件再跑。');
      process.exit(1);
      return;
    }
    if (skipLegs) {
      console.log(`  短路校验：影子等价 ${checkStats.shadowChecks} 条腿，`
        + `真打不一致 ${checkStats.shadowMismatches}`);
      if (checkStats.shadowMismatches > 0) {
        for (const e of checkStats.shadowExamples) {
          console.log(`  ✗ 发牌 ${e.dealIndex} 等级 ${e.level} P${e.declarerIdx} ${e.leg}`
            + ` 真打 [${e.actual}] vs 期望 [${e.expected}]`);
        }
        console.error(`❌ 影子短路校验失败：${checkStats.shadowMismatches} 条腿`
          + '影子判等价但真打与 [B,B] 不一致；不要用带短路的正式跑。');
        process.exit(1);
        return;
      }
    }
  } else if (probe) {
    console.log('⚠️ 已跳过 probe 自检（--probe-check 0）；条件可能漏判。');
  }

  const levelsArg = args.levels.join(',');
  const levelsLabel = args.levels.map(levelLabel).join(',');

  const seatsLabel = args.declarerSeats.length === 1
    ? `固定 P${args.declarerSeats[0]}`
    : `轮转 ${args.declarerSeats.map(s => `P${s}`).join(',')}`;
  console.log(`Deal 竞技场  seed=${args.seed}`);
  console.log(`A: ${args.strategyA}  B: ${args.strategyB}  workers=${args.workers}`);
  if (probe) {
    console.log(`probe 短路: ${skipLegs ? '开（影子判定未改牌的腿合成 [B,B]）' : '关'}`);
  }
  console.log(`等级: ${levelsLabel}    庄位: ${seatsLabel}`);
  if (args.untilSignificant) {
    console.log(
      `until-significant: zc=${plan.zc.toFixed(3)}（标准 ${CANONICAL_GRID.count} 点网格校准 2.8734 `
      + `+ 数据依赖规则 H0 蒙特卡洛安全边际；${CANONICAL_GRID.first}d–${CANONICAL_GRID.last}d，`
      + `步长 ${CANONICAL_GRID.step}，单侧 α=${DEAL_UNTIL_ALPHA}，尺度无关，截断后 ≤${CANONICAL_GRID.count} 点保守）`,
    );
    console.log(
      `样本阶梯: min-deals=${args.minDeals} 副起，上限 ${args.maxDeals} 副`
      + `（主网格为受影响时最多追加到 ${args.maxDeals * 2} 副）\n`,
    );
  } else {
    console.log(`样本阶梯: ${args.minDeals} 副起，每 ${args.stepDeals} 副检查一次，上限 ${args.maxDeals} 副\n`);
    console.log(`显著性: 序贯常数边界 zc=${plan.zc.toFixed(3)}（K=${plan.looks} 次可停检查；`
      + `单侧整体 ${(plan.sides * plan.alphaOneSided * 100).toFixed(1)}%）；`
      + '单侧 99% 下界为名义展示值\n');
  }

  const pool = args.workers > 1
    ? await ChildPool.create(
        args.workers, 'deal-child-run.ts',
        [
          String(args.seed), args.strategyA, args.strategyB, levelsArg,
          args.declarerSeats.join(','), args.probeModule ?? '',
          args.skipFollowVerify ? '0' : '1', skipLegs ? '1' : '0',
        ],
        { describeTask: t => `发牌 ${t.dealStart}..${t.dealStart + t.dealCount - 1}` },
      )
    : null;

  const t0 = Date.now();
  const acc = createDealStats(args.levels, args.declarerSeats);
  const state: DealLadderState = {
    acc,
    outcome: dealOutcome(acc, plan.zc, Z_ONE_SIDED),
    target: 0,
    interrupted: false,
    history: [],
    stopReason: null,
    primaryGrid: null,
  };
  let verdict = verdictOf(state.acc, args.strategyA, args.strategyB, plan.zc, Z_ONE_SIDED);

  // 全场景统计在 max-deals 冻结后的快照（probe-only 续跑时全局数字不再变化）。
  let frozenGlobal: DealStats | null = null;
  const globalStats = (): DealStats => frozenGlobal ?? state.acc;
  const globalOutcome = () => dealOutcome(globalStats(), plan.zc, Z_ONE_SIDED);

  /** sticky 行的改牌子集显著性快照（当前累计）。 */
  const probeStatus = (): ProbeStatus | null => {
    if (!probe) return null;
    const p = state.acc.probe;
    const sig = probeSignificance(p, probeZc, Z_ONE_SIDED);
    return {
      leader: sig.deal.leader,
      pHat: sig.deal.pHat,
      ciLower: sig.deal.ciLower,
      significant: sig.deal.significant,
      affectedDeals: p.affectedDeals,
      acceptedDeals: state.acc.acceptedDeals,
      scoreA: p.dealA + 0.5 * p.dealDraw,
    };
  };

  /**
   * min-deals 边界：按前 min-deals 副的受影响数 A_pre 规划双网格并独立校准 probe zc。
   * 返回 inert=true 表示 s=0，应立即停止。
   */
  const probeOnMinDeals = (): { inert: boolean } | null => {
    if (!probe) return null;
    const aPre = state.acc.probe.affectedDeals;
    const grid = planProbeGrid({
      minDeals: args.minDeals, stepDeals: args.stepDeals, maxDeals: args.maxDeals, aPre,
    });
    probePlan = grid;
    probeZc = grid.zc;
    probeApprox = grid.zcApproximate;
    if (grid.inert) {
      console.log(
        `probe 预算: s=0（A_pre=${aPre}，前 ${args.minDeals} 副无/几乎无实际改牌；`
        + '单侧整体 1%，min-deals 处确定）',
      );
      return { inert: true };
    }
    probeClock = new ProbeClock(args.levels, grid.checkpoints, probeZc);
    console.log(
      `probe 预算: s=${grid.s} stepAffected=${grid.stepAffected} `
      + `maxAffected=${grid.maxAffected} K=${grid.looks} zc=${probeZc.toFixed(3)}`
      + '（单侧整体 1%，min-deals 处确定）',
    );
    return { inert: false };
  };

  /** until 模式：按受影响检查点构造 probe 时钟（zc 固定）。 */
  const initUntilProbeClock = (checkpoints: number[], zc: number): void => {
    probeZc = zc;
    probeApprox = false;
    probeClock = new ProbeClock(args.levels, checkpoints, probeZc);
  };

  /** 评估新到达的受影响检查点（精确前缀快照 → sticky 行状态）。 */
  const probePoll = (): ProbeCheckpointResult[] => {
    if (!probeClock) return [];
    const entries = probeClock.poll(state.acc.probeRecords);
    return entries.map((e) => {
      const p = e.snapshot.probe;
      const sig = probeSignificance(p, probeZc, Z_ONE_SIDED);
      return {
        checkpoint: e.checkpoint,
        status: {
          leader: sig.deal.leader,
          pHat: sig.deal.pHat,
          ciLower: sig.deal.ciLower,
          significant: sig.deal.significant,
          affectedDeals: p.affectedDeals,
          acceptedDeals: state.acc.acceptedDeals,
          scoreA: p.dealA + 0.5 * p.dealDraw,
        },
        stop: e.stop,
      };
    });
  };

  const onGlobalFreeze = (): void => {
    frozenGlobal = dealStatsFromJSON(dealStatsToJSON(state.acc, { includeInternal: true }));
  };

  const reportSnapshot = () => {
    if (!probeClock) return null;
    return state.probeStop?.snapshot ?? probeClock.snapshotForReport(state.acc.probeRecords);
  };

  const reportScope = (): 'probe' | 'global' => {
    if (!probe) return 'global';
    if (state.stopTrigger === 'global-positive' || state.stopTrigger === 'global-harmful') return 'global';
    if (state.stopTrigger === 'probe-positive' || state.stopTrigger === 'probe-harmful') return 'probe';
    if (args.untilSignificant) {
      switch (state.stopReason) {
        case 'inconclusive-no-affected':
        case 'inconclusive-extra-cap':
          return 'probe';
        case 'inconclusive-b-leads':
        case 'inconclusive-tie':
          return 'global';
        case 'inconclusive-grid-empty':
        case 'inconclusive-endpoint':
          return state.primaryGrid === 'probe' ? 'probe' : 'global';
        default:
          return state.primaryGrid === 'probe' ? 'probe' : 'global';
      }
    }
    return 'probe';
  };

  const probeReport = (): Record<string, unknown> | undefined => {
    if (!probe) return undefined;
    const snap = reportSnapshot();
    const p = snap ? snap.probe : state.acc.probe;
    const sig = probeSignificance(p, probeZc, Z_ONE_SIDED);
    return {
      module: args.probeModule, name: probe.name ?? null,
      check: checkStats,
      hits: p.hits, changedDecisions: p.changedDecisions,
      affectedDeals: p.affectedDeals, affectedTriples: p.affectedTriples,
      affectedRate: state.acc.acceptedDeals > 0 ? p.affectedDeals / state.acc.acceptedDeals : 0,
      dealOutcome: { a: p.dealA, b: p.dealB, draw: p.dealDraw },
      dealSignificance: {
        ...sig.deal,
        decisionZ: probeZc,
        looks: probePlan?.looks ?? probeClock?.looks ?? 0,
        sides: 1 as const,
      },
      tripleOutcome: { a: p.tripleA, b: p.tripleB, draw: sig.tripleN - p.tripleA - p.tripleB },
      tripleSignificance: { ...sig.triple, basis: 'nominal' as const },
      meanTierNorthStar: sig.tripleN > 0 ? p.tierSum / sig.tripleN : 0,
      meanPtsNorthStar: sig.tripleN > 0 ? p.ptsSum / sig.tripleN : 0,
      testedAffectedDeals: snap ? snap.affectedDeals : p.affectedDeals,
      stopKind: state.probeStop?.kind ?? null,
      testedAt: state.probeStop?.testedAt ?? null,
      leftoverRecheck: state.probeStop?.leftoverRecheck ?? false,
    };
  };

  const scopeCoreKind = (): CoreStopKind | null => {
    if (reportScope() === 'probe') {
      const snap = reportSnapshot();
      if (!snap) return null;
      const p = snap.probe;
      const net = sequentialSignificance(
        p.dealA, p.dealB, p.dealDraw, p.affectedDeals, probeZc, Z_ONE_SIDED,
      );
      const pts = snap.probeScenarios.get(scenarioKey(CORE_SCENARIO))?.pts;
      return coreStopKind(net, pts);
    }
    return coreStopKindForStatsLocal(globalStats(), globalOutcome());
  };

  const scopeVerdict = (partial: boolean): string => {
    if (partial) {
      return `已中止（SIGINT，部分结果）；${verdictOf(globalStats(), args.strategyA, args.strategyB, plan.zc, Z_ONE_SIDED)}`;
    }
    if (args.untilSignificant) {
      const reason = state.stopReason;
      if (reason === 'significant' || reason === 'harmful') {
        if (reportScope() === 'probe') {
          const snap = reportSnapshot();
          if (snap) {
            const p = snap.probe;
            const net = sequentialSignificance(
              p.dealA, p.dealB, p.dealDraw, p.affectedDeals, probeZc, Z_ONE_SIDED,
            );
            const pts = snap.probeScenarios.get(scenarioKey(CORE_SCENARIO))?.pts;
            return verdictFromCore(net, pts, args.strategyA, args.strategyB);
          }
        }
        return verdictOf(globalStats(), args.strategyA, args.strategyB, plan.zc, Z_ONE_SIDED);
      }
      if (reason) return untilStopReasonText(reason);
      return verdictOf(globalStats(), args.strategyA, args.strategyB, plan.zc, Z_ONE_SIDED);
    }
    if (reportScope() === 'probe') {
      if (state.stopTrigger === 'probe-inert') {
        return `s=0：前 ${args.minDeals} 副无/几乎无实际改牌，提前停止`;
      }
      const snap = reportSnapshot();
      if (!snap) {
        return verdictOf(globalStats(), args.strategyA, args.strategyB, plan.zc, Z_ONE_SIDED);
      }
      const p = snap.probe;
      const net = sequentialSignificance(
        p.dealA, p.dealB, p.dealDraw, p.affectedDeals, probeZc, Z_ONE_SIDED,
      );
      const pts = snap.probeScenarios.get(scenarioKey(CORE_SCENARIO))?.pts;
      let v = verdictFromCore(net, pts, args.strategyA, args.strategyB);
      if (state.stopTrigger === 'probe-affected-cap' && coreStopKind(net, pts) === null) {
        v += '（达到受影响上限，未达联合显著）';
      }
      if (state.stopTrigger === 'probe-extra-cap') {
        v += '（达到额外发牌上限，受影响上限未到）';
      }
      return v;
    }
    return verdictOf(globalStats(), args.strategyA, args.strategyB, plan.zc, Z_ONE_SIDED);
  };

  const scopeSubScenarioBSig = () => {
    const snap = reportSnapshot();
    const gStats = globalStats();
    const scenarios = reportScope() === 'probe' && snap
      ? snap.probeScenarios : gStats.scenarios;
    return findSubScenarioBSignificant(gStats, args.levels, scenarios);
  };

  /** 导出结果 JSON；partial=true 表示中断时的部分结果。 */
  /** 主网格的检查点个数（until）；非 until 用计划的 looks。 */
  const primaryLooks = (): number => {
    if (!args.untilSignificant) return plan.looks;
    if (!untilPlan) return plan.looks;
    if (untilPlan.primaryGrid === 'probe') return untilPlan.probe?.checkpoints.length ?? 0;
    return untilPlan.global.checkpoints.length;
  };

  const untilSignificanceMeta = (partial: boolean): Record<string, unknown> => ({
    mode: 'until-significant-grid',
    method: plan.method,
    alphaOneSided: DEAL_UNTIL_ALPHA,
    sides: 1,
    nominalZ: Z_ONE_SIDED,
    zc: plan.zc,
    canonicalGrid: { ...CANONICAL_GRID },
    ...(untilPlan ? {
      global: {
        d: untilPlan.global.d,
        checkpoints: [...untilPlan.global.checkpoints],
        endpoint: untilPlan.global.endpoint,
        maxDeals: args.maxDeals,
      },
      ...(untilPlan.probe ? {
        probe: {
          aPre: untilPlan.probe.aPre,
          rate: untilPlan.probe.rate,
          maxAffected: untilPlan.probe.maxAffected,
          dAff: untilPlan.probe.dAff,
          checkpoints: [...untilPlan.probe.checkpoints],
          endpoint: untilPlan.probe.endpoint,
          primary: untilPlan.probe.primary,
        },
      } : {}),
      primaryGrid: untilPlan.primaryGrid,
    } : {}),
    stopReason: partial ? 'sigint' : (state.stopReason ?? null),
    history: state.history,
  });

  /** 导出结果 JSON；partial=true 表示中断时的部分结果。 */
  const writeJson = (partial: boolean): void => {
    if (args.noJson) return;
    fs.mkdirSync(OUT_DIR, { recursive: true });
    const outPath = args.out || path.join(OUT_DIR, `deal-arena-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    const scope = reportScope();
    const snap = scope === 'probe' ? reportSnapshot() : null;
    const bSubs = scopeSubScenarioBSig();
    const kind = scopeCoreKind();
    const gStats = globalStats();
    const gOutcome = globalOutcome();
    const ptsBucket = snap
      ? snap.probeScenarios.get(scenarioKey(CORE_SCENARIO))?.pts
      : corePtsBucket(gStats);
    const ptsSig = ptsSignificance(ptsBucket);
    const statsJson = dealStatsToJSON(gStats);
    if (frozenGlobal) {
      statsJson.probe = { ...state.acc.probe };
    }
    if (scope === 'probe' && snap) {
      const map: Record<string, unknown> = {};
      for (const [k, v] of snap.probeScenarios) {
        map[k] = { tier: { ...v.tier }, pts: { ...v.pts } };
      }
      statsJson.probeScenarios = map;
    }
    fs.writeFileSync(outPath, JSON.stringify({
      meta: {
        seed: args.seed, strategyA: args.strategyA, strategyB: args.strategyB,
        levels: args.levels, declarerSeats: args.declarerSeats,
        workers: args.workers,
        minDeals: args.minDeals, stepDeals: args.stepDeals,
        maxDeals: args.maxDeals, targetDeals: state.target,
        actualDeals: state.acc.acceptedDeals, globalFrozenAt: state.frozenAt ?? null,
        untilSignificant: args.untilSignificant, elapsedMs: Date.now() - t0,
        createdAt: new Date().toISOString(), partial,
        probeModule: args.probeModule ?? null,
        probeCheckDeals: probe ? args.probeCheck : 0,
        followVerify: !args.skipFollowVerify,
        skipLegs,
        reportScope: scope,
        stopTrigger: state.stopTrigger ?? null,
        ...(probe && probePlan ? {
          probeBudget: {
            s: probePlan.s,
            aPre: probePlan.aPre,
            fixedBudget: probePlan.fixedBudget,
            singleBoundaryCheck: probePlan.singleBoundaryCheck,
            inert: probePlan.inert,
            stepAffected: probePlan.stepAffected,
            maxAffected: probePlan.maxAffected,
            skipped: probePlan.skipped,
            looks: probePlan.looks,
            checkpoints: [...probePlan.checkpoints],
            zc: probePlan.zc,
          },
          probeSignificance: {
            method: 'sequential-constant-boundary',
            informationClock: 'affected-deals',
            alphaOneSided: 0.01,
            sides: 1,
            nominalZ: Z_ONE_SIDED,
            looks: probePlan.looks,
            zc: probeZc,
            approximate: probeApprox,
            checkpoints: [...probePlan.checkpoints],
            testedLooks: probeClock?.testedLooks ?? 0,
          },
        } : {}),
        significance: args.untilSignificant ? untilSignificanceMeta(partial) : {
          method: plan.method,
          alphaOneSided: plan.alphaOneSided,
          sides: plan.sides,
          nominalZ: plan.nominalZ,
          looks: plan.looks,
          zc: plan.zc,
          approximate: plan.approximate,
          checkpoints: plan.checkpoints,
          history: state.history,
        },
      },
      outcome: {
        verdict: scopeVerdict(partial),
        reportScope: scope,
        stopTrigger: state.stopTrigger ?? null,
        leader: gOutcome.leader, significant: gOutcome.significant,
        pHat: gOutcome.pHat, ciLower: gOutcome.ciLower, n: gOutcome.n,
        decisionZ: plan.zc, decisionLower: gOutcome.decisionLower,
        globalFrozenAt: state.frozenAt ?? null,
        looks: primaryLooks(), nominalZ: plan.nominalZ, sides: plan.sides,
        pts: {
          significant: ptsSig.significant,
          leader: ptsSig.leader,
          mean: Number.isFinite(ptsSig.mean) ? ptsSig.mean : null,
          lower: Number.isFinite(ptsSig.lower) ? ptsSig.lower : null,
          upper: Number.isFinite(ptsSig.upper) ? ptsSig.upper : null,
          z: Z_ONE_SIDED,
        },
        coreKind: kind,
        adoptable: !partial && kind === 'positive' && bSubs.length === 0,
        subScenarioBSignificant: bSubs.map(b => ({
          table: b.table, label: b.label, scenario: scenarioKey(b.scenario),
        })),
        ...(args.untilSignificant ? {
          stopReason: partial ? 'sigint' : (state.stopReason ?? null),
          primaryGrid: state.primaryGrid ?? null,
        } : {}),
      },
      probe: probeReport(),
      stats: statsJson,
    }, null, 2), 'utf-8');
    console.log(`\n📄 JSON 已导出: ${outPath}`);
  };

  const printReport = (partial: boolean): void => {
    lines.endLine();
    const scope = reportScope();
    const snap = probe ? reportSnapshot() : null;
    const pStats = snap ? snap.probe : state.acc.probe;
    printDealReport({
      nameA: args.strategyA, nameB: args.strategyB, seed: args.seed,
      elapsedMs: Date.now() - t0, levels: args.levels, declarerSeats: args.declarerSeats,
      targetDeals: state.target,
      actualDeals: state.acc.acceptedDeals,
      frozenAtDeals: state.frozenAt ?? null,
      outcome: globalOutcome(), stats: globalStats(),
      significance: {
        zc: plan.zc, looks: primaryLooks(), alphaOneSided: plan.alphaOneSided,
        sides: plan.sides, nominalZ: plan.nominalZ,
      },
      verdict: scopeVerdict(partial),
      color: STDOUT_TTY,
      probe: probe ? {
        module: args.probeModule ?? '',
        name: probe.name ?? null,
        skipLegs,
        stats: pStats,
        scenarios: snap?.probeScenarios,
        significance: probeSignificance(pStats, probeZc, Z_ONE_SIDED),
        looks: args.untilSignificant ? probeClock?.looks : probePlan?.looks,
        reportScope: scope,
        stopTrigger: state.stopTrigger ?? null,
      } : undefined,
    });
  };

  // SIGINT 优雅退出：先打印部分报告 + JSON，再退出，不丢数据。
  const onInterrupt = (): void => {
    if (state.interrupted) return;
    state.interrupted = true;
    lines.endLine();
    console.log('⏹ 收到中断信号，保存部分结果…');
    state.outcome = globalOutcome();
    printReport(true);
    writeJson(true);
    ChildPool.killAll();
    process.exit(130);
  };
  process.on('SIGINT', onInterrupt);

  try {
    await runDealLadder({ ...args, zc: plan.zc, nominalZ: Z_ONE_SIDED }, state, {
      runBatch: (dealStart, dealCount) => pool
        ? pool.submit({ dealStart, dealCount })
            .then(m => dealStatsFromJSON(m.stats as Record<string, any>))
        : Promise.resolve(runDealDeals(
            args.seed, dealStart, dealCount, args.levels, stratA, stratB,
            args.declarerSeats, probe, !args.skipFollowVerify, skipLegs,
          )),
      elapsedMs: () => Date.now() - t0,
      lines,
      probeStatus: probe ? probeStatus : undefined,
      probeOnMinDeals: probe && !args.untilSignificant ? probeOnMinDeals : undefined,
      initUntilProbeClock: probe && args.untilSignificant ? initUntilProbeClock : undefined,
      onUntilPlan: (p) => { untilPlan = p; },
      probePoll: probe ? probePoll : undefined,
      onGlobalFreeze: probe ? onGlobalFreeze : undefined,
    });
  } finally {
    pool?.close();
  }

  state.outcome = globalOutcome();
  verdict = scopeVerdict(false);
  if (args.untilSignificant) {
    console.log(`\n停止原因: ${state.stopReason ? untilStopReasonText(state.stopReason) : '—'}`
      + `（${state.stopReason ?? '—'}）; 主网格=${state.primaryGrid ?? '—'}; 实际发牌 ${state.acc.acceptedDeals} 副`);
  } else if (probe) {
    console.log(`\n报告口径: ${reportScope() === 'probe' ? 'probe（受影响发牌）' : '全场景'}`
      + `  停止源: ${state.stopTrigger ?? '—'}`);
  }
  printReport(false);
  writeJson(false);
}

main().catch(e => { console.error(e); ChildPool.killAll(); process.exit(1); });
