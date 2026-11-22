import { describe, it, expect } from 'vitest';
import { ALL_LEVELS, DEFAULT_LEVELS, parseLevels } from '../levels.js';

describe('parseLevels', () => {
  it('all = 2..A', () => {
    expect(parseLevels('all')).toEqual([...ALL_LEVELS]);
    expect(parseLevels('ALL')).toEqual([...ALL_LEVELS]);
  });

  it('数字与 J/Q/K/A 混写；去重、升序', () => {
    expect(parseLevels('2,5,10,Q,K,A')).toEqual([...DEFAULT_LEVELS]);
    expect(parseLevels('A,2,J,2,k,10,q')).toEqual([2, 10, 11, 12, 13, 14]);
  });

  it('非法输入报错并指出该项', () => {
    expect(() => parseLevels('')).toThrow('--level 不能为空');
    expect(() => parseLevels('2,,K')).toThrow('空项');
    expect(() => parseLevels('1')).toThrow('超出 2..14');
    expect(() => parseLevels('X')).toThrow('非法等级: X');
  });
});
