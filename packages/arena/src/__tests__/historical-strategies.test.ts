import { describe, it, expect } from 'vitest';
import { engineStrategy, ai0929Strategy, ai1031Strategy, ai1122Strategy, ai1219Strategy, ai1220Strategy } from '../strategies.js';
import { playMatch } from '../match.js';

/**
 * 历史基线策略的合法性检测：整场对局不得出现引擎验牌回退（errors>0）
 * 或中止（aborted）。旧策略在现行规则下可能出非法牌——一旦出现，
 * 说明该基线需要重新评估（回退会扭曲其真实行为）。
 */
describe('historical strategies legality', () => {
  it('ai-1220（7bcfcd, 12-20 第三家跟领出含对且第二家没盖过时按 P1 加分）：无中止、无验牌回退', () => {
    for (const pair of [44, 45]) {
      const m = playMatch({ seed: 42, pairIndex: pair, strategies: [ai1220Strategy, engineStrategy], captureEvents: true });
      expect(m.abortedHands).toBe(0);
      for (const ev of m.events) expect(ev.errors).toBe(0);
    }
  });

  it('ai-0929（be6026c, 09-29 NT 记牌器对子扣减修复）：无中止、无验牌回退', () => {
    for (const pair of [20, 21]) {
      const m = playMatch({ seed: 42, pairIndex: pair, strategies: [ai0929Strategy, engineStrategy], captureEvents: true });
      expect(m.abortedHands).toBe(0);
      for (const ev of m.events) expect(ev.errors).toBe(0);
    }
  });

  it('ai-1031（accffd, 10-31 0b 队友对子检查与跟牌拆拖拉机改版）：无中止、无验牌回退', () => {
    for (const pair of [28, 29]) {
      const m = playMatch({ seed: 42, pairIndex: pair, strategies: [ai1031Strategy, engineStrategy], captureEvents: true });
      expect(m.abortedHands).toBe(0);
      for (const ev of m.events) expect(ev.errors).toBe(0);
    }
  });

  it('ai-1219（287f32, 12-19 取消避分梯子第 3 档庄家方 40 门）：无中止、无验牌回退', () => {
    for (const pair of [42, 43]) {
      const m = playMatch({ seed: 42, pairIndex: pair, strategies: [ai1219Strategy, engineStrategy], captureEvents: true });
      expect(m.abortedHands).toBe(0);
      for (const ev of m.events) expect(ev.errors).toBe(0);
    }
  });

  it('ai-1122（d606bde, 11-22 第三/四家加分选牌器重写为 P1–P11 梯子）：无中止、无验牌回退', () => {
    for (const pair of [38, 39]) {
      const m = playMatch({ seed: 42, pairIndex: pair, strategies: [ai1122Strategy, engineStrategy], captureEvents: true });
      expect(m.abortedHands).toBe(0);
      for (const ev of m.events) expect(ev.errors).toBe(0);
    }
  });
});
