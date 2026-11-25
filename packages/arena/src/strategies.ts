/**
 * Strategy adapters: engineStrategy = the current ai-latest/ strategy.
 * One-line delegations; identical input → identical output (guarded by the
 * engine-side differential tests).
 */
import { aiTryReveal, aiChooseBottomCards, aiLeadPlay, aiFollowPlay } from '@poker/ai';
import { ai0929, ai1031, ai1108, ai1115, ai1122 } from '@poker/ai';
import type { Strategy } from './types.js';

export const engineStrategy: Strategy = {
  name: 'ai-latest',
  revealsOnlyWhenEffective: true,
  tryReveal: (hand, dealt, pi, level, cur) => aiTryReveal(hand, dealt, pi, level, cur),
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

/** 快照基线：ai/ 在 accffd（2026-10-31，0b 队友对子检查与跟牌拆拖拉机改版）时的版本。 */
export const ai1031Strategy: Strategy = {
  name: 'ai-1031',
  revealsOnlyWhenEffective: true,
  tryReveal: (hand, dealt, pi, level, cur) => ai1031.aiTryReveal(hand, dealt, pi, level, cur),
  chooseBottom: (hand, config) => ai1031.aiChooseBottomCards(hand, config),
  lead: (hand, config) => ai1031.aiLeadPlay(hand, config),
  follow: (hand, lead, suit, config) => ai1031.aiFollowPlay(hand, lead, suit, config),
};

/** 快照基线：ai/ 在 086ac7d（2026-11-08，第四家盖不过时不加分）时的版本。 */
export const ai1108Strategy: Strategy = {
  name: 'ai-1108',
  revealsOnlyWhenEffective: true,
  tryReveal: (hand, dealt, pi, level, cur) => ai1108.aiTryReveal(hand, dealt, pi, level, cur),
  chooseBottom: (hand, config) => ai1108.aiChooseBottomCards(hand, config),
  lead: (hand, config) => ai1108.aiLeadPlay(hand, config),
  follow: (hand, lead, suit, config) => ai1108.aiFollowPlay(hand, lead, suit, config),
};

/** 快照基线：ai/ 在 b2b8ef2（2026-11-15，第二家吊主单张：能盖过才出最大，盖不过按结构选牌）时的版本。 */
export const ai1115Strategy: Strategy = {
  name: 'ai-1115',
  revealsOnlyWhenEffective: true,
  tryReveal: (hand, dealt, pi, level, cur) => ai1115.aiTryReveal(hand, dealt, pi, level, cur),
  chooseBottom: (hand, config) => ai1115.aiChooseBottomCards(hand, config),
  lead: (hand, config) => ai1115.aiLeadPlay(hand, config),
  follow: (hand, lead, suit, config) => ai1115.aiFollowPlay(hand, lead, suit, config),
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

/** Resolve a strategy by name ('ai-latest' | 'ai-1122' | 'ai-1115' | 'ai-1108' | 'ai-1031' | 'ai-0929'). */
export function strategyByName(name: string): Strategy {
  if (name === 'ai-latest') return engineStrategy;
  if (name === 'ai-1122') return ai1122Strategy;
  if (name === 'ai-1115') return ai1115Strategy;
  if (name === 'ai-1108') return ai1108Strategy;
  if (name === 'ai-1031') return ai1031Strategy;
  if (name === 'ai-0929') return ai0929Strategy;
  throw new Error(`未知策略: ${name}（可选: ai-latest, ai-1122, ai-1115, ai-1108, ai-1031, ai-0929）`);
}
