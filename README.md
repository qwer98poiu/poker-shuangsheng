# 双升 (Shēng Jí) · Tractor Card Game

<p align="center">
  <strong>English</strong> | <a href="#中文">中文</a>
</p>

A full-stack implementation of the Chinese trick-taking card game **双升 (Shēng Jí / Tractor)**, featuring a deterministic game engine, an NT-mode (无主) trump tracker, and a rule-based AI opponent.


## Game Rules

双升 is played with 4 players in two fixed partnerships (cross-seated), using **two standard 54-card decks** (108 cards total, including 4 jokers).

### Setup

- Each player is dealt 25 cards; **8 cards** go to the bottom (底牌) reserved for the declarer.
- In the **bidding phase**, players declare a trump suit and strength (single or pair of level cards, or joker pair for NT). The last (highest) bidder becomes the **declarer (庄家)** and claims the bottom cards.

### Trump

- The **level cards** of the current game level (e.g., all 2s when playing level 2) are trumps, plus all four jokers.
- The trump rank order (high to low): **Big Joker > Small Joker > level cards** (of the trump suit if suited, or all four suits in NT mode).
- In **NT (无主) mode**, there is no trump suit — only the 12 constant trump cards are trumps: 2 Big Jokers, 2 Small Jokers, and 2 level cards per suit.

### Play

- Tricks proceed counter-clockwise. Players must **follow suit** if possible.
- If void in the led suit, a player may **trump (毙牌)** with a trump card, or discard any off-suit card.
- The highest trump (or the highest card of the led suit if no trump is played) wins the trick.
- The trick winner leads the next trick.

### Patterns

Cards are played in patterns that must be **matched** by subsequent players:

| Pattern | Example | Follow Rule |
|---|---|---|
| Single | ♥K | Must match suit if possible |
| Pair | ♠5♠5 | Must play a pair of the same pattern |
| Tractor (拖拉机) | ♦10♦10♦J♦J | Two or more consecutive pairs of the same suit |

### Scoring

- **5s** are worth 5 points, **10s** and **Ks** are worth 10 points each.
- The declaring team aims to prevent the opposing team from collecting points.
- The opposing team's score at the end of a round determines whether the level advances or the deal passes (升级/下台).

### Advancement

| Opponent Score | Result |
|---|---|
| 0 | Declarer advances 3 levels (三级跳) |
| 5–35 | Declarer advances 2 levels (两级跳) |
| 40–75 | Declarer advances 1 level |
| 80–115 | Opponents become declarers (下台) |
| ≥120 | Opponents advance 1 level (升级) |
| ≥160 | Opponents advance 2 levels |

## Repository Overview

- **Engine** ([`packages/engine`](packages/engine/)) — Core game logic: card types, pattern classification, trick comparison, validation, dealing, bottom exchange, level advancement, and the game state machine.
- **AI** ([`packages/ai`](packages/ai/)) — The live `ai-latest` strategy (including NT trump tracking) plus frozen historical strategy snapshots behind one facade; newly extracted baselines land here verbatim.
- **CLI** ([`packages/cli`](packages/cli/)) — Terminal-based interactive play with full-color card display.
- **Client** ([`packages/client`](packages/client/)) — React + Vite web frontend with Zustand state management (playable: south-seat human vs 3 AIs, or 4-AI spectator).
- **Arena** ([`packages/arena`](packages/arena/)) — Headless strategy tournament: mirrored full matches (2→A, with 必打 K/A) and a per-deal arena (configurable declarer seats × three legs; fixed P0 by default), 99%-CI significance testing, and 17+ technical metrics.

### NT Trump Tracker

In NT (no-trump) mode, 12 constant trump cards (Big Joker × 2, Small Joker × 2, level cards × 8) are tracked via a count-based deduction system that infers possible holdings from played cards, reveals, and pair-failure deductions — without peeking at other players' hands. It lives with the live strategy in `packages/ai`.

## Strategy Arena

`packages/arena` pits two AI strategies against each other over full matches (2→A) to decide, at 99% confidence, whether one wins significantly more than the other.

- **Mirror pairs (对决)** — One 对决 = two matches: strategy A sits seats 0&2 in one, strategy B sits 0&2 in the other. Both matches share the same decks (hand i of both matches uses the same deal), so P0 holds identical 25 cards in both — different strategies still produce different trumps, upgrade pacing, and outcomes.
- **必打 K/A** — Levels K and A must be *won while banker* to pass: a 闲家 taking over at K stays at K; the banker winning at A ends the match. Takeover/advancement both use the attacker's final points including the bottom (抠底).
- **Significance** — p̂ = (wins + 0.5×draws)/n; the 99% Wilson lower bound must exceed 0.5. Checks begin at the minimum sample (2×pairs) and repeat every `stepMatches` matches; the run stops immediately once significant. A draw exists only at the **mirrored-pair** level: a pair whose two legs split 1-1 gives each side one win and one loss (0.5 wins per match). A single match always ends with a winner — the 200-hand cap's draw path has never fired (measured: 300 pairs / 600 matches, `drawn` = 0, 132 pairs split 1-1).
- **Dynamic progress target** — Before the minimum sample the progress denominator is fixed at 2×pairs; afterwards, if not yet significant, it projects the total matches needed under the current p̂ (rounded up to a `stepMatches` multiple), with the reason printed when it changes.
- **Progress & checkpoints** — A progress line every 100 matches (with ETA); every `stepMatches` matches the significance result is printed and `results/checkpoint.json` is written; Ctrl+C saves partial results and exits gracefully. No resume — every run starts from 0.
- **Upgrade log** — `--detail-pair N` prints the per-hand upgrade records of both mirrored matches side by side (same deck), showing banker side, both levels at hand start, attacker points, and the upgrade result.
- **Historical baselines** — extracted from git history to PK against the current `ai-latest`; imported through the `@poker/ai` facade (new baselines are added there, and each extraction archives the oldest legacy snapshot):
  - `ai-0929` — 2026-09-29, the NT pair-deduction fix (the Elo scale anchor)
  - `ai-1031` — 2026-10-31, the 0b partner-pair check and follow-side tractor split rewrite
  - `ai-1122` — 2026-11-22, the third/fourth-seat add planner rewritten as the P1–P11 ladder
  - `ai-1219` — 2026-12-19, avoid selections unified on the ten-tier ladder and the declarer-side 40-point gate on the single-5 tier removed
  - `ai-1220` — 2026-12-20, P1: the third seat adds points when following a pair-containing non-tractor lead the second seat did not beat
  - **Archived** (Elo rows below kept for reference) — `ai-0707`, `ai-0712`, `ai-0726` (2026-08-07); `ai-0801`, `ai-0719` (2026-09-16); `ai-0808` (2026-09-27); `ai-0809` (2026-10-01); `ai-0802` (2026-10-06); `ai-0927`, `ai-1002` (2026-10-18); `ai-1005` (2026-10-31); `ai-0816` (2026-11-07); `ai-1018` (2026-11-12); `ai-0907` (2026-11-16); `ai-1024`, `ai-1106` (2026-11-26); `ai-1115` (2026-12-10); `ai-1108` (2026-12-20); `ai-1128` (2026-12-26)
- **Strategy Elo ratings** — two scales, one per bottom-card convention (computed by `packages/arena/scripts/elo-calc.ts`; the anchor's score is set by `ANCHOR_ELO` in that script):
  - **Current scale** — measured after the 2026-09-16 fix; the declarer now decides the bottom from all 33 cards. Anchor: `ai-0929` = 1263.8 (shown rounded to integers). Each line is a frozen baseline and the `ai-latest` changes that led to it:
    - `ai-0929` — anchor, 1263.8.
    - `ai-1005` — 2026-10-05 state, measured 2026-10-09 (1271).
    - `ai-1018` — diverged from the anchor on 2026-10-12 (lead priority 0a) and 2026-10-18 09:12 (priority 0b).
    - `ai-1024` — 2026-10-18 14:12 team-split lead ladder rewrite; 2026-10-24 declarer tier 4.5 (lead trump tractors before generic 5; measured 1292 on seed 48).
    - `ai-1031` — 2026-10-24 20:33 NT trump draw deferred to generic 9 when the level is not 5/10/K; 2026-10-31 multi-pair priority-0b throws require proof that the partner has no pairs in the suit, otherwise they lead one pair first, and follow-side tractor splitting prefers standalone pairs and picks tractor edges by structure and point priority (the same rule covers suited trump pair slots while NT trump pairs stay on the NT path).
    - `ai-1106` — 2026-11-06 the declarer side switched to `庄1 → 通用2 (no pure main tractor) → 通用3 → 庄3.5 (main tractor) → 通用4`, with `庄3.5` restricted by seat and hand count (1304).
    - `ai-1108` — 2026-11-07 fourth-seat add-points fixes; 2026-11-08 16:58 the fourth hand avoids points when it cannot beat the lead (1332).
    - `ai-1115` — 2026-11-12 avoid-side and add-side pair preservation, through 2026-11-15 follow-side fixes ending with the second-hand trump-single structure rule (1363).
    - `ai-1122` — 2026-11-16 fourth-seat add-points fix; 2026-11-20 generic 9 keeps a low trump pair when an unpaired low non-point single is available; 2026-11-21 the declarer's partner with ≥15 cards skips generic 9 rather than breaking a trump pair; 2026-11-22 the third/fourth-seat add planner is rewritten to the P1–P11 ladder (1374).
    - `ai-1128` — 2026-11-28 the second seat avoids points on a pair / multi-pair lead it cannot beat (any hand size, when a clean 0-point alternative exists) and, while following a top off-suit single with the suit still in hand, prefers the smallest non-point single that breaks no pair or tractor (any hand size, suited and NT) (1396).
    - `ai-1219` — 2026-11-29 the second and third seats use a proven-unbeatable current best: the third seat adds points, while the second seat avoids points regardless of hand size; the second seat also avoids when neither it nor the fourth-seat teammate can trump an off-suit throw. The 2026-11-28 second-seat clean-avoid state is preserved as `ai-1128`. 2026-12-06 losing single-trump follows still dump non-point A-and-above trumps before point cards, but order them by ascending effective rank (trump A < off-suit level < trump level < small joker < big joker); level cards at 5/10/K stay point cards and remain behind non-point cards. 2026-12-06 in the endgame, once every other player is proven void in trumps (the previous trick's own trump lead was under-followed, or the NT tracker rules them out) and the hand is all trump, the whole hand is dumped in one lead, ending the hand in one trick. 2026-12-06 priority 0c also dumps a whole hand that is one off-suit suit when the previous trick proved all three other players void in it or, in NT only, when long-suit memory (played cards plus the declarer's bottom) shows that no unseen card can beat the hand; the 0a pair thresholds do not apply. 2026-12-07 an all-off-suit hand of at most 5 cards is also thrown whole as a new lead priority 0d: every single component must be at least the suit's second-highest rank (K normally, Q at level A/K), and a pure-pair hand needs every pair at seven or above; the non-A/K queen tier also requires the suit to have had at least 9 cards in the initial hand (aggregate count of the player's own played cards only). The throw need not be guaranteed; a failed throw pays the usual penalty. 2026-12-19 avoid selections are unified on a ten-tier ladder (point level cards deferred, ≤15 avoid propagation completed) and the 70/75 add-points ban and the declarer-side 40-point gate on the single-5 tier are removed (1424).
    - `ai-1220` — 2026-12-20 P1: when the third seat follows a pair-containing non-tractor lead and the second seat did not beat it, the third seat adds points, preferring point pairs (10 > K > 5), not beating the teammate on ties, and allowing a point pair to beat the teammate when needed; without a legal point follow the previous rule is kept (1483).
    - `ai-latest` — 2026-12-20 short-suit add fills (standard and throw leads) compute add and full candidates separately, count the fixed lead-suit cards toward the 40-point tier, and use full only when its tier is strictly higher; full may break pairs on its own. 2026-12-20 additive fill/discard paths (multi-card fills, `discardNonTrump`, third/fourth-seat `padWithDiscards`) also compare add and full candidates by the actual 40-point tier, counting visible trick points and fixed cards; full may break pairs on its own. 2026-12-20 pair add-points paths (off-suit pair/throw pair slots, trump tractor-split pair slots, fourth-seat trump multi-pair/throw and NT multi-pair follows) likewise build add and full pair candidates and pick full only when the actual 40-point tier (pair points + visible trick points + fixed cards) is strictly higher; add prefers point pairs, standalone pairs / tractor structure and (third seat) not beating the teammate, while full prefers point pairs and ignores tractor structure; add-points takes priority over `mustBeat` when the teammate is winning. 2026-12-20 Phase C also applies the same actual 40-point tier comparison to P1 pair slots and fills, counting fixed cards; forced add/full ablation modes still bypass the comparison, while avoid/open paths keep their rules. 2026-12-23 the full add-points selection is rebuilt as three buckets (10/K, then 5, then non-point/other-trump): each bucket applies the add ladder restricted to it (taking the whole bucket when it has fewer cards than the remaining need), tractor structure is computed on the full hand, and level point cards (level 5/10/K) are deferred to the other-trump bucket like 5 instead of being hoisted ahead of other point cards; `sortDiscards('full')` uses the same order. 2026-12-24/25 all remaining add-points selection entries compare add and full candidates on the actual 40-point tier (visible trick points and fixed cards included), using full only for the declarer side when its tier is strictly higher; full may break pairs or tractors for points, while add preserves structure and declarer-side selections stay on add. Exceptions: third-seat teammate-winning top off-suit singles stay on add without breaking pairs; in fourth-seat single-trump add, when the add/full pick is a 0-point card, an unpaired off-suit level point singleton (level-10 or level-K constant trump) is played instead, while the trump-suit level card, level 5, and level pairs remain deferred or unbroken. 2026-12-26 non-first-hand reveal waits until a legal suit has at least 4 non-level cards (or the last card), picks the legal suit with the most non-level cards, counter-reveals only when the candidate suit is strictly longer than the current trump suit, and does not declare no-trump when no suited candidate is legal; first-hand reveal keeps the immediate legacy rule. On the final card of a non-first-hand deal (`dealIndex === 99`), after the strictly-longer suited counter check, the AI counter-reveals to no-trump when the current reveal is suited and owned by an opponent, it can override to no-trump with a joker pair, it holds at least 3 common trumps (jokers + all level cards), and it holds at most 5 non-level cards in the current trump suit; with exactly 6 non-level cards it counter-reveals only when a deterministic seed derived from the hand is even (canonical hand multiset, FNV-1a + Murmur3 fmix32; odd does not, 7+ does not), giving a deterministic 50% mix.

    | Strategy | Elo |
    |---|---|
    | `ai-latest` | 1523 |
    | `ai-1220` | 1483 |
    | `ai-1219` | 1422 |
    | `ai-1128` | 1396 |
    | `ai-1122` | 1374 |
    | `ai-1115` | 1363 |
    | `ai-1108` | 1332 |
    | `ai-1106` | 1304 |
    | `ai-1031` | 1299 |
    | `ai-1024` | 1290 |
    | `ai-1018` | 1281 |
    | `ai-1005` | 1271 |
    | `ai-1002` | 1267 |
    | `ai-0929` | 1264 |
    | `ai-0927` | 1252 |
    | `ai-0907` | 1233 |
    | `ai-0816` | 1145 |
    | `ai-0809` | 1123 |
    | `ai-0808` | 1102 |
    | `ai-0802` | 1083 |

    > **Note (2026-10-06):** `elo-calc.ts` no longer records the match count or weights by it.

  - **Legacy scale (bottom-card bug)** — ⚠️ every value below was measured while the AI declarer still chose its 8 discards from the **25 dealt cards**, before picking up the bottom. Those decisions were made on a strictly smaller option set, so these numbers are **not comparable** with the table above. The row named `ai-0802` is in fact `ai-0802-flawed`: the same code under the old convention, which the whole table was anchored to (= 1000).

    | Strategy | Elo |
    |---|---|
    | `ai-0802` | 1000.0 |
    | `ai-0801` | 992.2 |
    | `ai-0726` | 988.1 |
    | `ai-0719` | 895.3 |
    | `ai-0712` | 463.6 |
    | `ai-0707` | -528.5 |

## Quick Start

### Requirements

- **Node.js** 17.5.0 (the tested environment; newer versions are not verified)
- **npm** 8.4.1 (the tested environment)

> Vite 5 nominally requires Node 18+; this repository is tested on Node 17.5.0 and works.

### Git hooks (pre-push)

`.githooks/pre-push` runs the gate before anything leaves your machine: the working-tree `npm run typecheck`, then `npm run test:all`, then the commit-series conformance check over the range being pushed. It installs itself — `npm install` runs `prepare`, which points `core.hooksPath` at `.githooks`. Bypass with `git push --no-verify`.

### CLI

```bash
npm install
npx tsx packages/cli/src/index.ts    # or: npm start -w packages/cli
```

The CLI is interactive: it prompts for the number of human players, debug mode, etc.

### GUI (client)

```bash
npm run dev                          # Vite dev server on http://localhost:3000
```

South-seat human vs 3 AIs, or toggle to 4-AI spectator mode on the setup panel. Dev shortcuts in the URL: `?seed=N` (deterministic deck), `?auto=1` (auto-start a 4-AI spectator match), `?speed=n` (divide animation delays by n).

Automated GUI verification (requires system Google Chrome; playwright-core connects to it):

```bash
npx tsx packages/client/scripts/ui-dump.ts --seed 42 --auto 1 --auto-tricks 3 --dump -   # text dump of DOM/layout/state
npx tsx packages/client/scripts/ui-smoke.ts --seed 42 --max-rounds 3                      # per-trick assertions + determinism fingerprint
```

> **Note:** Details are still being polished.

### Strategy Arena

```bash
npm run arena -w packages/arena -- --pairs 5000 --seed 42 --strategy-b ai-1220
# or from the repo root: npm run arena -- --pairs 5000 ...
```

| Flag | Default | Description |
|---|---|---|
| `--pairs N` | 5000 | Minimum sample (= 2N matches) |
| `--max-matches N` | 100000 | Match cap (must be ≥ 2×pairs) |
| `--step-matches N` | 1000 | Interval (in matches) for significance checks and checkpoints |
| `--seed SEED` | random | 64-bit seed (decimal or `0x` hex) — same seed + flags reproduce identical decks and results |
| `--workers W` | logical cores | Parallel child processes (1 = in-process) |
| `--strategy-a NAME` | `ai-latest` | Strategy A (`ai-latest` / `ai-1220` / `ai-1219` / `ai-1122` / `ai-1031` / `ai-0929`) |
| `--strategy-b NAME` | `ai-1220` | Strategy B |
| `--benchmark N` | — | Run N matches for speed measurement, then exit |
| `--detail-pair N` | — | Print the mirrored upgrade log of 对决 N, then exit |
| `--skip-follow-verify` | — | Formal runs only (rejected with `--benchmark` / `--detail-pair`): skip `validateFollow` on follows; lead and throw validation stay. Speeds up large runs at the cost of losing the follow-legality check; JSON/checkpoint record `followVerify: false` |
| `--out PATH` | `results/arena-<ts>.json` | JSON report path |
| `--no-json` | — | Skip JSON export |

#### Deal arena

```bash
npm run arena:deal -w packages/arena -- --min-deals 3000 --seed 42
# or from the repo root: npm run arena:deal -- --min-deals 3000 ...
```

The unit is one **deal**. For every `(deal, level)`, each configured defender seat plays the same deck and level three times. The default is a **fixed P0 defender**; `--declarer-seats all` restores the four-seat rotation:

| Leg | Defender | Attacker | `finalPts` belongs to |
|---|---|---|---|
| `[A,B]` | A | B | B |
| `[B,A]` | B | A | A |
| `[B,B]` | B | B | B |

**Metrics**: two directions, both positive = A better. Upgrade uses `tier(x) = x === 0 ? -1 : ⌊x/40⌋`; points use the raw `finalPts`:

| Role | Upgrade | Points |
|---|---|---|
| Overall (AB vs BA) | `tier(pBA) − tier(pAB)` | `pBA − pAB` |
| Defender (AB vs BB) | `tier(pBB) − tier(pAB)` | `pBB − pAB` |
| Attacker (BA vs BB) | `tier(pBA) − tier(pBB)` | `pBA − pBB` |

Each metric is broken down by **scenario**: level (overall or one specific level) × trump (overall / suited / no-trump) × role (overall / defender / attacker). With level=overall, trump × role gives 9 rows. Multi-level runs add 3 trump rows per level (role=overall); a single-level run adds none (still 9 rows). Suited/no-trump eligibility checks the **two compared legs**: AB & BA for overall, AB & BB for defender, BA & BB for attacker. Mixed triples (e.g. AB suited, BB no-trump) only enter the "overall trump" row. A deal with no eligible triple is excluded from that scenario's denominator.

Each deal counts the signs of its eligible triples: more A → A wins the deal, more B → B, equal → draw. Upgrade significance is judged **per deal** (draws folded as 0.5). Point differences are averaged within each deal first, then paired across deals. Each configured defender seat contributes 1 mirror pair per level (3 小局): the default fixed P0 gives 6 pairs (18 小局) per deal with the default six levels, while `--declarer-seats all` gives 24 pairs (72 小局). With all four seats, a 13–11 split is an A win, not a draw, and 12–12 is a draw (the 6-pair default counterparts are 4–2 and 3–3). Fixed P0 is the default because the four seats' pair differences are essentially uncorrelated, while the deal-level majority test reaches a given precision with roughly one fifth of the hands; keep `all` as a position-effect diagnostic.

The verdict and early stopping use a **one-sided** sequential boundary `zc` (99% per direction; A and B are symmetric). Without `--until-significant`, `zc` is calibrated from the number of stopping checks K implied by `--min-deals` / `--step-deals` / `--max-deals`; with `--until-significant` it is a fixed boundary of 3.02 (the canonical 16-point grid calibration is 2.8734; it is calibrated by H0 Monte Carlo under the data-dependent M→d rule so the one-sided FPR is about 1%). A positive stop requires **both** net upgrade A significant (sequential `zc`) **and** score difference A positive significant (one-sided nominal 99%, z = 2.3263); a B-significant net upgrade (`zc`) **or** B-significant score difference (one-sided nominal 99%) stops early as harmful. The printed one-sided 99% lower bounds and both scenario-table significance columns are **nominal one-sided 99%** (the latter without multiple-comparison correction). The report has three tables. **净升级** lists A/B/draw proportions with integer numerators/denominators and a nominal one-sided 99% deal-level significance column (`A` green, `B` red, otherwise `不显著`); its first row is `总体（核心）`. **得分差** lists the paired mean with `(numerator/denominator)` (numerator one decimal, denominator = deals contributing to that scenario) and a nominal one-sided 99% significance column. **小局分析** is the old 80-point A/B table renamed, without the draw-rate column: only win-rate rows (overall, defender, attacker, and per-level win rates) get nominal two-sided 99% significance; other rows show `—`. Sub-scenario B-significant rows do not affect stopping, but the conclusion lists them (and adoption requires no B-significant sub-scenario; 80-point rows are excluded). The progress line refreshes every 100 deals and shows deals and, only when non-zero, aborted hands; no triple count. Without `--until-significant`, significance lines print every `--step-deals` deals; in until mode `--step-deals` only paces the pre-min reference lines. Without `--until-significant`, with probe enabled, no significance is judged before `--min-deals`: the step-grid lines printed before `--min-deals` are reference lines (`参考（未判定）`) that neither judge nor stop the run. At the `--min-deals` boundary the affected grid is estimated at run time from the achieved affected density: with `m = min-deals / step-deals`, `T = max-deals / step-deals` and `A_pre` the cumulative affected deals in the first `min-deals` deals, `s = round(A_pre / m)`. `s = 0` stops immediately with `probe-inert` (report scope `probe`, verdict `s=0：前 min-deals 副无/几乎无实际改牌，提前停止`, no significance judgment). Fixed budget (`--min-deals == --max-deals`, `m = T`) makes a single check of the actual boundary prefix `A_pre` (`K=1`, `zc = calibrateZ([A_pre], 0.01)`) and never extends. Otherwise: for `s ≥ 50`, `stepAffected = s`, `maxAffected = T·s`, checkpoints `{m·s, (m+1)·s, …, T·s}` (`K_probe = K_global`); for `1 ≤ s < 50`, `stepAffected = 50`, `maxAffected = ceil(T·s/50)·50`, the `floor(A_pre/50)` passed grid points are skipped, and the remaining checkpoints `{(skipped+1)·50, …, maxAffected}` calibrate `probeZc` (fewer looks than `K_global`; when none remain, it degrades to a single boundary check `K=1`). Because the probe grid is fixed at `min-deals` rather than in advance, `s < 50` uses the actual remaining looks for `zc`; the resulting FPR is approximate rather than strictly pre-committed. The global `zc` remains `stoppingPlan(dealCheckpoints(min, step, max), …)`; the probe `zc` is calibrated independently at `min-deals` from its own checkpoints. Only exact checkpoint prefixes of affected deals are judged; residual affected deals are added only when a planned checkpoint meets the stopping criterion (re-checked; must still hold). After `min-deals` the two grids are independent: the global grid is judged only at deal step multiples; the probe grid is judged as soon as each affected checkpoint is reached (replayed from `ProbeDealRecord` at batch boundaries) and prints nothing unless it triggers a stop (positive/harmful or its affected cap), in which case one sticky line with the exact prefix snapshot (p̂ and nominal one-sided 99% lower bound) is printed before stopping; checkpoints are evaluated in order when a batch crosses several. When a probe checkpoint is silent at an event where the global grid also hits a checkpoint, the global judgment line prints normally; when the probe checkpoint stops, that sticky line serves as the merged line. Probe stops end the run; in the same event a global stop wins. Sticky lines show affected/global leader, p̂ and one-sided 99% lower bound as pairs (nominal), and the two scenario tables use affected deals as their denominators when the report scope is `probe` (小局分析 and global metrics stay full-sample); the core row matches the probe deal counts exactly. At `--max-deals` the global checkpoint `T` is evaluated; if the global test stops the run the report scope is `global`. Otherwise the full-scene statistics freeze at `max-deals` (outcome, history, scenario aggregates and report numbers no longer change); if the probe has not stopped (not significant and below its cap), the run continues dealing for probe-only checks, printing one sticky line at every probe checkpoint (including non-significant ones), up to another `--max-deals` deals (total `2 × max-deals`). Reaching that limit stops with `probe-extra-cap` (scope `probe`, verdict suffix `（达到额外发牌上限，受影响上限未到）`); the header shows the actual total deals and notes `全场景冻结于 max-deals 副`, and the full-scene block notes `全场景统计冻结于 max-deals 副`. The report puts the main conclusion first with its scope (`主结论（报告口径：probe·受影响发牌）` or `主结论（报告口径：全场景）`) using that scope's numbers (probe uses the affected prefix snapshot, its own `looks` and `probeZc`; global uses the global outcome and plan `looks`/`zc`), followed by a separate `全场景数据（全样本，仅供参考）:` block and then the `probe 统计（判据：受影响发牌）:` details (hits, changed decisions, affected deals, A/B/draw, diagnostic triples, short-circuit). The exported JSON stores the scenario aggregates and `probeScenarios`; the internal per-deal win-rate buckets used for 小局分析 significance are not exported (they exist only in worker replies).

**`--until-significant`**: no judgment before `--min-deals` (step-grid lines before it are reference lines). At `--min-deals` (M) the run stops immediately as inconclusive (`无法分辨`) if B leads, the deal outcome is a tie, probe has no affected deal (`A_pre = 0`), or the primary grid is emptied by `--max-deals`. Otherwise `d` is computed at M from the current win rate at the fixed boundary `zc` (`requiredAtRate`, binary search): global `d` is rounded up to 1000, affected `d` to 10 with a floor of 100. Each clock builds the scale-free 16-point ratio grid 0.5d, 0.6d, …, 2.0d (integer `q = d/10`, points `5q..20q`): points below the min boundary (M / `A_pre`) are dropped and the boundary itself is added as the first checkpoint if any were dropped; points above the max bound (`--max-deals` / `maxAffected = floor(max-deals × r)`, `r = A_pre / min-deals`) are dropped and the bound is added as the last checkpoint if survivors exist (all dropped → empty grid). Each grid is judged independently at its checkpoints with the same unchanged core criterion; checkpoints ≤ 16, so the fixed `zc` is conservative. The grid whose endpoint (converted to total deals: affected endpoint / r, rounded up) is smaller is primary (ties → affected); the run stops at the primary endpoint as inconclusive, while the incidental grid can still stop the run early when it triggers significance/harm, and global wins when both trigger in the same event. If `--max-deals` is reached while the primary grid is the affected grid and its endpoint is not reached, full-scene statistics freeze there and dealing continues for affected checkpoints only, capped at `2 × max-deals` (otherwise inconclusive). Progress target: starts at `--min-deals`, at M moves to the primary grid's `zc`-required deals (converted to total, rounded up to 100, clamped to `[min-deals, primary endpoint]`), then to the primary endpoint; in the extra phase the denominator stays `--max-deals` (percentages may exceed 100%). Without `--until-significant` the target simply moves from `min-deals` to `max-deals` (no dynamic re-estimation). `--until-significant` composes with `--probe-module`; its default `--max-deals` is 800000, it must exceed `--min-deals`, and the min/max multiple-of-`--step-deals` requirement is relaxed (it still applies without `--until-significant`). `--min-effect` is removed. `meta.significance` in until mode records `mode: "until-significant-grid"`, `zc`, `canonicalGrid`, `global` / `probe` grid plans (`d`/`checkpoints`/`endpoint`/`maxDeals` or `aPre`/`rate`/`maxAffected`/`dAff`/`primary`), `primaryGrid`, `stopReason` and `history`; `outcome.stopReason` uses `significant` / `harmful` / `inconclusive-b-leads` / `inconclusive-tie` / `inconclusive-no-affected` / `inconclusive-grid-empty` / `inconclusive-endpoint` / `inconclusive-extra-cap` / `sigint`.

Aborted hands are **settled, not voided** (this applies to the general arena too): if the aborting player is on the attacker side, the hand settles at the points already won on completed tricks (no bottom); if on the defender side, the attackers are assumed to win the current and all remaining tricks — current-trick points + all four hands' points + bottom points × the best kou multiplier. The last trick cannot abort, so the current trick is never the last; the kou multiplier is taken from each attacker's remaining hand **separately** (the two hands are not merged, and their sizes may differ because the abort can happen mid-trick), with the higher multiplier winning. Equal multipliers add the same score, so no tie-break is needed. The report exposes `settledHands` by cause and per-strategy `abortCaused`.

| Flag | Default | Description |
|---|---|---|
| `--level LIST` | `2,5,10,Q,K,A` | Levels to play; `all` = 2..A |
| `--declarer-seats S` | `0` | Defender seats: `0` (fixed P0), `0,2`, or `all` (four-seat rotation) |
| `--min-deals N` | 3000 | Minimum sample M; must be a multiple of `--step-deals` without `--until-significant` (relaxed in until mode) |
| `--until-significant` | — | Fixed coarse-grid mode: at M derive `d` from the win rate with fixed `zc` and build 0.5d–2.0d 16-point grids (global and, with probe, affected clocks); stop at the primary endpoint or immediately when inconclusive (B leads / tie / no affected deals / grid emptied). Can be combined with `--probe-module`; `--max-deals` must exceed `--min-deals` |
| `--step-deals N` | 1000 | Significance-check interval and target rounding granularity (non-until); paces pre-min reference lines in until mode |
| `--max-deals N` | 10000 (until: 800000) | Deal cap; must be a multiple of `--step-deals` without `--until-significant` (and ≥ min). After it the full-scene statistics freeze and probe may run up to another `max-deals` (until: only when the affected grid is primary) |
| `--probe-module PATH` | — | Probe mode: load a temporary module exporting `hit(decision)`; without `--until-significant` the affected grid is estimated at `--min-deals` (see above); in until mode the affected grid uses the same fixed 16-point rule; sticky lines show affected/global pairs; the two scenario tables use affected-deal denominators when the report scope is `probe`; the affected-deal clock stops on the dual-metric criterion (net upgrade `zc` AND score difference one-sided nominal 99%; any B-significant metric stops as harmful) |
| `--probe-check N` | 200 | Before the run, compare A/B at every decision for the first N deals; abort if the condition misses any actual card change (false negative). `0` skips the check — debugging only |
| `--skip-follow-verify` | — | Formal large-sample runs only: skip `validateFollow` on follows; lead and throw validation stay. Do not pass it for the 3,000-deal coarse screen or the pilot. JSON metadata records `followVerify: false` |
| `--seed SEED` / `--workers W` / `--strategy-a NAME` / `--strategy-b NAME` / `--out PATH` / `--no-json` | as above | `--strategy-b` defaults to `ai-1220` |

Without `--until-significant` the progress target starts at `--min-deals` and moves to `--max-deals` once the minimum sample is reached (no dynamic re-estimation; probe mode no longer projects the affected subset back to total deals). In probe mode, `meta.probeBudget` records `s` / `aPre` / `fixedBudget` / `singleBoundaryCheck` / `inert` / `stepAffected` / `maxAffected` / `skipped` / `looks` / `checkpoints` / `zc`, and `meta.probeSignificance` records the affected-grid `looks` / `zc` / `checkpoints` / `testedLooks`; `meta.actualDeals` and `meta.globalFrozenAt` record the actual total deals and the freeze point. `outcome.reportScope` is `probe` or `global`, `outcome.stopTrigger` distinguishes `global-positive` / `global-harmful` / `probe-positive` / `probe-harmful` / `probe-affected-cap` / `probe-inert` / `probe-extra-cap` / `deals-cap`, `outcome.pts` gives the score-difference test, `outcome.subScenarioBSignificant` lists B-significant sub-scenarios, and `outcome.adoptable` requires a positive dual-metric core conclusion with no B-significant sub-scenario. `--until-significant` records its grid plan in `meta.significance` (see above) and `outcome.stopReason`; K-only merging of two runs does not apply to until runs. If the budget is uncertain, raise `--max-deals` up front; post-hoc merging of two non-adaptive runs is an ad-hoc conditional analysis (K-only boundary, labelled nominal with the actual FPR), not a CLI feature. Ctrl+C writes the partial report plus a `"partial": true` JSON before exiting. The old `arena:solo` / `arena:nt` commands have been removed.

#### Hand recording dataset

`npm run record` writes a self-contained dataset of individual hands (发牌 → 亮主 → 扣底 → 25 tricks → settlement) for later analysis: sharded little-endian binary `.bin` + `.idx` files and an atomically written `manifest.json`. A/B are the two teams (A = P0/P2, B = P1/P3); both default to `ai`. `random` (default) covers 13 levels × 4 declarers in shuffled 52-hand blocks; `rules` plays an endless 2..A cycle with no must-play hands. Output defaults to `packages/arena/results/recordings/<runId>` (gitignored) and never overwrites an existing directory. Ctrl+C finishes the current hand, flushes, writes the shard footer, then exits.

```bash
npm run record -- --hands 1000000 --workers 8
npx tsx packages/arena/scripts/record-inspect.ts <runDir> --hand 0
```

Format, guarantees and reader API: [`packages/arena/src/record-format.md`](packages/arena/src/record-format.md).

Run tests:

```bash
npm run test -w packages/engine    # engine
npm run test -w packages/arena     # arena
npm run test -w packages/cli       # CLI
npm run test -w packages/client    # client
```

## Tech Stack

| Layer | Technology |
|---|---|
| Language | TypeScript 5.7 |
| Runtime | Node.js 17.5.0 (tested) |
| Engine | Pure logic, zero dependencies |
| CLI | tsx (TypeScript execute) |
| Client | React 18 + Vite + Zustand |
| Testing | Vitest 2.x |

## AI Strategy

The AI implements rule-based decision logic across all four play positions (lead, second, third, fourth), covering:

- **NT Second Position Seizing** — Seize control when partner's lead is weak and opponents can't beat bigger trump.
- **Point Dump Priority** — 10 > K > 5 when adding points, maximizing score potential.
- **Pair-Breaking Discipline** — Only break pairs when crossing a 40-point threshold (attackers); defenders never break pairs.
- **Follow-Offsuit Point Management** — Add points only when partner is winning; guard against opponent thresholds.

See [`packages/ai/src/ai-latest/STRATEGY.md`](packages/ai/src/ai-latest/STRATEGY.md) for the full strategy document (Chinese).

## License

MIT — see [LICENSE](LICENSE).

## AI-Generated Code Notice

> **This codebase is entirely generated by AI (Claude Code / DeepSeek) and reviewed by a human.** All logic, tests, and documentation are produced through iterative AI-assisted development with manual verification. Every commit has been inspected for correctness before merging.
>
> See [TOKENS.md](TOKENS.md) for cumulative token consumption.

---

<a id="中文"></a>

**双升（拖拉机）**纸牌游戏的完整实现：确定性游戏引擎、无主模式常主记牌器与规则驱动的 AI 对手。

## 游戏规则

双升是中国流行的四人两副牌升级类扑克游戏：**4 人**参与，对家固定组队，使用 **两副标准 54 张扑克牌**（共 108 张，含 4 张王牌）。

### 发牌与叫主

- 每人发 25 张，**8 张**留作底牌。
- 叫主阶段，玩家依次声明主牌花色和强度（单张级牌、级牌对子或王对无主）。最后叫牌者为**庄家**，获得底牌并换底。

### 主牌

- 当前打 **级牌**（如打 2 时所有 2）为主牌，外加全部 4 张王牌。
- 主牌大小：**大王 > 小王 > 级牌**（有主时主花级牌最大，无主时四花色级牌同级）。
- **无主模式**：没有主牌花色，仅 12 张常主为主——大王 × 2、小王 × 2、四花色级牌各 × 2。

### 出牌

- 逆时针出牌，必须**跟出**领出花色（有该花色时必须出）。
- 缺门时可**毙牌**（出主牌）或垫其他花色。
- 本轮最大主牌（或无主牌时领出花色最大者）赢得该墩，下一墩由其领出。

### 牌型

出牌需组成牌型，后续玩家必须**贴相同牌型**：

| 牌型 | 示例 | 要求 |
|---|---|---|
| 单张 | ♥K | 有同花色必须跟 |
| 对子 | ♠5♠5 | 必须出对子 |
| 拖拉机 | ♦10♦10♦J♦J | 同花色两组以上连续对子 |

### 计分

- **5** 计 5 分，**10** 和 **K** 各计 10 分。
- 庄家方阻止抓分方（闲家）得分。
- 闲家得分决定升降级。

### 升级规则

| 闲家得分 | 结果 |
|---|---|
| 0 | 庄家三级跳（升 3 级） |
| 5–35 | 庄家两级跳（升 2 级） |
| 40–75 | 庄家升 1 级 |
| 80–115 | 闲家上台（下台） |
| ≥120 | 闲家升 1 级 |
| ≥160 | 闲家升 2 级 |

## 仓库结构

- **[`packages/engine`](packages/engine/)** — 核心引擎：牌型分类、比较、验牌、发牌、扣底、升级与游戏状态机。
- **[`packages/ai`](packages/ai/)** — AI 策略：现行 `ai-latest`（含 NT 记牌器）与冻结的历史基线，统一 facade；新提取的基线原样放入此包。
- **[`packages/cli`](packages/cli/)** — 终端交互版，支持全色彩牌面显示。
- **[`packages/client`](packages/client/)** — React 网页前端（可玩：南座人类 vs 3 AI，或 4 AI 观战）。
- **[`packages/arena`](packages/arena/)** — 策略竞技场：完整对局（2→A，含必打 K/A）镜像对决，以及按发牌统计、庄位可配置（默认固定 P0）的三腿竞技场；99% 置信度显著性判定，输出 17+ 项技术指标。

### NT 记牌器

无主模式下，12 张常主（大王 × 2、小王 × 2、级牌 × 8）通过基于计数的推理系统追踪可能分布。系统利用出牌记录、亮主信息和无对推断，在不查看其他玩家手牌的前提下推断常主归属。它与现行策略一起位于 `packages/ai`。

## 策略竞技场

`packages/arena` 让两套 AI 策略在完整对局（2→A）中镜像对决，以 99% 置信度判定一方胜率是否显著优于另一方。

- **镜像对决（对决）**：每对决 = 两场对局——策略 A 坐 0/2 号位一场、策略 B 坐 0/2 号位一场；两场共享同一发牌序列（第 i 小局同副牌），P0 两场拿到相同的 25 张——不同策略仍会产生不同的主花色、升级节奏与结果。
- **必打 K/A**：K 和 A 必须**当庄打赢**才能越过——闲家在 K 上台只能停在 K；庄家在 A 打赢即胜出。上台判定与升级统一用含抠底的闲家最终分。
- **显著性判定**：p̂ = (胜 + 0.5×平)/n，99% Wilson 区间下界 > 0.5 即显著。最小样本（2×pairs）后每 `stepMatches` 场检查一次，显著立即停止；「平」只出现在**镜像对决**层面：一对的两条腿各赢一场（1-1）时两边各记一胜一负，折合每场 0.5 胜。单场必有胜负——200 小局封顶的平局分支从未触发（实测 300 对决 / 600 场，`drawn` 恒为 0，其中 132 对 1-1）。
- **动态进度基准**：最小样本前进度分母固定为 2×pairs；之后未显著时按当前胜率推算显著所需总场数（向上取整到 stepMatches 的倍数），基准变化时说明原因。
- **进度与检查点**：每 100 场一行进度（含 ETA）；每 `stepMatches` 场输出显著性并写 `results/checkpoint.json`；Ctrl+C 保存部分结果后优雅退出。不支持恢复，每次从 0 开始。
- **升级记录**：`--detail-pair N` 并排输出该对决镜像两场的逐手升级记录（同一副牌），含庄家方、双方等级、闲家得分与升级结果。
- **历史基线策略**——从 git 历史提取，用于与当前策略 `ai-latest` 对比；统一从 `@poker/ai` facade 导入（新基线加入该包，每次提取归档最旧的存量基线）：
  - `ai-0929`——2026-09-29，NT 记牌器对子扣减修复（Elo 刻度锚点）
  - `ai-1031`——2026-10-31，0b 队友对子检查与跟牌拆拖拉机改版
  - `ai-1122`——2026-11-22，第三/四家加分选牌器重写为 P1–P11 梯子
  - `ai-1219`——2026-12-19，避分选牌统一为十档梯子，并取消单张 5 档位的庄家方 40 门
  - `ai-1220`——2026-12-20，第三家跟领出含对且第二家没盖过时按 P1 加分（分对优先 10 > K > 5）
  - **已归档移除**（下方 Elo 分数仅保留展示）——`ai-0707`、`ai-0712`、`ai-0726`（2026-08-07）；`ai-0801`、`ai-0719`（2026-09-16）；`ai-0808`（2026-09-27）；`ai-0809`（2026-10-01）；`ai-0802`（2026-10-06）；`ai-0927`、`ai-1002`（2026-10-18）；`ai-1005`（2026-10-31）；`ai-0816`（2026-11-07）；`ai-1018`（2026-11-12）；`ai-0907`（2026-11-16）；`ai-1024`、`ai-1106`（2026-11-26）；`ai-1115`（2026-12-10）；`ai-1108`（2026-12-20）；`ai-1128`（2026-12-26）
- **策略 Elo 评分**——两套刻度，对应扣底决策的两种口径（由 `packages/arena/scripts/elo-calc.ts` 计算；锚点分数由该脚本的 `ANCHOR_ELO` 给定）：
  - **现行刻度**——2026-09-16 修复后实测；庄家改为拿进底牌后按 33 张决策。锚点：`ai-0929` = 1263.8（表中取整）。下列每一行是一个冻结基线及其对应的 `ai-latest` 改动：
    - `ai-0929`——锚点，1263.8。
    - `ai-1005`——2026-10-05 状态，2026-10-09 实测 1271。
    - `ai-1018`——2026-10-12（领出 0a）与 2026-10-18 09:12（领出 0b）起与锚点分道。
    - `ai-1024`——2026-10-18 14:12 按庄/闲重写领出阶梯；2026-10-24 新增庄4.5（主拖拉机先于通用 5 领出，同日 seed 48 实测 1292）。
    - `ai-1031`——2026-10-24 20:33 无主非分等级吊主延后到通用 9；2026-10-31 0b 多对甩牌必须证明队友无对、无法证明时先出一对，同日起跟牌侧拆拖拉机优先独立对、按结构与分对优先级选边缘对（有主局主牌对子同样适用，无主局主牌仍走 NT 分支）。
    - `ai-1106`——2026-11-06 庄家方改为 `庄1 → 通用2（不出纯主拖）→ 通用3 → 庄3.5（主拖）→ 通用4`，庄3.5 按座位与手牌张数限制（1304）。
    - `ai-1108`——2026-11-07 第四家加分修复；2026-11-08 16:58 第四家盖不过时避免加分（1332）。
    - `ai-1115`——2026-11-12 垫牌与加分时不拆对；2026-11-14/15 继续修跟牌，最后一项是第二家吊主单张按结构选牌（1363）。
    - `ai-1122`——2026-11-16 第四家加分修复；2026-11-20 通用9 不拆主对；2026-11-21 对家手牌 ≥15 张且无非分替代时跳过通用9（不拆对吊主）；2026-11-22 重写第三/四家加分选牌器为 P1–P11 梯子（1374）。
    - `ai-1128`——2026-11-28 第二家盖不过对子/含对多张领出时不加分（不限手牌张数、有干净非分替代时）；跟副牌顶张单张且仍有同花色时，不分张数优先不拆对/拖拉机的最小非分单张（有主/无主同适用）（1396）。
    - `ai-1219`——2026-11-29 第二/第三家利用“当前最大已证明不可盖”：第三家按加分选牌，第二家不论手牌张数避分；无主局第二家与第四家队友都不能用主牌毙副牌甩牌时同样避分。2026-11-28 的第二家干净避分状态已冻结为 `ai-1128`。2026-12-06 吊主单张盖不过时 A 以上非分主牌先于分牌垫出，档内按有效点数从小到大（主 A < 副级牌 < 主级牌 < 小王 < 大王）；等级 5/10/K 的级牌是分牌，仍排在非分牌之后。2026-12-06 残局手牌全主且已证明三家无主（上一墩自己领主牌跟不满，或无主局 NT 记牌器判定）时整手一次甩出，一墩结束本局。2026-12-06 领出优先级 0c 增补：整手同一门副牌时，上一墩已证明三家该门已绝，或无主局长花色记忆（已出牌 + 庄家底牌）推出未见牌盖不过整手，也一墩打完；不套 0a 的对子门槛。2026-12-07 新增领出优先级 0d：整手同门副牌、≤5 张时直接整手甩出——单张成分均 ≥该门次顶张（常规 K，等级 A/K 时 Q），纯对每个对子 ≥7；非 A/K 的 Q 档还要求该门初始 ≥9 张（只取自己已出该门的聚合张数）。不要求甩牌必胜；失败按规则罚分。2026-12-19 避分选牌统一为十档梯子（分等级牌后置、补全 <=15 避分传播），并取消 70/75 禁分与单张 5 档位的庄家方 40 门（1424）。
    - `ai-1220`——2026-12-20 P1：第三家跟领出含对（不含拖拉机）且第二家没盖过的牌时，应加分；分对优先（10 > K > 5），同分优先不盖队友，必要时允许用分对盖过队友；无合法带分出法时保持原规则（1483）。
    - `ai-latest`——2026-12-20 短门加分（标准跟牌与甩牌短门）分别计算普通加分与全力加分候选，把已固定的同花色牌分数计入 40 分台阶，只有全力加分严格跨到更高台阶才采用；拆对由 full 自身决定。2026-12-20 加分填充/垫牌路径（多张副牌填充、`discardNonTrump`、第三/四家 `padWithDiscards`）同样分别计算 add 与 full 候选并按实际 40 分台阶比较，把本墩可见分与已固定牌分数计入；拆对由 full 自身决定。2026-12-20 对子加分路径（副牌对子/含对甩牌对子槽、主牌拆拖拉机对子槽、第四家主牌多对/含对甩牌与无主多张对子）同样分别生成 add 与 full 对子候选，按对子牌分 + 本墩可见分 + 已定牌计入 40 分台阶，只有 full 严格跨到更高台阶才采用；add 分对优先、独立对优先并保拖拉机结构、第三家优先不盖队友，full 分对优先并忽略拖拉机结构；队友已大且可加分时加分优先于 `mustBeat`。2026-12-20 P1 的对子槽与填充同样按实际 40 分台阶比较 add 与 full 候选（计入已固定牌），add/full 强制消融模式仍直接绕过比较；避分/open 路径保持原规则。2026-12-23 全力加分（full）选牌重写为三个大桶（10/K → 5 → 非分牌/其他主牌）：每桶内只在该桶的牌中套用普通加分的档位规则（桶内张数不够时整桶取完再进入下桶），拖拉机结构始终按完整手牌计算；等级为 5/10/K 的级牌与 5 一样后置到其他主牌桶，不再优先于其他分牌；`sortDiscards('full')` 使用同一顺序。2026-12-24/25 剩余加分选牌入口统一按 add/full 的实际 40 分台阶比较（计入本墩可见分与已固定牌）：仅闲家且 full 严格跨档时采用 full，full 可拆对或拆拖拉机取分，add 优先保结构、庄家方只用 add；第三家队友已大且领出为顶张副牌单张时保持只走 add、不拆对；第四家单张主牌加分若选出 0 分牌，则优先出不成对的副牌级牌分单张（常主，级 10/K），主牌级牌、级 5 与对子保持后置/不拆。 2026-12-26 非首局亮主等待到合法花色至少有 4 张非级牌（或最后一张），在合法候选中选非级牌最多的花色，只有候选严格长于当前主花色才反主，没有合法有主候选时不主动亮无主；首局亮主保持原立即规则；非首局发牌最后一张牌（`dealIndex === 99`）在严格更长有主反主检查之后，若当前主为有主且由对手亮、自己能用对王反成无主、常主（王 + 所有级牌）至少 3 张且当前主花色非级牌至多 5 张，则反无主；恰为 6 张时按自己手牌生成的确定性种子奇偶性决定（规范化手牌多重集合经 FNV-1a + Murmur3 fmix32 混合，偶数才反、奇数不反），7 张以上不反。

    | 策略 | Elo |
    |---|---|
    | `ai-latest` | 1523 |
    | `ai-1220` | 1483 |
    | `ai-1219` | 1422 |
    | `ai-1128` | 1396 |
    | `ai-1122` | 1374 |
    | `ai-1115` | 1363 |
    | `ai-1108` | 1332 |
    | `ai-1106` | 1304 |
    | `ai-1031` | 1299 |
    | `ai-1024` | 1290 |
    | `ai-1018` | 1281 |
    | `ai-1005` | 1271 |
    | `ai-1002` | 1267 |
    | `ai-0929` | 1264 |
    | `ai-0927` | 1252 |
    | `ai-0907` | 1233 |
    | `ai-0816` | 1145 |
    | `ai-0809` | 1123 |
    | `ai-0808` | 1102 |
    | `ai-0802` | 1083 |

    > **注（2026-10-06）**：`elo-calc.ts` 已不再记录对局数、也不再按它加权。

  - **旧刻度（带扣底 bug）**——⚠️ 以下分数均为 AI 庄家**只按发到的 25 张**选 8 张扣底（未拿底牌）时测得；当时每个庄家都在严格更小的可行集上做决策，故与上表**不可比**。表中名为 `ai-0802` 的一行实为 `ai-0802-flawed`（同一份代码 + 旧口径），整套分数即锚定在它 = 1000 上。

    | 策略 | Elo |
    |---|---|
    | `ai-0802` | 1000.0 |
    | `ai-0801` | 992.2 |
    | `ai-0726` | 988.1 |
    | `ai-0719` | 895.3 |
    | `ai-0712` | 463.6 |
    | `ai-0707` | -528.5 |

## 快速开始

### 环境要求

- **Node.js** 17.5.0（本仓库实测环境；更高版本未验证）
- **npm** 8.4.1（本仓库实测环境）

> Vite 5 名义上要求 Node 18+；本仓库在 17.5.0 上实测可用。

### Git 钩子（pre-push）

`.githooks/pre-push` 在代码离开本机前把关：先跑**工作区**的 `npm run typecheck`，再跑 `npm run test:all`，最后对本次推送范围跑一遍提交规范检查。钩子会自己装配——`npm install` 触发的 `prepare` 会把 `core.hooksPath` 指到 `.githooks`。需要绕过时用 `git push --no-verify`。

### 命令行（CLI）

```bash
npm install
npx tsx packages/cli/src/index.ts    # 或 npm start -w packages/cli
```

CLI 为交互式：启动后按提示输入玩家数、调试模式等。

### 图形界面（client）

```bash
npm run dev                          # Vite 开发服务器：http://localhost:3000
```

南座人类 vs 3 AI；设置面板可切换为 4 AI 观战模式。URL 开发参数：`?seed=N`（确定性发牌）、`?auto=1`（自动开始 4 AI 观战对局）、`?speed=n`（动画加速 n 倍）。

GUI 自动化验证（需系统安装 Google Chrome，playwright-core 直连）：

```bash
npx tsx packages/client/scripts/ui-dump.ts --seed 42 --auto 1 --auto-tricks 3 --dump -   # DOM/布局/状态文本 dump
npx tsx packages/client/scripts/ui-smoke.ts --seed 42 --max-rounds 3                      # 逐墩断言 + 确定性双跑指纹
```

> **注意：** 界面细节仍待打磨。

### 策略竞技场

```bash
npm run arena -w packages/arena -- --pairs 5000 --seed 42 --strategy-b ai-1220
# 仓库根目录也可直接：npm run arena -- --pairs 5000 ...
```

| 参数 | 默认 | 说明 |
|---|---|---|
| `--pairs N` | 5000 | 初始对决数（=2N 场对局，最小样本） |
| `--max-matches N` | 100000 | 对局上限（须 ≥ 2×pairs） |
| `--step-matches N` | 1000 | 显著性检查与检查点的间隔场数 |
| `--seed SEED` | 随机 | 64 位随机种子（十进制或 `0x` 十六进制）——同 seed 同参数的每手 deck 与结果完全复现 |
| `--workers W` | 逻辑核数 | 并行子进程数（1 = 进程内） |
| `--strategy-a NAME` | `ai-latest` | 策略 A（`ai-latest` / `ai-1220` / `ai-1219` / `ai-1122` / `ai-1031` / `ai-0929`） |
| `--strategy-b NAME` | `ai-1220` | 策略 B |
| `--benchmark N` | — | 跑 N 场测速后退出 |
| `--detail-pair N` | — | 输出第 N 个对决的镜像升级记录后退出 |
| `--skip-follow-verify` | — | 仅正式跑可用（与 `--benchmark` / `--detail-pair` 同用会报错）：跳过跟牌的 `validateFollow`，领出与甩牌判据保留。用于大样本提速，代价是失去跟牌合法性检查；JSON/checkpoint 记录 `followVerify: false` |
| `--out PATH` | `results/arena-<时间>.json` | JSON 报告导出路径 |
| `--no-json` | — | 不导出 JSON |

#### Deal（发牌）竞技场

```bash
npm run arena:deal -w packages/arena -- --min-deals 3000 --seed 42
# 仓库根目录也可直接：npm run arena:deal -- --min-deals 3000 ...
```

统计单位是**一副牌**。每个 `(副, 等级)` 按 `--declarer-seats` 指定的庄位坐庄；每个庄位用同一副牌、同一等级打三腿。默认是**固定 P0 坐庄**，`--declarer-seats all` 恢复四庄位轮转：

| 腿 | 庄家 | 闲家 | `finalPts` 归属 |
|---|---|---|---|
| `[A,B]` | A | B | B（闲家） |
| `[B,A]` | B | A | A（闲家） |
| `[B,B]` | B | B | B（闲家） |

**两项指标**，正数都表示 A 更好。升级用 `tier(x) = x === 0 ? −1 : ⌊x/40⌋`，分差直接用 `finalPts`：

| 角色 | 净升级 | 得分差 |
|---|---|---|
| 总体（AB 对 BA） | `tier(pBA) − tier(pAB)` | `pBA − pAB` |
| 庄家（AB 对 BB） | `tier(pBB) − tier(pAB)` | `pBB − pAB` |
| 闲家（BA 对 BB） | `tier(pBA) − tier(pBB)` | `pBA − pBB` |

每项指标按**场景**拆分：等级（总体或单等级）× 主牌（总体 / 有主 / 无主）× 角色（总体 / 庄家 / 闲家）。等级=总体时主牌×角色共 9 行；多等级时每个等级追加 3 个主牌行（角色=总体）；只传一个等级时不展开等级行（仍是 9 行）。有主/无主按**被比较的两条腿**判定：总体看 AB 与 BA，庄家看 AB 与 BB，闲家看 BA 与 BB；混合组合（如 AB 有主、BB 无主）只进「主牌=总体」行。没有合格三元组的发牌不计入该场景的分母。

每副牌把该场景内合格三元组的符号计数：A 多则这副算 A 胜，B 多算 B 胜，相等算平；净升级的显著性以**发牌**为单位（平局折 0.5）。分差先按副求合格三元组均值，再跨副做配对。每个配置庄位每等级贡献 1 对镜像（3 小局）：默认固定 P0、6 档时一副牌 6 对（18 小局）；`--declarer-seats all` 时一副牌 24 对（72 小局）。四庄位轮转下 **13–11 是 A 胜，不是平；12–12 才是平**（默认 6 对的对应值是 4–2 胜、3–3 平）。默认固定 P0 是因为四个庄位的镜像差基本不相关，而发牌级多数决在等手数下约只需 1/5 的手数就能达到同样精度；`all` 保留作位置差诊断。

结论与早停用**单侧**序贯边界 `zc`（每方向 99%，A/B 对称）。非 until 下 `zc` 由 `--min-deals` / `--step-deals` / `--max-deals` 隐含的停点数量校准；`--until-significant` 下为固定边界 3.02（标准 16 点网格校准值 2.8734，按数据依赖 M→d 规则的 H0 蒙特卡洛校准到单侧误报率约 1%）。正向停止要求**净升级 A 显著（序贯 `zc`）且得分差 A 正向显著（单侧名义 99%，z=2.3263）**；任一指标 B 显著（净升级 `zc` 或得分差单侧名义 99%）早停报有害。打印的单侧 99% 下界与两张场景表的显著性列均为**名义单侧 99%**（场景表未做多重校正；小局分析仍为名义双侧 99%）。报告分三张表：**净升级**列 A胜/B胜/平局比例（括号内整数分子/分母）与名义单侧 99% 发牌级显著性（A 绿、B 红、否则「不显著」），首行是「总体（核心）」；**得分差**列配对均值与 `（分子/分母）`（分子 1 位小数，分母 = 参与该场景的发牌数）及名义单侧 99% 显著性；**小局分析**由原 80 分 A/B 表更名而来，去掉平局率列，只有胜率类行（胜率、台上/台下/等级胜率）带名义双侧 99% 显著性，其余行显示「—」。子场景 B 显著不影响早停，但结论中会列出存在 B 显著的子场景（采纳要求不能有 B 显著子场景；80 分小局分析不计入）。进度行每 100 副刷新一次，只显示发牌数；有中止时追加「（已中止 x 小局）」，不再显示三元组；非 until 下显著性行每 `--step-deals` 副输出一次（默认 1000），until 下 `--step-deals` 只决定 min-deals 前参考行的节奏。非 until 且启用 probe 时，`--min-deals` 之前不做显著性判定：min-deals 前的 step 格点行只是参考行（`参考（未判定）`），不判定也不停止。到达 `--min-deals` 边界时按实际受影响密度运行时估算受影响网格：记 `m = min-deals / step-deals`、`T = max-deals / step-deals`、`A_pre` 为前 `min-deals` 副（含边界）的累计受影响发牌数，`s = round(A_pre / m)`。`s = 0` 立即以 `probe-inert` 停止（报告口径 `probe`，结论 `s=0：前 min-deals 副无/几乎无实际改牌，提前停止`，不判定显著）。固定预算（`--min-deals == --max-deals`，`m = T`）对边界实际前缀 `A_pre` 做单次检查（`K=1`，`zc = calibrateZ([A_pre], 0.01)`），不续跑。其余情形：`s ≥ 50` 时 `stepAffected = s`、`maxAffected = T·s`，检查点为 `{m·s, (m+1)·s, …, T·s}`（`K_probe = K_global`）；`1 ≤ s < 50` 时 `stepAffected = 50`、`maxAffected = ceil(T·s/50)·50`，跳过已越过的 `floor(A_pre/50)` 个格点，剩余检查点 `{(skipped+1)·50, …, maxAffected}` 校准 `probeZc`（looks 少于 `K_global`；若一个不剩则退化为边界单次检查 `K=1`）。由于 probe 网格在 min-deals 处而非开跑前确定，`s < 50` 按实际剩余 looks 校准 zc，FPR 是近似值而非严格事先承诺。全场景 `zc` 仍由 `stoppingPlan(dealCheckpoints(min, step, max), …)` 计算；probe `zc` 在 min-deals 处按自己的检查点单独校准。只判定恰好落在检查点上的受影响前缀；零散余数只有在某个计划前缀满足停止判据时加入复判（仍满足才停）。min-deals 之后两套网格独立：全场景只在总副数 step 格点判定；probe 每跨过一个受影响检查点即判定（批边界从 `ProbeDealRecord` 重放到精确前缀），未触发停止的检查点不输出，触发停止（正向/有害或达到受影响上限）时先输出一行带 CI 的进度条（probe 侧用该前缀精确快照：p̂ 与名义单侧 99% 下界）再停止；同一批跨过多个检查点时按顺序判定。同一评估事件 probe 检查点静默时照常输出全局判定行，probe 检查点停止时该行与全局判定合并为一行。probe 触发停止即结束；同一事件全局停止优先。sticky 行成对展示「改牌/全局」的 leader、p̂ 与单侧 99% 下界（名义），报告口径为 `probe` 时两张场景表用受影响发牌作分母（小局分析与全局指标仍为全样本），核心行与 probe 计数一致。到 `--max-deals` 时判定最后一个全局检查点 `T`；全局触发显著停止则报告口径为 `global`。否则全场景统计在 `max-deals` 处冻结（outcome、history、场景聚合与报告数字不再变化）；probe 尚未停止（未显著且未达上限）时继续发牌只做 probe 检查，此后每个 probe 格点都输出带 CI 的进度条（含非显著），最多再发 `--max-deals` 副（总计 `2 × max-deals`），到上限仍未完成以 `probe-extra-cap` 停止（口径 `probe`，结论后缀 `（达到额外发牌上限，受影响上限未到）`）；报告头部显示实际总发牌并注明 `全场景冻结于 max-deals 副`，全场景块注明 `全场景统计冻结于 max-deals 副`。报告把主结论放在最前并标明口径（`主结论（报告口径：probe·受影响发牌）` 或 `主结论（报告口径：全场景）`），使用对应口径数字（probe 用受影响前缀快照与自己的 `looks`/`probeZc`；全场景用全局 outcome 与计划 `looks`/`zc`），随后是独立的 `全场景数据（全样本，仅供参考）:` 块，再后面是 `probe 统计（判据：受影响发牌）:` 明细（命中、实际改牌、受影响发牌、A/B/平、诊断三元组、短路）。导出的 JSON 含场景聚合与 `probeScenarios`；小局分析显著性用的逐副胜率桶不写入最终文件（只存在于子进程回传中）。

**`--until-significant`**：`--min-deals` 之前不判定（其前的 step 格点行只是参考行）。到达 `--min-deals`（M）时若 B 领先、平局、probe 无受影响发牌（`A_pre = 0`）或主网格被 `--max-deals` 裁空，立即停「无法分辨」。否则在 M 处按当前胜率用固定边界 `zc`（`requiredAtRate` 二分）推算 `d`：全局 `d` 向上取整到 1000，受影响 `d` 向上取整到 10 且下限 100。两个时钟各自构造尺度无关的 16 点比例网格 0.5d, 0.6d, …, 2.0d（整数 `q = d/10`，格点 `5q..20q`）：小于 min 边界（M / `A_pre`）的格点丢弃，只要有被丢的就把边界本身补为首个检查点；大于 max 上限（`--max-deals` / `maxAffected = floor(max-deals × r)`，`r = A_pre / min-deals`）的格点丢弃，仍有幸存点时把上限补为最后一个检查点（全部被丢则网格为空）。两个网格各自在检查点按不变的核心判据判定（净升级 `zc` 显著且得分差单侧名义 99% 显著为正向；任一指标 B 显著为有害）；检查点 ≤16 个，固定 `zc` 偏保守。计划终点（受影响终点换算总副数 = 终点 / r 向上取整）较小者为主网格（相等时受影响为主）；到主网格终点仍未显著即停「无法分辨」，顺便检验的网格触发显著/有害同样早停，同一事件全局优先。到达 `--max-deals` 时若主网格为受影响且未到终点，全场景统计在此冻结并只继续判定受影响检查点，最多追加到 `2×max-deals`（否则「无法分辨」）。进度目标：初始 `--min-deals`，M 处调整为按主网格 `zc` 推算所需（换算总副数，向上取 100，钳在 `[min-deals, 主终点]`），到达后调整为终点；追加阶段基准保持 `--max-deals`（百分比可 >100%）。非 until 的进度目标只是从 `min-deals` 到 `max-deals`（不再动态重估）。`--until-significant` 可与 `--probe-module` 同用；其默认 `--max-deals` 为 800000，必须大于 `--min-deals`，并放宽 min/max 必须是 `--step-deals` 整数倍的校验（非 until 仍要求）。`--min-effect` 已删除。until 模式的 `meta.significance` 记录 `mode: "until-significant-grid"`、`zc`、`canonicalGrid`、`global` / `probe` 网格计划（`d`/`checkpoints`/`endpoint`/`maxDeals` 或 `aPre`/`rate`/`maxAffected`/`dAff`/`primary`）、`primaryGrid`、`stopReason` 与 `history`；`outcome.stopReason` 取 `significant` / `harmful` / `inconclusive-b-leads` / `inconclusive-tie` / `inconclusive-no-affected` / `inconclusive-grid-empty` / `inconclusive-endpoint` / `inconclusive-extra-cap` / `sigint`。

中止小局**结算而非作废**（整体竞技场同样适用）：中止玩家在闲家方 → 按已完成墩的当前分结算（不加底牌）；在庄家方 → 假设闲家赢下当前墩和所有剩余墩，结算分 = 当前墩已出牌分 + 四家剩余手牌分 + 底牌分 × 最佳抠底倍率。**最后一墩不会中止**，所以当前墩一定不是最后一墩；抠底倍率只从两名闲家**各自**的未出手牌里取（不合并，且中止发生在墩进行中、两人手牌数可能不等），取较高倍率；倍率相同则加分相同，无需再按牌型/花色打破平局。报告披露 `settledHands`（庄因/闲因）与每方 `abortCaused`。

| 参数 | 默认 | 说明 |
|---|---|---|
| `--level LIST` | `2,5,10,Q,K,A` | 等级列表；`all` = 2..A |
| `--declarer-seats S` | `0` | 庄家座位：`0`（固定 P0）、`0,2`，或 `all`（四庄位轮转） |
| `--min-deals N` | 3000 | 最小样本 M；非 until 下必须是 `--step-deals` 的整数倍（until 下放宽） |
| `--until-significant` | — | until 模式：M 处按胜率与固定 `zc` 推算 d，建 0.5d–2.0d 共 16 点固定网格（全局 + probe 受影响）；B 领先/平局/无受影响/主网格被裁空立即停「无法分辨」，否则到主网格终点停。可与 `--probe-module` 同用；要求 `--max-deals` > `--min-deals` |
| `--step-deals N` | 1000 | 显著性检查间隔与目标取整粒度（非 until）；until 下只决定 min-deals 前参考行节奏 |
| `--max-deals N` | 10000（until：800000） | 发牌数上限；非 until 下必须是 `--step-deals` 的整数倍且 ≥ min。到此全场景统计冻结，probe 最多再追加 `max-deals` 副（until 下仅主网格为受影响时追加） |
| `--probe-module PATH` | — | probe 模式：动态加载临时模块（导出 `hit(decision)`）；非 until 下受影响网格在 `--min-deals` 处运行时估算（见上），until 下用同一套固定 16 点规则；sticky 行成对展示改牌/全局；报告口径为 `probe` 时两张场景表用实际改牌的发牌作分母；受影响发牌时钟按联合判据停止（净升级 `zc` 显著且得分差单侧名义 99% 显著；任一指标 B 显著早停报有害） |
| `--probe-check N` | 200 | 正式跑前在前 N 副的每个决策对比 A/B；条件漏判（假阴性）非 0 直接中止。`0` = 跳过，仅调试用 |
| `--skip-follow-verify` | — | 仅正式大样本可用：跳过跟牌的 `validateFollow`，领出与甩牌判据保留。粗筛（3000 副）与 pilot 不得传。JSON 元数据记录 `followVerify: false` |
| `--seed SEED` / `--workers W` / `--strategy-a NAME` / `--strategy-b NAME` / `--out PATH` / `--no-json` | 同上 | `--strategy-b` 默认 `ai-1220` |

非 until 的进度目标初始为 `--min-deals`，到达最小样本且未停后改为 `--max-deals`（不再动态重估；probe 模式也不再按受影响率换算目标）。probe JSON 的 `meta.probeBudget` 记录 `s` / `aPre` / `fixedBudget` / `singleBoundaryCheck` / `inert` / `stepAffected` / `maxAffected` / `skipped` / `looks` / `checkpoints` / `zc`，`meta.probeSignificance` 记录受影响网格的 `looks` / `zc` / `checkpoints` / `testedLooks`；`meta.actualDeals` 与 `meta.globalFrozenAt` 记录实际总发牌与冻结点。`outcome.reportScope`（`probe`/`global`）、`outcome.stopTrigger`（含 `probe-inert` / `probe-extra-cap`）、`outcome.pts`、`outcome.subScenarioBSignificant` 与 `outcome.adoptable` 标明报告口径、停止源、得分差检验、B 显著子场景和是否满足采纳要求。`--until-significant` 在 `meta.significance` 记录网格计划（见上），`outcome.stopReason` 记录停止原因；until run 不适用 K-only 合并。预算不确定就把 `--max-deals` 开大；两次非自适应运行的事后合并是临时条件分析（K-only 边界，标 nominal 并写实际 FPR），不提供 CLI。Ctrl+C 写出部分报告与 `"partial": true` 的 JSON 后退出。旧的 `arena:solo` / `arena:nt` 已移除。

#### 牌局录制数据集（record）

`npm run record` 生成自包含的小局数据集（发牌 → 亮主 → 扣底 → 25 墩 → 结算）供后续分析：小端二进制 `.bin` + `.idx` 分片与原子写的 `manifest.json`。A/B 是两队（A = P0/P2，B = P1/P3），默认都用 `ai-latest`。`random`（默认）以打乱的 52 手块覆盖 13 个等级 × 4 个庄位；`rules` 是无必打、2..A 循环的模式。输出默认在 `packages/arena/results/recordings/<runId>`（gitignored），已存在的目录不覆盖。Ctrl+C 会打完当前手、flush、写分片 footer 后退出。

```bash
npm run record -- --hands 1000000 --workers 8
npx tsx packages/arena/scripts/record-inspect.ts <runDir> --hand 0
```

格式、保证与 reader API 见 [`packages/arena/src/record-format.md`](packages/arena/src/record-format.md)。

测试：

```bash
npm run test -w packages/engine    # 引擎
npm run test -w packages/arena     # 竞技场
npm run test -w packages/cli       # CLI
npm run test -w packages/client    # client
```

## 技术栈

| 层 | 技术 |
|---|---|
| 语言 | TypeScript 5.7 |
| 运行时 | Node.js 17.5.0（实测） |
| 引擎 | 纯逻辑，零依赖 |
| CLI | tsx（TypeScript 执行） |
| 客户端 | React 18 + Vite + Zustand |
| 测试 | Vitest 2.x |

## AI 策略

AI 采用规则驱动的出牌策略，覆盖四种出牌位置（领出、第二家、第三家、第四家），包括：

- **NT 第二家抢占**——队友领出偏弱且对手无法管住更大主牌时抢控。
- **加分优先级**——加分时按 10 > K > 5，最大化得分潜力。
- **拆对纪律**——攻方仅当跨过 40 分阈值时才拆对；守方绝不拆对。
- **缺门跟牌加分管理**——仅当队友已大时加分，并提防对手阈值。

详见 [`packages/ai/src/ai-latest/STRATEGY.md`](packages/ai/src/ai-latest/STRATEGY.md)。

## 开源协议

MIT — 详见 [LICENSE](LICENSE)。

## 关于 AI 生成

> **本项目所有代码均由 AI（Claude Code / DeepSeek）生成，经人工逐项审核后提交。** 所有逻辑、测试和文档均为 AI 辅助迭代开发的产物，提交前均已通过人工验证。
>
> Token 消耗详见 [TOKENS.md](TOKENS.md)。
