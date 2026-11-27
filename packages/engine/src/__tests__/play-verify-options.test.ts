import { describe, it, expect } from 'vitest';
import { createInitialState, GamePhase, Suit } from '../types.js';
import { createCard } from '../model.js';
import { playCards } from '../game/index.js';
import type { Card, CardSuit, GameState, PlayerState } from '../types.js';

function c(s: CardSuit, r: number, i: number): Card { return createCard(s, r, i); }

function player(idx: number, hand: Card[]): PlayerState {
  return { name: `P${idx}`, index: idx, hand, isHuman: false };
}

function stateWithHands(hands: Card[][]): GameState {
  const players = hands.map((h, i) => player(i, h)) as [PlayerState, PlayerState, PlayerState, PlayerState];
  return {
    ...createInitialState(players, 0, 5, false),
    phase: GamePhase.Playing,
    trumpDeclaration: { declarerIndex: 0, trumpSuit: Suit.Hearts, level: 5 },
    currentPlayerIndex: 0,
    leadPlayerIndex: 0,
  };
}

describe('playCards verifyFollow option', () => {
  it('默认拒绝跟错门；verifyFollow:false 接受并推进牌局', () => {
    const leadCard = c('S', 6, 1);
    const badFollow = c('C', 3, 4);
    const s = stateWithHands([
      [leadCard, c('H', 3, 2)],
      [c('S', 2, 3), badFollow],
      [c('C', 4, 5)],
      [c('D', 4, 6)],
    ]);

    const lead = playCards(s, 0, [leadCard]);
    expect(lead.error).toBeUndefined();

    const rejected = playCards(lead.state, 1, [badFollow]);
    expect(rejected.error).toBeDefined();

    const accepted = playCards(lead.state, 1, [badFollow], { verifyFollow: false });
    expect(accepted.error).toBeUndefined();
    expect(accepted.state.trickPlays).toHaveLength(2);
    expect(accepted.state.currentPlayerIndex).toBe(2);
  });

  it('verifyFollow:false 仍拒绝非法领出（混花色）', () => {
    const s = stateWithHands([
      [c('S', 6, 1), c('C', 7, 2), c('H', 3, 3)],
      [c('S', 2, 4)],
      [c('C', 4, 5)],
      [c('D', 4, 6)],
    ]);

    const r = playCards(s, 0, [c('S', 6, 1), c('C', 7, 2)], { verifyFollow: false });
    expect(r.error).toBeDefined();
  });

  it('verifyFollow:false 仍执行甩牌失败判据（罚分 + 强制降级）', () => {
    // S-JJ1010 拖拉机 + S-88 对，被 S-AAKK 盖：应罚分并强制出最长的被盖拖拉机
    const thrown = [
      c('S', 11, 0), c('S', 11, 1), c('S', 10, 2), c('S', 10, 3),
      c('S', 8, 4), c('S', 8, 5),
    ];
    const s = stateWithHands([
      [...thrown, c('H', 2, 80), c('H', 3, 81), c('C', 4, 82), c('D', 5, 83)],
      [c('S', 14, 10), c('S', 14, 11), c('S', 13, 12), c('S', 13, 13), c('H', 4, 84)],
      [c('H', 5, 85), c('C', 5, 86)],
      [c('H', 6, 87), c('D', 6, 88)],
    ]);

    const r = playCards(s, 0, thrown, { verifyFollow: false });
    expect(r.error).toBeUndefined();
    expect(r.forcedPlay).toEqual([
      c('S', 11, 0), c('S', 11, 1), c('S', 10, 2), c('S', 10, 3),
    ]);
    // P0 是庄家方 → 闲家 +10
    expect(r.state.attackerPoints).toBe(10);
    expect(r.state.throwPenalties).toEqual([1, 0]);
  });
});
