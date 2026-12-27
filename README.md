# 双升 (Shēng Jí) · Tractor Card Game

<p align="center">
  <strong>English</strong> | <a href="#中文">中文</a>
</p>

A full-stack implementation of the Chinese trick-taking card game **双升 (Shēng Jí / Tractor)**.

- **Strict, mainstream-compliant rules** — a deterministic, zero-dependency engine implements the full game flow (dealing, bidding/reveal, bottom exchange, single/pair/tractor/throw patterns, scoring, bottom multiplier, level advancement with 必打 K/A) with strict lead, follow and throw validation and abort settlement.
- **Complete GUI** — a React + Vite + Zustand web client covering the full flow (reveal, bottom exchange, 25 tricks, settlement): play the south seat against three AIs or watch a 4-AI match, with AI move reasons, last-trick review and hints in debug mode.
- **Continuously improving AI** — rule-based decisions for reveal, bottom exchange, leading and follow play in all four seats; every change is measured against frozen baselines in the arena, and the Elo table tracks its progress.
- **Precisely measured strategy arena** — mirrored general arena (nominal two-sided 99% Wilson test) and per-deal arena (sequential one-sided 99% boundary), affected-deal probing, a self-contained hand-recording dataset and Elo ratings.
- **Reproducible and verified** — deterministic seeds reproduce deals and results in the engine, CLI, client and arena; typecheck, the five-package test suite and the pre-push gate (plus GUI smoke and layout-regression scripts) guard every commit.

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

- **Engine** ([`packages/engine`](packages/engine/)) — Core game logic: card types, pattern classification, trick comparison, validation, dealing, bottom exchange, level advancement, and the game state machine. The engine is self-contained and never depends on `@poker/ai`.
- **AI** ([`packages/ai`](packages/ai/)) — The live `ai-latest` strategy plus frozen historical baselines behind one facade; arena, CLI and client import AI only through `@poker/ai`.
- **CLI** ([`packages/cli`](packages/cli/)) — Terminal-based interactive play with full-color card display.
- **Client** ([`packages/client`](packages/client/)) — React + Vite web frontend with Zustand state management (playable: south-seat human vs 3 AIs, or 4-AI spectator).
- **Arena** ([`packages/arena`](packages/arena/)) — Headless strategy tournament and measurement tooling.

## Strategy Arena

`packages/arena` measures how much one AI strategy outperforms another: the general arena plays mirrored matches (2→A, with 必打 K/A) with a nominal two-sided 99% Wilson test, and the per-deal arena replays the same deal across three legs with 99%-confidence sequential significance testing. It also produces a self-contained hand-recording dataset for offline analysis and supplies the Elo measurements below.

Full options, statistical definitions and the recording dataset are documented in [`packages/arena/README.md`](packages/arena/README.md); the strategy itself is described in [`packages/ai/src/ai-latest/STRATEGY.md`](packages/ai/src/ai-latest/STRATEGY.md) (Chinese).

## Strategy Elo Ratings

Two scales, one per bottom-card convention (computed by `packages/arena/scripts/elo-calc.ts`; the anchor score is set by `ANCHOR_ELO` in that script).

### Current scale

Measured after the 2026-09-16 fix; the declarer now chooses the 8 bottom discards from all 33 cards (hand + bottom). Anchor: `ai-0929` = 1263.8 (table values are rounded to integers). Bold rows are currently selectable in the arena; the others are archived strategies kept for reference.

| Strategy | Elo |
|---|---|
| **`ai-latest`** | 待重测 |
| **`ai-1226`** | 1523 |
| **`ai-1220`** | 1483 |
| **`ai-1219`** | 1422 |
| `ai-1128` | 1396 |
| **`ai-1122`** | 1374 |
| `ai-1115` | 1363 |
| `ai-1108` | 1332 |
| `ai-1106` | 1304 |
| `ai-1031` | 1299 |
| `ai-1024` | 1290 |
| `ai-1018` | 1281 |
| `ai-1005` | 1271 |
| `ai-1002` | 1267 |
| **`ai-0929`** | 1264 |
| `ai-0927` | 1252 |
| `ai-0907` | 1233 |
| `ai-0816` | 1145 |
| `ai-0809` | 1123 |
| `ai-0808` | 1102 |
| `ai-0802` | 1083 |

> **Note (2026-10-06):** `elo-calc.ts` no longer records the match count or weights by it.

### Legacy scale (bottom-card bug)

⚠️ every value below was measured while the AI declarer still chose its 8 discards from the **25 dealt cards**, before picking up the bottom. Those decisions were made on a strictly smaller option set, so these numbers are **not comparable** with the current scale. The row named `ai-0802` is in fact `ai-0802-flawed`: the same code under the old convention, which the whole table was anchored to (= 1000).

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

```bash
npm install    # installs all workspaces and configures core.hooksPath=.githooks via prepare
```

### CLI

```bash
npm start -w packages/cli            # or: npx tsx packages/cli/src/index.ts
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

### Tests and checks

```bash
npm run typecheck                    # engine → ai → arena → cli → client → skills
npm run test:all                     # engine → ai → arena → cli → client
npm run build                        # engine (tsc) + client (tsc && vite build)
npm run test -w packages/arena       # single-package tests (names: engine / ai / arena / cli / client)
```

### Git hooks (pre-push)

`.githooks/pre-push` runs the gate before anything leaves your machine: the working-tree `npm run typecheck`, then `npm run test:all`, then the commit-series conformance check over the range being pushed. It installs itself — `npm install` runs `prepare`, which points `core.hooksPath` at `.githooks`. Bypass with `git push --no-verify`.

### Arena and recording

```bash
npm run arena -- --pairs 5000 --seed 42 --strategy-b ai-1226
npm run arena:deal -- --min-deals 3000 --seed 42
npm run record -- --hands 1000000 --workers 8
```

See [`packages/arena/README.md`](packages/arena/README.md) for flags and statistical definitions, and [`packages/arena/src/record-format.md`](packages/arena/src/record-format.md) for the recording format.

## Tech Stack

| Layer | Technology |
|---|---|
| Language | TypeScript 5.7 |
| Runtime | Node.js 17.5.0 (tested) |
| Engine | Pure logic, zero dependencies |
| CLI | tsx (TypeScript execute) |
| Client | React 18 + Vite + Zustand |
| Testing | Vitest 2.x |

## License

MIT — see [LICENSE](LICENSE).

## AI-Generated Code Notice

> **This codebase is entirely generated by AI (main contributors: DeepSeek with Claude Code) and reviewed by a human.** All logic, tests, and documentation are produced through iterative AI-assisted development with manual verification. Every commit has been inspected for correctness before merging.
>
> See [TOKENS.md](TOKENS.md) for cumulative token consumption.

---

<a id="中文"></a>

**双升（拖拉机）**纸牌游戏的完整实现。

- **严格化且符合主流的规则**——确定性、零依赖引擎覆盖完整对局流程（发牌、叫主与亮主、换底、单张/对子/拖拉机/甩牌、计分、扣底倍率、含必打 K/A 的升级），对领出、跟牌与甩牌做严格合法性校验并支持中止结算。
- **完善的图形界面**——React + Vite + Zustand 网页客户端覆盖完整流程（亮主、扣底、25 墩、结算）：南座人类对战 3 个 AI，或 4 AI 观战；调试模式提供 AI 出牌理由、回看与提示。
- **持续提升的 AI 策略**——规则驱动，覆盖亮主、扣底、领出与四家跟牌；每次改动都在竞技场中对照冻结基线测量，Elo 表记录其进步。
- **精确测量的策略竞技场**——综合竞技场（名义双侧 99% Wilson 检验）与按发牌竞技场（序贯单侧 99% 边界），支持受影响发牌 probe、自包含牌局录制数据集与 Elo 评分。
- **可复现且可验证**——固定种子在引擎、CLI、客户端与竞技场中复现发牌与结果；typecheck、五包测试套件与 pre-push 门禁（另有 GUI 冒烟与布局回归脚本）把关每次提交。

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

- **[`packages/engine`](packages/engine/)** — 核心引擎：牌型分类、比较、验牌、发牌、扣底、升级与游戏状态机。引擎自包含，**不得反向依赖 `@poker/ai`**。
- **[`packages/ai`](packages/ai/)** — 现行 `ai-latest` 策略与冻结的历史基线，统一 facade；arena、CLI 与 client 只通过 `@poker/ai` 导入 AI。
- **[`packages/cli`](packages/cli/)** — 终端交互版，支持全色彩牌面显示。
- **[`packages/client`](packages/client/)** — React + Vite 网页前端（Zustand 状态管理；可玩：南座人类 vs 3 AI，或 4 AI 观战）。
- **[`packages/arena`](packages/arena/)** — 无头策略竞技场与测量工具。

## 策略竞技场

`packages/arena` 用于度量一套 AI 策略比另一套强多少：综合竞技场以镜像对决（2→A，含必打 K/A）比较整套策略，采用名义双侧 99% Wilson 检验；按发牌竞技场对同一副牌打三条腿，采用 99% 置信度序贯显著性判定。它还生成自包含的牌局录制数据集供离线分析，并为下方 Elo 评分提供实测数据。

完整参数、统计口径与录制数据集见 [`packages/arena/README.md`](packages/arena/README.md)；策略本身见 [`packages/ai/src/ai-latest/STRATEGY.md`](packages/ai/src/ai-latest/STRATEGY.md)。

策略 Elo 评分表仅英文部分维护，见 [Strategy Elo Ratings](#strategy-elo-ratings)。

## 快速开始

### 环境要求

- **Node.js** 17.5.0（本仓库实测环境；更高版本未验证）
- **npm** 8.4.1（本仓库实测环境）

> Vite 5 名义上要求 Node 18+；本仓库在 17.5.0 上实测可用。

```bash
npm install    # 安装全部 workspace，并通过 prepare 配置 core.hooksPath=.githooks
```

### 命令行（CLI）

```bash
npm start -w packages/cli            # 或：npx tsx packages/cli/src/index.ts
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

### 测试与检查

```bash
npm run typecheck                    # engine → ai → arena → cli → client → skills
npm run test:all                     # engine → ai → arena → cli → client
npm run build                        # engine（tsc）+ client（tsc && vite build）
npm run test -w packages/arena       # 单包测试（包名可选：engine / ai / arena / cli / client）
```

### Git 钩子（pre-push）

`.githooks/pre-push` 在代码离开本机前把关：先跑**工作区**的 `npm run typecheck`，再跑 `npm run test:all`，最后对本次推送范围跑一遍提交规范检查。钩子会自己装配——`npm install` 触发的 `prepare` 会把 `core.hooksPath` 指到 `.githooks`。需要绕过时用 `git push --no-verify`。

### 竞技场与录制

```bash
npm run arena -- --pairs 5000 --seed 42 --strategy-b ai-1226
npm run arena:deal -- --min-deals 3000 --seed 42
npm run record -- --hands 1000000 --workers 8
```

参数与统计口径见 [`packages/arena/README.md`](packages/arena/README.md)，录制格式见 [`packages/arena/src/record-format.md`](packages/arena/src/record-format.md)。

## 技术栈

| 层 | 技术 |
|---|---|
| 语言 | TypeScript 5.7 |
| 运行时 | Node.js 17.5.0（实测） |
| 引擎 | 纯逻辑，零依赖 |
| CLI | tsx（TypeScript 执行） |
| 客户端 | React 18 + Vite + Zustand |
| 测试 | Vitest 2.x |

## 开源协议

MIT — 详见 [LICENSE](LICENSE)。

## 关于 AI 生成

> **本项目所有代码均由 AI（主要贡献者：DeepSeek with Claude Code）生成，经人工逐项审核后提交。** 所有逻辑、测试和文档均为 AI 辅助迭代开发的产物，提交前均已通过人工验证。
>
> Token 消耗详见 [TOKENS.md](TOKENS.md)。
