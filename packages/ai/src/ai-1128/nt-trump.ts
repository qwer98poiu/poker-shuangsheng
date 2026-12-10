/**
 * NT trump drawing (无主吊主) — the six rules that pick a safe trump lead.
 *
 * 消费方是通用领出阶梯（`generic-lead.ts`）：等级为分牌（5/10/K）时在通用 6 档返回，
 * 其余等级延后到通用 9（排在通用 8 之后）。全部单张/对子/拖拉机都在同一档返回，
 * 规则本身不随位置变化。
 */
import type { Card } from '../types.js';
import { Rank, SpecialSuit, isPointRank } from '../types.js';
import { getEffectiveRank } from '../model.js';
import { findAllPairs, detectTractors } from '../pattern/index.js';
import type { AIContext } from './types.js';
import { canFormJokerPair, opponentsHaveTrump } from './nt-tracking.js';
import { breaksPairIn, levelSingleTiebreak } from './utils.js';

export function shouldDrawTrumpInNT(ctx: AIContext): boolean {
  if (!ctx.ntState) return false;
  const s = ctx.ntState;

  // Rule 1: Opponents have no trump -> stop unless level is points + attacker leading + not yet 80
  if (!opponentsHaveTrump(s, ctx.myIndex)) {
    if (!isPointRank(ctx.level as Rank)) return false;
    if (!ctx.isAttacker || ctx.playCount > 0) return false;
    if (ctx.attackerPoints >= 80) return false;
    return true;
  }

  return true;
}

/**
 * 最小级牌单张（不拆级牌对），没有则 null。
 *
 * 级牌对由 Rule 3 先整体出，本函数只负责单张；若某张级牌是某对的一员则跳过它，
 * 避免"为了吊一张主拆级牌对"。只有全部级牌都成对时才返回 null（此时交给后续
 * 小王/大王兜底，或上层 Rule 3 已经出过对子）。
 */
function smallestLevelSingle(trumpCards: Card[], ctx: AIContext): Card | null {
  const levelCards = trumpCards.filter(c => c.suit !== SpecialSuit.Joker);
  const singles = levelCards.filter(c => !breaksPairIn(levelCards, c));
  if (singles.length === 0) return null;
  return [...singles].sort((a, b) => (getEffectiveRank(a, ctx) - getEffectiveRank(b, ctx))
    || levelSingleTiebreak(a, b, singles, ctx))[0];
}

export function pickNTTrumpLead(
  hand: Card[],
  trumpCards: Card[],
  ctx: AIContext,
): { cards: Card[]; reason: string } | null {
  const s = ctx.ntState!;
  const myTrumpPairs = findAllPairs(trumpCards);
  const levelPairs = myTrumpPairs.filter(p => p[0].suit !== SpecialSuit.Joker);
  const jokerPairs = myTrumpPairs.filter(p => p[0].suit === SpecialSuit.Joker);
  const smallJokerPair = jokerPairs.find(p => p[0].rank === Rank.SmallJoker);
  const opponents = [0, 1, 2, 3].filter(p => p % 2 !== ctx.myIndex % 2);
  const partnerIndex = (ctx.myIndex + 2) % 4;
  const oppsHaveTrump = opponents.some(p => s.maxTrumpCounts[p] > 0);
  // 「除我之外没有任何人可能持王」：canHaveJoker 同时含未见的可能位置与已亮主公开的
  // 王。只看 allUnseenJokersOnOurSide 会在「所有王都已公开」时空真，漏掉对手已知的王
  // （2026-11-23 导出实测：1,884 次级牌单张里 448 次对手仍持王，328 次被公开王盖）。
  const noOtherCanHaveJoker = !s.canHaveJoker[partnerIndex]
    && opponents.every(p => !s.canHaveJoker[p]);
  // 小王只可能被大王盖；队友/对手的小王与它同级，平级领出方赢，不算威胁。
  const noOtherCanHaveBigJoker = !s.canHaveBigJoker[partnerIndex]
    && opponents.every(p => !s.canHaveBigJoker[p]);

  // Rule 5 (highest): SJ pair + level pair forms tractor -> lead if opponents can't beat
  if (smallJokerPair && levelPairs.length > 0) {
    for (const lp of levelPairs) {
      const tractorCandidate = [...smallJokerPair, ...lp];
      const tractors = detectTractors(tractorCandidate, ctx);
      if (tractors.length > 0 && tractors.some(t => t.length === 4)) {
        // SJ+level tractor can only be beaten by BJ+SJ tractor (BJ+SJ pair from 1 player)
        const canAnyBeat = opponents.some(p =>
          s.canFormPair[p] && s.canHaveBigJoker[p] && s.canHaveSmallJoker[p],
        );
        if (!canAnyBeat) {
          return { cards: tractorCandidate, reason: '吊主(小王对+级牌对拖拉机)' };
        }
      }
    }
  }

  // Rule 3: Level pair exists + no opponent joker pair -> lead level pair
  if (levelPairs.length > 0) {
    const noOpponentJokerPair = opponents.every(
      p => !canFormJokerPair(p, s),
    );
    if (noOpponentJokerPair && oppsHaveTrump) {
      levelPairs.sort((a, b) =>
        getEffectiveRank(a[0], ctx) - getEffectiveRank(b[0], ctx),
      );
      return { cards: levelPairs[0], reason: '吊主(级牌对，对手无王对)' };
    }
  }

  // Rule 4：最低安全主单张优先——「有大王」只是兜底，不是"有就出"。
  //   (a) 除我之外三家都不可能持任何王 → 出最小级牌单张。级牌有效点数 800，没人有王时
  //       只剩同级牌、NT 平级领出方赢；级牌对已由 Rule 3 先出，这里只取非拆对的级牌单。
  //       条件必须含对手：队友不知道我手里控制着王，第三家跟牌时会把我的低张级牌当成
  //       "可能被第四家王盖"，拿自己的王来盖（信息差，不是队友 bug）；对手已知的王（亮主
  //       公开、尚未打出）同样能盖。只有三家都可能无王时才安全。
  //   (b) 有小王，且除我之外三家都不可能持大王 → 出小王（安全，且不必拆大王对）。
  //   (c) 否则有大王 → 出大王（同点数的王盖不过，永远安全）。
  //   (d) 以下 (d)/Rule 2 是改动前的兜底：安全低张不成立时仍吊主，不把吊主降级成
  //       非主领出。本意是「能换低张才换」，换不了就保持基线的吊主。
  const myBigJokers = trumpCards.filter(c => c.rank === Rank.BigJoker);
  const mySmallJokers = trumpCards.filter(c => c.rank === Rank.SmallJoker);

  if (noOtherCanHaveJoker && oppsHaveTrump) {
    const levelSingle = smallestLevelSingle(trumpCards, ctx);
    if (levelSingle) return { cards: [levelSingle], reason: '吊主(级牌)' };
  }

  if (mySmallJokers.length > 0 && noOtherCanHaveBigJoker && oppsHaveTrump) {
    return { cards: [mySmallJokers[0]], reason: '吊主(小王，大王全在我方)' };
  }

  if (myBigJokers.length > 0 && oppsHaveTrump) {
    return { cards: [myBigJokers[0]], reason: '吊主(大王)' };
  }

  // (d) 兜底：安全低张不成立时，仍按改动前的条件吊主。这次改动的本意是
  //     「能安全换低张时换低张」，换不了时应退回基线的小王，而不是把一次吊主
  //     改成非主领出——否则会把大量原本能赢的吊主降级掉。
  if (mySmallJokers.length > 0 && s.allUnseenBigJokersOnOurSide && oppsHaveTrump) {
    return { cards: [mySmallJokers[0]], reason: '吊主(小王，大王全在我方)' };
  }

  // Rule 2（原兜底，保留原条件）：所有未出王在我方 → 出级牌 / 最小主。
  // 这里只负责「不减少吊主」；安全换低张由上面的 (a)(b) 负责。
  if (s.allUnseenJokersOnOurSide) {
    const levelCards = trumpCards.filter(c => c.suit !== SpecialSuit.Joker);
    if (levelCards.length > 0) {
      levelCards.sort((a, b) => (getEffectiveRank(a, ctx) - getEffectiveRank(b, ctx))
        || levelSingleTiebreak(a, b, levelCards, ctx));
      return { cards: [levelCards[0]], reason: '吊主(级牌)' };
    }
    if (trumpCards.length > 0) {
      trumpCards.sort((a, b) => getEffectiveRank(a, ctx) - getEffectiveRank(b, ctx));
      return { cards: [trumpCards[0]], reason: '吊主' };
    }
  }

  // Rule 6: Opponents can't form pairs -> drawing single is safe
  const allOpponentsNoPair = opponents.every(p => !s.canFormPair[p]);
  if (allOpponentsNoPair && trumpCards.length > 0) {
    trumpCards.sort((a, b) => (getEffectiveRank(a, ctx) - getEffectiveRank(b, ctx))
      || levelSingleTiebreak(a, b, trumpCards, ctx));
    return { cards: [trumpCards[0]], reason: '吊主(对手无对)' };
  }

  return null; // Not advantageous to draw
}
