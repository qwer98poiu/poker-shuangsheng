# @poker/arena

Headless strategy arena and measurement tooling for the AI strategies in `@poker/ai`: general arena, per-deal arena, probe mode, and the hand-recording dataset. See the Elo tables in the repository root [`README.md`](../../README.md#strategy-elo-ratings).

竞技场与测量工具：综合竞技场、按发牌竞技场、probe 模式与牌局录制数据集。策略 Elo 评分表见仓库根目录 [`README.md`](../../README.md#strategy-elo-ratings)。

## Strategy Arena

Pits two AI strategies against each other over full matches (2→A) to decide, at 99% confidence, whether one wins significantly more than the other. The general arena uses a **nominal two-sided 99% Wilson test** (not sequential).

- **Mirror pairs (对决)** — One 对决 = two matches: strategy A sits seats 0&2 in one, strategy B sits 0&2 in the other. Both matches share the same decks (hand i of both matches uses the same deal), so P0 holds identical 25 cards in both — different strategies still produce different trumps, upgrade pacing, and outcomes.
- **必打 K/A** — Levels K and A must be *won while banker* to pass: a 闲家 taking over at K stays at K; the banker winning at A ends the match. Takeover/advancement both use the attacker's final points including the bottom (抠底).
- **Significance** — p̂ = (wins + 0.5×draws)/n; the 99% Wilson lower bound must exceed 0.5. Checks begin at the minimum sample (2×pairs) and repeat every `stepMatches` matches; the run stops immediately once significant. A draw exists only at the **mirrored-pair** level: a pair whose two legs split 1-1 gives each side one win and one loss (0.5 wins per match). A single match always ends with a winner — the 200-hand cap's draw path has never fired (measured: 300 pairs / 600 matches, `drawn` = 0, 132 pairs split 1-1).
- **Dynamic progress target** — Before the minimum sample the progress denominator is fixed at 2×pairs; afterwards, if not yet significant, it projects the total matches needed under the current p̂ (rounded up to a `stepMatches` multiple), with the reason printed when it changes.
- **Progress & checkpoints** — A progress line every 100 matches (with ETA); every `stepMatches` matches the significance result is printed and `results/checkpoint.json` is written; Ctrl+C saves partial results and exits gracefully. No resume — every run starts from 0.
- **Upgrade log** — `--detail-pair N` prints the per-hand upgrade records of both mirrored matches side by side (same deck), showing banker side, both levels at hand start, attacker points, and the upgrade result.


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

### Deal arena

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

- **Deal-level counts** — Each deal counts the signs of its eligible triples: more A → A wins the deal, more B → B, equal → draw. Upgrade significance is judged **per deal** (draws folded as 0.5). Point differences are averaged within each deal first, then paired across deals.
- **Pair counts** — Each configured defender seat contributes 1 mirror pair per level (3 小局): the default fixed P0 gives 6 pairs (18 小局) per deal with the default six levels, while `--declarer-seats all` gives 24 pairs (72 小局).
- **Four-seat rotation** — With all four seats, a 13–11 split is an A win, not a draw, and 12–12 is a draw (the 6-pair default counterparts are 4–2 and 3–3).
- **Default** — Fixed P0 is the default because the four seats' pair differences are essentially uncorrelated, while the deal-level majority test reaches a given precision with roughly one fifth of the hands; keep `all` as a position-effect diagnostic.

- **Boundary** — The verdict and early stopping use a **one-sided** sequential boundary `zc` (99% per direction; A and B are symmetric). Without `--until-significant`, `zc` is calibrated from the number of stopping checks K implied by `--min-deals` / `--step-deals` / `--max-deals`; with `--until-significant` it is a fixed boundary of 3.02 (the canonical 16-point grid calibration is 2.8734; it is calibrated by H0 Monte Carlo under the data-dependent M→d rule so the one-sided FPR is about 1%).
- **Stop criteria** — A positive stop requires **both** net upgrade A significant (sequential `zc`) **and** score difference A positive significant (one-sided nominal 99%, z = 2.3263); a B-significant net upgrade (`zc`) **or** B-significant score difference (one-sided nominal 99%) stops early as harmful.
- **Nominal display** — The printed one-sided 99% lower bounds and both scenario-table significance columns are **nominal one-sided 99%** (the latter without multiple-comparison correction).
- **Report tables** — The report has three tables. **净升级** lists A/B/draw proportions with integer numerators/denominators and a nominal one-sided 99% deal-level significance column (`A` green, `B` red, otherwise `不显著`); its first row is `总体（核心）`. **得分差** lists the paired mean with `(numerator/denominator)` (numerator one decimal, denominator = deals contributing to that scenario) and a nominal one-sided 99% significance column. **小局分析** is the old 80-point A/B table renamed, without the draw-rate column: only win-rate rows (overall, defender, attacker, and per-level win rates) get nominal two-sided 99% significance; other rows show `—`.
- **Sub-scenarios** — Sub-scenario B-significant rows do not affect stopping, but the conclusion lists them (and adoption requires no B-significant sub-scenario; 80-point rows are excluded).
- **Progress and check lines** — The progress line refreshes every 100 deals and shows deals and, only when non-zero, aborted hands; no triple count. Without `--until-significant`, significance lines print every `--step-deals` deals; in until mode `--step-deals` paces the pre-min reference lines and the post-M step-grid sticky lines, and a sticky line is also printed whenever the progress target updates (the target-adjustment note is appended to the sticky line; no standalone grid-plan or target-adjustment lines). Without `--until-significant`, with probe enabled, no significance is judged before `--min-deals`: the step-grid lines printed before `--min-deals` are reference lines (`参考（未判定）`) that neither judge nor stop the run.
- **Probe grid estimation at min-deals** — At the `--min-deals` boundary the affected grid is estimated at run time from the achieved affected density: with `m = min-deals / step-deals`, `T = max-deals / step-deals` and `A_pre` the cumulative affected deals in the first `min-deals` deals, `s = round(A_pre / m)`.
- **Inert probe** — `s = 0` stops immediately with `probe-inert` (report scope `probe`, verdict `s=0：前 min-deals 副无/几乎无实际改牌，提前停止`, no significance judgment).
- **Fixed budget** — Fixed budget (`--min-deals == --max-deals`, `m = T`) makes a single check of the actual boundary prefix `A_pre` (`K=1`, `zc = calibrateZ([A_pre], 0.01)`) and never extends.
- **Probe checkpoints** — Otherwise: for `s ≥ 50`, `stepAffected = s`, `maxAffected = T·s`, checkpoints `{m·s, (m+1)·s, …, T·s}` (`K_probe = K_global`); for `1 ≤ s < 50`, `stepAffected = 50`, `maxAffected = ceil(T·s/50)·50`, the `floor(A_pre/50)` passed grid points are skipped, and the remaining checkpoints `{(skipped+1)·50, …, maxAffected}` calibrate `probeZc` (fewer looks than `K_global`; when none remain, it degrades to a single boundary check `K=1`).
- **Approximate FPR** — Because the probe grid is fixed at `min-deals` rather than in advance, `s < 50` uses the actual remaining looks for `zc`; the resulting FPR is approximate rather than strictly pre-committed.
- **Independent calibration** — The global `zc` remains `stoppingPlan(dealCheckpoints(min, step, max), …)`; the probe `zc` is calibrated independently at `min-deals` from its own checkpoints.
- **Prefix judgement** — Only exact checkpoint prefixes of affected deals are judged; residual affected deals are added only when a planned checkpoint meets the stopping criterion (re-checked; must still hold).
- **Two grids after min-deals** — After `min-deals` the two grids are independent: the global grid is judged only at deal step multiples; the probe grid is judged as soon as each affected checkpoint is reached (replayed from `ProbeDealRecord` at batch boundaries) and prints nothing unless it triggers a stop (positive/harmful or its affected cap), in which case one sticky line with the exact prefix snapshot (p̂ and nominal one-sided 99% lower bound) is printed before stopping; checkpoints are evaluated in order when a batch crosses several.
- **Merged lines** — When a probe checkpoint is silent at an event where the global grid also hits a checkpoint, the global judgment line prints normally; when the probe checkpoint stops, that sticky line serves as the merged line.
- **Stop priority** — Probe stops end the run; in the same event a global stop wins.
- **Sticky lines and denominators** — Sticky lines show affected/global leader, p̂ and one-sided 99% lower bound as pairs (nominal), and the two scenario tables use affected deals as their denominators when the report scope is `probe` (小局分析 and global metrics stay full-sample); the core row matches the probe deal counts exactly.
- **At max-deals** — At `--max-deals` the global checkpoint `T` is evaluated; if the global test stops the run the report scope is `global`.
- **Extra probe phase** — Otherwise the full-scene statistics freeze at `max-deals` (outcome, history, scenario aggregates and report numbers no longer change); if the probe has not stopped (not significant and below its cap), the run continues dealing for probe-only checks, printing one sticky line at every probe checkpoint (including non-significant ones), up to another `--max-deals` deals (total `2 × max-deals`).
- **Extra cap** — Reaching that limit stops with `probe-extra-cap` (scope `probe`, verdict suffix `（达到额外发牌上限，受影响上限未到）`); the header shows the actual total deals and notes `全场景冻结于 max-deals 副`, and the full-scene block notes `全场景统计冻结于 max-deals 副`.
- **Report layout** — The report puts the main conclusion first with its scope (`主结论（报告口径：probe·受影响发牌）` or `主结论（报告口径：全场景）`) using that scope's numbers (probe uses the affected prefix snapshot, its own `looks` and `probeZc`; global uses the global outcome and plan `looks`/`zc`), followed by a separate `全场景数据（全样本，仅供参考）:` block and then the `probe 统计（判据：受影响发牌）:` details (hits, changed decisions, affected deals, A/B/draw, diagnostic triples, short-circuit).
- **JSON export** — The exported JSON stores the scenario aggregates and `probeScenarios`; the internal per-deal win-rate buckets used for 小局分析 significance are not exported (they exist only in worker replies).

- **Pre-min** — **`--until-significant`**: no judgment before `--min-deals` (step-grid lines before it are reference lines).
- **At M** — At `--min-deals` (M) the run stops immediately as inconclusive (`无法分辨`) if B leads, the deal outcome is a tie, probe has no affected deal (`A_pre = 0`), or the primary grid is emptied by `--max-deals`.
- **Deriving d** — Otherwise `d` is computed at M from the current win rate at the fixed boundary `zc` (`requiredAtRate`, binary search): global `d` is rounded up to 1000, affected `d` to 10 with a floor of 100.
- **16-point grid** — Each clock builds the scale-free 16-point ratio grid 0.5d, 0.6d, …, 2.0d (integer `q = d/10`, points `5q..20q`): points below the min boundary (M / `A_pre`) are dropped and the boundary itself is added as the first checkpoint if any were dropped; points above the max bound (`--max-deals` / `maxAffected = floor(max-deals × r)`, `r = A_pre / min-deals`) are dropped and the bound is added as the last checkpoint if survivors exist (all dropped → empty grid).
- **Judgement** — Each grid is judged independently at its checkpoints with the same unchanged core criterion; checkpoints ≤ 16, so the fixed `zc` is conservative.
- **Primary grid** — The grid whose endpoint (converted to total deals: affected endpoint / r, rounded up) is smaller is primary (ties → affected); the run stops at the primary endpoint as inconclusive, while the incidental grid can still stop the run early when it triggers significance/harm, and global wins when both trigger in the same event.
- **Extra phase** — If `--max-deals` is reached while the primary grid is the affected grid and its endpoint is not reached, full-scene statistics freeze there and dealing continues for affected checkpoints only, capped at `2 × max-deals` (otherwise inconclusive).
- **Progress target** — Progress target: starts at `--min-deals`, at M moves to the primary grid's `zc`-required deals (converted to total, rounded up to 100, clamped to `[min-deals, primary endpoint]`), then to the primary endpoint; in the extra phase the denominator stays `--max-deals` (percentages may exceed 100%). Without `--until-significant` the target simply moves from `min-deals` to `max-deals` (no dynamic re-estimation).
- **Compatibility** — `--until-significant` composes with `--probe-module`; its default `--max-deals` is 800000, it must exceed `--min-deals`, and the min/max multiple-of-`--step-deals` requirement is relaxed (it still applies without `--until-significant`). `--min-effect` is removed.
- **Meta** — `meta.significance` in until mode records `mode: "until-significant-grid"`, `zc`, `canonicalGrid`, `global` / `probe` grid plans (`d`/`checkpoints`/`endpoint`/`maxDeals` or `aPre`/`rate`/`maxAffected`/`dAff`/`primary`), `primaryGrid`, `stopReason` and `history`; `outcome.stopReason` uses `significant` / `harmful` / `inconclusive-b-leads` / `inconclusive-tie` / `inconclusive-no-affected` / `inconclusive-grid-empty` / `inconclusive-endpoint` / `inconclusive-extra-cap` / `sigint`.

- **Attacker-side abort** — Aborted hands are **settled, not voided** (this applies to the general arena too): if the aborting player is on the attacker side, the hand settles at the points already won on completed tricks (no bottom).
- **Defender-side abort** — If on the defender side, the attackers are assumed to win the current and all remaining tricks — current-trick points + all four hands' points + bottom points × the best kou multiplier.
- **Kou multiplier** — The last trick cannot abort, so the current trick is never the last; the kou multiplier is taken from each attacker's remaining hand **separately** (the two hands are not merged, and their sizes may differ because the abort can happen mid-trick), with the higher multiplier winning. Equal multipliers add the same score, so no tie-break is needed.
- **Report** — The report exposes `settledHands` by cause and per-strategy `abortCaused`.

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

- **Progress target (non-until)** — Without `--until-significant` the progress target starts at `--min-deals` and moves to `--max-deals` once the minimum sample is reached (no dynamic re-estimation; probe mode no longer projects the affected subset back to total deals).
- **Probe meta** — In probe mode, `meta.probeBudget` records `s` / `aPre` / `fixedBudget` / `singleBoundaryCheck` / `inert` / `stepAffected` / `maxAffected` / `skipped` / `looks` / `checkpoints` / `zc`, and `meta.probeSignificance` records the affected-grid `looks` / `zc` / `checkpoints` / `testedLooks`; `meta.actualDeals` and `meta.globalFrozenAt` record the actual total deals and the freeze point.
- **Outcome fields** — `outcome.reportScope` is `probe` or `global`, `outcome.stopTrigger` distinguishes `global-positive` / `global-harmful` / `probe-positive` / `probe-harmful` / `probe-affected-cap` / `probe-inert` / `probe-extra-cap` / `deals-cap`, `outcome.pts` gives the score-difference test, `outcome.subScenarioBSignificant` lists B-significant sub-scenarios, and `outcome.adoptable` requires a positive dual-metric core conclusion with no B-significant sub-scenario.
- **Until meta and merging** — `--until-significant` records its grid plan in `meta.significance` (see above) and `outcome.stopReason`; K-only merging of two runs does not apply to until runs. If the budget is uncertain, raise `--max-deals` up front; post-hoc merging of two non-adaptive runs is an ad-hoc conditional analysis (K-only boundary, labelled nominal with the actual FPR), not a CLI feature.
- **Interrupt and cleanup** — Ctrl+C writes the partial report plus a `"partial": true` JSON before exiting. The old `arena:solo` / `arena:nt` commands have been removed.

### Hand recording dataset

`npm run record` writes a self-contained dataset of individual hands (发牌 → 亮主 → 扣底 → 25 tricks → settlement) for later analysis: sharded little-endian binary `.bin` + `.idx` files and an atomically written `manifest.json`. A/B are the two teams (A = P0/P2, B = P1/P3); both default to `ai`. `random` (default) covers 13 levels × 4 declarers in shuffled 52-hand blocks; `rules` plays an endless 2..A cycle with no must-play hands. Output defaults to `packages/arena/results/recordings/<runId>` (gitignored) and never overwrites an existing directory. Ctrl+C finishes the current hand, flushes, writes the shard footer, then exits.

```bash
npm run record -- --hands 1000000 --workers 8
npx tsx packages/arena/scripts/record-inspect.ts <runDir> --hand 0
```

Format, guarantees and reader API: [`packages/arena/src/record-format.md`](packages/arena/src/record-format.md).

## 策略竞技场（中文）

让两套 AI 策略在完整对局（2→A）中镜像对决，以 99% 置信度判定一方胜率是否显著优于另一方。综合竞技场采用**名义双侧 99% Wilson 检验**（非序贯）。

- **镜像对决（对决）**：每对决 = 两场对局——策略 A 坐 0/2 号位一场、策略 B 坐 0/2 号位一场；两场共享同一发牌序列（第 i 小局同副牌），P0 两场拿到相同的 25 张——不同策略仍会产生不同的主花色、升级节奏与结果。
- **必打 K/A**：K 和 A 必须**当庄打赢**才能越过——闲家在 K 上台只能停在 K；庄家在 A 打赢即胜出。上台判定与升级统一用含抠底的闲家最终分。
- **显著性判定**：p̂ = (胜 + 0.5×平)/n，99% Wilson 区间下界 > 0.5 即显著。最小样本（2×pairs）后每 `stepMatches` 场检查一次，显著立即停止；「平」只出现在**镜像对决**层面：一对的两条腿各赢一场（1-1）时两边各记一胜一负，折合每场 0.5 胜。单场必有胜负——200 小局封顶的平局分支从未触发（实测 300 对决 / 600 场，`drawn` 恒为 0，其中 132 对 1-1）。
- **动态进度基准**：最小样本前进度分母固定为 2×pairs；之后未显著时按当前胜率推算显著所需总场数（向上取整到 stepMatches 的倍数），基准变化时说明原因。
- **进度与检查点**：每 100 场一行进度（含 ETA）；每 `stepMatches` 场输出显著性并写 `results/checkpoint.json`；Ctrl+C 保存部分结果后优雅退出。不支持恢复，每次从 0 开始。
- **升级记录**：`--detail-pair N` 并排输出该对决镜像两场的逐手升级记录（同一副牌），含庄家方、双方等级、闲家得分与升级结果。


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

### Deal（发牌）竞技场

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

- **发牌级计数** — 每副牌把该场景内合格三元组的符号计数：A 多则这副算 A 胜，B 多算 B 胜，相等算平；净升级的显著性以**发牌**为单位（平局折 0.5）。分差先按副求合格三元组均值，再跨副做配对。
- **镜像对数** — 每个配置庄位每等级贡献 1 对镜像（3 小局）：默认固定 P0、6 档时一副牌 6 对（18 小局）；`--declarer-seats all` 时一副牌 24 对（72 小局）。
- **四庄位轮转** — 四庄位轮转下 **13–11 是 A 胜，不是平；12–12 才是平**（默认 6 对的对应值是 4–2 胜、3–3 平）。
- **默认固定 P0** — 默认固定 P0 是因为四个庄位的镜像差基本不相关，而发牌级多数决在等手数下约只需 1/5 的手数就能达到同样精度；`all` 保留作位置差诊断。

- **边界** — 结论与早停用**单侧**序贯边界 `zc`（每方向 99%，A/B 对称）。非 until 下 `zc` 由 `--min-deals` / `--step-deals` / `--max-deals` 隐含的停点数量校准；`--until-significant` 下为固定边界 3.02（标准 16 点网格校准值 2.8734，按数据依赖 M→d 规则的 H0 蒙特卡洛校准到单侧误报率约 1%）。
- **停止判据** — 正向停止要求**净升级 A 显著（序贯 `zc`）且得分差 A 正向显著（单侧名义 99%，z=2.3263）**；任一指标 B 显著（净升级 `zc` 或得分差单侧名义 99%）早停报有害。
- **名义展示值** — 打印的单侧 99% 下界与两张场景表的显著性列均为**名义单侧 99%**（场景表未做多重校正；小局分析仍为名义双侧 99%）。
- **报告三张表** — 报告分三张表：**净升级**列 A胜/B胜/平局比例（括号内整数分子/分母）与名义单侧 99% 发牌级显著性（A 绿、B 红、否则「不显著」），首行是「总体（核心）」；**得分差**列配对均值与 `（分子/分母）`（分子 1 位小数，分母 = 参与该场景的发牌数）及名义单侧 99% 显著性；**小局分析**由原 80 分 A/B 表更名而来，去掉平局率列，只有胜率类行（胜率、台上/台下/等级胜率）带名义双侧 99% 显著性，其余行显示「—」。
- **子场景** — 子场景 B 显著不影响早停，但结论中会列出存在 B 显著的子场景（采纳要求不能有 B 显著子场景；80 分小局分析不计入）。
- **进度与检查行** — 进度行每 100 副刷新一次，只显示发牌数；有中止时追加「（已中止 x 小局）」，不再显示三元组；非 until 下显著性行每 `--step-deals` 副输出一次（默认 1000），until 下 `--step-deals` 决定 min-deals 前参考行与 M 后 step 格点 sticky 行的节奏，进度目标更新时也输出一条 sticky 行（目标调整说明附在 sticky 行尾部，不再单独打印网格计划或目标调整行）。非 until 且启用 probe 时，`--min-deals` 之前不做显著性判定：min-deals 前的 step 格点行只是参考行（`参考（未判定）`），不判定也不停止。
- **min-deals 处估算 probe 网格** — 到达 `--min-deals` 边界时按实际受影响密度运行时估算受影响网格：记 `m = min-deals / step-deals`、`T = max-deals / step-deals`、`A_pre` 为前 `min-deals` 副（含边界）的累计受影响发牌数，`s = round(A_pre / m)`。
- **probe 无改牌** — `s = 0` 立即以 `probe-inert` 停止（报告口径 `probe`，结论 `s=0：前 min-deals 副无/几乎无实际改牌，提前停止`，不判定显著）。
- **固定预算** — 固定预算（`--min-deals == --max-deals`，`m = T`）对边界实际前缀 `A_pre` 做单次检查（`K=1`，`zc = calibrateZ([A_pre], 0.01)`），不续跑。
- **probe 检查点** — 其余情形：`s ≥ 50` 时 `stepAffected = s`、`maxAffected = T·s`，检查点为 `{m·s, (m+1)·s, …, T·s}`（`K_probe = K_global`）；`1 ≤ s < 50` 时 `stepAffected = 50`、`maxAffected = ceil(T·s/50)·50`，跳过已越过的 `floor(A_pre/50)` 个格点，剩余检查点 `{(skipped+1)·50, …, maxAffected}` 校准 `probeZc`（looks 少于 `K_global`；若一个不剩则退化为边界单次检查 `K=1`）。
- **近似 FPR** — 由于 probe 网格在 min-deals 处而非开跑前确定，`s < 50` 按实际剩余 looks 校准 zc，FPR 是近似值而非严格事先承诺。
- **独立校准** — 全场景 `zc` 仍由 `stoppingPlan(dealCheckpoints(min, step, max), …)` 计算；probe `zc` 在 min-deals 处按自己的检查点单独校准。
- **前缀判定** — 只判定恰好落在检查点上的受影响前缀；零散余数只有在某个计划前缀满足停止判据时加入复判（仍满足才停）。
- **min-deals 后的两套网格** — min-deals 之后两套网格独立：全场景只在总副数 step 格点判定；probe 每跨过一个受影响检查点即判定（批边界从 `ProbeDealRecord` 重放到精确前缀），未触发停止的检查点不输出，触发停止（正向/有害或达到受影响上限）时先输出一行带 CI 的进度条（probe 侧用该前缀精确快照：p̂ 与名义单侧 99% 下界）再停止；同一批跨过多个检查点时按顺序判定。
- **合并行** — 同一评估事件 probe 检查点静默时照常输出全局判定行，probe 检查点停止时该行与全局判定合并为一行。
- **停止优先级** — probe 触发停止即结束；同一事件全局停止优先。
- **sticky 行与分母** — sticky 行成对展示「改牌/全局」的 leader、p̂ 与单侧 99% 下界（名义），报告口径为 `probe` 时两张场景表用受影响发牌作分母（小局分析与全局指标仍为全样本），核心行与 probe 计数一致。
- **到 max-deals** — 到 `--max-deals` 时判定最后一个全局检查点 `T`；全局触发显著停止则报告口径为 `global`。
- **额外 probe 阶段** — 否则全场景统计在 `max-deals` 处冻结（outcome、history、场景聚合与报告数字不再变化）；probe 尚未停止（未显著且未达上限）时继续发牌只做 probe 检查，此后每个 probe 格点都输出带 CI 的进度条（含非显著），最多再发 `--max-deals` 副（总计 `2 × max-deals`）。
- **额外上限** — 到上限仍未完成以 `probe-extra-cap` 停止（口径 `probe`，结论后缀 `（达到额外发牌上限，受影响上限未到）`）；报告头部显示实际总发牌并注明 `全场景冻结于 max-deals 副`，全场景块注明 `全场景统计冻结于 max-deals 副`。
- **报告排版** — 报告把主结论放在最前并标明口径（`主结论（报告口径：probe·受影响发牌）` 或 `主结论（报告口径：全场景）`），使用对应口径数字（probe 用受影响前缀快照与自己的 `looks`/`probeZc`；全场景用全局 outcome 与计划 `looks`/`zc`），随后是独立的 `全场景数据（全样本，仅供参考）:` 块，再后面是 `probe 统计（判据：受影响发牌）:` 明细（命中、实际改牌、受影响发牌、A/B/平、诊断三元组、短路）。
- **JSON 导出** — 导出的 JSON 含场景聚合与 `probeScenarios`；小局分析显著性用的逐副胜率桶不写入最终文件（只存在于子进程回传中）。

- **min-deals 之前** — **`--until-significant`**：`--min-deals` 之前不判定（其前的 step 格点行只是参考行）。
- **到达 M** — 到达 `--min-deals`（M）时若 B 领先、平局、probe 无受影响发牌（`A_pre = 0`）或主网格被 `--max-deals` 裁空，立即停「无法分辨」。
- **推算 d** — 否则在 M 处按当前胜率用固定边界 `zc`（`requiredAtRate` 二分）推算 `d`：全局 `d` 向上取整到 1000，受影响 `d` 向上取整到 10 且下限 100。
- **16 点网格** — 两个时钟各自构造尺度无关的 16 点比例网格 0.5d, 0.6d, …, 2.0d（整数 `q = d/10`，格点 `5q..20q`）：小于 min 边界（M / `A_pre`）的格点丢弃，只要有被丢的就把边界本身补为首个检查点；大于 max 上限（`--max-deals` / `maxAffected = floor(max-deals × r)`，`r = A_pre / min-deals`）的格点丢弃，仍有幸存点时把上限补为最后一个检查点（全部被丢则网格为空）。
- **判定** — 两个网格各自在检查点按不变的核心判据判定（净升级 `zc` 显著且得分差单侧名义 99% 显著为正向；任一指标 B 显著为有害）；检查点 ≤16 个，固定 `zc` 偏保守。
- **主网格** — 计划终点（受影响终点换算总副数 = 终点 / r 向上取整）较小者为主网格（相等时受影响为主）；到主网格终点仍未显著即停「无法分辨」，顺便检验的网格触发显著/有害同样早停，同一事件全局优先。
- **追加阶段** — 到达 `--max-deals` 时若主网格为受影响且未到终点，全场景统计在此冻结并只继续判定受影响检查点，最多追加到 `2×max-deals`（否则「无法分辨」）。
- **进度目标** — 进度目标：初始 `--min-deals`，M 处调整为按主网格 `zc` 推算所需（换算总副数，向上取 100，钳在 `[min-deals, 主终点]`），到达后调整为终点；追加阶段基准保持 `--max-deals`（百分比可 >100%）。非 until 的进度目标只是从 `min-deals` 到 `max-deals`（不再动态重估）。
- **兼容性** — `--until-significant` 可与 `--probe-module` 同用；其默认 `--max-deals` 为 800000，必须大于 `--min-deals`，并放宽 min/max 必须是 `--step-deals` 整数倍的校验（非 until 仍要求）。`--min-effect` 已删除。
- **元数据** — until 模式的 `meta.significance` 记录 `mode: "until-significant-grid"`、`zc`、`canonicalGrid`、`global` / `probe` 网格计划（`d`/`checkpoints`/`endpoint`/`maxDeals` 或 `aPre`/`rate`/`maxAffected`/`dAff`/`primary`）、`primaryGrid`、`stopReason` 与 `history`；`outcome.stopReason` 取 `significant` / `harmful` / `inconclusive-b-leads` / `inconclusive-tie` / `inconclusive-no-affected` / `inconclusive-grid-empty` / `inconclusive-endpoint` / `inconclusive-extra-cap` / `sigint`。

- **闲家方中止** — 中止小局**结算而非作废**（整体竞技场同样适用）：中止玩家在闲家方 → 按已完成墩的当前分结算（不加底牌）；
- **庄家方中止** — 在庄家方 → 假设闲家赢下当前墩和所有剩余墩，结算分 = 当前墩已出牌分 + 四家剩余手牌分 + 底牌分 × 最佳抠底倍率。
- **抠底倍率** — **最后一墩不会中止**，所以当前墩一定不是最后一墩；抠底倍率只从两名闲家**各自**的未出手牌里取（不合并，且中止发生在墩进行中、两人手牌数可能不等），取较高倍率；倍率相同则加分相同，无需再按牌型/花色打破平局。
- **报告** — 报告披露 `settledHands`（庄因/闲因）与每方 `abortCaused`。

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

- **进度目标（非 until）** — 非 until 的进度目标初始为 `--min-deals`，到达最小样本且未停后改为 `--max-deals`（不再动态重估；probe 模式也不再按受影响率换算目标）。
- **probe 元数据** — probe JSON 的 `meta.probeBudget` 记录 `s` / `aPre` / `fixedBudget` / `singleBoundaryCheck` / `inert` / `stepAffected` / `maxAffected` / `skipped` / `looks` / `checkpoints` / `zc`，`meta.probeSignificance` 记录受影响网格的 `looks` / `zc` / `checkpoints` / `testedLooks`；`meta.actualDeals` 与 `meta.globalFrozenAt` 记录实际总发牌与冻结点。
- **outcome 字段** — `outcome.reportScope`（`probe`/`global`）、`outcome.stopTrigger`（含 `probe-inert` / `probe-extra-cap`）、`outcome.pts`、`outcome.subScenarioBSignificant` 与 `outcome.adoptable` 标明报告口径、停止源、得分差检验、B 显著子场景和是否满足采纳要求。
- **until 元数据与合并** — `--until-significant` 在 `meta.significance` 记录网格计划（见上），`outcome.stopReason` 记录停止原因；until run 不适用 K-only 合并。预算不确定就把 `--max-deals` 开大；两次非自适应运行的事后合并是临时条件分析（K-only 边界，标 nominal 并写实际 FPR），不提供 CLI。
- **中断与清理** — Ctrl+C 写出部分报告与 `"partial": true` 的 JSON 后退出。旧的 `arena:solo` / `arena:nt` 已移除。

### 牌局录制数据集（record）

`npm run record` 生成自包含的小局数据集（发牌 → 亮主 → 扣底 → 25 墩 → 结算）供后续分析：小端二进制 `.bin` + `.idx` 分片与原子写的 `manifest.json`。A/B 是两队（A = P0/P2，B = P1/P3），默认都用 `ai-latest`。`random`（默认）以打乱的 52 手块覆盖 13 个等级 × 4 个庄位；`rules` 是无必打、2..A 循环的模式。输出默认在 `packages/arena/results/recordings/<runId>`（gitignored），已存在的目录不覆盖。Ctrl+C 会打完当前手、flush、写分片 footer 后退出。

```bash
npm run record -- --hands 1000000 --workers 8
npx tsx packages/arena/scripts/record-inspect.ts <runDir> --hand 0
```

格式、保证与 reader API 见 [`packages/arena/src/record-format.md`](packages/arena/src/record-format.md)。
