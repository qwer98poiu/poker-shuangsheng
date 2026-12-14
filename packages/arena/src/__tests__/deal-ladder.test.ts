import { describe, it, expect } from 'vitest';
import { createDealStats, scenarioKey } from '../deal-arena.js';
import type { DealStats } from '../deal-arena.js';
import { ProgressLines } from '../progress.js';
import {
  dealOutcome, projectTarget, runDealLadder, verdictOf,
  shouldStopAfterCheck, shouldStopForProbe,
} from '../deal-ladder.js';
import type { DealLadderState } from '../deal-ladder.js';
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
  it('shouldStopForProbe：达最小样本且 probe 显著才停', () => {
    const acc = statsWith(60, 40, 0);
    expect(shouldStopForProbe(acc, 101, () => true)).toBe(false);
    expect(shouldStopForProbe(acc, 100, () => true)).toBe(true);
    expect(shouldStopForProbe(acc, 100, () => false)).toBe(false);
    expect(shouldStopForProbe(acc, 100, undefined)).toBe(false);
  });

  it('整体未显著、probe 达最小样本后显著 → 提前停止', async () => {
    const { lines, out } = sink();
    const acc = createDealStats([2]);
    const state: DealLadderState = { acc, outcome: dealOutcome(acc), target: 0, interrupted: false, history: [] };
    await runDealLadder(
      { workers: 1, minDeals: 20, stepDeals: 10, maxDeals: 40, untilSignificant: false },
      state,
      {
        runBatch: async (_start, count) => statsWith(0, 0, count),
        elapsedMs: () => 0,
        lines,
        probeStopSignificant: () => true,
      },
    );
    expect(state.acc.acceptedDeals).toBe(20);
    expect(dealOutcome(state.acc).significant).toBe(false);
    expect(out.join('\n')).toContain('probe 受影响发牌已显著');
  });

  it('未达最小样本前不因 probe 停止', async () => {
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
        probeStopSignificant: () => true,
      },
    );
    expect(state.acc.acceptedDeals).toBe(50);
  });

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
        probeStopSignificant: () => false,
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
        probeStopSignificant: () => false,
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
        probeStopSignificant: () => false,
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

  it('显著性检查按 stepDeals 进行，与 100 副进度行解耦', async () => {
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
    const significance = out.filter(l => l.includes('leader='));
    expect(significance).toHaveLength(1);
    expect(significance[0]).toContain('发牌 250 副');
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
        probeStopSignificant: () => false,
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

  it('同一检查点全局与 probe 都触发时用全局优先', async () => {
    const { lines } = sink();
    const acc = createDealStats([2]);
    const state: DealLadderState = { acc, outcome: dealOutcome(acc), target: 0, interrupted: false, history: [] };
    let probeCalls = 0;
    await runDealLadder(
      { workers: 1, minDeals: 20, stepDeals: 10, maxDeals: 100, untilSignificant: false },
      state,
      {
        runBatch: async (_start, count) => statsWith(count - 1, 1, 0),
        elapsedMs: () => 0,
        lines,
        probeOnCheckpoint: ({ reachedMin }) => {
          probeCalls += 1;
          return reachedMin ? {
            kind: 'positive',
            snapshot: { affectedDeals: 50, probe: {} as never, probeScenarios: new Map() },
            testedAt: 50, plannedAt: 50, leftoverRecheck: false,
          } : null;
        },
      },
    );
    expect(state.acc.acceptedDeals).toBe(20);
    expect(state.stopTrigger).toBe('global-positive');
    expect(probeCalls).toBe(1); // 10 副时调用一次（未达最小样本、返回 null）；20 副全局优先不再调用
  });

  it('全局不显著、probe 钩子返回 positive → probe-positive 并保存快照', async () => {
    const { lines } = sink();
    const acc = createDealStats([2]);
    const state: DealLadderState = { acc, outcome: dealOutcome(acc), target: 0, interrupted: false, history: [] };
    const snap = { affectedDeals: 50, probe: {} as never, probeScenarios: new Map() };
    await runDealLadder(
      { workers: 1, minDeals: 20, stepDeals: 10, maxDeals: 100, untilSignificant: false },
      state,
      {
        runBatch: async (_start, count) => statsWith(0, 0, count),
        elapsedMs: () => 0,
        lines,
        probeOnCheckpoint: ({ reachedMin }) => (reachedMin ? {
          kind: 'positive', snapshot: snap, testedAt: 50, plannedAt: 50, leftoverRecheck: false,
        } : null),
      },
    );
    expect(state.acc.acceptedDeals).toBe(20);
    expect(state.stopTrigger).toBe('probe-positive');
    expect(state.probeStop).toMatchObject({ kind: 'positive', testedAt: 50 });
  });

  it('probeCapReached 在批内提前结束（不等总副数检查点）', async () => {
    const { lines } = sink();
    const acc = createDealStats([2]);
    const state: DealLadderState = { acc, outcome: dealOutcome(acc), target: 0, interrupted: false, history: [] };
    const snap = { affectedDeals: 50, probe: {} as never, probeScenarios: new Map() };
    await runDealLadder(
      { workers: 1, minDeals: 50, stepDeals: 50, maxDeals: 100, untilSignificant: false },
      state,
      {
        runBatch: async (_start, count) => statsWith(0, 0, count),
        elapsedMs: () => 0,
        lines,
        probeCapReached: () => state.acc.acceptedDeals >= 25,
        probeOnCheckpoint: ({ atCap }) => (atCap ? {
          kind: 'affected-cap', snapshot: snap, testedAt: 50, plannedAt: 50, leftoverRecheck: false,
        } : null),
      },
    );
    expect(state.acc.acceptedDeals).toBe(25);
    expect(state.stopTrigger).toBe('probe-affected-cap');
    expect(state.probeStop?.kind).toBe('affected-cap');
  });
});
