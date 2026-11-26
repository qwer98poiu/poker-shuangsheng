import { describe, it, expect } from 'vitest';
import * as engine from '@poker/engine';
import * as baselines from '@poker/ai';

/**
 * 终态不变量：engine 不再导出任何 aiXXXX 快照（现行策略与基线都在
 * `@poker/ai`）。若将来有人把基线重新挂回 engine，期望集合会先失败。
 */
describe('baseline facade', () => {
  it('engine 的每个 aiXXXX 命名空间都由 @poker/ai 同身份导出', () => {
    const engineBaselines = Object.keys(engine)
      .filter((name) => /^ai\d{4}$/.test(name))
      .sort();
    expect(engineBaselines).toEqual([]);

    const facade = baselines as Record<string, unknown>;
    const exported = engine as Record<string, unknown>;
    for (const name of engineBaselines) {
      expect(facade[name]).toBe(exported[name]);
    }
  });
});
