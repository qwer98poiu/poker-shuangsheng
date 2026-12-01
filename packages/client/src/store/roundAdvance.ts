/**
 * 局末升级结算（纯函数）：与 gameStore.startNewRound 同源，供等级框显示
 * “x➜y”（当前等级➜下一局等级）复用，避免两处口径漂移。
 */
import type { RoundOutcome } from '@poker/engine';
import { advanceLevel } from '@poker/engine';

export interface RoundAdvance {
  /** 获胜方（接下来升级/当庄的一队）：0/1 = index % 2。 */
  team: 0 | 1;
  /** 当前等级。 */
  from: number;
  /** 下一局等级；可能等于 from（闲家上台不升级、K 上台停在 K、A 封顶）。 */
  to: number;
  /** 庄家在 A 打赢 → 比赛结束。 */
  matchOver: boolean;
}

/** 升级/当庄的一方：闲家上台时是闲家队，否则是庄家队。 */
export function advancingTeam(
  declarerIndex: number,
  outcome: Pick<RoundOutcome, 'attackerSits'>,
): 0 | 1 {
  return (outcome.attackerSits ? (declarerIndex + 1) % 2 : declarerIndex % 2) as 0 | 1;
}

export function roundEndAdvance(
  teamLevels: readonly [number, number],
  declarerIndex: number,
  outcome: RoundOutcome,
): RoundAdvance {
  const team = advancingTeam(declarerIndex, outcome);
  const adv = advanceLevel(teamLevels[team], outcome.finalPts);
  return { team, from: teamLevels[team], to: adv.newLevel, matchOver: adv.matchOver };
}

/** 等级框视角：获胜方相对本地玩家是“我方”还是“对方”。 */
export function advanceSide(advance: RoundAdvance, localPlayerIndex: number): 'my' | 'opp' {
  return advance.team === localPlayerIndex % 2 ? 'my' : 'opp';
}
