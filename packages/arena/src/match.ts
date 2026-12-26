/**
 * Single-match (2→A) loop — the arena core.
 *
 * Replicates the CLI's round flow (deal → reveal → bottom exchange → play →
 * scoring) with per-seat strategy injection:
 * - createInitialState(..., debug=false): failed 甩牌 auto-forces with penalty
 *   (debug=true would return an error instead, diverging from real play).
 * - finalizeReveal(state, isFirstHand): only hand 0 lets the revealer become
 *   declarer; later hands keep the rotated declarer (reveal only sets trump).
 * - Bottom exchange uses the BARE TrumpDeclaration (position-blind), matching
 *   the CLI — keeps the mirror fair.
 * - Lead/follow use buildAIContext (full observability), like the CLI.
 * - 上台判定 & 升级 both use finalPts (闲家最终分含抠底), fixing the CLI's
 *   gameLoop:218 inconsistency (rotation read raw attackerPoints).
 */
import {
  createInitialState, GamePhase, tryReveal, finalizeReveal, playCards,
  classify, bottomMultiplier, countBottomPoints, finalizeAttackerPoints,
  canRevealOrOverride,
} from '@poker/engine';
import { buildAIContext } from '@poker/ai';
import type { Card, CardSuit, GameState, PlayerState, Suit, TrumpDeclaration } from '@poker/engine';
import { Suit as SuitEnum, isPointRank } from '@poker/engine';
import { deckStream } from './rng.js';
import type { ArenaSeed } from './rng.js';
import { advanceLevel } from './advance-level.js';
import { settleAbort } from './abort-settlement.js';
import type { HandEvent, MatchResult, Strategy } from './types.js';

export const DEFAULT_MAX_HANDS = 200;

export interface MatchConfig {
  /** 64 位 base seed；pair k 对应链 k，第 i 手 = 该链 deck 流第 i 次抽取。 */
  seed: ArenaSeed;
  pairIndex: number;
  /** strategies[0] sits on seats 0&2, strategies[1] on seats 1&3. */
  strategies: [Strategy, Strategy];
  maxHands?: number;
  captureEvents?: boolean;
  onHand?: (ev: HandEvent) => void;
  /** false = 跳过跟牌验牌（调用方保证跟牌合法）；领出与甩牌判据保留。 */
  followVerify?: boolean;
}

export interface PlayHandOptions {
  deck: Card[];
  handIndex: number;
  declarerIdx: number;
  level: number;
  attackerLevel: number;
  isFirstHand: boolean;
  strategies: [Strategy, Strategy];
  /** false = 跳过跟牌验牌（调用方保证跟牌合法）；默认 true。 */
  followVerify?: boolean;
  /**
   * Override the declaration the reveal produced. Used by the NT arena, which
   * sweeps every seat × level over the same deal and always plays no-trump —
   * the reveal is still run (the deal filter guarantees it lands on NT
   * naturally), it just does not get to pick the declarer or the level.
   */
  forceDeclaration?: { declarerIdx: number; level: number };
  /**
   * Called once with the final state before playHand returns (including the
   * state of an aborted hand). Purely a capture hook — it cannot alter the
   * result. Used by the recording CLI to persist the full hand.
   */
  onComplete?: (state: GameState) => void;
  /**
   * Called only when a reveal attempt actually changes `currentReveal`.
   * Failed overrides/passes/invalid options do not trigger it.
   */
  onReveal?: (e: {
    dealIndex: number;
    player: number;
    suit: Suit | null;
    strength: number;
  }) => void;
  /** Called when an invalid throw was force-downgraded to a legal play. */
  onThrowFailure?: (e: {
    trickIndex: number;
    player: number;
    attemptedCards: Card[];
    penaltyDelta: number;
  }) => void;
}

/**
 * The four hands as dealt: card i goes to seat i % 4. `playHand` deals the same
 * way (round-robin, interleaved with the reveal), so anything that inspects a
 * deck before playing it — the NT arena's joker-pair filter, the bottom-exchange
 * tests — must split it with this function to see the hands the game will see.
 */
export function dealtHands(deck: Card[]): Card[][] {
  const hands: Card[][] = [[], [], [], []];
  for (let i = 0; i < 100; i++) hands[i % 4].push(deck[i]);
  return hands;
}

function countBySuit(hand: Card[]): Record<string, number> {
  const counts: Record<string, number> = { S: 0, H: 0, C: 0, D: 0 };
  for (const c of hand) {
    const s = c.suit as string;
    if (s in counts) counts[s] += 1;
  }
  return counts;
}

/** 扣绝一门: non-trump suits going 有→无 through the bottom exchange. */
function countVoidedSuits(before: Card[], after: Card[], config: TrumpDeclaration): number {
  const pre = countBySuit(before);
  const post = countBySuit(after);
  let killed = 0;
  for (const s of [SuitEnum.Spades, SuitEnum.Hearts, SuitEnum.Clubs, SuitEnum.Diamonds]) {
    if (config.trumpSuit !== null && s === config.trumpSuit) continue; // 主牌不算副牌
    if (pre[s] > 0 && post[s] === 0) killed += 1;
  }
  return killed;
}

/** The four empty seats, spelled the way playHand and naturalDeclaration both build them. */
function makePlayers(): [PlayerState, PlayerState, PlayerState, PlayerState] {
  return [0, 1, 2, 3].map(i => ({
    hand: [] as Card[], isHuman: false, name: `AI-${i + 1}`, index: i,
  })) as [PlayerState, PlayerState, PlayerState, PlayerState];
}

/**
 * Deal round-robin (reveal interleaved per card) and finalize the reveal.
 * Shared by playHand and naturalDeclaration so the two can never drift.
 */
function dealAndReveal(
  state: GameState, deck: Card[], level: number, isFirstHand: boolean,
  strategies: [Strategy, Strategy],
  onReveal?: PlayHandOptions['onReveal'],
): GameState {
  const dealt: Card[][] = [[], [], [], []];
  // The state is built fresh by the caller and not observed while dealing
  // (`tryReveal` only reads `players[p].hand`), so the hands can reference the
  // growing deal arrays in place; the final snapshot copies them once.
  state = {
    ...state,
    players: state.players.map((p, j) => ({ ...p, hand: dealt[j] })) as unknown as typeof state.players,
  };
  for (let i = 0; i < 100; i++) {
    const pi = i % 4;
    dealt[pi].push(deck[i]);
    for (let pj = 0; pj < 4; pj++) {
      const s = strategies[pj % 2];
      // 内置策略保证只在能生效时返回；此时规则上不可能生效就直接跳过，
      // 不进入 aiTryReveal。未声明该保证的自定义策略仍照常调用，以保留
      // 失败尝试写入 state.reveals 的行为。
      if (s.revealsOnlyWhenEffective
        && !canRevealOrOverride(state.players[pj].hand, pj, level, state.currentReveal)) {
        continue;
      }
      const rev = s.tryReveal(
        state.players[pj].hand, dealt[pj], pj, level, state.currentReveal,
        { isFirstHand, dealIndex: i, reveals: state.reveals },
      );
      if (rev) {
        const beforeReveal = state.currentReveal;
        const beforeCount = state.reveals.length;
        const next = tryReveal(state, pj, rev.suit);
        if (next.reveals.length > beforeCount && next.currentReveal !== beforeReveal) {
          const applied = next.reveals[next.reveals.length - 1];
          onReveal?.({
            dealIndex: i,
            player: applied.playerIndex,
            suit: applied.suit,
            strength: applied.strength,
          });
        }
        state = next;
      }
    }
  }
  state = {
    ...state,
    dealtCards: dealt.map(a => [...a]) as unknown as Card[][],
    bottomCards: deck.slice(100, 108),
    dealingComplete: true,
    phase: GamePhase.Revealing,
  };
  return finalizeReveal(state, isFirstHand);
}

/**
 * The declaration a deal's reveal lands on, without playing it. The solo arena
 * needs it *before* deciding whether to play a (deal, level): the long-suit
 * filter's longShape depends on which suits are 副牌. Replays the same reveal
 * as playHand, so the two agree by construction.
 *
 * Caveat: the reveal is strategy-driven (ai-0907's aiTryReveal differs from
 * ai's in the 4>3 case), so this is only well-defined when the caller's A and B
 * reveal alike — which the solo arena's L1/L2-vs-L0 isolation already assumes.
 */
export function naturalDeclaration(
  deck: Card[], declarerIdx: number, level: number, isFirstHand: boolean,
  strategies: [Strategy, Strategy],
): TrumpDeclaration {
  const state = dealAndReveal(
    createInitialState(makePlayers(), declarerIdx, level, false), deck, level, isFirstHand, strategies);
  return state.trumpDeclaration!;
}

/** Play one hand (小局) from a pre-shuffled deck. Returns the stat event. */
export function playHand(opts: PlayHandOptions): HandEvent {
  const { deck, handIndex, declarerIdx, level, attackerLevel, isFirstHand, strategies } = opts;
  const playOpts = { verifyFollow: opts.followVerify !== false };

  let state = createInitialState(makePlayers(), declarerIdx, level, false);

  // --- deal (round-robin, reveal interleaved per card) ---
  state = dealAndReveal(state, deck, level, isFirstHand, strategies, opts.onReveal);
  if (opts.forceDeclaration) {
    const fd = opts.forceDeclaration;
    state = {
      ...state,
      declarerIndex: fd.declarerIdx,
      trumpDeclaration: { declarerIndex: fd.declarerIdx, trumpSuit: null, level: fd.level },
    };
  }
  const t = state.trumpDeclaration!;
  const declarer = t.declarerIndex;
  const teamBanker = (declarer % 2) as 0 | 1;

  // --- bottom exchange (position-blind bare declaration, like the CLI) ---
  // 庄家先把 8 张底牌拿进手里（共 33 张），再从 33 张里扣 8 张入底。
  let errors = 0;
  const merged = [...state.players[declarer].hand, ...state.bottomCards];
  let { discard } = strategies[declarer % 2].chooseBottom(merged, t);
  const discardIds = Array.isArray(discard) ? discard.map(c => c.id) : [];
  const discardSet = new Set(discardIds);
  const invalidBottom = !Array.isArray(discard)
    || discard.length !== 8
    || discardSet.size !== 8
    || discard.some(c => !c || !merged.some(m => m.id === c.id));
  if (invalidBottom) {
    // 防御：策略返回了非法扣底（历史 bug：负数切片产生 >8 张），回退为
    // 均匀扣底（低分低张优先）并计入 errors，供合法性检测暴露
    errors += 1;
    discard = [...merged]
      .sort((a, b) => (isPointRank(a.rank) ? 100 : 0) + a.rank - ((isPointRank(b.rank) ? 100 : 0) + b.rank))
      .slice(0, 8);
  }
  const newHand = merged.filter(c => !discard.some(d => d.id === c.id));
  state = {
    ...state,
    players: state.players.map((p, i) =>
      i === declarer ? { ...p, hand: newHand } : p,
    ) as unknown as typeof state.players,
    bottomCards: discard,
    currentPlayerIndex: declarer,
    leadPlayerIndex: declarer,
  };
  // 扣绝口径：从庄家实际看到的 33 张（拿进底牌后）算起
  const killSuitCount = countVoidedSuits(merged, newHand, t);

  // --- play phase ---
  let aborted = false;
  let abortPlayerIdx: number | null = null;
  while (state.tricksPlayed < 25) {
    if (state.players.every(p => p.hand.length === 0)) break; // 全部出完提前结束
    const cp = state.currentPlayerIndex;
    const player = state.players[cp];
    if (player.hand.length === 0) { aborted = true; abortPlayerIdx = cp; break; }

    const isLeading = state.trickPlays.length === 0;
    const leadLen = isLeading ? 0 : state.trickPlays[0].cards.length;
    const ctx = buildAIContext(state, cp)!;
    const s = strategies[cp % 2];

    let cards: Card[];
    if (isLeading) {
      cards = s.lead(player.hand, ctx).cards;
    } else {
      const leadPlay = state.trickPlays[0];
      const leadSuit: CardSuit | null = leadPlay.leadSuit ?? leadPlay.cards[0]?.suit ?? null;
      if (!leadSuit) {
        cards = [player.hand[0]];
      } else {
        cards = s.follow(player.hand, leadPlay.cards, leadSuit, ctx).cards;
      }
    }

    // sanity fallbacks (mirrors cli/index.ts:603-611)
    let fallback = false;
    if (!cards || cards.length === 0 || cards.some(c => !c)) {
      fallback = true;
      cards = player.hand.slice(0, Math.max(1, leadLen));
    }
    if (!isLeading && cards.length !== leadLen) {
      fallback = true;
      const used = new Set(cards.filter(Boolean).map(c => c.id));
      const extra = player.hand.filter(c => !used.has(c.id));
      cards = [...cards.filter(Boolean), ...extra].slice(0, leadLen);
      if (cards.length < leadLen) { errors += fallback ? 1 : 0; aborted = true; abortPlayerIdx = cp; break; }
    }
    if (fallback) errors += 1;

    const beforePts = state.attackerPoints;
    const trickIndex = state.trickHistory.length;
    const res = playCards(state, cp, cards, playOpts);
    if (res.forcedPlay) {
      opts.onThrowFailure?.({
        trickIndex,
        player: cp,
        attemptedCards: cards.slice(),
        penaltyDelta: res.state.attackerPoints - beforePts,
      });
      state = res.state; // throw auto-forced with penalty
    } else if (res.error) {
      errors += 1; // 策略出了非法牌，引擎验牌回退
      const want = isLeading ? 1 : (state.trickPlays[0]?.cards.length ?? 1);
      const fb = playCards(state, cp, player.hand.slice(0, want), playOpts);
      if (fb.error) {
        errors += 1;
        const fb2 = playCards(state, cp, [player.hand[0]], playOpts);
        if (fb2.error) { aborted = true; abortPlayerIdx = cp; break; }
        state = fb2.state;
      } else {
        state = fb.state;
      }
    } else {
      state = res.state;
    }
    if (state.phase === GamePhase.RoundEnd) break;
  }

  // --- round result ---
  const lastTrick = state.trickHistory[state.trickHistory.length - 1];
  const mult = lastTrick ? bottomMultiplier(classify(lastTrick.plays[0].cards, t)) : 2;
  const bp = countBottomPoints(state.bottomCards);
  let attackerWonLastTrick = lastTrick
    ? lastTrick.winnerIndex % 2 !== teamBanker
    : false;
  let finalPts = Math.max(0, lastTrick
    ? finalizeAttackerPoints(state.attackerPoints, bp, mult, lastTrick.winnerIndex, declarer)
    : state.attackerPoints);
  let kouDiAdd = attackerWonLastTrick ? bp * mult : 0;

  // 中止小局按肇事方结算（详见 abort-settlement.ts）：
  // 闲家中止 → 当前分；庄家中止 → 闲家赢下当前墩和所有剩余墩。
  let settled = false;
  let abortCause: HandEvent['abortCause'] = null;
  if (aborted && abortPlayerIdx !== null) {
    const settlement = settleAbort(state, declarer, abortPlayerIdx, t);
    settled = true;
    abortCause = settlement.cause;
    finalPts = settlement.finalPts;
    attackerWonLastTrick = settlement.attackerWonLastTrick;
    kouDiAdd = settlement.kouDiAdd;
  }

  let tricksWonByTeam0 = 0;
  let cardsWonByTeam0 = 0;
  let leadsByTeam0 = 0;
  let leadCardsByTeam0 = 0;
  let leadCardsTotal = 0;
  for (const trick of state.trickHistory) {
    if (trick.winnerIndex % 2 === 0) {
      tricksWonByTeam0 += 1;
      cardsWonByTeam0 += trick.plays[0].cards.length;
    }
    if (trick.leadPlayerIndex % 2 === 0) {
      leadsByTeam0 += 1;
      leadCardsByTeam0 += trick.plays[0].cards.length;
    }
    leadCardsTotal += trick.plays[0].cards.length;
  }

  opts.onComplete?.(state);

  return {
    handIndex,
    level,
    attackerLevel,
    declarerIdx: declarer,
    teamBanker,
    trumpSuit: t.trumpSuit,
    bottomPoints: bp,
    killSuitCount,
    attackerWonLastTrick,
    kouDiAdd,
    finalPts,
    bankerWon: finalPts < 80,
    tricksPlayed: state.trickHistory.length,
    tricksWonByTeam0,
    cardsWonByTeam0,
    leadsByTeam0,
    leadCardsByTeam0,
    leadCardsTotal,
    errors,
    aborted,
    settled,
    abortCause,
    abortPlayerIdx,
  };
}

/** One full match (2→A) with 必打 K/A. winnerTeam null = draw at maxHands. */
export function playMatch(cfg: MatchConfig): MatchResult {
  const maxHands = cfg.maxHands ?? DEFAULT_MAX_HANDS;
  const events: HandEvent[] = cfg.captureEvents ? [] : [];
  const sideLevels: [number, number] = [2, 2];
  let declarerIdx = 0;
  let handIndex = 0;
  let abortedHands = 0;
  let settledHands = 0;
  let unsettledAborts = 0;
  // 与记录器同一顺序流：两场镜像各自从链起点重建，逐手取下一副牌。
  const nextDeck = deckStream(cfg.seed, cfg.pairIndex);

  while (handIndex < maxHands) {
    const team = (declarerIdx % 2) as 0 | 1;
    const level = sideLevels[team];
    const attackerLevel = sideLevels[team === 0 ? 1 : 0];
    const deck = nextDeck();

    const ev = playHand({
      deck, handIndex, declarerIdx, level, attackerLevel,
      isFirstHand: handIndex === 0,
      strategies: cfg.strategies,
      followVerify: cfg.followVerify,
    });
    if (cfg.onHand) cfg.onHand(ev);

    handIndex += 1;
    if (ev.aborted) {
      abortedHands += 1;
      if (!ev.settled) {
        unsettledAborts += 1;
        continue; // 中止局也消耗 handIndex，保证镜像两场 seed 对齐
      }
      settledHands += 1; // 已结算中止局照常推进升级与统计
    }
    events.push(ev);

    // 升级应用于实际获胜方：庄家赢 → 庄家队；闲家上台 → 闲家队。
    // 首局亮主可能让另一队的人当上庄家（ev.teamBanker ≠ 预定庄家的 team），
    // 因此队伍与等级都按实际庄家取，和 CLI settleRound(declarerIdx) 一致。
    const bankerTeam = ev.teamBanker;
    const bankerLevel = bankerTeam === team ? level : attackerLevel;
    const otherLevel = bankerTeam === team ? attackerLevel : level;
    const advancingTeam = ev.bankerWon ? bankerTeam : (bankerTeam === 0 ? 1 : 0);
    const adv = advanceLevel(ev.bankerWon ? bankerLevel : otherLevel, ev.finalPts);
    sideLevels[advancingTeam] = adv.newLevel;
    if (adv.matchOver) {
      // matchOver 只可能发生在庄家在 A(14) 打赢 → 胜方即实际庄家队
      return {
        winnerTeam: bankerTeam, handsPlayed: handIndex - unsettledAborts, abortedHands,
        settledHands, capped: false,
        finalLevels: [...sideLevels] as [number, number], events,
      };
    }
    // 轮转基于实际庄家（首局亮主者可能顶替预定庄家），与 cli gameLoop:255 一致
    declarerIdx = adv.attackerSits ? (ev.declarerIdx + 1) % 4 : (ev.declarerIdx + 2) % 4;
  }

  return {
    winnerTeam: null, handsPlayed: handIndex - unsettledAborts, abortedHands,
    settledHands, capped: true,
    finalLevels: [...sideLevels] as [number, number], events,
  };
}
