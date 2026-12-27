/**
 * `@poker/ai`：AI 策略统一入口——当前策略 `src/ai-latest/` 与历史基线 `src/ai-XXXX/`。
 *
 * 2026-11-26 起现行策略从 engine 迁入本包；engine 只负责游戏流程，不得反向依赖本包。
 * 新提取的基线直接放入 `src/ai-XXXX/`；冻结快照按 `git archive` 原样保存，由
 * `src/` 根下的 7 个路径 shim 映射到 `@poker/engine` 的公开导出。
 */

/** 快照基线：ai/ 在 be6026c（2026-09-29，NT 记牌器对子扣减修复）时的版本，Elo 刻度锚点。 */
export * as ai0929 from './ai-0929/index.js';

/** 快照基线：ai/ 在 d606bde（2026-11-22，第三/四家加分选牌器重写为 P1–P11 梯子）时的版本。 */
export * as ai1122 from './ai-1122/index.js';

/** 快照基线：ai/ 在 287f32（2026-12-19，取消避分梯子第 3 档庄家方 40 门）时的版本。 */
export * as ai1219 from './ai-1219/index.js';

/** 快照基线：ai/ 在 7bcfcd（2026-12-20，第三家跟领出含对且第二家没盖过时按 P1 加分）时的版本。 */
export * as ai1220 from './ai-1220/index.js';

/** 快照基线：ai/ 在 8c8358（2026-12-26，末张反制无主：非首局末张可反对方有主亮主为无主）时的版本。 */
export * as ai1226 from './ai-1226/index.js';

// 当前策略（真实实现）。
export {
  aiTryReveal, aiChooseBottomCards, aiLeadPlay, aiFollowPlay, suggestPlay,
  buildAIContext, computeBestSoFar, groupBySuit,
  findThrowableOffSuitCombos, computeOffSuitControls, longShape,
  chooseNonFirstReveal, DEFAULT_NON_FIRST_REVEAL_OPTIONS,
} from './ai-latest/index.js';
export type {
  AIResult, AIContext, NTTrumpState, PlayPosition, OffSuitControlInfo,
  RevealContext, NonFirstRevealOptions, CounterNTEndgameOptions,
} from './ai-latest/index.js';
