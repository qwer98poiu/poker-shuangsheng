import { describe, it, expect, vi } from 'vitest';
import {
  createDealStats, addDealSweep, scenarioKey, tripleMetrics,
} from '../deal-arena.js';
import type { DealSweepResult, Triple } from '../deal-arena.js';
import type { HandEvent } from '../types.js';
import {
  comparisonRows, findSubScenarioBSignificant, printDealReport, ptsScenarioRows,
  scenarioLabel, tierScenarioRows,
} from '../deal-report.js';
import { sequentialSignificance } from '../sequential.js';
import { Z_ONE_SIDED } from '../significance.js';
import { emptyProbeStats, probeSignificance } from '../probe.js';

function handEvent(partial: Partial<HandEvent>): HandEvent {
  const finalPts = partial.finalPts ?? 40;
  return {
    handIndex: 0, level: 2, attackerLevel: 2, declarerIdx: 0, teamBanker: 0,
    trumpSuit: null, bottomPoints: 0, killSuitCount: 0,
    attackerWonLastTrick: false, kouDiAdd: 0, finalPts, bankerWon: finalPts < 80,
    tricksPlayed: 13, tricksWonByTeam0: 7, cardsWonByTeam0: 13, leadsByTeam0: 7,
    leadCardsByTeam0: 13, leadCardsTotal: 26, errors: 0,
    aborted: false, settled: false, abortCause: null, abortPlayerIdx: null,
    ...partial,
  };
}

function triple(
  declarerIdx: 0 | 1 | 2 | 3,
  ab: number,
  ba: number,
  bb: number,
  bankerWon: { ab?: boolean; ba?: boolean } = {},
): Triple {
  return {
    level: 2, declarerIdx, ab, ba, bb,
    eventAB: handEvent({
      declarerIdx, finalPts: ab,
      ...(bankerWon.ab === undefined ? {} : { bankerWon: bankerWon.ab }),
    }),
    eventBA: handEvent({
      declarerIdx, finalPts: ba,
      ...(bankerWon.ba === undefined ? {} : { bankerWon: bankerWon.ba }),
    }),
    eventBB: handEvent({ declarerIdx, finalPts: bb }),
    metrics: tripleMetrics(ab, ba, bb),
    settledHands: 0,
  };
}

function addDeal(acc: ReturnType<typeof createDealStats>, triples: Triple[], dealIndex = 0): void {
  const res: DealSweepResult = {
    dealIndex, triples,
    handsPlayed: triples.length * 3, abortedHands: 0, settledHands: 0,
    settledByBanker: 0, settledByAttacker: 0, tricksPlayed: triples.length * 48,
    skippedLegs: 0, skippedTriples: 0,
  };
  addDealSweep(acc, res);
}

function oneDealStats(): ReturnType<typeof createDealStats> {
  const acc = createDealStats([2]);
  addDeal(acc, [
    triple(0, 120, 79, 40), // B
    triple(1, 40, 120, 120), // A
    triple(2, 40, 40, 40), // 平
    triple(3, 120, 79, 40), // B
  ]);
  return acc;
}

describe('场景标签与行', () => {
  it('单等级 9 行；多等级每级追加 3 行；得分差首行为总体', () => {
    const acc = createDealStats([2]);
    expect(tierScenarioRows(acc, [2]).map(r => r.cells[0])).toEqual([
      '总体（核心）', '庄家', '闲家',
      '有主', '有主·庄家', '有主·闲家',
      '无主', '无主·庄家', '无主·闲家',
    ]);
    expect(tierScenarioRows(acc, [2, 5])).toHaveLength(15);
    expect(tierScenarioRows(acc, [2, 5]).map(r => r.cells[0])).toContain('等级 2·有主');
    expect(tierScenarioRows(acc, [2, 5]).map(r => r.cells[0])).toContain('等级 5·无主');
    expect(ptsScenarioRows(acc, [2])[0].cells[0]).toBe('总体');
  });

  it('scenarioLabel 的等级显示 J/Q/K/A', () => {
    expect(scenarioLabel({ level: 11, suit: 'overall', role: 'overall' }, 'tier'))
      .toBe('等级 J');
    expect(scenarioLabel({ level: 14, suit: 'nt', role: 'overall' }, 'tier'))
      .toBe('等级 A·无主');
  });
});

describe('净升级表', () => {
  it('比例带整数分子/分母；平局同分母；显著列只显示 A/B/不显著', () => {
    const acc = createDealStats([2]);
    const key = scenarioKey({ level: null, suit: 'overall', role: 'overall' });
    acc.scenarios.get(key)!.tier = { n: 100, a: 95, b: 3, draw: 2 };
    const row = tierScenarioRows(acc, [2])[0];
    expect(row.cells).toEqual([
      '总体（核心）',
      '0.9500（95/100）',
      '0.0300（3/100）',
      '0.0200（2/100）',
      'A',
    ]);
    expect(row.tints[4]).toBe('A');
  });

  it('n=0 的场景全部显示 —', () => {
    const acc = createDealStats([2]);
    const row = tierScenarioRows(acc, [2])[0];
    expect(row.cells).toEqual(['总体（核心）', '—', '—', '—', '—']);
    expect(row.tints[4]).toBeNull();
  });

  it('不显著时显示“不显著”且不染色', () => {
    const acc = createDealStats([2]);
    const key = scenarioKey({ level: null, suit: 'overall', role: 'overall' });
    acc.scenarios.get(key)!.tier = { n: 10, a: 6, b: 4, draw: 0 };
    const row = tierScenarioRows(acc, [2])[0];
    expect(row.cells[4]).toBe('不显著');
    expect(row.tints[4]).toBeNull();
  });
});

describe('得分差表', () => {
  it('值 = 分子/分母；分子 1 位小数；显著列按配对区间', () => {
    const acc = createDealStats([2]);
    const key = scenarioKey({ level: null, suit: 'overall', role: 'overall' });
    acc.scenarios.get(key)!.pts = {
      n: 100, sumD: 123.4, sumD2: 160, pos: 100, neg: 0, zero: 0,
    };
    const row = ptsScenarioRows(acc, [2])[0];
    expect(row.cells).toEqual(['总体', '+1.234（+123.4/100）', 'A']);
    expect(row.tints[2]).toBe('A');
  });

  it('n<2 时显著性为 —；负值保留负号', () => {
    const acc = createDealStats([2]);
    const key = scenarioKey({ level: null, suit: 'overall', role: 'overall' });
    acc.scenarios.get(key)!.pts = {
      n: 1, sumD: -12.34, sumD2: 152.3, pos: 0, neg: 1, zero: 0,
    };
    const row = ptsScenarioRows(acc, [2])[0];
    expect(row.cells).toEqual(['总体', '-12.340（-12.3/1）', '—']);
  });
});

describe('probe 受限样本表', () => {
  it('tier/pts 行可改用 probeScenarios 作分母', () => {
    const acc = createDealStats([2]);
    const key = scenarioKey({ level: null, suit: 'overall', role: 'overall' });
    acc.scenarios.get(key)!.tier = { n: 10, a: 6, b: 3, draw: 1 };
    acc.probeScenarios.get(key)!.tier = { n: 2, a: 2, b: 0, draw: 0 };
    const row = tierScenarioRows(acc, [2], acc.probeScenarios)[0];
    expect(row.cells).toEqual([
      '总体（核心）',
      '1.0000（2/2）',
      '0.0000（0/2）',
      '0.0000（0/2）',
      '不显著',
    ]);
    const ptsRow = ptsScenarioRows(acc, [2], acc.probeScenarios)[0];
    expect(ptsRow.cells).toEqual(['总体', '—', '—']);
  });
});

describe('小局分析表', () => {
  it('胜率行改名；只有胜率类指标带显著性，其余为 —', () => {
    const acc = createDealStats([2]);
    // 两副 A 通吃的小局，给逐副配对桶两个观测。
    addDeal(acc, [triple(0, 40, 120, 40, { ab: true, ba: false })], 0);
    addDeal(acc, [triple(0, 40, 120, 40, { ab: true, ba: false })], 1);
    const rows = comparisonRows(acc, [2]);
    const byLabel = new Map(rows.map(r => [r.label, r]));
    expect(byLabel.get('胜率')!.sig).toBe('A');
    expect(byLabel.get('胜率')!.sigTint).toBe('A');
    expect(byLabel.get('台上胜率')!.sig).toBe('A');
    expect(byLabel.get('台下胜率')!.sig).toBe('A');
    expect(byLabel.get('台上 2 胜率')!.sig).toBe('A');
    expect(byLabel.get('台上平均失分')!.sig).toBe('—');
    expect(byLabel.get('抠底频率')!.sig).toBe('—');
    expect(rows.some(r => r.label === '小局胜率（80 分口径，A/B 腿）')).toBe(false);
  });

  it('胜率行分母只含 AB/BA（2 × 三元组）', () => {
    const acc = oneDealStats();
    const rows = comparisonRows(acc, [2]);
    const first = rows.find(r => r.label === '胜率')!;
    expect(first.a).toContain('/8');
    expect(first.b).toContain('/8');
  });

  it('只展开请求的等级', () => {
    const acc = oneDealStats();
    const rows = comparisonRows(acc, [2, 5]);
    expect(rows.some(r => r.label === '台上 2 胜率')).toBe(true);
    expect(rows.some(r => r.label === '台上 5 胜率')).toBe(true);
    expect(rows.some(r => r.label === '台上 3 胜率')).toBe(false);
  });
});

describe('报告口径标签', () => {
  it('主结论用单侧名义下界 + 序贯判据；表头与脚注标名义', () => {
    const acc = oneDealStats();
    const outcome = sequentialSignificance(5135, 4865, 0, 10000, 3.32, Z_ONE_SIDED);
    const probeStats = {
      ...emptyProbeStats(),
      affectedDeals: 10000, dealA: 5135, dealB: 4865, dealDraw: 0,
      affectedTriples: 10000, tripleA: 6000, tripleB: 4000,
    };
    const logs: string[] = [];
    const spy = vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(' '));
    });
    try {
      printDealReport({
        nameA: 'A', nameB: 'B', seed: '0x1', elapsedMs: 0,
        levels: [2], declarerSeats: [0], targetDeals: 10000,
        outcome,
        significance: {
          zc: 3.32, looks: 9, alphaOneSided: 0.01, sides: 1, nominalZ: Z_ONE_SIDED,
        },
        verdict: 'A 领先但未达显著',
        stats: acc,
        color: false,
        probe: {
          module: 'probe', name: null, skipLegs: false, stats: probeStats,
          significance: probeSignificance(probeStats, 3.32, Z_ONE_SIDED),
          looks: 7,
        },
      });
    } finally {
      spy.mockRestore();
    }
    const text = logs.join('\n');
    expect(text).toContain('单侧 99% 下界（名义）');
    expect(text).toContain('p̂_aff(A)=0.5135');
    expect(text).toContain('序贯判据: zc=3.320');
    expect(text).toContain('K=7');
    expect(text).toContain('K=9');
    expect(text).toContain('单侧 99%显著性（名义）');
    expect(text).toContain('（诊断，名义）');
    expect(text).toContain('注：场景表为逐场景、未做多重校正的名义单侧 99%');
    expect(text).toContain('leader=');
    expect(text).toContain('p̂=0.5135');
    expect(text).not.toContain('99% CI 下界=');
  });

  it('主结论在前并按口径取数；全场景块独立标题；probe K 不借用全局 looks', () => {
    const acc = oneDealStats();
    const outcome = sequentialSignificance(5135, 4865, 0, 10000, 3.32, Z_ONE_SIDED);
    const probeStats = {
      ...emptyProbeStats(),
      affectedDeals: 500, dealA: 300, dealB: 200, dealDraw: 0,
      affectedTriples: 500, tripleA: 300, tripleB: 200,
    };
    const logs: string[] = [];
    const spy = vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(' '));
    });
    try {
      printDealReport({
        nameA: 'A', nameB: 'B', seed: '0x1', elapsedMs: 0,
        levels: [2], declarerSeats: [0], targetDeals: 10000,
        outcome,
        significance: {
          zc: 3.32, looks: 9, alphaOneSided: 0.01, sides: 1, nominalZ: Z_ONE_SIDED,
        },
        verdict: 'A（A）显著优于对方',
        stats: acc,
        color: false,
        probe: {
          module: 'probe', name: 'cond', skipLegs: false, stats: probeStats,
          significance: probeSignificance(probeStats, 2.9, Z_ONE_SIDED),
          looks: 5,
          reportScope: 'probe',
        },
      });
    } finally {
      spy.mockRestore();
    }
    const text = logs.join('\n');
    const iMain = text.indexOf('主结论（报告口径：probe·受影响发牌）');
    const iFull = text.indexOf('全场景数据（全样本，仅供参考）');
    const iDetail = text.indexOf('probe 统计（判据：受影响发牌）');
    expect(iMain).toBeGreaterThan(-1);
    expect(iFull).toBeGreaterThan(iMain);
    expect(iDetail).toBeGreaterThan(iFull);
    const mainBlock = text.slice(iMain, iFull);
    expect(mainBlock).toContain('A（A）显著优于对方');
    expect(mainBlock).toContain('leader=A  p̂_aff(A)=0.6000');
    expect(mainBlock).toContain('(n=500)');
    expect(mainBlock).toContain('zc=2.900  K=5');
    const fullBlock = text.slice(iFull, iDetail);
    expect(fullBlock).toContain('leader=A  p̂=0.5135');
    expect(fullBlock).toContain('(n=10000)');
    expect(fullBlock).toContain('zc=3.320  K=9');
    expect(text).toContain('受影响发牌: 500/1（50000.00%）');
  });

  it('reportScope=global：主结论标题标全场景，仍展示 probe 明细与全场景块', () => {
    const acc = oneDealStats();
    const outcome = sequentialSignificance(95, 3, 2, 100, 2.3263, Z_ONE_SIDED);
    const probeStats = {
      ...emptyProbeStats(),
      affectedDeals: 2, dealA: 2, dealB: 0, dealDraw: 0,
      affectedTriples: 2, tripleA: 2, tripleB: 0,
    };
    const logs: string[] = [];
    const spy = vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(' '));
    });
    try {
      printDealReport({
        nameA: 'A', nameB: 'B', seed: '0x1', elapsedMs: 0,
        levels: [2], declarerSeats: [0], targetDeals: 100,
        outcome,
        significance: {
          zc: 2.3263, looks: 1, alphaOneSided: 0.01, sides: 1, nominalZ: Z_ONE_SIDED,
        },
        verdict: 'A（A）显著优于对方',
        stats: acc,
        color: false,
        probe: {
          module: 'probe', name: null, skipLegs: false, stats: probeStats,
          significance: probeSignificance(probeStats, 2.3263, Z_ONE_SIDED),
          looks: 3,
          reportScope: 'global',
        },
      });
    } finally {
      spy.mockRestore();
    }
    const text = logs.join('\n');
    expect(text).toContain('主结论（报告口径：全场景）: A（A）显著优于对方');
    expect(text).toContain('全场景数据（全样本，仅供参考）:');
    expect(text).toContain('probe 统计（判据：受影响发牌）: probe');
    expect(text).not.toContain('主结论（报告口径：probe·受影响发牌）');
    expect(text).not.toContain('受限样本');
  });

  it('冻结与 probe-extra-cap：头部标实际发牌、全场景块注明冻结于 max-deals', () => {
    const acc = oneDealStats();
    const outcome = sequentialSignificance(60, 40, 0, 100, 3.0, Z_ONE_SIDED);
    const probeStats = {
      ...emptyProbeStats(),
      affectedDeals: 12, dealA: 8, dealB: 4, dealDraw: 0,
      affectedTriples: 12, tripleA: 8, tripleB: 4,
    };
    const logs: string[] = [];
    const spy = vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(' '));
    });
    try {
      printDealReport({
        nameA: 'A', nameB: 'B', seed: '0x1', elapsedMs: 0,
        levels: [2], declarerSeats: [0], targetDeals: 200,
        actualDeals: 200, frozenAtDeals: 100,
        outcome,
        significance: {
          zc: 3.0, looks: 5, alphaOneSided: 0.01, sides: 1, nominalZ: Z_ONE_SIDED,
        },
        verdict: 'A（A）领先但未达显著（达到额外发牌上限，受影响上限未到）',
        stats: acc,
        color: false,
        probe: {
          module: 'probe', name: null, skipLegs: false, stats: probeStats,
          significance: probeSignificance(probeStats, 2.8, Z_ONE_SIDED),
          looks: 4,
          reportScope: 'probe',
          stopTrigger: 'probe-extra-cap',
        },
      });
    } finally {
      spy.mockRestore();
    }
    const text = logs.join('\n');
    expect(text).toContain('发牌: 200 副（目标 200 副；全场景冻结于 100 副）');
    expect(text).toContain('（达到额外发牌上限，受影响上限未到）');
    expect(text).toContain('全场景统计冻结于 100 副');
    expect(text).toContain('受影响发牌: 12/200（6.00%）');
  });

  it('probe-inert（s=0）：报告口径 probe，无实际改牌时 p̂_aff 记 —', () => {
    const acc = oneDealStats();
    const outcome = sequentialSignificance(0, 0, 0, 0, 2.3263, Z_ONE_SIDED);
    const probeStats = emptyProbeStats();
    const logs: string[] = [];
    const spy = vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(' '));
    });
    try {
      printDealReport({
        nameA: 'A', nameB: 'B', seed: '0x1', elapsedMs: 0,
        levels: [2], declarerSeats: [0], targetDeals: 10,
        outcome,
        significance: {
          zc: 2.3263, looks: 1, alphaOneSided: 0.01, sides: 1, nominalZ: Z_ONE_SIDED,
        },
        verdict: 's=0：前 10 副无/几乎无实际改牌，提前停止',
        stats: acc,
        color: false,
        probe: {
          module: 'probe', name: null, skipLegs: false, stats: probeStats,
          significance: probeSignificance(probeStats, 2.3263, Z_ONE_SIDED),
          looks: 0,
          reportScope: 'probe',
          stopTrigger: 'probe-inert',
        },
      });
    } finally {
      spy.mockRestore();
    }
    const text = logs.join('\n');
    expect(text).toContain('主结论（报告口径：probe·受影响发牌）');
    expect(text).toContain('s=0：前 10 副无/几乎无实际改牌，提前停止');
    expect(text).toContain('p̂_aff(A)=—');
    expect(text).toContain('K=0');
    expect(text).toContain('尚无实际改牌');
  });
});

describe('单侧场景显著性', () => {
  it('净升级：z=2.3263 单侧显著而双侧 99% 不显著（62/100）', () => {
    const acc = createDealStats([2]);
    const key = scenarioKey({ level: null, suit: 'overall', role: 'overall' });
    acc.scenarios.get(key)!.tier = { n: 100, a: 62, b: 38, draw: 0 };
    expect(tierScenarioRows(acc, [2])[0].cells[4]).toBe('A');
  });

  it('得分差：单侧名义 99%（mean=0.5, sd=0.2 → lower>0）', () => {
    const acc = createDealStats([2]);
    const key = scenarioKey({ level: null, suit: 'overall', role: 'overall' });
    acc.scenarios.get(key)!.pts = {
      n: 100, sumD: 50, sumD2: 425, pos: 50, neg: 50, zero: 0,
    };
    expect(ptsScenarioRows(acc, [2])[0].cells[2]).toBe('A');
  });
});

describe('子场景 B 显著提示', () => {
  it('列出非核心两张表的 B 显著项；核心与 80 分指标不计入', () => {
    const acc = createDealStats([2]);
    // 核心 B 显著：不计入子场景列表。
    acc.scenarios.get(scenarioKey({ level: null, suit: 'overall', role: 'overall' }))!.tier =
      { n: 100, a: 38, b: 62, draw: 0 };
    // 无主 B 显著（净升级）。
    acc.scenarios.get(scenarioKey({ level: null, suit: 'nt', role: 'overall' }))!.tier =
      { n: 100, a: 38, b: 62, draw: 0 };
    // 庄家得分差 B 显著。
    acc.scenarios.get(scenarioKey({ level: null, suit: 'overall', role: 'declarer' }))!.pts = {
      n: 10, sumD: -10, sumD2: 10, pos: 0, neg: 10, zero: 0,
    };
    const list = findSubScenarioBSignificant(acc, [2]);
    expect(list.map(b => `${b.table}:${b.label}`)).toEqual([
      'pts:庄家',
      'tier:无主',
    ]);
  });

  it('报告结论提示存在 B 显著子场景且标不可采纳', () => {
    const acc = createDealStats([2, 5]);
    acc.scenarios.get(scenarioKey({ level: null, suit: 'overall', role: 'overall' }))!.tier =
      { n: 100, a: 95, b: 3, draw: 2 };
    acc.scenarios.get(scenarioKey({ level: 2, suit: 'nt', role: 'overall' }))!.tier =
      { n: 100, a: 38, b: 62, draw: 0 };
    const logs: string[] = [];
    const spy = vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(' '));
    });
    try {
      printDealReport({
        nameA: 'A', nameB: 'B', seed: '0x1', elapsedMs: 0,
        levels: [2, 5], declarerSeats: [0], targetDeals: 100,
        outcome: sequentialSignificance(95, 3, 2, 100, 2.3263, Z_ONE_SIDED),
        significance: {
          zc: 2.3263, looks: 1, alphaOneSided: 0.01, sides: 1, nominalZ: Z_ONE_SIDED,
        },
        verdict: 'A（A）显著优于对方',
        stats: acc,
        color: false,
      });
    } finally {
      spy.mockRestore();
    }
    const text = logs.join('\n');
    expect(text).toContain('子场景存在 B 显著');
    expect(text).toContain('得分差');
    expect(text).toContain('不满足「采纳不能有 B 显著」');
  });
});
