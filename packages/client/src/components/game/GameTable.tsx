import React, { useState, useEffect, useRef } from 'react';
import { useGameStore } from '../../store/gameStore.js';
import {
  GamePhase, sortHand, suitLabel, rankLabel,
  computeRoundOutcome, advanceLevel,
} from '@poker/engine';
import { buildAIContext } from '@poker/ai';
import type { GameState, Card, CardSuit, TrumpDeclaration } from '@poker/engine';
import type { CanvasLayout } from '../canvasViewport.js';
import CardFace from '../cards/CardFace.js';
import PlayerHand from './PlayerHand.js';
import PlayerSeat, { finalRevealChip } from './PlayerSeat.js';
import { revealPills } from './revealPanel.js';
import CenterArea from './CenterArea.js';
import ActionBar from './ActionBar.js';
import { splitHandRows } from './handLayout.js';
import { computePlayableIds, computeFollowPlan, computeSelectionMode, detectForcedPairSplit, declarerFlagSeat } from './playable.js';
import { decideAutoGrabDealer } from '../../store/autoGrabDealer.js';
import { formatGameExport } from './export-game.js';
import './GameTable.css';

/** 牌面文字（调试输出用） */
const cardText = (c: Card): string => c.isJoker
  ? (c.rank === 16 ? '大王' : '小王')
  : `${rankLabel(c.rank)}${suitLabel(c.suit)}`;

const TRACKER_SUIT_ORDER: Record<string, number> = { S: 0, H: 1, C: 2, D: 3 };

function possibleTrumpLabel(key: string): string {
  const idx = key.indexOf('-');
  const suit = key.slice(0, idx);
  const rank = parseInt(key.slice(idx + 1), 10);
  return rank === 16 ? '大王' : rank === 15 ? '小王' : `${suitLabel(suit as CardSuit)}${rankLabel(rank)}`;
}

function trackerSortKey(key: string): number {
  if (key.startsWith('J-16')) return 0; // 大王
  if (key.startsWith('J-15')) return 1; // 小王
  return TRACKER_SUIT_ORDER[key[0]] ?? 9;
}

/** 无主记牌器文字（移植 CLI showOneTracker，视角 playerIndex） */
function ntrackerText(gs: GameState, playerIndex: number): string {
  const ctx = buildAIContext(gs, playerIndex);
  if (!ctx?.ntState) return '记牌器数据不可用';
  const s = ctx.ntState;
  const lines: string[] = [];
  const label = (i: number) => gs.players[i].name;

  const myTrumps = s.knownTrumpsPerPlayer[playerIndex];
  lines.push(`手牌常主 (${myTrumps.length}张): ${myTrumps.length ? myTrumps.map(cardText).join(' ') : '无'}`);

  const renderRec = (idx: number, recLabel: string): void => {
    const rec = s.possibleTrumps[idx];
    if (rec === null) { lines.push(`${recLabel}可能常主: (已知,不追踪)`); return; }
    const total = Object.values(rec).reduce((a, b) => a + b, 0);
    if (total === 0) { lines.push(`${recLabel}可能常主: 无`); return; }
    const parts = Object.entries(rec)
      .filter(([, n]) => n > 0)
      .sort(([a], [b]) => trackerSortKey(a) - trackerSortKey(b))
      .map(([k, n]) => (n > 1 ? Array(n).fill(possibleTrumpLabel(k)).join(' ') : possibleTrumpLabel(k)));
    lines.push(`${recLabel}可能常主 (${total}张): ${parts.join(' ')}`);
  };

  for (let idx = 0; idx < 4; idx++) {
    if (idx === playerIndex) continue;
    renderRec(idx, label(idx));
  }
  renderRec(4, ctx.isDeclarer ? '底牌(已知)' : '底牌');

  const flags: string[] = [];
  for (let p = 0; p < 4; p++) {
    if (s.playersWithNoTrump.has(p)) flags.push(`${label(p)}无主`);
  }
  if (flags.length > 0) lines.push(`无主: ${flags.join(', ')}`);
  return lines.join('\n');
}

interface GameTableProps {
  /** 自动选中的朝向：竖版去座位卡、手牌按 18 张/行分两行。 */
  layout: CanvasLayout;
}

const GameTable: React.FC<GameTableProps> = ({ layout }) => {
  const isPortrait = layout === 'portrait';
  const {
    gameState, localPlayerIndex, selectedCardIds, debug,
    message, errorMessage, failedThrow, lastTrickReview, highlightedCards, lockedCardIds,
    selectCard, deselectCard,
    submitPlay, submitBottomExchange,
    humanReveal, humanPassReveal, startGame, quitGame,
    toggleLastTrickReview, getHint, getBottomHint,
    aiPlayers, teamLevels, matchOver, settledTrick, roundNumber, gameSeed, autoGrabDealer,
    custody, toggleCustody,
  } = useGameStore();

  const [exportCopied, setExportCopied] = useState(false);
  const [showBottomView, setShowBottomView] = useState(false);
  /** 退出当前游戏的二次确认：首点提示数据将清空，5 秒内再点才退出。 */
  const [confirmQuit, setConfirmQuit] = useState(false);
  /** 亮主阶段剩余秒数（null = 不显示）：3 秒静默倒计时，亮/反即重置。 */
  const [revealLeft, setRevealLeft] = useState<number | null>(null);

  // 查看底牌弹层 5 秒后自动消失（与回看上墩一致），也可手动点按钮隐藏
  useEffect(() => {
    if (!showBottomView) return;
    const t = setTimeout(() => setShowBottomView(false), 5000);
    return () => clearTimeout(t);
  }, [showBottomView]);

  // 退出确认：5 秒内未再点自动复位；整场结束（matchOver）时复位——
  // 局末按钮变为「开始新游戏」，单击直接重开，不再需要二次确认。
  useEffect(() => {
    if (!confirmQuit) return;
    const t = setTimeout(() => setConfirmQuit(false), 5000);
    return () => clearTimeout(t);
  }, [confirmQuit]);
  useEffect(() => { setConfirmQuit(false); }, [matchOver]);

  /** 右上角常驻按钮：局中二次确认退出到设置界面；整场结束后直接开新局。 */
  const onGameControl = () => {
    if (matchOver) {
      setConfirmQuit(false);
      startGame(aiPlayers, debug, autoGrabDealer);
      return;
    }
    if (!confirmQuit) { setConfirmQuit(true); return; }
    setConfirmQuit(false);
    quitGame();
  };
  // 每墩重置：唯一可出自动选中只发生一次，用户清空后不再自动
  const autoSelectedRef = useRef(false);

  // 亮主阶段倒计时：发牌结束进入亮主即开始 3 秒静默倒计时；任何人亮/反
  // （currentReveal 变化触发 effect 重挂）即重置；走完仍无人动作才自动确认进扣底。
  // 倒计时数字显示在"回看上墩"槽位（table-actions 右侧，绝对定位不影响布局）。
  useEffect(() => {
    const gs = gameState;
    if (gs?.phase !== GamePhase.Revealing || aiPlayers.every(Boolean) || !gs.players[0].isHuman) {
      setRevealLeft(null);
      return;
    }
    const TOTAL_MS = 3000;
    const start = Date.now();
    setRevealLeft(3);
    const ticker = setInterval(() => {
      setRevealLeft(Math.max(0, Math.ceil((TOTAL_MS - (Date.now() - start)) / 1000)));
    }, 250);
    const t = setTimeout(() => {
      setRevealLeft(null);
      humanPassReveal();
    }, TOTAL_MS);
    return () => {
      clearInterval(ticker);
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameState?.phase, gameState?.currentReveal, gameState?.currentLevel, aiPlayers]);

  // 首局自动抢庄（设置面板勾选，默认开）：与 AI 同节奏——发牌期间每落一张牌
  // 即评估一次（首亮单张/自保成对/能压则反；后亮须严格更高，抢先占坑才能赢下
  // 平级局），相位切到亮主后再以完整手牌做终评。若等发完才决策，AI 发牌期抢
  // 亮的单张已成平级死局（实测 400 局中 39 局因此丢庄）。手牌有对王（能亮/反
  // 无主）时不做任何自动操作——无主够强，留给玩家自行决定。仅首局；后续局不适用。
  useEffect(() => {
    const gs = gameState;
    if (!gs || (gs.phase !== GamePhase.Dealing && gs.phase !== GamePhase.Revealing)) return;
    if (custody) return; // 托管按 AI 语义亮主（含无主），自动抢庄让路
    if (roundNumber !== 0 || !autoGrabDealer) return;
    if (aiPlayers[localPlayerIndex]) return; // 本地为 AI / 观战不代操作
    const hand = gs.players[localPlayerIndex].hand;
    const d = decideAutoGrabDealer(hand, gs.currentReveal ?? null, localPlayerIndex, gs.currentLevel);
    if (d.action !== 'reveal') return;
    useGameStore.getState().humanReveal(d.suit);
    // 手牌张数：发牌期间每张新牌都要重评；currentReveal：他人亮/反即重挂
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameState?.phase, gameState?.currentReveal, gameState?.players[localPlayerIndex]?.hand.length,
    roundNumber, autoGrabDealer, aiPlayers, localPlayerIndex, custody]);

  // 最后一墩自动打出：跟出张数 == 出牌前手牌张数（这墩后手牌清零），
  // 且人类跟出（非领出）→ 停留 1 秒后自动出全部手牌，无需确认。
  useEffect(() => {
    const gs = gameState;
    if (!gs || gs.phase !== GamePhase.Playing) return;
    if (custody) return; // 托管由 store 统一选牌+出牌
    if (gs.currentPlayerIndex !== localPlayerIndex) return;
    if (gs.trickPlays.length === 0) return; // 领出不自动
    const leadLen = gs.trickPlays[0].cards.length;
    if (gs.players[localPlayerIndex].hand.length !== leadLen) return; // 非最后一墩
    if (selectedCardIds.length > 0) return; // 人类已手动选牌
    const t = setTimeout(() => {
      const st = useGameStore.getState();
      const cur = st.gameState;
      if (!cur || cur.phase !== GamePhase.Playing) return;
      if (cur.currentPlayerIndex !== st.localPlayerIndex) return;
      if (cur.trickPlays.length === 0) return;
      if (cur.players[st.localPlayerIndex].hand.length !== cur.trickPlays[0].cards.length) return;
      // 手牌全部必出：选中全部手牌并打出
      st.clearSelection();
      cur.players[st.localPlayerIndex].hand.forEach(c => st.selectCard(c.id));
      st.submitPlay();
    }, 1000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameState, localPlayerIndex, selectedCardIds.length, custody]);

  // 新墩重置自动选中标记 + 释放上一墩的锁定（每墩最多自动选中一次）
  useEffect(() => {
    autoSelectedRef.current = false;
    useGameStore.getState().clearLockedCards();
  }, [gameState?.tricksPlayed]);

  // 跟牌必出牌 → 自动选中并锁定（不可放下，出牌后释放）。
  // 覆盖唯一可出与部分必出（computeMandatoryFollow，见引擎）；
  // 最后一墩仍由上方自动打处理；每墩仅一次。必出为强制约束，
  // 不因用户已手动选牌而跳过。
  useEffect(() => {
    const gs = gameState;
    if (!gs || gs.phase !== GamePhase.Playing) return;
    if (gs.currentPlayerIndex !== localPlayerIndex) return;
    if (gs.trickPlays.length === 0) return; // 领出不自动
    const trump = gs.trumpDeclaration;
    if (!trump) return;
    const hand = gs.players[localPlayerIndex].hand;
    if (hand.length === gs.trickPlays[0].cards.length) return; // 最后一墩（自动打分支处理）
    if (autoSelectedRef.current) return;
    const plan = computeFollowPlan(hand, gs.trickPlays, trump, gs.phase);
    if (plan.lockedIds.length === 0) return; // 无必出牌
    autoSelectedRef.current = true;
    // 自动选中并锁定（不可放下，出牌后释放）。托管中同样生效：必出牌先直接选中，
    // 随后由托管决策的完整选牌覆盖。
    useGameStore.getState().lockCards(plan.lockedIds);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameState, localPlayerIndex, selectedCardIds.length]);

  // 强制拆对：跟单张领出且可选牌恰为一对（同门仅剩一对 / 缺门后仅剩主对毙单）
  // → 自动选中显示序左边一张并锁定（不可放下），另一张灰显不可点。
  // 两张对玩家无区别（引擎对称处理，见 detectForcedPairSplit）；
  // 与必出锁定互斥（可选域恰为一对时引擎无必出牌）；已处于目标状态不重复 set。
  useEffect(() => {
    const gs = gameState;
    if (!gs || gs.phase !== GamePhase.Playing) return;
    if (custody) return; // 托管由 store 统一选牌+出牌
    if (gs.currentPlayerIndex !== localPlayerIndex) return;
    if (gs.trickPlays.length === 0 || gs.trickPlays[0].cards.length !== 1) return; // 仅跟单张
    const trump = gs.trumpDeclaration;
    if (!trump) return;
    const hand = gs.players[localPlayerIndex].hand;
    if (hand.length === gs.trickPlays[0].cards.length) return; // 最后一墩（自动打分支处理）
    const split = detectForcedPairSplit(hand, gs.trickPlays, trump, gs.phase);
    if (!split) return;
    const st = useGameStore.getState();
    if (st.selectedCardIds.length === 1 && st.selectedCardIds[0] === split.selectId
      && st.lockedCardIds.includes(split.selectId)) return;
    st.autoSelectCards([split.selectId]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameState, localPlayerIndex, custody]);

  // 领出只剩一张：自动选上并锁定（不可放下）但不自动打出——仍由玩家点出牌。
  // 剩一对不算（hand.length !== 1）：两张仍可自由选择拆对或成对领出。
  useEffect(() => {
    const gs = gameState;
    if (!gs || gs.phase !== GamePhase.Playing) return;
    if (custody) return; // 托管由 store 统一选牌+出牌
    if (gs.currentPlayerIndex !== localPlayerIndex) return;
    if (gs.trickPlays.length > 0) return; // 仅领出（跟单张末墩由自动打分支处理）
    const hand = gs.players[localPlayerIndex].hand;
    if (hand.length !== 1) return;
    const st = useGameStore.getState();
    if (st.selectedCardIds.length === 1 && st.selectedCardIds[0] === hand[0].id
      && st.lockedCardIds.includes(hand[0].id)) return;
    st.autoSelectCards([hand[0].id]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameState, localPlayerIndex, custody]);

  if (!gameState) return null;

  const getUIPosition = (gameIndex: number): 'top' | 'left' | 'right' => {
    const relative = (gameIndex - localPlayerIndex + 4) % 4;
    switch (relative) {
      case 1: return 'right';
      case 2: return 'top';
      case 3: return 'left';
      default: return 'top';
    }
  };

  // 最终亮主小牌（桌布外座位卡）：扣底开始后（BottomExchange/Playing）显示，
  // 发牌/亮主阶段不显示（最终主未定），本局结束（RoundEnd）清除
  const chipVisible = gameState.phase === GamePhase.BottomExchange
    || gameState.phase === GamePhase.Playing;
  const finalChipOf = (gameIndex: number) =>
    chipVisible && gameState.currentReveal?.playerIndex === gameIndex
      ? finalRevealChip(gameState.currentReveal, gameState.currentLevel)
      : null;

  const localPlayer = gameState.players[localPlayerIndex];
  const otherPlayers = [0, 1, 2, 3].filter(i => i !== localPlayerIndex);

  const isPlaying = gameState.phase === GamePhase.Playing;
  const isRevealing = gameState.phase === GamePhase.Revealing;
  const isBottomExchange = gameState.phase === GamePhase.BottomExchange;
  const isMyTurn = gameState.currentPlayerIndex === localPlayerIndex;
  const isDeclarer = gameState.trumpDeclaration?.declarerIndex === localPlayerIndex;
  const isSpectator = aiPlayers.every(Boolean);
  // 庄家旗标（🚩）：首局亮主定庄后显示，非首局开局即显示（见 playable.ts declarerFlagSeat）
  const declarerIdx = declarerFlagSeat(
    roundNumber, gameState.trumpDeclaration, gameState.declarerIndex,
  );

  // 显示排序：未定主（发牌/亮主）按无主局展示——王之后四张级牌固定 SHCD 在最左，
  // 有人亮主也不改变；进入扣底拿到 trumpDeclaration 后才按主牌排序（主级牌最左）。
  const displayTrump: TrumpDeclaration = gameState.trumpDeclaration
    ?? { declarerIndex: 0, trumpSuit: null, level: gameState.currentLevel };
  const displayHand = sortHand(localPlayer.hand, displayTrump);
  // 竖版一行 18 张，超出按花色组分两行；横版恒为一行
  const handRows = isPortrait
    ? splitHandRows(displayHand, displayTrump).rows
    : [displayHand];

  // 可出牌集合：轮到自己出牌时，不符合规则的牌灰色不可选（见 playable.ts）；
  // 非自己回合不传（手牌亮色展示，交互由 PlayerHand 内部闸门拦截）
  const myTurnToPlay = gameState.phase === GamePhase.Playing
    && gameState.currentPlayerIndex === localPlayerIndex;
  // 强制拆对：跟单张可选恰为一对 → 可选域收窄为左张（另一张灰显），选择模式同源收窄。
  // 托管中不做人类交互的收窄：两张都是合法牌，AI 选哪张都正常高亮
  const forcedSplit = myTurnToPlay && !custody
    ? detectForcedPairSplit(
        localPlayer.hand, gameState.trickPlays, gameState.trumpDeclaration, gameState.phase,
      )
    : null;
  const playableIds = myTurnToPlay
    ? (forcedSplit
        ? new Set([forcedSplit.selectId])
        : computePlayableIds(
            localPlayer.hand, gameState.trickPlays, gameState.trumpDeclaration, gameState.phase,
          ))
    : null;
  // 跟牌分组选择：单张/对/拖拉机 → 整组替换；不含单张的甩牌 → 按对累加；
  // 领出、含单甩牌或手牌凑不出对应组 → 自由选择（见 playable.ts）
  const selectionMode = myTurnToPlay
    ? computeSelectionMode(
        localPlayer.hand, gameState.trickPlays, gameState.trumpDeclaration, gameState.phase,
        forcedSplit ? new Set([forcedSplit.selectId]) : undefined,
      )
    : { kind: 'free' as const };

  return (
    <div className={`game-table layout-${layout}`}>
      {/* top section: partner + opponents（竖版无座位卡，信息折叠进中央方位标签/左上信息块） */}
      {!isPortrait && (
        <div className="table-top">
          {otherPlayers.map(idx => {
            if (getUIPosition(idx) !== 'top') return null;
            return (
              <PlayerSeat
                key={idx}
                player={gameState.players[idx]}
                position="top"
                isActive={gameState.currentPlayerIndex === idx}
                finalChip={finalChipOf(idx)}
                chipAlign="right-top"
                declarer={declarerIdx === idx}
              />
            );
          })}
        </div>
      )}

      {/* middle row */}
      <div className="table-middle">
        {!isPortrait && (
          <div className="table-left">
            {otherPlayers.map(idx => {
              if (getUIPosition(idx) !== 'left') return null;
              return (
                <PlayerSeat
                  key={idx}
                  player={gameState.players[idx]}
                  position="left"
                  isActive={gameState.currentPlayerIndex === idx}
                  finalChip={finalChipOf(idx)}
                  declarer={declarerIdx === idx}
                  />
              );
            })}
          </div>
        )}

        <div className="table-center">
          <CenterArea
            gameState={gameState}
            lastTrickReview={lastTrickReview}
            onCloseReview={toggleLastTrickReview}
            settledTrick={settledTrick}
            layout={layout}
          />
        </div>

        {!isPortrait && (
          <div className="table-right">
            {otherPlayers.map(idx => {
              if (getUIPosition(idx) !== 'right') return null;
              return (
                <PlayerSeat
                  key={idx}
                  player={gameState.players[idx]}
                  position="right"
                  isActive={gameState.currentPlayerIndex === idx}
                  finalChip={finalChipOf(idx)}
                  declarer={declarerIdx === idx}
                  />
              );
            })}
          </div>
        )}
      </div>

      {/* message — 玩家1 小牌在 bar 上方居中（bar 本身 overflow hidden 会裁剪框外内容，
          故小牌放在外层 .message-wrap 容器内） */}
      <div className="message-wrap">
        {declarerIdx === localPlayerIndex && (
          <span className="declarer-flag declarer-flag-local" data-testid="declarer-flag-local">🚩</span>
        )}
        <div className="table-message">
          {failedThrow ? <span className="fail-msg" data-testid="fail-msg">⚠ {failedThrow.notice}</span>
            : errorMessage ? <span className="error-msg">❌ {errorMessage}</span>
            : <span className="info-msg">{message}</span>}
        </div>
        {finalChipOf(localPlayerIndex) && (
          <div
            className="final-reveal-chip align-above-message"
            data-testid="seat-final-reveal-0"
          >
            {Array.from({ length: finalChipOf(localPlayerIndex)!.count }, (_, i) => (
              <span key={i} className={`score-point${finalChipOf(localPlayerIndex)!.red ? ' red' : ''}`}>
                {finalChipOf(localPlayerIndex)!.label}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* 固定 48px 槽位（常驻，内容可空）：亮主面板 / 出牌·扣底按键——
          手牌与桌布位置不随槽位内容出现/消失而变化（按钮 bar 相对手牌位置固定） */}
      <div className="table-actions">
      {/* reveal panel for humans — dealing & reveal phases：6 个胶囊框（NT 红 / nt 黑 / ♠♥♣♦），
          无文字描述；框宽固定容纳两图标；不可亮置灰；无人亮主时只能单张亮（图标 1 → 自保 2） */}
      {(isRevealing || gameState.phase === GamePhase.Dealing) && !isSpectator && localPlayer.isHuman && (() => {
        const pills = revealPills(localPlayer.hand, gameState.currentLevel, gameState.currentReveal, localPlayerIndex);
        return (
          <div className="reveal-panel" data-testid="reveal-panel">
            {pills.map(p => (
              <button
                key={p.suit ?? p.label}
                className={`reveal-pill${p.available && !custody ? '' : ' reveal-pill-off'}`}
                data-testid={`reveal-btn-${p.suit ?? p.label}`}
                disabled={!p.available || custody}
                onClick={() => humanReveal(p.suit)}
              >
                {/* 胶囊即图标容器：花色符号直接显示在胶囊上（无内部圆圈） */}
                {Array.from({ length: p.icons }, (_, i) => (
                  <span key={i} className={`reveal-sym${p.red ? ' red' : ''}${p.suit === null ? ' nt-text' : ''}`}>
                    {p.label}
                  </span>
                ))}
              </button>
            ))}
          </div>
        );
      })()}

      {/* 右缘操作角（"回看上墩"槽位右侧）：亮主倒计时在上、托管按钮在其下方；
          整体绝对定位不参与文档流——任何阶段零布局影响。
          局末结算时托管已自动关闭，不显示按钮 */}
      {!isSpectator && localPlayer.isHuman && gameState.phase !== GamePhase.RoundEnd && (
        <div className="action-side">
          {isRevealing && revealLeft !== null && (
            <span className="reveal-countdown" data-testid="reveal-countdown">
              {revealLeft}
            </span>
          )}
          <button
            className={`custody-btn${custody ? ' custody-on' : ''}`}
            data-testid="custody-btn"
            onClick={toggleCustody}
            title={custody ? '停止托管，恢复手动出牌' : '交给 AI 自动亮主/扣底/出牌（本小局有效）'}
          >
            {custody ? '取消托管' : '🤖 托管'}
          </button>
        </div>
      )}

      {/* action bar — 出牌/扣底主按键（ActionBar 内部按阶段决定渲染：Playing 当前玩家 / BottomExchange 庄家） */}
      {localPlayer.isHuman && (
        <ActionBar
          gameState={gameState}
          localPlayerIndex={localPlayerIndex}
          selectedCards={localPlayer.hand.filter(c => selectedCardIds.includes(c.id))}
          hand={localPlayer.hand}
          trumpDeclaration={gameState.trumpDeclaration}
          isHuman={localPlayer.isHuman}
          isReviewing={lastTrickReview}
          custody={custody}
          onSubmitPlay={submitPlay}
          onSubmitBottomExchange={submitBottomExchange}
          onToggleReview={toggleLastTrickReview}
        />
      )}
      </div>

      {/* round-end settlement panel — same wording as CLI showRoundResult */}
      {gameState.phase === GamePhase.RoundEnd && (() => {
        const declarerIdx = gameState.trumpDeclaration?.declarerIndex ?? gameState.declarerIndex;
        const lastTrick = gameState.trickHistory[gameState.trickHistory.length - 1] ?? null;
        const outcome = computeRoundOutcome(
          gameState.attackerPoints, gameState.bottomCards, lastTrick,
          gameState.trumpDeclaration, declarerIdx,
        );
        const advancingTeam = outcome.attackerSits ? (declarerIdx + 1) % 2 : declarerIdx % 2;
        const adv = advanceLevel(teamLevels[advancingTeam], outcome.finalPts);
        const verdict = matchOver
          ? '🏆 庄家队在 A 打赢，胜出！'
          : outcome.attackerSits
            ? `闲家上台（${adv.newLevel > teamLevels[advancingTeam] ? `+${adv.newLevel - teamLevels[advancingTeam]} 级` : '不升级'}）`
            : outcome.changes.defenderChange === 3 ? '大光！庄家 +3 级'
            : outcome.changes.defenderChange === 2 ? '小光！庄家 +2 级'
            : '庄家保庄 +1 级';
        return (
          <div className="round-result" data-testid="round-result">
            <div className="round-verdict">{verdict}</div>
            <div className="round-detail">
              {/* 竖版：得分统一在左上信息块展示（局末 x+y），结算面板不再重复 */}
              {!isPortrait && <span>闲家得分: {outcome.finalPts}</span>}
              {outcome.bottomPoints > 0 && (
                <span>底牌 {outcome.bottomPoints} 分 ×{outcome.multiplier}
                  {outcome.attackerWonLast ? '（闲家抠底）' : ''}
                </span>
              )}
              {matchOver && <span>胜方: {declarerIdx % 2 === 0 ? '玩家1/AI-3' : 'AI-2/AI-4'} 队</span>}
            </div>
            {/* 底牌统一在桌布中央展示（CenterArea bottom-reveal 含分×倍率/抠底标注），结算面板不再重复 */}
          </div>
        );
      })()}

      {/* 建议出牌（调试，仅出牌阶段）+ 查看底牌（人类庄家，非调试也可用）— 回看上墩在 ActionBar 出牌按钮右侧 */}
      {(debug || (isDeclarer && localPlayer.isHuman)) && (
        <div className="debug-bar">
          {debug && isPlaying && (
            <button className="debug-btn" onClick={getHint} data-testid="hint-btn" disabled={custody}>
              💡 建议出牌
            </button>
          )}
          {debug && isBottomExchange && isDeclarer && localPlayer.isHuman && (
            <button className="debug-btn" onClick={getBottomHint} data-testid="bottom-hint-btn" disabled={custody}>
              💡 建议扣底
            </button>
          )}
          {isDeclarer && localPlayer.isHuman && (
            <button
              className="debug-btn"
              data-testid="bottom-view-btn"
              onClick={() => setShowBottomView(v => !v)}
            >
              {showBottomView ? '隐藏底牌' : '查看底牌'}
            </button>
          )}
        </div>
      )}

      {/* 查看底牌弹层（人类庄家） */}
      {showBottomView && isDeclarer && localPlayer.isHuman && (
        <div className="bottom-view" data-testid="bottom-view">
          <div className="bottom-view-title">底牌 ({gameState.bottomCards.length}张)</div>
          <div className="bottom-view-cards">
            {gameState.bottomCards.map(card => (
              <CardFace key={card.id} card={card} size="small" />
            ))}
          </div>
        </div>
      )}

      {/* 右上角常驻控制（absolute，零布局影响）：调试在上、退出/重开在下。
          调试关闭时只显示退出按钮；整场结束后按钮变「开始新游戏」。 */}
      <div className="top-right-controls">
        {debug && (
        <details
          className="debug-menu"
          data-testid="debug-menu"
          onToggle={e => { if (!e.currentTarget.open) setExportCopied(false); }} // 关闭时重置导出文案
        >
          <summary>🔧 调试</summary>
          <div className="debug-menu-content">
            <div className="debug-seed" data-testid="dbg-seed" title="在地址栏加 ?seed=该数字可复现本场牌局">
              🎲 牌局种子：{gameSeed ?? '—'}
            </div>
            <button
              className="debug-btn"
              data-testid="export-btn"
              onClick={() => {
                const text = formatGameExport({ gameState, roundNumber });
                navigator.clipboard.writeText(text).then(
                  () => setExportCopied(true),
                  () => setExportCopied(false),
                );
              }}
            >
              {exportCopied ? '✅ 已复制' : '📋 导出'}
            </button>

            {/* 其他玩家手牌（二级菜单：功能 → 玩家 → 手牌） */}
            <details className="debug-sub">
              <summary data-testid="dbg-hands">🖐 其他玩家手牌</summary>
              {[0, 1, 2, 3].filter(i => i !== localPlayerIndex).map(i => (
                <details key={i} className="debug-sub">
                  <summary data-testid={`dbg-player-${i}`}>{gameState.players[i].name} ({gameState.players[i].hand.length}张)</summary>
                  <div className="debug-text">
                    {gameState.players[i].hand.map(cardText).join(' ') || '(空)'}
                  </div>
                </details>
              ))}
            </details>

            {/* 底牌（即使不是庄家） */}
            <details className="debug-sub">
              <summary data-testid="dbg-bottom">🂠 底牌 ({gameState.bottomCards.length}张)</summary>
              <div className="debug-text">
                {gameState.bottomCards.map(cardText).join(' ') || '(空)'}
              </div>
            </details>

            {/* 历史出牌 */}
            <details className="debug-sub">
              <summary data-testid="dbg-history">📜 历史出牌 ({gameState.trickHistory.length}墩)</summary>
              <div className="debug-text">
                {gameState.trickHistory.map((t, i) =>
                  `第${i + 1}墩: ${t.plays.map((p, j) =>
                    `${gameState.players[(t.leadPlayerIndex + j) % 4].name} ${p.cards.map(cardText).join('')}`
                  ).join(' | ')}`
                ).join('\n') || '(无)'}
              </div>
            </details>

            {/* 记牌器（无主模式）— 二级菜单 */}
            {gameState.trumpDeclaration?.trumpSuit === null && (
              <details className="debug-sub">
                <summary data-testid="dbg-tracker">🧮 记牌器（无主）</summary>
                {[0, 1, 2, 3].map(i => (
                  <details key={i} className="debug-sub">
                    <summary>{gameState.players[i].name}</summary>
                    <pre className="debug-text">{ntrackerText(gameState, i)}</pre>
                  </details>
                ))}
              </details>
            )}

            {gameState.aiReasons.length > 0 && (
              <details className="ai-log" open>
                <summary>AI 日志 ({gameState.aiReasons.length})</summary>
                <div className="ai-log-content">
                  {[...gameState.aiReasons].reverse().map((r, i) => (
                    <div key={i} className="ai-log-entry">
                      <strong>{gameState.players[r.playerIndex].name}</strong> [{r.phase}]
                      <span className="ai-reason">{r.reason}</span>
                    </div>
                  ))}
                </div>
              </details>
            )}
          </div>
        </details>
        )}

        <button
          className={`game-control-btn${!matchOver && confirmQuit ? ' confirm' : ''}${matchOver ? ' restart' : ''}`}
          data-testid="game-control-btn"
          onClick={onGameControl}
          title={matchOver ? '从等级 2 重新开始' : '结束当前对局并回到设置界面'}
        >
          {matchOver
            ? '🔄 开始新游戏'
            : confirmQuit
              ? '⚠ 确认退出？当前对局数据将清空'
              : '🚪 退出当前游戏'}
        </button>
      </div>

      {/* spectator banner */}
      {isSpectator && (
        <div className="spectator-banner" data-testid="spectator-banner">👀 观战模式</div>
      )}

      {/* local player hand — hidden in spectator mode */}
      <div className="table-bottom">
        {!isSpectator && (
          <PlayerHand
            rows={handRows}
            selectedIds={selectedCardIds}
            highlightedIds={highlightedCards}
            playableIds={playableIds}
            selectionMode={selectionMode}
            lockedCardIds={lockedCardIds}
            onSelectCard={selectCard}
            onDeselectCard={deselectCard}
            isActive={isMyTurn && (isPlaying || isBottomExchange) && !custody}
            playerName={localPlayer.name}
            isHuman={localPlayer.isHuman}
            layout={layout}
          />
        )}
      </div>
    </div>
  );
};

export default GameTable;
