import { describe, it, expect } from 'vitest';
import { createDealStats, scenarioKey } from '../deal-arena.js';
import type { DealStats } from '../deal-arena.js';
import { ProgressLines } from '../progress.js';
import {
  dealOutcome, projectTarget, runDealLadder, verdictOf, shouldStopAfterCheck,
} from '../deal-ladder.js';
import type { DealLadderState, ProbeCheckpointResult, ProbeStatus } from '../deal-ladder.js';
import type { ProbeStop } from '../probe-clock.js';
import { createAdaptiveFlow } from '../until-significant.js';
import type { AdaptiveFlowConfig } from '../until-significant.js';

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

  it('probeProjectTarget 覆盖总胜率目标；目标调整行用 probe 文案', async () => {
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
        probeProjectTarget: () => ({ target: 200, why: '测试推算' }),
      },
    );
    const text = out.join('\n');
    expect(text).toContain('probe 尚未显著（改牌 p̂=0.5500，99% CI 下界=0.4000）');
    expect(text).toContain('目标调整: 20 → 200 副（测试推算）');
    // 目标只是显示基准：一直未显著时跑到上限，不再在目标处提前结束。
    expect(state.acc.acceptedDeals).toBe(1000);
  });
});

describe('projectTarget', () => {
  it('p̂ 未过半（全平）→ 上限', () => {
    const acc = statsWith(0, 0, 30);
    expect(projectTarget(acc, 10, 500)).toEqual({
      target: 500,
      why: expect.stringContaining('未过半'),
    });
  });

  it('按当前 p̂ 推算所需发牌数（向上取整到 step）', () => {
    const acc = statsWith(60, 40, 0);
    const p = projectTarget(acc, 100, 10000);
    expect(p.target % 100).toBe(0);
    expect(p.target).toBeGreaterThan(100);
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

describe('目标重估', () => {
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

  it('每 5 个显著性检查点重估一次（最小样本边界先重估）', async () => {
    const { lines } = sink();
    const acc = createDealStats([2]);
    const state: DealLadderState = { acc, outcome: dealOutcome(acc), target: 0, interrupted: false, history: [] };
    const calls: number[] = [];
    await runDealLadder(
      { workers: 1, minDeals: 20, stepDeals: 10, maxDeals: 100, untilSignificant: false },
      state,
      {
        runBatch: async (_start, count) => statsWith(0, 0, count),
        elapsedMs: () => 0,
        lines,
        probeProjectTarget: () => {
          calls.push(state.acc.acceptedDeals);
          return { target: 100, why: '测试推算' };
        },
      },
    );
    expect(calls).toEqual([20, 70]);
  });

  it('目标被跑满立即重估，且跳过 ±33% 死区', async () => {
    const { lines, out } = sink();
    const acc = createDealStats([2]);
    const state: DealLadderState = { acc, outcome: dealOutcome(acc), target: 0, interrupted: false, history: [] };
    const calls: number[] = [];
    await runDealLadder(
      { workers: 1, minDeals: 20, stepDeals: 10, maxDeals: 200, untilSignificant: false },
      state,
      {
        runBatch: async (_start, count) => statsWith(0, 0, count),
        elapsedMs: () => 0,
        lines,
        probeProjectTarget: () => {
          calls.push(state.acc.acceptedDeals);
          return { target: calls.length === 1 ? 50 : 60, why: '测试推算' };
        },
      },
    );
    expect(calls[0]).toBe(20);
    expect(calls[1]).toBe(50); // 恰在跑满 50 时重估
    const text = out.join('\n');
    expect(text).toContain('目标调整: 20 → 50 副');
    expect(text).toContain('目标调整: 50 → 60 副'); // 1.2× 仍在死区内，但跑满目标
  });

  it('候选变化不超过 33% 不更新目标', async () => {
    const { lines, out } = sink();
    const acc = createDealStats([2]);
    const state: DealLadderState = { acc, outcome: dealOutcome(acc), target: 0, interrupted: false, history: [] };
    // 目标取上限附近，避免跑到目标触发 force 干扰固定节奏：
    // 1000（首次）→ 900（0.9×，带内不动）→ 600（0.6×，下调）→ 1000（上调）。
    const seq = [1000, 900, 600, 1000];
    let i = 0;
    await runDealLadder(
      { workers: 1, minDeals: 20, stepDeals: 10, maxDeals: 1000, untilSignificant: false },
      state,
      {
        runBatch: async (_start, count) => statsWith(0, 0, count),
        elapsedMs: () => 0,
        lines,
        probeProjectTarget: () => ({ target: seq[i++], why: '测试推算' }),
      },
    );
    const text = out.join('\n');
    expect(text).toContain('目标调整: 20 → 1000 副');
    expect(text).not.toContain('1000 → 900 副'); // 0.9× 在死区内
    expect(text).toContain('目标调整: 1000 → 600 副'); // 0.6× 超过 33%
    expect(text).toContain('目标调整: 600 → 1000 副');
  });
});

describe('自适应 until-significant', () => {
  function adaptiveConfig(over: Partial<AdaptiveFlowConfig> = {}): AdaptiveFlowConfig {
    const cfg: AdaptiveFlowConfig = {
      pilotN: 10,
      minUnits: 100,
      cap: 1000,
      pMin: 0.502,
      zc: 3,
      step: 10,
      nextCheckpoint: (x): number | null => (x > cfg.cap
        ? null
        : (x <= cfg.minUnits ? cfg.minUnits : Math.min(Math.ceil(x / cfg.step) * cfg.step, cfg.cap))),
      ...over,
    };
    return cfg;
  }

  function adaptiveState(acc: DealStats): DealLadderState {
    return { acc, outcome: dealOutcome(acc), target: 0, interrupted: false, history: [] };
  }

  /** 按累计比例分配胜场：第 [start, start+count) 副的 A 胜数，使前缀≈p。 */
  function approxStats(start: number, count: number, p: number): DealStats {
    const wins = Math.floor((start + count) * p) - Math.floor(start * p);
    return statsWith(wins, count - wins, 0);
  }

  it('pilot 未显著且 required > M：跳过 pre-min；M 处 p̂<p_min → futility-rate', async () => {
    const { lines } = sink();
    const config = adaptiveConfig();
    const flow = createAdaptiveFlow(config);
    const acc = createDealStats([2]);
    const state = adaptiveState(acc);
    await runDealLadder(
      {
        workers: 1, minDeals: 100, stepDeals: 10, maxDeals: 1000,
        untilSignificant: true, adaptive: { config, flow }, zc: 3, nominalZ: 2.3263,
      },
      state,
      { runBatch: async (_start, count) => statsWith(0, 0, count), elapsedMs: () => 0, lines },
    );
    expect(state.acc.acceptedDeals).toBe(100);
    expect(flow.stopReason).toBe('futility-rate');
    // pilot(10) 与 M(100)；pre-min 的 20..90 被跳过。
    expect(flow.tested).toBe(2);
    expect(state.history.map(h => h.n)).toEqual([10, 100]);
  });

  it('pilot required ≤ M → 启用 pre-min，显著即停（未到 M）', async () => {
    const { lines } = sink();
    const config = adaptiveConfig();
    const flow = createAdaptiveFlow(config);
    const acc = createDealStats([2]);
    const state = adaptiveState(acc);
    await runDealLadder(
      {
        workers: 1, minDeals: 100, stepDeals: 10, maxDeals: 1000,
        untilSignificant: true, adaptive: { config, flow }, zc: 3, nominalZ: 2.3263,
      },
      state,
      {
        // pilot n=10 的 80% 在 zc=3 下不显著，但 required≈20 ≤ M=100 → 启用 pre-min。
        runBatch: async (_start, count) =>
          statsWith(count - Math.ceil(count * 0.2), Math.ceil(count * 0.2), 0),
        elapsedMs: () => 0,
        lines,
      },
    );
    expect(flow.pilot?.enabled).toBe(true);
    expect(flow.stopReason).toBe('significant');
    expect(state.acc.acceptedDeals).toBeLessThan(100);
    expect(state.acc.acceptedDeals).toBeGreaterThan(10);
  });

  it('M 处 p̂ 接近 p_min：T′ 被 C 截断，跑到上限 → cap', async () => {
    const { lines } = sink();
    const config = adaptiveConfig();
    const flow = createAdaptiveFlow(config);
    const acc = createDealStats([2]);
    const state = adaptiveState(acc);
    await runDealLadder(
      {
        workers: 1, minDeals: 100, stepDeals: 10, maxDeals: 1000,
        untilSignificant: true, adaptive: { config, flow }, zc: 3, nominalZ: 2.3263,
      },
      state,
      {
        runBatch: async (start, count) => approxStats(start, count, 0.51),
        elapsedMs: () => 0,
        lines,
      },
    );
    expect(flow.adaptiveTarget).toBe(1000);
    expect(flow.stopReason).toBe('cap');
    expect(state.acc.acceptedDeals).toBe(1000);
    expect(state.history.length).toBe(2 + 90); // pilot、M、110..1000
  });

  it('T′ < C：到自适应上限仍未显著 → adaptive-max', async () => {
    const { lines } = sink();
    const config = adaptiveConfig({ cap: 10000 });
    const flow = createAdaptiveFlow(config);
    const acc = createDealStats([2]);
    const state = adaptiveState(acc);
    await runDealLadder(
      {
        workers: 1, minDeals: 100, stepDeals: 10, maxDeals: 10000,
        untilSignificant: true, adaptive: { config, flow }, zc: 3, nominalZ: 2.3263,
      },
      state,
      {
        // M 处 53%（required≈2500 → T′=5000）；之后回落到 52%，到 T′ 仍不显著。
        runBatch: async (start, count) => approxStats(start, count, start < 100 ? 0.53 : 0.52),
        elapsedMs: () => 0,
        lines,
      },
    );
    expect(flow.adaptiveTarget).toBe(5000);
    expect(flow.stopReason).toBe('adaptive-max');
    expect(state.acc.acceptedDeals).toBe(5000);
  });

  it('M 不是 step 倍数（25 / step 10）：M 仍是可停检查点', async () => {
    const { lines } = sink();
    const config = adaptiveConfig({ minUnits: 25, cap: 1000 });
    const flow = createAdaptiveFlow(config);
    const acc = createDealStats([2]);
    const state = adaptiveState(acc);
    await runDealLadder(
      {
        workers: 1, minDeals: 25, stepDeals: 10, maxDeals: 1000,
        untilSignificant: true, adaptive: { config, flow }, zc: 3, nominalZ: 2.3263,
      },
      state,
      { runBatch: async (_start, count) => statsWith(0, 0, count), elapsedMs: () => 0, lines },
    );
    expect(state.acc.acceptedDeals).toBe(25);
    expect(flow.stopReason).toBe('futility-rate');
    expect(state.history.map(h => h.n)).toEqual([10, 25]);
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
    expect(state.target).toBe(100);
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
