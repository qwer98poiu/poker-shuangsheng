import { describe, it, expect } from 'vitest';
import type { RoundOutcome } from '@poker/engine';
import { advanceSide, advancingTeam, roundEndAdvance } from '../store/roundAdvance.js';

/** 只构造 roundEndAdvance 需要的字段；attackerSits 与 finalPts 保持一致。 */
const outcome = (finalPts: number): RoundOutcome => ({
  multiplier: 2,
  bottomPoints: 0,
  finalPts,
  attackerWonLast: false,
  attackerSits: finalPts >= 80,
  changes: { defenderChange: 0, attackerChange: 0 },
});

describe('advancingTeam — 谁升级/当庄', () => {
  it('庄家打赢 → 庄家队', () => {
    expect(advancingTeam(0, outcome(50))).toBe(0);
    expect(advancingTeam(1, outcome(50))).toBe(1);
    expect(advancingTeam(2, outcome(50))).toBe(0);
  });
  it('闲家上台 → 闲家队（庄家对家）', () => {
    expect(advancingTeam(0, outcome(90))).toBe(1);
    expect(advancingTeam(1, outcome(90))).toBe(0);
    expect(advancingTeam(2, outcome(90))).toBe(1);
  });
});

describe('roundEndAdvance — 等级框 x➜y', () => {
  it('庄家保庄（40-75 分）→ +1 级', () => {
    expect(roundEndAdvance([5, 3], 0, outcome(50)))
      .toEqual({ team: 0, from: 5, to: 6, matchOver: false });
  });

  it('庄家小光（5-35 分）→ +2 级；大光（0 分）→ +3 级', () => {
    expect(roundEndAdvance([5, 3], 0, outcome(20)).to).toBe(7);
    expect(roundEndAdvance([5, 3], 0, outcome(0)).to).toBe(8);
  });

  it('庄家在 K 打赢 → A；在 A 打赢 → matchOver（x = y = A）', () => {
    expect(roundEndAdvance([13, 3], 0, outcome(50)))
      .toEqual({ team: 0, from: 13, to: 14, matchOver: false });
    expect(roundEndAdvance([14, 3], 0, outcome(50)))
      .toEqual({ team: 0, from: 14, to: 14, matchOver: true });
  });

  it('闲家上台 80-115 分 → 不升级（x = y）', () => {
    expect(roundEndAdvance([5, 3], 0, outcome(90)))
      .toEqual({ team: 1, from: 3, to: 3, matchOver: false });
  });

  it('闲家上台 ≥120 分 → 每 40 分 +1 级，封顶 K', () => {
    expect(roundEndAdvance([5, 5], 0, outcome(120))).toMatchObject({ team: 1, from: 5, to: 6 });
    expect(roundEndAdvance([5, 5], 0, outcome(160))).toMatchObject({ team: 1, from: 5, to: 7 });
    expect(roundEndAdvance([5, 12], 0, outcome(160))).toMatchObject({ team: 1, from: 12, to: 13 });
  });

  it('闲家在 K 上台 → 停在 K；在 A 上台 → 停在 A', () => {
    expect(roundEndAdvance([5, 13], 0, outcome(90))).toMatchObject({ team: 1, from: 13, to: 13 });
    expect(roundEndAdvance([5, 14], 0, outcome(90))).toMatchObject({ team: 1, from: 14, to: 14 });
  });
});

describe('advanceSide — 等级框视角', () => {
  it('获胜队 = 本地队 → my，否则 opp', () => {
    const adv0 = { team: 0 as const, from: 5, to: 6, matchOver: false };
    expect(advanceSide(adv0, 0)).toBe('my');
    expect(advanceSide(adv0, 2)).toBe('my');
    expect(advanceSide(adv0, 1)).toBe('opp');
    expect(advanceSide({ ...adv0, team: 1 }, 3)).toBe('my');
  });
});
