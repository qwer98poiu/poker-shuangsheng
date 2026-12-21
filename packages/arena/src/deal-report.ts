/**
 * Deal 竞技场的指标推导与报告。
 *
 * 两张场景表（净升级 / 得分差）使用同一组场景：等级（总体或单等级）×
 * 主牌（总体/有主/无主）× 角色（总体/庄家/闲家）。净升级按发牌多数决，
 * 平局折 0.5 做 99% 显著性；得分差先按副求合格三元组均值，再跨副做配对区间。
 *
 * 「小局分析」沿用 80 分口径的 A/B 两列；只有胜率类指标（胜率、台上/台下/
 * 等级胜率）附 99% 显著性，其余指标显示 —。显著性走逐副配对差（内部字段
 * `winRates`），导出 JSON 不写该字段。
 */
import type { DealStats, DeclarerIdx, Scenario, ScenarioStats } from './deal-arena.js';
import { scenariosForLevels, scenarioKey } from './deal-arena.js';
import { Z, Z_ONE_SIDED, checkSignificance } from './significance.js';
import type { SignificanceResult } from './significance.js';
import type { SequentialSignificance } from './sequential.js';
import type { ProbeStats } from './probe.js';
import { pairedInterval } from './intervals.js';
import type { PairedBucket } from './intervals.js';
import { betterSide, ratioText, renderColumns } from './report.js';
import type { CellTint, Direction, Verdict } from './report.js';
import type { TierBucket } from './tier.js';
import type { CountPair } from './stats.js';
import { levelLabel } from './level-label.js';

const UNKNOWN = '—';

export function scenarioLabel(s: Scenario, kind: 'tier' | 'pts'): string {
  if (s.level !== null) {
    const base = `等级 ${levelLabel(s.level)}`;
    if (s.suit === 'overall') return base;
    return `${base}·${s.suit === 'suited' ? '有主' : '无主'}`;
  }
  if (s.suit === 'overall') {
    if (s.role === 'overall') return kind === 'tier' ? '总体（核心）' : '总体';
    return s.role === 'declarer' ? '庄家' : '闲家';
  }
  const suit = s.suit === 'suited' ? '有主' : '无主';
  if (s.role === 'overall') return suit;
  return `${suit}·${s.role === 'declarer' ? '庄家' : '闲家'}`;
}

function proportionCell(count: number, n: number): string {
  if (n === 0) return UNKNOWN;
  return `${(count / n).toFixed(4)}（${count}/${n}）`;
}

function signedFixed(v: number, digits: number): string {
  const s = v.toFixed(digits);
  return v > 0 ? `+${s}` : s;
}

function tierSignificance(b: TierBucket): { text: string; tint: CellTint } {
  if (b.n === 0) return { text: UNKNOWN, tint: null };
  const r = checkSignificance(b.a, b.b, b.draw, b.n, Z_ONE_SIDED);
  if (!r.significant || r.leader === null) return { text: '不显著', tint: null };
  return { text: r.leader, tint: r.leader };
}

function pairedSignificance(
  b: PairedBucket | undefined,
  z: number = Z_ONE_SIDED,
): { text: string; tint: CellTint } {
  if (!b || b.n < 2) return { text: UNKNOWN, tint: null };
  const { lower, upper } = pairedInterval(b, z);
  if (lower > 0) return { text: 'A', tint: 'A' };
  if (upper < 0) return { text: 'B', tint: 'B' };
  return { text: '不显著', tint: null };
}

export interface ScenarioRow {
  cells: string[];
  tints: CellTint[];
}

/** 净升级：发牌级 A/B/平比例 + 99% 显著性。默认全样本；传 scenarios 可改用子集。 */
export function tierScenarioRows(
  stats: DealStats,
  levels: readonly number[],
  scenarios?: ReadonlyMap<string, ScenarioStats>,
): ScenarioRow[] {
  const source = scenarios ?? stats.scenarios;
  return scenariosForLevels(levels).map(scenario => {
    const b = source.get(scenarioKey(scenario))?.tier
      ?? { n: 0, a: 0, b: 0, draw: 0 };
    const sig = tierSignificance(b);
    return {
      cells: [
        scenarioLabel(scenario, 'tier'),
        proportionCell(b.a, b.n),
        proportionCell(b.b, b.n),
        proportionCell(b.draw, b.n),
        sig.text,
      ],
      tints: [null, null, null, null, sig.tint],
    };
  });
}

/** 得分差：按副均值 + 分子（1 位小数）/分母 + 99% 配对显著性。默认全样本。 */
export function ptsScenarioRows(
  stats: DealStats,
  levels: readonly number[],
  scenarios?: ReadonlyMap<string, ScenarioStats>,
): ScenarioRow[] {
  const source = scenarios ?? stats.scenarios;
  return scenariosForLevels(levels).map(scenario => {
    const p = source.get(scenarioKey(scenario))?.pts;
    const sig = pairedSignificance(p);
    const value = p && p.n > 0
      ? `${signedFixed(p.sumD / p.n, 3)}（${signedFixed(p.sumD, 1)}/${p.n}）`
      : UNKNOWN;
    return {
      cells: [scenarioLabel(scenario, 'pts'), value, sig.text],
      tints: [null, null, sig.tint],
    };
  });
}

export interface AnalysisRow {
  label: string;
  a: string;
  b: string;
  verdict: Verdict;
  sig: string;
  sigTint: CellTint;
}

function analysisRow(
  label: string,
  a: CountPair,
  b: CountPair,
  dir: Direction,
  bucket?: PairedBucket,
): AnalysisRow {
  const sig = pairedSignificance(bucket, Z);
  return {
    label,
    a: ratioText(a),
    b: ratioText(b),
    verdict: betterSide(a, b, dir),
    sig: sig.text,
    sigTint: sig.tint,
  };
}

/**
 * 小局分析（原 80 分口径）：只含 AB/BA 两腿。
 * 只有胜率类指标带显著性桶；其余指标 `sig` 为 —。
 */
export function comparisonRows(stats: DealStats, levels: readonly number[]): AnalysisRow[] {
  const a = stats.statsA;
  const b = stats.statsB;
  const hands = a.handsPlayed;
  const triples = stats.overall.outcome.n;
  return [
    analysisRow(
      '胜率',
      { n: stats.handWinsA, d: 2 * triples },
      { n: stats.handWinsB, d: 2 * triples },
      'high',
      stats.winRates.overall,
    ),
    analysisRow(
      '台上胜率',
      { n: a.banker.wins, d: a.banker.hands },
      { n: b.banker.wins, d: b.banker.hands },
      'high',
      stats.winRates.banker,
    ),
    ...levels.map(lv => analysisRow(
      `台上 ${levelLabel(lv)} 胜率`,
      a.banker.perLevel.get(lv) ?? { n: 0, d: 0 },
      b.banker.perLevel.get(lv) ?? { n: 0, d: 0 },
      'high',
      stats.winRates.bankerByLevel.get(lv),
    )),
    analysisRow('台上平均失分', a.banker.avgLoss, b.banker.avgLoss, 'low'),
    analysisRow(
      '台上扣底平均分数',
      a.banker.avgBottomPts,
      b.banker.avgBottomPts,
      'neutral',
    ),
    analysisRow('台上扣绝一门频率', a.banker.killSuitFreq, b.banker.killSuitFreq, 'neutral'),
    analysisRow('庄家保底频率', a.banker.keepBottom, b.banker.keepBottom, 'high'),
    analysisRow(
      '台下胜率',
      { n: a.attacker.wins, d: a.attacker.hands },
      { n: b.attacker.wins, d: b.attacker.hands },
      'high',
      stats.winRates.attacker,
    ),
    ...levels.map(lv => analysisRow(
      `台下 ${levelLabel(lv)} 胜率`,
      a.attacker.perLevel.get(lv) ?? { n: 0, d: 0 },
      b.attacker.perLevel.get(lv) ?? { n: 0, d: 0 },
      'high',
      stats.winRates.attackerByLevel.get(lv),
    )),
    analysisRow('抠底频率', a.attacker.kouDiFreq, b.attacker.kouDiFreq, 'neutral'),
    analysisRow('抠底成功频率', a.attacker.kouDiSuccess, b.attacker.kouDiSuccess, 'high'),
    analysisRow('闲家抠底平均加分', a.attacker.avgKouDi, b.attacker.avgKouDi, 'high'),
    analysisRow('每墩胜率', a.tricks.won, b.tricks.won, 'high'),
    analysisRow(
      '每局平均领出次数',
      { n: a.tricks.leads.n, d: hands },
      { n: b.tricks.leads.n, d: hands },
      'neutral',
    ),
    analysisRow('每局平均每墩领出张数', a.tricks.leadCards, b.tricks.leadCards, 'neutral'),
    analysisRow('平均每局赢得张数', a.tricks.cardsWon, b.tricks.cardsWon, 'high'),
  ];
}

export function analysisTable(
  stats: DealStats,
  levels: readonly number[],
  nameA: string,
  nameB: string,
  color: boolean,
): string[] {
  const rows = comparisonRows(stats, levels);
  return renderColumns(
    ['指标', `策略A（${nameA}）`, `策略B（${nameB}）`, '99%显著性（名义）'],
    rows.map(r => [r.label, r.a, r.b, r.sig]),
    rows.map(r => [
      null,
      r.verdict === 'a' || r.verdict === 'tie' ? 'A' : null,
      r.verdict === 'b' || r.verdict === 'tie' ? 'A' : null,
      r.sigTint,
    ] as CellTint[]),
    color,
  );
}

/** 子场景里 B 显著（单侧名义 99%）的行；不含核心行与 80 分小局分析。 */
export interface SubScenarioBSig {
  table: 'tier' | 'pts';
  scenario: Scenario;
  label: string;
}

export function findSubScenarioBSignificant(
  stats: DealStats,
  levels: readonly number[],
  scenarios?: ReadonlyMap<string, ScenarioStats>,
): SubScenarioBSig[] {
  const source = scenarios ?? stats.scenarios;
  const out: SubScenarioBSig[] = [];
  for (const scenario of scenariosForLevels(levels)) {
    if (scenario.level === null && scenario.suit === 'overall' && scenario.role === 'overall') continue;
    const st = source.get(scenarioKey(scenario));
    if (!st) continue;
    if (st.tier.n > 0) {
      const r = checkSignificance(st.tier.a, st.tier.b, st.tier.draw, st.tier.n, Z_ONE_SIDED);
      if (r.significant && r.leader === 'B') {
        out.push({ table: 'tier', scenario, label: scenarioLabel(scenario, 'tier') });
      }
    }
    if (st.pts.n >= 2) {
      const { upper } = pairedInterval(st.pts, Z_ONE_SIDED);
      if (upper < 0) {
        out.push({ table: 'pts', scenario, label: scenarioLabel(scenario, 'pts') });
      }
    }
  }
  return out;
}

/** probe 报告输入：主结论口径、受影响样本与明细。 */
export interface ProbeReportInput {
  module: string;
  name: string | null;
  skipLegs: boolean;
  stats: ProbeStats;
  /** probe 口径的场景表（默认 stats.probeScenarios；精确受影响前缀可覆盖）。 */
  scenarios?: ReadonlyMap<string, ScenarioStats>;
  significance: {
    deal: SequentialSignificance;
    triple: SignificanceResult;
    dealN: number;
    tripleN: number;
  };
  /** probe 网格自己的 looks（K）。 */
  looks?: number;
  /** 报告口径（主结论与场景表用之）：probe·受影响发牌 / 全场景。 */
  reportScope?: 'probe' | 'global';
  /** 停止触发源（信息展示）。 */
  stopTrigger?: string | null;
}

export interface DealReportInput {
  nameA: string;
  nameB: string;
  seed: string;
  elapsedMs: number;
  levels: readonly number[];
  declarerSeats: readonly DeclarerIdx[];
  /** 运行结束时停在的目标发牌数。 */
  targetDeals: number;
  /** 实际总发牌数；缺省用 stats.acceptedDeals（全场景冻结后可能更大）。 */
  actualDeals?: number;
  /** 全场景统计冻结的发牌数（max-deals 后的 probe 续跑）；未冻结为 null。 */
  frozenAtDeals?: number | null;
  outcome: SequentialSignificance;
  /** 序贯判定元数据（K/zc/α；用于报告标签）。 */
  significance?: {
    zc: number;
    looks: number;
    alphaOneSided: number;
    sides: 1 | 2;
    nominalZ: number;
  };
  verdict: string;
  stats: DealStats;
  /** 是否输出 ANSI 颜色（非 TTY 时关掉）。 */
  color: boolean;
  /** 启用 probe 时：报告以受影响发牌为判据，明细区展示 probe 统计。 */
  probe?: ProbeReportInput;
}

function printOutcomeBlock(
  outcome: SequentialSignificance,
  looks: number | undefined,
): void {
  if (outcome.n <= 0) return;
  console.log(`  leader=${outcome.leader ?? '—'}  p̂=${outcome.pHat.toFixed(4)}  `
    + `单侧 99% 下界（名义）=${outcome.ciLower.toFixed(4)}  (n=${outcome.n})`);
  console.log(`  序贯判据: zc=${outcome.zc.toFixed(3)}  K=${looks ?? '—'}  `
    + `单侧整体 1%  decisionLower=${outcome.decisionLower.toFixed(4)}  `
    + `${outcome.significant ? '显著' : '未显著'}`);
}

/** probe 统计明细（命中/受影响发牌/三元组/短路）；结论已移到主结论块。 */
function printProbeDetails(
  probe: ProbeReportInput,
  stats: DealStats,
  totalDeals: number,
): void {
  const p = probe.stats;
  const sig = probe.significance;
  console.log(`\nprobe 统计（判据：受影响发牌）: ${probe.module}${probe.name ? ` (${probe.name})` : ''}`);
  console.log(`  命中 ${p.hits}，实际改牌 ${p.changedDecisions} 个决策`);
  const rate = totalDeals > 0 ? p.affectedDeals / totalDeals : 0;
  console.log(`  受影响发牌: ${p.affectedDeals}/${totalDeals}（${(rate * 100).toFixed(2)}%）`
    + `  A/B/平 ${p.dealA}/${p.dealB}/${p.dealDraw}`);
  if (p.affectedDeals === 0) {
    console.log('  → 尚无实际改牌');
  }
  const tripleDraw = sig.tripleN - p.tripleA - p.tripleB;
  const meanTier = sig.tripleN > 0 ? p.tierSum / sig.tripleN : 0;
  const meanPts = sig.tripleN > 0 ? p.ptsSum / sig.tripleN : 0;
  console.log(`  受影响三元组（诊断，名义）: ${sig.tripleN}  `
    + `A/B/平 ${p.tripleA}/${p.tripleB}/${tripleDraw}  `
    + `p̂=${sig.tripleN > 0 ? sig.triple.pHat.toFixed(4) : UNKNOWN}  `
    + `均值 tier ${signedFixed(meanTier, 3)} / pts ${signedFixed(meanPts, 2)}`);
  console.log('  （显著性单位 = 发牌；三元组共享牌局，不作为判据）');
  if (probe.skipLegs) {
    console.log(`  短路: 跳过 ${stats.skippedLegs} 条腿`
      + `（涉及 ${stats.skippedTriples}/${stats.overall.outcome.n} 个三元组），`
      + '均按 [B,B] 记平局');
  } else {
    console.log('  短路: 关');
  }
}

export function printDealReport(input: DealReportInput): void {
  const {
    nameA, nameB, seed, elapsedMs, levels, declarerSeats,
    targetDeals, outcome, significance, verdict, stats, color, probe,
  } = input;
  const totalDeals = input.actualDeals ?? stats.acceptedDeals;
  const frozenAt = input.frozenAtDeals ?? null;
  const a = stats.statsA;
  const seatsLabel = declarerSeats.length === 1
    ? `固定 P${declarerSeats[0]}`
    : `轮转 ${declarerSeats.map(s => `P${s}`).join(',')}`;
  const scope = probe ? (probe.reportScope ?? 'probe') : 'global';
  const probeTables = probe !== undefined && scope === 'probe';
  const scenarios = probeTables ? (probe.scenarios ?? stats.probeScenarios) : stats.scenarios;

  console.log('\n' + '='.repeat(72));
  console.log(probe ? 'Deal 竞技场报告（probe）' : 'Deal 竞技场报告');
  console.log('='.repeat(72));
  console.log(`A: ${nameA}    B: ${nameB}    seed=${seed}`);
  console.log(`等级: ${levels.map(levelLabel).join(',')}（${levels.length} 档）    庄位: ${seatsLabel}`);
  console.log(`发牌: ${totalDeals} 副（目标 ${targetDeals} 副`
    + `${frozenAt != null ? `；全场景冻结于 ${frozenAt} 副` : ''}）  耗时 ${(elapsedMs / 1000).toFixed(0)}s`);
  console.log(`中止小局: ${stats.abortedHands}（庄 ${stats.settledByBanker} / 闲 ${stats.settledByAttacker}）`);

  if (probe) {
    // 主结论块在最前，按报告口径取数。
    if (scope === 'probe') {
      const p = probe.stats;
      const d = probe.significance.deal;
      const pA = p.affectedDeals > 0
        ? (p.dealA + 0.5 * p.dealDraw) / p.affectedDeals
        : null;
      console.log(`\n主结论（报告口径：probe·受影响发牌）: ${verdict}`);
      console.log(`  leader=${d.leader ?? '—'}  `
        + `p̂_aff(A)=${pA === null ? UNKNOWN : pA.toFixed(4)}  `
        + `单侧 99% 下界（名义）=${d.ciLower.toFixed(4)}  (n=${p.affectedDeals})`);
      console.log(`  序贯判据: zc=${d.zc.toFixed(3)}  K=${probe.looks ?? UNKNOWN}  `
        + `单侧整体 1%  decisionLower=${d.decisionLower.toFixed(4)}  `
        + `${d.significant ? '显著' : '未显著'}`);
    } else {
      console.log(`\n主结论（报告口径：全场景）: ${verdict}`);
      printOutcomeBlock(outcome, significance?.looks);
    }
    console.log('\n全场景数据（全样本，仅供参考）:');
    printOutcomeBlock(outcome, significance?.looks);
    if (frozenAt != null) {
      console.log(`  注：全场景统计冻结于 ${frozenAt} 副`);
    }
    printProbeDetails(probe, stats, totalDeals);
  } else {
    console.log(`\n结论: ${verdict}`);
    printOutcomeBlock(outcome, significance?.looks);
  }

  console.log(probe ? '\n全局指标（全样本，双方共享）:' : '\n全局指标（双方共享）:');
  console.log(`  每局平均墩数: ${ratioText({ n: stats.tricksPlayed, d: stats.handsPlayed })}`);
  console.log(`  中止致因: A ${a.abortCaused} / B ${stats.statsB.abortCaused} 小局`);

  const tierRows = tierScenarioRows(stats, levels, scenarios);
  console.log(probeTables
    ? '\n净升级（受限样本：只含实际改牌的发牌；分母 = 本场景内至少一条相关腿改牌）:'
    : '\n净升级（发牌多数决；平局折 0.5 计入显著性）:');
  if (probeTables && probe.stats.affectedDeals === 0) {
    console.log('  （尚无实际改牌，受影响样本为空）');
  }
  for (const line of renderColumns(
    ['场景', 'A胜', 'B胜', '平局', '单侧 99%显著性（名义）'],
    tierRows.map(r => r.cells),
    tierRows.map(r => r.tints),
    color,
  )) console.log('  ' + line);

  const ptsRows = ptsScenarioRows(stats, levels, scenarios);
  console.log(probeTables
    ? '\n得分差（受限样本：同上，分子仍为每副合格三元组均值）:'
    : '\n得分差（每副先求合格三元组均值，再跨副配对）:');
  for (const line of renderColumns(
    ['场景', '值', '单侧 99%显著性（名义）'],
    ptsRows.map(r => r.cells),
    ptsRows.map(r => r.tints),
    color,
  )) console.log('  ' + line);

  console.log(probe ? '\n小局分析（全样本）:' : '\n小局分析:');
  console.log('  （绿 = 该侧更优；相等都标绿；中性指标不染色）');
  for (const line of analysisTable(stats, levels, nameA, nameB, color)) console.log('  ' + line);
  const bSubs = findSubScenarioBSignificant(stats, levels, scenarios);
  if (bSubs.length > 0) {
    const items = bSubs.map(b => `${b.table === 'tier' ? '净升级' : '得分差'}[${b.label}]`).join('；');
    console.log(`⚠️ 子场景存在 B 显著（单侧名义 99%）：${items}`);
    console.log('   → 策略效果需要进一步分析；不满足「采纳不能有 B 显著」的要求。');
  }
  console.log('注：场景表为逐场景、未做多重校正的名义单侧 99%（小局分析为名义双侧 99%）；停止与结论用序贯 zc + 得分差单侧名义。');
  console.log('='.repeat(72));
}
