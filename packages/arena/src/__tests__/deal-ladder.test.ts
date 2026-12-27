import { describe, it, expect } from 'vitest';
import { createDealStats, scenarioKey } from '../deal-arena.js';
import type { DealStats } from '../deal-arena.js';
import { ProgressLines } from '../progress.js';
import {
  dealOutcome, runDealLadder, verdictOf, shouldStopAfterCheck,
} from '../deal-ladder.js';
import type { DealLadderState, ProbeCheckpointResult, ProbeStatus } from '../deal-ladder.js';
import type { ProbeStop } from '../probe-clock.js';
import {
  DEAL_UNTIL_ZC, firstTargetDeals, planUntilGrids,
} from '../deal-until-grid.js';
import type { DealUntilPlan } from '../deal-until-grid.js';

function pStatus(affectedDeals: number, pHat = 0.5, significant = false): ProbeStatus {
  return {
    leader: affectedDeals > 0 ? 'A' : null, pHat, ciLower: pHat - 0.01,
    significant, affectedDeals, acceptedDeals: 0, scoreA: affectedDeals * pHat,
  };
}

function tick(
  checkpoint: number, stopKind: ProbeStop['kind'] | null = null, affectedDeals = checkpoint,
  pHat = 0.6,
): ProbeCheckpointResult {
  const stop: ProbeStop | null = stopKind === null ? null : {
    kind: stopKind,
    snapshot: {
      affectedDeals, probe: {} as never, probeScenarios: new Map(),
    },
    testedAt: affectedDeals, plannedAt: checkpoint, leftoverRecheck: false,
  };
  return { checkpoint, status: pStatus(affectedDeals, pHat, stopKind === 'positive'), stop };
}

/** 按累计胜场函数切出一个 batch 的统计（statsWith 的 delta）。 */
function batchFromCum(
  start: number,
  end: number,
  cumWins: (t: number) => number,
  probe?: { r: number; pA: number },
): DealStats {
  const w = cumWins(end) - cumWins(start);
  const count = end - start;
  const s = statsWith(w, count - w, 0);
  if (probe) {
    const affE = Math.floor(end * probe.r);
    const affS = Math.floor(start * probe.r);
    const aE = Math.floor(end * probe.r * probe.pA);
    const aS = Math.floor(start * probe.r * probe.pA);
    s.probe = {
      ...s.probe,
      affectedDeals: affE - affS,
      dealA: aE - aS,
      dealB: (affE - aE) - (affS - aS),
      dealDraw: 0,
    };
  }
  return s;
}

/** 固定比例的累计胜场函数。 */
function flatRate(p: number): (t: number) => number {
  return t => Math.floor(t * p);
}

/** M 处切换比例的累计胜场函数（M 前 p1，之后 p2）。 */
function splitRate(m: number, p1: number, p2: number): (t: number) => number {
  const base = Math.floor(m * p1);
  return t => (t <= m ? Math.floor(t * p1) : base + Math.floor((t - m) * p2));
}

/** 构造一副只带发牌口径计数的统计。 */
function statsWith(wonA: number, wonB: number, drawn: number): DealStats {
  const s = createDealStats([2]);
  s.acceptedDeals = wonA + wonB + drawn;
  s.dealOutcome = { n: s.acceptedDeals, a: wonA, b: wonB, draw: drawn };
  s.overall.outcome = { n: wonA + wonB + drawn, a: wonA, b: wonB, draw: drawn };
  // 核心场景得分差：每副 A 胜 +1 / B 胜 -1 / 平 0；与净升级同向时可作为显著门控。
  const core = s.scenarios.get(scenarioKey({ level: null, suit: 'overall', role: 'overall' }))!;
  core.pts = {
    n: s.acceptedDeals, sumD: wonA - wonB, sumD2: wonA + wonB,
    pos: wonA, neg: wonB, zero: drawn,
  };
  s.handsPlayed = 12 * s.acceptedDeals;
  return s;
}

function sink(): { lines: ProgressLines; out: string[] } {
  const out: string[] = [];
  return {
    lines: new ProgressLines(false, {
      write: (s): void => { out.push(s); },
      log: (s): void => { out.push(s); },
    }),
    out,
  };
}

describe('发牌口径显著性', () => {
  it('平局折 0.5：3 胜 1 负 2 平 → p̂ = 4/6', () => {
    const r = dealOutcome(statsWith(3, 1, 2));
    expect(r.pHat).toBeCloseTo(4 / 6, 12);
    expect(r.n).toBe(6);
    expect(r.leader).toBe('A');
  });

  it('shouldStopAfterCheck：显著且达最小样本', () => {
    const acc = statsWith(100, 10, 0);
    const r = dealOutcome(acc);
    expect(r.significant).toBe(true);
    expect(shouldStopAfterCheck(r, acc, 110)).toBe(true);
    expect(shouldStopAfterCheck(r, acc, 111)).toBe(false);
  });
});

describe('probe-aware 早停', () => {
  it('probe sticky 行成对展示改牌/全局（单行）', async () => {
    const { lines, out } = sink();
    const acc = createDealStats([2]);
    const state: DealLadderState = { acc, outcome: dealOutcome(acc), target: 0, interrupted: false, history: [] };
    await runDealLadder(
      { workers: 1, minDeals: 50, stepDeals: 10, maxDeals: 50, untilSignificant: false },
      state,
      {
        runBatch: async (_start, count) => statsWith(0, 0, count),
        elapsedMs: () => 0,
        lines,
        probeStatus: () => ({
          leader: 'A', pHat: 0.6, ciLower: 0.45, significant: false,
          affectedDeals: 3, acceptedDeals: 20, scoreA: 1.5,
        }),
      },
    );
    const text = out.join('\n');
    expect(text).toContain('发牌 50 副');
    expect(text).not.toContain('有效发牌');
    expect(text).toContain('改牌 3 副（15.00%）');
    expect(text).toContain('leader=A/— p̂=0.6000/0.5000');
    expect(text).toContain('99% CI 下界=0.4500/0.5000');
    expect(text).toContain('未显著/未显著（改牌/全局）');
  });

  it('尚无改牌时改牌侧记 —', async () => {
    const { lines, out } = sink();
    const acc = createDealStats([2]);
    const state: DealLadderState = { acc, outcome: dealOutcome(acc), target: 0, interrupted: false, history: [] };
    await runDealLadder(
      { workers: 1, minDeals: 25, stepDeals: 25, maxDeals: 25, untilSignificant: false },
      state,
      {
        runBatch: async (_start, count) => statsWith(0, 0, count),
        elapsedMs: () => 0,
        lines,
        probeStatus: () => ({
          leader: null, pHat: 0.5, ciLower: 0.5, significant: false,
          affectedDeals: 0, acceptedDeals: 25, scoreA: 0,
        }),
      },
    );
    const text = out.join('\n');
    expect(text).toContain('改牌 0 副（0.00%）');
    expect(text).toContain('leader=—/— p̂=—/0.5000');
    expect(text).toContain('—/未显著（改牌/全局）');
  });

  it('非 until 进度目标：min→max，无动态重估', async () => {
    const { lines, out } = sink();
    const acc = createDealStats([2]);
    const state: DealLadderState = { acc, outcome: dealOutcome(acc), target: 0, interrupted: false, history: [] };
    await runDealLadder(
      { workers: 1, minDeals: 20, stepDeals: 10, maxDeals: 1000, untilSignificant: false },
      state,
      {
        runBatch: async (_start, count) => statsWith(0, 0, count),
        elapsedMs: () => 0,
        lines,
        probeStatus: () => ({
          leader: 'A', pHat: 0.55, ciLower: 0.4, significant: false,
          affectedDeals: 2, acceptedDeals: 20, scoreA: 1.1,
        }),
      },
    );
    const text = out.join('\n');
    expect(text).not.toContain('目标调整:');
    expect(state.target).toBe(1000);
    expect(state.acc.acceptedDeals).toBe(1000);
  });
});

describe('样本阶梯控制流', () => {
  it('首次检查不显著 → 目标上调；随后显著 → 立即停，不跑满上限', async () => {
    const { lines } = sink();
    const acc = createDealStats([2]);
    const state: DealLadderState = { acc, outcome: dealOutcome(acc), target: 0, interrupted: false, history: [] };
    let calls = 0;
    await runDealLadder(
      { workers: 1, minDeals: 20, stepDeals: 10, maxDeals: 1000, untilSignificant: false },
      state,
      {
        runBatch: async (_start, count) => {
          calls += 1;
          // 第一批不显著；之后显著。
          return calls === 1 ? statsWith(0, 0, count) : statsWith(count * 9, count, 0);
        },
        elapsedMs: () => 0,
        lines,
      },
    );
    expect(state.acc.acceptedDeals).toBeLessThan(1000);
    expect(state.acc.acceptedDeals).toBeGreaterThanOrEqual(20);
    expect(dealOutcome(state.acc).significant).toBe(true);
  });

  it('全平局：不显著，跑到上限后停', async () => {
    const { lines } = sink();
    const acc = createDealStats([2]);
    const state: DealLadderState = { acc, outcome: dealOutcome(acc), target: 0, interrupted: false, history: [] };
    await runDealLadder(
      { workers: 1, minDeals: 10, stepDeals: 5, maxDeals: 20, untilSignificant: false },
      state,
      {
        runBatch: async (_start, count) => statsWith(0, 0, count),
        elapsedMs: () => 0,
        lines,
      },
    );
    expect(state.acc.acceptedDeals).toBe(20);
    expect(dealOutcome(state.acc).significant).toBe(false);
  });

  it('进度行：无中止不写已结算；有中止写（已中止 x 小局）；不写三元组', async () => {
    const run = async (abortedHands: number): Promise<string> => {
      const { lines, out } = sink();
      const acc = createDealStats([2]);
      const state: DealLadderState = { acc, outcome: dealOutcome(acc), target: 0, interrupted: false, history: [] };
      await runDealLadder(
        { workers: 1, minDeals: 25, stepDeals: 25, maxDeals: 25, untilSignificant: false },
        state,
        {
          runBatch: async (_start, count) => {
            const s = statsWith(0, 0, count);
            s.abortedHands = abortedHands;
            return s;
          },
          elapsedMs: () => 0,
          lines,
        },
      );
      return out.join('\n');
    };

    const clean = await run(0);
    expect(clean).not.toContain('已结算');
    expect(clean).not.toContain('已中止');
    expect(clean).not.toContain('三元组');

    const aborted = await run(3);
    expect(aborted).toContain('（已中止 3 小局）');
    expect(aborted).not.toContain('三元组');
  });

  it('进度行每 100 副刷新一次，不再每 25 副', async () => {
    const { lines, out } = sink();
    const acc = createDealStats([2]);
    const state: DealLadderState = { acc, outcome: dealOutcome(acc), target: 0, interrupted: false, history: [] };
    await runDealLadder(
      { workers: 1, minDeals: 300, stepDeals: 250, maxDeals: 300, untilSignificant: false },
      state,
      {
        runBatch: async (_start, count) => statsWith(0, 0, count),
        elapsedMs: () => 0,
        lines,
      },
    );
    const text = out.join('\n');
    expect(text).toContain('发牌 100 副 | 进度');
    expect(text).toContain('发牌 200 副 | 进度');
    expect(text).not.toContain('发牌 25 副');
    expect(text).not.toContain('发牌 50 副');
    expect(text).not.toContain('发牌 75 副');
  });

  it('min-deals 前只在总副数 step 格点输出参考行，不判定显著性', async () => {
    const { lines, out } = sink();
    const acc = createDealStats([2]);
    const state: DealLadderState = { acc, outcome: dealOutcome(acc), target: 0, interrupted: false, history: [] };
    await runDealLadder(
      { workers: 1, minDeals: 300, stepDeals: 250, maxDeals: 300, untilSignificant: false },
      state,
      {
        runBatch: async (_start, count) => statsWith(0, 0, count),
        elapsedMs: () => 0,
        lines,
      },
    );
    const linesWithLeader = out.filter(l => l.includes('leader='));
    expect(linesWithLeader).toHaveLength(2);
    expect(linesWithLeader[0]).toContain('发牌 250 副');
    expect(linesWithLeader[0]).toContain('参考（未判定）');
    expect(linesWithLeader[0]).not.toContain('显著');
    expect(linesWithLeader[1]).toContain('发牌 300 副');
    expect(linesWithLeader[1]).toContain('未显著，继续');
    expect(state.history.map(h => h.n)).toEqual([300]);
  });

  it('min-deals 前强显著也不判定、不早停；到 min 边界才判', async () => {
    const { lines, out } = sink();
    const acc = createDealStats([2]);
    const state: DealLadderState = { acc, outcome: dealOutcome(acc), target: 0, interrupted: false, history: [] };
    await runDealLadder(
      { workers: 1, minDeals: 30, stepDeals: 10, maxDeals: 50, untilSignificant: false },
      state,
      {
        runBatch: async (_start, count) =>
          statsWith(count - Math.ceil(count * 0.1), Math.ceil(count * 0.1), 0),
        elapsedMs: () => 0,
        lines,
      },
    );
    expect(state.acc.acceptedDeals).toBe(30);
    expect(state.stopTrigger).toBe('global-positive');
    const ref = out.filter(l => l.includes('参考（未判定）'));
    expect(ref.length).toBeGreaterThanOrEqual(2);
    expect(ref[0]).toContain('发牌 10 副');
    expect(ref[1]).toContain('发牌 20 副');
    expect(ref.every(l => !l.includes('★'))).toBe(true);
    expect(state.history.map(h => h.n)).toEqual([30]);
  });
});

describe('目标与进度（非 until）', () => {
  it('最小样本边界显著 → 恰在下限停止，不等下一个 step 检查点', async () => {
    const { lines } = sink();
    const acc = createDealStats([2]);
    const state: DealLadderState = { acc, outcome: dealOutcome(acc), target: 0, interrupted: false, history: [] };
    await runDealLadder(
      { workers: 1, minDeals: 25, stepDeals: 10, maxDeals: 100, untilSignificant: false },
      state,
      {
        // 每批都返回恰好 count 副、九成 A 胜（statsWith 的 acceptedDeals = 三参之和）。
        runBatch: async (_start, count) =>
          statsWith(count - Math.ceil(count * 0.1), Math.ceil(count * 0.1), 0),
        elapsedMs: () => 0,
        lines,
      },
    );
    expect(state.acc.acceptedDeals).toBe(25);
    expect(dealOutcome(state.acc).significant).toBe(true);
  });
});

describe('until-significant 固定网格', () => {
  function untilState(): DealLadderState {
    const acc = createDealStats([2]);
    return {
      acc, outcome: dealOutcome(acc), target: 0, interrupted: false, history: [],
      stopReason: null, primaryGrid: null,
    };
  }

  it('M 处 B 领先 → 立即停 inconclusive-b-leads', async () => {
    const { lines, out } = sink();
    const state = untilState();
    await runDealLadder(
      { workers: 1, minDeals: 1000, stepDeals: 1000, maxDeals: 8000, untilSignificant: true, zc: DEAL_UNTIL_ZC, nominalZ: 2.3263 },
      state,
      {
        runBatch: async (start, count) => batchFromCum(start, start + count, flatRate(0.3)),
        elapsedMs: () => 0,
        lines,
      },
    );
    expect(state.acc.acceptedDeals).toBe(1000);
    expect(state.stopReason).toBe('inconclusive-b-leads');
    expect(state.history).toEqual([]);
    expect(out.join('\n')).toContain('无法分辨');
  });

  it('M 处平局 → 立即停 inconclusive-tie', async () => {
    const { lines } = sink();
    const state = untilState();
    await runDealLadder(
      { workers: 1, minDeals: 1000, stepDeals: 1000, maxDeals: 8000, untilSignificant: true, zc: DEAL_UNTIL_ZC, nominalZ: 2.3263 },
      state,
      {
        runBatch: async (_start, count) => statsWith(0, 0, count),
        elapsedMs: () => 0,
        lines,
      },
    );
    expect(state.acc.acceptedDeals).toBe(1000);
    expect(state.stopReason).toBe('inconclusive-tie');
    expect(state.history).toEqual([]);
  });

  it('probe A_pre=0 → 立即停 inconclusive-no-affected', async () => {
    const { lines, out } = sink();
    const state = untilState();
    await runDealLadder(
      { workers: 1, minDeals: 1000, stepDeals: 1000, maxDeals: 8000, untilSignificant: true, zc: DEAL_UNTIL_ZC, nominalZ: 2.3263 },
      state,
      {
        runBatch: async (start, count) => batchFromCum(start, start + count, flatRate(0.53)),
        elapsedMs: () => 0,
        lines,
        probeStatus: () => pStatus(0),
        probePoll: () => [],
      },
    );
    expect(state.acc.acceptedDeals).toBe(1000);
    expect(state.stopReason).toBe('inconclusive-no-affected');
    expect(state.stopTrigger).toBe('probe-inert');
    expect(out.join('\n')).toContain('无法分辨');
  });

  it('主网格被 max-deals 裁空 → 立即停 inconclusive-grid-empty', async () => {
    const { lines } = sink();
    const state = untilState();
    let plan: DealUntilPlan | null = null;
    await runDealLadder(
      { workers: 1, minDeals: 1000, stepDeals: 1000, maxDeals: 1500, untilSignificant: true, zc: DEAL_UNTIL_ZC, nominalZ: 2.3263 },
      state,
      {
        runBatch: async (start, count) => batchFromCum(start, start + count, flatRate(0.51)),
        elapsedMs: () => 0,
        lines,
        onUntilPlan: p => { plan = p; },
      },
    );
    expect(state.acc.acceptedDeals).toBe(1000);
    expect(state.stopReason).toBe('inconclusive-grid-empty');
    expect(state.primaryGrid).toBe('global');
    expect(plan).not.toBeNull();
    expect(plan!.global.d).toBeNull();
    expect(plan!.global.checkpoints).toEqual([]);
  });

  it('强效应在 M 边界检查点立即判显著（grid 首点 = min-deals）', async () => {
    const { lines, out } = sink();
    const state = untilState();
    await runDealLadder(
      { workers: 1, minDeals: 1000, stepDeals: 1000, maxDeals: 8000, untilSignificant: true, zc: DEAL_UNTIL_ZC, nominalZ: 2.3263 },
      state,
      {
        runBatch: async (start, count) => batchFromCum(start, start + count, flatRate(0.7)),
        elapsedMs: () => 0,
        lines,
      },
    );
    expect(state.acc.acceptedDeals).toBe(1000);
    expect(state.stopReason).toBe('significant');
    expect(state.stopTrigger).toBe('global-positive');
    expect(state.primaryGrid).toBe('global');
    expect(state.target).toBe(2000);
    expect(out.join('\n')).toContain('直接采用主网格终点');
  });

  it('后续检查点显著即停（p 在 M 后上升）', async () => {
    const { lines } = sink();
    const state = untilState();
    let plan: DealUntilPlan | null = null;
    await runDealLadder(
      { workers: 1, minDeals: 1000, stepDeals: 1000, maxDeals: 8000, untilSignificant: true, zc: DEAL_UNTIL_ZC, nominalZ: 2.3263 },
      state,
      {
        runBatch: async (start, count) =>
          batchFromCum(start, start + count, splitRate(1000, 0.53, 0.6)),
        elapsedMs: () => 0,
        lines,
        onUntilPlan: p => { plan = p; },
      },
    );
    expect(state.acc.acceptedDeals).toBe(1500);
    expect(state.stopReason).toBe('significant');
    expect(state.stopTrigger).toBe('global-positive');
    expect(plan!.global.d).toBe(3000);
    expect(plan!.global.checkpoints).toHaveLength(16);
    expect(plan!.global.endpoint).toBe(6000);
    expect(state.history.map(h => h.n)).toContain(1500);
  });

  it('后续检查点 B 显著 → 有害停止', async () => {
    const { lines } = sink();
    const state = untilState();
    await runDealLadder(
      { workers: 1, minDeals: 1000, stepDeals: 1000, maxDeals: 8000, untilSignificant: true, zc: DEAL_UNTIL_ZC, nominalZ: 2.3263 },
      state,
      {
        runBatch: async (start, count) =>
          batchFromCum(start, start + count, splitRate(1000, 0.53, 0.1)),
        elapsedMs: () => 0,
        lines,
      },
    );
    expect(state.acc.acceptedDeals).toBe(1500);
    expect(state.stopReason).toBe('harmful');
    expect(state.stopTrigger).toBe('global-harmful');
  });

  it('主网格到终点仍未显著 → inconclusive-endpoint；进度两次调整', async () => {
    const { lines, out } = sink();
    const state = untilState();
    const targetsAtStart = new Map<number, number>();
    await runDealLadder(
      { workers: 1, minDeals: 1000, stepDeals: 1000, maxDeals: 8000, untilSignificant: true, zc: DEAL_UNTIL_ZC, nominalZ: 2.3263 },
      state,
      {
        runBatch: async (start, count) => {
          if (!targetsAtStart.has(start)) targetsAtStart.set(start, state.target);
          return batchFromCum(start, start + count, splitRate(1000, 0.53, 0.51));
        },
        elapsedMs: () => 0,
        lines,
      },
    );
    expect(state.acc.acceptedDeals).toBe(6000);
    expect(state.stopReason).toBe('inconclusive-endpoint');
    expect(state.history.map(h => h.n)).toEqual([
      1500, 1800, 2100, 2400, 2700, 3000, 3300, 3600,
      3900, 4200, 4500, 4800, 5100, 5400, 5700, 6000,
    ]);
    // 第一次调整为 zc 推算所需 (d=3000)；到达后调整为终点 6000。
    expect(targetsAtStart.get(1000)).toBe(3000);
    expect(targetsAtStart.get(3000)).toBe(6000);
    const text = out.join('\n');
    expect(text).toContain('目标调整: 1000 → 3000 副');
    expect(text).toContain('目标调整: 3000 → 6000 副');
    // 网格计划不再单独成行；目标调整说明附在 sticky 行尾部。
    expect(text).not.toContain('until-significant 网格');
    const sticky = out.filter(l => l.includes('leader='));
    expect(sticky.every(l => l.includes(' | 目标调整: ') || !l.includes('目标调整:'))).toBe(true);
    expect(sticky.some(l => l.startsWith('发牌 1000 副')
      && l.includes('目标调整: 1000 → 3000 副（主网格全局 zc 推算所需）'))).toBe(true);
    expect(sticky.some(l => l.startsWith('发牌 3000 副')
      && l.includes('目标调整: 3000 → 6000 副（主网格终点）'))).toBe(true);
    // M 后 step-deals 格点继续输出 sticky 行（无格点处也输出，如 2000/4000）。
    expect(sticky.some(l => l.startsWith('发牌 2000 副') && l.includes('未显著'))).toBe(true);
    expect(sticky.some(l => l.startsWith('发牌 4000 副') && l.includes('未显著'))).toBe(true);
    expect(sticky.every(l => !l.includes('参考（未判定）'))).toBe(true);
  });

  it('目标更新点不在 step-deals 整数倍时也输出 sticky 行并带目标调整', async () => {
    const { lines, out } = sink();
    const state = untilState();
    await runDealLadder(
      { workers: 1, minDeals: 1000, stepDeals: 1000, maxDeals: 8000, untilSignificant: true, zc: DEAL_UNTIL_ZC, nominalZ: 2.3263 },
      state,
      {
        runBatch: async (start, count) =>
          batchFromCum(start, start + count, flatRate(0.515), { r: 0.15, pA: 0.56 }),
        elapsedMs: () => 0,
        lines,
        probeStatus: () => pStatus(150, 0.56, false),
        initUntilProbeClock: () => {},
        probePoll: () => (state.acc.acceptedDeals >= 8000
          ? [tick(1200, 'affected-cap', 1200)]
          : []),
      },
    );
    expect(state.primaryGrid).toBe('probe');
    expect(state.stopReason).toBe('inconclusive-endpoint');
    expect(state.acc.acceptedDeals).toBe(8000);
    // target1=4300（非 1000 整数倍）；到达时改为主网格终点 8000 并输出 sticky 行。
    const text = out.join('\n');
    expect(text).not.toContain('until-significant 网格');
    const line4300 = out.find(l => l.startsWith('发牌 4300 副') && l.includes('leader='));
    expect(line4300).toBeDefined();
    expect(line4300).toContain('目标 8000 副');
    expect(line4300).toContain('目标调整: 4300 → 8000 副（主网格终点）');
    expect(line4300).toContain('（改牌/全局）');
    expect(line4300).toContain('未显著/未显著');
  });

  it('max 侧截断：超出上限的格点丢弃并补上限为终点', async () => {
    const { lines } = sink();
    const state = untilState();
    let plan: DealUntilPlan | null = null;
    await runDealLadder(
      { workers: 1, minDeals: 1000, stepDeals: 1000, maxDeals: 4400, untilSignificant: true, zc: DEAL_UNTIL_ZC, nominalZ: 2.3263 },
      state,
      {
        runBatch: async (start, count) =>
          batchFromCum(start, start + count, splitRate(1000, 0.53, 0.51)),
        elapsedMs: () => 0,
        lines,
        onUntilPlan: p => { plan = p; },
      },
    );
    expect(plan!.global.checkpoints[plan!.global.checkpoints.length - 1]).toBe(4400);
    expect(plan!.global.checkpoints).not.toContain(4500);
    expect(state.acc.acceptedDeals).toBe(4400);
    expect(state.stopReason).toBe('inconclusive-endpoint');
  });

  it('step-deals 只影响参考行节奏，不改变判定检查点', async () => {
    const { lines } = sink();
    const state = untilState();
    let plan: DealUntilPlan | null = null;
    await runDealLadder(
      { workers: 1, minDeals: 1000, stepDeals: 7, maxDeals: 8000, untilSignificant: true, zc: DEAL_UNTIL_ZC, nominalZ: 2.3263 },
      state,
      {
        runBatch: async (start, count) =>
          batchFromCum(start, start + count, splitRate(1000, 0.53, 0.6)),
        elapsedMs: () => 0,
        lines,
        onUntilPlan: p => { plan = p; },
      },
    );
    expect(state.acc.acceptedDeals).toBe(1500);
    expect(state.stopReason).toBe('significant');
    expect(plan!.global.checkpoints[0]).toBe(1500);
  });

  it('双网格（probe 为主）：M 处受影响检查点显著即停', async () => {
    const { lines } = sink();
    const state = untilState();
    const initCps: number[][] = [];
    await runDealLadder(
      { workers: 1, minDeals: 1000, stepDeals: 1000, maxDeals: 8000, untilSignificant: true, zc: DEAL_UNTIL_ZC, nominalZ: 2.3263 },
      state,
      {
        runBatch: async (start, count) =>
          batchFromCum(start, start + count, flatRate(0.53), { r: 0.5, pA: 0.6 }),
        elapsedMs: () => 0,
        lines,
        probeStatus: () => pStatus(500, 0.6, true),
        initUntilProbeClock: cps => { initCps.push([...cps]); },
        probePoll: () => (state.acc.acceptedDeals >= 1000
          ? [tick(500, 'positive', 500)]
          : []),
      },
    );
    expect(state.acc.acceptedDeals).toBe(1000);
    expect(state.primaryGrid).toBe('probe');
    expect(state.stopReason).toBe('significant');
    expect(state.stopTrigger).toBe('probe-positive');
    expect(initCps).toEqual([[500, 550, 600, 650, 700, 750, 800, 850, 900, 950, 1000]]);
  });

  it('双网格（全局为主）：顺便网格显著也早停', async () => {
    const { lines } = sink();
    const state = untilState();
    await runDealLadder(
      { workers: 1, minDeals: 1000, stepDeals: 1000, maxDeals: 8000, untilSignificant: true, zc: DEAL_UNTIL_ZC, nominalZ: 2.3263 },
      state,
      {
        runBatch: async (start, count) =>
          batchFromCum(start, start + count, flatRate(0.53), { r: 0.1, pA: 0.55 }),
        elapsedMs: () => 0,
        lines,
        probeStatus: () => pStatus(100, 0.55, false),
        initUntilProbeClock: () => {},
        probePoll: () => (state.acc.acceptedDeals >= 1200
          ? [tick(500, 'positive', 100)]
          : []),
      },
    );
    expect(state.acc.acceptedDeals).toBe(1200);
    expect(state.primaryGrid).toBe('global');
    expect(state.stopReason).toBe('significant');
    expect(state.stopTrigger).toBe('probe-positive');
  });

  it('同一事件全局与 probe 同时触发 → 全局优先', async () => {
    const { lines, out } = sink();
    const state = untilState();
    await runDealLadder(
      { workers: 1, minDeals: 1000, stepDeals: 1000, maxDeals: 8000, untilSignificant: true, zc: DEAL_UNTIL_ZC, nominalZ: 2.3263 },
      state,
      {
        runBatch: async (start, count) =>
          batchFromCum(start, start + count, splitRate(1000, 0.53, 0.6), { r: 0.1, pA: 0.55 }),
        elapsedMs: () => 0,
        lines,
        probeStatus: () => pStatus(100, 0.55, false),
        initUntilProbeClock: () => {},
        probePoll: () => (state.acc.acceptedDeals >= 1500
          ? [tick(500, 'positive', 100)]
          : []),
      },
    );
    expect(state.acc.acceptedDeals).toBe(1500);
    expect(state.stopReason).toBe('significant');
    expect(state.stopTrigger).toBe('global-positive');
    expect(state.probeStop ?? null).toBeNull();
    expect(out.join('\n')).not.toContain('probe 受影响发牌停止判定');
  });

  it('max-deals 冻结全场景，追加到受影响终点即停', async () => {
    const { lines, out } = sink();
    const state = untilState();
    let frozen = 0;
    await runDealLadder(
      { workers: 1, minDeals: 1000, stepDeals: 1000, maxDeals: 2000, untilSignificant: true, zc: DEAL_UNTIL_ZC, nominalZ: 2.3263 },
      state,
      {
        runBatch: async (start, count) =>
          batchFromCum(start, start + count, flatRate(0.53), { r: 0.5, pA: 0.6 }),
        elapsedMs: () => 0,
        lines,
        probeStatus: () => pStatus(500, 0.6, false),
        initUntilProbeClock: () => {},
        probePoll: () => (state.acc.acceptedDeals >= 2075
          ? [tick(1000, 'affected-cap', 1000)]
          : []),
        onGlobalFreeze: () => { frozen += 1; },
      },
    );
    expect(state.primaryGrid).toBe('probe');
    expect(state.frozenAt).toBe(2000);
    expect(frozen).toBe(1);
    expect(state.acc.acceptedDeals).toBe(2075);
    expect(state.stopReason).toBe('inconclusive-endpoint');
    expect(state.target).toBe(2000);
    expect(out.join('\n')).toContain('全场景统计冻结于 2000 副');
  });

  it('追加到 2×max-deals 仍未到终点 → inconclusive-extra-cap（进度 >100%）', async () => {
    const { lines, out } = sink();
    const state = untilState();
    await runDealLadder(
      { workers: 1, minDeals: 1000, stepDeals: 1000, maxDeals: 2000, untilSignificant: true, zc: DEAL_UNTIL_ZC, nominalZ: 2.3263 },
      state,
      {
        runBatch: async (start, count) =>
          batchFromCum(start, start + count, flatRate(0.53), { r: 0.5, pA: 0.6 }),
        elapsedMs: () => 0,
        lines,
        probeStatus: () => pStatus(500, 0.6, false),
        initUntilProbeClock: () => {},
        probePoll: () => [],
      },
    );
    expect(state.frozenAt).toBe(2000);
    expect(state.acc.acceptedDeals).toBe(4000);
    expect(state.stopReason).toBe('inconclusive-extra-cap');
    expect(state.stopTrigger).toBe('probe-extra-cap');
    expect(state.target).toBe(2000);
    expect(out.join('\n')).toContain('进度 105.0%');
  });

  it('主网格与进度换算：firstTargetDeals 钳制在 [min, 终点]', () => {
    const plan = planUntilGrids({
      minDeals: 1000, maxDeals: 8000, zc: DEAL_UNTIL_ZC,
      global: { winsA: 530, winsB: 470, draws: 0, n: 1000 },
      probe: null,
    });
    expect(plan.global.d).toBe(3000);
    expect(firstTargetDeals(plan, 1000)).toBe(3000);
  });
});

describe('序贯 zc 与 history', () => {
  it('dealOutcome：展示用 nominalZ、判定用 zc', () => {
    const acc = statsWith(90, 10, 0);
    const nominal = dealOutcome(acc, 2.3263, 2.3263);
    const strict = dealOutcome(acc, 100, 2.3263);
    expect(nominal.significant).toBe(true);
    expect(strict.significant).toBe(false);
    expect(strict.pHat).toBe(0.9);
    expect(strict.ciLower).toBe(nominal.ciLower);
    expect(strict.decisionLower).toBeLessThan(0.5);
    expect(dealOutcome(acc).significant).toBe(true); // 默认 Z 保持旧行为
  });

  it('verdictOf 的显著判定用 zc（净升级不显著时得分差单独显著不算显著更优）', () => {
    const acc = statsWith(90, 10, 0);
    expect(verdictOf(acc, 'A', 'B', 2.3263, 2.3263)).toContain('显著优于');
    expect(verdictOf(acc, 'A', 'B', 100, 2.3263)).toContain('得分差显著但净升级未显著');
  });

  it('传 zc：检查点不早停，跑到上限；history 记录每个可停检查点', async () => {
    const { lines } = sink();
    const acc = createDealStats([2]);
    const state: DealLadderState = {
      acc, outcome: dealOutcome(acc), target: 0, interrupted: false, history: [],
    };
    await runDealLadder(
      {
        workers: 1, minDeals: 20, stepDeals: 10, maxDeals: 50, untilSignificant: false,
        zc: 100, nominalZ: 2.3263,
      },
      state,
      {
        runBatch: async (_start, count) =>
          statsWith(count - Math.ceil(count * 0.1), Math.ceil(count * 0.1), 0),
        elapsedMs: () => 0,
        lines,
      },
    );
    expect(state.acc.acceptedDeals).toBe(50);
    expect(state.history.map(h => h.n)).toEqual([20, 30, 40, 50]);
    expect(state.history[0].scoreA).toBe(18);
    expect(state.history[3].scoreA).toBe(45);
    expect(dealOutcome(state.acc, 100, 2.3263).significant).toBe(false);
  });

  it('history 记录 probe 累计快照', async () => {
    const { lines } = sink();
    const acc = createDealStats([2]);
    const state: DealLadderState = {
      acc, outcome: dealOutcome(acc), target: 0, interrupted: false, history: [],
    };
    await runDealLadder(
      { workers: 1, minDeals: 25, stepDeals: 25, maxDeals: 25, untilSignificant: false },
      state,
      {
        runBatch: async (_start, count) => statsWith(0, 0, count),
        elapsedMs: () => 0,
        lines,
        probeStatus: () => ({
          leader: 'A', pHat: 0.6, ciLower: 0.45, significant: false,
          affectedDeals: 3, acceptedDeals: 25, scoreA: 2,
        }),
      },
    );
    expect(state.history).toHaveLength(1);
    expect(state.history[0].probe).toEqual({
      n: 3,
      scoreA: 2,
      status: expect.objectContaining({ affectedDeals: 3, acceptedDeals: 25 }),
    });
  });
});

describe('联合停止判据与 probe 时钟钩子', () => {
  function setCorePts(acc: DealStats, d: number): void {
    const key = scenarioKey({ level: null, suit: 'overall', role: 'overall' });
    const n = acc.acceptedDeals;
    acc.scenarios.get(key)!.pts = {
      n, sumD: d * n, sumD2: Math.abs(d) * n,
      pos: d > 0 ? n : 0, neg: d < 0 ? n : 0, zero: d === 0 ? n : 0,
    };
  }

  it('净升级显著但得分差不显著：不早停，跑到上限 deals-cap', async () => {
    const { lines } = sink();
    const acc = createDealStats([2]);
    const state: DealLadderState = { acc, outcome: dealOutcome(acc), target: 0, interrupted: false, history: [] };
    await runDealLadder(
      { workers: 1, minDeals: 20, stepDeals: 10, maxDeals: 60, untilSignificant: false },
      state,
      {
        runBatch: async (_start, count) => {
          const s = statsWith(count - 1, 1, 0);
          const core = s.scenarios.get(scenarioKey({ level: null, suit: 'overall', role: 'overall' }))!;
          core.pts = { n: s.acceptedDeals, sumD: 0, sumD2: s.acceptedDeals, pos: 0, neg: 0, zero: s.acceptedDeals };
          return s;
        },
        elapsedMs: () => 0,
        lines,
      },
    );
    expect(state.acc.acceptedDeals).toBe(60);
    expect(state.stopTrigger).toBe('deals-cap');
    expect(verdictOf(state.acc, 'A', 'B', 2.7, 2.3263)).toContain('净升级显著但得分差未显著');
  });

  it('得分差 B 显著（净升级不显著）→ 早停报有害', async () => {
    const { lines } = sink();
    const acc = createDealStats([2]);
    const state: DealLadderState = { acc, outcome: dealOutcome(acc), target: 0, interrupted: false, history: [] };
    await runDealLadder(
      { workers: 1, minDeals: 20, stepDeals: 10, maxDeals: 100, untilSignificant: false },
      state,
      {
        runBatch: async (_start, count) => {
          const s = statsWith(Math.floor(count / 2), count - Math.floor(count / 2), 0);
          setCorePts(s, -1);
          return s;
        },
        elapsedMs: () => 0,
        lines,
      },
    );
    expect(state.acc.acceptedDeals).toBe(20);
    expect(state.stopTrigger).toBe('global-harmful');
    expect(verdictOf(state.acc, 'A', 'B', 2.7, 2.3263)).toContain('有害');
  });

  it('probe 检查点在总副数格点之间独立判定并停止', async () => {
    const { lines, out } = sink();
    const acc = createDealStats([2]);
    const state: DealLadderState = { acc, outcome: dealOutcome(acc), target: 0, interrupted: false, history: [] };
    let inited = 0;
    await runDealLadder(
      { workers: 1, minDeals: 20, stepDeals: 100, maxDeals: 200, untilSignificant: false },
      state,
      {
        runBatch: async (_start, count) => statsWith(0, 0, count),
        elapsedMs: () => 0,
        lines,
        probeStatus: () => pStatus(10),
        probeOnMinDeals: () => { inited += 1; return { inert: false }; },
        probePoll: () => (state.acc.acceptedDeals >= 50
          ? [tick(50, 'positive', 50)]
          : []),
      },
    );
    expect(inited).toBe(1);
    expect(state.acc.acceptedDeals).toBe(50); // 在 20 与下一个全局格点 100 之间停
    expect(state.stopTrigger).toBe('probe-positive');
    expect(state.probeStop?.kind).toBe('positive');
    expect(state.probeStop?.testedAt).toBe(50);
    expect(out.join('\n')).toContain('probe 受影响发牌停止判定（positive，受影响 50 副）');
    const ci = out.filter(l => l.includes('p̂=0.6000') && l.includes('改牌/全局'));
    expect(ci).toHaveLength(1);
    expect(ci[0]).toContain('发牌 50 副');
    expect(out.indexOf(ci[0])).toBeLessThan(
      out.findIndex(l => l.includes('probe 受影响发牌停止判定')),
    );
  });

  it('probe 非显著格点静默；与全局格点同事件时只输出全局判定行', async () => {
    const { lines, out } = sink();
    const acc = createDealStats([2]);
    const state: DealLadderState = { acc, outcome: dealOutcome(acc), target: 0, interrupted: false, history: [] };
    let polledAtBoundary = false;
    await runDealLadder(
      { workers: 1, minDeals: 20, stepDeals: 10, maxDeals: 40, untilSignificant: false },
      state,
      {
        runBatch: async (_start, count) => statsWith(0, 0, count),
        elapsedMs: () => 0,
        lines,
        probeStatus: () => pStatus(10),
        probeOnMinDeals: () => ({ inert: false }),
        probePoll: () => {
          if (state.acc.acceptedDeals === 20 && !polledAtBoundary) {
            polledAtBoundary = true;
            return [tick(10, null, 10, 0.6123)];
          }
          return [];
        },
      },
    );
    // 非显著 probe 检查点（0.6123）不输出
    expect(out.filter(l => l.includes('p̂=0.6123'))).toHaveLength(0);
    // 本事件照常输出全局判定行（改牌列为 probeStatus 累计值）
    const at20 = out.filter(l => l.includes('发牌 20 副') && l.includes('p̂='));
    expect(at20).toHaveLength(1);
    expect(at20[0]).toContain('p̂=0.5000/0.5000');
    expect(at20[0]).toContain('（改牌/全局）');
    // 10 副处是参考行（不判定）
    const ref = out.filter(l => l.includes('参考（未判定）'));
    expect(ref.some(l => l.includes('发牌 10 副'))).toBe(true);
  });

  it('同一批先后跨过多个非显著 probe 格点静默；affected-cap 输出最后状态后停止', async () => {
    const { lines, out } = sink();
    const acc = createDealStats([2]);
    const state: DealLadderState = { acc, outcome: dealOutcome(acc), target: 0, interrupted: false, history: [] };
    let crossed = false;
    await runDealLadder(
      { workers: 1, minDeals: 20, stepDeals: 100, maxDeals: 200, untilSignificant: false },
      state,
      {
        runBatch: async (_start, count) => statsWith(0, 0, count),
        elapsedMs: () => 0,
        lines,
        probeStatus: () => pStatus(10),
        probeOnMinDeals: () => ({ inert: false }),
        probePoll: () => {
          if (state.acc.acceptedDeals >= 50 && !crossed) {
            crossed = true;
            return [tick(50, null, 50, 0.5500), tick(100, null, 100, 0.5600)];
          }
          if (crossed && state.acc.acceptedDeals >= 100) {
            return [tick(150, 'affected-cap', 150, 0.5700)];
          }
          return [];
        },
      },
    );
    expect(out.filter(l => l.includes('p̂=0.5500'))).toHaveLength(0);
    expect(out.filter(l => l.includes('p̂=0.5600'))).toHaveLength(0);
    const cap = out.filter(l => l.includes('p̂=0.5700'));
    expect(cap).toHaveLength(1);
    expect(cap[0]).toContain('改牌/全局');
    expect(out.join('\n')).toContain('probe 受影响发牌停止判定（affected-cap，受影响 150 副）');
    expect(state.stopTrigger).toBe('probe-affected-cap');
  });

  it('全场景冻结后 probe 续跑：每个 probe 格点都输出（含非显著）', async () => {
    const { lines, out } = sink();
    const acc = createDealStats([2]);
    const state: DealLadderState = { acc, outcome: dealOutcome(acc), target: 0, interrupted: false, history: [] };
    await runDealLadder(
      { workers: 1, minDeals: 20, stepDeals: 10, maxDeals: 50, untilSignificant: false },
      state,
      {
        runBatch: async (_start, count) => statsWith(0, 0, count),
        elapsedMs: () => 0,
        lines,
        probeStatus: () => pStatus(10),
        probeOnMinDeals: () => ({ inert: false }),
        probePoll: () => {
          if (state.acc.acceptedDeals > 50) {
            return [tick(60, null, 60, 0.5800), tick(70, 'positive', 70, 0.5900)];
          }
          return [];
        },
      },
    );
    const mid = out.filter(l => l.includes('p̂=0.5800'));
    expect(mid).toHaveLength(1);
    expect(mid[0]).toContain('改牌/全局');
    const stopLine = out.filter(l => l.includes('p̂=0.5900'));
    expect(stopLine).toHaveLength(1);
    expect(state.stopTrigger).toBe('probe-positive');
    expect(state.probeStop?.testedAt).toBe(70);
  });

  it('同一检查点全局与 probe 都触发时用全局优先', async () => {
    const { lines, out } = sink();
    const acc = createDealStats([2]);
    const state: DealLadderState = { acc, outcome: dealOutcome(acc), target: 0, interrupted: false, history: [] };
    let polls = 0;
    await runDealLadder(
      { workers: 1, minDeals: 20, stepDeals: 10, maxDeals: 100, untilSignificant: false },
      state,
      {
        runBatch: async (_start, count) =>
          statsWith(count - Math.ceil(count * 0.1), Math.ceil(count * 0.1), 0),
        elapsedMs: () => 0,
        lines,
        probeStatus: () => pStatus(10),
        probeOnMinDeals: () => ({ inert: false }),
        probePoll: () => {
          polls += 1;
          return state.acc.acceptedDeals >= 20 ? [tick(50, 'positive', 50)] : [];
        },
      },
    );
    expect(state.acc.acceptedDeals).toBe(20);
    expect(state.stopTrigger).toBe('global-positive');
    expect(state.probeStop ?? null).toBeNull();
    expect(polls).toBe(1);
    expect(out.join('\n')).not.toContain('probe 受影响发牌停止判定');
  });

  it('max-deals 后全场景冻结，只跑 probe；probe 触发即停', async () => {
    const { lines, out } = sink();
    const acc = createDealStats([2]);
    const state: DealLadderState = { acc, outcome: dealOutcome(acc), target: 0, interrupted: false, history: [] };
    let frozenSnapshot: number | null = null;
    await runDealLadder(
      { workers: 1, minDeals: 20, stepDeals: 10, maxDeals: 50, untilSignificant: false },
      state,
      {
        runBatch: async (_start, count) => statsWith(0, 0, count),
        elapsedMs: () => 0,
        lines,
        probeStatus: () => pStatus(10),
        probeOnMinDeals: () => ({ inert: false }),
        probePoll: () => {
          if (state.acc.acceptedDeals > 50) return [tick(100, 'positive', 100)];
          return [];
        },
        onGlobalFreeze: () => { frozenSnapshot = state.acc.acceptedDeals; },
      },
    );
    expect(frozenSnapshot).toBe(50);
    expect(state.frozenAt).toBe(50);
    expect(state.acc.acceptedDeals).toBe(100); // 冻结后追到额外上限 2×50
    expect(state.stopTrigger).toBe('probe-positive');
    expect(state.history.map(h => h.n)).toEqual([20, 30, 40, 50]);
    expect(out.join('\n')).toContain('全场景统计冻结于 50 副');
  });

  it('额外发牌上限仍未完成 → probe-extra-cap', async () => {
    const { lines, out } = sink();
    const acc = createDealStats([2]);
    const state: DealLadderState = { acc, outcome: dealOutcome(acc), target: 0, interrupted: false, history: [] };
    await runDealLadder(
      { workers: 1, minDeals: 20, stepDeals: 10, maxDeals: 50, untilSignificant: false },
      state,
      {
        runBatch: async (_start, count) => statsWith(0, 0, count),
        elapsedMs: () => 0,
        lines,
        probeStatus: () => pStatus(10),
        probeOnMinDeals: () => ({ inert: false }),
        probePoll: () => [],
      },
    );
    expect(state.frozenAt).toBe(50);
    expect(state.acc.acceptedDeals).toBe(100);
    expect(state.stopTrigger).toBe('probe-extra-cap');
    expect(state.target).toBe(50);
    expect(out.join('\n')).toContain('达到额外发牌上限 100 副');
  });

  it('s=0 在 min-deals 边界立即停止（probe-inert），不做全局判定', async () => {
    const { lines, out } = sink();
    const acc = createDealStats([2]);
    const state: DealLadderState = { acc, outcome: dealOutcome(acc), target: 0, interrupted: false, history: [] };
    await runDealLadder(
      { workers: 1, minDeals: 20, stepDeals: 10, maxDeals: 100, untilSignificant: false },
      state,
      {
        runBatch: async (_start, count) =>
          statsWith(count - Math.ceil(count * 0.1), Math.ceil(count * 0.1), 0),
        elapsedMs: () => 0,
        lines,
        probeStatus: () => pStatus(0),
        probeOnMinDeals: () => ({ inert: true }),
        probePoll: () => [],
      },
    );
    expect(state.acc.acceptedDeals).toBe(20);
    expect(state.stopTrigger).toBe('probe-inert');
    expect(state.history).toEqual([]);
    expect(out.join('\n')).toContain('probe 预算: s=0');
    expect(out.join('\n')).toContain('提前停止');
  });

  it('固定预算单次检查未显著（affected-cap）不续跑', async () => {
    const { lines } = sink();
    const acc = createDealStats([2]);
    const state: DealLadderState = { acc, outcome: dealOutcome(acc), target: 0, interrupted: false, history: [] };
    await runDealLadder(
      { workers: 1, minDeals: 50, stepDeals: 10, maxDeals: 50, untilSignificant: false },
      state,
      {
        runBatch: async (_start, count) => statsWith(0, 0, count),
        elapsedMs: () => 0,
        lines,
        probeStatus: () => pStatus(10),
        probeOnMinDeals: () => ({ inert: false }),
        probePoll: () => [tick(12, 'affected-cap', 12)],
      },
    );
    expect(state.acc.acceptedDeals).toBe(50);
    expect(state.stopTrigger).toBe('probe-affected-cap');
    expect(state.frozenAt).toBeNull();
  });
});
