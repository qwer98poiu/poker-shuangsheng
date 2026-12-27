import { create } from 'zustand';
import type { Card, GameState, PlayerState, AIReason, Trick } from '@poker/engine';
import {
  createFullDeck,
  createInitialState, GamePhase,
  tryReveal, finalizeReveal, playCards,
  computeRoundOutcome,
  canRevealOrOverride,
  suitLabel, rankLabel,
  seededShuffle,
} from '@poker/engine';
import { aiTryReveal, aiChooseBottomCards, aiLeadPlay, aiFollowPlay, buildAIContext } from '@poker/ai';
import type { Suit as SuitType } from '@poker/engine';
import { devParams, seedFor } from '../dev.js';
import { buildFailedThrow, type FailedThrow } from './throwFailure.js';
import { roundEndAdvance } from './roundAdvance.js';

// Interval helper: divide by dev speed (?speed / auto mode) for fast automated runs.
// Exported for persistence.ts (restore resume delays use the same speed logic).
export const tick = (ms: number) => Math.max(1, Math.round(ms / devParams.speed));

/** 随机基种子：9 位以内整数，可直接填回 ?seed=N 复现。 */
const randomGameSeed = (): number => Math.floor(Math.random() * 1_000_000_000);

// ===== AI 托管 =====
// 同一时刻最多一个待执行的托管动作。custodySeq 是代际 token：取消托管、开局、
// 小局结束或开始新动作时自增，旧定时器回调发现代际不符即放弃。
let custodySeq = 0;
/** 选牌 → 出牌（或扣底）的停留定时器。 */
let custodyTimer: ReturnType<typeof setTimeout> | null = null;
/** 上一家落牌 → 托管选牌的前置等待定时器（0.3s，与 AI 的 0.8s 节拍衔接）。 */
let custodySelectTimer: ReturnType<typeof setTimeout> | null = null;

/** 结束当前托管代际：清掉待执行动作，旧回调据此放弃。 */
const stopCustody = (): void => {
  custodySeq += 1;
  if (custodyTimer !== null) { clearTimeout(custodyTimer); custodyTimer = null; }
  if (custodySelectTimer !== null) { clearTimeout(custodySelectTimer); custodySelectTimer = null; }
};

export type GameMode = 'setup' | 'playing';

interface StoreState {
  mode: GameMode;
  gameState: GameState | null;
  /** 首局自动抢庄（亮主阶段自动亮/自保/反主；对王除外）。设置面板可关，默认开。 */
  autoGrabDealer: boolean;
  localPlayerIndex: number;
  selectedCardIds: string[];
  aiPlayers: boolean[];
  message: string;
  errorMessage: string | null;
  debug: boolean;
  /** AI 托管：本地人类座位交给 AI 决策（亮主/扣底/出牌），本小局结束自动关闭。
   *  局内刷新从快照恢复；下一局需重新手动开启。 */
  custody: boolean;
  lastTrickReview: boolean;
  highlightedCards: string[];
  /** 上一墩结算显示（第四家出牌后保留到下一墩第一张牌出现）。 */
  settledTrick: Trick | null;
  /** 甩牌失败桌面临时展示（原始尝试牌 + 强制打出 id + 文案）。
   *  清空唯一责任方 = store：后续任何成功出牌使 tricksPlayed 增加（墩结算）、
   *  新局、开局、快照恢复时置 null；墩内跟牌不清（灰牌持续到本墩结算）。 */
  failedThrow: FailedThrow | null;
  /** 0-based round number (used for deterministic per-round seeds + first-round reveal). */
  roundNumber: number;
  /** 本场牌局基种子：来自 ?seed=N，否则开局随机生成；第 N 局牌堆用
   *  seedFor(gameSeed, N) 洗牌。数字填回 ?seed=N 可复现（调试菜单显示）。 */
  gameSeed: number | null;
  /** Levels per team (team = declarerIndex % 2). */
  teamLevels: [number, number];
  /** A-side won the match (banker wins at A). Stops auto-starting new rounds. */
  matchOver: boolean;
  /** 唯一可出自动选中的牌：不可放下（deselect/clear 均保留，出牌后释放）。 */
  lockedCardIds: string[];
  /** 当前局的洗牌结果（108 张）：发牌进度快照恢复所需（runDealStep 原以闭包持有，
   *  刷新即丢）；扣底开始后清空。 */
  dealingDeck: Card[] | null;
  /** 对局代际号：每次 startGame / quitGame +1。旧代排期的延迟回调（发牌链、
   *  AI 出牌链、墩结算、局末开新局、托管选牌）一律作废——否则退出后马上开
   *  新局，旧局定时器会落进新局；连点重开也会让两条发牌链互相穿插。 */
  generation: number;
}

interface StoreActions {
  /** seed：设置页调试模式下输入的基种子（null/省略则用 ?seed=N 或随机生成）。 */
  startGame: (aiConfig: boolean[], debug: boolean, autoGrabDealer?: boolean, seed?: number | null) => void;
  /** 结束当前对局并回到设置界面：停托管、作废延迟链、清空牌局数据（设置保留）。 */
  quitGame: () => void;
  selectCard: (cardId: string) => void;
  deselectCard: (cardId: string) => void;
  clearSelection: () => void;
  autoSelectCards: (cardIds: string[]) => void;
  lockCards: (cardIds: string[]) => void;
  clearLockedCards: () => void;
  submitPlay: () => void;
  submitBottomExchange: () => void;
  humanReveal: (suit: SuitType | null) => void;
  humanPassReveal: () => void;
  runAiTurns: () => void;
  startNewRound: () => void;
  toggleLastTrickReview: () => void;
  getHint: () => void;
  getBottomHint: () => void;
  runDealStep: (deck: Card[]) => void;
  finalizeRevealAndBottom: () => void;
  /** 开/关 AI 托管（本地人类座位）。 */
  toggleCustody: () => void;
  /** 按当前阶段执行合适的托管动作（开局/恢复/切换后调用）。 */
  runCustody: () => void;
  /** 托管亮主决策：发牌期由 runDealStep 逐张调用，亮主期一次性调用。 */
  decideCustodyReveal: () => void;
  /** 托管出牌：先一次性选牌，停留后走与 AI 座位相同的出牌路径。 */
  beginCustodyTurn: () => void;
  /** 托管扣底：选中 AI 推荐的 8 张，停留后扣底。 */
  beginCustodyBottom: () => void;
  /** 应用托管的出牌决策（与 AI 座位共用的执行路径）。 */
  applyCustodyPlay: (playerIndex: number, cards: Card[], reason: string, isLeading: boolean) => void;
  /** 应用任意座位的 AI 出牌决策（AI 座位立即调用，托管座位停留后调用）。 */
  applyAiPlay: (playerIndex: number, cards: Card[], reason: string, isLeading: boolean) => void;
  /** 出牌后安排下一手：托管座位 0.3s 后开始选牌，其余按既有 AI 节奏续链。 */
  scheduleNextTurn: (stateAfter: GameState, opts: { humanJustPlayed: boolean; throwFailed: boolean }) => void;
}

export type GameStore = StoreState & StoreActions;

/** 墩结算显示：第四家出牌后 trickPlays 清空，把上一墩保留到下一墩第一张牌出现。 */
export function settledFrom(prev: GameState, next: GameState): Trick | null {
  if (next.trickPlays.length === 0 && next.tricksPlayed > prev.tricksPlayed) {
    return next.trickHistory[next.trickHistory.length - 1] ?? null;
  }
  return null;
}

const emptyPlayersOf = (aiConfig: boolean[]): [PlayerState, PlayerState, PlayerState, PlayerState] =>
  [0, 1, 2, 3].map(i => ({
    hand: [] as Card[],
    isHuman: !aiConfig[i],
    name: aiConfig[i] ? `AI-${i + 1}` : `玩家${i + 1}`,
    index: i,
  })) as [PlayerState, PlayerState, PlayerState, PlayerState];

export const useGameStore = create<GameStore>((set, get) => {
  /** 代际守卫的延迟调度：ms 后执行 fn；期间若发生过 startGame / quitGame 则作废。 */
  const later = (gen: number, ms: number, fn: () => void): ReturnType<typeof setTimeout> =>
    setTimeout(() => { if (get().generation === gen) fn(); }, tick(ms));

  return {
  mode: 'setup',
  gameState: null,
  autoGrabDealer: true,
  localPlayerIndex: 0,
  selectedCardIds: [],
  aiPlayers: [false, true, true, true],
  message: '',
  errorMessage: null,
  debug: false,
  custody: false,
  lastTrickReview: false,
  highlightedCards: [],
  settledTrick: null,
  failedThrow: null,
  roundNumber: 0,
  gameSeed: null,
  teamLevels: [2, 2],
  matchOver: false,
  lockedCardIds: [],
  dealingDeck: null,
  generation: 0,

  startGame: (aiConfig: boolean[], debug: boolean, autoGrabDealer = true, seed: number | null = null) => {
    stopCustody();
    // 每场都有基种子：设置页输入 > ?seed=N > 随机生成；同一基种子复现同一场牌局。
    const gameSeed = seed ?? devParams.seed ?? randomGameSeed();
    const deck = seededShuffle(createFullDeck(), seedFor(gameSeed, 0));
    // 首局亮主前的预定庄家固定 P0（与 CLI gameLoop(0, ...) 一致）；
    // 亮主者顶庄，故这只是"无人亮主"时的兜底，不再是随机值。
    const declarerIdx = 0;
    const state = createInitialState(emptyPlayersOf(aiConfig), declarerIdx, 2, debug);

    set({
      mode: 'playing',
      gameState: { ...state, phase: GamePhase.Dealing },
      aiPlayers: aiConfig,
      autoGrabDealer,
      selectedCardIds: [],
      message: '发牌中...',
      errorMessage: null,
      debug,
      custody: false,
      lastTrickReview: false,
      highlightedCards: [],
      roundNumber: 0,
      gameSeed,
      teamLevels: [2, 2],
      matchOver: false,
      dealingDeck: deck,
      failedThrow: null,
      generation: get().generation + 1, // 旧局挂起的延迟回调全部作废（见 later）
    });

    get().runDealStep(deck);
  },

  quitGame: () => {
    if (get().mode !== 'playing') return;
    stopCustody();
    set({
      generation: get().generation + 1, // 旧局挂起的延迟回调全部作废（见 later）
      mode: 'setup',
      gameState: null,
      selectedCardIds: [],
      lockedCardIds: [],
      message: '',
      errorMessage: null,
      custody: false,
      lastTrickReview: false,
      highlightedCards: [],
      settledTrick: null,
      failedThrow: null,
      roundNumber: 0,
      gameSeed: null,
      teamLevels: [2, 2],
      matchOver: false,
      dealingDeck: null,
    });
  },

  runDealStep: (deck: Card[]) => {
    const state = get().gameState;
    if (!state || (state.phase !== GamePhase.Dealing && state.phase !== GamePhase.Revealing)) return;

    const dealt = state.dealtCards;
    const totalDealt = dealt.reduce((s, a) => s + a.length, 0);
    const targetDealt = 100;

    if (totalDealt >= targetDealt) {
      // done dealing → reveal phase
      const hands = dealt;
      const bottom = deck.slice(100, 108);
      const newPlayers = state.players.map((p, i) => ({
        ...p,
        hand: [...hands[i]],
      })) as [PlayerState, PlayerState, PlayerState, PlayerState];

      const afterDeal: GameState = {
        ...state,
        players: newPlayers,
        bottomCards: bottom,
        dealingComplete: true,
        phase: GamePhase.Revealing,
      };

      set({ gameState: afterDeal, message: '发牌完毕，亮主阶段' });

      // spectator (all AI): finalize shortly; otherwise wait for the human.
      if (get().aiPlayers.every(Boolean)) {
        later(get().generation, 300, () => get().finalizeRevealAndBottom());
      }
      return;
    }

    // deal one card
    const nextPlayer = totalDealt % 4;
    const card = deck[totalDealt];
    const newDealt = dealt.map((a, i) => i === nextPlayer ? [...a, card] : a);

    const newPlayers = state.players.map((p, i) => ({
      ...p,
      hand: [...newDealt[i]],
    })) as [PlayerState, PlayerState, PlayerState, PlayerState];

    const newState: GameState = { ...state, players: newPlayers, dealtCards: newDealt };

    // AI reveal check — all four seats, same as CLI (no break: tryReveal
    // itself applies the strength hierarchy). 托管中的本地座位也用同一节奏逐张评估。
    const { aiPlayers, custody, localPlayerIndex, roundNumber } = get();
    let afterReveal = newState;
    for (const pi of [0, 1, 2, 3]) {
      if (!aiPlayers[pi] && !(custody && pi === localPlayerIndex)) continue;
      // aiTryReveal 只在能生效时返回；规则上不可能生效就不调用。
      if (!canRevealOrOverride(
        newPlayers[pi].hand, pi, newState.currentLevel, newState.currentReveal,
      )) continue;
      const rev = aiTryReveal(
        newPlayers[pi].hand,
        newDealt[pi],
        pi,
        newState.currentLevel,
        newState.currentReveal,
        {
          isFirstHand: roundNumber === 0,
          dealIndex: totalDealt,
          reveals: afterReveal.reveals,
        },
      );
      if (rev) afterReveal = tryReveal(afterReveal, pi, rev.suit);
    }

    set({
      gameState: afterReveal,
      // 发牌进度按本地玩家手牌显示（分母 25）
      message: `发牌中... ${newPlayers[get().localPlayerIndex].hand.length}/25`,
    });

    later(get().generation, 120, () => get().runDealStep(deck)); // 100 张 × 120ms ≈ 12 秒发完
  },

  /** Finalize reveal (human "确定" or spectator auto) then run bottom exchange. */
  finalizeRevealAndBottom: () => {
    const gen = get().generation;
    const gs = get().gameState;
    if (!gs || gs.phase !== GamePhase.Revealing) return;

    // Round 1 only: the revealer takes over the scheduled dealer.
    const finalized = finalizeReveal(gs, get().roundNumber === 0);
    const config = finalized.trumpDeclaration!;
    const declarerIdx = config.declarerIndex;
    const declarer = finalized.players[declarerIdx];

    if (get().aiPlayers[declarerIdx]) {
      // AI 庄家：与人类分支、与引擎策略契约同口径——先把底牌拿进手（33 张），
      // 再从中选 8 张扣入底牌。拿上来的牌可以再扣回去。
      const merged = [...declarer.hand, ...finalized.bottomCards];
      const { discard } = aiChooseBottomCards(merged, config);
      const discarded = new Set(discard.map(d => d.id));
      const withBottom = merged.filter(c => !discarded.has(c.id));
      const newPlayers = finalized.players.map((p, i) =>
        i === declarerIdx ? { ...p, hand: withBottom } : p,
      ) as [PlayerState, PlayerState, PlayerState, PlayerState];

      const ready: GameState = {
        ...finalized,
        players: newPlayers,
        bottomCards: discard,
        phase: GamePhase.Playing,
        currentPlayerIndex: declarerIdx,
        leadPlayerIndex: declarerIdx,
        initialHands: newPlayers.map(p => p.hand),
      };

      set({
        gameState: ready,
        message: `出牌开始！${ready.players[declarerIdx].name} 领出`,
        dealingDeck: null, // 发牌结束，洗牌堆不再需要（快照随之瘦身）
      });
      later(gen, 600, () => get().runAiTurns());
    } else {
      // Human declarer: merge bottom into hand (33 cards) and wait for selection.
      const withBottom = [...declarer.hand, ...finalized.bottomCards];
      const newPlayers = finalized.players.map((p, i) =>
        i === declarerIdx ? { ...p, hand: withBottom } : p,
      ) as [PlayerState, PlayerState, PlayerState, PlayerState];

      const ready: GameState = {
        ...finalized,
        players: newPlayers,
        phase: GamePhase.BottomExchange,
        currentPlayerIndex: declarerIdx,
        leadPlayerIndex: declarerIdx,
      };

      set({
        gameState: ready,
        selectedCardIds: [],
        lockedCardIds: [],
        message: '请选择8张手牌扣入底牌',
        dealingDeck: null, // 发牌结束，洗牌堆不再需要（快照随之瘦身）
      });
      // 托管庄家：进入扣底即由 AI 选 8 张（停留后扣底）
      if (get().custody) get().beginCustodyBottom();
    }
  },

  selectCard: (cardId: string) => {
    set(s => ({
      selectedCardIds: s.selectedCardIds.includes(cardId)
        ? s.selectedCardIds
        : [...s.selectedCardIds, cardId],
    }));
  },

  deselectCard: (cardId: string) => {
    // 唯一可出自动选中的牌不可放下
    if (get().lockedCardIds.includes(cardId)) return;
    set(s => ({
      selectedCardIds: s.selectedCardIds.filter(id => id !== cardId),
    }));
  },

  clearSelection: () => {
    // 锁定牌保留（不可放下），其余清空
    const locked = get().lockedCardIds;
    set({ selectedCardIds: locked, highlightedCards: [] });
  },

  /** 唯一可出自动选中：选中并锁定（不可放下）。 */
  autoSelectCards: (cardIds: string[]) => {
    set({ selectedCardIds: cardIds, lockedCardIds: cardIds });
  },

  /** 必出牌锁定：追加到选中并锁定（不可放下），不覆盖用户已选的其他牌。 */
  lockCards: (cardIds: string[]) => {
    set(s => ({
      selectedCardIds: [...s.selectedCardIds, ...cardIds.filter(id => !s.selectedCardIds.includes(id))],
      lockedCardIds: [...s.lockedCardIds, ...cardIds.filter(id => !s.lockedCardIds.includes(id))],
    }));
  },

  /** 出牌/新墩后释放锁定。 */
  clearLockedCards: () => set({ lockedCardIds: [] }),

  humanReveal: (suit: SuitType | null) => {
    const { gameState, localPlayerIndex } = get();
    if (!gameState || (gameState.phase !== GamePhase.Revealing && gameState.phase !== GamePhase.Dealing)) return;
    // tryReveal applies the strength hierarchy internally (via getRevealOptions).
    const revealed = tryReveal(gameState, localPlayerIndex, suit);
    if (revealed.currentReveal === gameState.currentReveal && revealed.reveals.length === gameState.reveals.length) {
      set({ message: '亮主失败（力量不够）' });
      return;
    }
    const rev = revealed.currentReveal;
    set({
      gameState: revealed,
      message: rev ? `已亮主: ${rev.suit ? suitLabel(rev.suit) + rankLabel(revealed.currentLevel) : '无主'}` : '亮主阶段',
    });
    // 不在此处 finalize：亮/反成功后停留亮主阶段，由 GameTable 的 3 秒静默
    // 倒计时接管（currentReveal 变化即重置；走完无人再亮才进扣底）——
    // 否则"倒计时内反主"会被同步扣底短路，倒计时永远看不到重置。
  },

  /** Human ends the reveal phase ("确定" button). */
  humanPassReveal: () => {
    const gs = get().gameState;
    if (!gs || gs.phase !== GamePhase.Revealing) return;
    get().finalizeRevealAndBottom();
  },

  submitBottomExchange: () => {
    const gen = get().generation;
    const { gameState, selectedCardIds } = get();
    if (!gameState || gameState.phase !== GamePhase.BottomExchange) return;
    if (!gameState.trumpDeclaration) return;

    const declarerIdx = gameState.trumpDeclaration.declarerIndex;
    const declarer = gameState.players[declarerIdx];
    const discarded = declarer.hand.filter(c => selectedCardIds.includes(c.id));

    if (discarded.length !== 8) {
      set({ errorMessage: `必须选8张牌扣底，已选 ${discarded.length} 张` });
      return;
    }

    const discardedIds = new Set(discarded.map(d => d.id));
    const withBottom = declarer.hand.filter(c => !discardedIds.has(c.id));
    const newPlayers = gameState.players.map((p, i) =>
      i === declarerIdx
        ? { ...p, hand: withBottom }
        : p,
    ) as [PlayerState, PlayerState, PlayerState, PlayerState];

    const ready: GameState = {
      ...gameState,
      players: newPlayers,
      bottomCards: discarded,
      phase: GamePhase.Playing,
      currentPlayerIndex: declarerIdx,
      leadPlayerIndex: declarerIdx,
      initialHands: newPlayers.map(p => p.hand),
    };

    set({
      gameState: ready,
      selectedCardIds: [],
      lockedCardIds: [],
      message: `出牌开始！${ready.players[declarerIdx].name} 领出`,
      errorMessage: null,
    });

    later(gen, 600, () => get().runAiTurns());
  },

  submitPlay: () => {
    const gen = get().generation;
    const { gameState, selectedCardIds, localPlayerIndex } = get();
    if (!gameState || gameState.phase !== GamePhase.Playing) return;
    if (gameState.currentPlayerIndex !== localPlayerIndex) return;

    const player = gameState.players[localPlayerIndex];
    const cards = player.hand.filter(c => selectedCardIds.includes(c.id));
    if (cards.length === 0) { set({ errorMessage: '请先选牌' }); return; }

    const result = playCards(gameState, localPlayerIndex, cards);
    if (result.error) { set({ errorMessage: result.error }); return; }

    // 甩牌失败（非 debug）：引擎已罚分并强制打出最小被压子牌型，
    // 记录原始尝试牌用于桌面灰色回显与消息条提示
    const failed = result.forcedPlay
      ? buildFailedThrow({
          playerIndex: localPlayerIndex,
          playerName: player.name,
          attempted: cards,
          forcedPlay: result.forcedPlay,
          penaltiesBefore: gameState.throwPenalties,
          penaltiesAfter: result.state.throwPenalties,
          declarerIndex: gameState.trumpDeclaration!.declarerIndex,
        })
      : null;

    // 最后一墩末家出牌：先以 Playing 相位应用中间态让出牌落桌（四张牌停留展示），
    // 停顿 tick(800)（与前几家 AI 出牌节奏一致）后再应用 RoundEnd 终态结算底牌
    const finished = result.state.phase === GamePhase.RoundEnd;
    set({
      gameState: finished ? { ...result.state, phase: GamePhase.Playing } : result.state,
      selectedCardIds: [],
      lockedCardIds: [],
      highlightedCards: [],
      errorMessage: null,
      settledTrick: settledFrom(gameState, result.state),
      // 跟牌（含人类跟牌）保留领出者的失败回显；本墩结算才清零
      failedThrow: result.state.tricksPlayed > gameState.tricksPlayed
        ? null
        : (failed ?? get().failedThrow),
    });

    if (finished) {
      later(gen, 800, () => {
        // 小局结束：托管自动停止（下一局需重新手动开启）
        stopCustody();
        set({
          gameState: result.state,
          custody: false,
          message: `本局结束！闲家得分: ${result.state.attackerPoints}`,
        });
        if (!get().matchOver) later(gen, 4000, () => get().startNewRound());
      });
      return;
    }

    set({ message: `${result.state.players[result.state.currentPlayerIndex].name} 出牌` });
    // 甩牌失败：提示停留 ~2s 再续打，否则下一家出牌立刻覆盖文案
    later(gen, result.forcedPlay ? 2000 : 600, () => get().runAiTurns());
  },

  /** 出牌后安排下一手：托管座位 0.3s 后开始选牌，其余按既有 AI 节奏续链。 */
  scheduleNextTurn: (stateAfter, opts) => {
    const gen = get().generation;
    const st = get();
    const next = stateAfter.currentPlayerIndex;
    if (st.custody && !st.aiPlayers[next] && next === st.localPlayerIndex) {
      if (custodySelectTimer !== null) clearTimeout(custodySelectTimer);
      custodySelectTimer = later(gen, 300, () => {
        custodySelectTimer = null;
        get().beginCustodyTurn();
      });
      return;
    }
    later(gen, opts.throwFailed ? 2000 : (opts.humanJustPlayed ? 600 : 800),
      () => get().runAiTurns());
  },

  /** 应用任意 AI 出牌决策：AI 座位立即播放，托管座位在选牌停留结束后调用。 */
  applyAiPlay: (cp, cards, reason, isLeading) => {
    const gen = get().generation;
    const { gameState, debug } = get();
    if (!gameState || gameState.phase !== GamePhase.Playing) return;
    if (gameState.currentPlayerIndex !== cp) return;

    const player = gameState.players[cp];
    const result = playCards(gameState, cp, cards);
    let hadThrowFailure = false;
    let roundFinal: GameState | null = null; // 末墩终态：先展示出牌落桌，延迟 tick(800) 应用
    if (result.error) {
      // fallback: single-card legal play
      const fb = playCards(gameState, cp, [player.hand[0]]);
      if (fb.state.phase === GamePhase.RoundEnd) roundFinal = fb.state;
      set({
        gameState: roundFinal ? { ...fb.state, phase: GamePhase.Playing } : fb.state,
        errorMessage: `${result.error}（${reason}）`,
        settledTrick: settledFrom(gameState, fb.state),
        // fallback 可能直接结算本墩：结算即清失败回显（清空责任方仍归 store）
        failedThrow: fb.state.tricksPlayed > gameState.tricksPlayed ? null : get().failedThrow,
        selectedCardIds: [],
        lockedCardIds: [],
      });
    } else {
      // 甩牌失败（非 debug）：同人类路径，记录原始尝试牌供桌面回显与提示
      hadThrowFailure = !!result.forcedPlay;
      const failed = result.forcedPlay
        ? buildFailedThrow({
            playerIndex: cp,
            playerName: player.name,
            attempted: cards,
            forcedPlay: result.forcedPlay,
            penaltiesBefore: gameState.throwPenalties,
            penaltiesAfter: result.state.throwPenalties,
            declarerIndex: gameState.trumpDeclaration!.declarerIndex,
          })
        : null;
      if (result.state.phase === GamePhase.RoundEnd) roundFinal = result.state;
      set({
        gameState: roundFinal ? { ...result.state, phase: GamePhase.Playing } : result.state,
        errorMessage: null,
        settledTrick: settledFrom(gameState, result.state),
        // 跟牌保留领出者的失败回显；本墩结算才清零
        failedThrow: result.state.tricksPlayed > gameState.tricksPlayed
          ? null
          : (failed ?? get().failedThrow),
        selectedCardIds: [],
        lockedCardIds: [],
      });
    }

    // record AI reasoning in debug（托管座位同样记录，便于调试菜单查看）
    if (debug && get().gameState) {
      const aiReason: AIReason = {
        playerIndex: cp,
        phase: isLeading ? '领出' : '跟牌',
        decision: cards.map(c => c.id).join(','),
        reason,
        cards: cards.map(c => c.id),
      };
      const ns = get().gameState!;
      set({ gameState: { ...ns, aiReasons: [...ns.aiReasons, aiReason] } });
    }

    if (roundFinal) {
      // 末家出牌已落桌（中间态以 Playing 相位展示）；停留 tick(800)（与前几家
      // AI 出牌节奏一致）再应用终态结算底牌。debug 的 aiReasons 附在中间态上，
      // 此处并入终态避免丢失。小局结束 → 托管自动停止。
      const finalState: GameState = { ...roundFinal, aiReasons: get().gameState!.aiReasons };
      later(gen, 800, () => {
        stopCustody();
        set({
          gameState: finalState,
          custody: false,
          message: `本局结束！闲家得分: ${finalState.attackerPoints}`,
        });
        if (!get().matchOver) later(gen, 4000, () => get().startNewRound());
      });
      return;
    }

    set({ message: `${get().gameState?.players[get().gameState!.currentPlayerIndex].name} 出牌` });
    get().scheduleNextTurn(get().gameState!, { humanJustPlayed: false, throwFailed: hadThrowFailure });
  },

  runAiTurns: () => {
    const { gameState, aiPlayers, custody, localPlayerIndex } = get();
    if (!gameState) return;
    if (gameState.phase === GamePhase.Dealing || gameState.phase === GamePhase.Revealing
        || gameState.phase === GamePhase.BottomExchange) return;

    if (gameState.phase === GamePhase.RoundEnd) {
      if (!get().matchOver) later(get().generation, 3000, () => get().startNewRound());
      return;
    }

    const cp = gameState.currentPlayerIndex;
    const custodyTurn = custody && !aiPlayers[cp] && cp === localPlayerIndex;
    if (!aiPlayers[cp] && !custodyTurn) {
      // 轮到人类：清除上一墩结算显示（否则人类领出时一直占位挤压手牌区）
      set({ message: `等待 ${gameState.players[cp].name} 出牌`, settledTrick: null });
      return;
    }
    if (custodyTurn) {
      // 托管座位与 AI 座位同源决策；先选牌、停留 0.8s 再出牌
      get().beginCustodyTurn();
      return;
    }

    if (gameState.phase === GamePhase.Playing) {
      const player = gameState.players[cp];
      const isLeading = gameState.trickPlays.length === 0;
      // Full-context AI (card counting etc.) — same entry point as CLI/arena.
      const config = buildAIContext(gameState, cp)!;

      let cards: Card[] = [];
      let reason = '';

      if (isLeading) {
        const r = aiLeadPlay(player.hand, config);
        cards = r.cards;
        reason = r.reason;
      } else {
        const leadPlay = gameState.trickPlays[0];
        const r = aiFollowPlay(player.hand, leadPlay.cards, leadPlay.leadSuit, config);
        cards = r.cards;
        reason = r.reason;
      }

      get().applyAiPlay(cp, cards, reason, isLeading);
    }
  },

  // ===== AI 托管 =====

  toggleCustody: () => {
    const st = get();
    if (!st.gameState || st.aiPlayers[st.localPlayerIndex]) return;
    if (st.custody) {
      stopCustody();
      const phase = st.gameState.phase;
      set({
        custody: false,
        selectedCardIds: [],
        lockedCardIds: [],
        message: phase === GamePhase.Playing
          && st.gameState.currentPlayerIndex === st.localPlayerIndex
          ? `等待 ${st.gameState.players[st.localPlayerIndex].name} 出牌`
          : '已取消托管',
      });
      return;
    }
    stopCustody();
    set({ custody: true, selectedCardIds: [], lockedCardIds: [], message: '🤖 托管中…' });
    get().runCustody();
  },

  /** 按当前阶段执行合适的托管动作（开启托管 / 刷新恢复后续链）。 */
  runCustody: () => {
    const st = get();
    const gs = st.gameState;
    if (!st.custody || !gs || st.aiPlayers[st.localPlayerIndex]) return;
    if (gs.phase === GamePhase.Dealing || gs.phase === GamePhase.Revealing) {
      get().decideCustodyReveal();
    } else if (gs.phase === GamePhase.BottomExchange) {
      get().beginCustodyBottom();
    } else if (gs.phase === GamePhase.Playing && gs.currentPlayerIndex === st.localPlayerIndex) {
      get().beginCustodyTurn();
    }
  },

  /** 托管亮主：与 AI 座位同语义（首局能亮就亮；非首局按 aiTryReveal 的等待策略）。 */
  decideCustodyReveal: () => {
    const st = get();
    const gs = st.gameState;
    if (!st.custody || !gs || st.aiPlayers[st.localPlayerIndex]) return;
    if (gs.phase !== GamePhase.Dealing && gs.phase !== GamePhase.Revealing) return;
    const pi = st.localPlayerIndex;
    const hand = gs.players[pi].hand;
    // aiTryReveal 只在能生效时返回；规则上不可能生效就不调用。
    if (!canRevealOrOverride(hand, pi, gs.currentLevel, gs.currentReveal)) return;
    const dealtCount = gs.dealtCards.reduce((sum, cards) => sum + cards.length, 0);
    const rev = aiTryReveal(hand, hand, pi, gs.currentLevel, gs.currentReveal, {
      isFirstHand: st.roundNumber === 0,
      dealIndex: Math.max(0, dealtCount - 1),
      reveals: gs.reveals,
    });
    if (!rev) return;
    const revealed = tryReveal(gs, pi, rev.suit);
    if (revealed.currentReveal === gs.currentReveal && revealed.reveals.length === gs.reveals.length) return;
    set({
      gameState: revealed,
      message: rev.suit
        ? `🤖 托管亮主: ${suitLabel(rev.suit)}${rankLabel(revealed.currentLevel)}`
        : '🤖 托管亮主: 无主',
    });
  },

  /** 托管出牌：一次性选中 AI 决策的全部牌（同「建议出牌」），停留 0.8s 后出牌。 */
  beginCustodyTurn: () => {
    const st = get();
    const gs = st.gameState;
    if (!st.custody || !gs || st.aiPlayers[st.localPlayerIndex]) return;
    if (gs.phase !== GamePhase.Playing || gs.currentPlayerIndex !== st.localPlayerIndex) return;
    if (custodyTimer !== null) return; // 同一回合已有待执行的托管动作
    if (custodySelectTimer !== null) { clearTimeout(custodySelectTimer); custodySelectTimer = null; }
    const cp = st.localPlayerIndex;
    const player = gs.players[cp];
    const isLeading = gs.trickPlays.length === 0;
    const config = buildAIContext(gs, cp);
    if (!config) return;

    let cards: Card[] = [];
    let reason = '';
    if (isLeading) {
      const r = aiLeadPlay(player.hand, config);
      cards = r.cards;
      reason = r.reason;
    } else {
      const leadPlay = gs.trickPlays[0];
      const r = aiFollowPlay(player.hand, leadPlay.cards, leadPlay.leadSuit, config);
      cards = r.cards;
      reason = r.reason;
    }

    custodySeq += 1;
    const seq = custodySeq;
    set({ selectedCardIds: cards.map(c => c.id), lockedCardIds: [], message: '🤖 托管中…' });
    custodyTimer = setTimeout(() => {
      custodyTimer = null;
      if (custodySeq !== seq || !get().custody) return;
      get().applyCustodyPlay(cp, cards, reason, isLeading);
    }, tick(800));
  },

  /** 托管扣底：一次性选中 AI 推荐的 8 张，停留 0.8s 后扣底。 */
  beginCustodyBottom: () => {
    const st = get();
    const gs = st.gameState;
    if (!st.custody || !gs || st.aiPlayers[st.localPlayerIndex]) return;
    if (gs.phase !== GamePhase.BottomExchange) return;
    const trump = gs.trumpDeclaration;
    if (!trump || trump.declarerIndex !== st.localPlayerIndex) return;
    if (custodyTimer !== null) return;
    if (custodySelectTimer !== null) { clearTimeout(custodySelectTimer); custodySelectTimer = null; }

    const r = aiChooseBottomCards(gs.players[st.localPlayerIndex].hand, trump);
    custodySeq += 1;
    const seq = custodySeq;
    set({ selectedCardIds: r.discard.map(c => c.id), lockedCardIds: [], message: '🤖 托管中…' });
    custodyTimer = setTimeout(() => {
      custodyTimer = null;
      if (custodySeq !== seq || !get().custody) return;
      get().submitBottomExchange();
    }, tick(800));
  },

  applyCustodyPlay: (playerIndex, cards, reason, isLeading) => {
    const st = get();
    if (!st.custody || st.aiPlayers[playerIndex]) return;
    if (playerIndex !== st.localPlayerIndex) return;
    get().applyAiPlay(playerIndex, cards, reason, isLeading);
  },

  startNewRound: () => {
    const { gameState, debug, roundNumber, teamLevels } = get();
    if (!gameState) return;

    // Settlement — single source of truth (engine computeRoundOutcome +
    // advanceLevel, must-play K/A rules).
    const declarerIdx = gameState.trumpDeclaration?.declarerIndex ?? gameState.declarerIndex;
    const lastTrick = gameState.trickHistory[gameState.trickHistory.length - 1] ?? null;
    const outcome = computeRoundOutcome(
      gameState.attackerPoints, gameState.bottomCards, lastTrick,
      gameState.trumpDeclaration, declarerIdx,
    );

    const adv = roundEndAdvance(teamLevels, declarerIdx, outcome);
    const newTeamLevels = [...teamLevels] as [number, number];
    newTeamLevels[adv.team] = adv.to;

    if (adv.matchOver) {
      const teamName = declarerIdx % 2 === 0 ? '玩家1/AI-3' : 'AI-2/AI-4';
      set({
        matchOver: true,
        message: `🏆 ${teamName} 队胜出！`,
      });
      return;
    }

    const nextRound = roundNumber + 1;
    const nextDeclarer = outcome.attackerSits ? (declarerIdx + 1) % 4 : (declarerIdx + 2) % 4;
    const nextLevel = newTeamLevels[nextDeclarer % 2];

    // 沿用本场基种子（旧存档恢复的 null 则此时补一个随机种子）。
    const gameSeed = get().gameSeed ?? devParams.seed ?? randomGameSeed();
    const deck = seededShuffle(createFullDeck(), seedFor(gameSeed, nextRound));

    const fresh = createInitialState(emptyPlayersOf(get().aiPlayers), nextDeclarer, nextLevel, debug);

    set({
      gameState: { ...fresh, phase: GamePhase.Dealing },
      selectedCardIds: [],
      lockedCardIds: [],
      message: '发牌中...',
      errorMessage: null,
      lastTrickReview: false,
      highlightedCards: [],
      roundNumber: nextRound,
      gameSeed,
      teamLevels: newTeamLevels,
      matchOver: false,
      // 上一局最后一墩的结算显示必须在开新局时清零：
      // 否则扣底后进入 Playing、第一墩首张牌出现前，桌布会闪现上一局最后一墩
      settledTrick: null,
      failedThrow: null,
      dealingDeck: deck,
    });

    get().runDealStep(deck);
  },

  toggleLastTrickReview: () => {
    const gen = get().generation;
    const s = get();
    if (!s.gameState || s.gameState.trickHistory.length === 0) {
      // 无历史墩时给提示（否则点击无反应）
      if (s.gameState) set({ message: '暂无历史墩' });
      return;
    }
    const last = s.gameState.trickHistory[s.gameState.trickHistory.length - 1];
    const isOpening = !s.lastTrickReview;
    // highlight the winner's cards
    const winnerPlay = last.plays[
      last.winnerIndex === last.leadPlayerIndex ? 0 :
      (last.winnerIndex - last.leadPlayerIndex + 4) % 4
    ];
    set({
      lastTrickReview: isOpening,
      highlightedCards: isOpening ? winnerPlay.cards.map(c => c.id) : [],
    });
    // 5 秒后自动关闭回看，回到当前出牌
    if (isOpening) {
      later(gen, 5000, () => {
        const st = get();
        if (st.lastTrickReview) set({ lastTrickReview: false, highlightedCards: [] });
      });
    }
  },

  getHint: () => {
    const { gameState, localPlayerIndex } = get();
    if (!gameState) return;
    const player = gameState.players[localPlayerIndex];
    const isLeading = gameState.trickPlays.length === 0;
    const config = buildAIContext(gameState, localPlayerIndex) ?? gameState.trumpDeclaration!;

    let suggested: Card[] = [];
    let reason = '';

    if (isLeading) {
      const r = aiLeadPlay(player.hand, config);
      suggested = r.cards;
      reason = r.reason;
    } else if (gameState.trickPlays.length > 0) {
      const lead = gameState.trickPlays[0];
      const r = aiFollowPlay(player.hand, lead.cards, lead.leadSuit, config);
      suggested = r.cards;
      reason = r.reason;
    }

    // 建议出牌直接选中候选牌，可直接点"跟牌/出牌"
    set({
      selectedCardIds: suggested.map(c => c.id),
      highlightedCards: [],
      message: `💡 建议: ${reason}`,
    });
  },

  /** 建议扣底：AI 从 33 张手牌中选 8 张扣入底牌（与 AI 庄家同口径），直接选中，可立即点"扣底"。 */
  getBottomHint: () => {
    const { gameState, localPlayerIndex } = get();
    if (!gameState || gameState.phase !== GamePhase.BottomExchange) return;
    if (gameState.trumpDeclaration?.declarerIndex !== localPlayerIndex) return;
    const hand = gameState.players[localPlayerIndex].hand;
    const r = aiChooseBottomCards(hand, gameState.trumpDeclaration);
    set({
      selectedCardIds: r.discard.map(c => c.id),
      highlightedCards: [],
      message: `💡 建议: ${r.reason}`,
    });
  },
  };
});
