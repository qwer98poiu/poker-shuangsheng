import { describe, it, expect } from 'vitest';
import { addPaired, emptyPaired } from '../intervals.js';
import type { PairedBucket } from '../intervals.js';
import { sequentialSignificance } from '../sequential.js';
import { Z_ONE_SIDED } from '../significance.js';
import { coreStopKind, ptsSignificance } from '../deal-criteria.js';

function bucket(values: number[]): PairedBucket {
  const b = emptyPaired();
  for (const v of values) addPaired(b, v);
  return b;
}

function net(winsA: number, winsB: number) {
  const n = winsA + winsB;
  return sequentialSignificance(winsA, winsB, 0, n, 2.7, Z_ONE_SIDED);
}

describe('得分差单侧名义显著性', () => {
  it('正向/负向显著与无显著', () => {
    expect(ptsSignificance(bucket([1, 1, 1, 1, 1, 1, 1, 1, 1, 1]))).toMatchObject({
      significant: true, leader: 'A',
    });
    expect(ptsSignificance(bucket([-1, -1, -1, -1, -1, -1, -1, -1, -1, -1]))).toMatchObject({
      significant: true, leader: 'B',
    });
    expect(ptsSignificance(bucket([1, -1, 1, -1]))).toMatchObject({
      significant: false, leader: null,
    });
    expect(ptsSignificance(undefined)).toMatchObject({ significant: false, leader: null });
    expect(ptsSignificance(bucket([1]))).toMatchObject({ significant: false, leader: null });
  });
});

describe('核心停止判据', () => {
  it('净升级 A 显著 且 得分差 A 显著 → positive', () => {
    expect(coreStopKind(net(45, 5), bucket(new Array(45).fill(1).concat(new Array(5).fill(-1)))))
      .toBe('positive');
  });

  it('只有净升级显著、得分差不显著 → null', () => {
    expect(coreStopKind(net(45, 5), bucket([1, -1, 1, -1]))).toBeNull();
    expect(coreStopKind(net(45, 5), undefined)).toBeNull();
  });

  it('只有得分差正向显著 → null（需两项同时）', () => {
    expect(coreStopKind(net(25, 25), bucket(new Array(10).fill(1)))).toBeNull();
  });

  it('任一 B 显著 → harmful（净升级 B 或 得分差 B，包括方向冲突）', () => {
    expect(coreStopKind(net(5, 45), bucket(new Array(9).fill(1).concat([-1])))).toBe('harmful');
    expect(coreStopKind(net(45, 5), bucket(new Array(10).fill(-1)))).toBe('harmful');
    expect(coreStopKind(net(25, 25), bucket(new Array(10).fill(-1)))).toBe('harmful');
  });
});
