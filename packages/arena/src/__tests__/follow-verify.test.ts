import { describe, it, expect } from 'vitest';
import { runPairs } from '../run-pairs.js';
import { runDealDeals, dealStatsToJSON } from '../deal-arena.js';
import { strategyByName } from '../strategies.js';

const engineStrategy = strategyByName('ai-latest');

describe('followVerify=false', () => {
  it('对局竞技场：同一 seed 的 1 个对决与全验牌统计一致', () => {
    const verified = runPairs(42, 0, 1, engineStrategy, engineStrategy, true);
    const unverified = runPairs(42, 0, 1, engineStrategy, engineStrategy, false);
    expect(unverified.statsA).toEqual(verified.statsA);
    expect(unverified.statsB).toEqual(verified.statsB);
  });

  it('Deal 竞技场：同一 seed 的 1 副牌与全验牌统计一致', () => {
    const verified = runDealDeals(7, 0, 1, [2], engineStrategy, engineStrategy, [0], undefined, true);
    const unverified = runDealDeals(7, 0, 1, [2], engineStrategy, engineStrategy, [0], undefined, false);
    expect(dealStatsToJSON(unverified)).toEqual(dealStatsToJSON(verified));
  });
});
