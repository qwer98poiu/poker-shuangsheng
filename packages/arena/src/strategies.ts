/**
 * Strategy adapters: engineStrategy = the current ai-latest/ strategy.
 * One-line delegations; identical input → identical output (guarded by the
 * engine-side differential tests).
 */
import { aiTryReveal, aiChooseBottomCards, aiLeadPlay, aiFollowPlay } from '@poker/ai';
import { ai0929, ai1122, ai1219, ai1220, ai1226 } from '@poker/ai';
import type { Strategy } from './types.js';

export const engineStrategy: Strategy = {
  name: 'ai-latest',
  revealsOnlyWhenEffective: true,
  tryReveal: (hand, dealt, pi, level, cur, ctx) => aiTryReveal(hand, dealt, pi, level, cur, ctx),
  chooseBottom: (hand, config) => aiChooseBottomCards(hand, config),
  lead: (hand, config) => aiLeadPlay(hand, config),
  follow: (hand, lead, suit, config) => aiFollowPlay(hand, lead, suit, config),
};

/** 快照基线：ai/ 在 be6026c（2026-09-29，NT 记牌器对子扣减修复）时的版本，Elo 刻度锚点。 */
export const ai0929Strategy: Strategy = {
  name: 'ai-0929',
  revealsOnlyWhenEffective: true,
  tryReveal: (hand, dealt, pi, level, cur) => ai0929.aiTryReveal(hand, dealt, pi, level, cur),
  chooseBottom: (hand, config) => ai0929.aiChooseBottomCards(hand, config),
  lead: (hand, config) => ai0929.aiLeadPlay(hand, config),
  follow: (hand, lead, suit, config) => ai0929.aiFollowPlay(hand, lead, suit, config),
};

/** 快照基线：ai/ 在 d606bde（2026-11-22，第三/四家加分选牌器重写为 P1–P11 梯子）时的版本。 */
export const ai1122Strategy: Strategy = {
  name: 'ai-1122',
  revealsOnlyWhenEffective: true,
  tryReveal: (hand, dealt, pi, level, cur) => ai1122.aiTryReveal(hand, dealt, pi, level, cur),
  chooseBottom: (hand, config) => ai1122.aiChooseBottomCards(hand, config),
  lead: (hand, config) => ai1122.aiLeadPlay(hand, config),
  follow: (hand, lead, suit, config) => ai1122.aiFollowPlay(hand, lead, suit, config),
};

/** 快照基线：ai/ 在 287f32（2026-12-19，取消避分梯子第 3 档庄家方 40 门）时的版本。 */
export const ai1219Strategy: Strategy = {
  name: 'ai-1219',
  revealsOnlyWhenEffective: true,
  tryReveal: (hand, dealt, pi, level, cur) => ai1219.aiTryReveal(hand, dealt, pi, level, cur),
  chooseBottom: (hand, config) => ai1219.aiChooseBottomCards(hand, config),
  lead: (hand, config) => ai1219.aiLeadPlay(hand, config),
  follow: (hand, lead, suit, config) => ai1219.aiFollowPlay(hand, lead, suit, config),
};

/** 快照基线：ai/ 在 7bcfcd（2026-12-20，第三家跟领出含对且第二家没盖过时按 P1 加分）时的版本。 */
export const ai1220Strategy: Strategy = {
  name: 'ai-1220',
  revealsOnlyWhenEffective: true,
  tryReveal: (hand, dealt, pi, level, cur) => ai1220.aiTryReveal(hand, dealt, pi, level, cur),
  chooseBottom: (hand, config) => ai1220.aiChooseBottomCards(hand, config),
  lead: (hand, config) => ai1220.aiLeadPlay(hand, config),
  follow: (hand, lead, suit, config) => ai1220.aiFollowPlay(hand, lead, suit, config),
};

/** 快照基线：ai/ 在 8c8358（2026-12-26，末张反制无主：非首局末张可反对方有主亮主为无主）时的版本。 */
export const ai1226Strategy: Strategy = {
  name: 'ai-1226',
  revealsOnlyWhenEffective: true,
  tryReveal: (hand, dealt, pi, level, cur, ctx) => ai1226.aiTryReveal(hand, dealt, pi, level, cur, ctx),
  chooseBottom: (hand, config) => ai1226.aiChooseBottomCards(hand, config),
  lead: (hand, config) => ai1226.aiLeadPlay(hand, config),
  follow: (hand, lead, suit, config) => ai1226.aiFollowPlay(hand, lead, suit, config),
};

/** Resolve a strategy by name ('ai-latest' | 'ai-1226' | 'ai-1220' | 'ai-1219' | 'ai-1122' | 'ai-0929'). */
export function strategyByName(name: string): Strategy {
  if (name === 'ai-latest') return engineStrategy;
  if (name === 'ai-1226') return ai1226Strategy;
  if (name === 'ai-1220') return ai1220Strategy;
  if (name === 'ai-1219') return ai1219Strategy;
  if (name === 'ai-1122') return ai1122Strategy;
  if (name === 'ai-0929') return ai0929Strategy;
  throw new Error(`未知策略: ${name}（可选: ai-latest, ai-1226, ai-1220, ai-1219, ai-1122, ai-0929）`);
}
