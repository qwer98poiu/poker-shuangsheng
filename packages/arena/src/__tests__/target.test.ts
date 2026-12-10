import { describe, it, expect } from 'vitest';
import {
  candidateTarget, reviseTarget, targetCap, TARGET_RETARGET_CHECKS,
} from '../target.js';

const POLICY = { step: 1000, max: 100000 };

describe('candidateTarget', () => {
  it('向上取整到 step 的整数倍', () => {
    expect(candidateTarget(12000, POLICY)).toBe(12000);
    expect(candidateTarget(12345, POLICY)).toBe(13000);
    expect(candidateTarget(9999, POLICY)).toBe(10000);
  });

  it('Infinity 与超过上限 → 上限；上限按 step 向下取整', () => {
    expect(candidateTarget(Infinity, POLICY)).toBe(100000);
    expect(candidateTarget(150000, POLICY)).toBe(100000);
    expect(targetCap({ step: 1000, max: 10500 })).toBe(10000);
    expect(candidateTarget(Infinity, { step: 1000, max: 10500 })).toBe(10000);
  });
});

describe('reviseTarget', () => {
  it('候选与当前目标相同 → 不变', () => {
    expect(reviseTarget(20000, 19500, POLICY)).toEqual({
      candidate: 20000, target: 20000, changed: false,
    });
  });

  it('上调不超过 33% → 不采纳', () => {
    expect(reviseTarget(10000, 13000, POLICY)).toEqual({
      candidate: 13000, target: 10000, changed: false,
    });
  });

  it('上调超过 33% → 采纳', () => {
    expect(reviseTarget(10000, 13500, POLICY)).toEqual({
      candidate: 14000, target: 14000, changed: true,
    });
    expect(reviseTarget(10000, 14000, POLICY).target).toBe(14000);
  });

  it('下调不超过 33% → 不采纳；超过 33% → 采纳', () => {
    // 15000 × 0.67 = 10050，候选 11000 仍在带内
    expect(reviseTarget(15000, 11000, POLICY).changed).toBe(false);
    expect(reviseTarget(15000, 10000, POLICY)).toEqual({
      candidate: 10000, target: 10000, changed: true,
    });
  });

  it('候选落在上限时直接采纳（即使变化不足 33%）', () => {
    expect(reviseTarget(90000, 95000, POLICY).changed).toBe(false);
    expect(reviseTarget(90000, Infinity, POLICY)).toEqual({
      candidate: 100000, target: 100000, changed: true,
    });
  });

  it('force 跳过死区直接采纳', () => {
    expect(reviseTarget(10000, 10500, POLICY).changed).toBe(false);
    expect(reviseTarget(10000, 10500, POLICY, true)).toEqual({
      candidate: 11000, target: 11000, changed: true,
    });
  });

  it('重估节奏常量为 5 个显著性检查点', () => {
    expect(TARGET_RETARGET_CHECKS).toBe(5);
  });
});
