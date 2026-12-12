import { describe, it, expect } from 'vitest';
import {
  adaptiveVerdict, checkpointSummary, createAdaptiveFlow, recordAdaptive,
  shouldTestAdaptive,
} from '../until-significant.js';
import type { AdaptiveFlowConfig, AdaptiveFlowState } from '../until-significant.js';

/** 100 粒度、上限 10000 的可能检查点。 */
function flowConfig(over: Partial<AdaptiveFlowConfig> = {}): AdaptiveFlowConfig {
  return {
    pilotN: 100,
    minUnits: 1000,
    cap: 10000,
    pMin: 0.502,
    zc: 3,
    step: 100,
    nextCheckpoint: (x): number | null => (x > 10000 ? null : Math.ceil(x / 100) * 100),
    ...over,
  };
}

interface Counts { winsA: number; winsB: number }

/** 以「A 胜 + 平局折算」的总比例构造判定输入（draws=0）。 */
function feed(
  state: AdaptiveFlowState,
  cfg: AdaptiveFlowConfig,
  n: number,
  { winsA, winsB }: Counts,
  significant = false,
): void {
  recordAdaptive(state, cfg, n, {
    winsA, winsB, draws: 0, significant,
    leader: winsA === winsB ? null : (winsA > winsB ? 'A' : 'B'),
    pHat: Math.max(winsA, winsB) / n,
  });
}

describe('自适应状态机', () => {
  it('pilot 显著即停；之后不再判定', () => {
    const cfg = flowConfig();
    const s = createAdaptiveFlow(cfg);
    expect(s.target).toBe(1000);
    expect(shouldTestAdaptive(s, cfg, 100)).toBe(true);
    expect(shouldTestAdaptive(s, cfg, 200)).toBe(false);
    feed(s, cfg, 100, { winsA: 70, winsB: 30 }, true);
    expect(s.stopReason).toBe('significant');
    expect(s.tested).toBe(1);
    expect(s.phase).toBe('done');
    expect(shouldTestAdaptive(s, cfg, 1000)).toBe(false);
  });

  it('pilot 未显著且 required > M → 跳过 pre-min，只在 M 判定', () => {
    const cfg = flowConfig();
    const s = createAdaptiveFlow(cfg);
    feed(s, cfg, 100, { winsA: 51, winsB: 49 });
    expect(s.stopReason).toBeNull();
    expect(s.pilot?.enabled).toBe(false);
    expect(s.phase).toBe('pre-min');
    expect(shouldTestAdaptive(s, cfg, 200)).toBe(false);
    expect(shouldTestAdaptive(s, cfg, 900)).toBe(false);
    expect(shouldTestAdaptive(s, cfg, 1000)).toBe(true);
    expect(s.note).toContain('跳过 pre-min 检查');
  });

  it('pilot 未显著且 required ≤ M → 启用 pre-min 检查', () => {
    const cfg = flowConfig();
    const s = createAdaptiveFlow(cfg);
    feed(s, cfg, 100, { winsA: 60, winsB: 40 });
    expect(s.pilot?.enabled).toBe(true);
    expect(s.pilotEnabled).toBe(true);
    expect(shouldTestAdaptive(s, cfg, 200)).toBe(true);
    expect(shouldTestAdaptive(s, cfg, 900)).toBe(true);
    expect(s.note).toContain('启用 pre-min 检查');
  });

  it('pre-min 检查显著即停（不要求达到 M）', () => {
    const cfg = flowConfig();
    const s = createAdaptiveFlow(cfg);
    feed(s, cfg, 100, { winsA: 60, winsB: 40 });
    feed(s, cfg, 200, { winsA: 120, winsB: 80 }, true);
    expect(s.stopReason).toBe('significant');
    expect(s.tested).toBe(2);
  });

  it('M 处显著 → 停', () => {
    const cfg = flowConfig();
    const s = createAdaptiveFlow(cfg);
    feed(s, cfg, 100, { winsA: 51, winsB: 49 });
    feed(s, cfg, 1000, { winsA: 700, winsB: 300 }, true);
    expect(s.stopReason).toBe('significant');
    expect(s.phase).toBe('done');
  });

  it('M 处 p̂ < p_min → futility-rate（含完全平局）', () => {
    const cfg = flowConfig();
    const s = createAdaptiveFlow(cfg);
    feed(s, cfg, 100, { winsA: 51, winsB: 49 });
    feed(s, cfg, 1000, { winsA: 500, winsB: 500 });
    expect(s.futilityTriggered).toBe(true);
    expect(s.stopReason).toBe('futility-rate');
    expect(s.note).toContain('< 0.502');
    expect(adaptiveVerdict(s, cfg, 'A', 'B')).toContain('无法分辨');
  });

  it('M 处未显著且 p̂ ≥ p_min → 目标 T′ = 不小于 2×required 的可能检查点', () => {
    const cfg = flowConfig();
    const s = createAdaptiveFlow(cfg);
    feed(s, cfg, 100, { winsA: 51, winsB: 49 });
    // p = 0.53、zc = 3：required 约 2500 → T = 5000。
    feed(s, cfg, 1000, { winsA: 530, winsB: 470 });
    expect(s.stopReason).toBeNull();
    expect(s.phase).toBe('post-min');
    expect(s.minRequired).not.toBeNull();
    expect(s.adaptiveTarget).toBe(5000);
    expect(s.target).toBe(5000);
    expect(s.note).toContain("T'=5000");
    expect(shouldTestAdaptive(s, cfg, 5100)).toBe(true);
  });

  it('到 T′（< C）仍未显著 → adaptive-max', () => {
    const cfg = flowConfig();
    const s = createAdaptiveFlow(cfg);
    feed(s, cfg, 100, { winsA: 51, winsB: 49 });
    feed(s, cfg, 1000, { winsA: 530, winsB: 470 });
    feed(s, cfg, 5000, { winsA: 2650, winsB: 2350 });
    expect(s.stopReason).toBe('adaptive-max');
    expect(adaptiveVerdict(s, cfg, 'A', 'B')).toContain("T'=5000");
  });

  it('p̂ 接近 p_min 时 2×required 被 C 截断，到 C → cap', () => {
    const cfg = flowConfig();
    const s = createAdaptiveFlow(cfg);
    feed(s, cfg, 100, { winsA: 51, winsB: 49 });
    // p = 0.502，恰好不触发 futility；required 远超 C。
    feed(s, cfg, 1000, { winsA: 502, winsB: 498 });
    expect(s.stopReason).toBeNull();
    expect(s.adaptiveTarget).toBe(10000);
    expect(s.note).toContain('C=10000');
    feed(s, cfg, 10000, { winsA: 5020, winsB: 4980 });
    expect(s.stopReason).toBe('cap');
    expect(adaptiveVerdict(s, cfg, 'A', 'B')).toContain('上限 C=10000');
  });

  it('n1 = M：pilot 与 M 共用一次判定，没有 pre-min 段', () => {
    const cfg = flowConfig({ pilotN: 1000 });
    const s = createAdaptiveFlow(cfg);
    expect(shouldTestAdaptive(s, cfg, 500)).toBe(false);
    feed(s, cfg, 1000, { winsA: 530, winsB: 470 });
    expect(s.tested).toBe(1);
    expect(s.pilot?.n).toBe(1000);
    expect(s.pilot?.enabled).toBe(false);
    expect(s.phase).toBe('post-min');
    expect(s.adaptiveTarget).not.toBeNull();
  });

  it('n1 = M 且显著 → 直接 significant', () => {
    const cfg = flowConfig({ pilotN: 1000 });
    const s = createAdaptiveFlow(cfg);
    feed(s, cfg, 1000, { winsA: 700, winsB: 300 }, true);
    expect(s.stopReason).toBe('significant');
    expect(s.tested).toBe(1);
  });

  it('T 超过上限 / nextCheckpoint 返回 null 时目标按 C 兜底', () => {
    const cfg = flowConfig({
      cap: 5000,
      nextCheckpoint: (x): number | null => (x > 5000 ? null : Math.ceil(x / 100) * 100),
    });
    const s = createAdaptiveFlow(cfg);
    feed(s, cfg, 100, { winsA: 51, winsB: 49 });
    feed(s, cfg, 1000, { winsA: 502, winsB: 498 });
    expect(s.adaptiveTarget).toBe(5000);
    expect(s.target).toBe(5000);
  });

  it('stop 后 record 不再推进', () => {
    const cfg = flowConfig();
    const s = createAdaptiveFlow(cfg);
    feed(s, cfg, 100, { winsA: 70, winsB: 30 }, true);
    feed(s, cfg, 1000, { winsA: 700, winsB: 300 }, true);
    expect(s.tested).toBe(1);
    expect(s.stopReason).toBe('significant');
  });

  it('checkpointSummary 不展开完整数组', () => {
    expect(checkpointSummary([1000, 2000, 3000], 1000)).toEqual({
      first: 1000, last: 3000, step: 1000, count: 3,
    });
  });
});
