# Changelog

## 2027-01-01 20:27

### ai-1226 竞技场适配器补传亮主上下文

**问题**：`packages/arena/src/strategies.ts` 的 `ai1226Strategy.tryReveal` 未转发第 6 个参数 `context`，而 ai-1226 快照含非首局亮主策略（`chooseNonFirstReveal`），仅在 `context?.isFirstHand === false` 时生效；缺省退回 5 参旧亮主逻辑（能亮就亮、对王早亮无主）。用 `--strategy-b ai-1226` 的竞技场对比因此与旧亮主逻辑比较（同种子回放 582/1000 三元组三腿主牌不一致），出现与出牌改动无关的无主子场景负收益。

**修复**：`ai1226Strategy.tryReveal` 转发 `ctx`，与 `engineStrategy` 一致；更早的基线（ai-1220 及以前）快照只有 5 参、行为不变。新增回归测试钉住 ai-1226 非首局亮主与 ai-latest 一致。

**新增 1 项测试**（historical-strategies.test.ts：新增 1 项），引擎 291 项 + ai 1492 项 + arena 397 项 + CLI 87 项 + client 274 项 = 2541 项通过。

- **影响文件**：`packages/arena/src/strategies.ts`、`packages/arena/src/__tests__/historical-strategies.test.ts`

## 2027-01-01 15:34

### 通用 10 非直接断门 J 以上单张改为非分优先

**问题**：领出通用 10 档（直接断门单张 / J 以上单张）对非直接断门的 J 以上候选只按点数取最大，会优先出分牌 K 而不是非分牌 Q/J。

**修复**：`tryTier10BigSingle` 直接断门候选排序不变（仍优先且不避分）；非直接断门的 J 以上候选改为非分牌（J/Q）优先于分牌（K），同类取最大、再按花色顺序。通用 11 不改。同步更新 STRATEGY.md 与策略指纹，README 现行刻度（`ai-latest` 待重测）。

**验证（发牌竞技场全场景，until-significant）**：A=本提交 ai-latest，B=改动前 ai-latest；seed `0x0000202701010051`，等级 2/5/9/10/Q（数值 2,5,9,10,12）、固定 P0，`--min-deals 10000 --max-deals 800000`；等级 K/A 该档候选不含 K（分别为级牌或副牌顶张被排除），选牌与改动前一致、行为无变化；实际 44200 副，全局正向停止（`adoptable=true`，无 B 显著子场景）：

- 发牌 A/B/平 = 6338/5687/32175，p̂=0.5074，单侧 99% 下界（名义）0.5018；序贯判定显著（zc=3.02，K=16，decisionLower=0.5002）。
- 发牌得分差均值 +0.157 分/副（单侧名义 99% 下界 +0.113，显著）。
- 有主发牌 pA=0.5032、得分差 +0.067；无主 pA=0.5148、得分差 +0.679。

**新增 2 项测试、修改 5 项测试**（generic-lead.test.ts：新增 2 项、修改 1 项；ai-leading.test.ts：修改 1 项；strategy-fingerprint.test.ts：修改 3 项），引擎 291 项 + ai 1492 项 + arena 396 项 + CLI 87 项 + client 274 项 = 2540 项通过。

- **影响文件**：`packages/ai/src/ai-latest/generic-lead.ts`、`packages/ai/src/ai-latest/STRATEGY.md`、`packages/ai/src/__tests__/generic-lead.test.ts`、`packages/ai/src/__tests__/ai-leading.test.ts`、`packages/arena/src/__tests__/strategy-fingerprint.test.ts`

## 2027-01-01 12:25

### 大王角标 JOKER 缩小字号不超出牌面

**问题**：大王左上/右下角标文字为 `JOKER`，50px 小牌面（桌面出牌）下 12px 字号宽 45px，自 `left: 6px` 起算超出牌面右缘约 3px。

**修复**：`CardFace` 对大王（`rank === 16`）加 `big-joker` class，`CardFace.css` 把 `.card.big-joker .card-rank` 字号缩为 `0.85em`（小/中/大牌面 10.2 / 11.9 / 15.3px），浏览器实测小牌面 JOKER 宽 38.3px、距牌面右缘留 3.7px，中牌面宽 44.6px、留 17.4px；小王 `joker` 与其余牌面字号不变；布局回归横版 6 阶段全部通过。

**无新增测试**，引擎 291 项 + ai 1490 项 + arena 396 项 + CLI 87 项 + client 274 项 = 2538 项通过。

- **影响文件**：`packages/client/src/components/cards/CardFace.tsx`、`packages/client/src/components/cards/CardFace.css`

## 2027-01-01 12:23

### 首局自动抢庄包含无主

**问题**：首局自动抢庄对含对王（能亮/反无主）的手牌一律不动，标称「无主除外」，与 AI 首局「能亮就亮」的语义不一致，玩家拿到对王时仍需手动亮无主。

**修复**：`decideAutoGrabDealer` 去掉无主前置排除，直接按 `getRevealOptions` 枚举序选取：无人亮主亮枚举序第一项（对大王 4 → 对小王 3 → 级牌 SHCD），他人已亮时取力量严格更高的第一项（对王无主在前，对小王 3 可反单张/对级牌，对大王 4 可反对小王）；无主不可自保的约束不变。浏览器实测种子 3（P0 持对大王）：发牌期自动亮无主（strength 4）并压过 AI-2 的 ♥ 单张，终局庄家 P0、`trumpSuit` 为 null。

**新增 5 项测试、修改 2 项测试**（autoGrabDealer.test.ts：新增 5 项、修改 2 项），引擎 291 项 + ai 1490 项 + arena 396 项 + CLI 87 项 + client 274 项 = 2538 项通过。

- **影响文件**：`packages/client/src/store/autoGrabDealer.ts`、`packages/client/src/components/game/SetupPanel.tsx`、`packages/client/src/components/game/GameTable.tsx`、`packages/client/src/__tests__/autoGrabDealer.test.ts`

## 2027-01-01 11:40

### 手牌相邻同色花色/级牌改用变体色

**问题**：手牌按 SHCD 排序，正常红黑交错，但某个花色是主牌或出完后，剩下 ♠+♣ 或 ♥+♦ 两组同色花色直接相邻；级牌同理（如副级牌 ♠2 ♣2 相邻），不同花色难以一眼区分。

**修复**：`PlayerHand` 按整条显示序（跨行也算相邻）调用 `suitVariantCardIds`（`handLayout.ts`）：同花色连续牌成段，相邻两段同色（♠/♣ 或 ♥/♦）时次色段整段标变体（♣ 深绿 `#1b5e20`、♦ 橙色 `#e65100`，`CardFace` 的 `suitVariant` 加 `variant-C`/`variant-D` class），♠/♥ 保持原色，大小王不参与；仅手牌生效，桌面出牌与其他展示不变。浏览器实测（种子 6 / 17114 / 3）：相邻时 ♣ 整段深绿（`rgb(27, 94, 32)`）、♦ 整段橙色（`rgb(230, 81, 0)`），♠/♥ 保持黑色/红色。

**新增 7 项测试**（hand-layout.test.ts：新增 7 项），引擎 291 项 + ai 1490 项 + arena 396 项 + CLI 87 项 + client 269 项 = 2533 项通过。

- **影响文件**：`packages/client/src/components/game/PlayerHand.tsx`、`packages/client/src/components/game/handLayout.ts`、`packages/client/src/components/cards/CardFace.tsx`、`packages/client/src/components/cards/CardFace.css`、`packages/client/src/__tests__/hand-layout.test.ts`

## 2027-01-01 10:26

### 启动页种子输入覆盖到调试模式行右侧

**问题**：勾选调试模式后「牌局种子」输入框另起一行，面板高度随勾选增加，开始按钮位置下移。

**修复**：`SetupPanel.tsx` 把种子输入并入调试模式所在的 `.setup-debug` 行，`.seed-label` 改为绝对定位右对齐覆盖在行右侧，不占文档流；无新增行，勾选/不勾选时行高与面板高度完全一致（浏览器实测面板 659px、行高 20px、开始按钮位置不变）。种子标签用不透明实色底（`opacity: 1`，避免继承 `.debug-label` 的 0.8 透明度透出下方文案）遮住被覆盖的调试模式文案尾部，取消勾选后文案完整可见；输入种子不会误触调试模式勾选框。

**无新增测试**，引擎 291 项 + ai 1490 项 + arena 396 项 + CLI 87 项 + client 262 项 = 2526 项通过。

- **影响文件**：`packages/client/src/components/game/SetupPanel.tsx`、`packages/client/src/components/game/GameTable.css`

## 2026-12-28 00:08

### 提取 ai-1226 基线并归档 ai-1031

**问题**：`ai-latest` 在 2026-12-20 之后新增多项策略改动（加分选牌 add/full 统一、非首局亮主等待且不主动亮无主、末张反制无主），2026-12-26 20:48 的该状态没有冻结基线，无法单独对照；归档 `ai-1031`。

**修复**：用 `git archive` 提取 2026-12-26 20:48 的 `ai-latest` 为 `ai-1226`（28 个文件，逐字节保持快照），在 `@poker/ai` 注册 `ai1226` 命名空间，加入竞技场策略与合法性测试（pair 46/47）。快照仅规范 2 处注释与 `STRATEGY.md` 1 处旧措辞为「副级牌」「主级牌」（行为与快照一致）。`ai-1226` 沿用 2026-12-26 的 Elo 测量（1523）：`elo-matches.json` 的 3 条 `ai-latest` 边改名为 `ai-1226`；`ai-latest` 因 2026-12-27 的最小毙策略改动标待重测。归档 `ai-1031`：删除快照、导出、适配器、合法性用例与全部 Elo 边（`elo-matches.json` 删除 1 条 `ai-1031` 记录，重算后剩余图连通，锚点 `ai-0929` 可解），README Elo 行保留展示并取消加粗。整体竞技场与 deal 竞技场的 `--strategy-b` 默认改为 `ai-1226`，示例命令与 record 可选策略列表同步更新。

**新增 1 项测试、删除 1 项测试**（historical-strategies.test.ts：新增 1 项、删除 1 项），引擎 291 项 + ai 1490 项 + arena 396 项 + CLI 87 项 + client 262 项 = 2526 项通过。

- **影响文件**：`packages/ai/src/ai-1226/`、`packages/ai/src/ai-1031/`（删除）、`packages/ai/src/index.ts`、`packages/arena/src/strategies.ts`、`packages/arena/src/run.ts`、`packages/arena/src/deal-run.ts`、`packages/arena/src/record.ts`、`packages/arena/src/__tests__/historical-strategies.test.ts`、`packages/arena/scripts/elo-matches.json`、`README.md`、`packages/arena/README.md`

## 2026-12-27 23:50

### deal 竞技场 until-significant 恢复 M 后 sticky 行并把目标调整并入行尾

**问题**：`--until-significant` 到达 `--min-deals` 后，sticky 行只在稀疏的全局网格检查点、probe 停止/终点与冻结时输出，step 格点与 probe 非停止检查点均静默，终端只剩每 100 副原地刷新的进度行；M 处还额外打印一条网格计划 sticky 行与两条独立的「目标调整」sticky 行。进度目标（如 20900 副）不一定是 `--step-deals` 的整数倍。

**修复**：until 主循环在 M 后按 `--step-deals` 格点继续输出 sticky 行（M 边界本身也输出，格式同 M 前参考行但带真实状态；停止判定仍只在全局/probe 网格检查点），并把进度目标值与 step 格点都纳入批次边界；目标更新处（M 处第一次调整、到达第一次目标时第二次调整）也输出 sticky 行。删除网格计划 sticky 行与独立的「目标调整」行，改为像综合竞技场一样把 `| 目标调整: from → to 副（原因）` 附在对应 sticky 行尾部。同步更新 `--step-deals` 帮助文本与 `packages/arena/README.md` 的进度/检查行说明。

**新增 1 项测试、修改 1 项测试**（deal-ladder.test.ts：新增 1 项、修改 1 项），引擎 291 项 + ai 1490 项 + arena 396 项 + CLI 87 项 + client 262 项 = 2526 项通过。

- **影响文件**：`packages/arena/src/deal-ladder.ts`、`packages/arena/src/deal-run.ts`、`packages/arena/README.md`、`packages/arena/src/__tests__/deal-ladder.test.ts`

## 2026-12-27 23:23

### 第二、三家带对副牌一律最小毙，强后续须出牌后仍存在

**问题**：第二、三家对带对副牌领出缺门能毙时，原按「有强后续用最大主牌 / 含分用不小于 A / 其余最小」选牌，无分墩也会消耗大主牌对；且 `hasStrongFollowUp` 把由用于毙牌的同一组主牌对拼成的拖拉机也算作强后续——打出其中一对后拖拉机即散，规则据此用最大主牌的前提自指不成立。自对弈 3000 副统计显示，第二家无分对子领出用最小对毙的存活率 90.2%（多选 86.9%），最大对 93.1%（多选 94.7%），真毙≈能毙。

**修复**：新增 `KillMode = 'min'`（最小能盖档：对子保持不拆拖拉机、非分优先、有效点数升序；拖拉机升序，不因含分或强后续反转）；`rule1KillMode` 对第二、三家副牌对子/拖拉机一律返回 `'min'`，`followOffSuitThrow` 对第二、三家含对/拖拉机的副牌甩牌同样改为 `'min'`；`trumpKill` 三处 `hasPoints` 反转分支增加 `killMode !== 'min'` 守卫。新增 `hasStrongFollowUpAfter`，要求强后续在打出本次毙牌/盖牌后仍存在；第二、三家缺门毙牌先按最大主牌取牌，打不出真毙或强后续消失时回退 `leadHasPoints ? 'a-or-max' : 'auto'`；主牌单张能盖的第二、三家同样先检查最大主牌打出后强后续是否仍存在，否则落回非强后续分支。同步更新 STRATEGY.md、README 现行刻度（`ai-latest` 待重测）与策略指纹。

**验证（发牌竞技场 probe，只统计实际改牌的发牌）**：A=本提交 ai-latest，B=上一提交 ai-latest 的临时快照；seed `0x0000202612279100`，6 级 2/5/10/Q/K/A，固定 P0，probe 条件为第二、三家缺门跟副牌（领出含对/拖拉机或手里有强后续）及主牌单张能盖且有强后续；`--probe-check 600` 假阴性 0、影子校验一致；实际发牌 27775 副，probe 正向停止（`adoptable=true`，无 B 显著子场景）：

- 受影响发牌 4473（16.10%）：A/B/平 = 586/381/3506，p̂=0.5229，**序贯判定显著（zc=3.02，K=16，decisionLower=0.5003）**，单侧 99% 下界（名义）0.5055。
- 受影响发牌得分差均值 +0.357（单侧名义 99% 下界 +0.256，显著）。
- 全场景同口径：发牌 A/B/平 = 586/381/26808，p̂=0.5037，单侧 99% 下界（名义）0.4967；序贯判定（zc=3.02，K=16，decisionLower=0.4946）。
- 受影响三元组 5984 个：A/B/平 = 659/434/4891，胜率 0.5188。
- 受影响三元组均值：净升级 +0.044、得分差 +1.601。

**修改 2 项测试**（ai-follow.test.ts：修改 1 项；strategy-fingerprint.test.ts：修改 1 项），引擎 291 项 + ai 1490 项 + arena 395 项 + CLI 87 项 + client 262 项 = 2525 项通过。

- **影响文件**：`packages/ai/src/ai-latest/position-policy.ts`、`packages/ai/src/ai-latest/index.ts`、`packages/ai/src/ai-latest/follow-trump.ts`、`packages/ai/src/ai-latest/follow-offsuit.ts`、`packages/ai/src/ai-latest/STRATEGY.md`、`packages/ai/src/__tests__/ai-follow.test.ts`、`packages/arena/src/__tests__/strategy-fingerprint.test.ts`、`README.md`

## 2026-12-27 19:38

### 调试菜单显示牌局种子，调试模式可输入种子

**问题**：正常随机开局不记录种子，遇到问题牌局无法复现、无法回报种子；调试菜单里也没有种子信息。

**修复**：每场牌局都有基种子（`gameSeed`）：设置页勾选调试模式后显示「牌局种子」输入框（只接受数字，留空随机），开局优先级为输入种子 > `?seed=N` > 随机生成 9 位以内整数；任一局洗牌都用 `seedFor(gameSeed, 局号)`，`startNewRound` 沿用同一基种子派生下一局牌堆，把种子填回 `?seed=N` 即可复现同一副牌。种子随对局快照保存并在刷新后恢复（旧快照缺字段回退 null）。调试菜单展开后的第一行显示当前基种子（`data-testid="dbg-seed"`）。布局回归横版与竖版 6 个阶段全部通过；浏览器实测输入种子与 `?seed=` 复现的牌堆完全一致。

**新增 6 项测试、修改 1 项测试**（gameStore.test.ts：新增 4 项；persistence.test.ts：新增 2 项、修改 1 项），引擎 291 项 + ai 1490 项 + arena 395 项 + CLI 87 项 + client 262 项 = 2525 项通过。

- **影响文件**：`packages/client/src/components/game/SetupPanel.tsx`、`packages/client/src/components/game/GameTable.tsx`、`packages/client/src/components/game/GameTable.css`、`packages/client/src/App.tsx`、`packages/client/src/store/gameStore.ts`、`packages/client/src/store/persistence.ts`、`packages/client/src/__tests__/gameStore.test.ts`、`packages/client/src/__tests__/persistence.test.ts`

## 2026-12-27 18:56

### 调试菜单展开不再推动右上角退出按钮

**问题**：右上角常驻控制区把调试菜单与「退出当前游戏」按钮放进同一列 flex 布局，调试菜单展开后内容撑高整列，下方按钮随之向下位移（1280×720 下按钮 top 44 → 167，竖版 291 → 414），位置不固定。

**修复**：调试菜单摘要行留在 `.top-right-controls` 文档流中占位，展开内容 `.debug-menu-content` 改为绝对定位在摘要行下方的下拉面板（自带同款背景、边框与最大宽度 430px），展开不再影响下方按钮布局；新增 `.debug-menu[open] + .game-control-btn` 隐藏按钮，菜单展开时覆盖按钮区域使其不可点（确认态加宽按钮也不会露出面板之外）。横版与竖版布局回归 6 个阶段全部通过。

**无新增测试**，引擎 291 项 + ai 1490 项 + arena 395 项 + CLI 87 项 + client 256 项 = 2519 项通过。

- **影响文件**：`packages/client/src/components/game/GameTable.css`

## 2026-12-27 13:52

### 重写 README，竞技场细节迁入 packages/arena/README.md

**问题**：README.md 体积膨胀：中英各自大半篇幅用于逐基线策略变更历史与竞技场内部口径，且带有过时的 AI 策略描述与遗漏测试包的命令；Elo 表又以中英两份重复维护，变更历史与 CHANGELOG 重复。

**修复**：README 精简为双语项目门面：开头按规则、图形界面、AI 策略、策略竞技场与可复现性列出特性；仓库结构补充架构边界；快速开始补齐 install、typecheck、test:all、build，测试命令加入 packages/ai。竞技场只说明用途，完整参数、统计口径与录制数据集移到新建的 packages/arena/README.md，长段落拆为带标题的 bullet。Elo 表只在英文部分维护（当前可选策略加粗），中文部分引用英文，去掉逐基线变更历史；删除重复的 AI 策略小节与 NT 记牌器提及。同步 CLAUDE.md、elo-measure 与 extract-ai-baseline skill 引用及 deal-run 帮助文本。

**无新增测试**，引擎 291 项 + ai 1490 项 + arena 395 项 + CLI 87 项 + client 256 项 = 2519 项通过。

- **影响文件**：`README.md`、`packages/arena/README.md`、`CLAUDE.md`、`packages/arena/src/deal-run.ts`、`packages/arena/scripts/elo-calc.ts`

## 2026-12-27 09:44

### 规范级牌措辞，STRATEGY.md 改为纯自然语言

**问题**：STRATEGY.md、README、注释与测试名中把副级牌、主级牌写成“副牌/主牌”与“级牌”连写的旧措辞，前后不一致；STRATEGY.md 还夹带代码标识符、代码表达式与英文模式名（亮主上下文、参数名、台阶公式、整单位模式、对子槽、队友已大等），不适合只读策略文档的人理解。

**修复**：统一改用“副级牌”“主级牌”（含“副级牌 5”）。STRATEGY.md 去掉全部代码语言：底牌可见性、最后一张牌、亮主上下文与合法性改写为自然语言；台阶改为按 40 分一档的文字说明；一级、二级控制张替代 tier 1、tier 2；普通加分、全力加分、避分、普通模式替代 add、full、avoid、open；整单位模式、对子槽、队友已大去掉代码参数名；出牌理由中的模板保持原样。

**无新增测试**，引擎 291 项 + ai 1490 项 + arena 395 项 + CLI 87 项 + client 256 项 = 2519 项通过。

- **影响文件**：`packages/ai/src/ai-latest/STRATEGY.md`、`README.md`、`packages/ai/src/ai-latest/follow-trump.ts`、`packages/ai/src/__tests__/ai-follow.test.ts`、`packages/ai/src/__tests__/ai-position-policy.test.ts`

## 2026-12-27 09:25

### 删除不可达的整门含分断门加分开关

**问题**：`wholeSuitDumpEnabled` 默认 `false`，其 setter `setAddWholeSuitDumpEnabled` 在全仓库无任何调用者，`pickVoidSuitCards` 与 `allowWholeSuitDump` 选项只服务于该开关，均已成为死代码。

**修复**：删除 `position-policy.ts` 中的 `wholeSuitDumpEnabled`、`setAddWholeSuitDumpEnabled` 与 `pickVoidSuitCards`，`pickBestAddCards` 直接以 `planAddCards` 的返回值作为 base（与默认路径行为一致）；删除 `add-planner.ts` 中仅被该辅助函数消费的 `allowWholeSuitDump` 选项。

**无新增测试**，引擎 291 项 + ai 1490 项 + arena 395 项 + CLI 87 项 + client 256 项 = 2519 项通过。

- **影响文件**：`packages/ai/src/ai-latest/position-policy.ts`、`packages/ai/src/ai-latest/add-planner.ts`

## 2026-12-26 20:48

### 非首局末张反无主策略（≤5 必反，6 张按手牌种子奇偶半概率）

**问题**：非首局亮主改为等待/最长非级牌后不再主动亮或反无主，自对弈后续迭代将完全没有无主局；需要在等待/最长花色策略之上保留无主可能性，同时避免过度扩张无主局。60,000 副配对筛查显示放宽到 ≤6 张总收益接近 ≤5 张，但 K=6 新增档单次收益较弱，直接用随机数又会破坏确定性。

**修复**：在 `reveal-policy.ts` 增加发牌结束反无主出口（仅非首局 `dealIndex === 99`）：当前主为有主且当前亮主来自对手、自己能用对王反成无主（`canOverride` 判定力量严格更高）、自己常主（大小王 + 全部级牌）至少 3 张时，若当前主花色非级牌 ≤5 张则必反；恰为 6 张时用自己手牌生成确定性 32 位种子（忽略牌序与副本 id，编码排序后 FNV-1a + Murmur3 fmix32 雪崩混合），种子为偶数才反、奇数不反（约 50%）；7 张以上不反。仅在需要半档判定时计算种子；理由串附带种子奇偶。保留“存在严格更长有主候选则反有主”的优先级；队友亮主、自己的当前亮主、当前已为无主、未到末张或常主/当前主花色不满足阈值时均不触发。`NonFirstRevealOptions` 增加可配置的 `counterNT`（默认 `minCommonTrumps: 3`、`maxCurrentNonLevel: 5`、`halfMaxCurrentNonLevel: 6`、`opponentOnly: true`），`chooseNonFirstReveal` 增加可选 `RevealContext`；首局与旧 5 参数调用保持原逻辑。更新 STRATEGY.md 1.2、README 中英「现行刻度」说明与策略指纹（`ai-latest` 维持待重测）。

**验证（发牌竞技场，全场景）**：A=本提交 ai-latest，B=改动前 ai-latest 的临时快照；seed `0x000000000000002a`，6 级 2/5/10/Q/K/A，固定 P0；实际发牌 3000 副，正向停止（`adoptable=true`，无 B 显著子场景）：

- 发牌 A/B/平 = 530/194/2276（改判 724 副，24.13%），p̂=0.5560，**序贯判定显著（zc=2.326，K=1）**，单侧 99% 下界（名义）0.5348。
- 发牌得分差均值 +1.799（单侧名义 99% 下界 +1.523，显著）。
- 小局胜率 0.5111（18400/36000）对 0.4889（17600/36000），每墩胜率 0.5043（318478/631518）对 0.4957（313040/631518）。

**配对单局筛查（2026-12-26，60,000 副，seedBase 为 2026 后接 1226）**：相对关闭反无主的基线，K≤5 的 dWin +0.00688/副、得分 +0.6018/副；K≤6 为 +0.00740、+0.6447；混合为 +0.00725、+0.6147；K=6 边际为 +0.000567、+0.0451（zW=1.87、zP=2.67）；混合相对 K≤5 的增量为 +0.000367、+0.0128（zW=1.71、zP=1.06）。K=6 触发中种子偶数 474、奇数 529。

**新增 15 项测试、修改 2 项测试**（revealing-non-first.test.ts：新增 15 项；strategy-fingerprint.test.ts：修改 2 项），引擎 291 项 + ai 1490 项 + arena 395 项 + CLI 87 项 + client 256 项 = 2519 项通过。

- **影响文件**：`packages/ai/src/ai-latest/reveal-policy.ts`、`packages/ai/src/ai-latest/index.ts`、`packages/ai/src/index.ts`、`packages/ai/src/ai-latest/STRATEGY.md`、`packages/ai/src/__tests__/revealing-non-first.test.ts`、`packages/arena/src/__tests__/strategy-fingerprint.test.ts`、`README.md`

## 2026-12-26 16:24

### 非首局亮主改为等待与最长非级牌策略

**问题**：`aiTryReveal` 一直是首局与非首局共用的「能亮就亮」规则：按花色枚举序选第一门可亮花色、只要有对级牌就反别人亮的主、有对王就亮/反无主。非首局亮主不改变庄家，这套规则会过早锁死在短门，并把本该选有主的主花色主动换成主牌更少的无主。

**修复**：非首局拆出 `reveal-policy.ts`，以发牌结束时的期望主牌张数为代理目标：常主属共同项，同力量档按非级牌张数选最长合法花色；无人亮主时默认等待，合法花色非级牌达到 4 张或到最后一张才亮；他人已亮时只反严格更长的花色，同长度不反；纯张数目标下不主动亮/反无主；自己亮单张且同花色有对时仍自保。首局与未传上下文的旧调用保持原逻辑。为 `aiTryReveal` 增加可选 `RevealContext`（`isFirstHand`、`dealIndex`、`reveals`），竞技场、probe、CLI 与 client 的亮主调用点透传上下文；更新 STRATEGY.md、README 中英「现行刻度」说明与策略指纹（`ai-latest` 维持待重测）。

**验证（综合竞技场）**：A=本提交 ai-latest，B=改动前 ai-latest 的临时快照；seed 42，`--pairs 250 --max-matches 1000`，实际 1000 场（500 对决）。

- 结论：A 显著优于 B；leader=A，p̂=0.5510，99% CI 下界=0.5103（n=1000）。
- 小局胜率 0.5096（15228/29883）对 0.4904（14655/29883）；每墩胜率 0.5031 对 0.4969。

**新增 12 项测试、修改 3 项测试**（revealing-non-first.test.ts：新增 11 项；natural-declaration.test.ts：新增 1 项、修改 1 项；strategy-fingerprint.test.ts：修改 2 项），引擎 291 项 + ai 1475 项 + arena 395 项 + CLI 87 项 + client 256 项 = 2504 项通过。

- **影响文件**：`packages/ai/src/ai-latest/reveal-policy.ts`、`packages/ai/src/ai-latest/index.ts`、`packages/ai/src/index.ts`、`packages/ai/src/__tests__/revealing-non-first.test.ts`、`packages/arena/src/types.ts`、`packages/arena/src/strategies.ts`、`packages/arena/src/match.ts`、`packages/arena/src/probe.ts`、`packages/arena/src/__tests__/natural-declaration.test.ts`、`packages/arena/src/__tests__/strategy-fingerprint.test.ts`、`packages/cli/src/index.ts`、`packages/client/src/store/gameStore.ts`、`packages/ai/src/ai-latest/STRATEGY.md`、`README.md`

## 2026-12-26 13:28

### 提取 ai-1220 基线并归档 ai-1128

**问题**：`ai-latest` 在 2026-12-19 之后新增 P1 加分规则（第三家跟领出含对且第二家没盖过时加分），2026-12-20 17:29 的该状态没有冻结基线，无法单独对照；归档 `ai-1128`。

**修复**：用 `git archive` 提取 2026-12-20 17:29 的 `ai-latest` 为 `ai-1220`（27 个文件，逐字节保持快照），在 `@poker/ai` 注册 `ai1220` 命名空间，加入竞技场策略与合法性测试（pair 44/45）。`ai-1220` 尚无 Elo 测量，README 中英 Elo 表该行标待重测；`ai-latest` 维持待重测。归档 `ai-1128`：删除快照、导出、适配器、合法性用例与全部 Elo 边（`elo-matches.json` 删除 3 条含 `ai-1128` 的记录，重算后剩余图连通，锚点 `ai-0929` 可解），README 中英移入已归档列表；整体竞技场与 deal 竞技场的 `--strategy-b` 默认改为 `ai-1220`，record 可选策略列表同步更新。

**新增 1 项测试、删除 1 项测试**（historical-strategies.test.ts：新增 1 项、删除 1 项），引擎 291 项 + ai 1464 项 + arena 394 项 + CLI 87 项 + client 256 项 = 2492 项通过。

- **影响文件**：`packages/ai/src/ai-1220/`、`packages/ai/src/ai-1128/`（删除）、`packages/ai/src/index.ts`、`packages/arena/src/strategies.ts`、`packages/arena/src/run.ts`、`packages/arena/src/deal-run.ts`、`packages/arena/src/record.ts`、`packages/arena/src/__tests__/historical-strategies.test.ts`、`packages/arena/scripts/elo-matches.json`、`README.md`

## 2026-12-26 11:48

### Deal 竞技场 --until-significant 改为固定 16 点网格（含 probe 双网格），删除自适应状态机

**问题**：`--until-significant` 的 pilot/M/T′/C 自适应流程依赖 `--min-effect` 与固定点反解上限，且与 `--probe-module` 互斥；probe 下无法在 until 模式按受影响发牌时钟推算网格。

**修复**：Deal `--until-significant` 改为在 min-deals（M）处按当前胜率用固定 `zc`（`requiredAtRate` 二分）推算 d，构造尺度无关的标准 16 点比例网格 0.5d–2.0d（q=d/10 整数，格点 5q..20q）；全局 d 向上取整 1000，受影响 d 向上取整 10 且下限 100；min 侧截断丢弃小点并补边界为首检查点，max 侧截断丢弃大点并补上限为末检查点（全丢为空）。M 处 B 领先/平局/probe A_pre=0/主网格被裁空立即停「无法分辨」；双网格（全局 + probe 受影响，`r=A_pre/min-deals`、`maxAffected=floor(max-deals×r)`）各自判定，计划终点换算总副数较小者为主网格（相等取受影响），顺便网格显著/有害同样早停、同事件全局优先；max-deals 处若主网格为受影响且未到终点则冻结全场景并追加到 2×max-deals；进度目标在 M 处调整为 zc 推算所需、到达后调整为终点，追加阶段以 max-deals 为基准（可 >100%）。非 until 取消动态重估与 probe 目标换算，目标仅从 min-deals 变为 max-deals。新增 `deal-until-grid.ts` 纯函数模块；删除 `adaptive-cap.ts`、`until-significant.ts` 及对应测试，`requiredAtRate` 迁到 `significance.ts`，`sequential.ts` 移除 `generalArenaCheckpoints`；CLI 删除 `--min-effect`，允许 until+probe，until 下 max-deals 默认 800000 且须 > min-deals、放宽 step 整除校验；JSON 新增 until 网格 meta 与 stopReason 枚举。H0 蒙特卡洛（`scripts/calibrate-sequential.ts`）显示标准 16 点网格校准值 2.8734 在数据依赖 M→d 规则下单侧误报率约 1.46%（>1%）；默认配置下全局最接近 1% 的边界在 3.016 附近，取两位小数固定 `zc=3.02`：N=1,000,000 seed 3 全局 0.986%、受影响 r=0.02/0.1/0.6 为 0.988%/0.989%/0.999%；N=200,000 seed 3 全局 0.974%、r=0.02/0.05/0.1/0.3/0.6 为 0.987%/0.990%/0.986%/0.993%/1.011%（r=0.6 在 0.5 MCSE 内）；更小 max-deals 配置（max=100000 全局 0.834%，min=1000/max=20000 全局 0.758%）与 Bernoulli 精确核对（N=2000，1.10%，MCSE 0.23%）一致；`--check` 通过。同步更新 README 中英、CLAUDE.md 与 `deal-arena-probe` skill。

**新增 46 项测试、删除 49 项测试、修改 2 项测试**（deal-until-grid.test.ts：新增 20 项、修改 1 项；significance.test.ts：新增 3 项；deal-ladder.test.ts：新增 17 项、删除 11 项；sequential.test.ts：新增 4 项、删除 10 项；sequential-cli-e2e.test.ts：新增 2 项、删除 2 项、修改 1 项；adaptive-cap.test.ts：删除 12 项；until-significant.test.ts：删除 14 项），引擎 291 项 + ai 1464 项 + arena 394 项 + CLI 87 项 + client 256 项 = 2492 项通过。

- **影响文件**：`packages/arena/src/deal-until-grid.ts`、`packages/arena/src/deal-ladder.ts`、`packages/arena/src/deal-run.ts`、`packages/arena/src/significance.ts`、`packages/arena/src/sequential.ts`、`packages/arena/src/adaptive-cap.ts`、`packages/arena/src/until-significant.ts`、`packages/arena/scripts/calibrate-sequential.ts`、`packages/arena/src/__tests__/deal-until-grid.test.ts`、`packages/arena/src/__tests__/deal-ladder.test.ts`、`packages/arena/src/__tests__/sequential.test.ts`、`packages/arena/src/__tests__/significance.test.ts`、`packages/arena/src/__tests__/sequential-cli-e2e.test.ts`、`packages/arena/src/__tests__/adaptive-cap.test.ts`、`packages/arena/src/__tests__/until-significant.test.ts`、`README.md`、`CLAUDE.md`、`.claude/skills/deal-arena-probe/SKILL.md`

## 2026-12-26 11:30

### 综合竞技场还原为名义 99% 判定并移除 --until-significant / --min-effect

**问题**：综合竞技场原本用名义双侧 99% Wilson 判定；2026-12-12 引入按 K 校准的序贯常数边界 `zc` 后，停止与结论改用 `zc`（综合竞技场主要用于测量，名义显著区间已足够）；后续 `--until-significant` 的 pilot/M/T′/C 自适应状态机也套在序贯判定上，与还原后的普通模式行为完全相同。

**修复**：`run.ts` 回到引入序贯判定前的逻辑：`checkSignificance`（名义双侧 99%，Z=2.576）判定，达到最小样本（2×pairs）且显著即停，动态进度目标按名义 `requiredMatchesForSignificance` 重估；删除 `--until-significant`、`--min-effect`（未知参数报错）、自适应状态机与上限反解接线、`meta.significance` 与 `outcome` 的序贯字段、报告「序贯判定」行，checkpoint/JSON meta 去掉 `untilSignificant`（`progress.ts` 的 `CheckpointMeta` 同步清理 `untilSignificant`/`significance`/`adaptive`）；保留 `ai-1219` 默认 `--strategy-b` 与 `--skip-follow-verify`。同步更新 README 中英、CLAUDE.md 与 `deal-arena-probe` skill 的综合竞技场说明。

**新增 2 项测试、删除 3 项测试、修改 1 项测试**（sequential-cli-e2e.test.ts：新增 2 项、删除 3 项；progress.test.ts：修改 1 项），引擎 291 项 + ai 1464 项 + arena 397 项 + CLI 87 项 + client 256 项 = 2495 项通过。

- **影响文件**：`packages/arena/src/run.ts`、`packages/arena/src/progress.ts`、`packages/arena/src/__tests__/sequential-cli-e2e.test.ts`、`packages/arena/src/__tests__/progress.test.ts`、`README.md`、`CLAUDE.md`、`.claude/skills/deal-arena-probe/SKILL.md`

## 2026-12-25 22:24

### 补齐加分选牌的 add/full 比较并优先第四家常主分单张（级 10/K）

**问题**：`ai-latest` 仍有多处加分选牌入口只生成单一 add 候选、没有 full 候选比较，覆盖 0a/0b 安全领出跟牌、队友顶张兜底、第二家垫牌、单张加分、对子与拖拉机槽及其剩余槽、无主多张对子与第四家非纯对选对等路径；第四家跟单张主牌、队友已大、盖不过当前最大时，add 候选还会把副牌级牌分单张（常主，级 10/K）后置到 P10，让 0 分低主占用加分位置。

**修复**：除第三家副牌顶张单张外，所有需要选牌的加分路径按第三章规则生成 add/full 候选，把本墩可见分和本次已固定的牌计入本队 40 分台阶，仅闲家且 full 严格跨档时采用 full（full 可拆对/拆拖拉机取分，add 优先保结构，庄家方只用 add）；第三家顶张副牌单张保持只走 add、不拆对。第四家单张主牌盖不过且 add/full 选出 0 分牌时，级 10/K 优先出不成对的副牌级牌分单张，级 5 与主牌级牌仍后置、常主对子不拆。同步更新 STRATEGY.md、README 中英「现行刻度」说明（`ai-latest` 维持待重测）与策略指纹（三项数值不变）。

**验证（发牌竞技场 probe，只统计实际改牌的发牌）**：A=本提交 ai-latest，B=上一提交 ai-latest 的临时快照；seed `0x00000000ab700003`，6 级 2/5/10/Q/K/A，固定 P0，probe 条件为全部跟牌决策（`follow`）；`--probe-check 600` 假阴性 0、影子校验一致；实际发牌 50025 副，probe 正向停止（`adoptable=true`，无 B 显著子场景）：

- 受影响发牌 20125（40.23%）：A/B/平 = 1977/1523/16625，p̂=0.5113，**序贯判定显著（zc=2.788，K=26，decisionLower=0.5015）**，单侧 99% 下界（名义）0.5031。
- 受影响发牌得分差均值 +0.1653（单侧名义 99% 下界 +0.1244，显著）。
- 全场景同口径：A/B/平 = 1977/1523/46525，p̂=0.5045，单侧 99% 下界（名义）0.4993；序贯判定（zc=2.788，K=26，decisionLower=0.4983）。
- 受影响三元组 38002 个：A/B/平 = 2305/1780/33917，胜率 0.5069。
- 受影响三元组均值：净升级 +0.0144、得分差 +0.5252。

**新增 82 项测试、修改 3 项测试**（ai-follow.test.ts：新增 69 项；ai-flush-detector.test.ts：新增 4 项；ai-position-policy.test.ts：新增 9 项；strategy-fingerprint.test.ts：修改 3 项），引擎 291 项 + ai 1464 项 + arena 398 项 + CLI 87 项 + client 256 项 = 2496 项通过。

- **影响文件**：`packages/ai/src/ai-latest/position-policy.ts`、`packages/ai/src/ai-latest/follow-offsuit.ts`、`packages/ai/src/ai-latest/follow-trump.ts`、`packages/ai/src/ai-latest/helpers.ts`、`packages/ai/src/ai-latest/index.ts`、`packages/ai/src/__tests__/ai-position-policy.test.ts`、`packages/ai/src/__tests__/ai-flush-detector.test.ts`、`packages/ai/src/__tests__/ai-follow.test.ts`、`packages/arena/src/__tests__/strategy-fingerprint.test.ts`、`packages/ai/src/ai-latest/STRATEGY.md`、`README.md`

## 2026-12-23 00:15

### 全力加分（full）改为三档选牌并后置等级分牌

**问题**：`ai-latest` 的全力加分仍按旧 9 档排序：等级为 10/K 的级牌排在第 5 档，早于副牌 5 和非分副牌；等级为 5 的级牌因 `!lvl` 条件落入末尾「其他主牌」；同一类级牌处理不一致。full 的选牌也没有套用普通加分 P1–P11 的档位与花色/结构规则，且 `sortDiscards('full')` 与调用点各自使用旧分类，未按完整手牌计算拖拉机结构。

**修复**：`add-planner.ts` 新增 `planFullCards` 与 `compareFullPriority`：按 10/K、5、非分牌/其他主牌三大桶依次取牌，桶内张数不够时整桶取完再进入下一桶；每桶内只在该桶的牌上套用普通加分规则（10/K 桶四级：副牌非拖/拖、主牌非级非拖/拖，分别用 P1/P6 与拖拉机排序；5 桶同结构并用 P2 排序；非分/其他主牌桶复用 P1–P11 主副牌规则）。拖拉机成员始终按完整手牌计算而非桶子集；等级为 5/10/K 的级牌统一后置到其他主牌桶，不再优先于普通分牌。`position-policy.ts` 的 full 路径改用规划器（`pickDiscards`/`selectFillers`/`pickBestAddCards`/`pickAddOrFullDiscards` 传入完整手牌，`catOf(full)` 退役，`sortDiscards('full')` 使用同一桶/档排序），`follow-offsuit.ts` 补齐调用点的手牌参数。同步更新 `STRATEGY.md`、README 中英「现行刻度」说明（`ai-latest` 维持待重测）与策略指纹注释。

**验证（发牌竞技场 probe，只统计实际改牌的发牌）**：A=本提交 ai-latest，B=上一提交 ai-latest 的临时快照；seed `0xb20e77`，等级 10、K，固定 P0，probe 条件为闲家跟牌决策；`--probe-check 600` 假阴性 0、影子校验 2302 条腿不一致 0；实际发牌 150000 副，probe 正向停止（`adoptable=true`，无 B 显著子场景）：

- 受影响发牌 21674 副（14.45%）：A/B/平 = 3332/2882/15460，p̂=0.5104，**序贯判定显著（zc=2.670，K=15，decisionLower=0.5013）**，单侧 99% 下界（名义）0.5025。
- 受影响发牌得分差均值 +0.820（单侧名义 99% 下界 +0.689，显著）。
- 全场景同口径：A/B/平 = 3332/2882/143786，p̂=0.5015，单侧 99% 下界（名义）0.4985；序贯判定（zc=2.670，K=15）。
- 受影响三元组 23114 个：A/B/平 = 3412/2969/16733，胜率 0.5096。
- 受影响三元组均值：净升级 +0.022、得分差 +1.538。

**验证（发牌竞技场 probe，其他等级）**：A/B 同上；seed `0xb20e76`，等级 2/5/Q/A，固定 P0，probe 条件同上；`--probe-check 600` 假阴性 0、影子校验 4800 条腿不一致 0；实际发牌 10000 副，未显著（无 B 显著子场景）：

- 受影响发牌 48 副（0.48%）：A/B/平 = 4/3/41，p̂=0.5104，序贯判定未显著（zc=2.326，K=1，decisionLower=0.3502），单侧 99% 下界（名义）0.3502。
- 受影响发牌得分差均值 +0.443（单侧名义 99% 下界 −0.591，未显著）。
- 全场景同口径：A/B/平 = 4/3/9993，p̂=0.5001，单侧 99% 下界（名义）0.4884；序贯判定（zc=2.326，K=1）。
- 受影响三元组 49 个：A/B/平 = 4/3/42，胜率 0.5102。
- 受影响三元组均值：净升级 +0.020、得分差 +1.735。

**新增 14 项测试、修改 4 项测试**（ai-full-planner.test.ts：新增 14 项；ai-position-policy.test.ts：修改 1 项；strategy-fingerprint.test.ts：修改 3 项），引擎 291 项 + ai 1382 项 + arena 398 项 + CLI 87 项 + client 256 项 = 2414 项通过。

- **影响文件**：`packages/ai/src/ai-latest/add-planner.ts`、`packages/ai/src/ai-latest/follow-offsuit.ts`、`packages/ai/src/ai-latest/position-policy.ts`、`packages/ai/src/__tests__/ai-full-planner.test.ts`、`packages/ai/src/__tests__/ai-position-policy.test.ts`、`packages/arena/src/__tests__/strategy-fingerprint.test.ts`、`packages/ai/src/ai-latest/STRATEGY.md`、`README.md`

## 2026-12-21 23:03

### 统一避分精确覆盖选中重叠拖拉机段导致重复出牌、小局中止

**问题**：`detectTractors` 对 7-8-9 这类三连对会同时返回 7-8、8-9、7-8-9 三个互相重叠的段。`avoid-ladder.ts` 的 `findExactSubset` 把段当作互不相交，所需张数靠 `7-8 + 8-9` 凑足（如 8 张）时同时选中两段，共享的 8 对被 `takeCards` 两次计入结果（`picked` 出现重复卡、`pool` 只删除一次），出牌含重复牌导致手牌张数错位，小局中止。发牌竞技场 seed `0x0000202612202300` 第 138974 副、等级 Q（12）的 BB 腿即在此中止（11 墩后 P0 轮到时手牌已空）；同一决策在 `ai-latest` 与基线快照中一致复现。

**修复**：`findExactSubset` 在回溯中维护已选牌的 id 集合，只允许选择互不相交的段；`takeCards` 先过滤已在池中的牌并按 id 去重，保证选牌结果不含重复卡或池外卡。

**新增 1 项测试**（ai-unified-avoid.test.ts：新增 1 项），引擎 291 项 + ai 1368 项 + arena 398 项 + CLI 87 项 + client 256 项 = 2400 项通过。

- **影响文件**：`packages/ai/src/ai-latest/avoid-ladder.ts`、`packages/ai/src/__tests__/ai-unified-avoid.test.ts`

## 2026-12-21 22:31

### Deal 竞技场 probe 双网格改造：min-deals 处估算网格、全局冻结与额外上限

**问题**：Deal 竞技场 probe 的受影响时钟开跑前由 `--probe-affected-rate` / `--probe-step-affected` / `--probe-max-affected` 三参数手工定预算，且 probe 只在总副数检查点评估、等待 step 网格；`min-deals` 与 `step-deals` 不要求整除（默认 2500 得到非对齐停点）；min-deals 前即有显著性判定与停止逻辑。

**修复**：默认 `min-deals` 改为 3000，校验 `min-deals`/`max-deals` 均为 `step-deals` 的整数倍（自适应仍禁用 `--max-deals` 且 M 需整除），删除三个旧 probe 预算参数。`probe-clock.ts` 删除 `ProbeBudgetInput`/`resolveProbeBudget`/`probeAffectedCheckpoints`，新增 `planProbeGrid`：在 min-deals 边界按 `A_pre` 估算 `s = round(A_pre / m)`（`m=min/step`、`T=max/step`）；`s=0` 为 inert；固定预算（`min==max`）对边界实际前缀单次检查（`K=1`、`zc=calibrateZ([A_pre], 0.01)`）；`s≥50` 网格 `{m·s,…,T·s}`（`K_probe=K_global`）；`1≤s<50` 用 50 步长并跳过已越过格点，按剩余检查点校准 `probeZc`（近似 FPR），剩余为 0 时退化为边界单次检查。`ProbeClock` 改为接受显式受影响检查点列表，`poll` 按顺序评估新到达检查点并保留零散余数复判与 `affected-cap`，快照按精确前缀保存。`deal-ladder.ts` min-deals 前只在总副 step 格点输出「参考（未判定）」行、不判定不入 history；min-deals 边界惰性初始化 probe 网格（`s=0` 立即 `probe-inert` 停止）；之后两套网格独立：全场景只在总副格点判定，probe 在批边界跨过检查点即逐个判定（精确前缀快照），未触发停止的检查点静默，触发停止（含 affected-cap）时先输出带 CI 的进度条再停；同一评估事件 probe 静默时照常输出全局判定行，probe 停止时该行与全局判定合并为一行并全局优先；到 `max-deals` 判定后全场景冻结（快照 outcome/history/场景聚合），probe 未停则只跑 probe 最多再发 `max-deals` 副（总 `2×max-deals`），此后每个 probe 格点都输出（含非显著），仍未完成以 `probe-extra-cap` 停止；新增 `probe-inert`/`probe-extra-cap` 停止源。`deal-run.ts` 接入惰性网格、冻结快照（`meta.actualDeals` / `meta.globalFrozenAt`）、新 `meta.probeBudget`（`s/aPre/fixedBudget/singleBoundaryCheck/inert/stepAffected/maxAffected/skipped/looks/checkpoints/zc`）与 `probeSignificance`，`probe.dealSignificance.looks` 用 probe 自己的 looks；结论对 `probe-inert` 与 `probe-extra-cap` 给专用文案。同步更新 README 中英与 `deal-arena-probe` skill（移除旧参数、默认 3000、固定预算 `min==max`、双网格/冻结/额外上限、停止源）。

**新增 15 项测试**（probe-clock.test.ts：新增 7 项；deal-ladder.test.ts：新增 4 项；sequential.test.ts：新增 1 项；sequential-cli-e2e.test.ts：新增 3 项）。

### Deal 竞技场 probe 报告口径：主结论前置与全场景块

**问题**：probe 报告把每个检查点的 `K=` 错用全局 `significance.looks`，主结论放在 probe 明细之后且全场景数字与 probe 结论混排，冻结/额外发牌场景无口径说明。

**修复**：`deal-report.ts` 把主结论移到最前并标注报告口径（`probe·受影响发牌`/`全场景`，按口径取数），独立 `全场景数据（全样本，仅供参考）:` 块（冻结时注明冻结发牌数），probe 统计明细改用 probe 自身 `K`，头部显示实际总发牌与全场景冻结点。同步更新 README 中英与 `deal-arena-probe` skill 的报告格式部分。

**新增 4 项测试**（deal-report.test.ts：新增 4 项），引擎 291 项 + ai 1367 项 + arena 398 项 + CLI 87 项 + client 256 项 = 2399 项通过。

- **影响文件**：`packages/arena/src/probe-clock.ts`、`packages/arena/src/deal-ladder.ts`、`packages/arena/src/deal-run.ts`、`packages/arena/src/deal-report.ts`、`packages/arena/src/sequential.ts`、`packages/arena/src/__tests__/probe-clock.test.ts`、`packages/arena/src/__tests__/deal-ladder.test.ts`、`packages/arena/src/__tests__/deal-report.test.ts`、`packages/arena/src/__tests__/sequential.test.ts`、`packages/arena/src/__tests__/sequential-cli-e2e.test.ts`、`README.md`、`.claude/skills/deal-arena-probe/SKILL.md`

## 2026-12-20 22:27

### 统一 add/full 加分选牌：按 add/full 候选实际 40 分台阶比较

**问题**：`ai-latest` 的加分模式（闲家接近 40 台阶 → full，否则 add）此前在多条入口不一致：短门填充（标准跟牌与甩牌短门）按“距下一个 40 台阶不超过 10 分”预判 add/full，不看两套候选的实际分数；`fillMode`、`discardNonTrump`、`padWithDiscards` 等垫牌/填充入口仍用阈值或只有普通加分；副牌 `selectFollowPairs`、主牌 `pickTrumpSplitPairs`、第四家主牌多对/含对甩牌与无主多张对子的第三/四家加分缺乏统一的 add/full 候选比较，第三家 `tmWin && add` 时加分与 `mustBeat` 的优先级也未显式化；P1（第三家跟队友含对非拖拉机领出且第二家没盖过）的对子槽、无对填充与 `pickThirdPairAddTrumpFollow` 填充也复用 `addFillMode` 阈值，而 `thirdPairAddModeFromLegacy` 已无调用方。

**修复**：`position-policy.ts` 新增 `fullAddCrossesTier`、`selectAddOrFullFillers`、`pickAddOrFullPairs`、`pickAddOrFullDiscards`：分别生成 add 与 full 候选（full 允许拆对，由 full 自身排序决定），把本墩可见分与本次已固定的牌（如短门已跟的同花色牌、已打出的主牌/对子）分数计入本队 40 分台阶；只有闲家且 full 的台阶严格更高才采用 full，庄家方只用 add；`pickBestAddCards` 复用 `fullAddCrossesTier`。短门分支（`index.ts` 与 `followOffSuitThrow`）改用 `selectAddOrFullFillers`。`follow-offsuit.ts` 的 `fillMode` 只返回 `avoid/open/add`，多张副牌填充、含对领出剩余槽、无法匹配牌型垫牌及甩牌短门 fallback 改走候选比较；`helpers.ts` 的 `discardNonTrump` 计入本墩可见分，`padWithDiscards` 第三/四家加分比较 add 与 full（已打固定主牌计入跨档），第二家 open/avoid 不变。对子路径：`selectFollowPairs` 第三/四家加分改用 `pickAddOrFullPairs`（加分优先于 `mustBeat`；add 保持分对优先、独立对优先/保拖拉机结构与第三家安全对优先，full 忽略拖拉机结构），`legacySelectPairSet` 支持忽略拖拉机；`pickTrumpSplitPairs` 分别比较 `splitWithMode('add' | 'full')`，保留 `thirdNoSeize`/第二家 open 与 avoid 顺序；新增 `pickTrumpAddPairs` 统一主牌/无主多张对子排序，用于第四家主牌多对/含对甩牌最终候选与无主多张对子非 P1 加分，无主记牌器避分与 P1 早返回保持原样。P1：`third-pair-add.ts` 新增 `selectThirdPairAddPairs`（分别生成 add/full 对子候选并用 `pickAddOrFullPairs` 比较），`follow-offsuit.ts` P1 对子槽与无对填充、`follow-trump.ts` 的 `pickThirdPairAddTrumpFollow` 对子槽与填充改用同一比较（已选对子计入固定牌）；删除 `addFillMode`、`thirdPairAddMode`、`thirdPairAddModeFromLegacy`。同步更新 STRATEGY.md、README 中英现行刻度说明（ai-latest 维持待重测）与策略指纹注释（镜像 187、扣底调用 7、client 种子局 135 分 / 18 墩）。

**验证（发牌竞技场 probe，只统计实际改牌的发牌）**：A=本提交 ai-latest，B=上一提交 ai-latest 的临时快照；seed `0x0000202612202300`，6 级 2/5/10/Q/K/A，固定 P0，probe 条件为跟牌中闲家且队友当前最大或领出含多张牌；`--probe-check 600` 假阴性 0、影子校验 7081 次不一致 0；实际发牌 300000 副，probe 正向停止（`adoptable=true`，无 B 显著子场景）：

- 受影响发牌 50788 副（16.93%）：A/B/平 = 5839/5022/39927，p̂=0.5080，序贯判定显著（zc=3.134，K=55，decisionLower=0.5011），单侧 99% 下界（名义）0.5029。
- 受影响发牌得分差均值 +0.049（单侧名义 99% 下界 +0.024，显著）。
- 全场景同口径：A/B/平 = 5839/5022/289139，p̂=0.5014，单侧 99% 下界（名义）0.4992；序贯判定（zc=2.728，K=21）。
- 受影响三元组 59735 个：A/B/平 = 6221/5353/48161，胜率 0.5073。
- 受影响三元组均值：净升级 +0.014、得分差 +0.249。
- 改牌 60696 个决策。

**新增 34 项测试、修改 4 项测试**（ai-position-policy.test.ts：新增 21 项；ai-position-follow.test.ts：新增 2 项；ai-tractor-split.test.ts：新增 7 项；ai-third-pair-add.test.ts：新增 4 项；ai-follow.test.ts：修改 1 项；strategy-fingerprint.test.ts：修改 3 项），引擎 291 项 + ai 1367 项 + arena 379 项 + CLI 87 项 + client 256 项 = 2380 项通过。

- **影响文件**：`packages/ai/src/ai-latest/position-policy.ts`、`packages/ai/src/ai-latest/follow-offsuit.ts`、`packages/ai/src/ai-latest/follow-trump.ts`、`packages/ai/src/ai-latest/helpers.ts`、`packages/ai/src/ai-latest/index.ts`、`packages/ai/src/ai-latest/third-pair-add.ts`、`packages/ai/src/ai-latest/STRATEGY.md`、`packages/ai/src/__tests__/ai-position-policy.test.ts`、`packages/ai/src/__tests__/ai-position-follow.test.ts`、`packages/ai/src/__tests__/ai-tractor-split.test.ts`、`packages/ai/src/__tests__/ai-third-pair-add.test.ts`、`packages/ai/src/__tests__/ai-follow.test.ts`、`packages/arena/src/__tests__/strategy-fingerprint.test.ts`、`README.md`

## 2026-12-20 17:56

### 统一 add/full 加分模式判定并清理死分支

**问题**：加分选牌模式（闲家接近 40 台阶 → full，否则 add）的阈值判断在 `fillMode`、短门分支、`selectFollowPairs`、`matchTrumpPattern`、`discardNonTrump` 与 `third-pair-add.ts` 中重复实现；void 分支的第三家对子/拖拉机特判里还保留一段 add/full 三元，但能走到该处时 `canAddPointsWithProvenUnbeatable` 恒为假，实际恒走 open。

**修复**：在 `third-pair-add.ts` 抽出 `addFillMode(ctx, visiblePoints = 0)` 作为唯一阈值判定，上述入口与 `thirdPairAddMode` 统一调用；`index.ts` 该特判删除不可达的 add/full 分支，直接按 open 垫牌。行为不变。

**验证**：
- 行为等价：改动前后 ai-latest 在 deal 竞技场逐决策对比（seed `0x000000000000002a`，4 个庄家位，等级 2/5/10/13，15 副）：720 手、16,740 个决策，改牌 0 次。
- 行为等价：改动前后 ai-latest 在 deal 竞技场逐决策对比（seed `0x0000000000000007`，4 个庄家位，等级 2/5/10/13，15 副）：720 手、17,416 个决策，改牌 0 次。

**无新增测试**，引擎 291 项 + ai 1333 项 + arena 379 项 + CLI 87 项 + client 256 项 = 2346 项通过。

- **影响文件**：`packages/ai/src/ai-latest/third-pair-add.ts`、`packages/ai/src/ai-latest/follow-offsuit.ts`、`packages/ai/src/ai-latest/follow-trump.ts`、`packages/ai/src/ai-latest/helpers.ts`、`packages/ai/src/ai-latest/index.ts`

## 2026-12-20 17:39

### 提取 ai-1219 基线并归档 ai-1108

**问题**：`ai-latest` 在 2026-12-19 之后新增 P1 加分规则，2026-12-19 的「统一避分梯子（含取消 70/75 禁分与单张 5 档位庄家方 40 门）」状态没有冻结基线，无法单独对照；`ai-1108` 已归档要求移除。

**修复**：用 `git archive` 提取 2026-12-19 15:21 的 `ai-latest` 为 `ai-1219`（26 个文件，逐字节保持快照），在 `@poker/ai` 注册 `ai1219` 命名空间，加入竞技场策略与合法性测试（pair 42/43）。其 Elo 为 2026-12-19 实测的 1424：`elo-matches.json` 中三条 ai-latest 边改归 ai-1219；ai-latest 此后有 P1 改动，维持待重测。归档 `ai-1108`：删除快照、导出、适配器、合法性用例与全部 Elo 边，README 中英移入已归档列表；整体竞技场与 deal 竞技场的 `--strategy-b` 默认改为 `ai-1219`，record 可选策略列表同步更新；引用 ai-1108 的测试改用仍存的基线。

**新增 1 项测试、删除 1 项测试、修改 1 项测试**（historical-strategies.test.ts：新增 1 项、删除 1 项；record-e2e.test.ts：修改 1 项），引擎 291 项 + ai 1333 项 + arena 379 项 + CLI 87 项 + client 256 项 = 2346 项通过。

- **影响文件**：`packages/ai/src/ai-1219/`、`packages/ai/src/ai-1108/`（删除）、`packages/ai/src/index.ts`、`packages/arena/src/strategies.ts`、`packages/arena/src/run.ts`、`packages/arena/src/deal-run.ts`、`packages/arena/src/record.ts`、`packages/arena/src/__tests__/historical-strategies.test.ts`、`packages/arena/src/__tests__/deal-arena.test.ts`、`packages/arena/src/__tests__/leg-skip.test.ts`、`packages/arena/src/__tests__/record-e2e.test.ts`、`packages/arena/scripts/elo-matches.json`、`README.md`

## 2026-12-20 17:26

### 第三家领出含对且第二家没盖过时加分（P1）

**问题**：第三家跟队友含对（不含拖拉机）领出时，旧规则只在副牌顶张、主牌最大或已证明不可盖等条件下加分；非顶副牌对子、普通主牌对子、缺门/短门以及手牌可证顶张等大量场景即使能保墩也会不加分或放弃带分出法。

**修复**：新增 P1：第三家、队友当前最大（第二家没盖过）且领出 `pairCount > 0 && !hasTractor` 时视为应加分，覆盖副牌对子/含对甩牌的同花色、缺门、短门及主牌/无主对子与含对甩牌路径。分对优先（10 > K > 5），同分先不盖队友，必要时允许用更大的分对盖过队友；没有合法带分出法时保持原规则。消融比较统一 add 与统一 full 后保留现有 mixed 阈值口径，未采纳强制模式。同步更新 STRATEGY.md、README 中英现行刻度（ai-latest 改待重测）与策略指纹（镜像 oppLevel 185 → 183、client 种子局 140 → 135 分 / 18 墩、扣底调用 7 不变）。

**验证（发牌竞技场，全场景确认）**：A=本提交 ai-latest，B=上一提交 ai-latest 的临时快照；seed `0x202612201002`，6 级 2/5/10/Q/K/A，固定 P0；实际发牌 2500 副，正向停止（`adoptable=true`，无 B 显著子场景）：

- 发牌 A/B/平 = 929/392/1179（改判 1321 副，52.84%），p̂=0.6074，**序贯判定显著（zc=2.955，K=19）**，单侧 99% 下界（名义）0.5845。
- 发牌得分差均值 +2.123（单侧名义 99% 下界 +1.864，显著）。
- 离线录像复核：5,200 手录像中 P1 改牌 5,172 帧，`validateFollow` 非法 0 次。

**新增 5 项测试、修改 10 项测试**（ai-third-pair-add.test.ts：新增 5 项；ai-flush-detector.test.ts：修改 1 项；ai-follow.test.ts：修改 1 项；ai-tractor-split.test.ts：修改 5 项；strategy-fingerprint.test.ts：修改 3 项），引擎 291 项 + ai 1333 项 + arena 379 项 + CLI 87 项 + client 256 项 = 2346 项通过。

- **影响文件**：`packages/ai/src/ai-latest/third-pair-add.ts`、`packages/ai/src/ai-latest/helpers.ts`、`packages/ai/src/ai-latest/follow-offsuit.ts`、`packages/ai/src/ai-latest/follow-trump.ts`、`packages/ai/src/ai-latest/index.ts`、`packages/ai/src/ai-latest/STRATEGY.md`、`packages/ai/src/__tests__/ai-third-pair-add.test.ts`、`packages/ai/src/__tests__/ai-flush-detector.test.ts`、`packages/ai/src/__tests__/ai-follow.test.ts`、`packages/ai/src/__tests__/ai-tractor-split.test.ts`、`packages/arena/src/__tests__/strategy-fingerprint.test.ts`、`README.md`

## 2026-12-20 00:16

### 删除跟牌中的两处防御性分支

**问题**：`secondShouldAvoidFollowing` 保留“队友已大则不避分”判断，但第二家的领出者一定是其对手，该分支不可达；`trickHasNoPoints` 在 `trickPlays` 与 `playCount` 不符时按“有分”退回，但正常上下文由 `buildAIContext` 构造且记录恒完整，这一退回只服务于缺记录的旧兼容上下文。

**修复**：删除上述两处防御性分支。第二家只按手牌张数、已证明不可盖及无主毙牌条件决定是否避分；无分墩判断直接读取完整的 `trickPlays`。更新 `types.ts` 完整性说明，为依赖完整本墩记录的毙牌测试补齐上下文，并删除验证“未知按有分”的测试。实际对局行为不变。

**删除 1 项测试**（ai-position-follow.test.ts：删除 1 项），引擎 291 项 + ai 1328 项 + arena 379 项 + CLI 87 项 + client 256 项 = 2341 项通过。

- **影响文件**：`packages/ai/src/ai-latest/helpers.ts`、`packages/ai/src/ai-latest/no-seize.ts`、`packages/ai/src/ai-latest/types.ts`、`packages/ai/src/__tests__/ai-follow.test.ts`、`packages/ai/src/__tests__/ai-position-follow.test.ts`

## 2026-12-19 15:21

### 取消避分梯子第 3 档的庄家方 40 门

**问题**：统一避分梯子第 3 档（副牌单张 5）在庄家方且闲家得分加本墩可见分 ≥ 40 时跳过本档，改为进入后续档位（可能先垫小主牌或主 A/非分级牌）；该门槛会让庄家方在有单张 5 可垫时仍走更贵的避分方式。

**修复**：删除 `tier3` 的 `gate40` 判断，庄家方与闲家共用第 3 档；`visiblePoints` 字段保留在当前梯子但不再参与选牌。同步更新 STRATEGY.md、position-policy 注释与策略指纹（镜像 oppLevel 183 → 185，扣底调用 7 与 client 种子局 140 分/18 墩不变）。

**验证（发牌竞技场 probe，只统计实际改牌的发牌）**：A=本提交 ai-latest，B=上一提交 ai-latest 的临时快照；seed `0x202612191501`，6 级 2/5/10/Q/K/A，固定 P0，probe 条件为跟牌且手牌含副牌单张 5；`--probe-check 600` 假阴性 0、影子校验一致；`--probe-affected-rate 0.15` 推导 `stepAffected=135`、`maxAffected=10395`、`maxDeals=70000`；实际发牌 30000 副（达到 `min-deals` 时正向停止）：

- 受影响发牌 4533 副（15.11%）：A/B/平 = 582/325/3626，p̂=0.5283，**序贯判定显著（zc=3.172，K=77）**，单侧 99% 下界（名义）0.5111。
- 受影响三元组 5639 个：A/B/平 = 605/342/4692，胜率 0.5233。
- 得分差均值 +0.362（单侧名义 99% 下界 +0.288，显著）；`adoptable=true`，无 B 显著子场景。

**修改 6 项测试**（ai-unified-avoid.test.ts：修改 3 项；strategy-fingerprint.test.ts：修改 3 项），引擎 291 项 + ai 1329 项 + arena 379 项 + CLI 87 项 + client 256 项 = 2342 项通过。

- **影响文件**：`packages/ai/src/ai-latest/avoid-ladder.ts`、`packages/ai/src/ai-latest/position-policy.ts`、`packages/ai/src/ai-latest/STRATEGY.md`、`packages/ai/src/__tests__/ai-unified-avoid.test.ts`、`packages/arena/src/__tests__/strategy-fingerprint.test.ts`

## 2026-12-19 14:02

### 取消 70/75 禁分

**问题**：庄家方（`!isAttacker`）在闲家 75–79 分，或闲家得分加本墩已出分为 70/75 时，`addPointsForbidden` 强制不加分；该规则假设加进去的分可能被闲家赢走，但第三家队友大时多数墩仍由庄家方拿下，禁分会白白放弃安全加分。

**修复**：删除 `addPointsForbidden` 及 `canAddPoints`/`canAddOnTeammateTopLead` 中的禁分调用与判断，庄家方第三家队友大时按原加分条件正常加分；不加分路径仍走 2.5 统一避分梯子。同步更新 STRATEGY.md 与 README 中的 70/75 禁分说明。

**验证（发牌竞技场 probe，只统计实际改牌的发牌）**：A=本提交 ai-latest，B=上一提交 ai-latest 的临时快照；seed `0x202612191204`，6 级 2/5/10/Q/K/A，固定 P0，probe 条件为庄家方跟牌；`--probe-check 600` 假阴性 0、影子校验一致；实际发牌 10000 副：

- 受影响发牌 1165 副（11.65%）：A/B/平 = 204/80/881，p̂=0.5532，**序贯判定显著（zc=3.015，K=11）**，单侧 99% 下界（名义）0.5192。
- 受影响三元组 1315 个：A/B/平 = 216/85/1014，胜率 0.5498。
- 受影响三元组均值：净升级 +0.105、得分差 +4.681。
- 全场景固定样本运行（seed `0x202612191205`）：35000 副检查点 leader=A p̂=0.5073，单侧 99% 下界（名义）0.5011，名义 99% 显著。

**修改 9 项测试**（ai-flush-detector.test.ts：修改 2 项；ai-follow.test.ts：修改 2 项；ai-position-follow.test.ts：修改 1 项；ai-proven-unbeatable.test.ts：修改 1 项；strategy-fingerprint.test.ts：修改 3 项），引擎 291 项 + ai 1329 项 + arena 379 项 + CLI 87 项 + client 256 项 = 2342 项通过。

- **影响文件**：`packages/ai/src/ai-latest/helpers.ts`、`packages/ai/src/ai-latest/follow-offsuit.ts`、`packages/ai/src/ai-latest/index.ts`、`packages/ai/src/ai-latest/STRATEGY.md`、`packages/ai/src/__tests__/ai-flush-detector.test.ts`、`packages/ai/src/__tests__/ai-follow.test.ts`、`packages/ai/src/__tests__/ai-position-follow.test.ts`、`packages/ai/src/__tests__/ai-proven-unbeatable.test.ts`、`packages/arena/src/__tests__/strategy-fingerprint.test.ts`、`README.md`

## 2026-12-19 12:15

### 清理统一避分改造后的旧避分分支与注释

**问题**：提交 3 接入 `selectAvoidPairSlots` 后，`pickStandalonePair` 里仍保留已被提前返回接管的 `thirdTrickLost`/`avoidSecond` 旧避分分支与参数；`position-policy.ts` 中 avoid/forbid 的说明仍写旧类别排序口径。

**修复**：移除 `pickStandalonePair` 的 `thirdTrickLost`/`avoidSecond` 参数与不可达避分分支，保留 beat/add/不盖队友选对逻辑；更新 `position-policy.ts` 注释，明确 avoid/forbid 走 2.5 统一避分梯子（forbid 为旧别名）。无行为变化。

**无新增测试**，引擎 291 项 + ai 1329 项 + arena 379 项 + CLI 87 项 + client 256 项 = 2342 项通过。

- **影响文件**：`packages/ai/src/ai-latest/follow-offsuit.ts`、`packages/ai/src/ai-latest/position-policy.ts`

## 2026-12-19 12:12

### 同花色对槽、主牌领出与吊主单张接入统一避分梯子

**问题**：有主局副牌路径已接入 `selectAvoid`，但无主局副牌、同花色对子/拖拉机槽位、主牌领出（含 NT）与吊主单张仍分散在旧专用选牌器：`pickLosingTrumpSingle`/`pickSecondLosingSingle`/`trumpDumpCompare`、`discardSort(false)`、旧对槽排序与 `tryMatchTractorSlots` 旧补位；王在旧 `forbid` 档排前，与第 9/10 档定义不一致。

**修复**：`selectAvoid` 增加 `pairSlots` 整对模式（跳过副牌整门垫出捷径、不拆对），`helpers.selectAvoidPairSlots` 对独立对走统一梯子、独立对不足时沿用 2.4 的 avoid 结构规则拆拖拉机；`follow-offsuit` 的对子/拖拉机槽位与补位、`follow-trump`/`followNTTrumpLead` 的主牌单张/对子/拖拉机/甩牌避分选牌全部改走 `selectAvoid`（主牌 5–10 档，王永远末档，分等级牌后置），`tryMatchTractorSlots` 的 avoid 补位同改梯子。按计划 0.1，第二家 <=15 张未触发避分的吊主单张属于 open 路径，保留原保结构选牌（`pickSecondOpenTrumpSingle`），不套用避分梯子。删除 `pickLosingTrumpSingle`/`trumpDumpCompare`/`trumpDumpKey` 与剩余 `discardSort(false)` 避分排序。同步更新 STRATEGY.md 2.1–2.5/2.4 与策略指纹（镜像 oppLevel 204 → 183，client 种子局 140 分与扣底调用 7 不变）。

**验证（发牌竞技场，全场景）**：A=本提交 ai-latest，B=上一提交 ai-latest 的临时快照；seed `0x202612191103`，6 级 2/5/10/Q/K/A，固定 P0；实际发牌 2500 副：

- 发牌 A/B/平 = 465/269/1766（改判 734 副，29.4%），p̂=0.5392，**序贯判定显著（zc=2.955，K=19）**，单侧 99% 下界（名义）0.5159。
- 得分差均值 +0.865（单侧名义 99% 下界 +0.678，显著）。

**新增 4 项测试、修改 6 项测试**（ai-follow.test.ts：新增 1 项、修改 4 项；ai-position-follow.test.ts：新增 2 项；ai-unified-avoid.test.ts：新增 1 项；strategy-fingerprint.test.ts：修改 1 项；leg-skip.test.ts：修改 1 项），引擎 291 项 + ai 1329 项 + arena 379 项 + CLI 87 项 + client 256 项 = 2342 项通过。

- **影响文件**：`packages/ai/src/ai-latest/avoid-ladder.ts`、`packages/ai/src/ai-latest/helpers.ts`、`packages/ai/src/ai-latest/follow-trump.ts`、`packages/ai/src/ai-latest/follow-offsuit.ts`、`packages/ai/src/ai-latest/STRATEGY.md`、`packages/ai/src/__tests__/ai-follow.test.ts`、`packages/ai/src/__tests__/ai-position-follow.test.ts`、`packages/ai/src/__tests__/ai-unified-avoid.test.ts`、`packages/arena/src/__tests__/strategy-fingerprint.test.ts`、`packages/arena/src/__tests__/leg-skip.test.ts`

## 2026-12-19 11:13

### 避分选牌统一接入十档梯子

**问题**：避分选牌仍分散在旧实现里：`catOf('avoid')`/`forbid` 九档、`pickDiscards` 贪心、干净替代（`pickCleanFollow`/`pickCleanSameSuitFollow`/`preferCleanLowHand` 整手替换）、R4 `breakPairBeforeLastTier` 开关与 `pickLowestAvoid` 各说各话；同一避分场景在不同路径给出不一致的选牌。

**修复**：把统一纯函数 `selectAvoid` 接入避分选牌路径：`discardNonTrump`/`padWithDiscards`（mode avoid）、`followOffSuitSingle`/`followOffSuitMulti`/`followOffSuitThrow` 的避分与补位选牌、`pickDiscards`/`selectFillers`/`sortDiscards` 的 avoid/forbid、`pickNoSeizeDiscards`（保留可垫池限制与副分上限，整单位消费）以及 0a/0b 的 `wantAdd=false` 垫牌。触发条件与合法性判断保持不变：第二家 ≤15 张、盖不过目标领出且原选择含分时用 `forceAvoid` 重跑同一路径并改走统一梯子（替代旧干净整手替换），`forceAvoid` 同步传入 `trumpKill` 兜底的 `discardNonTrump` 与第二家避分对槽（非分对优先）。梯子修订：第 9 档排除分等级牌，牌面为 5/10/K 的级牌单列后置到普通分牌之后（不参与 5 组优先），档内平局键补有效点数；非分级牌统一归第 8 档（含级牌为 A 时的副级牌 A），第 5–7 档排除级牌。退役旧 `catOf('avoid'/'forbid')` 分支、`unitCompare` avoid 排序、`pickDiscards` avoid 贪心、`pickCleanDiscards`/`pickCleanSameSuitFollow`/`pickCleanFollow`/`preferCleanLowHand`、`breakPairBeforeLastTier` 与 `pickLowestAvoid`；禁分排序与不抢无分墩排序同改走梯子。主牌专用吊主梯子留待后续接入。同步更新 STRATEGY.md 2.1–2.5、README 中英现行刻度待重测与策略指纹（镜像 oppLevel 186 → 204，client 种子局 110 → 140 分，扣底调用仍为 7）。

**验证（发牌竞技场，全场景）**：A=本提交 ai-latest，B=上一提交 ai-latest 的临时快照；seed `0x202612191012`，6 级 2/5/10/Q/K/A，固定 P0；实际发牌 18000 副：

- 发牌 A/B/平 = 3537/3133/11330（改判 6670 副，37.1%），p̂=0.5112，**序贯判定显著（zc=2.955，K=19）**，单侧 99% 下界（名义）0.5026。
- 得分差均值 +0.183（单侧名义 99% 下界 +0.112，显著）。

**新增 2 项测试、修改 19 项测试**（ai-unified-avoid.test.ts：新增 2 项；ai-follow.test.ts：修改 2 项；ai-position-follow.test.ts：修改 7 项；ai-position-policy.test.ts：修改 6 项；ai-proven-unbeatable.test.ts：修改 1 项；ai-tractor-split.test.ts：修改 1 项；strategy-fingerprint.test.ts：修改 2 项），引擎 291 项 + ai 1325 项 + arena 379 项 + CLI 87 项 + client 256 项 = 2338 项通过。

- **影响文件**：`packages/ai/src/ai-latest/avoid-ladder.ts`、`packages/ai/src/ai-latest/position-policy.ts`、`packages/ai/src/ai-latest/helpers.ts`、`packages/ai/src/ai-latest/follow-offsuit.ts`、`packages/ai/src/ai-latest/follow-trump.ts`、`packages/ai/src/ai-latest/index.ts`、`packages/ai/src/ai-latest/utils.ts`、`packages/ai/src/ai-latest/STRATEGY.md`、`packages/ai/src/__tests__/ai-follow.test.ts`、`packages/ai/src/__tests__/ai-position-follow.test.ts`、`packages/ai/src/__tests__/ai-position-policy.test.ts`、`packages/ai/src/__tests__/ai-proven-unbeatable.test.ts`、`packages/ai/src/__tests__/ai-tractor-split.test.ts`、`packages/ai/src/__tests__/ai-unified-avoid.test.ts`、`packages/arena/src/__tests__/strategy-fingerprint.test.ts`、`README.md`

## 2026-12-19 09:56

### 新增统一避分选牌器纯函数与分档测试

**问题**：避分选牌分散在多套旧实现里（`catOf('avoid')` 九档、`pickDiscards` 贪心、干净替代、R4 开关、吊主专用梯子等），口径互不一致；需要一套分档明确的统一选牌器作为后续接入的基础。

**修复**：新增 `avoid-ladder.ts` 纯函数 `selectAvoid(pool, need, ctx, opts)`，按计划实现十档梯子：副牌非分单张（有主局整门纯单张/整门 0 分无拖拉机循环、逐张留门保护；无主局统一 NT key）、副牌非分对牌（拆对留大、整单位精确覆盖）、副牌单张 5（仅在第 3 档最多一张、庄家方 40 门）、副牌无分拖拉机、主牌 A 以下单张/对子/拖拉机、主牌 A 或非分级牌、分牌字典序（5 组先于 10/K、副牌先于主牌、单张先于整对先于拆对、非常主先于常主、10 先于 K）、小王先于大王；所有比较器带 SHCD → id 平局键，支持 `wholeUnitsOnly` 不拆对模式。本次仅新增纯函数与测试，不接入任何策略路径（无行为变化）。

**新增 43 项测试**（ai-unified-avoid.test.ts：新增 43 项），引擎 291 项 + ai 1323 项 + arena 379 项 + CLI 87 项 + client 256 项 = 2336 项通过。

- **影响文件**：`packages/ai/src/ai-latest/avoid-ladder.ts`、`packages/ai/src/__tests__/ai-unified-avoid.test.ts`

## 2026-12-14 22:46

### 发牌竞技场 probe 改用受影响发牌时钟，停止改为双指标判据

**问题**：probe 此前按总副数检查点做序贯判定，而实际判定单位是随机的受影响发牌数（`N(t_k)`），检查点与统计时钟错位；停止只看净升级单一指标，得分差恶化不会提前止损；子场景表沿用双侧显著性，且没有把「存在 B 显著子场景」纳入结论与采纳判断。带 probe 时还需要手动同时调 `--max-deals` 与受影响样本上限。

**修复**：probe 判定改为受影响发牌固定网格 `{s, 2s, …, n_max}`：仅用恰好前 `k·s` 个受影响发牌的精确前缀（按发牌顺序重放逐副 `ProbeDealRecord` 的场景增量），未攒满一个 step 不判定、跨多个 step 保守顺序评估、零散余数不单独判定但在计划前缀触发后加入复判仍满足才停。预算由 `--probe-affected-rate Q` 推导（`s = max(50, round(0.9·Q·stepDeals))`、`n_max`、`maxDeals`），显式 `--probe-step-affected`/`--probe-max-affected`/`--max-deals` 优先；`--max-deals` 与 `--probe-max-affected` 任一到达即停。停止判据全场景与 probe 共用：正向 = 净升级 A 显著（序贯 zc）且得分差 A 正向显著（单侧名义 99%）；任一 B 显著（净升级 zc 或得分差单侧名义）早停报有害。子场景净升级/得分差两张表改为单侧名义 99%，报告与 JSON 标出 B 显著子场景并置 `adoptable=false`。probe 触发停止时报告用受影响发牌口径，全局停止用全场景；同一检查点两者都触发时全局优先。逐副 probe 记录只在 worker 传输 JSON 中保留，最终 JSON 不输出。

**新增 29 项测试、修改 1 项测试**（probe-clock.test.ts：新增 12 项；deal-criteria.test.ts：新增 5 项；deal-ladder.test.ts：新增 6 项、修改 1 项；deal-report.test.ts：新增 4 项；deal-arena.test.ts：新增 2 项），引擎 291 项 + ai 1280 项 + arena 379 项 + CLI 87 项 + client 256 项 = 2293 项通过。

- **影响文件**：`packages/arena/src/deal-criteria.ts`、`packages/arena/src/probe-clock.ts`、`packages/arena/src/deal-arena.ts`、`packages/arena/src/deal-ladder.ts`、`packages/arena/src/deal-report.ts`、`packages/arena/src/deal-run.ts`、`packages/arena/src/__tests__/deal-criteria.test.ts`、`packages/arena/src/__tests__/probe-clock.test.ts`、`packages/arena/src/__tests__/deal-ladder.test.ts`、`packages/arena/src/__tests__/deal-report.test.ts`、`packages/arena/src/__tests__/deal-arena.test.ts`、`README.md`、`.claude/skills/deal-arena-probe/SKILL.md`

## 2026-12-12 14:40

### 竞技场 until-significant 改为自适应：pilot/M 复估与 p_min 反解上限

**问题**：旧 `--until-significant` 去掉最小样本、不设独立上限，既可能在样本很少时就停下，也可能在效应不可分辨时空跑到 `--max-*`；没有 p̂ 下限，无法把「效应太小」与「样本不够」分开，运行预算也不可知。

**修复**：重写自适应流程。pilot（第一个可能检查点）判一次序贯显著，未显著时按实际 p̂ 推算 requiredPilot：≤ M 才启用 pilot→M 之间的检查，否则跳过；到 M 未显著且领先方 p̂ < p_min 立即停（futility-rate「无法分辨」），否则目标 T′ = 不小于 min(2×required, C) 的最小可能检查点，跑到 T′/C 仍未显著则停（adaptive-max / cap）。C 由 `--min-effect`（默认 0.002，p_min = 0.502）反解：先用名义 z 估算 required，再按可能检查点集校准 zc → required → C 做固定点迭代；对局 C 取 lcm(step, 100) 的倍数，发牌取 step 倍数并单独保留 M 为可能检查点。zc 只按可能检查点全集校准一次，运行期跳过检查不改变边界。

CLI 语义：`--until-significant` 不再与 `--pairs` / `--min-deals` 互斥（它们成为 M）；不再接受 `--max-matches` / `--max-deals`（上限由 δ 反解），probe 第一版与自适应互斥。新增 `--min-effect`。JSON `meta.significance` 增加 mode/minEffect/pMin/cap/capIterations/capConverged/capApproximate/possibleCheckpoints/pilot/futility/adaptiveTarget，outcome 增加 stopReason/cap/pMin/adaptiveTarget/looksTested/testedAt；启动、pilot、M 与结束行打印 C/K/zc 与停止原因。普通模式（不带 `--until-significant`）行为不变。

dev 脚本扩展 `calibrate-sequential.ts --cap-effect`：默认 δ=0.002 时综合 C=826000 场 / K=826 / zc=3.6337，发牌 C=724000 副 / K=725 / zc=3.4022，均 4 次迭代收敛；在固定边界上做 N=100k 蒙特卡洛，经验越界率 0.809% / 0.838%（目标 1%）——网格离散化使边界偏保守，FWER 仍 ≤1%。

**新增 35 项测试**（adaptive-cap.test.ts：新增 12 项；until-significant.test.ts：新增 14 项；deal-ladder.test.ts：新增 5 项；sequential-cli-e2e.test.ts：新增 4 项），引擎 291 项 + ai 1280 项 + arena 351 项 + CLI 87 项 + client 256 项 = 2265 项通过。

- **影响文件**：`packages/arena/src/adaptive-cap.ts`、`packages/arena/src/until-significant.ts`、`packages/arena/src/run.ts`、`packages/arena/src/deal-ladder.ts`、`packages/arena/src/deal-run.ts`、`packages/arena/src/progress.ts`、`packages/arena/scripts/calibrate-sequential.ts`、`packages/arena/src/__tests__/adaptive-cap.test.ts`、`packages/arena/src/__tests__/until-significant.test.ts`、`packages/arena/src/__tests__/deal-ladder.test.ts`、`packages/arena/src/__tests__/sequential-cli-e2e.test.ts`、`README.md`、`CLAUDE.md`、`.claude/skills/deal-arena-probe/SKILL.md`

## 2026-12-12 12:52

### 竞技场序贯显著性：按 K 校准常数边界，展示与判定分离

**问题**：两个竞技场此前每次检查都用固定的 99% Wilson 边界判断显著。计划内会检查 K 次，固定边界使整体假阳性远高于名义值：H0 蒙特卡洛（R=200k，固定种子）实测综合竞技场约 7.7%（双侧）、deal 约 3.9%（leader 两方向合计）；同时「序贯显著」与展示的名义下界可能互相矛盾。deal 只关心「胜率 > 0.5」的单侧声明，展示却用双侧口径。

**修复**：新增 `sequential.ts`。按真实循环生成可停检查点（综合按 100 场批次与 `stepMatches`/上限；deal 按 `stopAt=min(nextSignificance,minBoundary,maxDeals)`），用标准化 τ 递推（`Z_{k+1}|Z_k ~ N(ρZ_k,1−ρ²)`、ρ=√(t_k/t_{k+1})，192 格单元质量、二分解边界）校准常数边界 `zc`；`zc=max(校准值, nominalZ)`，K=1 退化为名义分位。综合用双侧 99%（整体 1%，每方向 0.5%），deal 用单侧 99%（每方向 1%，A/B 对称）：默认网格 zc 分别为 3.316 / 2.821，`--until-significant` 为 3.420 / 2.889，上限 200k 场 / 20k 副为 3.409 / 2.955，probe 正式配置（10k..20k）为 2.737。复核脚本 `calibrate-sequential.ts --arena all --check`：经验越界率 0.958% / 1.007%（目标 1%，3 MCSE 内），legacy z=2.576 为 7.68% / 1.96%。

停止、verdict、probe 早停、动态目标推算与 JSON `significant` 改用 zc；p̂ 与区间仍按名义 z 展示，deal 报告改为「单侧 99% 下界（名义）」并另起「序贯判据」行，场景表/小局分析/三元组诊断标「（名义）」并加脚注。JSON 新增 `meta.significance`（method/alphaOneSided/sides/nominalZ/looks/zc/checkpoints/history/approximate）与 outcome 的 `decisionZ/decisionLower/looks/nominalZ`；deal 的 probe `dealSignificance` 带判定字段、`tripleSignificance` 标 `basis:"nominal"`；检查点文档写入 zc/K。两次运行的事后合并不进主线：仍是临时条件分析（K-only，标 nominal 并写实际 FPR），不新增 CLI。

**新增 31 项测试**（sequential.test.ts：新增 23 项；sequential-cli-e2e.test.ts：新增 2 项；deal-ladder.test.ts：新增 4 项；probe.test.ts：新增 1 项；deal-report.test.ts：新增 1 项），引擎 291 项 + ai 1280 项 + arena 316 项 + CLI 87 项 + client 256 项 = 2230 项通过。

- **影响文件**：`packages/arena/src/sequential.ts`、`packages/arena/src/significance.ts`、`packages/arena/src/probe.ts`、`packages/arena/src/deal-ladder.ts`、`packages/arena/src/run.ts`、`packages/arena/src/deal-run.ts`、`packages/arena/src/deal-report.ts`、`packages/arena/src/progress.ts`、`packages/arena/scripts/calibrate-sequential.ts`、`packages/arena/src/__tests__/sequential.test.ts`、`packages/arena/src/__tests__/sequential-cli-e2e.test.ts`、`packages/arena/src/__tests__/deal-ladder.test.ts`、`packages/arena/src/__tests__/probe.test.ts`、`packages/arena/src/__tests__/deal-report.test.ts`、`README.md`、`CLAUDE.md`

## 2026-12-11 00:00

### 竞技场目标改为固定间隔重估 + 33% 死区

**问题**：进度目标（预计场数/发牌数）此前在对局竞技场每次显著性检查（默认每 1000 场）都按当前 p̂ 重算，且升也降。推算所需样本 n* ∝ 1/(p̂−0.5)²，p̂ 的抽样噪声会成比例放大目标，长跑中几乎每个检查点都在变，进度与 ETA 失去可预测性；发牌竞技场则只在跑到当前目标时重算，两个竞技场的更新规则也不一致。

**修复**：抽出 `reviseTarget` 纯函数供两个竞技场共用。最小样本后的第一次检查先重估，之后每 5 个显著性检查点（默认 5k 场/副）重估一次；候选按 `step` 向上取整并钳制到上限，只有候选相对当前显示目标变化超过 ±33% 才采纳（死区）；候选因 p̂ ≤ 0.5 或超过上限而落在上限时直接采纳；当前样本已跑满目标时在下一次检查立即重估，避免进度超过 100%。目标只影响进度/ETA，停止条件不变。

发牌竞技场的内层循环改为以「下一个检查点」为界，目标变为纯显示状态；最小样本边界仍是额外的检查/停止点，显著但未满最小样本时恰在下限停止，不等下一个 step 检查点。probe 的改牌目标走同一死区闸门。

**新增 13 项测试、修改 1 项测试**（target.test.ts：新增 9 项；deal-ladder.test.ts：新增 4 项、修改 1 项），引擎 291 项 + ai 1280 项 + arena 285 项 + CLI 87 项 + client 256 项 = 2199 项通过。

- **影响文件**：`packages/arena/src/target.ts`、`packages/arena/src/run.ts`、`packages/arena/src/deal-ladder.ts`、`packages/arena/src/deal-run.ts`、`packages/arena/src/__tests__/target.test.ts`、`packages/arena/src/__tests__/deal-ladder.test.ts`

## 2026-12-10 21:48

### 提取 ai-1128 基线并归档 ai-1115

**问题**：`ai-latest` 在 2026-11-28 之后又有多项策略改动，2026-11-28 的「第二家干净避分」状态没有冻结基线，无法单独对照；`ai-1115` 已是最旧的存量基线。

**修复**：用 `git archive` 提取 2026-11-28 10:47 的 `ai-latest` 为 `ai-1128`（25 个文件，逐字节保持快照），在 `@poker/ai` 注册 `ai1128` 命名空间，加入竞技场策略与合法性测试（pair 40/41）。其 Elo 为 2026-11-28 实测的 1396：`elo-matches.json` 中三条 ai-latest 边改归 ai-1128；ai-latest 此后还有改动，维持待重测。归档 `ai-1115`：删除快照、导出、适配器、合法性用例与全部 Elo 边，README 中英移入已归档列表；整体竞技场与 deal 竞技场的 `--strategy-b` 默认改为 `ai-1128`。

**新增 1 项测试、删除 1 项测试**（historical-strategies.test.ts：新增 1 项、删除 1 项），引擎 291 项 + ai 1280 项 + arena 272 项 + CLI 87 项 + client 256 项 = 2186 项通过。

- **影响文件**：`packages/ai/src/ai-1128/`、`packages/ai/src/ai-1115/`（删除）、`packages/ai/src/index.ts`、`packages/arena/src/strategies.ts`、`packages/arena/src/run.ts`、`packages/arena/src/deal-run.ts`、`packages/arena/src/record.ts`、`packages/arena/src/__tests__/historical-strategies.test.ts`、`packages/arena/scripts/elo-matches.json`、`README.md`

## 2026-12-10 00:12

### Deal 竞技场 probe：目标按改牌子集推算，场景表改用改牌发牌作分母

**问题**：probe 模式下进度目标与 ETA 仍按总胜率推算。改动只影响一小部分发牌时，总 p̂ 被稀释到接近 0.5，目标基本直接顶到上限，进度条对实际早停点没有信息量；sticky 行的 probe 数据只有一行后缀，报告的两张场景表也仍按全部发牌统计，验收判据不显眼。

**修复**：进度、早停提示与报告头的「有效发牌」统一改为「发牌」。进度行改为固定每 100 副刷新一次（与整体竞技场一致），`--step-deals`（显著性检查间隔与目标取整粒度）默认由 250 改为 1000。probe 模式 sticky 行成对展示「改牌/全局」的 leader、p̂ 与 99% CI 下界（尚无实际改牌时改牌侧记 `—`），目标与 ETA 改用 `requiredMatchesForSignificance` 求改牌发牌所需样本，再按受影响率换算回总发牌数并钳制在 `[minDeals, maxDeals]`；目标调整行改用 probe 文案。

`DealStats` 新增 `probeScenarios`，三元组记录 `changedAB/changedBA`。probe 模式报告的两张场景表只收「本场景内相关 A 腿实际改牌」的发牌作分母，分子仍是该副原本的多数决/均值，核心行与 `probe.dealA/B/draw` 逐数一致；小局分析与全局指标保持全样本。报告头部新增 probe 结论区，总胜率结论降为辅助。`probeScenarios` 纳入 worker merge 与 JSON 往返；README 中英同步。

**新增 8 项测试、删除 1 项测试**（deal-arena.test.ts：新增 2 项；deal-ladder.test.ts：新增 5 项、删除 1 项；deal-report.test.ts：新增 1 项），引擎 291 项 + ai 1280 项 + arena 272 项 + CLI 87 项 + client 256 项 = 2186 项通过。

- **影响文件**：`packages/arena/src/deal-arena.ts`、`packages/arena/src/deal-ladder.ts`、`packages/arena/src/deal-report.ts`、`packages/arena/src/deal-run.ts`、`packages/arena/src/__tests__/deal-arena.test.ts`、`packages/arena/src/__tests__/deal-ladder.test.ts`、`packages/arena/src/__tests__/deal-report.test.ts`、`README.md`

## 2026-12-08 19:40

### workers.ts 注释去掉本机实测数据

**问题**：`packages/arena/src/workers.ts` 的默认 worker 数说明引用了某一台机器的实测数据，对其他机器不具普适性。

**修复**：改为通用表述——超线程不带来线性吞吐，worker 数超过物理核数通常更慢；默认值不变。

**无新增测试**，引擎 291 项 + ai 1280 项 + arena 265 项 + CLI 87 项 + client 256 项 = 2179 项通过。

- **影响文件**：`packages/arena/src/workers.ts`

## 2026-12-07 23:54

### 新增领出优先级 0d：整手副牌冒险甩（次顶张、纯对 ≥7）

**问题**：整手同门副牌时，通用 12 只在 `validateThrow` 保证能甩时才整手甩出；K/A 单张为主的 ≤5 张小手（样本以「一对 + K/A 单张」的 3 张为主）实际甩牌成功率约 86%，但常被庄1/通用2/3/4 抢先拆成单张或对子，失去一墩出完、直接结束本局的机会。

**修复**：新增领出优先级 0d，插在 0c 之后、庄1 之前。整手同一门副牌、牌型为甩、张数 2–5 时直接整手甩出，单张成分必须均 ≥ 该门次顶张（常规 K；等级 A/K 时 Q）；纯对子手（无单张成分）要求每个对子成分 ≥7；非 A/K 等级、最小单张为 Q 的档还要求该门初始 ≥9 张（当前整手 + 我已打出的该门，只取张数聚合，不读具体出牌、对手出牌或底牌）。纯单张 2 张与次顶张档不设初始门槛。不要求 `validateThrow` 必胜；甩牌失败仍由引擎罚分并强制出最小受阻子牌型。

**验证（发牌竞技场 probe，只统计实际改牌的发牌）**：A=本提交 ai-latest，B=上一提交 ai-latest 的临时快照；seed `0x20261209d0d0000b`，6 级 2/5/10/Q/K/A，固定 P0，probe 条件为全部 0d 候选（领出时整手 2–5 张同门非主）；实际发牌 20 000 副：

- 受影响发牌 1 075（5.4%）：A/B/平 = 193/71/811，p̂=0.5567，**99% Wilson 下界 0.5175 > 0.5，显著**。
- 受影响三元组 1 137 个：A/B/平 = 196/73/868，胜率 0.5541。
- 受影响三元组均值：净升级 +0.123、得分差 +5.04。
- 全场景同口径：A/B/平 = 193/71/19 736（n=20 000），pA=0.5030，99% Wilson 下界 0.4939。

**新增 10 项测试、修改 1 项测试**（lead-general-ladder.test.ts：新增 10 项；strategy-fingerprint.test.ts：修改 1 项），引擎 291 项 + ai 1280 项 + arena 265 项 + CLI 87 项 + client 256 项 = 2179 项通过。

- **影响文件**：`packages/ai/src/ai-latest/generic-lead.ts`、`packages/ai/src/ai-latest/utils.ts`、`packages/ai/src/ai-latest/lead.ts`、`packages/ai/src/ai-latest/STRATEGY.md`、`packages/ai/src/__tests__/lead-general-ladder.test.ts`、`packages/arena/src/__tests__/strategy-fingerprint.test.ts`、`README.md`

## 2026-12-06 22:56

### 领出优先级 0c 增补：整手同一门副牌一墩打完

**问题**：0c 只处理手牌全主；残局手牌全部是同一门副牌、该门已明确无人能跟或盖过时，仍按通用阶梯拆成单张/对子逐墩打，把本可一墩结束的局面拖成多墩。

**修复**：0c 增加第二支整手牌（`tryLeadWholeSuitDump`）：手牌 ≥2 张且全部是同一门副牌时，满足任一证据就整手一次领出——上一墩由自己领该门并赢下、三家都跟不满领出张数（`detectDrainedSuit`，与 0a 同口径）；或无主局长花色记忆：扣掉 `knownOutOfPlay`（已出牌 + 庄家底牌）后，最坏手盖不过整手（`validateThrow`），即未见牌盖不过自己手牌。长花色证据仅无主；有主局只认上一墩证据（与领出层的长花色口径一致）。整手副牌**不套 0a 的 0 对/1 对门槛**：整手都是这一门时，0a 门槛决定的只是同一批牌何时打出，本档直接一墩打完；有主局被主牌毙的风险不在这条判据里拦截，与 0a/0b 的既有处理一致。1 张仍走原有单张档。

**验证（发牌竞技场 probe，只统计实际改牌的发牌）**：A=本提交 ai-latest，B=上一提交 ai-latest 的临时快照；seed `0x20261209c0c00073`，6 级，固定 P0，probe 条件为整手同一门非主牌领出；`--probe-check 600` 假阴性 0、影子校验一致；实际发牌 35 500 副：

- 受影响发牌 555（1.56%）：A/B/平 = 90/28/437，p̂=0.5559，**99% Wilson 下界 0.5012 > 0.5，显著**。
- 受影响三元组 579 个：A/B/平 = 93/30/456，胜率 0.5544。
- 受影响三元组均值：净升级 +0.123、得分差 +4.25。
- 全场景同口径：A/B/平 = 90/28/35 382（n=35 500），pA=0.5009，99% Wilson 下界 0.4940。

**新增 35 项测试**（ai-flush-detector.test.ts：新增 35 项），引擎 291 项 + ai 1270 项 + arena 265 项 + CLI 87 项 + client 256 项 = 2169 项通过。

- **影响文件**：`packages/ai/src/ai-latest/flush-detector.ts`、`packages/ai/src/ai-latest/suit-memory.ts`、`packages/ai/src/ai-latest/lead.ts`、`packages/ai/src/ai-latest/STRATEGY.md`、`packages/ai/src/__tests__/ai-flush-detector.test.ts`、`README.md`

## 2026-12-06 19:06

### 残局手牌全主且三家已无主时整手甩出，一墩结束本局

**问题**：残局手牌全主时，领出仍按通用阶梯每墩只出一对或一张主牌。只要上一墩自己领主牌时三家跟不满主牌张数，三家此后就已无主，剩下的主牌无人能盖；逐墩领出把本可一墩打完的局面拖成多墩。

**修复**：新增领出优先级 0c。上一墩由自己领出全主牌并赢下、三家实出主牌张数 < 领出张数，或无主局 NT 记牌器推出三家最大可能主牌数均为 0，且自己手牌全为 ≥2 张主牌时，整手一次领出。三家无主 ⇒ 甩牌必然合法且必赢；四家手牌数相同，本墩打完同时清空，本局立即结束。1 张主牌仍走原有单张档；底牌倍率只在闲家赢下末墩时变化（原本可能用单张抠底，改后按整手最大子牌型计）。

**验证（对局竞技场，性能口径；显著性豁免，胜率不得低于 0.5）**：A=本提交 ai-latest，B=上一提交 ai-latest 的临时快照；seed `0x20261206c0c00001`，固定 3 000 场（1 500 对决，88 922 小手）。胜率 A/B/平 = 1 500/1 500/0，p̂=0.5000，99% Wilson 下界 0.5000；同策略对测 A=A 1 558 318 墩（17.5245 墩/手）、B=B 1 564 844 墩（17.5979 墩/手），−0.0734 墩/手（−0.42%）；触发频率 0c 560 次 / 400 场（11 698 手），4.79%。

- 发牌竞技场粗筛：seed `0x20261206d0d00001`，6 级 × 固定 P0，2 500 副；A/B/平 = 0/0/2 500（pA=0.5000，改判发牌占比 0），共 45 000 小局 / 788 279 墩。

**新增 47 项测试**（ai-flush-detector.test.ts：新增 47 项），引擎 291 项 + ai 1235 项 + arena 265 项 + CLI 87 项 + client 256 项 = 2134 项通过。

- **影响文件**：`packages/ai/src/ai-latest/flush-detector.ts`、`packages/ai/src/ai-latest/lead.ts`、`packages/ai/src/ai-latest/STRATEGY.md`、`packages/ai/src/__tests__/ai-flush-detector.test.ts`、`README.md`

## 2026-12-06 12:18

### 吊主单张：A 以上非分主牌按有效点数升序垫出

**问题**：吊主单张盖不过时，`pickLosingTrumpSingle` 用 `discardSort(false)` 按原始点数选牌；A/王/级同属非分牌时，级牌（rank 为等级）被降到最后，实际先垫小王、大王，再垫级牌。有效点数顺序是 主 A < 副级牌 < 主级牌 < 小王 < 大王，旧顺序在必输墩上先浪费王/级牌，保留的控制力更差。等级为 5/10/K 时级牌本身是分牌，不能简单并入“A 以上升序”，否则会拿 10 分/5 分的级牌去换 0 分的王。

**修复**：当首选落在 A 以上主牌时，只在**非分** A 以上中按有效点数从小到大重排（主 A < 副级牌 < 主级牌 < 小王 < 大王）；等级 5/10/K 的级牌仍按分牌排在非分牌之后。无主局由 `trumpSuit !== null` 守卫保持原行为；A 以下非分档、保对例外与其余调用点不变。

**验证（发牌竞技场 probe，只统计实际改牌的发牌）**：A=本提交 ai-latest，B=上一提交 ai-latest 的临时快照；seed `0x20261206c3330003`/`0x20261206d4440002`，6 级 2/5/10/Q/K/A，固定 P0；实际发牌 53 750 副：

- seed `0x20261206c3330003`：发牌 20 000 副，受影响发牌 3 863 副。
- seed `0x20261206d4440002`：发牌 33 750 副，受影响发牌 6 593 副。
- 合并后的受影响发牌 10 456：A/B/平 = 781/475/9 200，p̂=0.5146，**99% Wilson 下界 0.5020 > 0.5，显著**。
- 合并后的受影响三元组 12 066 个：胜率 0.5129。
- 合并后的受影响三元组均值：净升级 0.027、得分差 0.92。
- 等级 10/K 的得分差分别为 +250/+140。

**新增 10 项测试、修改 1 项测试**（ai-follow.test.ts：新增 10 项；strategy-fingerprint.test.ts：修改 1 项），引擎 291 项 + ai 1188 项 + arena 265 项 + CLI 87 项 + client 256 项 = 2087 项通过。

- **影响文件**：`packages/ai/src/ai-latest/follow-trump.ts`、`packages/ai/src/ai-latest/STRATEGY.md`、`packages/ai/src/__tests__/ai-follow.test.ts`、`packages/arena/src/__tests__/strategy-fingerprint.test.ts`、`README.md`

## 2026-12-05 22:38

### 新增「退出当前游戏」与「开始新游戏」：右上角常驻按钮

**问题**：对局中没有回到设置界面的入口，且 dev server 的单槽快照会在刷新时恢复当前局；整场结束后也没有开新局的按钮，刷新只会回到终局画面。此前只有调试菜单里的临时重开实现，没有上线。

**修复**：右上角新增常驻一级按钮，调试菜单在上、按钮在下（绝对定位零布局影响；调试关闭时按钮独占右上角）。对局中显示「🚪 退出当前游戏」：首点变为「⚠ 确认退出？当前对局数据将清空」，5 秒内再点执行 `quitGame()`；5 秒未确认或整场结束（`matchOver`）时自动复位。`quitGame()` 停止 AI 托管、对局代际号 +1（作废全部延迟链：发牌、AI 出牌、墩结算、局末续局、托管选牌、恢复续链）、清空牌局/等级/局数并 `mode='setup'`；AI 配置、调试、自动抢庄保留，设置面板以本局设置为初值。persistence 检测到 `playing → setup` 时向 dev server 发 DELETE 清空单槽快照，退出后刷新不会复活旧局。整场结束后按钮变「🔄 开始新游戏」，单击用本局设置从等级 2 重开、停留牌局视图，不再提示。代际守卫经变异验证：移除 `later()` 的 generation 判断后，「退出后立即开新局」测试失败（牌堆只剩 78 张唯一牌）。

**验证**：`npm run typecheck` / `npm run test:all` / `npm run build -w packages/client` 全绿；`layout-regression` 横版与竖版 6 个阶段全部组件 ≤1px 位移（新按钮为绝对定位覆盖层，不计入基线）；Chrome 1280×720 E2E：按钮文案/二次确认/5 秒复位正确，二次点击回设置且调试开关保留，DELETE 清槽后刷新仍在设置界面，非调试模式按钮仍可见，注入 `matchOver` 后变「开始新游戏」且单击从等级 2 重开，无页面错误。

**新增 4 项测试**（gameStore.test.ts：新增 2 项；persistence.test.ts：新增 2 项），引擎 291 项 + ai 1178 项 + arena 265 项 + CLI 87 项 + client 256 项 = 2077 项通过。

- **影响文件**：`packages/client/src/store/gameStore.ts`、`packages/client/src/store/persistence.ts`、`packages/client/src/components/game/GameTable.tsx`、`packages/client/src/components/game/GameTable.css`、`packages/client/src/components/game/SetupPanel.tsx`、`packages/client/src/App.tsx`、`packages/client/vite.config.ts`、`packages/client/src/__tests__/gameStore.test.ts`、`packages/client/src/__tests__/persistence.test.ts`

## 2026-12-05 21:20

### 新增 AI 托管

**问题**：人类座位在亮主、扣底、出牌阶段都要逐手操作；没有把手牌暂时交给 AI 的入口，离开或只想看牌时无法让 AI 代打本小局。

**修复**：本地人类座位新增「AI 托管」。按钮固定在 `table-actions` 右缘锚点、亮主倒计时下方（两者合计 48px，绝对定位零布局影响），发牌到出牌阶段全程可见；局末结算不显示（此时托管已自动关闭），观战模式不显示。开启后本地座位与 AI 座位同源决策：发牌期逐张评估亮主（含无主；自动抢庄让路），亮主期一次性补评，扣底用 `aiChooseBottomCards` 选 8 张，出牌复用 `aiLeadPlay`/`aiFollowPlay`，执行统一走 `applyAiPlay`（甩牌失败回退/罚分、末墩停留、debug 理由日志与 AI 座位一致）。出牌与扣底先一次性选中 AI 决策的全部牌（同「建议出牌」），停留 0.8s 再落桌；上一家落牌后 0.3s 开始选牌，托管回合约 1.1s。托管中「建议出牌」「建议扣底」「出牌/跟牌/扣底」与亮主胶囊灰显不可点但保留，「回看上墩」「查看底牌」可点；手牌点击关闭，避免覆盖 AI 选牌，但不可出的牌仍按可出集合灰显，跟牌必出牌仍直接选中并锁定（随后由托管决策的完整选牌覆盖）。再次点击「取消托管」清除待执行动作与选牌。小局结束（RoundEnd 终态）自动写回 custody=false，下一局需重新手动开启；局内刷新由快照恢复 custody 并续接当前阶段的托管动作（发牌逐张亮主、亮主期补评、扣底、出牌），切换托管绕过节流立即落盘。

**验证**：浏览器实测 1280×720：亮主阶段倒计时 24px（438..462）在上、托管 chip 22px（464..486）在下，同锚点 916..980，与亮主面板（452..828）、主按键行（498..782）无重叠；无倒计时时 chip 仍在 464..486，debug 行 486..516、手牌顶 524。托管中出牌键与建议键灰显，回看上墩、查看底牌可点；不可出的牌保持灰显，跟牌必出牌（♣5 对子）直接选中；托管座位先选中 AI 决策的牌、0.8s 后落桌；局末结算不显示托管按钮。`layout-regression` 横/竖各 6 阶段重新生成基线：5 个进行中阶段新增 custody-btn（横版 916..980×464..486、竖版 644..708×777..799），局末场景无此元素，其余 41 个组件位移 0。`npm run typecheck` / `npm run test:all` / `npm run build -w packages/client` 全绿。

**新增 7 项测试**（gameStore.test.ts：新增 5 项；persistence.test.ts：新增 2 项），引擎 291 项 + ai 1178 项 + arena 265 项 + CLI 87 项 + client 252 项 = 2073 项通过。

- **影响文件**：`packages/client/src/store/gameStore.ts`、`packages/client/src/store/persistence.ts`、`packages/client/src/components/game/GameTable.tsx`、`packages/client/src/components/game/PlayerHand.tsx`、`packages/client/src/components/game/ActionBar.tsx`、`packages/client/src/components/game/GameTable.css`、`packages/client/src/__tests__/gameStore.test.ts`、`packages/client/src/__tests__/persistence.test.ts`、`packages/client/scripts/layout-regression.ts`、`packages/client/scripts/layout-baseline.json`、`packages/client/scripts/layout-baseline-portrait.json`

## 2026-12-05 15:31

### 窗口足够大时画布整块放大

**问题**：画布缩放封顶 1×（只缩不放），1280×800、1920×1080 等大窗口下画布两侧留白，界面不随可用空间变大。

**修复**：新增 `renderScale`：取名义比例（`layoutScale`，≤1×）与整幅画布铺满比例的较大者。窗口够大时整块放大；整幅放不下时保持现状，不因想放大而缩小。竖版放大要求整幅画布（含顶部信息带）放得下（786×scale ≤ 窗口高），因此放大不会让核心区之上的信息带露出变少；高度不足 786 的窗口不放大，与改前一致。朝向判据不变，仍用名义 ≤1× 比例。`App` 渲染与 `WindowSizeWarning` 的百分比改用 `renderScale`；`canvas-space` 尺寸取整，避免恰好铺满时出现 1px 滚动条。

**验证**：浏览器实测 1620×1080 → 横版 1.5×（画布 1620×1080 铺满）、1920×1080 → 横版 1.5×（居中，两侧各 150）、900×900 → 竖版 1.145×（整幅 824×900，顶部信息带完整、无滚动）、1000×1200 → 竖版 1.389×（整幅 1000×1092、无滚动）、1024×768 → 竖版 1×（整幅高 786 > 768，保持 18px 滚动，与改前一致）、720×1280 → 竖版 1×；Chrome 在 1.5×/2×、DPR1/2 下文字、牌面与 emoji 均由浏览器按缩放后尺寸重新栅格化，清晰无位图放大模糊；`layout-regression` 横/竖两个基线视口仍为 1×、复查通过；`npm run typecheck` / `npm run test:all` / `npm run build -w packages/client` / `ui-smoke` 全绿。

**新增 3 项测试**（canvasScale.test.ts：新增 3 项），引擎 291 项 + ai 1178 项 + arena 265 项 + CLI 87 项 + client 245 项 = 2066 项通过。

- **影响文件**：`packages/client/src/components/canvasViewport.ts`、`packages/client/src/App.tsx`、`packages/client/src/components/WindowSizeWarning.tsx`、`packages/client/src/__tests__/canvasScale.test.ts`

## 2026-12-04 23:57

### 横版画布收窄到 1080×720

**问题**：横版画布固定 1280×720，但座位卡与桌布这一行内容只有 1020（左右座位卡各 140 + 桌布 680 + 间距与内边距 60），两侧各空 130；窗口不足 1280 宽时整块按比例缩小，核心区随之变小。另一侧的限制是庄家扣底手牌：25 张手牌 + 8 张底牌拿上手共 33 张，固定重叠 34px 时一行要 1222px，全靠 1280 画布的 1240px 容器才放得下。左上信息块还锚在画布左缘 12px，而桌布块左缘随画布收窄移到画布内 200px：一行 5 张分牌（30×20、列距 8）把信息块撑到 202 宽（右缘 214），压进桌布 14px，白色分牌右缘 204 也压进 4px。

**修复**：横版画布宽由 1280 收窄到 1080（高仍 720），内容区 1020 两侧各留 30；核心区（桌布 680 + 玩家1手牌）尺寸不变、仍在画布中心，更宽的窗口里画布整块居中、两侧露出页面背景。手牌重叠改为按容器宽度自适应：常态露出 36px（重叠 34px），牌多到放不下时收紧步长（33 张 → 露出 30px、整行 1030 ≤ 1040），所有牌仍在一行完整可见；拖拽框选沿用同一重叠值。缩放阈值随之变为 1080×720 即可 1:1，`chooseLayout` 的横竖版比较同步更新；ui-smoke / ui-player / ui-dump 的画布边界与视口改用 1080×720（快照坐标即画布坐标），并修正 ui-smoke 小窗口检查里过期的「窗口过小」文案断言。布局回归的扣底场景改为真实的 33 张手牌。闲家分牌小卡由 30×20 缩到 28×18（内边距 3→2、行高 1.5→1.3），列距 8→6：一行 164px，信息块右缘 196、白色分牌右缘 186，都退到桌布块左缘 200 之外；分牌满额 24 张时 5 行，信息块底边 183，距左侧 P3（AI-4）座位卡顶 216 仍有 33px。

**验证**：浏览器实测 1080×720 画布铺满视口（scale=1）：核心区 680×306、桌布 648×262 与改前同尺寸；33 张手牌一行 1030px（25..1055，首尾完整可见、无裁切），25 张仍为 934px；所有可见元素均在画布内。1280×720 时画布居中 100..1180，核心区与左右座位卡绝对位置不变（桌布 300..980、座位 150..290 / 990..1130），亮主倒计时右缘仍与桌布右缘对齐（980）。左上信息块 112..296、分牌右缘 286，桌布块左缘 300；分牌满额 24 张时信息块底边 183，P3 座位卡顶 216。`layout-regression` 横/竖各 6 阶段重新生成基线并复查通过：横版位移仅限整行容器（±100）、左上信息块（随画布左缘 +100）、33 张手牌行，以及局末场景的分牌卡与信息块（分牌 30×20→28×18、列距 8→6：score-points 右缘 184→174、高 20→18，信息块高 103→101）；竖版仅扣底场景的手牌行随状态改为 33 张，局末分牌卡高 20→18。`ui-smoke` 在 1080×720 实跑 1 局，192 项断言全绿。

**新增 3 项测试、修改 7 项测试**（hand-layout.test.ts：新增 3 项；canvasScale.test.ts：修改 7 项——画布宽 1280→1080 后原生缩放、下限、常量与朝向选择期望同步更新），引擎 291 项 + ai 1178 项 + arena 265 项 + CLI 87 项 + client 242 项 = 2063 项通过。

- **影响文件**：`packages/client/src/components/canvasViewport.ts`、`packages/client/src/App.tsx`、`packages/client/src/components/WindowSizeWarning.tsx`、`packages/client/src/components/game/PlayerHand.tsx`、`packages/client/src/components/game/handLayout.ts`、`packages/client/src/components/game/GameTable.css`、`packages/client/src/styles/global.css`、`packages/client/src/__tests__/canvasScale.test.ts`、`packages/client/src/__tests__/hand-layout.test.ts`、`packages/client/scripts/layout-regression.ts`、`packages/client/scripts/layout-baseline.json`、`packages/client/scripts/layout-baseline-portrait.json`、`packages/client/scripts/lib/driver.ts`、`packages/client/scripts/ui-smoke.ts`、`packages/client/scripts/ui-player.ts`、`packages/client/scripts/ui-dump.ts`

## 2026-12-04 23:14

### 主按键行与调试行按钮对齐

**问题**：① 扣底/出牌按钮无边框（高 41px），「回看上墩」带 1px 边框（高 43px），同排垂直居中后右边按键上下各凸出 1px；② 两行按键各自居中：主按键行按内容宽度排布，调试行（建议扣底/建议出牌 + 查看底牌）两键紧贴，庄家（调试开启）时第二行的两个键与上方主按键既不同宽也不同心。

**修复**：`.action-btn` 基础样式由 `border: none` 改为 `border: 1px solid transparent`（`.review-btn` 保留黄色边框），两键等高；`.action-bar` 与 `.debug-bar` 共用同一组两列网格（每列 136px、列距 12px），主按键 `justify-self: stretch` 撑满各自列（宽 136px、圆心固定在列中心），调试行两个键在各自列内居中——每个调试键与上方主按键同心；调试行只有单键时跨两列居中。出牌/跟牌文案去掉「张」（与扣底一致），最长文案 `跟牌 (25/25)` 实测 132px，136px 列宽仍放得下。

**验证**：浏览器实测（1280×720）底牌/出牌阶段主按键均为 136×43、圆心 x=566/714；调试行两键圆心同为 566/714（「建议扣底」92px、「查看底牌」74px），单键时圆心 x=640。竖版（720×1280）对应圆心 286/434、单键 360。`layout-regression` 横/竖各 6 阶段重新生成基线并复查通过；相对父提交仅 play-btn（113/132→136、高 +2）与 review-btn（110→136）变化，其余 39 个组件位置不变。

**无新增测试**，引擎 291 项 + ai 1178 项 + arena 265 项 + CLI 87 项 + client 239 项 = 2060 项通过。

- **影响文件**：`packages/client/src/components/game/GameTable.css`、`packages/client/src/components/game/ActionBar.tsx`、`packages/client/scripts/layout-baseline.json`、`packages/client/scripts/layout-baseline-portrait.json`

## 2026-12-04 22:09

### 横竖版朝向按核心区可显示尺寸选择

**问题**：自动切换原先按窗口形状（更高选竖版）。核心区统一后两版同尺寸，竖版只按宽度缩放、核心区贴画布底部，核心区占画布宽度 680/720（横版 680/1280），因此只要竖版核心区能一屏放下，它就比横版大；按形状选择会在 1024×768、1100×800 等窗口选横版，核心区被缩小（如 1024×768：横版 544×530，竖版可达 680×662）。

**修复**：`chooseLayout` 改为比较核心区可显示尺寸：横版 scale = min(1, vw/1280, vh/720)；竖版 scale 仍只按宽度（min(1, vw/720)），要求核心区高度 `PORTRAIT_CORE_H`（662）× scale 能在视口内一屏放下（顶部信息带 124 允许滚出）；竖版核心区更大 5% 以上选竖版，放不下选横版，5% 以内按窗口形状（更高选竖版、正方形回落横版）。判据不依赖历史状态：同一分辨率无论冷启动、缩窄再拉宽还是刷新，都得到同一朝向。`App` 的竖版初始滚动从顶部改为底部对齐（核心区可见），并随窗口尺寸变化重新对齐。

**验证**：浏览器实测 1024×768 → 竖版（scrollTop 18/18，手牌底 753 < 768）、1100×800 → 竖版（无滚动，信息带完整）、1280×720 → 横版、390×844 → 竖版、1024×661 → 横版、1280×680 → 竖版（scrollTop 106，手牌底 665 < 680）；窗口从 1024×768 缩到 1024×700 仍竖版且 scrollTop 18→86、再缩到 1024×661 切横版；同一分辨率往返缩放结果一致（1280×800 冷启动横版 → 900×800 竖版 → 回 1280×800 仍横版）；`layout-regression` 横/竖各 6 阶段基线不变、复查通过；`npm run typecheck` / `npm run test:all` / `npm run build -w packages/client` 全绿。

**新增 1 项测试、修改 4 项测试**（canvasScale.test.ts：新增 1 项、修改 4 项——chooseLayout 四个用例改为无历史状态口径，5% 带内按窗口形状，竖版画布尺寸用例补核心区高度断言），引擎 291 项 + ai 1178 项 + arena 265 项 + CLI 87 项 + client 239 项 = 2060 项通过。

- **影响文件**：`packages/client/src/components/canvasViewport.ts`、`packages/client/src/App.tsx`、`packages/client/src/__tests__/canvasScale.test.ts`

## 2026-12-04 21:01

### 横竖版核心区（桌布 + 玩家1手牌）统一尺寸与布局

**问题**：核心区两版不一致——桌布外框横版 500×306、竖版 680×306（内容 468/648×262），桌布到玩家1手牌标签的距离 163/155，手牌区横版 164、竖版 204；切换朝向时桌布与手牌会重排，手牌相对桌布的位置随朝向跳变。

**修复**：核心区统一为 680 宽、662 高（底部对齐）：中部 356（桌布块 306 纵向居中、上下各 25）+ 消息 24 + 操作 48 + debug 30 + 手牌区 204，两版桌布内容均为 648×262。横版：中部 396→356、手牌区 164→204，中心区 500→680（内容 468→648），左右座位卡各外移 90px；手牌仍单行（25 张也不分行）。竖版：中部 380→356、顶部信息带 100→124（画布仍 786），桌布块整体下移 12px、玩家1 手牌位置不变。亮主倒计时右缘随桌布右缘更新（`calc((100% - 1020px)/2 + 170px)`）。

**验证**：`layout-regression` 横/竖各 6 个阶段按新布局重新生成基线并复查通过；实测两版桌布块 680×306（内容 648×262）、桌布块上下留白均 25、桌布底到玩家1手牌标签均 143、手牌区均 204；横版 25 张手牌仍单行（宽 934），竖版同一手牌按花色组边界分两行（实测 13/12）；亮主倒计时右缘 980 与桌布右缘 980 对齐；切朝向时核心区只整体位移。

**无新增测试**，引擎 291 项 + ai 1178 项 + arena 265 项 + CLI 87 项 + client 238 项 = 2059 项通过。

- **影响文件**：`packages/client/src/components/game/GameTable.css`、`packages/client/src/components/canvasViewport.ts`、`packages/client/scripts/layout-baseline.json`、`packages/client/scripts/layout-baseline-portrait.json`

## 2026-12-01 22:02

### 新增竖版布局与自动切换

**问题**：GUI 只有横版 1280×720。窄高窗口下整块画布被大幅缩小，25 张手牌挤在一行；左右座位卡占用中央桌布的水平空间。

**修复**：新增竖版设计画布 720×786，与横版并存。竖版按窗口宽度缩放（`clamp(窗口宽/720, 0.5, 1)`），窗口高度不参与——不够高时纵向滚动；窗口更高时整块画布垂直居中。高度构成：顶部信息带 100（左上信息块：等级框 + 闲家得分 + 分牌网格，按 3 行分牌预留；信息块与桌布左边距同为 20）+ 中部 380（桌布 306 居中，上下各 37，与横版一致）+ 消息 24 + 操作 48 + debug 30 + 手牌 204。自动切换按窗口形状（更高选竖版、更宽选横版、正方形回落横版；resize 防抖 120ms + 5% 滞回），无手动开关。竖版去掉左/右/上三张座位卡：名字·张数、当前行动者高亮、庄家旗、终局主牌小牌都挂在对应玩家的中央方位标签上（亮主小牌保留“谁亮的”信息；自己亮主时不重复挂在桌布上——座位卡仍在，消息条上方已有同款小牌）。竖版信息块横排：等级框在左，闲家得分与分牌网格在同一右侧列。手牌一行容量 18 张，超出按花色组（主牌 / S / H / C / D）切两行：单切点、两行 ≤18 且张数差最小，断点优先级 花色边界 > 不拆拖拉机 > 不拆对（拆对硬禁止）；下排压上排 50%、z 轴在上，两行各自居中；拖拽框选按两行可见区判定。

**验证**：`layout-regression` 横版/竖版各 6 个阶段全部通过（横版信息块按新布局重新生成基线；竖版基线按 720×786 新画布生成）。浏览器实测 1280×720 → 横版（手牌单行）、720×1000 → 竖版（25 张按花色组边界分两行；画布垂直居中，桌布上下各 37；等级框左边框与桌布同 x=20），运行时切换朝向牌局与选中不丢；竖版出牌阶段注入自己亮主 → 桌布方位标签无小牌、消息条上方小牌在，注入 AI-3 亮主 → 小牌在 AI-3 方位标签旁；竖版信息块横排（得分文字与分牌左缘均为 152，3 行分牌时信息块底 99 < 桌布顶 137），得分文字左缘不随 x+y 变宽移动。

**新增 20 项测试**（hand-layout.test.ts：新增 8 项，canvasScale.test.ts：新增 8 项，drag-select.test.ts：新增 4 项）。

### 局末升级显示与其他调整

**问题**：发牌/亮主阶段手牌按“无主配置”排序，级牌散落在各门内；局末左上闲家得分不含抠底分，等级框看不到本局升级结果。

**修复**：未定主（发牌/亮主）按无主局显示：王之后四张级牌固定 SHCD 在最左，亮主不触发重排；扣底后恢复主牌排序。局末左上得分改为“罚分公式 + 抠底得分”（x+y），等级框胜者行显示 当前等级➜下一局等级（x 可能等于 y，覆盖 K→A、A 封顶与闲家上台不升级）；竖版结算面板去掉重复的“闲家得分”。横版信息块竖排——等级框（等级值预留 x➜y 宽度，x 与另一行等级左对齐）在上，闲家得分（局末 x+y，始终左对齐——文字左缘不随内容变宽移动）与分牌网格依次排在下方，左缘均与等级框对齐；分牌小卡固定 30px 宽，5/10/K 与各花色同宽；局数/墩数两版都挂在桌布横幅左下（桌布左上角）。启动页脱离画布缩放，面板宽度随窗口自适应。

**验证**：注入局末态两版均显示 `120+30` 与 `10➜J`/`2➜3`，等级框宽度恒为 124（x 与另一行等级左对齐），竖版结算面板无“闲家得分”；横版信息块竖排（得分文字与分牌左缘均为 22，3 行分牌时信息块底 153），得分文字左缘不随 x+y 变宽移动；局数/墩数两版都在横幅左下（横版 x=406、竖版 x=36）；分牌网格注入 5/10/K × 各花色，横竖版小卡宽度均为 30px；`npm run typecheck` / `npm run test:all` / `npm run build -w packages/client` 全绿。

**新增 13 项测试**（round-advance.test.ts：新增 9 项，throwFailure.test.ts：新增 4 项），引擎 291 项 + ai 1178 项 + arena 265 项 + CLI 87 项 + client 238 项 = 2059 项通过。

- **影响文件**：`packages/client/src/App.tsx`、`packages/client/src/components/WindowSizeWarning.tsx`、`packages/client/src/components/canvasViewport.ts`、`packages/client/src/components/game/GameTable.tsx`、`packages/client/src/components/game/GameTable.css`、`packages/client/src/components/game/CenterArea.tsx`、`packages/client/src/components/game/PlayerHand.tsx`、`packages/client/src/components/game/handLayout.ts`（新）、`packages/client/src/store/gameStore.ts`、`packages/client/src/store/roundAdvance.ts`（新）、`packages/client/src/store/throwFailure.ts`、`packages/client/src/styles/global.css`、`packages/client/src/__tests__/hand-layout.test.ts`（新）、`packages/client/src/__tests__/round-advance.test.ts`（新）、`packages/client/src/__tests__/canvasScale.test.ts`、`packages/client/src/__tests__/drag-select.test.ts`、`packages/client/src/__tests__/throwFailure.test.ts`、`packages/client/scripts/layout-regression.ts`、`packages/client/scripts/layout-baseline.json`、`packages/client/scripts/layout-baseline-portrait.json`（新）

## 2026-11-30 22:03

### GUI 低分辨率窗口等比缩放与滚动/拖拽平移

**问题**：GUI 画布固定 1280×720 居中；窗口小于画布时直接裁切，超出部分不可见/不可点击，顶部警告只提示放大窗口，没有适配手段。

**修复**：视口小于画布时整块等比缩小，`scale = clamp(min(vw/1280, vh/720), 0.5, 1)`（只缩不放）；用 `transform: scale` 只缩放视觉与命中测试，组件仍在 1280×720 内按固定像素定位，1280×720 下 `scale=1`。视口小于 640×360 时封底 0.5×，容器出现原生滚动，滚轮滚动 + 左键拖拽空白区域平移（起手在按钮、手牌、弹层等交互元素上不平移）；溢出时滚动位置居中。顶部提示改为显示当前缩放比例，仅设置阶段显示，开局后淡出。

**验证**：`layout-regression` 在 1280×720 下 6 个阶段全部组件零位移；浏览器实测 1000×562 → 78%（无滚动、居中）、600×300 → 50%（640×360 溢出，初始滚动居中，滚轮与拖拽均可平移，拖按钮不触发平移）、开局后提示 opacity → 0。

**新增 4 项测试**（canvasScale.test.ts：新增 4 项），引擎 291 项 + ai 1178 项 + arena 265 项 + CLI 87 项 + client 205 项 = 2026 项通过。

- **影响文件**：`packages/client/src/App.tsx`、`packages/client/src/components/WindowSizeWarning.tsx`、`packages/client/src/components/canvasViewport.ts`（新）、`packages/client/src/styles/global.css`、`packages/client/src/__tests__/canvasScale.test.ts`（新）

## 2026-11-30 20:53

### 发牌竞技场按序号复用发牌流，消除长跑的二次变慢

**问题**：发牌阶梯每轮把 25 副拆成多个 batch，每个 batch 调 `runDealDeals` 都从链起点 `deckStream` 重放到 `dealStart`。`drawDeck` 每次重建 108 张冻结牌并洗牌（实测约 22µs/副），于是 batch 的固定成本随 deal 序号线性增长，长跑总量二次增长：20,000 副的发牌竞技场后段每 2,500 副比前段多约 30s；13,000 副的分析脚本后段 500 副（146–208s）比首段（10.6s）慢一个数量级。

**修复**：`rng` 增加按 (seed, chainId) 有界的进程内顺序游标 `deckAt`：序号不小于游标位置时只前进差值，小于（重试、乱序）时从链起点重建，结果与 `deckForHand` 逐副一致。`runDealDeals` 与 probe 自检改为用它；`playMatch` 原本就用连续流，不变。

**验证**：同进程按阶梯口径跑 200 副（每批 4 副）：序号 0–200 起 4.4s、9,800–10,000 起 13.8s（3.1x）；修复后 4.1s / 3.4s（0.8x）。同 seed 同参数 3 副的 `dealStatsToJSON(..., { includeInternal: true })` 全字段一致；arena 全套测试（含 520 手录像 e2e）通过。

**新增 4 项测试**（rng.test.ts：新增 4 项），引擎 291 项 + ai 1178 项 + arena 265 项 + CLI 87 项 + client 201 项 = 2022 项通过。

- **影响文件**：`packages/arena/src/rng.ts`、`packages/arena/src/deal-arena.ts`、`packages/arena/src/probe-check.ts`、`packages/arena/src/__tests__/rng.test.ts`

## 2026-11-29 10:38

### 第二/第三家利用“当前最大已证明不可盖”加分与避分

**问题**：第二家避分、第三家加分都只看手牌张数、领出牌型与 `canAddPoints`，没有利用“当前最大已经不可能被任何人盖过”这一确定信息。第三家面对队友的大王单张等已锁定的赢墩，仍可能因旧禁分档不加分；第二家面对对手已经证明无人能盖的当前最大，手牌 ≤15 张时仍按“分与非分一视同仁”选牌，白送本墩分。无主局副牌甩牌还有一条：第二家与第四家队友都不能用主牌按牌型毙时，本墩必输，但第二家可能为凑张数拆对或送主分。

**修复**：新增 `bestIsUnbeatable` 与 NT 记牌器判定，覆盖甩主牌、决定比较的子牌型含大王、无主主牌单/对的剩余王/级牌上界，以及无人能毙的副牌甩牌。第三家的统一加分判定在既有 `canAddPoints` 之外增加“队友当前最大已证明不可盖”，并放行 70/75 禁分；第二家的统一避分判定在原有 >15 张之外增加“对手当前最大已证明除自己外所有人都盖不过”，并增加无主副牌甩牌且第二/第四家都不能用主牌盖过的避分。第二家副牌甩牌避分时，整对放不下且下一档只剩主牌 A 或更大允许拆对少送分。缺门第二家是否能用主牌毙改用实际手牌判断，避免记牌器把自家人 `possibleTrumps` 置 null 导致的误判。证不出不可盖时完全保持原有加分/避分与选牌。

**验证（发牌竞技场 probe，只统计实际改牌的发牌）**：A=本提交 ai-latest，B=上一提交 ai-latest 的临时快照；seed `0x9a31c0de0000c007`，6 级 2/5/10/Q/K/A，固定 P0；实际发牌 22 000 副：

- 受影响发牌 1 646/22 000：A/B/平 = 211/104/1 331，p̂=0.5325，**99% Wilson 下界 0.5008 > 0.5，显著**。
- 受影响三元组 2 118 个：胜率 0.5257。
- 受影响三元组均值：净升级 0.053、得分差 2.22。
- 全场景同口径：p̂=0.5024，99% Wilson 下界 0.4937。

另用 13 000 副 B 对 B、每个 B 决策调用 A 反事实重放：229 个改牌墩中，8 个改加分的本墩全部赢，本方 +70、对手 0；127 个改避分的本墩全部输，本方合计 −1 180；229/229 个改牌墩满足“改牌后自己出分 ≤ 改牌前”，根因改动的对手墩分 228/228 不上升。

**新增 22 项测试、修改 2 项测试**（ai-proven-unbeatable.test.ts：新增 21 项；ai-position-policy.test.ts：新增 1 项；ai-position-follow.test.ts：修改 1 项；strategy-fingerprint.test.ts：修改 1 项），引擎 291 项 + ai 1178 项 + arena 261 项 + CLI 87 项 + client 201 项 = 2018 项通过。

- **影响文件**：`packages/ai/src/ai-latest/helpers.ts`、`packages/ai/src/ai-latest/follow-offsuit.ts`、`packages/ai/src/ai-latest/follow-trump.ts`、`packages/ai/src/ai-latest/index.ts`、`packages/ai/src/ai-latest/position-policy.ts`、`packages/ai/src/ai-latest/STRATEGY.md`、`packages/ai/src/__tests__/ai-proven-unbeatable.test.ts`（新）、`packages/ai/src/__tests__/ai-position-policy.test.ts`、`packages/ai/src/__tests__/ai-position-follow.test.ts`、`packages/arena/src/__tests__/strategy-fingerprint.test.ts`、`README.md`

## 2026-11-28 16:06

### canBeat 甩牌比较改用引擎的最长子牌型口径

**问题**：`canBeat` 用整手最大有效点数判断能否盖过；引擎在甩牌领出时按最长子牌型 / 对子成分比较（`compareTwo`）。主牌毙副牌甩牌时，两手最大牌可能都落在不参与比较的子牌型里，避分、干净替代与选牌分支会拿到相反的「盖得过」结论。例：S9 S9 S8 领出，H7 H7 HA 对 H8 H8 H6，引擎判后者胜，旧逻辑因 HA 更大判负。

**修复**：`canBeat(cards, best, leadCards, config)` 的 `leadCards` 改为必传；完整跟牌且领出为甩牌时走 `compareTwo(best, cards, leadCards, config)`，其余（单张 / 对子 / 拖拉机、槽位子集比较）保持最大有效点数。所有调用点补齐 lead，`pickAddInSuitPair` 增 `leadCards` 参数。同花色跟副牌甩牌因此按引擎判「不匹配、领出方赢」，第三家不再把分对当作能盖。

**验证（发牌竞技场 probe，真实牌局无行为变更）**：A=本提交 ai-latest，B=上一提交 ai-latest 的临时快照；粗筛 seed `0x9a31c0de0000b001`，2 500 副；pilot seed `0x9a31c0de0000b002`，1 000 副，probe 条件为全部甩牌领出的跟牌决策；`--probe-check 1000` 假阴性 0、影子校验一致。

- 粗筛：A/B/平 = 0/0/2 500。
- pilot：受影响发牌 0。

唯一可构造的分歧场景（测试中的 H6 H6 H3 H3 甩牌）被 `validateThrow` 判非法（对手有更大对子）；合法甩牌的成分本身不可被同花色盖过，故真实对局无改牌。

**新增 6 项测试、修改 1 项测试**（ai-canbeat-throw.test.ts：新增 6 项；ai-follow.test.ts：修改 1 项），引擎 291 项 + ai 1156 项 + arena 261 项 + CLI 87 项 + client 201 项 = 1996 项通过。

- **影响文件**：`packages/ai/src/ai-latest/utils.ts`、`packages/ai/src/ai-latest/follow-offsuit.ts`、`packages/ai/src/ai-latest/follow-trump.ts`、`packages/ai/src/ai-latest/add-planner.ts`、`packages/ai/src/__tests__/ai-canbeat-throw.test.ts`（新）、`packages/ai/src/__tests__/ai-follow.test.ts`、`packages/ai/src/__tests__/ai-add-planner.test.ts`

## 2026-11-28 10:46

### 第二家副牌顶单同花色避分（不拆结构，NT 同步）

**问题**：第二家跟副牌顶张单张时，同花色必然盖不过；旧口径在手牌 <=15 张时把分牌与非分牌一视同仁，>15 张的 avoid 也只避「不拆对/拖拉机的非分单张」。同花色明明有安全非分单张却出分牌，就是把本墩的分送给对手：5 200 手录像中 <=15 张、同花色有非分的顶单加法 1 167 帧，存活 15.8%、净摆动 −4 805；>15 张同类 133 帧，存活 5.3%、净摆动 −910，其中不少因为非分只在独立对里而没有被避掉。

**修复**：第二家、领出副牌顶张单张、手里至少有一张同花色牌（必然盖不过）时，不论手牌张数，优先选择不拆对/拖拉机的最小非分单张；没有这种非分单张时保持原选牌，不为了避分拆结构。NT 使用同一分支，顶张按第四章口径（非长花色静态、NT 长花色动态）；缺门能毙的路径不改，第三/四家、领出与扣底均不变。STRATEGY.md 2.1 的 <=15「一视同仁」补充该例外，并修正第二章开头「NT 保留原专用逻辑」与第四章「NT 跟牌仍按第二章」的冲突。

**验证（发牌竞技场 probe，只统计实际改牌的发牌）**：A=本提交 ai-latest，B=上一提交 ai-latest 的临时快照；seed `0x7a11c0e0`，6 级 2/5/10/Q/K/A，固定 P0；`--probe-check 600` 假阴性 0、影子校验一致；实际发牌 10 000 副：

- 受影响发牌 5 487（54.87%）：A/B/平 = 601/334/4 552，p̂=0.5243，**99% Wilson 下界 0.5069 > 0.5，显著**。
- 受影响三元组 9 938 个：A/B/平 = 676/388/8 874，胜率 0.5145。
- 受影响三元组均值：净升级 +0.029、得分差 +1.10。

**新增 3 项测试、修改 2 项测试**（ai-position-follow.test.ts：新增 3 项；ai-follow.test.ts：修改 1 项；strategy-fingerprint.test.ts：修改 1 项），引擎 291 项 + ai 1150 项 + arena 261 项 + CLI 87 项 + client 201 项 = 1990 项通过。

- **影响文件**：`packages/ai/src/ai-latest/follow-offsuit.ts`、`packages/ai/src/ai-latest/STRATEGY.md`、`packages/ai/src/__tests__/ai-position-follow.test.ts`、`packages/ai/src/__tests__/ai-follow.test.ts`、`packages/arena/src/__tests__/strategy-fingerprint.test.ts`

## 2026-11-28 09:28

### 第二家 <=15 张盖不过对子/含对多张领出时也改出干净非分

**问题**：2026-11-28 08:40 的第二家 >15 修复只覆盖 >15 张；STRATEGY.md 2.1 总原则 4 的 <=15 分支仍是「分非分一视同仁」。但盖不过对子/含对多张领出时本墩已归对手，出分对/分牌只是送分：5 200 手录像中 <=15 对子盖不过 2 078 帧、净摆动 −11 865，<=15 含对/拖多张盖不过 200 帧、净摆动 −1 700，且都存在干净 0 分替代。

**修复**：第二家、手牌 <=15 张、目标领出（对子，或 3 张以上含对/拖拉机的甩牌）、没有任何合法跟牌能盖过、且存在干净 0 分替代（0 分、不拆对/拖拉机、不含主牌 A 或更大）时，整手改出干净非分；能盖、被迫、当前已 0 分或无干净替代时保持原样。实现上在跟牌出口对 <=15 的第二家目标领出做一次整手干净替代搜索（极大拖拉机/独立对/单张分块 + 引擎 `validateFollow` 兜底），不改变 >15 的既有分支与第三/四家、领出/扣底。录像回放 5 200 手：目标范围改牌 2 278 帧，全部为合法 0 分且不拆结构；范围外改牌 53 帧均为 08:40 提交的 >15 改动，本次新增范围外改牌 0。

**验证（发牌竞技场，全场景）**：A=本提交 ai-latest，B=上一提交 ai-latest 的临时快照；seed `0x5ec0d005`，6 级 2/5/10/Q/K/A，固定 P0；实际发牌 2 500 副：

- 发牌 A/B/平 = 445/224/1 831（改判 669 副，26.8%），p̂=0.5442，**99% Wilson 下界 0.5185 > 0.5，显著**。

**新增 4 项测试、修改 5 项测试**（ai-position-follow.test.ts：新增 4 项、修改 2 项；ai-follow.test.ts：修改 2 项；strategy-fingerprint.test.ts：修改 1 项），引擎 291 项 + ai 1147 项 + arena 261 项 + CLI 87 项 + client 201 项 = 1987 项通过。

- **影响文件**：`packages/ai/src/ai-latest/index.ts`、`packages/ai/src/ai-latest/position-policy.ts`、`packages/ai/src/ai-latest/STRATEGY.md`、`packages/ai/src/__tests__/ai-position-follow.test.ts`、`packages/ai/src/__tests__/ai-follow.test.ts`、`packages/arena/src/__tests__/strategy-fingerprint.test.ts`

## 2026-11-28 08:40

### 第二家 >15 张盖不过对子/含对多张领出时改出干净非分

**问题**：STRATEGY.md 2.1 总原则 4 要求第二家手牌 >15 张时尽量不加分，但盖不过对子 / 含对或拖拉机的多张领出时，`pickStandalonePair` 直接取最小对、垫牌器又按单位贪心先吃单张：当前选择可能是分对，也可能是「7 张非分单 + 1 张分单」而「少两张单张 + 一个整对」本来可以 0 分。第四家初版与第三家（2026-11-16）已有「盖不过 → 非分对优先」分支，第二家一直没有同步。

**修复**：第二家、手牌 >15 张、目标领出（对子，或 3 张以上含对/拖拉机的甩牌）、没有任何合法跟牌能盖过、且存在干净 0 分替代（0 分、不拆对/拖拉机、不含主牌 A 或更大）时，整手改出干净非分：同花色对子槽取非分独立对，其余补非分单张；缺门/同花色不足时对垫牌组合做 0 分子集和搜索。当前已 0 分、被迫（没有 0 分合法出法）、能盖过、或没有干净替代时保持原样。覆盖副牌对子/拖拉机/甩牌与主牌对子/拖拉机/甩牌跟牌；三/四家、领出、亮主与扣底不变。录像回放 5 200 手：改牌 53 帧，全部落在目标范围、改后均为合法的 0 分且不拆结构，范围外改牌 0。

**验证（发牌竞技场 probe，只统计实际改牌的发牌）**：A=本提交 ai-latest，B=上一提交 ai-latest 的临时快照；seed `0x5ec0d003`，6 级 2/5/10/Q/K/A，固定 P0；`--probe-check 600` 假阴性 0、影子校验一致；实际发牌 10 000 副：

- 受影响发牌 272（2.72%）：A/B/平 = 79/22/171，p̂=0.6048，**99% Wilson 下界 0.5268 > 0.5，显著**。
- 受影响三元组 532 个：A/B/平 = 95/31/406，胜率 0.5602。
- 受影响三元组均值：净升级 +0.128、得分差 +5.01。

**新增 9 项测试、修改 3 项测试**（ai-position-follow.test.ts：新增 9 项；strategy-fingerprint.test.ts：修改 3 项——镜像对决 `oppLevel` 179 → 180、AI 庄家扣底调用仍为 7、client 种子局仍为 110 分 / 18 墩），引擎 291 项 + ai 1143 项 + arena 261 项 + CLI 87 项 + client 201 项 = 1983 项通过。

- **影响文件**：`packages/ai/src/ai-latest/position-policy.ts`、`packages/ai/src/ai-latest/follow-offsuit.ts`、`packages/ai/src/ai-latest/follow-trump.ts`、`packages/ai/src/ai-latest/helpers.ts`、`packages/ai/src/ai-latest/STRATEGY.md`、`packages/ai/src/__tests__/ai-position-follow.test.ts`、`packages/arena/src/__tests__/strategy-fingerprint.test.ts`、`README.md`

## 2026-11-27 22:12

### Deal 竞技场 probe 短路：影子判定未改牌的腿不再真打

**问题**：probe 跑对每个（副, 等级, 庄位）都完整打 [A,B]、[B,A]、[B,B] 三腿，但 probe 只统计 A 实际改牌的决策——绝大多数发牌上 A 与 B 的决策完全相同，两条改动腿的结果必然等于 [B,B]，却仍要付出两局完整模拟与两倍 B 决策。

**修复**：每个三元组先打 [B,B]，并让这条真打轨迹兼任影子对局：按座位奇偶把每个决策归到 AB/BA 的 A 面，领出/跟牌只在 probe 条件命中时调用 A 比较，亮主与扣底无条件比较（它们不在条件模块语义内，不比较无法保证等价）。影子判定无差异的腿直接用 [B,B] 的事件合成平局，不再真打；有差异的腿照常真打并进入 probe 统计。probe 口径不变：合成腿的命中数由影子补齐，同一 seed 的 `hits/changedDecisions/affectedDeals/affectedTriples` 与不短路逐项相同。执行量单独记录：`handsPlayed/tricksPlayed` 只计实际执行的腿，新增 `stats.skippedLegs/skippedTriples`。短路在 probe 模式下默认开启，`--no-skip-legs` 关闭；A/B 的 `revealsOnlyWhenEffective` 不一致（亮主调用时机不同）时自动退化。`--probe-check` 在短路开启时不再允许 0：自检本身不短路、全部真打，逐三元组断言「影子判等价 ⇒ 真打事件与 [B,B] 逐字段一致」，不一致打印样例并非零退出。条件是正确性前提——条件漏判会把非平局静默记成平局，`deal-arena-probe` skill 已同步。

同 seed（`0x5`、1000 副、6 级、固定 P0、4 workers、A=B=ai-latest、命中所有决策的条件，即全部腿可合成）短路开 34.3s、关 56.8s（−39.6%）；两次的统计字段（除执行量）逐项相同，probe 统计逐字节相同。另以 A=ai-latest、B=ai-1122、同一条件跑 50 副：有 47 个改牌决策、33 个受影响三元组，短路与不短路的统计与 probe 数字仍逐项相同。

**新增 8 项测试**（leg-skip.test.ts：新增 8 项），引擎 291 项 + ai 1134 项 + arena 261 项 + CLI 87 项 + client 201 项 = 1974 项通过。

- **影响文件**：`packages/arena/src/probe.ts`、`packages/arena/src/deal-arena.ts`、`packages/arena/src/probe-check.ts`、`packages/arena/src/deal-run.ts`、`packages/arena/src/deal-child-run.ts`、`packages/arena/src/__tests__/leg-skip.test.ts`（新）、`packages/arena/src/__tests__/deal-arena.test.ts`、`packages/arena/src/__tests__/deal-report.test.ts`

## 2026-11-27 20:15

### 竞技场可选跳过跟牌验牌（正式大样本提速）

**问题**：2026-11-27 的 CPU profile 中，引擎出牌验牌占进程总时长约 4.6%–4.9%，其中跟牌 `validateFollow` 一项约 3.6%–4.0%（self 2.8%），领出与甩牌判据合计约 1.2%。大样本竞技场与正式 probe 的主要成本是策略决策，但跟牌验牌对合法策略是纯兜底——它不是游戏机制：领出/甩牌的失败、罚分与强制降级必须保留，跟牌的合法性检查则可以由调用方保证。

**修复**：`playCards` 新增可选 `{ verifyFollow?: false }`，只跳过 `validateFollow`，`validateLead`、`validateThrow` 与甩牌罚分/降级完全不变。两个竞技场新增 `--skip-follow-verify`：对局竞技场只允许正式跑，与 `--benchmark` / `--detail-pair` 同用会报错；Deal 竞技场透传到 worker、`runDealDeals`、`runProbeCheck`。结果 JSON 与 checkpoint 记 `followVerify: false`，启动时打印警告；粗筛/pilot 不传该开关的边界写入 `deal-arena-probe` skill。同 seed 200 对决（400 场、单进程、ai-latest 对 ai-latest）实测 32.83s → 31.27s（−4.8%）。同 seed 对局与 Deal 的统计在两种口径下逐项相等。

**新增 5 项测试**（play-verify-options.test.ts：新增 3 项；follow-verify.test.ts：新增 2 项），引擎 291 项 + ai 1134 项 + arena 253 项 + CLI 87 项 + client 201 项 = 1966 项通过。

- **影响文件**：`packages/engine/src/game/index.ts`、`packages/engine/src/__tests__/play-verify-options.test.ts`（新）、`packages/arena/src/match.ts`、`packages/arena/src/run-pairs.ts`、`packages/arena/src/run.ts`、`packages/arena/src/child-run.ts`、`packages/arena/src/progress.ts`、`packages/arena/src/deal-arena.ts`、`packages/arena/src/deal-run.ts`、`packages/arena/src/deal-child-run.ts`、`packages/arena/src/probe-check.ts`、`packages/arena/src/__tests__/follow-verify.test.ts`（新）、`packages/arena/src/__tests__/progress.test.ts`、`README.md`、`.claude/skills/deal-arena-probe/SKILL.md`

## 2026-11-26 23:04

### 甩牌检测：按点数剩余量汇总最坏手，不再建牌与分解

**问题**：`findThrowableSuitCards` 每次调用都按「该门所有未现身牌集中在一家」构造 14–23 张的最坏手，再对它做一次 `extractComponents`。200 场 CPU profile 中 `ai-latest` 侧该函数 inclusive 2.38s，而最大对 / 最大拖拉机 / 最大单张本来就只由点数剩余量决定，建牌与分解是多余的。

**修复**：改为按点数统计剩余张数 `rem = 2 − 我持张数 − 已知出局张数`（级牌不在该门，两侧点数在连续段中视为相邻），一次 13 点扫描直接导出最坏手的最大对、段长 ≥n 的最高拖拉机顶张与最大单张；三条判据与旧实现逐项等价（对子看 rem ≥ 2 的最高点数，n 连对看段长 ≥ n 的最高段顶，单张看最高剩余点数）。保留 `extractComponents(suitCards)` 与「拖拉机 → 对子 → 单张」的结果顺序；`worstCaseSuitHand` 仍导出，供 `validateThrow` 使用。同 seed `--benchmark 200 --workers 1 --strategy-a ai-latest --strategy-b ai-latest`（5,978 小局，各 2 次）22.79s → 19.61s（−13.9%）；同 seed record 400 手的 `.bin` 与改动前逐字节一致。

**新增 6 项测试**（ai-throw-detector.test.ts：新增 6 项），引擎 288 项 + ai 1134 项 + arena 251 项 + CLI 87 项 + client 201 项 = 1961 项通过。

- **影响文件**：`packages/ai/src/ai-latest/throw-detector.ts`、`packages/ai/src/__tests__/ai-throw-detector.test.ts`

## 2026-11-26 21:09

### 性能第二轮：数值排序比较器、静态牌组缓存与发牌期原地更新

**问题**：2026-10-29 的第一轮缓存落地后，`extractComponents` / `computeOffSuitControls` 已分别命中 84% / 70%，但剩余成本转到缓存键构造与绕开缓存的路径：`findAllPairs` 的 `localeCompare` 排序占 self 6.3%、`worstCaseSuitHand` 每次调用重建 24 张冻结牌，竞技场发牌期每发一张牌就深拷贝整个 state（inclusive 6.4%）。2026-11-26 的 CPU profile 中这三处合计约 15%。

**修复**：三处无行为变更的改动。①`findAllPairs` 排序比较器由 `localeCompare` 改为花色字符序 + 点数降序——花色均为单字符大写 ASCII，排序结果与历史完全一致；②`ai-latest` 的 `getAllSuitCards` 按（花色, 级牌）缓存静态牌组，`worstCaseSuitHand` 的重复调用不再重建冻结对象；③arena `dealAndReveal` 让发牌期手牌直接引用增长的 `dealt` 数组，发完一次性拍 `dealtCards` 快照，不再逐张克隆 state。同 seed 单进程 arena 实测 4.38 → 3.64–3.67 ms/小局（−16%）；同 seed record 4,000 手的 `.bin/.idx` 与改动前逐字节一致，策略指纹未变。

**新增 4 项测试**（pattern.test.ts：新增 1 项；ai-throw-detector.test.ts：新增 2 项；record-hooks.test.ts：新增 1 项），引擎 288 项 + ai 1128 项 + arena 251 项 + CLI 87 项 + client 201 项 = 1955 项通过。

- **影响文件**：`packages/engine/src/pattern/index.ts`、`packages/engine/src/__tests__/pattern.test.ts`、`packages/ai/src/ai-latest/throw-detector.ts`、`packages/ai/src/__tests__/ai-throw-detector.test.ts`、`packages/arena/src/match.ts`、`packages/arena/src/__tests__/record-hooks.test.ts`

## 2026-11-26 19:39

### 将现行 AI 策略从 engine 迁入 @poker/ai

**问题**：engine 仍承载现行 AI 策略：`packages/engine/src/ai-latest/` 的 24 个模块、`STRATEGY.md` 与 19 个测试文件都留在 engine，engine 根导出与 `@poker/ai` 的前向兼容 shim 并存。engine 与 AI 的边界只靠 shim 维持，物理搬迁是过渡设计的最后一步。

**修复**：用 `git mv` 将 `packages/engine/src/ai-latest/`（24 个 `.ts` + `STRATEGY.md`）整体迁入 `packages/ai/src/ai-latest/`，替换掉原来的前向兼容 shim；19 个 AI 测试迁入 `packages/ai/src/__tests__/`。除 `revealing.test.ts` 的 `tryReveal`/`finalizeReveal` 改从 `@poker/engine` 导入外，策略源码与测试的相对导入均不改——`packages/ai/src/` 根下已有的 7 个路径 shim 同时服务冻结基线与现行策略。engine 根删除 `ai-latest` 导出；arena `match.ts` 的 `buildAIContext`、client `playable.ts` 的 `computeBestSoFar` 改从 `@poker/ai` 导入。`@poker/ai` 新增 vitest 配置与 `test` 脚本并纳入 `test:all`；删除已无用户的 `packages/engine/scripts/gen-bottom-tests.ts`、`packages/engine/tsconfig.scripts.json` 与 engine 的 scripts typecheck。`CLAUDE.md`、README 中英、`packages/ai/README.md`、策略指纹与 baseline facade 注释同步。策略行为不变，策略指纹数值未动。

**删除 1126 项测试、新增 1126 项测试**（ai-add-planner.test.ts：删除 33 项、新增 33 项；ai-bottom-strategy.test.ts：删除 35 项、新增 35 项；ai-context.test.ts：删除 7 项、新增 7 项；ai-flush-detector.test.ts：删除 257 项、新增 257 项；ai-follow.test.ts：删除 237 项、新增 237 项；ai-leading.test.ts：删除 26 项、新增 26 项；ai-nt-tracking.test.ts：删除 72 项、新增 72 项；ai-position-follow.test.ts：删除 114 项、新增 114 项；ai-position-policy.test.ts：删除 46 项、新增 46 项；ai-throw-detector.test.ts：删除 40 项、新增 40 项；ai-tractor-split.test.ts：删除 44 项、新增 44 项；attacker-lead.test.ts：删除 10 项、新增 10 项；bottom-controls.test.ts：删除 13 项、新增 13 项；drain.test.ts：删除 23 项、新增 23 项；generic-lead.test.ts：删除 64 项、新增 64 项；lead-general-ladder.test.ts：删除 14 项、新增 14 项；mandatory-follow.test.ts：删除 21 项、新增 21 项；revealing.test.ts：删除 58 项、新增 58 项；suit-memory.test.ts：删除 12 项、新增 12 项），引擎 287 项 + ai 1126 项 + arena 250 项 + CLI 87 项 + client 201 项 = 1951 项通过。

- **影响文件**：`packages/ai/src/ai-latest/`（含 STRATEGY.md）、`packages/ai/src/__tests__/`、`packages/ai/src/index.ts`、`packages/ai/package.json`、`packages/ai/vitest.config.ts`、`packages/ai/README.md`、`packages/engine/src/ai-latest/`（删除）、`packages/engine/src/__tests__/`（删除 AI 测试）、`packages/engine/src/index.ts`、`packages/engine/package.json`、`packages/engine/scripts/gen-bottom-tests.ts`（删除）、`packages/engine/tsconfig.scripts.json`（删除）、`package.json`、`package-lock.json`、`packages/arena/src/match.ts`、`packages/arena/src/__tests__/strategy-fingerprint.test.ts`、`packages/arena/src/__tests__/baseline-facade.test.ts`、`packages/client/src/components/game/playable.ts`、`CLAUDE.md`、`README.md`

## 2026-11-26 00:19

### 提取 ai-1122 基线、归档 ai-1024 与 ai-1106

**问题**：2026-11-22 17:11 的「第三/四家加分选牌器重写为 P1–P11 梯子」状态已实测 1374 分（2026-11-22 的 Elo 测量，锚 ai-0929=1263.8），但尚未冻结为基线；`ai-1024` 与 `ai-1106` 的用途已被更新基线覆盖，可归档以控制基线规模。

**修复**：`git archive` 提取 2026-11-22 17:11 的 `ai-latest/` 为 `packages/ai/src/ai-1122/`（25 文件，含当时的 `STRATEGY.md`，逐字节保持快照），注册 `ai1122` 命名空间与竞技场 `ai1122Strategy`，合法性用例使用 pair 38/39。归档 `ai-1024` 与 `ai-1106`：删除两者的快照目录、`@poker/ai` 命名空间导出、`ai1024Strategy`/`ai1106Strategy` 与 `strategyByName` 分支、合法性用例；`deal-arena.test.ts` 里以 `ai1106Strategy` 作 B 的确定性用例改用 `ai1108Strategy`。`elo-matches.json` 中 `ai-latest` 的 3 条实测记录改归 `ai-1122`（该分数即 2026-11-22 实测的 1374），并删除所有含 `ai-1024` 或 `ai-1106` 的 7 条边；`elo-calc.ts` 重算后剩余图连通，锚点 `ai-0929` 可解（ai-1122 重算 1373.4，其余各行漂移 ≤1，按读数约定保留原值）。两个竞技场入口（`run.ts` 与 `deal-run.ts`）的 `--strategy-b` 默认值由 `ai-1115` 改为 `ai-1122`，`record.ts` 帮助、README 示例与参数表同步。README 中英历史基线列表、归档列表与 Elo 表同步：`ai-1122` 加入（1374），`ai-1024`、`ai-1106` 移入已归档移除，历史 Elo 行保留展示；`ai-latest` 因 2026-11-23 的无主吊主改动仍标待重测。

**新增 1 项测试、删除 2 项测试**（historical-strategies.test.ts：新增 1 项、删除 2 项），引擎 1413 项 + arena 250 项 + CLI 87 项 + client 201 项 = 1951 项通过。

- **影响文件**：`packages/ai/src/ai-1122/`（新目录，25 文件）、`packages/ai/src/ai-1024/`（删除）、`packages/ai/src/ai-1106/`（删除）、`packages/ai/src/index.ts`、`packages/arena/src/strategies.ts`、`packages/arena/src/run.ts`、`packages/arena/src/deal-run.ts`、`packages/arena/src/record.ts`、`packages/arena/src/__tests__/historical-strategies.test.ts`、`packages/arena/src/__tests__/deal-arena.test.ts`、`packages/arena/scripts/elo-matches.json`、`README.md`

## 2026-11-23 22:56

### 无主吊主优先安全级牌/小王，换不了保持原吊主

**问题**：NT 持大王时旧 Rule 4 一律先吊大王；目标是能安全换低张时改出级牌单张/小王，保留大王。早先的实现只用 `allUnseenJokersOnOurSide` / `allUnseenBigJokersOnOurSide` 判断：王全部亮主公开后两个标志会空真，1,884 次级牌单张里有 448 次对手仍持王，328 次改动墩被早已公开的王盖掉。另一种收窄又把安全条件同时用在「要不要吊主」上，568/1,168 个首差墩从吊主降级为非主，NT 吊主率比基线低 2.09pp。

**修复**：Rule 4 改为「最低安全主单张优先」：除我之外三家都 `!canHaveJoker` 时出最小级牌单张（不拆级牌对）；有小王且除我之外三家都 `!canHaveBigJoker` 时出小王；否则有大王出大王。`canHaveJoker` / `canHaveBigJoker` 含已亮主公开的王。安全低张不成立时，退回改动前的小王条件与 Rule 2 兜底，保证改动前会吊主的决策仍然吊主，只换牌不降级。`STRATEGY.md` 同步。

**验证（发牌竞技场 probe，只统计实际改牌的发牌）**：A=本提交 ai-latest，B=上一提交 ai-latest 的临时快照；seed `0x2a1b`/`0x2a1c`，6 级 2/5/10/Q/K/A，固定 P0，probe 条件为所有 NT 领出；实际发牌 223 000 副：

- seed `0x2a1b`：发牌 50 000 副。
- seed `0x2a1c`：发牌 173 000 副。
- 合并后的受影响发牌 52 255（23.4%）：A/B/平 = 1 776/1 084/49 395，p̂=0.5066，**99% Wilson 下界 0.5010 > 0.5，显著**。
- 合并后的受影响三元组 112 892 个：A/B/平 = 1 946/1 221/109 725，胜率 0.5032。
- 合并后的受影响三元组均值：净升级 +0.007、得分差 +0.26。
- 全场景同口径：p̂=0.5016，99% Wilson 下界 0.4988。

**新增 7 项测试、修改 1 项测试**（generic-lead.test.ts：新增 7 项；strategy-fingerprint.test.ts：修改 1 项——镜像对决 oppLevel 178 → 179），引擎 1413 项 + arena 251 项 + CLI 87 项 + client 201 项 = 1952 项通过。

- **影响文件**：`packages/engine/src/ai-latest/nt-trump.ts`、`packages/engine/src/ai-latest/STRATEGY.md`、`packages/engine/src/__tests__/generic-lead.test.ts`、`packages/arena/src/__tests__/strategy-fingerprint.test.ts`、`README.md`

## 2026-11-22 19:17

### 删除 Deal 竞技场的 `--deal-filter` 与过滤器计数管线

**问题**：`--deal-filter` 在合并进 deal 竞技场后只登记了 `long-suit` 一个谓词，`results/` 里合并后的运行全部是 `dealFilters: []`，从未实际使用；probe 已能在决策级按条件统计实际改牌的发牌，覆盖了它原本的用途。过滤器还带来 `attemptedDeals / skippedDeals / filterSkippedDeals` 计数、通过率先验与尝试上限整条管线，长期无触发。

**修复**：删除 `deal-filter.ts`、`deal-filters.ts` 与 `--deal-filter` 选项，等级解析移到 `levels.ts`。删除过滤器跳过计数、`priorPassRate / estimateAttempts / attemptCap`、`skipReason`，以及 `dealFilters` 参数在 deal-run / deal-arena / deal-ladder / deal-report / probe-check / deal-child-run 中的传递；worker 启动参数少一项。probe 的 decision 级 `hit` 与显著性口径不变。

**新增 3 项测试、删除 14 项测试**（levels.test.ts：新增 3 项；deal-filter.test.ts：删除 9 项；deal-arena.test.ts：删除 3 项；deal-ladder.test.ts：删除 2 项），引擎 1406 项 + arena 251 项 + CLI 87 项 + client 201 项 = 1945 项通过。

- **影响文件**：`packages/arena/src/deal-filter.ts`（删除）、`packages/arena/src/deal-filters.ts`（删除）、`packages/arena/src/levels.ts`（新）、`packages/arena/src/__tests__/levels.test.ts`（新）、`packages/arena/src/__tests__/deal-filter.test.ts`（删除）、`packages/arena/src/deal-arena.ts`、`packages/arena/src/deal-run.ts`、`packages/arena/src/deal-ladder.ts`、`packages/arena/src/deal-report.ts`、`packages/arena/src/probe-check.ts`、`packages/arena/src/deal-child-run.ts`、`packages/arena/src/__tests__/deal-arena.test.ts`、`packages/arena/src/__tests__/deal-ladder.test.ts`、`packages/arena/src/__tests__/deal-report.test.ts`、`packages/arena/src/__tests__/probe.test.ts`、`README.md`、`.claude/skills/deal-arena-probe/SKILL.md`

## 2026-11-22 17:09

### 第三/四家加分选牌器重写为 P1–P11 梯子

**问题**：旧 add 选牌把第三/四家的加分垫牌拆成多个贪心入口（`selectFillers`、`pickDiscards`、`pickBestAddCards`、`padWithDiscards` 等），按类别排序逐档取，遇到奇数缺口或拖拉机时容易拆对；无主局也没有“控制张/长花色”概念，副 5 与分对的顺序、同花色整门/花色优先等规则分散在多处，难以验证和调整。

**修复**：新增 `add-planner.ts`，把第三/四家 add 统一为 P1–P11：P1 副 10/K、P2 副 5、P3 副非分单、P4 副非分非拖对、P5 副拖拉机、P6 主牌非常主分、P7/P8/P9 主牌 A 以下单/对/拖、P10 常主分单、P11 其他主牌；P1/P2 按该门在手张数、点数与 SHCD 排序并用整对/单张精确覆盖；P3/P4 有主局先整门断门、再花色优先，无主局按控制张/长花色/点数/SHCD 统一取；P5 整对消费并保留“不拆对覆盖”；所有分支走同一 `planAddCards`，第二家 open/avoid/full 与所有加分门不变。`STRATEGY.md` 2.2 第 6 条同步为 P1–P11。

**验证（发牌竞技场，全场景）**：A=本提交 ai-latest，B=上一提交 ai-latest 的临时快照；seed `0x1122000000000001`，6 级 2/5/10/Q/K/A，固定 P0；实际发牌 15 775 副：

- 发牌 A/B/平 = 2 477/2 016/11 282，p̂=0.5146，**99% Wilson 下界 0.5044 > 0.5，显著**。
- 得分差 +0.255（+4 030.0/15 775，99% A）。

**新增 33 项测试、修改 2 项测试**（ai-add-planner.test.ts：新增 33 项；strategy-fingerprint.test.ts：修改 2 项——镜像对决 oppLevel 203 → 178、扣底调用 6 → 7），引擎 1406 项 + arena 262 项 + CLI 87 项 + client 201 项 = 1956 项通过。

- **影响文件**：`packages/engine/src/ai-latest/add-planner.ts`、`packages/engine/src/ai-latest/add-score.ts`、`packages/engine/src/ai-latest/units.ts`、`packages/engine/src/ai-latest/position-policy.ts`、`packages/engine/src/ai-latest/helpers.ts`、`packages/engine/src/ai-latest/follow-offsuit.ts`、`packages/engine/src/ai-latest/follow-trump.ts`、`packages/engine/src/ai-latest/index.ts`、`packages/engine/src/__tests__/ai-add-planner.test.ts`、`packages/engine/src/__tests__/ai-follow.test.ts`、`packages/engine/src/ai-latest/STRATEGY.md`、`packages/arena/src/__tests__/strategy-fingerprint.test.ts`、`README.md`

## 2026-11-21 20:20

### 加分垫牌：非分拖拉机对并入“拆拖拉机”，拆开时分牌优先

**问题**：`catOf('add')` 把副牌非分对（包括拖拉机成员）都归入“其他非分副”（类 5），而分对拖拉机成员单列为类 6；`pickDiscards` 在 `allowBreakPair` 时按类序拆第一个放不下的对子。手 257（缺门第四家、队友 DK DK 已大、本墩已 40 分）：红桃 H10 + H4H4H5H5（4-5 拖拉机），类 5 的 H4 对先于类 6 的 H5 对被拆，实际出 H10 H4（10 分），而不是先拆分对 H10 H5（15 分）；扫描报告「为不加分拆拖拉机」即此类。

**修复**：add 梯子把类 5 限定为非拖拉机非分副；类 6 收全部拖拉机成员对（分对/非分对）。类 6 内序改为 10 > K > 5 > 非分，非分档按点数升序（拆最弱）。`STRATEGY.md` 2.2 第 6 条同步。

**验证（发牌竞技场 probe，只统计实际改牌的发牌）**：A=本提交 ai-latest，B=上一提交 ai-latest 的临时快照；seed `0x1121000000000002`，6 级 2/5/10/Q/K/A，固定 P0，probe 条件为手牌含副牌拖拉机的跟牌；实际发牌 55 000 副：

- 受影响发牌 484（0.88%）：A/B/平 = 87/30/367，p̂=0.5589，**99% Wilson 下界 0.5003 > 0.5，显著**。
- 受影响三元组 631 个：A/B/平 = 100/36/495，胜率 0.5507。
- 受影响三元组均值：净升级 +0.113、得分差 +4.79。
- 全场景同口径：p̂=0.5005，99% Wilson 下界 0.4950。

镜像指纹未变（`oppLevel` 仍 203），未修改 `strategy-fingerprint.test.ts`。

**新增 5 项测试、修改 1 项测试**（ai-follow.test.ts：新增 3 项；ai-position-policy.test.ts：新增 2 项、修改 1 项），引擎 1373 项 + arena 262 项 + CLI 87 项 + client 201 项 = 1923 项通过。

- **影响文件**：`packages/engine/src/ai-latest/position-policy.ts`、`packages/engine/src/ai-latest/STRATEGY.md`、`packages/engine/src/__tests__/ai-follow.test.ts`、`packages/engine/src/__tests__/ai-position-policy.test.ts`

## 2026-11-21 15:32

### 通用9 不拆主对：对家 ≥15 张无替代时让出本档

**问题**：庄家对家的主对在通用7 被整体禁用，但通用9「最小 A 以下主单吊主」会把对子成员当单张打出去，等于把 7 档保下来的主对拆掉。2026-11-16 数据集的录像扫描里，39 次可替代的拆对全部发生在庄家对家；手里还有不成对、非分的 A 以下主单时，没有理由拆对送分。

**修复**：通用9 选中最小 A 以下主牌若属于对子（含拖拉机成员），且手里还有不成对、非分、A 以下的主单，改出其中最小的一张（`吊主(保对)`，全座位）；庄家对家手牌 ≥15 张且没有此类替代时，本档返回空、交给通用 10–12，不再拆对吊主；残局（<15 张）无替代仍允许拆对。`STRATEGY.md` 通用9 说明同步。

**验证（发牌竞技场 probe，只统计实际改牌的发牌）**：A=本提交 ai-latest，B=上一提交 ai-latest 的临时快照；seed `0x000000000001121a`，6 级 2/5/10/Q/K/A，固定 P0；实际发牌 72 750 副：

- 受影响发牌 9 836（13.5%）：A/B/平 = 841/582/8 413，p̂=0.5132，**99% Wilson 下界 0.5002 > 0.5，显著**。
- 受影响三元组 13 051 个：A/B/平 = 909/633/11 509，胜率 0.5106。
- 受影响三元组均值：净升级 +0.024、得分差 +0.89。
- 全场景同口径：p̂=0.5018，99% Wilson 下界 0.4970。

**新增 11 项测试、修改 1 项测试**（generic-lead.test.ts：新增 9 项、ai-leading.test.ts：新增 2 项；strategy-fingerprint.test.ts：修改 1 项——镜像对决 oppLevel 196 → 203），引擎 1368 项 + arena 262 项 + CLI 87 项 + client 201 项 = 1918 项通过。

- **影响文件**：`packages/engine/src/ai-latest/generic-lead.ts`、`packages/engine/src/ai-latest/STRATEGY.md`、`packages/engine/src/__tests__/generic-lead.test.ts`、`packages/engine/src/__tests__/ai-leading.test.ts`、`packages/arena/src/__tests__/strategy-fingerprint.test.ts`、`README.md`

## 2026-11-16 23:56

### 第三家盖不过时对子选择改为非分对优先

**问题**：第三家跟副牌对子/含对甩牌，对手（第二家）已大、自己手里没有能盖的对子时，本墩必归对手（其后只有对手第四家），不应再加分。但两条对子选择路径都只按有效点数排序：`pickStandalonePair` 取最小对、`legacySelectPairSet` 在最大对盖不过时改取升序最小对，都不看分对。手里 ♥5♥5（分对，10 分）比 ♥9♥9 小时先出 ♥5♥5，把 10 分送给对手。

**修复**：`selectFollowPairs` 新增 `thirdTrickLost = position === 'third' && !tmWin && beatingCount === 0`，传给 `pickStandalonePair`；前者在同一分支内改为非分对优先，后者在第三家盖不过的分支用「非分对优先、再取最小」排序。能盖过、第二/第四家、`thirdNoSeize`/`leadSafe`、拆拖拉机等路径不变；`STRATEGY.md` 2.2 具体牌型第 3 条同步。

**验证（发牌竞技场 probe，只统计实际改牌的发牌）**：A=本提交 ai-latest，B=上一提交 ai-latest 的临时快照；seed `0x1116000000000024`，6 级 2/5/10/Q/K/A，固定 P0；实际发牌 26 000 副：

- 受影响发牌 245（0.94%）：A/B/平 = 56/15/174，p̂=0.5837，**99% Wilson 下界 0.5014 > 0.5，显著**。
- 受影响三元组 348 个：A/B/平 = 65/21/262，胜率 0.5632。
- 受影响三元组均值：净升级 +0.124、得分差 +4.73。

**新增 3 项测试**（ai-follow.test.ts：新增 3 项），引擎 1357 项 + arena 262 项 + CLI 87 项 + client 201 项 = 1907 项通过。

- **影响文件**：`packages/engine/src/ai-latest/follow-offsuit.ts`、`packages/engine/src/ai-latest/STRATEGY.md`、`packages/engine/src/__tests__/ai-follow.test.ts`

## 2026-11-16 23:27

### 提取 ai-1115 基线、归档 ai-0907

**问题**：2026-11-15 15:42 的「第二家吊主单张：能盖过才出最大，盖不过按结构选牌」状态已实测 1363 分（2026-11-15 的 Elo 测量），但尚未冻结为基线；`ai-0907` 是最后一条 engine 存量基线，应由 `@poker/ai` 收口。

**修复**：`git archive` 提取 2026-11-15 15:42 的 `ai-latest/` 为 `packages/ai/src/ai-1115/`（22 文件，含当时的 `STRATEGY.md`，逐字节保持快照），注册 `ai1115` 命名空间与竞技场 `ai1115Strategy`，合法性用例使用 pair 36/37。归档 `ai-0907`：删除 `packages/engine/src/ai-0907/`，移除 engine 命名空间导出、facade 行、竞技场策略/分支、合法性用例，`baseline-facade` 的 engine 集合收窄为空；engine 中已无历史基线。`elo-matches.json` 中 `ai-latest` 的 4 条实测记录改归 `ai-1115`（该分数即 2026-11-15 实测的 1363），并删除所有含 `ai-0907` 的 3 条边；`elo-calc.ts` 重算后剩余图连通，锚点 `ai-0929` 可解（ai-1115 重算 1362.5）。两个竞技场入口（`run.ts` 与 `deal-run.ts`）的 `--strategy-b` 默认值由 `ai-1108` 改为 `ai-1115`，`record.ts` 帮助、README 示例与参数表同步。README 中英历史基线列表、归档列表与 Elo 表同步：`ai-1115` 加入（1363），`ai-0907` 移入已归档移除，历史 Elo 行保留展示；`ai-latest` 因 2026-11-16 的第四家加分修复仍标待重测。

**新增 1 项测试、删除 1 项测试、修改 1 项测试**（historical-strategies.test.ts：新增 1 项、删除 1 项；baseline-facade.test.ts：修改 1 项），引擎 1354 项 + arena 262 项 + CLI 87 项 + client 201 项 = 1904 项通过。

- **影响文件**：`packages/ai/src/ai-1115/`（新目录，22 文件）、`packages/engine/src/ai-0907/`（删除）、`packages/engine/src/index.ts`、`packages/ai/src/index.ts`、`packages/arena/src/strategies.ts`、`packages/arena/src/run.ts`、`packages/arena/src/deal-run.ts`、`packages/arena/src/record.ts`、`packages/arena/src/__tests__/historical-strategies.test.ts`、`packages/arena/src/__tests__/baseline-facade.test.ts`、`packages/arena/scripts/elo-matches.json`、`README.md`

## 2026-11-16 22:11

### 第四家队友大时不再适用 70/75 禁分

**问题**：`addPointsForbidden` 的 70/75/80 禁分以「加进去的分可能被闲家赢走」为前提。第四家出完即结算：队友已大时本墩必归我队，`accumulateAttackerPoints` 只在闲家赢墩时计分，禁分前提不成立。修复前庄家方第四家在闲家 75–79（或闲家分 + 本墩已出分 = 70/75）时会把分留在手里、改走 avoid 梯子；缺门持主时更会因为加分分支被禁而落到 `trumpKill`，用主牌盖掉队友已经赢下的墩（复现场景：队友 SA 已大、闲家 60 + 本墩 10 = 70，实际出大王，而 40 分时正常垫 D10 加 10 分）。第三家的禁分不受影响——第四家对手仍可盖/毙，整墩分连同刚加进去的一起归闲家。

**修复**：`canAddPoints` 把 `position === 'fourth'` 的放行提到 `addPointsForbidden` 之前；不禁分的出法逐字节不变。

**验证（发牌竞技场 probe，只统计实际改牌的发牌）**：A=本提交 ai-latest，B=上一提交 ai-latest 的临时快照；seed `0x1116000000000003`，6 级 2/5/10/Q/K/A，固定 P0；实际发牌 10 000 副：

- 受影响发牌 3 256（32.6%）：A/B/平 = 483/141/2 632，p̂=0.5525，**99% Wilson 下界 0.5300 > 0.5，显著**。
- 受影响三元组 4 057 个：A/B/平 = 501/147/3 409，胜率 0.5436。
- 受影响三元组均值：净升级 +0.090、得分差 +3.48。

**新增 2 项测试、修改 2 项测试**（ai-follow.test.ts：新增 2 项、修改 1 项；strategy-fingerprint.test.ts：修改 1 项——镜像对决 oppLevel 189 → 196），引擎 1354 项 + arena 262 项 + CLI 87 项 + client 201 项 = 1904 项通过。

- **影响文件**：`packages/engine/src/ai-latest/helpers.ts`、`packages/engine/src/__tests__/ai-follow.test.ts`、`packages/arena/src/__tests__/strategy-fingerprint.test.ts`、`README.md`

## 2026-11-15 21:39

### Elo 批量对决支持每组单独指定 seed

**问题**：`run-elo-matchups.ts` 此前只能整批共用一个顶层 seed，想给某一组对决换种子（例如复现该组此前的测量）只能改共享配置、跑完整轮再改回来。

**修复**：`elo-matchups.json` 的对决支持 `[a, b, seed]` 三元组，第三项是该组 seed；`[a, b]` 省略种子时回落到顶层 `seed`，顶层也未给则该组报错。对决长度（2 或 3）、各元素类型与 seed 整数性均校验；每组命令使用自己的 seed，进度行与失败列表带上实际 seed，便于区分不同种子的测量。

**无新增测试**，引擎 1352 项 + arena 262 项 + CLI 87 项 + client 201 项 = 1902 项通过。

- **影响文件**：`packages/arena/scripts/run-elo-matchups.ts`

## 2026-11-15 21:12

### 发牌竞技场支持 probe：只统计实际改牌的发牌

**问题**：策略改动的显著性验证此前靠一次性脚本：复制临时 A/B 快照、手写条件、单独汇总。基线容易引到 main 之外的提交，条件与策略分支漂移时无人发现，跨 worker 的统计也要自己拼。

**修复**：`arena:deal` 新增 `--probe-module PATH` 与 `--probe-check N`。probe 模块导出 `hit(decision)`；A 侧仅在命中时再调用 B 比较牌，只有实际改牌的发牌/三元组进入 probe 统计（命中、改牌数、A/B/平、p̂、99% Wilson、均值），报告新增 `probe` 块并跨 worker 合并。达到 `--min-deals` 后，受影响发牌的 99% Wilson 下界 > 0.5 也会早停（probe 口径），窄分支不必白跑到上限。`--probe-check` 在正式跑前对前 N 副的每个决策同时查询 A/B，统计假阴性/假阳性；假阴性非 0 直接中止并打印样例。条件模块保持一次性、放 `/tmp`、不入库。README 中英参数表同步；新增 `deal-arena-probe` skill 记录口径与流程。

**新增 14 项测试**（probe.test.ts：新增 10 项；deal-ladder.test.ts：新增 4 项），引擎 1352 项 + arena 262 项 + CLI 87 项 + client 201 项 = 1902 项通过。

- **影响文件**：`packages/arena/src/probe.ts`、`packages/arena/src/probe-check.ts`、`packages/arena/src/deal-arena.ts`、`packages/arena/src/deal-ladder.ts`、`packages/arena/src/deal-run.ts`、`packages/arena/src/deal-child-run.ts`、`packages/arena/src/__tests__/probe.test.ts`、`packages/arena/src/__tests__/deal-ladder.test.ts`、`packages/arena/src/__tests__/fixtures/probe-fixture.mjs`、`README.md`

## 2026-11-15 15:41

### 第二家吊主单张：能盖过才出最大主牌，盖不过时按结构选牌

**问题**：第二家跟主牌单张时有两处问题。① 盖不过当前最大、且手里有拖拉机或可甩副牌时，`hasStrongFollowUp` 分支直接出最大主牌，不检查是否真能盖过：报告局面级 8、主 S、领出 S-K，手牌含 S9-SJ-SJ-SQ-SQ（主拖拉机 JJQQ），实际出 S-Q，本墩必输却白送最大主牌，还拆掉了触发「强牌」判断的拖拉机；副牌强牌同样受影响（领出 S-A、手牌 S-K/S-5 + ♣33♣44 时出 S-K）。② 盖不过时的兜底仍按有效点数升序（<=15 张）或旧避分梯子（>15 张）：前者不区分结构，会拆独立对与拖拉机（发牌 1201 的 ♦99-♦1010 + ♦J 出 ♦9、5639 的 ♠8♠8 + ♠9 出 ♠8、7193 的 ♣22-♣33 + ♣9♣9 出 ♣2）；后者与第四家盖不过时的选牌器不一致，>15 张仍可能先出分单或拆 A 以下非分对。

**修复**：① 「有强牌 → 出最大主牌」加上 `canBeatCards.length > 0` 前提，取牌池改为能盖过的主牌；盖不过时本墩必输，不再白送大牌。② 盖不过时 >15 张复用第四家的 `pickLosingTrumpSingle`（非分优先、有主局级牌排最后；最小候选会拆 A 以下非分对时改出最小非分单张）；<=15 张按结构四级选牌、不区分分牌与非分牌：A 以下单张 → A 以下独立对（不含拖拉机）→ A 以下拖拉机 → A 及以上（不分单张与对牌），同档取有效点数最小，同点数级牌优先不成对的单张。第三/第四家不动。`STRATEGY.md` 2.1 总原则 4/5 与具体牌型 3 同步；测试标题由「不管能否盖过」改为「能盖过时」。

**验证（发牌竞技场 probe，只统计实际改牌的发牌）**：A=本提交 ai-latest，B=上一提交 ai-latest 的临时快照；seed `0x0000000000004002`；实际发牌 68 000 副：

- 受影响发牌 15 754（23.2%）：A/B/平 = 2 247/1 832/11 675，p̂=0.5132，**99% Wilson 下界 0.5029 > 0.5，显著**。
- 受影响三元组 21 144 个：A/B/平 = 2 498/2 053/16 593，胜率 0.5105。
- 受影响三元组均值：净升级 +0.022、得分差 +0.89。

**新增 9 项测试、修改 2 项测试**（ai-position-follow.test.ts：新增 9 项；strategy-fingerprint.test.ts：修改 2 项），引擎 1352 项 + arena 248 项 + CLI 87 项 + client 201 项 = 1888 项通过。

- **影响文件**：`packages/engine/src/ai-latest/follow-trump.ts`、`packages/engine/src/ai-latest/STRATEGY.md`、`packages/engine/src/__tests__/ai-position-follow.test.ts`、`packages/arena/src/__tests__/strategy-fingerprint.test.ts`

## 2026-11-15 11:33

### 第三家凭手牌可证队友副牌顶张时不再盖队友

**问题**：第三家队友领出副牌单张/对子、第二家没毙时，只有「字面顶张」（A，A 为级时 K）才按加分处理；仅凭自己手牌就能证明领出已是本门顶张的局面仍会盖队友。报告局面（第 7 墩、第三家、级 6、主 D）：领出 ♣K、前序 ♣4，第三家手握两张 ♣A，实际出 ♣A 盖队友——两张 A 都在自己手里，外面已凑不出同花色盖过，出 A 既浪费顶张又拿不到加分。对子同理：领出 ♣K-K 时，每个更高点数只要手里有 1 张（如 1 张 A），外面就凑不出更高对子。

**修复**：新增 `teammateLeadIsTopByHand`，只看**自己手牌**，不查已出牌与底牌：单张要求每个更高非主点数 2 张都在手，对子要求每个更高点数至少 1 张在手；级牌是本门主牌，不参与比较。`canAddOnTeammateTopLead` 在既有 `canAddPoints` 口径上，仅对第三家追加该判据。单张跟牌、对子选择、短门填充统一改用它：判据成立时不再盖队友，按加分（最小分对/分牌）或避分（最小非分）选牌；只有一对 A 时唯一可出，不额外决策。`STRATEGY.md` 总原则 2 与具体牌型第 2/3 条同步。

**验证（发牌竞技场 probe，只统计实际改牌的发牌）**：A=本提交 ai-latest，B=上一提交 ai-latest 的临时快照；seed `0x0000000000003002`；实际发牌 20 000 副：

- 受影响发牌 3 225（16.1%）：A/B/平 = 629/301/2 295，p̂=0.551，**99% Wilson 下界 0.528 > 0.5，显著**。
- 受影响三元组 5 219 个：A/B/平 = 747/355/4 117，胜率 0.538。
- 受影响三元组均值：净升级 +0.076、得分差 +3.21。

策略指纹镜像对决 `oppLevel` 195→194。

**新增 8 项测试、修改 1 项测试**（ai-position-follow.test.ts：新增 8 项；strategy-fingerprint.test.ts：修改 1 项），引擎 1343 项 + arena 248 项 + CLI 87 项 + client 201 项 = 1879 项通过。

- **影响文件**：`packages/engine/src/ai-latest/helpers.ts`、`packages/engine/src/ai-latest/follow-offsuit.ts`、`packages/engine/src/ai-latest/index.ts`、`packages/engine/src/ai-latest/STRATEGY.md`、`packages/engine/src/__tests__/ai-position-follow.test.ts`、`packages/arena/src/__tests__/strategy-fingerprint.test.ts`

## 2026-11-14 22:42

### 第三/第四家吊主单张盖不过时统一垫牌优先级

**问题**：吊主单张、队友不大且自己盖不过时，第三家按结构优先的 avoid 梯子（非分单 < 分单 < 非分对 < 分对 < A/级牌/王）选牌，第四家按 `discardSort(false)`，两家不一致。第四家在有低非分单张时会拆 A 以下非分对；第三家即使有低非分单张，也会先出分单或拆对，没有落实「低非分单张优先」。

**修复**：抽出共享的 `pickLosingTrumpSingle`：以 `discardSort(false)` 为底座（非分先于分；有主局级牌排最后），若首选会拆 A 以下非分对且手里存在 A 以下非分单张，改出最小非分单张；A/王不再单独保底。第三家只在单张吊主、盖不过且 `tmWin === false` 时使用，`tmWin === true` 保留原梯子；第四家原 avoid 分支改调同一函数；对子/拖拉机/甩牌与加分分支不动。`STRATEGY.md` 同步 2.1 第 5 条的例外、2.2 第 8 条与第 4 条、2.3 第 2 条。

**验证（发牌竞技场，全场景）**：A=本提交 ai-latest，B=上一提交 ai-latest 的临时快照；seed `0x0000000000011140`，6 级 2/5/10/Q/K/A，固定 P0；实际发牌 60 000 副：

- 发牌 p̂=0.5058，**99% Wilson 下界 0.5005 > 0.5，显著**。

策略指纹镜像对决 `oppLevel` 196→195；README 的 ai-latest 行原已为「待重测」，未改。

**新增 1 项测试、修改 1 项测试**（ai-follow.test.ts：新增 1 项；strategy-fingerprint.test.ts：修改 1 项），引擎 1335 项 + arena 248 项 + CLI 87 项 + client 201 项 = 1871 项通过。

- **影响文件**：`packages/engine/src/ai-latest/follow-trump.ts`、`packages/engine/src/ai-latest/STRATEGY.md`、`packages/engine/src/__tests__/ai-follow.test.ts`、`packages/arena/src/__tests__/strategy-fingerprint.test.ts`

## 2026-11-14 12:14

### 级牌单张同点数优先不成对的单张

**问题**：多名玩家在出级牌单张时，比较器只看有效点数：有主局各门副级牌同为 eff 700、无主局全部级牌同为 eff 800，单张与对子成员撞成平局后回退到手牌顺序，于是拆对。受影响路径包括第二/第三/第四家的吊主避分与垫牌、加分垫牌、毙单张的 max/a-or-max、毙牌盖不过垫主牌、NT 吊主（`吊主(级牌)`）以及领出兜底 `出最小牌`。扫描 1000 场 × 10 手（起始种子 9,200,000，连续 1000 场）：修正前 57758 次级牌单张决策中 1047 次拆对（1.81%），分布在 14 类 reason。

**修复**：新增 `levelSingleTiebreak`/`sortPreferLevelSingle`：仅当两张都是级牌且有效点数相同时，不成对的单张排在前面；其余比较结果不变，因此不改任何点数、阈值或方向选择。接入 `discardSort`/`fillerSort`（同时修掉「10>K>5」分支提前 return、导致平局规则不可达的问题）、`minEff`/`maxEff` 的可选 `pool` 参数、吊主各单张排序、avoid 梯子 `trumpDumpCompare`、`pickTrumpByTier` 同档同点平局、第三家能盖同点平局、毙牌盖不过且无副牌时的 `trumpCards[0]`、NT 吊主级牌与领出兜底。同一批发牌重扫：56602 次级牌单张决策 0 拆对（10000 手 / 703628 决策）。

**验证边界**：这是零代价平局修正，只打破同点数级牌之间的平局，不改变任何非平局选择；本次没有对应的竞技场实测，因此不重测 Elo（README 当前刻度行已是「待重测」）。

**新增 9 项测试、修改 1 项测试**（ai-follow.test.ts：新增 9 项；strategy-fingerprint.test.ts：修改 1 项），引擎 1334 项 + arena 248 项 + CLI 87 项 + client 201 项 = 1870 项通过。

- **影响文件**：`packages/engine/src/ai-latest/utils.ts`、`packages/engine/src/ai-latest/position-policy.ts`、`packages/engine/src/ai-latest/follow-trump.ts`、`packages/engine/src/ai-latest/nt-trump.ts`、`packages/engine/src/ai-latest/lead.ts`、`packages/engine/src/ai-latest/generic-lead.ts`、`packages/engine/src/ai-latest/STRATEGY.md`、`packages/engine/src/__tests__/ai-follow.test.ts`、`packages/arena/src/__tests__/strategy-fingerprint.test.ts`

## 2026-11-12 23:42

### 提取 ai-1108 基线、归档 ai-1018

**问题**：2026-11-08 16:58 的「第四家盖不过时不加分」状态已实测 1332 分（2026-11-08 20:03 的 Elo 测量），但该状态尚未冻结为基线；`ai-1018` 已被后续基线覆盖，继续占用 engine 存量。

**修复**：`git archive` 提取 2026-11-08 16:58 的 `ai-latest/` 为 `packages/ai/src/ai-1108/`（22 文件，含当时的 `STRATEGY.md`，逐字节保持快照），注册 `ai1108` 命名空间与竞技场 `ai1108Strategy`，合法性用例使用 pair 34/35。归档 `ai-1018`：删除 `packages/engine/src/ai-1018/`，移除 engine 命名空间导出、facade 行、竞技场策略/分支、`record.ts` 帮助与 `record-e2e` 的未知策略断言，`baseline-facade` 的 engine 集合收窄为 `ai0907`；`deal-arena` 的既有用例改用 `ai-1106`。`elo-matches.json` 中 `ai-latest` 的 3 条实测记录改归 `ai-1108`（该分数即 2026-11-08 实测的 1332），并删除所有含 `ai-1018` 的 4 条边；`elo-calc.ts` 重算后剩余图连通，锚点 `ai-0929` 可解。两个竞技场入口（`run.ts` 与 `deal-run.ts`）的 `--strategy-b` 默认值由 `ai-1024` 改为 `ai-1108`，README 示例与参数表同步。README 中英历史基线列表、归档列表与 Elo 表同步：`ai-1108` 加入（1332），`ai-1018` 移入已归档移除，历史 Elo 行保留展示。

**新增 1 项测试、删除 1 项测试、修改 2 项测试**（historical-strategies.test.ts：新增 1 项、删除 1 项；baseline-facade.test.ts：修改 1 项；record-e2e.test.ts：修改 1 项），引擎 1325 项 + arena 248 项 + CLI 87 项 + client 201 项 = 1861 项通过。

- **影响文件**：`packages/ai/src/ai-1108/`（新目录，22 文件）、`packages/engine/src/ai-1018/`（删除）、`packages/engine/src/index.ts`、`packages/ai/src/index.ts`、`packages/arena/src/strategies.ts`、`packages/arena/src/record.ts`、`packages/arena/src/run.ts`、`packages/arena/src/deal-run.ts`、`packages/arena/src/__tests__/historical-strategies.test.ts`、`packages/arena/src/__tests__/baseline-facade.test.ts`、`packages/arena/src/__tests__/deal-arena.test.ts`、`packages/arena/src/__tests__/record-e2e.test.ts`、`packages/arena/scripts/elo-matches.json`、`README.md`

## 2026-11-12 22:51

### 队友大加分时不拆对凑数

**问题**：第四家/lead fallback 的「队友大 → 加分」分支用 `discardSort(true)` 取第一张，不看对子结构。领牌花色没有分牌时，加分排序退化成按点数从小到大：扫描示例（手 6 第 6 墩，NT 级 12）里队友 ♠Q 毙后，第四家跟 ♦ 从 ♦3♦3♦4♦7 里出 ♦3，拆了 ♦3♦3；`STRATEGY.md` 第三家第 6 条要求「加分不拆对」。

**修复**：该分支改用 `pickDiscards(leadSuitCards, 1, ctx, 'add')`——按 add 梯子整对消费，`need=1` 时放不下的对子跳过，取分单/非分单；有分单时仍照常加分。加分侧其余分支与避分侧不动。

**验证（发牌竞技场，全场景）**：A=本提交 ai-latest，B=上一提交 ai-latest 的临时快照；seed `0x1112000000000002`/`0x1112000000000003`/`0x1112000000000004`；实际发牌 23 750 副：

- seed `0x1112000000000002`：发牌 3 750 副。
- seed `0x1112000000000003`：发牌 10 000 副。
- seed `0x1112000000000004`：发牌 10 000 副。
- 合并：p̂=0.51013，**99% CI 下界 0.50177 > 0.5，显著**。

**新增 2 项测试、修改 1 项测试**（ai-follow.test.ts：新增 2 项；strategy-fingerprint.test.ts：修改 1 项——镜像对决 oppLevel 200 → 196），引擎 1325 项 + arena 248 项 + CLI 87 项 + client 201 项 = 1861 项通过。

- **影响文件**：`packages/engine/src/ai-latest/follow-offsuit.ts`、`packages/engine/src/__tests__/ai-follow.test.ts`、`packages/arena/src/__tests__/strategy-fingerprint.test.ts`

## 2026-11-12 21:44

### 盖不过/缺主垫副不再为凑数拆对

**问题**：必输墩的垫牌/跟小只看最小牌，不看对子结构，与 `STRATEGY.md` 第二家第 2/5 条不符。两处录像复现（2026-11-07 数据集）：第四家跟副牌单张 ♦A 盖不过时拆 ♦4♦4 出 ♦4，而手里唯一的非分单张是 ♦9；缺主垫两张副牌时拆 ♣3♣3 出 ♣2♣3，而最低两张非分单张是 ♣2♠3（♣A 不是分牌）。第三家「第二家毙了不能盖毙」「盖不过」、第四家「队友大但禁分」以及单张吊主无主垫副同样受影响。

**修复**：新增 `breaksPairIn`/`pickLowestAvoid`，按 avoid 梯子取最小：非分单 > 非分对 > 分单 > 分对；同档内优先不拆对，再取有效点数最小。`followOffSuitSingle` 四处改用它；`padWithDiscards` 在非 `tmWin` 时改用 `pickDiscards(..., 'avoid')`（整对消费）；`followTrumpLead` 单张吊主、无主可垫时同理。加分侧（`tmWin`）与持主不盖/主牌匹配分支不动。`STRATEGY.md` 无需改动（第二家第 2/5 条及第三/四家的交叉引用原本就这样规定）。

**验证（发牌竞技场，全场景）**：A=本提交 ai-latest，B=上一提交 ai-latest 的临时快照；seed `0x1112000000000002`；实际发牌 3 750 副：

- 发牌 p̂=0.5273，**99% CI 下界 0.5063 > 0.5，显著**。

**新增 6 项测试、修改 3 项测试**（ai-follow.test.ts：新增 6 项；strategy-fingerprint.test.ts：修改 3 项——镜像对决 oppLevel 191 → 200、AI 庄家扣底调用 6 → 7、client 种子局 100 分 / 15 墩 → 85 分 / 14 墩），引擎 1323 项 + arena 248 项 + CLI 87 项 + client 201 项 = 1859 项通过。

- **影响文件**：`packages/engine/src/ai-latest/utils.ts`、`packages/engine/src/ai-latest/follow-offsuit.ts`、`packages/engine/src/ai-latest/follow-trump.ts`、`packages/engine/src/ai-latest/helpers.ts`、`packages/engine/src/__tests__/ai-follow.test.ts`、`packages/arena/src/__tests__/strategy-fingerprint.test.ts`、`README.md`

## 2026-11-08 16:58

### 第四家盖不过时不再按跨 40 台阶加分

**问题**：第四家跟副牌单张、盖不过当前最大（本墩必归对手）时，`followOffSuitSingle` 仍先用 `attackerNearThreshold` 判断“加分可跨 40 台阶”，为真就用 `discardSort(true)` 加分排序。例：无主、闲家 75 分，P2 必须跟 ♥ 且盖不过 ♥A，仍出 ♥5（5 分）而不是 ♥6；本墩归庄家方，这 5 分进不了闲家的账，“75 + 5 = 80”的前提（本队赢墩）并不成立。

**修复**：该分支恒按 `discardSort(false)` 避分排序（非分牌优先），intent 标为 avoid；跨台阶判据只保留在“本队能赢 / 队友已大”的分支。原先锁定“拆 10 对跨 40”的测试同步改为“盖不过时不拆 10 对、出 ♠4”。策略指纹镜像 `oppLevel` 由 188 变为 191；client 种子局原始分仍为 100（15 墩不变）。README Elo 表未改（`ai-latest` 行本就待重测）。

**新增 1 项测试、修改 2 项测试**（ai-follow.test.ts：新增 1 项、修改 1 项；strategy-fingerprint.test.ts：修改 1 项——镜像对决 `oppLevel` 188 → 191、client 种子局仍为 100 分 / 15 墩），引擎 1317 项 + arena 248 项 + CLI 87 项 + client 201 项 = 1853 项通过。

- **影响文件**：`packages/engine/src/ai-latest/follow-offsuit.ts`、`packages/engine/src/__tests__/ai-follow.test.ts`、`packages/arena/src/__tests__/strategy-fingerprint.test.ts`

## 2026-11-08 15:02

### 第三家缺主、盖不过时避免送分

**问题**：两处第三家跟牌只看“大小/队友暂时大”，没有检查加分是否安全：

1. 主牌单张领出、第三家缺主（一张主牌都没有）时，`followTrumpLead` 的无主可垫分支按 `tmWin` 直接进加分排序。队友只是暂时大（例：领出低主单张 ♦4，第四家是庄家、主牌充足），本墩必输仍垫出 ♠K 送 10 分。
2. 副牌同花色盖不过第二家时，`followOffSuitSingle` 用 `minEff` 按有效点数取最小。例：必然跟 ♥ 且盖不过 ♥A，♥10 的 rank 比 ♥Q 小但 ♥10 是分牌，reason 标着“尽量少加分”却把 10 分送掉。

**修复**：前者改用 `canAddPoints(tmWin, position, leadCombo, ctx)` 决定垫牌排序——主牌单张/对子须 `isTrumpMax`，主拖拉机、甩主牌照旧加分；后者新增 `minAvoidPoint`，盖不过时优先非分牌里最小的，没有非分牌才出最小。`STRATEGY.md` 无需改动（原本就写“主牌单张/对子一般不加”“不能盖出小，尽量不加分”）。策略指纹的镜像对决 `oppLevel` 由 173 变为 188、client 种子局原始分由 95 变为 100（15 墩不变）；README Elo 表未改（`ai-latest` 行本就待重测）。

**新增 2 项测试、修改 2 项测试**（ai-follow.test.ts：新增 2 项；strategy-fingerprint.test.ts：修改 2 项——镜像对决 `oppLevel` 173 → 188、client 种子局原始分 95 → 100、15 墩不变），引擎 1316 项 + arena 248 项 + CLI 87 项 + client 201 项 = 1852 项通过。

- **影响文件**：`packages/engine/src/ai-latest/follow-trump.ts`、`packages/engine/src/ai-latest/follow-offsuit.ts`、`packages/engine/src/__tests__/ai-follow.test.ts`、`packages/arena/src/__tests__/strategy-fingerprint.test.ts`

## 2026-11-08 13:56

### 第三家跟主拖拉机领出时加分

**问题**：第三家跟队友的主牌拖拉机领出、第二家没盖过时，`canAddPoints` 对主牌领出先走 `isTrumpMax`（只认大王或特定小王对）。主拖拉机通常不含王，因此被误判为“不能安全加分”，第三家只按最小牌填充，漏掉本墩可加的分（例：领出 ♥10♥10♥9♥9 时，应垫 ♥5，实际垫 ♥4）。

**修复**：第三家、队友已大且领出为主牌拖拉机时，`canAddPoints` 直接返回 true，不再要求 `isTrumpMax`；其余主牌单张/对子与甩主牌判据不变。`STRATEGY.md` 同步注明主拖拉机也属于加分牌型。策略指纹的镜像对决 `oppLevel` 由 180 变为 173，README Elo 表未改（`ai-latest` 行本就待重测）。

**新增 2 项测试、修改 1 项测试**（ai-follow.test.ts：新增 2 项；strategy-fingerprint.test.ts：修改 1 项——镜像对决 `oppLevel` 180 → 173），引擎 1314 项 + arena 248 项 + CLI 87 项 + client 201 项 = 1850 项通过。

- **影响文件**：`packages/engine/src/ai-latest/helpers.ts`、`packages/engine/src/ai-latest/STRATEGY.md`、`packages/engine/src/__tests__/ai-follow.test.ts`、`packages/arena/src/__tests__/strategy-fingerprint.test.ts`

## 2026-11-08 09:26

### 第四家吊主对按 add/full 候选选对

**问题**：第四家闲家吊主对时，选对由“分对优先/最小能盖”等分散规则决定，没有把 add（保结构、保级牌对）与 full（实际跨过 40 台阶才动结构/级牌对）作为两套最终候选比较；自己能盖过对手时也缺少结构优先的 add 候选，可能为分提前拆拖拉机或动级牌对。

**修复**：新增 `chooseFourthTrumpPair`：第四家闲家、纯主牌对、本队能赢时，生成 add/full 两套最终候选。add 独立对优先、不拆拖拉机；独立对里先非常主分对（10>K>5），没有分对取最小非常主非分对；级牌对/王对默认保留，只有没有非常主对时才被迫使用。full 只从能跨过 add 台阶的非常主分对中选，允许拆拖拉机；没有非常主分对能跨时，才考虑等级为 5/10/K 的级牌对；王对不作为分对候选。两候选都必须合法且能赢，台阶相同选 add；原先埋在拆拖拉机路径里的第四家精确台阶比较并入该候选选择。README 的 Elo 表未改（`ai-latest` 行本就待重测）。

**新增 8 项测试**（ai-tractor-split.test.ts：8 项），引擎 1312 项 + arena 248 项 + CLI 87 项 + client 201 项 = 1848 项通过。

- **影响文件**：`packages/engine/src/ai-latest/follow-trump.ts`、`packages/engine/src/ai-latest/STRATEGY.md`、`packages/engine/src/__tests__/ai-tractor-split.test.ts`

## 2026-11-08 08:56

### 第四家吊主对按实际本墩得分跨 40 台阶

**问题**：第四家闲家吊主对时，是否“全力加分”由 `attackerNearThreshold` 的近 10 分闸门决定；对子一次可带 20 分，20 分差距下会漏判实际跨 40 台阶的情况。该闸门用的 `visibleTrickPoints` 只算领出与当前最大，第三家非最大但带分的牌不计入；第四家自己盖过对手时也没有 add/full 两套候选的台阶比较。

**修复**：新增 `attackerTier` 与 `attackerScoreAfterTrick`，本墩分按 `trickPlays` 全量累计（无完整记录时退回领出 + 当前最大）。第四家闲家、纯主牌对、本队能赢时，分别生成 add/full 最终候选；两者都必须合法且能赢，只有 full 赢墩后的闲家总分台阶严格更高才选 full，否则保留 add。该精确比较只用于第四家纯主牌对，不全局替换 `attackerNearThreshold`。README 的 Elo 表未改（`ai-latest` 行本就待重测）。

**新增 6 项测试**（ai-tractor-split.test.ts：6 项），引擎 1304 项 + arena 248 项 + CLI 87 项 + client 201 项 = 1840 项通过。

- **影响文件**：`packages/engine/src/ai-latest/helpers.ts`、`packages/engine/src/ai-latest/follow-trump.ts`、`packages/engine/src/__tests__/ai-tractor-split.test.ts`

## 2026-11-07 23:37

### 修正 AI 分牌估值中 K=5 的错误

**问题**：`follow-trump.ts` 的毙牌分值、第四家加分分值、对子总分/拖拉机分值和 `position-policy.ts` 的分对排序都把 K 当作 5 分；引擎计分 `cardPointsFromRank` 中 K 与 10 都是 10 分。第四家加分、盖毙和对子选择因此会把 K 排在 5 后面，或不按真实分值取最高。

**修复**：上述数值统一改用 `cardPointsFromRank`（K=10、5=5），保留级牌在毙牌分值中的保底例外；`position-policy.ts` 的跟牌分对顺序改为显式 `10 > K > 5`（策略偏好，行为不变）。README 的 Elo 表未改（`ai-latest` 行本就待重测）。

**新增 3 项测试**（ai-position-follow.test.ts：3 项），引擎 1298 项 + arena 248 项 + CLI 87 项 + client 201 项 = 1834 项通过。

- **影响文件**：`packages/engine/src/ai-latest/follow-trump.ts`、`packages/engine/src/ai-latest/position-policy.ts`、`packages/engine/src/__tests__/ai-position-follow.test.ts`

## 2026-11-07 22:05

### 提取 ai-1106 基线、归档 ai-0816，ai-0929 迁入 `@poker/ai`

**问题**：2026-11-06 的庄家方统一领出阶梯已经落地并实测 1304 分，但该状态尚未冻结为基线；`ai-0816` 已被后续基线覆盖，继续占用存量；`ai-0929` 仍留在 engine，包边界不完整。

**修复**：`git archive` 提取 2026-11-06 20:32 的 `ai/` 为 `packages/ai/src/ai-1106/`（22 文件，含当时的 `STRATEGY.md`，逐字节保持快照），注册 `ai1106` 命名空间与竞技场 `ai1106Strategy`，合法性用例使用 pair 32/33。归档 `ai-0816`：删除 `packages/engine/src/ai-0816/`，移除 engine 命名空间导出、facade 行、竞技场策略/分支与合法性用例，`baseline-facade` 的 engine 集合收窄为 `ai0907`/`ai1018`，并从 `elo-matches.json` 删除所有含 `ai-0816` 的 4 条边。`ai-0929` 用 `git mv` 从 `packages/engine/src/ai-0929/` 移到 `packages/ai/src/ai-0929/`，engine 删除导出、本包新增导出，快照内容不变。读数：`ai-1106` = 1304（拟合 1304.3），`ai-latest` 标待重测；`elo-matches.json` 中原 `ai-latest` 的 5 条实测记录改归 `ai-1106`。`elo-calc.ts` 重算后剩余图连通，锚点 `ai-0929` 仍可解。

**新增 1 项测试、删除 1 项测试、修改 1 项测试**（historical-strategies.test.ts：新增 1 项 ai-1106、删除 1 项 ai-0816；baseline-facade.test.ts：修改 1 项——engine 基线集合收窄为 ai0907/ai1018），引擎 1295 项 + arena 248 项 + CLI 87 项 + client 201 项 = 1831 项通过。

- **影响文件**：`packages/ai/src/ai-1106/`（新目录，22 文件）、`packages/ai/src/ai-0929/`（移动）、`packages/engine/src/ai-0929/`（移动）、`packages/engine/src/ai-0816/`（删除）、`packages/engine/src/index.ts`、`packages/ai/src/index.ts`、`packages/arena/src/strategies.ts`、`packages/arena/src/record.ts`、`packages/arena/src/__tests__/historical-strategies.test.ts`、`packages/arena/src/__tests__/baseline-facade.test.ts`、`packages/arena/scripts/elo-matches.json`、`README.md`

## 2026-11-07 21:56

### 第四家该加分没加：单张、对子与毙牌按最高分选牌

**问题**：决策扫描发现第四家“该加分没加”158 例：主牌单张只取最小能盖牌而忽略分牌（如 ♦K 能盖却出 ♦Q）；队友已大时对子分支先把非分对排在前面，分对即使不盖队友也不选；主牌对子无对可跟时填充牌按有效大小排序，不先垫分牌；缺门毙副对时级牌分对（如 ♣5♣5）被当作保底牌跳过。另有副牌三对拖拉机拆边时按避分选非分对，未取能盖的分对。

**修复**：第四家能盖过对手时，在能赢的牌里按 10 > K > 5 取最高分（级牌也计分），同分优先不拆对、再取最小；队友已大时对子槽不再要求 `canBeat`，分对优先，独立对优先于拆拖拉机；主牌对子/拖拉机无对可跟时填充牌先垫分牌、非分牌取最小；缺门毙副对的分牌值把级牌计入；副牌第四家必须盖过对手时，拆三对拖拉机边优先取分对。复测同一扫描：第四家“该加分没加”由 158 例降至 56 例；剩余 56 例均为缺门或短套垫牌时保留主牌的情况，本次不改，留待另行对照实验。

**新增 7 项测试、修改 2 项测试**（ai-position-follow.test.ts：新增 7 项；ai-follow.test.ts：修改 1 项；strategy-fingerprint.test.ts：修改 1 项——镜像对决 `oppLevel` 175 → 180），引擎 1295 项 + arena 248 项 + CLI 87 项 + client 201 项 = 1831 项通过。

- **影响文件**：`packages/engine/src/ai-latest/follow-trump.ts`、`packages/engine/src/ai-latest/follow-offsuit.ts`、`packages/engine/src/__tests__/ai-position-follow.test.ts`、`packages/engine/src/__tests__/ai-follow.test.ts`、`packages/arena/src/__tests__/strategy-fingerprint.test.ts`

## 2026-11-06 20:29

### 庄家方统一领出阶梯落地为主线

**问题**：默认 `ai-latest` 的庄家方领出仍由旧的庄1.5/庄2/庄3/庄4/庄4.5 阶梯决定，未采用已在竞技场验证过的统一阶梯；旧档实现仍留在领出路径上。

**修复**：把统一阶梯写入默认 `ai-latest`：庄家方 `庄1 → 通用2（不出纯主拖）→ 通用3 → 庄3.5（主拖）→ 通用4 → 通用5+`，闲家保持 `通用2（含主拖）→ 通用3 → 通用4`。庄3.5 仅有主局：庄家手牌 ≥20 不出含王/级牌的主拖，对家 ≥15 不出 0 分主拖；无主局不出庄3.5，主拖落回通用6。删除旧庄档实现（`tryLoneNonTopPair`、`tryDeclarerTractor`、`tryDeclarerTop`、`tryDeclarerTrumpTractor45`、`nt-lead.ts` 及其 T1 长花色记忆）；通用5 去掉仅供旧庄阶梯使用的直接断门副对分支。`hasWorthLeadCards` 与领出共用新的主拖过滤口径。README 两处 `ai-latest` Elo 改为待重测。

**竞技场结果**（用户实测）：A（统一阶梯） vs B（旧阶梯），seed `0x0000000000000031`，288000 场（144000 对决），耗时 27364s；结论 A 显著优于对方，leader=A，p̂=0.5024，99% CI 下界=0.5000（n=288000）。

**新增 14 项测试、删除 40 项测试、修改 6 项测试**（lead-general-ladder.test.ts：新增 14 项；ai-nt-lead.test.ts：删除 20 项；drain.test.ts：删除 6 项、修改 2 项；suit-memory.test.ts：删除 14 项；ai-leading.test.ts：修改 2 项；generic-lead.test.ts：修改 1 项；strategy-fingerprint.test.ts：修改 1 项——镜像对决 `oppLevel` 174 → 175），引擎 1288 项 + arena 248 项 + CLI 87 项 + client 201 项 = 1824 项通过。

- **影响文件**：`packages/engine/src/ai-latest/lead.ts`、`packages/engine/src/ai-latest/index.ts`、`packages/engine/src/ai-latest/attacker-lead.ts`、`packages/engine/src/ai-latest/drain.ts`、`packages/engine/src/ai-latest/generic-lead.ts`、`packages/engine/src/ai-latest/flush-detector.ts`、`packages/engine/src/ai-latest/suit-memory.ts`、`packages/engine/src/ai-latest/nt-trump.ts`、`packages/engine/src/ai-latest/nt-lead.ts`（删除）、`packages/engine/src/ai-latest/STRATEGY.md`、`packages/engine/src/__tests__/lead-general-ladder.test.ts`、`packages/engine/src/__tests__/ai-nt-lead.test.ts`（删除）、`packages/engine/src/__tests__/ai-leading.test.ts`、`packages/engine/src/__tests__/attacker-lead.test.ts`、`packages/engine/src/__tests__/drain.test.ts`、`packages/engine/src/__tests__/generic-lead.test.ts`、`packages/engine/src/__tests__/suit-memory.test.ts`、`packages/arena/src/__tests__/strategy-fingerprint.test.ts`、`README.md`

## 2026-11-02 19:56

### `@poker/ai` 增加 `ai-latest` 前向导出，消费方切换导入源

**问题**：`@poker/ai` 只导出历史基线；arena/cli/client 仍从 engine 取当前 AI，包边界不清晰，未来物理搬迁需要同时改所有消费方。

**修复**：在 `@poker/ai` 新增 `src/ai-latest/index.ts` 前向兼容 shim，从 engine 转出当前 AI 公开面；arena、cli、client 的 AI 导入改从 `@poker/ai` 取，调用点不变。策略代码与 18 个测试文件仍留在 engine；engine 根导出暂留（shim 依赖），物理搬迁时再删。cli/client 的 `dependencies` 增加 `@poker/ai`。`check-commits` 的 worktree 垫片改为按各 worktree 的包名补齐 `@poker/*` 链接，包改名后历史提交仍能解析。

**无新增测试**；引擎 1314 项 + arena 248 项 + CLI 87 项 + client 201 项 = 1850 项通过。

- **影响文件**：`packages/ai/src/ai-latest/`、`packages/ai/src/index.ts`、`packages/ai/README.md`、`packages/cli/src/index.ts`、`packages/cli/package.json`、`packages/client/src/store/gameStore.ts`、`packages/client/src/components/game/GameTable.tsx`、`packages/client/scripts/ui-player.ts`、`packages/client/package.json`、`packages/arena/src/strategies.ts`、`packages/arena/src/deal-filters.ts`、`packages/arena/src/types.ts`、`packages/engine/src/index.ts`、`package-lock.json`、`README.md`、`CLAUDE.md`、`.claude/skills/extract-ai-baseline/SKILL.md`、`.claude/skills/check-commits/check-commits.ts`

## 2026-11-02 19:41

### 基线包更名为 `@poker/ai`

**问题**：包名 `ai-baselines` 与「当前策略 `ai`」在命名上割裂，且包内内容早已不只基线（将承载当前策略的前向导出）。

**修复**：`packages/ai-baselines/` 更名为 `packages/ai/`，包名改为 `@poker/ai`；根 workspaces、`typecheck` 顺序、arena 依赖与导入、`check-commits` 的冻结快照根一并改名。行为不变。

**无新增测试**

- **影响文件**：`packages/ai-baselines/`、`packages/ai/`、`package.json`、`package-lock.json`、`packages/arena/package.json`、`packages/arena/src/strategies.ts`、`packages/arena/src/__tests__/baseline-facade.test.ts`、`README.md`、`CLAUDE.md`、`.claude/skills/check-commits/check-commits.ts`、`.claude/skills/check-commits/SKILL.md`、`.claude/skills/extract-ai-baseline/SKILL.md`、`.githooks/pre-push`

### 当前策略更名为 `ai-latest`

**问题**：当前策略目录与竞技场策略名都叫 `ai`，与历史基线 `ai-XXXX` 并列时语义不清；基线包改名 `@poker/ai` 后更易混淆。

**修复**：`packages/engine/src/ai/` 更名为 `ai-latest/`；engine 根导出、18 个测试文件的相对导入与 `gen-bottom-tests.ts`、竞技场策略名（`strategies.ts`、`run.ts`、`deal-run.ts`、`record.ts`、`elo-matches.json`）与 README/CLAUDE 文档同步。行为不变，策略指纹保持 174 / 6 / 95-15。

**修改 1 项测试**（record-run.test.ts：1 项——默认策略名断言），引擎 1314 项 + arena 248 项 + CLI 87 项 + client 201 项 = 1850 项通过。

- **影响文件**：`packages/engine/src/ai/`、`packages/engine/src/ai-latest/`、`packages/engine/src/index.ts`、`packages/engine/src/__tests__/`、`packages/engine/scripts/gen-bottom-tests.ts`、`packages/arena/src/strategies.ts`、`packages/arena/src/run.ts`、`packages/arena/src/deal-run.ts`、`packages/arena/src/record.ts`、`packages/arena/src/__tests__/strategy-fingerprint.test.ts`、`packages/arena/src/__tests__/record-run.test.ts`、`packages/arena/scripts/elo-matches.json`、`README.md`、`CLAUDE.md`、`.claude/skills/extract-ai-baseline/SKILL.md`、`.claude/skills/check-commits/check-commits.ts`、`.claude/skills/check-commits/SKILL.md`

## 2026-11-01 00:48

### 0a 扩展到有主局并去除 0b 的 G2

**问题**：

- 0a（上一墩自己领出某副花色、三家都跟不满、自己赢下 → 该门剩余全在手上）此前只在无主局启用；有主局即使三家已断门，也不把该门剩下的牌清掉。
- 0b（对子已绝）在有主局保留了 G2：两个对手上一墩必须跟满张数。对手缺门时本来就不可能再有该门对子，G2 反而把大量合法的对子领出/甩牌挡掉；20,600 手录像中，去掉 G2 后新增有主事件 2,311 次（1 对 2,122、2 对 170、3 对 19），多对甩牌经 `validateThrow` 全部合法。
- 第三家只识别 0b（`isFlushFollow`），不识别 0a 的整门甩牌；队友打 0a 时既不按加分优先级垫牌，也不保证不盖过队友。

**修复**：

- 0a 扩展到有主局：按剩余牌型的对数设门槛——0 对不甩；1 对要求领出前每人已出 ≥ 13 张；≥ 2 对总是甩。无主行为不变。`evaluateDrainedSuitLead` 返回 `throw | rejected`，领出阶梯只在实际甩出时返回；门槛拒绝时其他优先级照常，0b 仍可接管。
- 0b 去除 G2：有主/无主统一不再要求两个对手上一墩跟满张数；一对分支、队友未证绝时的 fallback、≥2 对且队友无对的整手甩牌同口径。队友对子状态检查（G1）不变。
- 新增 `detectTeammateSafeLead`：统一识别队友的 `flush`（0b 全对领出）与 `drained`（0a 整门甩牌，可含单张）两种安全领出。`canAddPoints`、`avoidBeatingTeammate`、两条缺门跟牌路径都改用它；`isFlushFollow` 保留为 `flush` 的薄包装。
- 20,600 手录像诊断：0a 有主证据 1,571 次（0 对 1,319 拒绝、1 对 ≤12 张 53 拒绝、1 对 ≥13 张 155、≥2 对 44）；第三家遇到 7,991 次有主副牌甩牌，未观察到“非顶张、非拖拉机、非 0a/0b”的形状，故未放宽无条件的第三家加分。
- 消融：V1（一对保留 G2）A share 0.4937，低于主体；V2（两家缺门不出单对）0.4998、10,000 副仅 8 副有符号；V3（0a 门槛拒绝后 0b 不接管）0.5002、51 副有符号。三者均不采纳，临时消融脚手架已删除。
- 主体 A/B（`ai` vs `ai-1031`，默认 6 级 × P0）：seed 0x51 p̂=0.5107、seed 0x52 p̂=0.5099，合并 20,000 副 p̂=0.5103（99% CI [0.5012, 0.5194]）；有主 A share 0.5124、+0.2374 分/发牌，无主 0.4986、−0.0187 分/发牌。

**新增 15 项测试、修改 2 项测试**（ai-flush-detector.test.ts：新增 15 项（0a 有主门槛、0b 去 G2、第三家 0a 安全领出等）；strategy-fingerprint.test.ts：修改 2 项——镜像对决 `oppLevel` 173 → 174、AI 庄家扣底调用 7 → 6、client 种子局仍为 95 分 / 15 墩），引擎 1314 项 + arena 248 项 + CLI 87 项 + client 201 项 = 1850 项通过。

- **影响文件**：`packages/engine/src/ai/flush-detector.ts`、`packages/engine/src/ai/lead.ts`、`packages/engine/src/ai/helpers.ts`、`packages/engine/src/ai/follow-offsuit.ts`、`packages/engine/src/ai/index.ts`、`packages/engine/src/ai/STRATEGY.md`、`packages/engine/src/__tests__/ai-flush-detector.test.ts`、`packages/arena/src/__tests__/strategy-fingerprint.test.ts`

## 2026-10-31 22:20

### 提取 ai-1024、ai-1031 基线并归档 ai-1005

**提取 ai-1024**：`git archive` 提取 2026-10-24 11:41 的 `ai/` 为 `packages/ai-baselines/src/ai-1024/`（23 文件，含当时的 `STRATEGY.md`；与 `packages/engine/src/ai/` 逐字节一致）。在 `@poker/ai-baselines` 注册 `ai1024` 命名空间，竞技场注册 `ai1024Strategy` / `strategyByName('ai-1024')`，合法性用例使用 pair 30/31。该状态在 2026-10-24 同日 seed 48 实测 Elo 1292：`ai-1024` 对 `ai-0907` / `ai-0929` / `ai-1018` 的胜率 0.5885 / 0.5413 / 0.5133 写入 `elo-matches.json`（`ai-1005` 已归档，其对决记录不写入）。两个竞技场入口（`run.ts` 与 `deal-run.ts`）的 `--strategy-b` 默认值由 `ai-1018` 改为 `ai-1024`，README 示例与参数表同步。

**提取 ai-1031**：`git archive` 提取 2026-10-31 18:17 的 `ai/` 为 `packages/ai-baselines/src/ai-1031/`（23 文件，含当时的 `STRATEGY.md`；与 `packages/engine/src/ai/` 逐字节一致）。快照 import 了 `../revealing/index.js`，在 `packages/ai-baselines/src/revealing/index.ts` 补第七个 shim。在 `@poker/ai-baselines` 注册 `ai1031` 命名空间，竞技场注册 `ai1031Strategy` / `strategyByName('ai-1031')`，合法性用例使用 pair 28/29。

**归档 ai-1005**：删除 `packages/engine/src/ai-1005/`；引擎命名空间导出移入「archived & removed」注释（2026-10-31）；`@poker/ai-baselines` facade、竞技场 import/策略委托/分支/`record.ts` 帮助、historical 用例一并移除；`baseline-facade` 的 engine 基线期望集合收窄。`elo-matches.json` 删除所有含 `ai-1005` 的 4 条边；`elo-calc.ts` 重算后剩余图仍连通，锚点 `ai-0929` 可解。README 中英历史基线列表、参数表与 Elo 表同步：`ai-1024` 与 `ai-1031` 加入，`ai-1005` 移入已归档移除，历史 Elo 行保留展示。

**新增 2 项测试、删除 1 项测试、修改 1 项测试**（historical-strategies.test.ts：新增 2 项（ai-1024、ai-1031）、删除 1 项（ai-1005）；baseline-facade.test.ts：修改 1 项），引擎 1299 项 + arena 248 项 + CLI 87 项 + client 201 项 = 1835 项通过。

- **影响文件**：`packages/ai-baselines/src/ai-1024/`（新目录，23 文件）、`packages/ai-baselines/src/ai-1031/`（新目录，23 文件）、`packages/ai-baselines/src/revealing/index.ts`（新）、`packages/ai-baselines/src/index.ts`、`packages/engine/src/ai-1005/`（删除）、`packages/engine/src/index.ts`、`packages/arena/src/strategies.ts`、`packages/arena/src/record.ts`、`packages/arena/src/run.ts`、`packages/arena/src/deal-run.ts`、`packages/arena/src/__tests__/historical-strategies.test.ts`、`packages/arena/src/__tests__/baseline-facade.test.ts`、`packages/arena/scripts/elo-matches.json`、`README.md`

## 2026-10-31 18:17

### 0b 多对甩牌先验队友，无法证明时先出一对

**问题**：0b（对子已绝 → 把该门剩下的对甩出）在 ≥2 对时是甩牌，`validateThrow` 会检查包括队友在内的三家；但 `detectFlushEvidence` 的 G1 对队友只在上一墩 `reqPairs >= 2` 时检查，`reqPairs === 1` 时跳过。于是队友上一墩跟过一对、但手里仍留着更大的该门对子时，0b 仍把剩余对拼成甩牌，被引擎判非法、强制降级并罚分。全量录像 160 万手（有主 1,105,597 手、无主 494,403 手）；有主局 0b 多对甩牌尝试 35,477 次，非法 **1,780 次（5.0%）**；阻断者全部是队友，`reqPairs` 全部为 1，队友实出对数全部 ≥ 1。无主局同一分支同样受影响：100k 抽样中修复前 91 次非法甩牌（已按 0a 优先与长花色 skip 过滤）。另一方面，只按「队友无对」的证明决定甩或不甩，会把 8,705 次原本合法的甩牌保守放弃（33,697 次合法甩牌中的 25.8%）。

**修复**：

- `detectFlushEvidence` 的 G1 改为由 `checkPartnerPairs` 显式控制是否检查队友——推断本身与 `reqPairs` 无关，对三家同口径；开启时返回值带 `partnerPairStatus: 'none' | 'unknown'`。`skipPartnerPairCheck` 仍供跟牌侧（第三家回看队友甩牌）使用，两者同时传时以后者为准。
- `tryLeadFlushThrow` 一次取「对手无对 + 队友对子状态」：剩余 **≥2 对**且队友已被证明无对 → 整手甩出；队友跟满要求对数、状态未知 → 不甩，改为**先出一对**，避免整手甩牌被队友留着的对阻断。先出的一对优先独立对、不拆拖拉机：独立分对按领出侧 K > 10 > 5，无独立分对取最大独立非分对；没有独立对时按同一优先级从拖拉机对里拆一对。对手已被证明无对，这一对在第二/四家不毙时必归我方，同时把队友该门的对逼出来。**1 对**仍是普通对子领出，不走 `validateThrow`，不查队友。有主 G2 保留，无主仍跳过。
- 有主局全量重放中，修复前 1,780 次非法甩牌全部不再由 0b 甩出；剩余 24,992 次 0b 甩牌经 `validateThrow` 全部合法（0 非法）。严格证明下会被放弃的 8,705 次局面现在改为先出一对；这 1,780 个有主历史局面的整条领出阶梯改为：对子 1,576、拖拉机 117、**合法甩牌 54**、单张 33，非法甩牌 0。

**新增 15 项测试、修改 3 项测试**（ai-flush-detector.test.ts：新增 15 项（重写 G1/0b 套件后净增，含 1 项无主；并更新既有断言以适配 `partnerPairStatus`）；strategy-fingerprint.test.ts：修改 3 项——镜像对决 `oppLevel` 171 → 173、AI 庄家扣底调用仍为 7、client 种子局仍为 95 分 / 15 墩），引擎 1299 项 + arena 247 项 + CLI 87 项 + client 201 项 = 1834 项通过。

- **影响文件**：`packages/engine/src/ai/flush-detector.ts`、`packages/engine/src/ai/STRATEGY.md`、`packages/engine/src/__tests__/ai-flush-detector.test.ts`、`packages/arena/src/__tests__/strategy-fingerprint.test.ts`、`README.md`

## 2026-10-31 17:25

### 跟牌侧拆拖拉机按结构与分对优先级选牌

**问题**：同花色对牌跟出时，如果手里没有独立对、必须拆拖拉机，旧实现按该门 rank 最小的一对选牌，既不看分对，也不优先保留拖拉机；更严重的是，存在独立对时也可能因为 rank 排序而拆掉拖拉机。典型：领出 ♥A 对，第三家只有 ♥K-Q 拖拉机时出 Q 而不是 K；独立 ♥J-J + ♥5-4 拖拉机时拆 5-4 出 4。

**修复**：

- 对子领出和甩牌对子槽改走统一的 `selectFollowPairs`：有独立对时先用独立对，不拆拖拉机；必须拆拖拉机时按结构/分对规则选边缘对。现有“能盖就盖”的判定保持不变——决定盖牌时只在能盖的候选对里按新规则选。
- **canAddPoints = true**：长拖优先于 2 对；长拖边缘有分对时按跟牌侧 10>K>5 全局选，无分边缘时取最短长拖的最小边缘；只有 2 对拖拉机时，有分对按 10>K>5，否则取全局最小非分对。
- **canAddPoints = false**：先排除 5/10/K 对；长拖有非分边缘取最短长拖的最小非分边缘；长拖没有非分边缘但 2 对拖拉机有非分对时转拆 2 对；只有一把长拖且两边全为分对时拆其中最小的非分对（如 KKJJ1010、等级 Q 拆 J）。
- **第二家**：手牌 >15 按 canAddPoints=false；≤15 分与非分一视同仁，先按结构长度筛选，再取最小边缘对。**第三/四家全力加分**：忽略结构按 10>K>5 选，无分对时回退普通加分结构。
- 有主局主牌对子（吊主对、甩主牌对子槽）也走同一套拆对规则：无独立主对时由 `pickTractorSplitPair` 按结构与分对优先级选边缘对，跨组拖拉机（王、级牌、主 A）按有效大小判定；独立对保持原选择。无主局主牌仍走 NT 独立分支。STRATEGY.md 2.4 与 2.2 第 5 条已同步。
- 主牌扩展是**规则统一**而非收益改动：10,001 副同状态对照中吊主对出牌变化 86 次；10,000 副 deal 竞技场 A/B（仅单对领出子集）p̂=0.5007，99% CI 下界 0.4878，不显著。

**新增 30 项测试、修改 4 项测试**（ai-tractor-split.test.ts：新增 30 项；ai-follow.test.ts：修改 1 项；strategy-fingerprint.test.ts：修改 3 项），引擎 1284 项 + arena 247 项 + CLI 87 项 + client 201 项 = 1819 项通过。

- **影响文件**：`packages/engine/src/ai/follow-offsuit.ts`、`packages/engine/src/ai/follow-trump.ts`、`packages/engine/src/ai/helpers.ts`、`packages/engine/src/ai/STRATEGY.md`、`packages/engine/src/__tests__/ai-tractor-split.test.ts`、`packages/engine/src/__tests__/ai-follow.test.ts`、`packages/arena/src/__tests__/strategy-fingerprint.test.ts`、`README.md`

## 2026-10-29 21:34

### 亮主按当前力量剪枝：不可能生效时不调用 AI

**问题**：发牌期每家每落一张牌都会调用一次 `aiTryReveal`（每小局 400 次）。原实现不论当前亮主是什么力量，都对大小王与四门级牌各做一次 `filter`；而大多数调用在规则上注定返回 `null`（例如他人已亮对级牌、手里没有对王；他人已亮对大王等）。常主对牌（对级牌/对王）也因此每次都要重新扫一遍。

**修复**：

- 新增 `canRevealOrOverride`（`revealing/index.ts`）：一次遍历手牌，按当前亮主力量判断是否**可能**产生会生效的亮主——无人亮主（任意级牌/对王）→ 他人单张（对级牌/对王）→ 对级牌（对王）→ 对小王（对大王）→ 对大王（不可能），自己的单张只认同花色对级牌自保。
- `aiTryReveal` 顶部先用它早退；后续分支仍保留一次遍历计数（常主对牌 = 计数 `>= 2`）。
- 竞技场 `Strategy` 增加 `revealsOnlyWhenEffective`（6 个内置策略为 true）：`dealAndReveal` 在规则上不可能生效时跳过调用；未声明的自定义策略照常调用，以保留失败尝试写入 `state.reveals` 的行为（`record-hooks` 测试锁住）。CLI 与 client 的 AI 发牌循环使用同一判据。
- 实测每小局调用从 **400 次降到约 1.8 次（跳过 99.6%）**，`ai` vs `ai` 与 `ai` vs `ai-1018` 相同。等价性用 4 万手牌 × 7 种 `currentReveal` = 112 万次调用对照旧实现，**0 差异**；800 手录制分片逐字节一致。

**新增 6 项测试**（revealing.test.ts：6 项）；引擎 1254 项 + arena 247 项 + CLI 87 项 + client 201 项 = 1789 项通过。

- **影响文件**：`packages/engine/src/revealing/index.ts`、`packages/engine/src/ai/index.ts`、`packages/engine/src/__tests__/revealing.test.ts`、`packages/arena/src/types.ts`、`packages/arena/src/strategies.ts`、`packages/arena/src/match.ts`、`packages/arena/src/__tests__/record-hooks.test.ts`、`packages/arena/src/__tests__/record-parse.test.ts`、`packages/cli/src/index.ts`、`packages/client/src/store/gameStore.ts`

## 2026-10-29 20:25

### 竞技场 benchmark 接入 worker 池，默认 worker 数改为物理核

**问题**：`--benchmark` 直接调用 `runPairs`，`--workers` 被忽略，测出的始终是单进程数字；`run`/`deal-run`/`record` 默认 `min(8, 逻辑核数)`，在本机 4 逻辑核 / 2 物理核上过度订阅——record 4,000 手用 4 worker 反而比 2 worker 慢（35s vs 30s）。

**修复**：

- `runBenchmark` 在 `--workers > 1` 时创建 `ChildPool`，用 `splitPairs` 把对决切成约 `workers × 4` 个连续块并行执行；输出标注 `workers=N`。实测 `--benchmark 200`：1 worker 5.23 ms/小局，2 workers 4.38 ms/小局（含启动）。
- 新增 `workers.ts`：macOS 读 `sysctl -n hw.physicalcpu`、Linux 解析 `/proc/cpuinfo` 的 `(physical id, core id)` 去重，探测失败退回逻辑核；`run`、`deal-run`、`record` 默认改为 `min(8, 物理核数)`（`--workers` 仍可显式覆盖），帮助文本同步。

**新增 5 项测试**（workers.test.ts：5 项）；引擎 1248 项 + arena 247 项 + CLI 87 项 + client 201 项 = 1783 项通过。

- **影响文件**：`packages/arena/src/run.ts`、`packages/arena/src/deal-run.ts`、`packages/arena/src/record.ts`、`packages/arena/src/workers.ts`、`packages/arena/src/__tests__/workers.test.ts`

## 2026-10-29 20:24

### 引擎 AI 领出路径缓存重复的牌型分解与控制张分析

**问题**：领出阶梯的相邻档位各自重新分析同一手牌。实测每小局 `computeOffSuitControls` 调用 68.9 次、唯一输入仅 8.35 个（8.3× 冗余），`extractComponents` 764.9 次 / 30.2 个唯一输入（25.4× 冗余）；CPU 采样中 `pattern/` + `comparing/` 合计 52%，是竞技场与记录器的主要成本。

**修复**：给共享的 `extractComponents`（`comparing/index.ts`）与当前 `ai` 的 `computeOffSuitControls`（`ai/bottom-controls.ts`）加**精确输入缓存**：键包含牌 id 序列（保序）、级牌、主牌花色、`exclude` 与动态顶张；容量 8192、FIFO 淘汰，单进程内存有界。返回的数组按只读共享——现有消费者均只读取或用 id 做集合。行为不变：同一 seed 的 800 手录制分片逐字节一致。单进程 arena：`ai` vs `ai` 10.01 → 4.34 ms/小局（2.31×），`ai` vs `ai-1018` 7.69 → 5.23 ms/小局（1.47×）。

**新增 6 项测试**（comparing.test.ts：3 项、bottom-controls.test.ts：3 项）；引擎 1248 项 + arena 242 项 + CLI 87 项 + client 201 项 = 1778 项通过。

- **影响文件**：`packages/engine/src/comparing/index.ts`、`packages/engine/src/ai/bottom-controls.ts`、`packages/engine/src/__tests__/comparing.test.ts`、`packages/engine/src/__tests__/bottom-controls.test.ts`

## 2026-10-28 22:22

### 竞技场发牌改为与记录器相同的 64 位 seed + sfc32 顺序流

**问题**：竞技场仍用 32 位 seed + `hashMix` / `seededShuffle` 逐手独立派生，与记录器（64 位 base seed + 每条链一个 sfc32 顺序流）不一致：同一 seed 下竞技场第 i 手的牌与数据集链第 i 手对不上，seed 空间也只有 2^32。

**修复**：

- `rng.ts` 改为直接复用 `record-rng.ts` 的派生：对决 k 即链 k（`deriveChainSeed(baseSeed, k)`），第 i 手 = 该链 deck 流第 i 次 `drawDeck()`；`deckForHand(seed, k, i)` 与记录器链 k 的第 i 手逐张相同。删除 `hashMix`。
- `playMatch` 与 `runDealDeals` 持有顺序流（发牌竞技场先快进到 `dealStart`，再连续取牌）；`runDealSweep` 新增可选 `deck`，避免按 `dealIndex` 重放整条流。散布在各处的随机访问仍走 `deckForHand` 的逐步重放。
- seed 规范为 `0x` + 16 位十六进制：CLI `--seed` 接受十进制或 `0x` 十六进制、按无符号 64 位校验（越界报错、不静默截断），默认改为时间戳 + pid + 8 字节随机派生；子进程、检查点、报告与 JSON 统一记录规范形式。
- 镜像契约不变：两场各自从同一 chain seed 重建流，第 i 手仍是同一副牌。Elo 是统计估计，换抽样流不改标。

**新增 6 项测试、删除 3 项测试、修改 2 项测试**（arena：rng.test.ts 重写为 10 项；strategy-fingerprint.test.ts 1 项；progress.test.ts 1 项）

- **影响文件**：`packages/arena/src/rng.ts`、`packages/arena/src/record-rng.ts`、`packages/arena/src/match.ts`、`packages/arena/src/run-pairs.ts`、`packages/arena/src/run.ts`、`packages/arena/src/deal-arena.ts`、`packages/arena/src/deal-run.ts`、`packages/arena/src/child-run.ts`、`packages/arena/src/deal-child-run.ts`、`packages/arena/src/deal-report.ts`、`packages/arena/src/progress.ts`、`packages/arena/src/upgrade-log.ts`、`packages/arena/src/record-format.md`、`packages/arena/src/__tests__/rng.test.ts`、`packages/arena/src/__tests__/strategy-fingerprint.test.ts`、`packages/arena/src/__tests__/progress.test.ts`、`packages/arena/src/__tests__/mirror-invariant.test.ts`、`README.md`

### 修复首局亮主换庄时升级记到预定庄家队

**问题**：首局亮主可能让另一队的人成为庄家，此时 `ev.teamBanker` 与循环起点的预定庄家不同；`playMatch` 却按预定庄家的 `team` 选择升级队伍与升级起点，等级被写到错误的一队。旧发牌序列未命中该分支，新发牌（pair 0 首局）立即暴露：B 队的 2→4 记到 A 队，`arena-e2e` 的等级账本一致性失败。

**修复**：升级队伍与升级起点都按实际庄家（`ev.teamBanker`）取，与 CLI `settleRound(declarerIdx)` 一致；轮转本来就已用 `ev.declarerIdx`。既有 `arena-e2e` 等级账本测试覆盖该分支。

**无新增测试**；引擎 1242 项 + arena 242 项 + CLI 87 项 + client 201 项 = 1772 项通过。

- **影响文件**：`packages/arena/src/match.ts`

## 2026-10-27 22:32

### 新增牌局解析器（record-parse）：ParsedHand、手牌重建与结构校验

**问题**：录制数据集只有二进制 reader；下游分析要自己解码、展开出牌顺序、重建扣底后手牌和逐墩手牌，容易重复实现且缺少统一校验。亮主只记录生效项后，还需要一个明确的地方把 `dealIndex`/手牌前缀与最终主牌对齐。

**修复**：

- 新增 `packages/arena/src/record-parse.ts`：`parseHand` 输出 `ParsedHand`（meta、context、trump、deck、最终 bottom、生效 reveals、failedThrows、按出牌顺序展开的 tricks、settlement），并做严格结构校验。
- 新增 `dealtHands` / `initialBottom` / `declarerHandBeforeBury` / `openingHands` / `handAtDealIndex` / `attackerPointsRaw` / `attackerPointsBeforeTrick` / `attackerPointsAfterLead` 等机械 helper；四家手牌由 deck + bottom 反推，不重建 `GameState`/`AIContext`。
- 新增 `iterateParsedHands` / `iterateShard` / `getParsedHand`：按 chain→shard→chainHandIndex 流式读取；有 filter 时用 `.idx` 字段预筛，predicate 在解码后执行；默认拒绝 `manifest.status === running`，截断尾部视为正常结束；坏记录抛 `RecordParseError`（带 chain/shard/offset/index），可选 `skipBad`。
- 校验覆盖 deck/bottom/发牌与扣底手牌、trick 张数/座位/lead 链、出牌与底牌覆盖 108 张、reveal 的 `dealIndex`/前缀/`canOverride`/最终主牌、failedThrows 的时机/归属/罚分与 running 分，以及 random/rules context flags。解析器只给事实，不做概率/场景判定或反事实模拟。

**新增 5 项测试**（record-parse.test.ts：5 项），引擎 1242 项 + arena 239 项 + CLI 87 项 + client 201 项 = 1769 项通过。

- **影响文件**：`packages/arena/src/record-parse.ts`、`packages/arena/src/__tests__/record-parse.test.ts`、`packages/arena/src/record-format.md`

## 2026-10-25 14:49

### 新增牌局录制数据集（record）：分片二进制 + 随机访问 reader

**问题**：竞技场与发牌竞技场只输出聚合统计，没有逐手牌局数据。后续分析（按等级/庄位/主牌分层、逐墩复盘）需要可复现、可随机访问的原始小局数据集；现有 seed 派生（`hashMix`/`seededShuffle`）是镜像对局口径，不能当作顺序发牌流复用。

**修复**：

- 新增 `npm run record`：每条链一路顺序 sfc32 流（deck 与 context 分离），`random` 模式按 52 手分层块覆盖 13 等级 × 4 庄位，`rules` 模式为无必打的 2..A 循环。默认 100 万手、`min(8, cpus, hands)` 条 fork 子进程链；**不做链内去重**，每手直接消费一次 deck 流，`chainHandIndex` 与流位置一一对应。
- 记录自包含：原始 108 张 deck、扣底后底牌、**生效**亮主序列（含 `dealIndex`）、非法甩牌原始意图与罚分（`failedThrows`）、逐墩出牌/赢家/分、结算字段与 context/推进信息；四家手牌由 deck + declarer + bottom 反推。
- 亮主只记录改变 `currentReveal` 的生效项；合法但未生效的反主、主动 pass、非法选项都不记录。解析器在有合法选项而无生效条目时按 pass 处理；失败反主并入 pass，不区分。
- 自定义小端格式 v1：`.bin`（长度前缀 + footer）与 `.idx`（32 字节 entry，含 block/cell/level/declarer/trump）分片，`manifest.json` 临时文件 + rename 原子写；`RecordDataset` 支持按全局/链内 handIndex 随机访问，`.idx` 缺失或截断时扫描 `.bin` 长度前缀重建。旧 v1 布局已作废，不保留旧录像。
- 每 `flushHands` 手 flush、每 `shardHands` 手换分片；SIGINT/SIGTERM 只置停止标志，打完当前手、写 footer、关闭后再退出。`aborted`/`errors > 0`/策略异常立即停止全部链；空牌、跟牌长度兜底、非法扣底计入 `errors`；出错手不写数据集，另存 `errors/chain-XX-hand-YYYYYY.json`。
- `playHand` 增加 `onComplete` / `onReveal` / `onThrowFailure` 三个纯捕获回调，不改出牌逻辑、不改竞技场结果；不改策略、竞技场 `rng.ts` 与 Elo（Elo 表不动，策略指纹不变）。新增 `scripts/record-inspect.ts`、`src/record-format.md` 与中英 README 入口。

**新增 53 项测试**（record-hooks.test.ts：6 项；record-rng.test.ts：10 项；record-codec.test.ts：13 项；record-run.test.ts：14 项；record-writer.test.ts：6 项；record-e2e.test.ts：4 项），引擎 1242 项 + arena 234 项 + CLI 87 项 + client 201 项 = 1764 项通过。

- **影响文件**：`package.json`、`packages/arena/package.json`、`packages/arena/src/match.ts`、`packages/arena/src/types.ts`、`packages/arena/src/record.ts`、`packages/arena/src/record-worker.ts`、`packages/arena/src/record-run.ts`、`packages/arena/src/record-rng.ts`、`packages/arena/src/record-types.ts`、`packages/arena/src/record-codec.ts`、`packages/arena/src/record-writer.ts`、`packages/arena/src/record-format.md`、`packages/arena/src/__tests__/record-fixtures.ts`、`packages/arena/src/__tests__/record-hooks.test.ts`、`packages/arena/src/__tests__/record-rng.test.ts`、`packages/arena/src/__tests__/record-codec.test.ts`、`packages/arena/src/__tests__/record-run.test.ts`、`packages/arena/src/__tests__/record-writer.test.ts`、`packages/arena/src/__tests__/record-e2e.test.ts`、`packages/arena/scripts/record-inspect.ts`、`README.md`

## 2026-10-25 10:43

### 新增 @poker/ai-baselines 过渡包，统一基线导入入口

**问题**：五条历史基线直接放在 `packages/engine/src/ai-XXXX/`，由 engine 根 index 以命名空间导出，arena 也从 `@poker/engine` 导入它们。提取/归档基线要同时改 engine 导出与 arena 导入，新基线只能继续堆进 engine；client/CLI 的 tsc 还会通过 engine 根 barrel 把 81 个快照文件全部拉进程序，engine 的 build 也始终包含它们。

**修复**：

- 新增 `packages/ai-baselines`：过渡期用显式 re-export 把 engine 仍持有的五条存量基线统一到 `@poker/ai-baselines`，engine 根导出保留作兼容；arena 改为只从此包导入基线，提取/归档不再改 arena 的导入源。
- 包根放 6 个 shim（`types`/`model`/`pattern`/`comparing`/`following`/`leading`），把历史快照的 `../xxx.js` 映射到 `@poker/engine` 的公开导出；新基线可直接从 `git archive` 逐字放进 `src/ai-XXXX/`，不改冻结文件。
- 新增 `baseline-facade` 一致性测试：engine 导出的每个 `aiXXXX` 命名空间必须由新包以同一对象身份导出，防止 facade 漏接或归档漏删。
- 根 workspace / typecheck 接入新包（engine → ai-baselines → arena → cli → client → skills）；`test:all` 仍为四包（新包无独立测试套件，由 arena 测试间接覆盖）。本提交无策略行为变更，Elo 数值不变。

**新增 1 项测试**（baseline-facade.test.ts：1 项），引擎 1242 项 + arena 181 项 + CLI 87 项 + client 201 项 = 1711 项通过。

- **影响文件**：`package.json`、`package-lock.json`、`.githooks/pre-push`、`packages/ai-baselines/package.json`、`packages/ai-baselines/tsconfig.json`、`packages/ai-baselines/README.md`、`packages/ai-baselines/src/index.ts`、`packages/ai-baselines/src/types.ts`、`packages/ai-baselines/src/model.ts`、`packages/ai-baselines/src/pattern/index.ts`、`packages/ai-baselines/src/comparing/index.ts`、`packages/ai-baselines/src/following/index.ts`、`packages/ai-baselines/src/leading/index.ts`、`packages/arena/package.json`、`packages/arena/src/strategies.ts`、`packages/arena/src/__tests__/baseline-facade.test.ts`、`CLAUDE.md`、`README.md`

## 2026-10-24 22:52

### 策略指纹集中到 arena

**问题**：三条种子断言——镜像对决 `oppLevel`、AI 庄家扣底调用次数、client 种子局原始分/墩数——都由当前 `ai/` 的行为决定，策略每迭代一次就跟着变，却散落在 `arena-e2e`、`bottom-exchange-input`、client `gameStore` 三个文件里：改策略要在三个地方同步改，client 测试还重复锁定了 arena 已经覆盖的行为。10-18 的领出阶梯重写正是这样漏声明的（提交信息只写了 engine 的新增/删除）。

**修复**：

- 新增 `packages/arena/src/__tests__/strategy-fingerprint.test.ts`，集中三项指纹：镜像对决（seed 42，20 对）、AI 庄家扣底调用（seed 42，pair 0–2，7 次且恒为 33 张）、client 种子局（首局 105 分 / 15 墩）。client 首局用 `seededShuffle(createFullDeck(), 42)` 发牌，这里用同一副牌经 arena 的 `playHand` 重放，实测与 client store 完全一致（原始分 = `finalPts − kouDiAdd`），因此不需要 client 依赖。
- 三项指纹各带一条注释链：**一个提交一行**，格式为「日期 修改简述后为 值」；日期取该提交 Changelog 条目的日期，值取该提交树里的断言终态，内部迭代值不写。同时改变两项数值的提交（10-18、10-24 两条）合并为一行。
- `arena-e2e.test.ts` 与 `bottom-exchange-input.test.ts` 只保留与策略无关的契约；client `gameStore.test.ts` 只保留 store 不变量（得分与历史自洽、手牌耗尽）。
- `CLAUDE.md` 记录该落点：改策略时更新指纹文件，测试数行写「修改 3 项测试（arena 3）」。
- 顺带修正 10-18 条目的扣底调用次数：`8 → 11 → 10 → 8` 应为 `8 → 11 → 10 → 6`（该提交实际断言 `sizes.length === 6`）。

**新增 3 项测试、删除 2 项测试、修改 1 项测试**（strategy-fingerprint.test.ts：新增 3 项；arena-e2e.test.ts：删除 1 项；bottom-exchange-input.test.ts：删除 1 项；gameStore.test.ts：修改 1 项），引擎 1242 项 + arena 180 项 + CLI 87 项 + client 201 项 = 1710 项通过。

- **影响文件**：`CLAUDE.md`、`packages/arena/src/__tests__/arena-e2e.test.ts`、`packages/arena/src/__tests__/bottom-exchange-input.test.ts`、`packages/arena/src/__tests__/strategy-fingerprint.test.ts`、`packages/client/src/__tests__/gameStore.test.ts`

## 2026-10-24 20:33

### 无主吊主按等级分牌属性分流：非分等级延后到通用 9

**问题**：通用 6 把无主吊主（单张/对子/拖拉机）放在通用 5/7/8 之前。把吊主整体移到通用 9 的单行消融（13 级 × 10000 副）显示，分界线完全按等级牌是否分牌：十个非分等级（2/3/4/6/7/8/9/J/Q/A）延后后每副 +1.05～+1.97 分（均判 A），三个分牌等级 5/10/K 则为 −3.26/−5.20/−7.01（均判 B）。不区分的整体改法因此净负（−0.039 分/副）。

**修复**：`tryGenericLadder` 增加等级条件——无主且等级不是 5/10/K 时，通用 6 整档跳过，吊主并入通用 9（排在通用 8 之后）；等级为 5/10/K 时保持原顺序。有主路径逐字节不变。条件化 A/B（seed 47/46，默认 6 级 × 10000 副）：无主得分差 **+0.804 / +0.727** 分/副（两个 seed 均判 A），总体 **+0.243 / +0.225**（均判 A）；有主三行与 5/10/K 三个等级逐字节为 0。无主净升级 884 vs 662 / 873 vs 671（判 A），总体净升级方向一致但尚未到 99% 显著。

**新增 2 项测试、修改 3 项测试**（generic-lead.test.ts：新增 2 项；arena-e2e.test.ts：`oppLevel` 187 → 205，A/B 两处；bottom-exchange-input.test.ts：A 当庄 6 → 7；gameStore.test.ts：`attackerPoints` 115 → 105、`tricksPlayed` 16 → 15），引擎 1242 项 + arena 179 项 + CLI 87 项 + client 201 项 = 1709 项通过。

- **影响文件**：`packages/engine/src/ai/generic-lead.ts`、`packages/engine/src/ai/nt-trump.ts`、`packages/engine/src/ai/STRATEGY.md`、`packages/engine/src/__tests__/generic-lead.test.ts`、`packages/arena/src/__tests__/arena-e2e.test.ts`、`packages/arena/src/__tests__/bottom-exchange-input.test.ts`、`packages/client/src/__tests__/gameStore.test.ts`、`README.md`

## 2026-10-24 11:40

### 新增庄4.5：庄家主拖拉机先于通用 5 领出

**问题**：新领出阶梯在有主局当庄时弱于 `ai-1018`（10000 副配对：有主·庄家得分差 −0.424，B 显著）。把差异拆成「T1 控制张优先级」与「其他优先级 5–12」两部分消融后，落差全部落在庄家侧控制张档：旧 T1 相对当前 `ai` 为 +0.248 分/副（99% CI [+0.117, +0.378]），**去掉主拖拉机后变为 −0.005** [−0.102, +0.092]——其余重排（甩牌/顶张/副牌拖拉机的先后）净效果为零。两种领出的 T1 兑现也基本相同（约 96% 的 T1 领出墩获胜、被领出的 T1 点数相同），所以差距不是「T1 能否安全打出」，而是主拖拉机的出手时机。

**修复**：新增庄4.5——仅庄家本人、有主局，在庄4 之后、通用 5 之前领出主拖拉机；对数多优先，同对数取最大牌小的；手牌 ≥20 时不出含 A 以上（级牌/王）的主拖拉机。庄家对家与闲家不变：对家永不出主拖拉机，闲家的主拖拉机仍归闲1；无主不适用。通用 7 随之只出独立主对，原主拖拉机分支由庄4.5 先取走。正向验证（该档单加、其余不动，10000 副配对）：有主·庄家得分差 **+0.252**（99% CI [+0.164, +0.340]，A 显著）；有主·闲家与无主为 0。

**新增 6 项测试、删除 2 项测试、修改 1 项测试**（ai-leading.test.ts：新增 6 项；generic-lead.test.ts：删除 2 项；arena-e2e.test.ts：`oppLevel` 188 → 187，A/B 两处），引擎 1240 项 + arena 179 项 + CLI 87 项 + client 201 项 = 1707 项通过。

- **影响文件**：`packages/engine/src/ai/lead.ts`、`packages/engine/src/ai/generic-lead.ts`、`packages/engine/src/ai/STRATEGY.md`、`packages/engine/src/__tests__/ai-leading.test.ts`、`packages/engine/src/__tests__/generic-lead.test.ts`、`packages/arena/src/__tests__/arena-e2e.test.ts`、`README.md`

## 2026-10-24 01:27

### 合并 solo / 无主竞技场为 deal 竞技场；中止小局改为按肇事方结算

**问题**：`arena:solo` 与 `arena:nt` 各测一半：前者固定庄家 P0，后者四庄位轮转但强制无主、缺 `[B,B]` 基准，无法在同一批发牌里把差异拆成庄家/闲家，也无法分别观察有主/无主。中止小局原先由竞技场整组作废，而中止由被测策略触发，删掉哪一局取决于策略自身，会产生选择偏差。

**修复**：新增 `npm run arena:deal`（`packages/arena/src/deal-*.ts`），统计单位是**发牌**。每（副, 等级, 配置庄位）打三腿 `[A,B]` / `[B,A]` / `[B,B]`；`--declarer-seats` 默认固定 P0，`all` = 四庄位轮转，也支持 `0,2`。策略按角色与座位奇偶落位。

两项指标，正数都表示 A 更好：净升级（`tier` 口径）与得分差（`finalPts` 口径），角色分总体/庄家/闲家。每项再按场景拆分：

- 等级=总体时，主牌（总体/有主/无主）× 角色（总体/庄家/闲家）共 9 个场景；多等级时每个等级追加 3 个主牌行（角色=总体）；单等级不展开等级行。
- 有主/无主按**被比较的两条腿**判定（总体 AB/BA、庄家 AB/BB、闲家 BA/BB）；混合组合只进“主牌=总体”；没有合格三元组的发牌不计入该场景分母。
- 净升级按发牌多数决（平局折 0.5）做 99% 显著性；得分差先按副求合格三元组均值，再跨副做配对区间。
- 无主由自然亮主（对王）产生，不提供强制无主模式或对王发牌过滤器。
- `--deal-filter long-suit`：四家任一有**副牌**长套（≥9 张且控制张 ≥6；主牌门不算）即保留；候选庄家按 33 张池（25 + 底牌 8）在扣底前判断，扣底后长套消失仍保留。
- 默认等级 `2,5,10,Q,K,A`（`--level all` = 2..A）；默认最小样本 2500 副、显著性检查间隔 250 副、上限 10000 副；进度行间隔 25 副。
- 默认固定 P0：实测四庄位镜像差基本不相关，发牌级多数决在等手数下约只需 1/5 的手数达到同样精度；`all` 保留作位置差诊断。

报告分三组表：**净升级**（A胜/B胜/平局比例，括号内整数分子/分母 + 99% 显著性）、**得分差**（值 + 分子一位小数/分母 + 99% 显著性）、**小局分析**（原 80 分 A/B 表更名，去掉平局率列，仅胜率类行带 99% 显著性）。小局分析的逐副胜率配对桶只用于报告与子进程合并，最终导出的 JSON 不含该字段。进度行与报告头不再显示三元组；有中止时显示「（已中止 x 小局）」，报告头显示「（庄 x / 闲 y）」；等级显示 J/Q/K/A。

中止小局改为按肇事方结算：闲家中止按已完成墩的当前分；庄家中止假设闲家赢下当前墩和所有剩余墩——当前墩已出牌分 + 四家剩余手牌分 + 底牌分 × 最佳抠底倍率。**最后一墩不会中止**，所以当前墩一定不是最后一墩；抠底倍率只从两名闲家**各自**的未出手牌里取（不合并；中止发生在墩进行中，两人手牌数可能不等）。每手牌取最高倍率：n 对拖拉机 2^(n+1)、对子 ×4、单张 ×2、空手 0；倍率相同即加分相同。`finalPts`/`bankerWon` 使用结算值，`aborted` 保留为原始诊断、`settled` 标记已结算；`addHandStats` 计入已结算局，`upgrade-log` 不再跳过已结算局。已注册历史基线经合法性测试均无中止，现有 Elo 读数不变。

**新增 65 项测试、删除 84 项测试**（deal-arena.test.ts：24 项，deal-filter.test.ts：9 项，deal-ladder.test.ts：9 项，deal-report.test.ts：10 项，abort-settlement.test.ts：8 项；stats.test.ts、upgrade-log.test.ts、report.test.ts、significance.test.ts、natural-declaration.test.ts 各 +1 项；删除 solo-* 与 nt-* 7 个文件共 84 项），引擎 1236 项 + arena 179 项 + CLI 87 项 + client 201 项 = 1703 项通过。

- **影响文件**：`packages/arena/src/abort-settlement.ts`（新）、`packages/arena/src/match.ts`、`packages/arena/src/types.ts`、`packages/arena/src/stats.ts`、`packages/arena/src/upgrade-log.ts`、`packages/arena/src/run.ts`、`packages/arena/src/deal-arena.ts`（新）、`packages/arena/src/deal-filter.ts`（新）、`packages/arena/src/deal-filters.ts`（新）、`packages/arena/src/deal-ladder.ts`（新）、`packages/arena/src/deal-report.ts`（新）、`packages/arena/src/deal-run.ts`（新）、`packages/arena/src/deal-child-run.ts`（新）、`packages/arena/src/intervals.ts`（新）、`packages/arena/src/report.ts`、`packages/arena/src/significance.ts`、`packages/arena/src/tier.ts`、`packages/arena/src/child-pool.ts`、`packages/arena/src/__tests__/abort-settlement.test.ts`（新）、`packages/arena/src/__tests__/deal-arena.test.ts`（新）、`packages/arena/src/__tests__/deal-filter.test.ts`（新）、`packages/arena/src/__tests__/deal-ladder.test.ts`（新）、`packages/arena/src/__tests__/deal-report.test.ts`（新）、`packages/arena/src/__tests__/stats.test.ts`、`packages/arena/src/__tests__/upgrade-log.test.ts`、`packages/arena/src/__tests__/report.test.ts`、`packages/arena/src/__tests__/significance.test.ts`、`packages/arena/src/__tests__/natural-declaration.test.ts`、`packages/arena/src/solo-arena.ts`（删除）、`packages/arena/src/solo-run.ts`（删除）、`packages/arena/src/solo-ladder.ts`（删除）、`packages/arena/src/solo-report.ts`（删除）、`packages/arena/src/solo-child-run.ts`（删除）、`packages/arena/src/solo-filter.ts`（删除）、`packages/arena/src/solo-deal-filters.ts`（删除）、`packages/arena/src/nt-arena.ts`（删除）、`packages/arena/src/nt-run.ts`（删除）、`packages/arena/src/nt-ladder.ts`（删除）、`packages/arena/src/nt-report.ts`（删除）、`packages/arena/src/nt-child-run.ts`（删除）、`packages/arena/src/__tests__/solo-arena.test.ts`（删除）、`packages/arena/src/__tests__/solo-filter.test.ts`（删除）、`packages/arena/src/__tests__/solo-ladder.test.ts`（删除）、`packages/arena/src/__tests__/solo-report.test.ts`（删除）、`packages/arena/src/__tests__/nt-arena.test.ts`（删除）、`packages/arena/src/__tests__/nt-ladder.test.ts`（删除）、`packages/arena/src/__tests__/nt-report.test.ts`（删除）、`package.json`、`packages/arena/package.json`、`README.md`

## 2026-10-19 19:48

### 新增 Elo 批量测量脚本：seed 与对决列表抽到不入库的 `elo-matchups.json`

**问题**：Elo 重测要按一组对决逐个跑竞技场（同 seed、显著即停），再把报告里的领先方 p̂ 换算成 a 的胜率手工填回 `elo-matches.json`。seed 与对决列表原先写死在脚本里，换一组测量就得改代码。

**修复**：新增 `packages/arena/scripts/run-elo-matchups.ts`——从同目录 `elo-matchups.json` 读入 `{ seed, matchups }`（缺文件、形状不合均报错退出），逐组执行 `npm run arena -- --strategy-a <a> --strategy-b <b> --seed <seed>`，解析报告开头的 A/B、对局数、结论与 leader/p̂ 行；leader=B 时按 1 − p̂ 换算，覆盖或追加写回 `elo-matches.json`（每组立即落盘，中断保留已完成结果）。运行中只回显带显著性结果的检查行（leader/p̂/CI）与中止提示，普通进度行不再刷屏。输入文件是本地实验配置，已加入根 `.gitignore`，不随代码提交。

**无新增测试**，引擎 1236 项 + arena 198 项 + CLI 87 项 + client 201 项 = 1722 项通过。

- **影响文件**：`packages/arena/scripts/run-elo-matchups.ts`（新）、`.gitignore`

## 2026-10-18 14:55

### 提取 ai-1018 基线（10-18 09:12 的领出 0a/0b 状态）

**做法**：`git archive` 提取 2026-10-18 09:12 的 `ai/` 为 `packages/engine/src/ai-1018/`（20 文件，含当时的 `STRATEGY.md`）。该快照含 10-12 的 0a 与 10-18 的 0b 放宽，但不含随后按庄/闲分档重写领出阶梯的改动。引擎注册 `ai1018` 命名空间，竞技场注册 `ai1018Strategy` 与 `strategyByName` 分支；三个竞技场入口（`run.ts`/`solo-run.ts`/`nt-run.ts`）的 `--strategy-b` 默认值同步由 `ai-1005` 改为 `ai-1018`，README 中英历史基线列表与参数表一并更新。合法性用例使用 pair 26/27（现有基线未占用）。

**Elo**：该快照尚无实测分数，两张 Elo 表不加新行；README 的现行刻度说明补注 `ai-1018` 未测，并更新 `ai` 的分歧时间点。

**新增 1 项测试**（historical-strategies.test.ts：1 项）。

- **影响文件**：`packages/engine/src/ai-1018/`（新目录，20 文件）、`packages/engine/src/index.ts`、`packages/arena/src/strategies.ts`、`packages/arena/src/run.ts`、`packages/arena/src/solo-run.ts`、`packages/arena/src/nt-run.ts`、`packages/arena/src/__tests__/historical-strategies.test.ts`、`README.md`

### 归档移除 ai-0927 与 ai-1002

**做法**：删除 `packages/engine/src/ai-0927/` 与 `packages/engine/src/ai-1002/`；引擎的命名空间导出移入「archived & removed」注释（2026-10-18）；竞技场的 import、`aiXXXXStrategy` 委托、`strategyByName` 分支与报错可选列表一并移除；历史基线合法性用例删除两条。README 中英把两者从「历史基线策略」移入「已归档移除」（2026-10-18 删除），参数表的可选列表同步收窄。`match.ts` 中关于亮主差异的注释改指仍在库的 `ai-0907`。

**删除 2 项测试**（historical-strategies.test.ts：2 项），引擎 1236 项 + arena 198 项 + CLI 87 项 + client 201 项 = 1722 项通过。

- **影响文件**：`packages/engine/src/ai-0927/`（删除）、`packages/engine/src/ai-1002/`（删除）、`packages/engine/src/index.ts`、`packages/arena/src/strategies.ts`、`packages/arena/src/match.ts`、`packages/arena/src/__tests__/historical-strategies.test.ts`、`packages/arena/scripts/elo-matches.json`、`README.md`

## 2026-10-18 14:12

### 领出阶梯按队伍分叉，重写通用 5–12

**问题**：领出阶梯仍是一套两队共用的“甩牌 / 大牌 / 拖拉机 / 对子 / 吊主 / 小牌”层：庄家方没有控制张兑现与后续档位，闲家没有拖拉机 / 顶张 / 断门入口；通用 5–12 未拆档，首次与非首次吊主不区分，最后手牌也没有台阶防护。0b 与 AIContext 的罚分计数已在前序提交落地，本提交接上完整的队伍分档。

**修复**：

- **庄家 1 / 1.5 / 2 / 3 / 4**：
  - 庄1（`drain.ts`）：全控花色或同时含顶张与结构性拖拉机的 A 类；门内按 24 张反推整门全出 → 整门安全甩牌 → 含顶张的最大可甩集合（AAK9988 → AAK）→ 顶张拖拉机 → 顶张对 → 顶张单张兑现；NT 长门用动态顶张。
  - 庄1.5（`drain.ts`）：仅 NT，孤单非顶对（rank ≥ J）且满足毙牌条件时出。
  - 庄2（`lead.ts`）：非全控、无顶张、纯拖拉机；NT 下跳过长花色；键为无其他独立对 > 对数多 > 最小对大的 > SHCD。
  - 庄3（`nt-lead.ts`）：仅庄家方；T1 是拖拉机/甩牌才整段出，T1 为单张/对子时等待。
  - 庄4（`lead.ts`）：非全控、有顶张、无拖拉机；按最大集合出不含拖拉机的安全顶张甩牌，否则顶张对/单张。
  - 长花色失效（`suit-memory.ts`）：长花色只剩一张单牌或一对时停用动态顶张、排除集、0b skip 与庄3。
- **闲家 1 / 2 / 3**（`attacker-lead.ts`）：
  - 闲1：纯拖拉机（含主拖拉机）与含拖拉机甩牌；键为对数多 > 直接断门 > 张数多；同对数优先能断门的副拖拉机，再按最小对大的。
  - 闲2：静态顶张单/对/不含拖拉机的安全甩牌；键为直接断门 > 张数多；顶张在拖拉机里时不拆，交给闲1。
  - 闲3：断门兜底（张数多 / 对数多 / safe > 形状 > 对数 > 张数）+ 长花色非断门可甩牌；孤立直接断门小单张不入候选，交给通用阶梯。
- **通用 5–12**（`generic-lead.ts`）：副对拆为“直接断门 / J 以上 / 10 以下”；通用 6 = 无主吊主（单张/对子/拖拉机），通用 9 = 有主单张吊主（排在通用 8 之后，不再分首次/非首次）；通用 7 吊主对两队共用、主拖拉机仅庄家本人，两队都不再保留主对、也不要求副牌分对；J 以上单张取最大；10 以下单张从最长花色挑最小；最后手牌整手安全甩牌，仅本档受台阶防护（0 分单独一档，其余每 40 分一档；该方满 3 次罚分后防护失效）。
- **通用 7 的两条门禁**：庄家侧两条同时生效会把有主局当庄胜率压掉约 3.5 个点（seed 46：有主当庄 47.38%，改版前 50.86%；2100 场放开后回到 50.75%）。闲家侧同 seed 10000 场直接 A/B（去掉 vs 保留）去掉更好：p̂=0.5160，99% CI 下界 0.5031。故两队统一去掉，规则见上。最终 seed 46、2000 场对 ai-1002：整场 51.20%（99% CI 下界 0.4832，未达显著）。
- **文档**：`STRATEGY.md` 领出章节按队伍分档重写；README 中当前 `ai` 与 `ai-1005` 的分歧说明同步。

竞技场种子局指纹 208 → 188；client 种子局闲家分 140 → 115、墩数 17 → 16；扣底调用次数 8 → 11 → 10 → 6。

**测量**：seed 47 镜像对决，对 ai-1018——闲3 + 通用6 两处 n=29000，A 50.76% vs 49.24%（99% CI 下界 50.01%）；三处合并 n=11000，A 51.25% vs 48.75%（下界 50.02%），均显著。残余为有主局 −0.77pp。

**新增 91 项测试、删除 5 项测试、修改 4 项测试**（attacker-lead.test.ts：新增 10 项；drain.test.ts：新增 29 项；generic-lead.test.ts：新增 48 项；suit-memory.test.ts：新增 4 项；ai-nt-lead.test.ts：删除 5 项（重写后净减）；ai-leading.test.ts：修改 1 项；arena-e2e.test.ts：修改 1 项；bottom-exchange-input.test.ts：修改 1 项；gameStore.test.ts：修改 1 项），引擎 1236 项 + arena 199 项 + CLI 87 项 + client 201 项 = 1723 项通过。

- **影响文件**：`README.md`、`packages/arena/src/__tests__/arena-e2e.test.ts`、`packages/arena/src/__tests__/bottom-exchange-input.test.ts`、`packages/client/src/__tests__/gameStore.test.ts`、`packages/engine/src/__tests__/ai-leading.test.ts`、`packages/engine/src/__tests__/ai-nt-lead.test.ts`、`packages/engine/src/__tests__/attacker-lead.test.ts`、`packages/engine/src/__tests__/drain.test.ts`、`packages/engine/src/__tests__/generic-lead.test.ts`、`packages/engine/src/__tests__/suit-memory.test.ts`、`packages/engine/src/ai/STRATEGY.md`、`packages/engine/src/ai/attacker-lead.ts`、`packages/engine/src/ai/bottom-controls.ts`、`packages/engine/src/ai/drain.ts`、`packages/engine/src/ai/generic-lead.ts`、`packages/engine/src/ai/lead.ts`、`packages/engine/src/ai/nt-lead.ts`、`packages/engine/src/ai/nt-trump.ts`、`packages/engine/src/ai/suit-memory.ts`、`packages/engine/src/ai/throw-detector.ts`

## 2026-10-18 09:52

### AIContext 新增 throwPenalties（台阶防护的数据入口）

**问题**：通用领出 12 的台阶防护要判断本方**已用罚分次数**——一方满 3 次后不再有罚分风险，防护失效、可直接甩。`GameState` 已有 `throwPenalties`，但 AI 上下文没有带出来，策略层看不到。

**修复**：`AIContext` 新增 `throwPenalties: readonly [number, number]`（`[庄家方, 闲家方]` 已用次数）。`minimalContext` 默认 `[0, 0]`，`buildAIContext` 透传 `state.throwPenalties`，兼容路径 `ensureContext` 也补 `[0, 0]`（无罚分历史时保守地保留防护）。手工构造 `AIContext` 的测试夹具同步补字段。本次只接线，不改任何出牌决策。

**新增 2 项测试**（ai-context.test.ts：2 项），引擎 1150 项 + arena 199 项 + CLI 87 项 + client 201 项 = 1637 项通过。

- **影响文件**：`packages/engine/src/ai/types.ts`、`packages/engine/src/ai/context.ts`、`packages/engine/src/ai/index.ts`、`packages/engine/src/__tests__/ai-context.test.ts`、`packages/engine/src/__tests__/ai-flush-detector.test.ts`、`packages/engine/src/__tests__/ai-follow.test.ts`、`packages/engine/src/__tests__/ai-position-follow.test.ts`、`packages/engine/src/__tests__/ai-position-policy.test.ts`

## 2026-10-18 09:46

### 提取 ai-1005 基线（10-05 无主长花色领出层与第三家甩牌加分改判）

**做法**：`git archive` 提取 2026-10-05 14:41 的 `ai/` 为 `packages/engine/src/ai-1005/`（20 文件，含当时的 `STRATEGY.md`）。引擎注册 `ai1005` 命名空间，竞技场注册 `ai1005Strategy` 与 `strategyByName` 分支；三个竞技场入口（`run.ts`/`solo-run.ts`/`nt-run.ts`）的 `--strategy-b` 默认值同步由 `ai-1002` 改为 `ai-1005`，README 中英历史基线列表、Elo 表与参数表一并更新。合法性用例使用 pair 24/25（现有基线未占用）。

**Elo 归属**：2026-10-09 实测的 1271 分本来测的就是 10-05 这份策略，故把 `elo-matches.json` 中四条 `a: "ai"` 的行改名为 `a: "ai-1005"`；重算得 `ai-1005` = 1270.6，表中取整 1271。当前 `ai` 已含 10-12 的 0a 与 10-18 的 0b 改动，行内标「待重测」/「TBD」。

**新增 1 项测试**（historical-strategies.test.ts：1 项），引擎 1148 项 + arena 199 项 + CLI 87 项 + client 201 项 = 1635 项通过。

- **影响文件**：`packages/engine/src/ai-1005/`（新目录，20 文件）、`packages/engine/src/index.ts`、`packages/arena/src/strategies.ts`、`packages/arena/src/run.ts`、`packages/arena/src/solo-run.ts`、`packages/arena/src/nt-run.ts`、`packages/arena/src/__tests__/historical-strategies.test.ts`、`packages/arena/scripts/elo-matches.json`、`README.md`

## 2026-10-18 09:10

### 领出 0b 放宽到一对，并让第三家跟队友 0b 时只回看两个对手

**问题**：0b（对子已绝）原来只在手里剩 **≥2 对**时触发，1 对仍走普通出对，因此 T2 对子没有专门的兑现通道；证据要求**三家**跟对数都不足，第三家是队友、却也被当作阻断条件。第三家跟队友的 0b 一对/拖拉机时，`isFlushFollow` 也要求第三家自己上一墩没对，且无主下仍检查 G2，导致两个对手已验对子绝、第三家却因自己的对子或对手缺门而拿不到加分。

**修复**：

- `tryLeadFlushThrow`：1 对也触发，直接出这一对（理由「出…对子（对子已绝）」）；≥2 对仍把该门剩下的对全部甩出。
- `detectFlushEvidence`：1 对只查第二/四家的对子数，不要求第三家；新增 `skipPartnerPairCheck` 供跟牌侧跳过第三家。
- `isFlushFollow`：回看证据时只看两个对手；无主局不检查 G2（与领出侧同口径）。
- 第三家跟牌：`followOffSuitMulti` 对 0b 领出强制不抢（即使有强牌也出最小对/拖拉机）；缺门时新增 `pickFlushFollowCards`——有非主分牌才加分，只有主牌时按 avoid 垫非分牌；仍由 `avoidBeatingTeammate` 兜底不盖队友。
- 竞技场种子局指纹（`oppLevel`）221 → 208；README 中英 `ai` 行改为「待重测」/「TBD」。

**新增 71 项测试、修改 6 项测试**（ai-flush-detector.test.ts：新增 71 项、修改 5 项；arena-e2e.test.ts：修改 1 项），引擎 1148 项 + arena 198 项 + CLI 87 项 + client 201 项 = 1634 项通过。

- **影响文件**：`packages/engine/src/ai/flush-detector.ts`、`packages/engine/src/ai/follow-offsuit.ts`、`packages/engine/src/ai/index.ts`、`packages/engine/src/ai/helpers.ts`、`packages/engine/src/ai/position-policy.ts`、`packages/engine/src/__tests__/ai-flush-detector.test.ts`、`packages/arena/src/__tests__/arena-e2e.test.ts`、`README.md`

## 2026-10-12 23:58

### 领出优先级 0a 放宽：张数门槛 3→2、不再查对手能否用主牌毙

**问题**：`tryLeadDrainedSuitThrow`（优先级 0a：上一墩我领出某副花色、三家跟不满 ⇒ 该门此刻已绝，本墩把我在该门剩下的**全部**甩出去）原有两处收紧。其一，`cards.length < 3` 把"两张单牌组成的甩牌"挡在门外，而这一手是引擎**保证合法**的（`validateThrow` 只看同花色组的阻断，三家该门一张没有），规格也明确允许 2 张。其二，纯单张（不含对/拖拉机）时还要查两个对手能否用主牌毙（`canPlayerTrumpThrow`），命中就交回后续档——而该函数是**刻意保守的上界**（证不出"凑不出"就判能毙），于是最该清掉的一门反被压着不出。

**做法**：删掉纯单张那一支的 `canPlayerTrumpThrow` 检查（连同 import），门槛降到 `>= 2`，注释同步改写。`throw-detector.ts` 的 `findThrowableOffSuitCombos` **保留** `>= 3` 门槛并补上理由——静态判据（worst case 摊着该门剩下的全部牌）下 2 张不可达：两张不同 rank 的单张里较低那张必被盖过，同 rank 两张是对子不是甩，故那条门槛与"≥ 2"等价。竞技场种子局指纹（`oppLevel`）203 → 221。

**修改 5 项测试**（ai-flush-detector.test.ts：5 项），引擎 1077 项 + arena 198 项 + CLI 87 项 + client 201 项 = 1563 项通过。

- **影响文件**：`packages/engine/src/ai/flush-detector.ts`、`packages/engine/src/ai/throw-detector.ts`、`packages/engine/src/__tests__/ai-flush-detector.test.ts`、`packages/arena/src/__tests__/arena-e2e.test.ts`

## 2026-10-07 12:41

### child-pool 的「空闲期死亡」用例改为等 exit 事件（去掉固定睡眠）

**问题**：`child-pool.test.ts` 的「空闲期死亡（任务已交回）」用例在任务交回后睡眠固定 100 ms，赌子进程的 `exit` 事件已在这段窗口里被池子处理完，好断言确定的那条消息分支。负载一高就赌输：`submit` 抢在 exit 处理之前派发，断言落到「worker 子进程死亡 … 对决 0..4 丢失」那条分支上。机器一闲又照样通过，于是成了只在忙机器上偶发的假失败——实测在 `check-commits --jobs 3` 与另一次 `npm run typecheck` 并行时（4 核）失败一次，还连带把该提交的 T3/T4 增量比对一起带红。

**做法**：`ChildPool` 暴露只读的 `failureReason`（判废原因，未判废为 `null`），测试改用 `vi.waitFor` 轮询它，断言与「事件何时落地」解耦。轮询超时取 3 s——本用例其余部分实测 349 ms，给 vitest 自己那 5 s 每用例超时留出余量（否则真出问题时先报的是 `Test timed out in 5000ms`，而不是断言消息）；真没判废就直接失败，比固定睡眠严格。

**修改 1 项测试**（child-pool.test.ts：1 项），引擎 1077 项 + arena 198 项 + CLI 87 项 + client 201 项 = 1563 项通过。

- **影响文件**：`packages/arena/src/child-pool.ts`、`packages/arena/src/__tests__/child-pool.test.ts`

## 2026-10-06 17:26

### 提取 ai-1002 基线（10-02 14:09 的 NT 缺门/毙甩/无分墩规则）

**做法**：`git archive` 提取 10-02 14:09 的 `ai/` 为 `packages/engine/src/ai-1002/`（17 文件，含 STRATEGY.md），引擎注册 `ai1002` 命名空间、竞技场注册 `ai1002Strategy`，三个竞技场入口（`run.ts`/`solo-run.ts`/`nt-run.ts`）的 `--strategy-b` 默认值与 usage 一并由 `ai-0929` 改为 `ai-1002`（中英 README 的参数表、默认行与示例命令同步），`historical-strategies.test.ts` 补 pair 22/23 合法性用例（无中止、无验牌回退）。

该快照是 Elo 锚点 `ai-0929` 之后的第一次策略分歧（当日一批无主策略、跟牌与领出的改动），尚无实测分，故两颗 Elo 表不动；README 中英「历史基线策略」列表各加一条 `ai-1002` 说明。

**新增 1 项测试**（historical-strategies.test.ts：1 项）

### 归档移除 ai-0802

**问题**：基线累积到六个（`ai-0802`/`ai-0816`/`ai-0907`/`ai-0927`/`ai-0929`/`ai-1002`），最旧的 `ai-0802`（08-02 的分位置跟牌重构）与其后的每一次策略分歧（08-16 扣底重构、09-07 毙牌档位、09-27 亮主修复、09-29 记牌器修复、10-02 NT 规则）都已被 `ai-0816` 及其后的基线逐一覆盖，对照价值被完全顶替。

**做法**：删除 `packages/engine/src/ai-0802/`（14 文件），移除四处接线——引擎的 `ai0802` 命名空间导出、竞技场的 `ai0802Strategy` 与 `strategyByName` 分支（含抛错信息里的可选列表）、`historical-strategies.test.ts` 的 pair 10/11 用例；README 中英把 `ai-0802` 从历史基线列表移入「已归档移除」括号（`--strategy-a` 可选列表同步）。**Elo 行与 `elo-matches.json` 的数据保留**：既有约定是已归档基线的分数仅保留展示，且该数据同时是 `ai-0816`/`ai-0907`/`ai-0927`/`ai-0929` 四条边的拟合输入，删行会改动整条刻度。

**删除 1 项测试**（historical-strategies.test.ts：1 项），引擎 1077 项 + arena 198 项 + CLI 87 项 + client 201 项 = 1563 项通过。

- **影响文件**：`packages/engine/src/ai-1002/`（新目录，17 文件）、`packages/engine/src/ai-0802/`（删除）、`packages/engine/src/index.ts`、`packages/arena/src/strategies.ts`、`packages/arena/src/run.ts`、`packages/arena/src/solo-run.ts`、`packages/arena/src/nt-run.ts`、`packages/arena/src/__tests__/historical-strategies.test.ts`、`README.md`

## 2026-10-06 14:27

### elo-calc 去掉对局数 n，拟合改为等权最小二乘

**问题**：`elo-calc.ts` 的拟合按对局数 `n` 加权——`elo-matches.json` 每行带一个 `n`（该条实测跑了多少局），WLS 拿它当权重，于是 `ai-0929 vs ai-0802` 的 30000 局一条压过五条 10000 局的。但 `n` 只记录「测了多少局」，不代表该条 ΔR 更可信：各条的 p̂ 本就来自同一套镜像对局口径，图中有环时权重只是分摊矛盾的一种约定，30000 与 10000 的差别并不对应可信度差别。

**修复**：删掉 `n`——`MatchRow`、形状校验、拟合权重（`fitWls` → `fitLeastSquares`，等权）、第 1 节输出里的 `n=…`、以及 `elo-matches.json` 的 `n` 列。等权后重算值变化很小（锚点 `ai-0929` 固定 1263.8）：`ai-0802` 1084.1 → 1085.5、`ai-0907` 1232.3 → 1233.1、`ai-0927` 1251.7 → 1252.4、`ai-0816` 1147.1 → 1148.1，最大残差 3.10（等权前 3.69）。**README 中英 Elo 表按约定不重读**（表内值与重算值最大差 2.5，仅 `ai-0802` 行达到该量级），只在表下加注：两张表是旧口径（按 n 加权）的读数，重跑以脚本输出为准。

顺带在「方法」注释里写明 p̂ 的平局只出现在**镜像对决**层面（一对两条腿各赢一场 1-1）：单场必有胜负，README 原先当作平局来源的「单场 200 小局封顶」分支实测从未触发（300 对决 / 600 场，`drawn` 恒为 0，其中 132 对 1-1）。

**无新增测试**，引擎 1077 项 + arena 198 项 + CLI 87 项 + client 201 项 = 1563 项通过。

- **影响文件**：`packages/arena/scripts/elo-calc.ts`、`packages/arena/scripts/elo-matches.json`、`README.md`

## 2026-10-05 21:17

### 清理 `--noUnusedLocals` 报出的未使用声明

**问题**：`tsc --noUnusedLocals` 在全仓报出 57 处未使用声明（冻结基线 `packages/engine/src/ai-XXXX/` 除外——那是各自的归档快照，自带历史，不在此列）：37 处 import 绑定 + 20 处局部变量（未用的回调参数、测试里没接线上的辅助常量与函数、CLI 的颜色常量与中间量、解构出的中间绑定）。它们不影响行为，但让「还要用的依赖与辅助」和「已经不要用的」混在一起——改这些文件时得逐个名字回查。

**做法**：逐处删掉声明本身，不改任何一行逻辑；某条 import 因此清空（且没有 default / namespace 绑定）时整条删除。另删掉一处**从未实现校验**的空循环——测试里那个遍历 `Object.entries(playedKeys)` 的循环，循环体只有注释，连只为喂它而写的 `playedKeys` 与两层外层迭代一并作废。清完该检查在本口径下零输出；四包测试数字逐项不变（该空循环本就不产生任何断言）。

**无新增测试**，引擎 1077 项 + arena 198 项 + CLI 87 项 + client 201 项 = 1563 项通过。

- **影响文件**：`packages/arena/src/match.ts`、`packages/arena/src/solo-arena.ts`、`packages/cli/src/index.ts`、`packages/client/scripts/ui-dump.ts`、`packages/client/scripts/ui-smoke.ts`、`packages/client/src/__tests__/autoGrabDealer.test.ts`、`packages/client/src/components/cards/CardFace.tsx`、`packages/client/src/components/game/CenterArea.tsx`、`packages/client/src/components/game/GameTable.tsx`、`packages/client/src/store/gameStore.ts`、`packages/engine/src/__tests__/ai-follow.test.ts`、`packages/engine/src/__tests__/ai-leading.test.ts`、`packages/engine/src/__tests__/ai-nt-tracking.test.ts`、`packages/engine/src/__tests__/ai-position-follow.test.ts`、`packages/engine/src/__tests__/ai-throw-detector.test.ts`、`packages/engine/src/__tests__/bottom-controls.test.ts`、`packages/engine/src/__tests__/comparing.test.ts`、`packages/engine/src/__tests__/declarer-rotation.test.ts`、`packages/engine/src/__tests__/pattern.test.ts`、`packages/engine/src/__tests__/revealing.test.ts`、`packages/engine/src/__tests__/scoring.test.ts`、`packages/engine/src/__tests__/throw-penalty.test.ts`、`packages/engine/src/ai/bottom-strategy.ts`、`packages/engine/src/ai/follow-offsuit.ts`、`packages/engine/src/ai/index.ts`、`packages/engine/src/ai/lead.ts`、`packages/engine/src/ai/nt-tracking.ts`、`packages/engine/src/ai/types.ts`、`packages/engine/src/ai/utils.ts`、`packages/engine/src/bottom-exchange/index.ts`、`packages/engine/src/comparing/index.ts`

## 2026-10-05 14:41

### 无主长花色领出层（`ai/nt-lead.ts` + `ai/suit-memory.ts` + `ai/nt-trump.ts`）

**做法**：新增三个模块，落成一层以「长花色」为轴的领出策略。**长花色**每方至多一门、整回合固定，由**初始手牌**（当前手牌 + 我已打出的牌；庄家再加底牌）按扣底同款判据认定——总张数 ≥9 且控制张 ≥6，多门满足时取最强的一门；被打断（被毙）后依然有效，再获得领出权时继续出该门剩余牌。没有长花色时本层整条不适用，完全走通用领出阶梯。

有长花色时的领出顺序：

- **整门已绝**（上一墩的证据）→ 该门剩下的全甩，**长花色同样适用**；**对子已绝** → 该门剩下的对全甩，但**长花色除外**——该证据只证明对子已绝（单张可能还散在别人手里、整门并未断），且无主下不查是否会挨毙，长花色由本层整段处理。
- **非长门能一次出空整门** → 出该门整门（多门按档位取最高、同档取张数更多）；非长、又断不了门的门里有拖拉机 → 出该拖拉机。
- **长花色 T1 非空 → 应甩尽甩**：整段甩出，不再问会不会被毙；甩出去的牌仍过闸门（见下），闸门判不出任何合法子集时交回通用阶梯。受控 A/B（无主，约 9.5 万有效副，逐座位配对）显示「应甩尽甩」在庄 / 闲两侧都显著优于保守替代树（那一版能甩时先查第四家能否毙、能毙就改吊主；mean d 庄 −1.213 / 闲 −0.962）：它把庄家的长花色领出率从 81.3% 提到 92.4%，而「少甩一点、被毙率低一点」补不回来。
- **庄家整门已绝**（已出 + 底牌 + 手牌 = 24）→ 剩下的全部一起打出。庄家队友与闲家不知道底牌、不许用总数反推，只能用「已出牌」的证据。

**T1（控制张）** 由 `suit-memory.ts` 每次领出从 `trickHistory` 纯函数重建，复用扣底的 tier1 判定（顶张全部副本 + 结构性拖拉机 + 最坏情况可甩张）。「顶张」是**动态**的——扣掉已知不在场的牌（已出牌、庄家底牌）后该门剩余牌里的最高 rank；别人跟出/垫出的同门牌、以及由「跟不满领出张数」推得的缺门者与「由跟的对数不足」推得的无对者都让最坏情况变松，于是可甩的单张、最大对自动升级为控制张；三家都已无对时，该门**所有**对子升级为 T1。`nt-trump.ts` 承担无主吊主（六条优先级）。

**闸门对拖拉机同样做最坏情况校验**：混合甩牌（拖拉机 + 单/对）整手 `classify` 就是 `throw`，引擎的 `validateThrow` 会跑 `checkTractorBlock` 去和别人比拖拉机成分，因此闸门对拖拉机不能无条件放行——否则会出现「AI 自己的闸门放行、引擎一侧照罚」：±10 分 + 强制改出被堵的最小子牌型（常把拖拉机拆掉）。闸门现在对拖拉机逐个过 worst-case 校验，并按**整手**复验（拼接出来的牌成分结构可能与逐个判过的那套不同，而 `validateThrow` 是按整手判的），不合法就依次丢掉最低档成分直到整手合法。非长花色的断门路径不这样处理：`drainClass` 已用 `findThrowableSuitCards` 对整门做过预检，那是有意保留的固定边界。

**新增 52 项测试**（suit-memory.test.ts：22 项，ai-nt-lead.test.ts：25 项，ai-flush-detector.test.ts：5 项）

### 第三家对队友无顶张副牌甩牌的加分改按形状 × 已出主牌

**问题**：第三家面对队友的「无顶张、无拖拉机」副牌甩牌时，判据是记牌器 `canPlayerTrumpThrow` 说第四家能不能毙——判「毙不了」才加分。但记牌器是**刻意保守的上界**（证不出凑不出就返回 true），它说「能毙」只有约 48% 兑现：逐格实测（seed 42 / level 2 / 10 万副）「有实力率」从 53.0%（台面上主牌 0 张）掉到 30.6%（9–12 张），而「意愿率」（有实力就真下手）恒在 86–93%——精度下降**全部**来自记牌器太松，不是第四家不愿毙。按它不加分，等于把该加的分大面积放过。

**做法**：改按**形状 × 已出主牌张数**判。加分 K 分的 EV = K(1−2p)（本墩归我队 +K、被第四家毙 −K），p < 1/2 就该加。记牌器判「毙不了」→ 照常加分（原有行为，不变）；判「能毙」→ 一般也加分，**唯一不加分**的是真毙率过半的两格：0对2张 / 0对3张 且「台面上主牌 ≤4 张」（= 第三家出牌时已完成各墩 + 本墩前两家的主牌数，完全可观测）——实测 85.2% / 67.8%；其余五格全部低于一半（最高的 0对4张 也只有 40.6%，1对3张 34.9%、1对4张 33.6%）。有主局（`ntState === null`）没有记牌器，行为逐字节不变；含顶张提前加分、`addPointsForbidden` 禁分、甩主牌 / 含拖拉机 / 单张对子分支也都不动。

**新增 5 项测试**（ai-follow.test.ts：5 项）

### 共享模块与行为指纹

- `throw-detector.ts` 抽出并导出 `worstCaseSuitHand`，`findThrowableSuitCards` 与 `computeOffSuitControls` 增加可选的「已知出局」`exclude`（默认空数组 ⇒ 扣底调用逐字节不变）；`bottom-strategy.ts` 导出 `compareLongCandidate`。
- **修改 1 项测试**（arena-e2e.test.ts：`oppLevel` 219 → 203，A/B 两处）；`bottom-exchange-input.test.ts` 与 client 的种子局数字**未变**——长花色层与加分改动都只在无主（`ntState !== null`）下生效，有主局出牌逐字节不变。
- `STRATEGY.md` 第四章补「长花色层」与理由表；README 中英两处 `ai` 行维持 `待重测`（改的是 `packages/engine/src/ai/`），补记本日的无主长花色改动。
- **不动** `packages/engine/src/ai-0802|0816|0907|0927|0929/`（冻结基线，各自自包含）。

**修改 1 项测试**（arena-e2e.test.ts：1 项），引擎 1077 项 + arena 198 项 + CLI 87 项 + client 201 项 = 1563 项通过。

- **影响文件**：`packages/engine/src/ai/nt-lead.ts`（新）、`packages/engine/src/ai/suit-memory.ts`（新）、`packages/engine/src/ai/nt-trump.ts`（新）、`packages/engine/src/ai/lead.ts`、`packages/engine/src/ai/throw-detector.ts`、`packages/engine/src/ai/bottom-controls.ts`、`packages/engine/src/ai/bottom-strategy.ts`、`packages/engine/src/ai/flush-detector.ts`、`packages/engine/src/ai/helpers.ts`、`packages/engine/src/ai/STRATEGY.md`、`packages/engine/src/__tests__/suit-memory.test.ts`（新）、`packages/engine/src/__tests__/ai-nt-lead.test.ts`（新）、`packages/engine/src/__tests__/ai-follow.test.ts`、`packages/engine/src/__tests__/ai-flush-detector.test.ts`、`packages/arena/src/__tests__/arena-e2e.test.ts`、`README.md`

## 2026-10-05 12:20

### 无主竞技场对比表新增「平局率」列，A/B 胜率不再把平局折半

**问题**：升级口径下平局是一大类，而两张胜率行把平局按 0.5 折给双方（与表头 `p̂` 同一约定）——配对级平局实测约五成（26 副抽查：678/1349 ≈ 0.50），折半后 A/B 两格一起压向 0.5，看不出「平了多少」（同一副牌里可比较的配对只剩 `a`/`b` 两个数）。表头 `p̂` 又不能改：显著性检验就跑在它上面。

**做法**：对比表加第 4 列「平局率」，三格改为**共用同一分母的三分**：新增 `trioShares` 给 A = a/N、B = b/N、平 = 平/N，三格相加恒为 1。`renderTable` 按表头长度渲染 3 列或 4 列，`TableRow.draw` 与 `MetricSpec` 第 5 元是**可选**的——整体竞技场（`run.ts`）仍走 3 列，输出逐字不变。只有判据本身三分的三族带这一列（发牌口径、小局升级口径、等级 X 胜率）；判据没有「平」这一态的行（80 口径的台上/台下、每墩胜率）与各种频率/均值一律渲染成「—」，不写 `0.0000`（那会读成「测过、恰好为零」）。表头 `p̂` 与显著性**不动**，仍按 0.5×平，所以表头那个数比表内「胜率（发牌口径）」行的 A 格略高——README 与报告头注释都点明了这一点，免得被当成 bug。顺带：全平（A == B 的镜像自检）时三格是 `0.0000 / 0.0000 / 1.0000`，折半写法会得到 `0/0`（—）。

**新增 13 项测试**（report.test.ts：8 项，nt-report.test.ts：5 项）。

引擎 1020 项 + arena 198 项 + CLI 87 项 + client 201 项 = 1506 项通过。

- **影响文件**：`packages/arena/src/report.ts`、`packages/arena/src/nt-report.ts`、`packages/arena/src/__tests__/report.test.ts`、`packages/arena/src/__tests__/nt-report.test.ts`（新）、`README.md`

## 2026-10-05 10:32

### 无主竞技场改用配对升级量判定胜负

**问题**：无主竞技场的判据是「闲家过 80 分」，只有**跨过这条线**的配对能区分 A/B。实测（seed 42，ai vs ai-0929，31200 对镜像）里两边都过 80 占 52.9%、都没过占 41.4%，只有 **5.7%** 的配对分得开 A/B；而同一 (发牌, 庄家座位, 等级) 下两场闲家分的相关系数是 **0.909**，本该配对比较的两场却被当成两个独立计数去比。

**做法**：改判**配对升级量**。同一 (等级, 庄家座位) 的两场镜像配成一对，比两场闲家分的升级量（`tierOf`：0 分单列 −1 档、其余 ⌊分/40⌋，与单副牌竞技场同源）——A 队当闲那场更高记 a、B 队当闲那场更高记 b、相同记平（等价于「A 当庄让闲家拿更少的分」）；一副牌里 a 对多则这副算 A 胜。升级量档把「差一级」的配对全部变成可判，同 seed 下分得开 A/B 的配对比例升到 10.5%（ai vs ai-0929）/ 46.9%（ai vs ai-0802），可比较对数因而成倍增加。一对里任一条腿中止 → **整对作废**（旧口径只丢那一场小局，这副其余照常计入）——口径变了，新旧读数不可混着比。台上/台下各行与 north star（`handWins*`）仍是 80 分口径：配对升级量下 A 在一对里恰有一条腿当庄、一条腿当闲，「A 当庄让闲家少拿」与「A 当闲多拿」是**同一个不等式**，台上/台下在这口径下恒等；角色维度只能靠 80 口径的台上/台下读数保留。对比表因此新增「胜率（小局升级口径）」（替换原「胜率（小局口径）」）与 13 行「等级 X 胜率」block（排在台上/台下之前），全局指标加「每副平均配对数」。`tierOf`/`tierOutcome`/`TierBucket` 从 `solo-arena.ts` 提到新模块 `tier.ts`（打破 `nt-arena` ↔ `solo-arena` 的循环），`solo-arena` 原样再导出，既有 import 路径不变。

**新增 3 项测试**（nt-arena.test.ts：3 项）。

引擎 1020 项 + arena 185 项 + CLI 87 项 + client 201 项 = 1493 项通过。

- **影响文件**：`packages/arena/src/tier.ts`（新）、`packages/arena/src/nt-arena.ts`、`packages/arena/src/nt-report.ts`、`packages/arena/src/nt-run.ts`、`packages/arena/src/nt-ladder.ts`、`packages/arena/src/solo-arena.ts`、`packages/arena/src/__tests__/nt-arena.test.ts`、`README.md`

## 2026-10-04 22:45

### 单副牌 A/B 竞技场新增长花色发牌过滤器（`--deal-filter long-suit`）

**问题**：solo 竞技场落了 `--deal-filter` 的接口/管道，但注册表为空，跑不了「NT 长花色」
这类要挑发牌的 A/B——长花色层只在一部分发牌上触发，不把「有长花色」的发牌筛出来，信号
就被大量无关发牌淹没。

**做法**：新增 `packages/arena/src/solo-deal-filters.ts` 放谓词，`solo-filter.ts` 里显式登记
`long-suit`（注册即确定，不靠 import 副作用）。谓词 = **任一座位**在该副（该等级）的**自然
主牌**下有一门副牌满足 `longShape`（≥9 张且 T1+T2 控制 ≥6，与 `ai/bottom-strategy.ts` 同源）；
牌数按座位取：庄家 P0 用 **33 张池**＝发到 25＋底牌 8（扣底前它拿到底牌后的手牌），其余三家
各 25 张 —— 与长花色层实际看到的手牌口径一致。主牌由新加入 `DealFilterContext` 的 `decl` 给出：竞技场对有
过滤器的每个（副, 等级）用新抽出的 `naturalDeclaration`（`match.ts`，与 `playHand` 共用
`dealAndReveal`，差分测试钉住二者一致）按基准腿 [B, B] 重放一次亮主取 decl——只在有过滤器
时才算，无过滤器时 `passesDealFilters` 不看 ctx、省掉这次重放。谓词本身**不限无主**：与
`--nt-only` 共用时主牌恒为无主（对王亮无主压过一切有主亮主）即「NT 长花色」；不带
`--nt-only` 时按自然主牌判，被亮成主牌的那门不算副牌。二值过滤器无法复现按座位分组
（仅 P0/仅 P2/都有/都没有），故只做整体保留/剔除。引擎侧导出 `computeOffSuitControls`、
`longShape`、`OffSuitControlInfo`（纯 re-export，无行为变更）。

**新增 10 项测试**（solo-filter.test.ts：6 项，solo-arena.test.ts：2 项，natural-declaration.test.ts：2 项）。

引擎 1020 项 + arena 182 项 + CLI 87 项 + client 201 项 = 1490 项通过。

- **影响文件**：`packages/engine/src/ai/bottom-strategy.ts`、`packages/engine/src/ai/index.ts`、`packages/arena/src/match.ts`、`packages/arena/src/solo-deal-filters.ts`、`packages/arena/src/solo-filter.ts`、`packages/arena/src/solo-arena.ts`、`packages/arena/src/solo-run.ts`、`packages/arena/src/__tests__/solo-filter.test.ts`、`packages/arena/src/__tests__/solo-arena.test.ts`、`packages/arena/src/__tests__/natural-declaration.test.ts`

## 2026-10-04 20:21

### 新增第三个竞技场：单副牌 A/B 竞技场（`npm run arena:solo`）

**问题**：整体竞技场以「整场」为单位、无主竞技场只打无主，两者都回答不了
「固定庄家、固定等级下，策略 A 相对基准 B 究竟强在当庄还是当闲」——发牌运气、
座位差、等级差、花色差全混在同一个胜率里，想分离就得靠加大样本。

**做法**：固定庄家 P0、按等级列表，每 **（副, 等级）** 打 3 局，同一副牌、同一等级：
L1 = [A,B]（P0/P2 用 A，测当庄）、L0 = [B,B]（两块共用的基准）、L2 = [B,A]（P1/P3 用 A，测当闲）。
两两相减，A/B 的差异就从发牌与座位里剥出来。每条腿各跑自己的**自然亮主**
（`declarerIdx=0` + `isFirstHand=false` 即固定庄家为 P0、花色仍取自亮主，无需改引擎）。
指标 = 庄家/闲家 × 档位/分差，**逐等级独立统计**：档位走 Wilson 胜率口径、分差走配对差值的
正态近似；置信度固定 99%（z=2.576），显著性是两侧对称的，A/B 都可能显著领先。
报告按等级列出 4 行，均为 A 口径（档位 = A 的胜率、分差 = 平均分差；99%CI 判定界列取靠近判定线的
那一端——A 领先看下界、A 落后看其上界），列序 `指标 | 数值 | 领先方 | 99%CI判定界 | A胜 | B胜 | 平局`
（表头提成导出的 `SOLO_TABLE_HEADER`，与 `indicatorRow` 的 `cells` 一一对应，测试断言两者列数一致）；
结论行给出「A x 项显著领先 / B y 项 / 另有 z 项不显著」。
**档位**取升级量档：0 分（大光）单列 −1 档、其余按 `⌊闲家分 / 40⌋`——闲家得分恒为 5 的倍数，于是
每一档正好落在 `computeLevelChange` 的一个台阶上（0 / 5–35 / 40–75 / 80–115 / ≥120 …），相邻档恰好
差 1 级；不这么分的话，0 分大光会与 5–35 分小光并成同一档，等于把差 1 级的两个结果判成平局。
参数对齐另两个竞技场：`--workers` 子进程并行、`--min/step/max-deals`、`--out`/`--no-json`；
另有 `--nt-only`（过滤掉四家都没有对王的发牌，自然亮主即无主）、`--until-significant`
（所有等级 × 4 项指标全显著即停）、`--deal-filter`（发牌过滤器注册表，本次只落接口/管道）。
Ctrl+C 打印部分结果并导出 `partial: true` 的 JSON。

**新增 51 项测试**（solo-arena.test.ts：15 项，solo-filter.test.ts：9 项，solo-ladder.test.ts：11 项，solo-report.test.ts：16 项），引擎 1020 项 + arena 172 项 + CLI 87 项 + client 201 项 = 1480 项通过。

- **影响文件**：`package.json`、`packages/arena/package.json`、`packages/arena/src/solo-arena.ts`、`packages/arena/src/solo-filter.ts`、`packages/arena/src/solo-ladder.ts`、`packages/arena/src/solo-report.ts`、`packages/arena/src/solo-run.ts`、`packages/arena/src/solo-child-run.ts`、`packages/arena/src/__tests__/solo-arena.test.ts`、`packages/arena/src/__tests__/solo-filter.test.ts`、`packages/arena/src/__tests__/solo-ladder.test.ts`、`packages/arena/src/__tests__/solo-report.test.ts`

## 2026-10-04 14:17

### 记牌器：未见主牌池归零后，已亮主牌不再从可能列表里消失

**问题**：`buildState` 用 `totalPossible(counts, p) > 0`（该玩家是否还有**未见**主牌）
当作「该玩家还有主牌」，用它决定要不要把**已亮/已明的牌**补回 `possibleTrumps[p]`，
并在 `maxTrumpCounts` 里把已知张数一并归零。但 `counts` 只统计来源未知的副本——已亮的
牌早在 `applyReveals` 里就从未见池扣掉了。于是牌局末段 12 张主牌全部落地或已明时，
亮过主的玩家**手里仍握着**牌面已明的主牌，却被这一步连同 `possibleTrumps` 一起抹掉：
`possibleTrumps[p]` 变空、`maxTrumpCounts[p]` = 0，而 `minTrumpCounts[p]` 仍记着那几张，
出现 `max < min` 的自相矛盾状态，`playersWithNoTrump` 也随之误报该玩家「无主」。
下游 `canPlayerTrumpThrow` 在第一道张数闸（`maxTrumpCounts[p] < leadLen`）就返回「毙不了」，
第三家据此以为第四家盖不过、于是给队友的甩牌加分，结果第四家真毙——这一墩连同刚加的
分一并归对手。原注释自述的就是这个场景（「all copies placed 时也要补回，否则亮主者的牌
会消失」），守卫与自己的注释相反。

**修复**：「有没有主牌」与「有没有**未见**主牌」分开——补回已明牌不再以未见池非空为前提；
`maxTrumpCounts[p]` 一律取「已知张数 + 未见上界」，去掉把已知项归零的 `isVoidPlayer` 捷径。
已知牌在打出时已从 `knownTrumpsPerPlayer` 移除（打出即出局），故直接相加不会虚增。

**新增 2 项测试**（ai-nt-tracking.test.ts：2 项），引擎 1020 项 + arena 121 项 + CLI 87 项 + client 201 项 = 1429 项通过。

- **影响文件**：`packages/engine/src/ai/nt-tracking.ts`、`packages/engine/src/__tests__/ai-nt-tracking.test.ts`、`README.md`


## 2026-10-02 15:04

### 两个竞技场对比表新增「胜率（小局口径）」

**问题**：表里只有整场（通用）/发牌（无主）口径的头条胜率，以及分角色的台上/台下胜率，缺一个"逐小局、不分角色"的合并数字——镜像对打下每一小局就是 A 的队对 B 的队，这个数才是最直接的对比（0.5 即无差异）。

**做法**：`stats.ts` 新增 `handWinRate(s) = (banker.wins + attacker.wins) / (banker.hands + attacker.hands)`——每一小局按"我方是庄家方还是闲家"只进这两个桶之一，中止局不进任何桶，故分母恒等于 `handsPlayed`。两张对比表各加一行 `胜率（小局口径）`，排在各自头条胜率下面；通用竞技场的头条同时补上口径标注（`胜率` → `胜率（整场口径）`），三级粒度（整场/发牌、小局）读法一致。

无主竞技场本来就有 north-star 计数 `handWinsA/B`，与新行同源同值，新增断言把两者锁在一起。**只改报告输出层，不动统计采集与策略**——Elo 与 arena/client 的种子局数字均不受影响。

**新增 4 项测试**（stats.test.ts：4 项；另在 nt-arena.test.ts 补 1 项一致性断言），引擎 1018 项 + arena 121 项 + CLI 87 项 + client 201 项 = 1427 项通过。

- **影响文件**：`packages/arena/src/stats.ts`、`packages/arena/src/run.ts`、`packages/arena/src/nt-report.ts`、`packages/arena/src/__tests__/stats.test.ts`、`packages/arena/src/__tests__/nt-arena.test.ts`

## 2026-10-02 14:09

### 无主新增「整门已绝 → 全甩」（领出优先级 0 的第二支）

**问题**：优先级 0 原来只有「对子已绝 → 甩对」。三家跟完都没这门花色是更强的证据——该门剩下的**全在自己手上**，此时只甩对会把单牌留到后面，白白多打几墩。

**做法**：`flush-detector.ts` 新增 `detectDrainedSuit` 与 `tryLeadDrainedSuitThrow`：上一墩自己领出该副花色、三家**都跟不满领出张数**、自己赢下时，把该门**全部**甩出，排在 `tryLeadFlushThrow` 之前。含对时直接甩（接受被主牌毙的风险）；只有单张时要求第二家与第四家都毙不了（`canPlayerTrumpThrow`，仅无主有记牌器）。剩余不足 3 张、或剩余本身是单一牌型（单张/对/拖拉机）时不算"甩"，交给优先级 2–4——也让队友侧「跟队友甩牌」按 `leadCombo.type === 'throw'` 的判据保持一致。

判据是"跟出的该花色张数 < 领出张数"（与 G2 同口径）：跟牌强制出尽该花色，手上不够领出张数就必须把这门全部出掉，所以"跟不满"与"一张没出"同样意味着跟完即缺门。`leadLen = 1` 时退化为后者。领一对、三家各跟 1 张 + 垫 1 张即属此类——该门已经绝了，若只认"一张没出"就会漏掉它，只走甩对、把单张留到后面。

不会被判罚：`validateThrow` 只校验同花色组，三家该门此刻一张没有 ⇒ 必然合法。

**新增 31 项测试**（ai-flush-detector.test.ts：31 项）

### 无主放宽清对甩对的 G2 守卫

**做法**：`detectFlushEvidence` 新增 `skipOpponentFullFollow` 选项，`tryLeadFlushThrow` 在无主下跳过 G2（对手缺门/短门不再拦截甩对，接受被毙风险）。**跟牌侧 `isFlushFollow` 保持严格**——那里的结论是"本墩必归队友"，对手缺门时该结论不成立，放开等于在第四家可能毙时喂分（与下面「第四家可能毙且本墩无分时不毙」那节矛盾）。有主局原样保留 G2。

**新增 3 项测试**（ai-flush-detector.test.ts：3 项）

### NT 第三家跟队友甩副牌：按第四家能否毙决定加分与不毙

**问题**：第三家缺门、队友的甩副牌已大（第二家没毙）时，原行为一律用主牌盖过队友——盖了也可能被第四家盖毙，白送主牌还给对方喂分；而加分判据（`canAddPoints`）只认「领出含顶张或拖拉机」，领出无顶张时判否，于是一路走到毙牌。无主局里这种浪费尤其明显：主牌只有级牌与王，一张都金贵。那条判据防的其实是件不可能的事：引擎对 `type === 'throw'` 的领出先跑 `validateThrow`，不合法就罚分并强制改出降级子牌型（`game/index.ts`），进到比较的永远是合法牌型——**甩牌被同花色盖过在结构上不可能**（20,000 副实测：副牌甩牌 18,182 墩，被同花色盖 0 次）。唯一真实的风险是第四家缺门用主牌毙。

**做法**：`nt-tracking.ts` 新增 `canPlayerTrumpThrow(playerIndex, leadCards, state, config)`——无主局里任何一张主牌都大于副牌，能否毙只取决于**牌型**。它把 `possibleTrumps`（每 key 至多 2 张）摊成该玩家的「最大可能主牌」一手，再按领出牌型判这手牌是否覆盖领出：甩牌直接交给 `matchPattern`（它对甩牌本就是「跟牌覆盖领出」的判据：跟牌须全主、拖拉机数/长度不少于领出、对数经 extraPairs 折算后不少于领出）；单张/对子/拖拉机按牌型取值（更长的拖拉机可截短）。一次调用即出结果，不再枚举子集。证不出「凑不出」时返回 true（宁可照常毙，不误判而漏毙）。

第三家据此分两支，都在凑不出「不盖过队友」的垫牌（手牌接近全主）时退回照常毙：

- **记牌器判毙不了 → 加分**：`canAddPoints` 的甩副牌分支改判——含顶张、含拖拉机、甩主牌按原有行为，**无顶张也无拖拉机**时看记牌器；按加分优先级（`pickBestAddCards`）垫牌且**不毙**。原先 `follow-offsuit.ts` 里那条独立的「NT 加分口子」随之不可达，并进共享路径后删掉其死代码，其 `isBeatingTrumpKill` 兜底一并上提（顺带修掉「手牌接近全主时垫牌反而抢走队友的墩」这个老问题）。
- **判能毙（或无记牌器）→ 不毙、不加分**：本墩已出牌没分（复用 `trickHasNoPoints`，未知按"有分"保守）且不是"级牌为分牌 + 自己是闲家"时，按避分优先级垫牌且**不毙**（理由 `垫牌（无分墩，不毙）`，`annotateReason` 新增 `noKill`）；本墩有分、或级牌为分牌且自己是闲家 → 照常毙（这墩丢不起）。

与位置无关的禁分档（庄家方闲家 75–79、70/75 台阶）从 `canAddPoints` 里抽成 `addPointsForbidden` 后共用，任何一支都不放行禁分。仅无主生效（有主局没有记牌器，行为完全不变）。

**新增 33 项测试**（ai-nt-tracking.test.ts：11 项；ai-follow.test.ts：22 项），引擎 1018 项 + arena 117 项 + CLI 87 项 + client 201 项 = 1423 项通过。

**有主策略零影响**（实测）：改动前后各 675 局有主局面（♠/♥/♦ 各 225 局 × 3 级牌 × 3 庄家）出牌逐张一致；同口径无主对照组 6 处不同（探针有分辨力）。竞技场种子局基准会变（通用竞技场含无主局）：A==A 冒烟「胜时对方平均等级」217 → 219。

- **影响文件**：`packages/engine/src/ai/nt-tracking.ts`、`packages/engine/src/ai/flush-detector.ts`、`packages/engine/src/ai/lead.ts`、`packages/engine/src/ai/follow-offsuit.ts`、`packages/engine/src/ai/helpers.ts`、`packages/engine/src/ai/no-seize.ts`、`packages/engine/src/ai/reason.ts`、`packages/engine/src/ai/STRATEGY.md`、`packages/engine/src/__tests__/ai-nt-tracking.test.ts`、`packages/engine/src/__tests__/ai-flush-detector.test.ts`、`packages/engine/src/__tests__/ai-follow.test.ts`、`packages/arena/src/__tests__/arena-e2e.test.ts`、`README.md`

## 2026-10-02 00:25

### 两个竞技场新增 --until-significant：不设最小样本，显著即停

**问题**：两个竞技场都是「跑满最小样本（对局 2×pairs / 发牌 min-deals）才允许因显著而停」，只想尽快看结论时这段最小样本是硬性等待。

**做法**：新增 `--until-significant`——最小样本置 0，任一次显著性检查过线即停，直到上限。与 `--pairs`/`--min-deals` **互斥**（同给即报错，避免「给了却被忽略」的错觉）；`--step-matches`/`--step-deals` 仍是检查间隔与目标取整粒度，`--max-matches`/`--max-deals` 仍是上限。进度基准在首次检查前按 step 计，之后照旧由当前 p̂ 的推算接管。`results/checkpoint.json` 与导出 JSON 的 meta 增记 `untilSignificant`（整体竞技场）/ `minDeals` + `untilSignificant`（无主竞技场）。

**无新增测试**（参数解析未纳入单测，与既有 CLI 参数同口径；无主阶梯的 5 项测试改用它作为入参；已实测：两个竞技场都在第一次检查处停下——无主 26 副 p̂=0.8846 显著即停，整体 100 场 p̂=0.7300 显著即停；互斥报错与 `--help` 文案亦实测），引擎 951 项 + arena 117 项 + CLI 87 项 + client 201 项 = 1356 项通过。

- **影响文件**：`packages/arena/src/run.ts`、`packages/arena/src/nt-run.ts`、`packages/arena/src/nt-ladder.ts`、`packages/arena/src/progress.ts`、`packages/arena/src/__tests__/progress.test.ts`、`packages/arena/src/__tests__/nt-ladder.test.ts`、`README.md`

## 2026-10-01 22:09

### 引入无主（NT）竞技场：只打无主小局，显著性以发牌为单位

**问题**：整体竞技场打的是完整对局，无主只占其中少数（谁亮出对王谁打无主），NT 领出层的信号淹没在其余牌局里；而同一副牌的 52 个小局共用一副牌、彼此相关，也不是独立样本。

**做法**：新增无主竞技场，复用整体竞技场的子进程池、进度行与报告组件：

- **发牌过滤**：四家都没有对王的发牌直接跳过（那副牌本来也不会打成无主），保留的每副牌按 4 庄家 × 13 等级 = 52 小局全跑一遍，再**对调策略重打一遍**（A 一轮坐 0/2 号位、一轮坐 1/3 号位，同一副牌）——两轮合起来 104 小局即镜像，0/2 号位每墩第 1、3 个出牌、1/3 号位第 2、4 个，位置差在两轮里对消（A == B 时每副必然是 52-52）。
- **显著性以发牌为单位**：一副牌里 A 赢的小局多则这副算 A 胜（52-52 算平），99% Wilson 下界过 0.5 即显著。
- **动态目标**：2000 副起跑，到达目标仍未显著时按当前胜率推算显著所需（与整体竞技场同一个 `requiredMatchesForSignificance`，向上取整到 `--step-deals`，默认 200 副），上限 `--max-deals`（默认 10000 副）——不再是固定步长加码。
- **判停与阶梯模块**：每次显著性检查（每 `--step-deals` 副）过线即停，不等跑满当前目标——目标可能已被推算上调到上限，只在外层判「跑满目标」会过线后仍一路跑到上限；与整体竞技场（单层循环、每个检查点都判停）同口径。阶梯主循环抽成独立模块 `nt-ladder.ts`（`runNTLadder`，批量跑牌/时钟/输出经 `deps` 注入；`nt-run.ts` 在模块加载时执行 `main()`，抽出后才能对其控制流写单测）。
- **进度与中断**：每 25 副一行，与整体竞技场同一套 `ProgressLines`——原地刷新，每 `--step-deals` 副的显著性行覆盖后保留到下一次刷新；Ctrl+C 保存部分结果（部分报告 + `"partial": true` 的 JSON）后优雅退出，与整体竞技场同口径；`--strategy-b` 默认 `ai-0929`（与整体竞技场一致）。

### 共享基建：worker 池泛化 + 新增「平均每局赢得张数」

**做法**：`child-pool.ts` 的任务从写死的「对决区间」泛化为任意 JSON 任务——`create(count, script, args, { spawnFn, describeTask })` 与 `submit(task)`，两个竞技场共用同一份池、同一套启动看门狗与死亡判废语义（死亡时按 `describeTask` 报出「对决 X..Y 丢失」或「发牌 X..Y 丢失」）；`worker-cmd.ts` 的参数改为透传数组。`match.ts` 新增 `forceDeclaration`（无主竞技场把每个座位 × 等级强制跑成无主；亮主仍照跑，发牌过滤保证它自然落在无主上）与 `cardsWonByTeam0`，`stats.ts` 据此新增 `cardsWon`，两张报告的末尾都加「平均每局赢得张数」行。

**报告格式对齐**：无主竞技场的报告不再自带一套 `padEnd` 布局，改用整体竞技场的 `report.ts`（`renderTable`/`rowsFrom`/`perLevelSpecs`：按显示宽度对齐、更优侧标绿、相等两侧都标绿、中性不染色），指标集合只去掉无主局不存在的项（打有主、胜出时对方平均等级），以及在本竞技场与「台上/台下胜率」完全同值的「打NT胜率」两行。**不增加**逐指标显著性附节（`nt-significance.ts` 的 Wilson/Newcombe 实现）——按用户口径只留合并表，显著性在报告开头的「结论」行体现。

**不影响 Elo**：改动只在竞技场的输出层与统计采集（新增的 `cardsWon` 是派生量），不触及策略与对局结算，README 中英两张 Elo 表不失效。

**新增 17 项测试**（nt-arena.test.ts：12 项、nt-ladder.test.ts：5 项），引擎 951 项 + arena 117 项 + CLI 87 项 + client 201 项 = 1356 项通过。

- **影响文件**：`packages/arena/src/nt-arena.ts`（新）、`packages/arena/src/nt-ladder.ts`（新）、`packages/arena/src/nt-run.ts`（新）、`packages/arena/src/nt-report.ts`（新）、`packages/arena/src/nt-child-run.ts`（新）、`packages/arena/src/__tests__/nt-arena.test.ts`（新）、`packages/arena/src/__tests__/nt-ladder.test.ts`（新）、`packages/arena/src/child-pool.ts`、`packages/arena/src/worker-cmd.ts`、`packages/arena/src/run.ts`、`packages/arena/src/report.ts`、`packages/arena/src/match.ts`、`packages/arena/src/stats.ts`、`packages/arena/src/types.ts`、`packages/arena/package.json`、`package.json`、`packages/arena/src/__tests__/child-pool.test.ts`、`packages/arena/src/__tests__/worker-cmd.test.ts`、`packages/arena/src/__tests__/stats.test.ts`、`packages/arena/src/__tests__/upgrade-log.test.ts`、`packages/arena/src/__tests__/bottom-exchange-input.test.ts`、`README.md`

## 2026-10-01 16:46

### 竞技场进度行原地刷新，显著性行保留到下一次刷新

**问题**：每 100 场一行进度、每 1000 场一行显著性，两者都往终端里追加，长时间跑下来进度行刷屏，显著性结果被淹在后面。

**做法**：新增 `ProgressLines`（progress.ts）承接所有进度/结果输出——TTY 下进度行以 `\r\x1b[K` 原地覆盖上一行（屏幕上永远只占一行），显著性结果行则覆盖当前进度行后换行「落盘」，其后的进度刷新另起一行，直到下一处显著性结果才把它顶掉（满足「保留至下一次显著性结果刷新」）。非 TTY（重定向到文件/管道）时两者都降级为普通逐行打印，不留 `\r` 残迹；报告与 Ctrl+C 提示前先 `endLine()`，避免与未闭合的原地行粘连。

### 报告改为 A/B 合并对比表，按显示宽度对齐 + 更优侧染色

**做法**：原先左右两份「策略 A/B」指标清单合并成一张三列表（指标 | 策略A | 策略B）。三列按**终端显示宽度**对齐（CJK/全角字符按 2 列计，染色码零宽故先按原文算填充再套色），空格分隔、无分隔线。更优的一侧套绿、**两方指标相等时都标绿**、中性指标不染色（非 TTY 时不输出 ANSI 码）。指标方向（已与用户逐项确认）：`high` = 胜率、各类胜率、庄家保底频率、抠底成功频率、闲家抠底平均加分；`low` = 台上平均失分、胜出时对方平均等级（赢得越早、对手等级越低，说明越早拿下）；`neutral` = 当庄频率、台上扣底平均分数、台上扣绝一门频率、抠底频率、每局平均领出次数、每局平均每墩领出张数。全局指标（平均小局数/场、每局平均墩数、平局、中止小局）为双方共享，仍单列在表格上方。等级标签 11-14 由数字改为 `J/Q/K/A`（`levelLabel`），报告表与 `--detail-pair` 升级记录一并生效——`--detail-pair` 的升级列因此出现 `A A->胜出`（策略 A 在 A 级打赢）这类同名字母，属预期。渲染与比较逻辑落在 `report.ts`（`betterSide`/`displayWidth`/`renderTable`），`perLevelTable` 随之删除。

**不影响 Elo**：改动只落在竞技场 CLI 的输出层（`run.ts` 及其新模块），不触及引擎、策略与对局结算，README 中英两张 Elo 表不失效。

**新增 26 项测试**（report.test.ts：20 项 + progress.test.ts：5 项 + upgrade-log.test.ts：1 项），引擎 951 项 + arena 100 项 + CLI 87 项 + client 201 项 = 1339 项通过。

- **影响文件**：`packages/arena/src/run.ts`、`packages/arena/src/progress.ts`、`packages/arena/src/report.ts`（新）、`packages/arena/src/level-label.ts`（新）、`packages/arena/src/upgrade-log.ts`、`packages/arena/src/__tests__/report.test.ts`（新）、`packages/arena/src/__tests__/progress.test.ts`、`packages/arena/src/__tests__/upgrade-log.test.ts`

## 2026-10-01 12:46

### 提取 ai-0929 基线（09-29 22:37 的 NT 记牌器对子扣减修复），Elo 锚点改为它

**做法**：`git archive` 提取 09-29 22:37 的 `ai/` 为 `packages/engine/src/ai-0929/`（17 文件，含 STRATEGY.md），引擎注册 `ai0929` 命名空间、竞技场注册 `ai0929Strategy` 并同步 `--strategy-b` 默认值（`ai-0927` → `ai-0929`，中英 README 的参数表与示例命令一并改），`historical-strategies.test.ts` 补 pair 20/21 合法性用例（无中止、无验牌回退）。

**锚点**：`ANCHOR` 由 `ai-0802` 改为 `ai-0929`，`ANCHOR_ELO` = 1263.8，**刻度不变**——该值是旧刻度上 ai-0929 的实测分：直测 `ai-0929 vs ai-0802` 得 ΔR = 181.2（p̂=0.7394, n=30000），1082.7 + 181.2 ≈ 1263.9，回代后 ai-0802 复现 1082.6（≈ 原 1082.7）。`ai/` 自 09-29 起只改过注释，故 ai-0929 与当前 `ai` **是同一份代码**：`elo-matches.json` 里原 `ai` 的三条实测（vs ai-0802 0.7394/n=30000、vs ai-0907 0.5415、vs ai-0927 0.5149，分别实测于 10-01 11:09、09-30 23:02、09-29 22:54）改标为 `ai-0929`——既是它的实测，也让新锚点成为拟合图里的节点（不连通则矩阵奇异）。README 中英两表按新读数更新：`ai-0929` 1264（新行）、`ai-0927` 1249 → 1252、`ai-0907` 1229 → 1232、`ai-0816` 1147（不变）、`ai-0802` 1083（拟合 1084.3，与原值差 1，按读数约定保留原值）；`ai`（当前）行与 ai-0929 同分并加注说明。

**新增 1 项测试**（historical-strategies.test.ts：1 项）

### 归档移除 ai-0809

**问题**：基线累积到六个（`ai-0802`/`ai-0809`/`ai-0816`/`ai-0907`/`ai-0927`/`ai-0929`），最旧的 `ai-0809`（08-14 的快照，第二家避分修复前）与 `ai-0802` 只隔一次跟牌重构，对照价值已被 `ai-0816` 覆盖。

**做法**：删除 `packages/engine/src/ai-0809/`（17 文件），移除四处接线——引擎的 `ai0809` 命名空间导出、竞技场的 `ai0809Strategy` 与 `strategyByName` 分支（含抛错信息里的可选列表）、`historical-strategies.test.ts` 的 pair 14/15 用例；README 中英把 `ai-0809` 从历史基线列表移入「已归档移除」括号。**Elo 行与 `elo-matches.json` 的数据保留**：既有约定是已归档基线的分数仅保留展示，且该数据同时是 `ai-0816`/`ai-0907` 等边的拟合输入，删行会改动整条刻度。

**删除 1 项测试**（historical-strategies.test.ts：1 项），引擎 951 项 + arena 74 项 + CLI 87 项 + client 201 项 = 1313 项通过。

- **影响文件**：`packages/engine/src/ai-0929/`（新目录，17 文件）、`packages/engine/src/index.ts`、`packages/engine/src/ai-0809/`（删除）、`packages/arena/src/strategies.ts`、`packages/arena/src/run.ts`、`packages/arena/src/__tests__/historical-strategies.test.ts`、`packages/arena/scripts/elo-calc.ts`、`packages/arena/scripts/elo-matches.json`、`README.md`

## 2026-10-01 12:05

### 修复 classify：单张的 pairCount 由占位 1 改为 0，并清掉三处补偿

**问题**：`pattern/index.ts` 的 `classify` 对**单张**返回 `pairCount = 1`（对**空手牌**反而返回 0）。而 `pairCount` 的口径是「独立对子数」（`types.ts` 中 `ComboClass.pairCount` 的注释即如此写），单张不是对子，1 是占位值。占位让「领出是否强制跟牌者出对」这类判据（`pairCount > 0 || hasTractor`）对单张误判为真：09-29 的 NT 记牌器 bug 即由此而来——单张主领出被当成「含对领出」，跟牌者的一手单主被读成「该家没有主对」，三家常主张数被压平。当时只绕开没治本（改用 `findAllPairs(lead).length > 0`），占位留在原地，其余读者（`computeMandatoryFollow`、`computeFollowableCards`、`isOnlyLegalPlay`）各自补 `type === 'single'` 特判。

**修复**：单张的 `pairCount` 改为 0，与 `pair` / `tractor` / `throw` 同一口径。随之清掉三处针对占位的补偿：

- `following/index.ts` 的 `computeMandatoryFollow`：全单判据不再需要 `type === 'single'` 特判——单张下 `leadHasSingles`（`leadLen > 对数×2`）与 `pairCount === 0 && tractorPairCount === 0` 同时成立，本就走同一分支，特判是死代码。
- `ai/nt-tracking.ts` 的注释「不能写成 `classify(...).pairCount > 0`：classify 对单张也返回 1」在陈述旧代码，改写为对判据本身的陈述（问的是「领出里有没有对子」，单张恒为否）。
- `mandatory-follow.test.ts` 的 describe 名与 `ai-nt-tracking.test.ts` 的用例注释同理改为陈述不变量；两处用例行为不变，仍守同一条边界。

**行为无变化（已实测）**：改动前后同一 seed 各跑 400 对决（800 场，`--seed 12345`，`ai vs ai-0802`），报告逐项一致——p̂ 均 0.7450、每墩胜率 0.5176/0.4824、各等级胜率、抠底频率、庄家保底频率全等；arena e2e 冒烟的 `oppLevel` 217 与 client 种子局数字亦不变。因此**本提交不使 README 的 Elo 表失效**（口径为「行为是否可能改变 AI 决策或牌局结算」，实测答案是「不」）。

**新增 1 项测试**（pattern.test.ts：1 项），引擎 951 项 + arena 74 项 + CLI 87 项 + client 201 项 = 1313 项通过。

- **影响文件**：`packages/engine/src/pattern/index.ts`、`packages/engine/src/following/index.ts`、`packages/engine/src/ai/nt-tracking.ts`、`packages/engine/src/__tests__/pattern.test.ts`、`packages/engine/src/__tests__/ai-nt-tracking.test.ts`、`packages/engine/src/__tests__/mandatory-follow.test.ts`

## 2026-10-01 10:57

### 竞技场根脚本补 `--`：`npm run arena -- …` 的参数不再被外层 npm 吃掉

**问题**：根 `package.json` 的 `arena` 脚本写成 `npm run arena -w packages/arena`，末尾缺 `--`。从仓库根执行 `npm run arena -- --pairs 5000` 时，外层 npm 拼出的命令是 `npm run arena -w packages/arena "--pairs" "5000"`，内层 npm 遂把 `--pairs` 当作自己的 config 参数消费掉，只把**值** `5000` 作为位置参数透给脚本——`tsx src/run.ts "5000"` 报 `未知参数: 5000`。README 中英两处（「仓库根目录也可直接：`npm run arena -- --pairs 5000 ...`」）承诺的正是这条路径，等于文档在教一个跑不通的命令。

**修复**：脚本末尾补 `--`。带参数与不带参数两种调用都成立：前者原样转发给 `run.ts`（实测 `npm run arena -- --pairs 5 --max-matches 10 --workers 1` 与直达写法 `-w packages/arena -- …` 输出一致），后者仍是 `tsx src/run.ts`。

**无新增测试**。

- **影响文件**：`package.json`

### 竞技场 worker 池：worker 死亡判整池失败，不再静默挂死

**问题**：worker 子进程中途死亡（引擎在某副牌上抛异常、被 OOM killer 杀、被外部 kill）时，父进程只打一行 `子进程异常退出` 便再无动静——在途任务的 Promise 再也无人 settle，`main` 里的 `Promise.all` 永久挂起；死掉的 worker 又不会回到 idle 表，而每批仍按 `args.workers` 提交固定个数的任务，队列里那个任务永远排不到 worker。两条路径互相独立，所以 worker 死在空闲期同样会挂。09-30 的看门狗只管启动期（子进程既不 ready 也不退出），这是运行期的另一半。实测（`--pairs 500 --max-matches 1000 --workers 4`，t≈16s `kill -9` 一个 worker）：改动前 60 秒零输出、只能被外层 alarm 强杀；对照组同样工作量在此窗口内已推进到 700 场。

**修复**：`ChildPool` 抽成 `child-pool.ts`（独立模块，测试 import 它不会触发 `run.ts` 的 `main()`——否则没法在进程内测这个池），并补上故障语义：**任何** worker 意外退出都判整池失败——在途的与仍在排队的任务全部 reject，之后的 `submit` 立即失败，错误信息给出 pid / code / signal 与死时正在跑的对决区间（可用 `--detail-pair` 直接复现）。两处同源补丁：死掉的 worker 从 idle 表移除（否则还会被派发）；接住 `stdin` 的 EPIPE（向已死 worker 写任务会触发未处理的 `'error'` 事件，父进程直接崩）。修复后同一实验 16 秒内以 `rc=1` 退出，输出 `❌ worker 子进程死亡 (pid=68244, code=null, signal=SIGKILL)，对决 89..99 丢失，本轮已中止`，无孤儿进程。

**Elo 不失效**：本次动了 `run.ts`，但只增失败路径、不改测量口径。定种子对照（`--seed 42 --pairs 100 --max-matches 200 --workers 4`，新旧代码各跑一次）报告全文逐字节一致，仅进度行的「已用/预计剩余」秒数不同，故 README 的 Elo 表不动。

**新增 4 项测试**（child-pool.test.ts：4 项），引擎 950 项 + arena 74 项 + CLI 87 项 + client 201 项 = 1312 项通过。

- **影响文件**：`packages/arena/src/child-pool.ts`（新增）、`packages/arena/src/run.ts`、`packages/arena/src/__tests__/child-pool.test.ts`（新增）

## 2026-10-01 01:01

### tsx 装成本地依赖（钉 `~4.16.5`）：`npx tsx` 不再联网

**问题**：仓库从未声明过 tsx——全历史 package.json 里没有 tsx，`package-lock.json` 里没有 tsx 条目，`node_modules/.bin/tsx` 只是 08-08 留下的一条悬空链接（指向不存在的 `../tsx/dist/cli.mjs`）。因此凡是经 `npx tsx` 启动的入口（竞技场、CLI、`elo-calc.ts`、`layout-regression.ts`、README/CLAUDE.md 里的命令）**每次启动都要先向 npm registry 解析一次 tsx**（npm 日志实测：每个 `npx tsx` 一行 `http fetch GET 200 https://registry.npmjs.org/tsx … (cache revalidated)`，间隔几秒也照样重新验证，缓存新鲜也不省），这条请求慢则 1.0~2.6 秒、卡住即永久挂起——这也是 09-30 那晚竞技场「无任何输出」的成因（那一节修掉的是 worker 池，**父进程与其余 npx 入口仍在联网**）。离线环境下同样跑不起来：npx 的语义是「本地解析不到就联网下载」。

**修复**：根 `devDependencies` 加 `tsx: ~4.16.5`（lock 新增 3 条：tsx / get-tsconfig / resolve-pkg-maps，共 552K，**没有**新增 esbuild）；`packages/arena` 的 `arena`、`packages/cli` 的 `start`/`dev` 由 `npx tsx …` 改为直接调本地 `tsx …`（`npm run` 会把 `node_modules/.bin` 放进 PATH，顺带省掉 npm 冷启动：实测 `./node_modules/.bin/tsx --version` 0.147s vs `npx tsx --version` 1.48s）。

**为什么钉 4.16.5 而不是最新**：tsx 4.17 起要求 esbuild `~0.23`+，而本仓库根已有 esbuild 0.21.5（vite/vitest 那条线）。npm 8 在「同名平台包已在顶层」时不会为嵌套的 esbuild 装 `@esbuild/darwin-x64`（实测嵌套目录建了但为空），esbuild 的 postinstall 便拿根那份 0.21.5 去校验 0.28.2，报 `Expected "0.28.2" but got "0.21.5"`，`npm i -D tsx` 直接失败并回滚；`--ignore-scripts` 也救不了（平台包缺失，tsx 一启动就 TransformError）。4.16.5 的区间正好是 `~0.21.5`，dedupe 到已有那份，无嵌套、无冲突。**因此区间写 `~` 而非 `^`**：`^4.16.5` 会在将来的 `npm install` 解析回 4.23，把安装再次弄坏。

**验证**：从 `packages/arena`、`packages/client` 分别以 `npm_config_registry=http://127.0.0.1:9/`（连不上的 registry）跑 `npx tsx --version`，均正常输出且 debug 日志 0 次 http fetch；竞技场 `--pairs 50` 端到端（默认 4 workers，走本地 tsx 的 loader）200 场跑通、无子进程报错。文档与脚本注释里的 `npx tsx …` 有意**不改**：那些命令在普通终端里执行，PATH 上没有 `node_modules/.bin`，写 `tsx` 会 command not found；本地有依赖后 npx 已不再联网。

**无新增测试**，引擎 950 项 + arena 70 项 + CLI 87 项 + client 201 项 = 1308 项通过。

- **影响文件**：`package.json`、`package-lock.json`、`packages/arena/package.json`、`packages/cli/package.json`、`CLAUDE.md`（新增「依赖」一节记下这个钉版本的理由）

## 2026-09-30 23:45

### 竞技场 worker 池不再经 npx 启动：npx 解析 tsx 卡死导致「无响应」

**问题**：竞技场会**完全无输出**地永久空转（进程 0% CPU）。根因在 `ChildPool.spawnOne` 用 `spawn('npx', ['tsx', child-run.ts, …])` 起 worker：本仓库 `node_modules` 里根本没有 tsx（`node_modules/.bin/tsx` 是指向不存在文件的悬空链接，也没有任何 package.json 声明它），于是每次 `npx tsx` 都要经 npm registry / npx 缓存解析 tsx。4 个 worker 并发解析时部分请求会一直挂着（TCP 已建立但服务端不返回），该子进程既不打印 `ready` 也不退出；`waitAllReady` 只数 ready、不看退出，池便永久等待——而进度行与检查点都要等第一批 50 对决跑完才写，所以现象是「无任何输出、也不耗 CPU」。实测（seed 45）：同样 4 个子进程用 npx 启动 6 轮只有 0~3/4 就绪，换成下面的命令 3 轮 4/4 全部就绪。**与策略无关**——ai-0802 / ai-0907 / ai-0927 都卡（`--workers 1` 进程内则一向正常），「只有 ai-0802 卡」是并发解析的运气；中止后 `results/checkpoint.json` 里 `pairsDone: 0` 正是这一形态的指纹。

**修复**：worker 改用**父进程自己的 node + tsx loader**（`process.execArgv`）启动，不经 npx、不碰网络（`worker-cmd.ts` 的 `workerCommand`）。另给池补两道失败闸：子进程**未就绪即退出**（含 code 0）立刻 reject；60s 看门狗仍未全部就绪则以「只有 N/M 个子进程就绪」报错退出，并在 `main().catch` 里 `ChildPool.killAll()` 清掉残留子进程——把这类卡死从「无输出空转」变成一条明确错误。

**新增 2 项测试**（worker-cmd.test.ts：2 项），引擎 950 项 + arena 70 项 + CLI 87 项 + client 201 项 = 1308 项通过。

- **影响文件**：`packages/arena/src/run.ts`、`packages/arena/src/worker-cmd.ts`、`packages/arena/src/child-run.ts`（启动方式注释）、`packages/arena/src/__tests__/worker-cmd.test.ts`

## 2026-09-29 22:37

### NT 记牌器：对子扣减改按「领出里有没有对子」判定

**问题**：`ai/nt-tracking.ts` 用 `classify(leadCards).pairCount > 0 || hasTractor` 判「领出含对」，而 `classify` 对**单张**也返回 `pairCount = 1`（`pattern/index.ts:16`）。于是任何**主牌单张领出**都会触发「跟牌者没出对 ⇒ 该家没有主对」这条扣减：三家跟一张主后，常主张数被统一压平成每键 ≤1、`canFormPair` 全 false——对手手里的主对（暗对）就此从记牌器消失。该结果直接喂给吊主判断（`lead.ts` 规则 3「对手无王对」、规则 6「对手无对」），会让 AI 把对手盖得住的级牌对当安全牌甩出。冻结快照 `ai-0802/0809/0816/0907/0927` 带同一行代码，按规范不动。

**修复**：判据改为 `findAllPairs(leadCards).length > 0`，只问「领出里有没有对子」（拖拉机必含对，一并覆盖）。不写成 `type !== 'single'`：`throw` 分两种——含对的甩牌（甩 ♥2♥2+大王）强制跟牌者出对，纯单张的甩牌（甩大王+小王）不强制，只看 type 会让后者误触发。实测确认跟牌规则确实是「手握该门对子必须出对」（拆对出两张单判非法），扣减本身成立，错的只是触发条件。

**新增 3 项测试**（ai-nt-tracking.test.ts：3 项），引擎 950 项 + arena 68 项 + CLI 87 项 + client 201 项 = 1306 项通过。

- **影响文件**：`packages/engine/src/ai/nt-tracking.ts`、`packages/engine/src/__tests__/ai-nt-tracking.test.ts`、`packages/arena/src/__tests__/arena-e2e.test.ts`（A==A 冒烟指纹 oppLevel 226 → 217，注释日志补一行）、`README.md`（中英的「当前」行改「待重测」——策略目录行为变更）

## 2026-09-27 17:36

### 提取 ai-0927 基线（09-27 11:45，亮主 4>3 修复与出副对清对之前）

**问题**：`ai/` 在 09-27 之后连叠两轮改动（12:13 亮主 4>3 修复、15:27 出副对清对），而既有基线最晚的 `ai-0907` 停在 09-07，与当前 `ai` 之间隔着近三周的策略变化，需要一个停在 09-27 的对照点。

**做法**：`git archive` 提取 09-27 11:45（第四家不抢无分墩）的 `ai/` 为 `packages/engine/src/ai-0927/`（16 文件，含 STRATEGY.md），引擎注册 `ai0927` 命名空间、竞技场注册 `ai0927Strategy`，`historical-strategies.test.ts` 补 pair 12/13 合法性用例（无中止、无验牌回退；这两个号原属本次归档的 `ai-0808`）。README 历史基线列表与 `--strategy-a/b` 可选列表补入 `ai-0927`（中英）。

**快照止于 11:45，因此不含同日的另两轮改动**——12:13 的亮主 4>3 修复与 15:27 的出副对清对都不在其中；目录名 `ai-0927` 只到日，与那两者同名，取用时需看来源提交。该快照没有实测数据，故 **Elo 表不加行**（当前 `ai` 行仍为「待重测」，由 15:27 的策略变更触发，与本基线无关）。

**新增 1 项测试**（historical-strategies.test.ts：1 项）。

- **影响文件**：`packages/engine/src/ai-0927/`（新目录，16 文件）、`packages/engine/src/index.ts`、`packages/arena/src/strategies.ts`、`packages/arena/src/__tests__/historical-strategies.test.ts`、`README.md`

### 归档移除 ai-0808

**问题**：历史基线累积到五个（`ai-0802`/`ai-0808`/`ai-0809`/`ai-0816`/`ai-0907`），其中 `ai-0808`（08-08 的快照，第四家不盖/NT 垫牌修复前）最旧，与 `ai-0809` 只隔那两个修复，对照价值已被后者覆盖。

**修复**：删除 `packages/engine/src/ai-0808/`（14 文件），并移除其四处接线——引擎的 `ai0808` 命名空间导出、竞技场的 `ai0808Strategy` 与 `strategyByName` 分支（含抛错信息里的可选列表）、`historical-strategies.test.ts` 的 pair 12/13 用例（号改用给 `ai-0927`）；README 中英把 `ai-0808` 从历史基线列表移入「已归档移除」括号。**Elo 行与 `elo-matches.json` 的数据保留**：README 既有约定是已归档基线的分数仅保留展示，且该数据同时是 `ai-0809`/`ai-0816` 等边的拟合输入，删行会改动整条刻度。

**删除 1 项测试**（historical-strategies.test.ts：1 项）。

- **影响文件**：`packages/engine/src/ai-0808/`（删除，14 文件）、`packages/engine/src/index.ts`、`packages/arena/src/strategies.ts`、`packages/arena/src/__tests__/historical-strategies.test.ts`、`README.md`

### 竞技场 `--strategy-b` 默认值同步到最新基线 `ai-0927`

**问题**：`run.ts` 的 `--strategy-b` 默认值停在 `ai-0907`（09-26 提取 ai-0907 时同步的那一次），新基线 `ai-0927` 注册后没有跟上——不带参数运行 `npm run arena` 时对手仍是旧基线。README 的 `--strategy-b` 选项表与示例命令同样写着 `ai-0907`。

**修复**：`run.ts` 默认值改为 `ai-0927`（usage 文本同步）；README 选项表与示例命令同步（中英各两处）。

引擎 947 项 + arena 68 项 + CLI 87 项 + client 201 项 = 1303 项通过。

- **影响文件**：`packages/arena/src/run.ts`、`README.md`

## 2026-09-27 15:27

### 出副对清对（利用上一墩的出牌信息）

**问题**：AI 出副牌对子只看"最坏假设"——`throw-detector` 从"整门牌减我的手牌"造最坏手，**把已经打出去的牌也算在内**，从不读 `trickHistory`。于是上一墩明摆着的信息被浪费：领出含对的牌型时，跟牌者只要手上有该花色的对子就**必须**出对（`checkPairFollow` 直接判非法；拖拉机/甩牌走 `computeIdealFollow` 的 `minTotalPairs = played + min(fillCap, needed)`，`fillCap < needed` 时**必须把该花色对子全部出光**），所以"跟的对数 < 领出要求的对数"就**证明**该家该花色的对子已绝。此时我方该门剩下的对子是**引擎保证甩得出去**的（`validateThrow` 的判据同构：纯对子甩牌只会被更大的对/拖拉机阻断），却仍按最坏假设保守处理。

**修复**：新增 `packages/engine/src/ai/flush-detector.ts`，领出新增**优先级 0**：上一墩由自己领出含副对的牌型（单对 / 带对的甩牌 / 拖拉机）并赢下、且两个对手该花色对子已绝时，本墩把该门剩下的对**一次性甩出**（`甩{suit}副牌(对子已绝，{n}对)`；剩 1 对时不走这里，交给优先级 2/4）。排在**最前**是因为这条信息的有效期只有一墩：这一墩领了别的牌，证据就永久作废。

原话有一处**反向漏洞**已修：把"其他玩家都没对"当作安全，会把**缺门者**也算进去（他们跟 0 对，天然满足"对数不足"），而缺门者恰恰是唯一还能盖过我方对子的人（主牌对毙；NT 下常主对毙）。故设两道闸：G1 = 跟的对数 < 领出要求（对子已绝）；G2 = 跟满领出张数（跟不满即已缺门、随时能用主牌对毙）。**G2 只对两个对手生效，队友豁免**——队友缺门不构成威胁。与既有"甩副牌/出大副牌对/出对子"一样**不查被毙**（引擎只校验同花色能否盖过），G2 是相对现状的额外收紧。

**第三家**跟清对领出（`canAddPoints` 第三家分支新增 `isFlushFollow` 钩子）改为按「加分不拆对」/闲家近 40 台阶时按「全力加分」垫牌，但**不得盖过队友**：牌权一旦易主，剩下的对就再也兑现不了。既有代码没有这道闸——第三家缺门时 `index.ts` 会对"一对 J 以下"的队友领出直接 `trumpKill`，`pickBestAddCards` 也会从全手选出主牌分对（= 毙队友），而 `finishTeammateWin` 只认"当前最大本就是主牌"，会把它静默标成 `垫主牌`。故给跟清对的选牌加 `avoidBeatingTeammate` 收口（`compareTwo` 校验后改为"换出一张、主牌对结构最多 1 对"），覆盖缺门（`index.ts`）与甩牌领出（`follow-offsuit.ts`）两条路径。两条例外保留原选牌：① 拆不出不盖的牌（如全手恰为两对主牌）→ 不得不毙；② 闲家本墩加分后**一次达到 80** → 值得把主对 10 打出去。实测"跟牌里只要有一张非主牌就绝不可能盖过队友"，故本约束实际只在手牌接近全主时生效，与"非全力加分时副牌垫完才轮到主牌"一致。第二家已毙时 `tmWin` 为 false，天然走回原盖毙规则。

策略**基于不记牌**：只读 `trickHistory` 的**最后一墩**，不做跨墩累积，也不用 `ntState`。arena 镜像冒烟常量据实测 211 → 226；client 种子局（seed 42 全 AI）结果不变，未改。

**新增 117 项测试**（ai-flush-detector.test.ts：117 项），引擎 947 项 + arena 68 项 + CLI 87 项 + client 201 项 = 1303 项通过。

- **影响文件**：`packages/engine/src/ai/flush-detector.ts`（新）、`packages/engine/src/ai/lead.ts`、`packages/engine/src/ai/helpers.ts`、`packages/engine/src/ai/index.ts`、`packages/engine/src/ai/follow-offsuit.ts`、`packages/engine/src/ai/STRATEGY.md`、`packages/engine/src/__tests__/ai-flush-detector.test.ts`（新）、`packages/arena/src/__tests__/arena-e2e.test.ts`、`README.md`

## 2026-09-27 13:39

### Elo 实测数据抽到 `elo-matches.json`（数据与脚本分家）

**问题**：`elo-calc.ts` 把 12 行实测胜率（`MATCHES`）写死在脚本里，于是每次重测——纯粹换几个数——在文件层面都表现为"改了代码"，必须写一条 Changelog。数据不是代码，但在同一文件里无从区分。

**修复**：实测数据搬到同目录 `packages/arena/scripts/elo-matches.json`，每行 `{a, b, pHat, n}`（字段自述，替代原先的列注）；`elo-calc.ts` 改为 import 并加**形状校验**——字段缺失/类型不符、p̂ 不在 (0,1)、n 非正整数一律抛错，不把脏数据静默算进刻度。`ANCHOR`/`ANCHOR_ELO` 留在脚本里：换锚点、重定刻度是**决策**，不是重测产物，仍按代码提交。抽取是纯搬家：同数据下新旧脚本输出**逐字节一致**（已实测 diff），形状校验也实测喂坏数据会炸。

**无新增测试**，引擎 830 项 + arena 68 项 + CLI 87 项 + client 201 项 = 1186 项通过。

- **影响文件**：`packages/arena/scripts/elo-calc.ts`、`packages/arena/scripts/elo-matches.json`（新）

## 2026-09-27 12:12

### 亮主：对大王现在会反对小王的无主（AI 与引擎规则对齐）

**问题**：`aiTryReveal` 用 `currentReveal.strength < 3` 判要不要亮无主，等于把「对小王(3)」与「对大王(4)」当成同一档——别家先亮对小王无主后，手握对大王的 AI 在之后每一次轮询都放弃反主，而引擎的 `canOverride` 允许 4 > 3（客户端亮主面板也已支持「无主 4 > 3 可反」，只有 AI 这一处没跟上）。实测 600 手首局中有 6 手踩到（1.0%），后果是换庄（角色、底牌、扣底、领出限制、计分目标全变）。

**修复**：判据改为「自己可亮的最佳力量 > 当前力量」（对大王 4 / 对小王 3），并区分文案（已有人亮主时用 `有对王，反无主`，否则仍是 `有对王，亮无主`）。同档仍不反（3 遇 3、4 遇 4）、力量不够仍不反（3 遇 4）；自己不可自反（原自保分支与引擎一致，未动）。

**影响范围只有首局**：`finalize` 只在 `isFirstRound` 时让亮主者做庄（`arena/match.ts:103`、`cli/index.ts:492`、`client/gameStore.ts` 的 `roundNumber === 0`）；后续局的庄家取轮转默认值，而两种无主亮法的主花色都是 null，故后续局完全无差别。修复后实测同样 600 首局：放弃合法亮/反主 **0 次**（修复前 75 次、涉及 6 手），反无主恰好触发 6 次——与修复前踩到的 6 手一一对应。

**新增 6 项测试**（revealing.test.ts：6 项），引擎 830 项 + arena 68 项 + CLI 87 项 + client 201 项 = 1186 项通过。

- **影响文件**：`packages/engine/src/ai/index.ts`、`packages/engine/src/__tests__/revealing.test.ts`

## 2026-09-27 11:45

### 第四家不抢无分墩（避免不必要的毙牌）

**问题**：第四家领出副牌缺门时，只要主牌够就一律毙/盖毙（`ai/index.ts` 的 `killMode` 恒为 `auto`）。于是对手当前最大、本墩前三家**都没出分**、而自己抢到牌权后**又无牌可领**时，这一毙纯属白花一张主牌：抢来的墩里一分没有，下一手还得领出小牌把牌权交还给对手。

**修复**：新增 `packages/engine/src/ai/no-seize.ts` 的 `probeDeclineKill`，在上述局面下改为按避分梯子垫牌（理由 `垫牌（无分墩，不抢）`），接线到常规副牌领出（`index.ts`）与甩副牌领出（`follow-offsuit.ts`）两处。判据用**建议出牌**（取 `trumpKill` 本体，不是顶层建议——顶层建议正是由本 probe 决定的，调它会成环）：建议里含分牌就照常毙；不抢需四条同时成立——本墩无分 / 建议出牌全为非分 / 领出优先级 1–4 找不出含副牌的结果（只有主对或主拖拉机不算"值得出"）/ 垫得起。垫牌只许动副非分单、主牌 A 以下未被对子占用的非分单张、庄家累计 ≤10 分且闲家不过 80 的副分单；主对（含拖拉机成员）、主牌分牌、主牌 A 或更大、非庄家的副分一律不得垫，需要动到就照常毙/盖毙。为精确判定"前三家有没有出分"（原 `visibleTrickPoints` 只看领出 + 当前最大，中间家垫出的分牌看不见），`AIContext` 新增必填字段 `trickPlays`（`buildAIContext` 直取 `state.trickPlays`；长度与 `playCount` 不符视为**未知**，未知按"有分"退回原行为）。另把 `finishTeammateWin` 里重复的盖毙判定抽成 `isBeatingTrumpKill`（行为等价）。顺带更新 arena 镜像冒烟用例里随策略走向变化的常量（207 → 214；下一节推广到 NT 后据实测再改为 211）。

**新增 28 项测试**（ai-position-follow.test.ts：21 项，ai-position-policy.test.ts：7 项）。

- **影响文件**：`packages/engine/src/ai/no-seize.ts`（新）、`packages/engine/src/ai/types.ts`、`packages/engine/src/ai/context.ts`、`packages/engine/src/ai/index.ts`、`packages/engine/src/ai/follow-trump.ts`、`packages/engine/src/ai/follow-offsuit.ts`、`packages/engine/src/ai/position-policy.ts`、`packages/engine/src/ai/lead.ts`、`packages/engine/src/ai/reason.ts`、`packages/engine/src/ai/STRATEGY.md`、`packages/engine/src/__tests__/ai-position-follow.test.ts`、`packages/engine/src/__tests__/ai-position-policy.test.ts`、`packages/engine/src/__tests__/ai-follow.test.ts`、`packages/arena/src/__tests__/arena-e2e.test.ts`、`README.md`

### 不抢无分墩推广到 NT（无主）

**问题**：上一节把「第四家不抢无分墩」只做在有主模式，NT 被 `probeDeclineKill` 里一行 `ctx.trumpSuit === null` 挡掉。但无主下能毙说明手里握有王或级牌，全场只有 12 张常主，白花一张的代价比有主更高；"对手赢一个 0 分墩、抢来又无牌可领"的逻辑也跟有没有主花色无关。而且 NT 不是边角：有人拿到对王就必然亮无主且花色反不动，实测 582 手牌中 NT 占 29.4%（理论约 37%）。

**修复**：删掉那行门禁，两种模式共用同一套触发条件与垫牌梯子。NT 的差异只有一条——**任何常主（级牌、王）一律不得垫**：NT 没有"主牌 A 以下非分单张"这一档（级牌/王的有效大小是 800/900/1000，远在 A 之上），于是 NT 版等价于"只垫副牌，垫不起就照常毙"——若可垫的只剩主牌，那张主牌垫或毙都要花掉（垫 = 白丢控制张且丢牌权，毙 = 花同一张但赢下此墩），落回毙更优。该禁令在 `pickNoSeizeDiscards` 里**显式**判定，不再依赖 `eff >= aceEff` 的算术巧合（它在 NT 恒成立，但级牌为 A 时 `aceEff` 会变成 800），并补了级牌为 A 的边界测试。副分口径（庄家累计 ≤10 分且闲家不过 80）两模式相同。顺带按实测更新 arena 镜像冒烟常量（214 → 211）。

**新增 6 项测试**（ai-position-follow.test.ts：5 项，ai-position-policy.test.ts：1 项），**修改 1 项**（ai-position-follow.test.ts：原「NT 无主模式不适用」负向用例改为 NT 正例），引擎 824 项 + arena 68 项 + CLI 87 项 + client 201 项 = 1180 项通过。真实对局实测（40 场镜像、582 手牌、31050 次跟牌决策）：NT 内触发 9 次且**全部是垫副牌**（无一次垫常主），有主内触发 49 次（两种理由都有）——与"NT 只垫副牌"的设计一致。

- **影响文件**：`packages/engine/src/ai/no-seize.ts`、`packages/engine/src/ai/position-policy.ts`、`packages/engine/src/ai/STRATEGY.md`、`packages/engine/src/__tests__/ai-position-follow.test.ts`、`packages/engine/src/__tests__/ai-position-policy.test.ts`、`packages/arena/src/__tests__/arena-e2e.test.ts`

## 2026-09-26 22:14

### CLI 结算改用引擎的 `advanceLevel`；删除 `test-run.ts`

**问题**：`packages/cli/src/index.ts` 的 `gameLoop` 自己累加 `changes.attackerChange/defenderChange`、并以 `level > 14` 判比赛结束，绕过了引擎的 `advanceLevel`（调用点：client 3 处、arena 2 处、**CLI 0 处**）。缺了它的三条钳制，三处场景会算错：闲家在 K(13) 拿 ≥160 时 13+2=**15** → 被判比赛结束（应停在 K 继续打）；闲家在 Q(12) 拿 ≥160 时 12+2=14 → 跳过 K（应为 13）；闲家在 A(14) 拿 ≥120 时 14+1=**15** → 被判结束（应停 14 继续打 A）。结束判定本身也不对：`advanceLevel` 的 `matchOver` 只在**庄家在 A 打赢**时为真。症状可见：`rankLabel(15)` 会打印出字符串 `"15"`。

**修复**：新增纯函数 `packages/cli/src/settle.ts`（`settleRound`），内部只调引擎的 `advanceLevel`，与 `packages/client/src/store/gameStore.ts` 的结算段逐行同口径（推进方 = 闲家上台 ? 庄家对面 : 庄家本人，只写回推进方那一格；轮换口径沿用 CLI 原有写法）；`gameLoop` 改为调它。顺带把升级播报从 `showRoundResult` 移到结算之后——`changes` 是**分数应得**的级数，必打 K/A 会把它钳住，在结算前播报会出现「升2级」而实际停在 K 的矛盾；现在播报实际变化量，被钳制时写明「应升 N 级、受必打 K/A 钳制实际升 M 级」。同次删除 `packages/cli/src/test-run.ts`（205 行）：零引用、是 arena 的前身（2026-06-28，早于 `packages/arena/` 五周）、其升级口径正是本次修正的那个旧写法（用未含抠底的原始分、单一共享等级、`Math.min(level, 14)`），且 `process.exit(0)` 恒成功使它的「测试」身份为假。

**新增 7 项测试**（settle.test.ts：7 项），引擎 790 项 + arena 68 项 + CLI 87 项 + client 201 项 = 1146 项通过。非空验证：把 `settleRound` 临时换回旧算术，7 项中 6 项失败（`expected [ 2, 15 ] to deeply equal [ 2, 13 ]` 等），穷举那项也在 `expected 15 to be less than or equal to 14` 上失败。

- **影响文件**：`packages/cli/src/settle.ts`（新）、`packages/cli/src/__tests__/settle.test.ts`（新）、`packages/cli/src/index.ts`、`packages/cli/src/test-run.ts`（删）

## 2026-09-26 22:07

### 修正 dev server 端口：文档里的 5199 改为 3000

**问题**：`CLAUDE.md`、`.claude/skills/gui-inject-ai`（文档 + 脚本默认值）、`packages/client/scripts/layout-regression.ts` 都说 vite dev server 跑在 **5199**，而 `packages/client/vite.config.ts:94` 是 `port: 3000`（`dev` 脚本不带 `--port`），README 中英两处、以及其余 GUI 脚本共用的 `scripts/lib/driver.ts:17` 也都用 3000。5199 **从未存在于任何配置**——`git log -S5199` 只命中两个纯文档/脚本提交，是写文档时凭空写错的值。后果是按文档跑 `npm run dev`（3000）再跑布局回归或 `inject-gui`（默认 5199）会直接连不上；`.claude/skills/gui-inject-ai/SKILL.md` 那行本身还自相矛盾（让人跑 `npm run dev` 却说默认 5199）。另外 `driver.ts:69` 的错误文案把端口写死成 `:3000`，调用方传了 `--url` 也照样这么报。

**修复**：9 处字面量全部改为 3000，措辞统一为「默认 3000；该端口被占用时 vite 会顺延到下一个可用端口并打印实际地址，那就用 `--url` 指定」——**不把 3000 写死**：`driver.ts:69` 的文案改为「on that port?」（同一句里已经打印了实际 `${url}`）。未动 `vite.config.ts` 的 `strictPort`：加上它会让端口被占用时 `npm run dev` 直接失败而非顺延，属行为变更。

**无新增测试**，引擎 790 项 + arena 68 项 + CLI 80 项 + client 201 项 = 1139 项通过（`npm run typecheck` 五段零错误）。

- **影响文件**：`CLAUDE.md`、`packages/client/scripts/layout-regression.ts`、`packages/client/scripts/lib/driver.ts`、`.claude/skills/gui-inject-ai/SKILL.md`、`.claude/skills/gui-inject-ai/inject-gui.ts`

## 2026-09-26 21:18

### 删除无人管辖的 `packages/utility`

**问题**：`packages/utility`（4 文件 / 121 行）不在根 `package.json` 的 `workspaces` 里，`package-lock.json` 无条目、`node_modules/@poker/` 无链接、全仓零 import，也没有 test/typecheck 脚本——因此它既不被类型检查也不被测试覆盖，却含一个真实类型错误（`src/compact.ts:61` TS2339），且在 `"type": "module"` 的包里有 `require('fs')`（运行时必崩）。它可以无限腐烂且零信号，同时让「仓库只有四个包」的认知与事实不符。

**修复**：`git rm -r packages/utility`。除删除外无需任何改动（已逐项核对：workspaces、lock、`node_modules` 链接、tsconfig 的 `references`/`paths`、README、CLAUDE.md、`.claude/**` 均无引用）。历史 Changelog 里的两处散文提及不回改（不追溯旧账）。

**无新增测试**，引擎 790 项 + arena 68 项 + CLI 80 项 + client 201 项 = 1139 项通过（该包本无测试，数量不变）。

- **影响文件**：`packages/utility/package.json`（删）、`packages/utility/tsconfig.json`（删）、`packages/utility/src/index.ts`（删）、`packages/utility/src/compact.ts`（删）

## 2026-09-26 21:17

### 给两个零断言的空壳测试补上真断言

**问题**：`ai-leading.test.ts` 的 `declarer with 20+ cards does not lead trump pairs` 与 `declarer partner never leads trump pairs` 两个测试，`if` 块里**只有注释**（其一写着 "If it does lead a trump pair, it's a test failure"——描述了本该做的断言，然后什么都没做）。二者实际执行的唯一断言是 `checkLead`（只验出牌合法），因此无论 AI 出什么都通过，而 `STRATEGY.md` 优先级 3/4 的两条庄家/对家限制就靠它们「守着」。全仓扫描确认：真正的空壳只有这 2 个（其余 66 处「`it` 体内 expect 计数为 0」都是委托给本文件内的断言助手 `checkFollow`/`expectThrow`/`expectFollow`/`checkAll5`）。

**修复**：先实测 `aiLeadPlay` 在这两个 fixture 上的真实输出（两例均出单张 `H-3`、reason `吊主`，即受限后拆对而不成对领出），再据实写断言：出牌**恰好一张**、是主牌、rank 为 3、reason 为 `吊主`。**非空验证**：临时把 `ai/lead.ts` 的两处主牌过滤条件改成恒假，两个测试立刻失败（`expected 2 to be 1`，即真的领出了 H-33 主对），还原后重新通过——证明它们不再是空壳。

**修改 2 项测试**（ai-leading.test.ts：2 项），引擎 790 项 + arena 68 项 + CLI 80 项 + client 201 项 = 1139 项通过。

- **影响文件**：`packages/engine/src/__tests__/ai-leading.test.ts`

## 2026-09-26 21:16

### 修复类型检查门禁，并加一个会自动装配的 pre-push 钩子

**问题**：`packages/arena/tsconfig.scripts.json` 的 `include: ["scripts"]` 是**按目录**取的，把同目录下三个被 `.gitignore` 忽略的未完成实验脚本（`nt-guarantee-ceiling.ts` 等）也纳入了类型检查。于是本地 `npm run typecheck` 在 arena 这一段就失败退出，**其后的 cli / client / skills 三段从未执行**——而 `check-commits` 的 T2 是在为每个提交新建的**干净 worktree** 里跑 typecheck，那里没有这些文件，所以它一直报告「通过」。唯一强制人跑的门坏了，唯一会报告门坏了的检查器看不见真实工作区。仓库彼时也没有任何触发点：无 CI、无 `.githooks/`、`core.hooksPath` 未设置、根 `package.json` 无生命周期脚本，全靠人记得手动跑。

**修复**：① 该 tsconfig 补 `"exclude": ["scripts/nt-*.ts"]`（与 `.gitignore`、`scripts/NOTES-nt-experiments.md` 三处保持一致），五段链恢复跑全。② 新增 `.githooks/pre-push`：从 stdin 解析本次推送范围，依次跑「工作区 `npm run typecheck` → `npm run test:all` → `check-commits <范围> --no-tests --no-typecheck`」，任一失败即阻断推送，`git push --no-verify` 可跳过；**不引入 pre-commit**，提交保持轻快。`pre-push` 的 stdin **没有** `<remote> <url>` 头（远端名与 URL 走 `$1`/`$2`），只有 `<本地 ref> <本地 sha> <远端 ref> <远端 sha>` 四列——该格式是在一次性仓库里实测确认的：最初照记忆写成「首行是头」，结果把一行真实 ref 当成了头，推送范围静默退化成 `origin/main..HEAD`。五种 stdin 形状（空 / 增量 / 新分支 / 删除分支 / 混合）已逐一验证。③ 根 `package.json` 补受保护的 `prepare`（`[ -d .git ] && git config core.hooksPath .githooks || true`），`npm install` 后钩子自动生效，不依赖「谁记得跑一条 git config」。④ CLAUDE.md 与 README（中英各一处）写明钩子、逃生口，以及「本地 typecheck ≠ T2」这条容易误以为重复的区分。

**无新增测试**，引擎 790 项 + arena 68 项 + CLI 80 项 + client 201 项 = 1139 项通过（`npm run typecheck` 五段零错误；钩子实测：正常路径退出 0、注入类型错误后退出 1 并打印失败原因、跑完 `.git/cc-check-wt/` 为空）。

- **影响文件**：`packages/arena/tsconfig.scripts.json`、`.githooks/pre-push`（新）、`package.json`、`CLAUDE.md`、`README.md`

## 2026-09-26 19:24

### 根的 `typescript` 依赖改为显式声明

**问题**：根 `typecheck:skills` 直接调 `tsc`，但根 `package.json` 的 `devDependencies` 是空的——它能跑，靠的是 npm workspaces 把四个包同区间的 `typescript: ^5.7.0` **提升**到根（实测：`node_modules/typescript` 是真实目录 5.9.3、`dev: true`，`node_modules/.bin/tsc` 软链过去，而根条目此前只有 `name` + `workspaces`）。依赖关系只存在于那条脚本里，不在任何配置中；若将来各包区间分歧到不再提升，根 `node_modules/.bin/tsc` 可能消失，届时报的是 `tsc: command not found`——一个与类型无关、反直觉的错。

**修复**：根 `devDependencies` 加 `typescript: ^5.7.0`（与四包同区间，dedupe 到已装的那份 5.9.3，未多装、未换版本；lock 里 `node_modules/typescript` 仍只有一条）。顺带把 lock 里 `packages/arena`、`packages/cli` 两处缺失的 `typescript` 条目补上——它们自 2026-09-19 那次「四个包全部纳入类型检查」起就声明了 typescript，而 lock 从未同步。实测该不一致**没有**导致 `npm ci` 失败（在 worktree 里对改前状态跑 `npm ci --dry-run`，退出码 0），故只属记录不一致，不是修复了破损安装。

- **影响文件**：`package.json`、`package-lock.json`

### `.claude/skills/` 纳入类型检查

**问题**：`npm run typecheck` 只跑四个包，而 `.claude/skills/` 在包之外、不在任何 tsconfig 范围内——两个 skill 脚本（`check-commits.ts`、`inject-gui.ts`）一直游离在类型检查之外。这与 2026-09-19 修掉的 `cli`/`arena` 从未被检查、以及 `packages/*/scripts/` 不在任何 tsconfig 内属同源问题。接入时当场报出 6 个错误，全在 `inject-gui.ts`：`JSON.parse` 未定型 → `Object.values` 推成 `unknown[]` → 2 处展开报 TS2488、4 处回调参数隐式 any（TS7006）。

**修复**：新增根 `tsconfig.skills.json`（extends `tsconfig.base.json`，`include: [".claude/skills"]`，沿用 `tsconfig.scripts.json` 的 `noEmit`/`declaration`/`sourceMap` 开关），根 `package.json` 新增 `typecheck:skills` 并接进 `typecheck` 链末。6 个错误按「补输入类型」而非 `as any` 修：为 state.json 补 `InjectState` 接口（`trump` 复用引擎的 `TrumpDeclaration`），`mkPlays` 形参由 `any[]` 改 `[number, string[]][]`，回调上的 `(t: any)`/`(p: any)` 随之去掉（它们本是缺类型时的消音，去掉后才真正参与检查）；顺带把 `createCard(m[1] as any, …)` 收窄为 `as CardSuit`（CLAUDE.md 点名的反例）。新增带 `.ts` 的 skill 会被自动纳入，不必再改配置。

**无新增测试**，引擎 790 项 + arena 68 项 + CLI 80 项 + client 201 项 = 1139 项通过。

- **影响文件**：`tsconfig.skills.json`（新）、`package.json`

## 2026-09-26 10:59

### 存档 ai-0907 基线（09-07 00:45，毙牌单张按档位选牌之前）

**问题**：`ai/` 在 09-07 00:45 的扣底策略重构之后又叠了多轮改动，需要一个停在那一刻的对照基线供竞技场与当前 `ai` 对比。既有四个基线（`ai-0802`/`ai-0808`/`ai-0809`/`ai-0816`）全部早于那次重构，量不到它的影响。

**做法**：`git archive` 提取 09-07 00:45 的 `ai/` 为 `packages/engine/src/ai-0907/`（15 文件，含 STRATEGY.md），引擎注册 `ai0907` 命名空间、竞技场注册 `ai0907Strategy`，`historical-strategies.test.ts` 补 pair 18/19 合法性用例（无中止、无验牌回退）。README 的 `--strategy-a/b` 可选列表补入 `ai-0907`，Elo 表新增 `ai-0907` 行 = 1229（原 `ai` 行的历史分数归此），当前 `ai` 行记为实测 1240，历史基线列表同步；`elo-calc.ts` 的 `MATCHES` 补入 6 条新对决（`ai-0907` 对 `ai-0802`/`ai-0809`/`ai-0816`，`ai` 对 `ai-0802`/`ai-0816`/`ai-0907`）。新增对决会让整条刻度轻微漂移，故 `ai-0907` 的拟合值 1230 与历史值 1229 只差 1 时保留原值。

**新增 1 项测试**（historical-strategies.test.ts：1 项）。

- **影响文件**：`packages/engine/src/ai-0907/`（新目录，15 文件）、`packages/engine/src/index.ts`、`packages/arena/src/strategies.ts`、`packages/arena/src/__tests__/historical-strategies.test.ts`、`packages/arena/scripts/elo-calc.ts`、`README.md`

### 竞技场 `--strategy-b` 默认值同步到最新基线 `ai-0907`

**问题**：`run.ts` 的 `--strategy-b` 默认值停在 `ai-0816`（08-16 提取基线时同步的那一次），新基线 `ai-0907` 注册后没有跟上——不带参数运行 `npm run arena` 时对手仍是旧基线。README 的 `--strategy-b` 选项表与示例命令同样写着 `ai-0816`。

**修复**：`run.ts` 默认值改为 `ai-0907`（usage 文本同步）；README 选项表与示例命令同步（中英各两处）。

引擎 790 项 + arena 68 项 + CLI 80 项 + client 201 项 = 1139 项通过。

- **影响文件**：`packages/arena/src/run.ts`、`README.md`

## 2026-09-26 09:34

### 毙单张改按档位选牌：保对/保拖拉机，第四家与「吊主单张·队友大」共用一套

**问题**：第四家缺门毙副牌单张时，`trumpKillSingle` 的第四家分支取 `sortKillCards()[0]`、第二/三家取 eff 升序 `[0]`——整条链路只按「分牌权重 → 有效大小」排序，**没有对子/拖拉机概念**。实测牌局（主 ♥、级 2，第四家缺门，领出 ♦ 单张、对手 `A♦` 当前最大、本墩 0 分，手牌 `7♥×2` + `9♥` 等）建议出 `7♥`，拆掉了手上唯一的主牌对。对照实验：把 `7♥×2` 换成 `7♥ + 8♥`（无对子）后仍出 `7♥`，证明对子从未参与计算。同一手牌改走「主牌领出」时 `followTrumpLead` 的第四家分支却有明确的保对逻辑（`catOf`）——同一估值问题上两处口径不一致，正是病根。另：第四家吊主单张 + 队友大（`follow-trump.ts`）与无主模式下的同构副本同样只按 eff 排序，同样拆对。

**调整**：抽出共用的 `pickTrumpByTier(pool, mode, ctx)`（`ai/position-policy.ts`），档位优先、同档内取最小，池空返回 null。两种模式：

- **第四家**（`'fourth'`，毙/盖毙单张与吊主单张·队友大共用）：分牌单张（10>K>5，级牌本身 rank 为 5/10/K 时按分牌算）> 拆分牌散对 > A 以下非分单张 > A 以下非分散对（拆对）> A 以下含分拖拉机 > A 以下不含分拖拉机 > A 和常主（升序，不区分单张/对牌/拖拉机）。第四家**总是**先看分牌档，本墩有无分一视同仁——取代原先「墩含分改取不小于 A 的最小牌」。
- **第二/三家**（`'mid'`，不区分分牌与非分）：A 以下单张 > A 以下散对（拆对）> A 以下拖拉机 > A 和常主（升序）。`rule1KillMode` 的前两档（有强牌→最大、墩含分→不小于 A）**保留**，只替换第三档「否则→最小」；盖毙在能盖过的牌里按同一档位取。

配套：`sortKillCards` 两个调用点全部消失，函数删除；`aceEff` 统一到 `position-policy.ts`（删 `follow-trump.ts` 私有副本）；`trumpKillSingle` 的 `hasPoints` 形参在单张路径已无用，删除。拖拉机成员一律按拖拉机档归类——含 A 的拖拉机整段归末档，不按成员拆档（否则 A-K 拖拉机里的 K 会被分牌档抢走、含分拖拉机里的分牌会让拖拉机档永不可达）。仅覆盖**单张领出**的毙牌选牌；对子/拖拉机领出的毙牌、`followTrumpLead` 的第二家/第三家/第四家「能盖过对手」分支、垫牌路径全部未动，reason 文案零改动。顺带把失效标签「第四家原则6注」（现行 STRATEGY.md 2.3 只有 1–4 条）改指「规格 2.3 第 3 条」。

实测：原始牌局建议由 `7♥` 变为 `9♥`（对子保住）；无主副本按同一规则，级牌本身为分牌时同样单张优先于拆对。

策略既已变更，README 现行刻度里 `ai`（当前）一行的 Elo 不再成立，该格标记为待重测（其余基线行与锚点未动）。

**新增 18 项测试**（ai-position-policy.test.ts：9 项、ai-follow.test.ts：7 项、ai-position-follow.test.ts：2 项），**修改 1 项测试**（arena-e2e.test.ts：A==A 冒烟基线数值）。引擎 790 项 + arena 67 项 + CLI 80 项 + client 201 项 = 1138 项通过。

- **影响文件**：`packages/engine/src/ai/position-policy.ts`、`packages/engine/src/ai/follow-trump.ts`、`packages/engine/src/ai/STRATEGY.md`、`packages/engine/src/__tests__/ai-position-policy.test.ts`、`packages/engine/src/__tests__/ai-follow.test.ts`、`packages/engine/src/__tests__/ai-position-follow.test.ts`、`packages/arena/src/__tests__/arena-e2e.test.ts`、`README.md`

## 2026-09-25 19:22

### 布局基线改指「实测与当前布局相同的最早提交」

**问题**：基线的 `commit` 字段指向 08-25 23:52 一个提交，而它不在 main 上——出处成了无法验证的引用：既指不到现存提交，也无法据此 checkout 出当时的布局。

**修复**：字段改指**实测与当前布局相同的最早提交**，即 08-23 20:37 那次「首局自动抢庄」（其新增的 `autoGrabDealer.ts` 改变了发牌阶段的渲染）。判定方式是对候选提交逐个起 dev server 跑 `layout-regression`，而不是比对组件文件——两者结论不同：08-23 15:51 与 08-23 20:39 的组件文件逐字节相同，但 `dealing` 阶段的 `.trick-pos-bottom` 相差 13px，真正移动它的是 store 改动；再往前的候选（截至 08-17）实测全部不一致。

**无新增测试**。

- **影响文件**：`packages/client/scripts/layout-baseline.json`

## 2026-09-19 09:16

### `Suit` / `SpecialSuit` 由字符串枚举改为 `as const` 对象 + 同名联合类型

**问题**：字符串枚举的值就是 `'S'`，但类型是**名义的**——`'S'` 赋给 `CardSuit` 报 TS2345，编译器没有任何开关能放宽（`strict` 无关）。本条 08:26 修的 13 处只是这个摩擦的第 N 次。更糟的是它派生出的应对方式：`createCard(s as any, r as any, i)` 这类 helper 为消音把**整条链路的类型检查一起关掉**——`r as any` 掩盖的不只是花色，还有 rank 传错这类真错误（`Rank` 是数值枚举，本来就接受裸数字，这个 cast 从写下那天起就是多余的）。

**修复**：`types.ts` 的两个字符串枚举换成 `as const` 对象 + 同名联合类型（值与类型分属两个命名空间，可以同名，无需改名）。运行时值不变（仍是 `'S'`/`'J'`），`Suit.Spades`、`switch` 穷尽检查、`Record<Suit, X>`、`suit as Suit` 全部照旧——`grep -rl "Suit"` 命中的 152 个文件（其中 66 个是冻结快照）**一个都没改**；反向映射（`Suit['S']`）全仓无使用，改对象不破坏任何反射用法。`Rank` 保持数值枚举，不动。

**无新增测试**。

- **影响文件**：`packages/engine/src/types.ts`

### 顺带清理：去掉枚举摩擦派生出的 221 处 `as any` 中的 186 处

类型变更把这些 cast 全部变成多余，一并去掉（`packages/*/src`，不含冻结快照）：`createCard(s as any, r as any, i)` → `createCard(s, r, i)`；helper 参数 `s: string` → `s: CardSuit`——此后调用点写 `c('S', 14, 0)` 既合法**又受检查**（花色写错立刻报错），这是本次最大的实际收益；`'S' as any` / `Suit.Spades as any` / `null as any` / `leadSuit as any` 直接去掉 cast；`[string, number]` 规格数组改 `as const`。两处**解析边界**保留窄 cast 而非消音：`nt-tracking.ts` 的 `reconstructFromKey`（key 由 `suitRankKey` 生成）与 cli/GUI 的 `possibleTrumpLabel`（key 形如 `'S-2'`）改为 `as CardSuit`。`reveal.test.ts` / `reveal-panel.test.ts` 的 helper 入参由 `CardSuit | null` 收窄为 `Suit | null`——`Reveal.suit` 本就不含 `'J'`，原先的宽类型才是那个 cast 的来源。

剩余 35 处全是结构性 cast（`{} as any` 的 pattern、`state as any`、`(window as any)`、`dealt.map(...) as any`），与枚举摩擦无关，保持原样。

**无新增测试**，引擎 772 项 + arena 67 项 + CLI 80 项 + client 201 项 = 1120 项通过（行为零变化：四包测试数与上一提交（09-19 08:55）逐项相同；`npm run typecheck` 四包 + 三个 scripts 配置仍为零错误）。

- **影响文件**：`packages/engine/src/ai/nt-tracking.ts`、`packages/engine/src/ai/throw-detector.ts`、`packages/cli/src/index.ts`、`packages/cli/src/test-run.ts`、`packages/client/src/components/game/GameTable.tsx`、`packages/client/src/components/game/export-game.ts`、`packages/client/src/components/game/playable.ts`，及 `packages/{engine,cli,client}/src/**/__tests__/` 下 32 个测试文件

## 2026-09-19 08:54

### 类型检查补齐四个包 + `packages/*/scripts/`

**问题**：`CLAUDE.md` 的提交前清单只写「在 `packages/engine` 与 `packages/client` 下各跑一次 `npx tsc --noEmit`」，`cli` 与 `arena` 从来不在检查范围内——09-17 00:06 修掉的 13 个 TS2345（`packages/cli/src/__tests__/round-result.test.ts`）在此之前**一直存在于 HEAD 上**，而 vitest 经 esbuild 转译不做类型检查，测试始终全绿。第二个缺口是脚本：四个包的 `tsconfig.json` 都只 `include: ["src"]`，`packages/*/scripts/` 不在**任何** tsconfig 范围内，`elo-calc.ts`、`layout-regression.ts`、`ui-player.ts`、`gen-bottom-tests.ts` 等全部裸奔（改 `elo-calc.ts` 时只能手工指定编译选项单跑）。实测一纳入 scripts 就多出 8 个错误。

**修复**：

- 各包 `package.json` 加 `typecheck`：engine / arena / client 跑「`tsc --noEmit` + `tsc --noEmit -p tsconfig.scripts.json`」，cli 只有前者。根 `package.json` 加 `typecheck`，按 engine → arena → cli → client 顺序串跑（与 `test:all` 同风格，任一失败即停止）。
- 新增 `packages/{engine,arena,client}/tsconfig.scripts.json`（继承 `tsconfig.base.json`，`include: ["scripts"]`，`noEmit`；client 另加 `jsx`）。`arena`/`cli` 的 devDependencies 补 `typescript`（原先只靠 workspace 提升可用）。
- 清掉纳入检查后暴露的 7 个错误：`client/scripts/lib/driver.ts` 的 `UiSnapshot.store.gameState` 由 `any` 改为 `GameState | null`（**根因**——`any` 让 `ui-player.ts` 里 `gs.players[0].hand` 等 6 处的回调参数失去上下文类型，报 4 个 TS7006 与 2 个 `unknown[]` → `Card[]`；改完后只剩 1 个真实告警：`maybeUseDebugMenu` 未判空，补 `if (!gs) return`）。
- 顺手去掉三处多余的 `as any`：`driver.ts`/`ui-player.ts` 里 `(window as any)` 仍保留（页面注入全局，必要），但 `nt-replay-trace.ts` 的 `suitLabel(c.suit as any)`（`Card` 的 `suit` 本就有类型）、`layout-regression.ts` 的 `createCard(m[1] as any, ...)`（改为 `as CardSuit`，从「关掉检查」退到「最小必要的 cast」）。
- `CLAUDE.md`：提交前那条改为指向根目录 `npm run typecheck`；新增「类型检查」一节，写明四个包的范围、`scripts/` 的缺口与各自的 `tsconfig.scripts.json`、字符串枚举的字面量限制（含 `Rank` 数值枚举的反例）以及「不要用 `as any` 消音」。

**无新增测试**，引擎 772 项 + arena 67 项 + CLI 80 项 + client 201 项 = 1120 项通过（`npm run typecheck` 四包 + 三个 scripts 配置均为零错误）。

- **影响文件**：`package.json`、`packages/engine/package.json`、`packages/arena/package.json`、`packages/cli/package.json`、`packages/client/package.json`、`packages/engine/tsconfig.scripts.json`、`packages/arena/tsconfig.scripts.json`、`packages/client/tsconfig.scripts.json`、`packages/client/scripts/lib/driver.ts`、`packages/client/scripts/ui-player.ts`、`packages/client/scripts/layout-regression.ts`、`CLAUDE.md`

## 2026-09-19 08:26

### 修复 Trick.plays 索引错位：大王判断把别人的牌记到自己头上

**问题**：`Trick.plays` 是「从领出者起算、按出牌顺序」存放的四元组（`game/index.ts` 逐手 `[...trickPlays, play]` 追加），`plays[k]` 属于玩家 `(leadPlayerIndex + k) % 4`——`determineWinner`、`computeBestSoFar`、GUI 导出都按这个约定读，只有 `ai/nt-tracking.ts` 显式写出换算。但 `ai/helpers.ts` 的 `sideHasBigJoker` 把下标直接当座位号用：读 `plays[pi]` 再拿 `ourTeam.has(pi)` 判断，**只要那一墩不是自己领出，读到的就是别人的牌**，「我方是否已见大王」因此可能失真（有主局的加分/避分判断依赖它）。

**修复**：引擎新增 `playOf(trick, playerIndex)`（`model.ts`，按 `(playerIndex - leadPlayerIndex + 4) % 4` 换算槽位），`sideHasBigJoker` 改走它，改用 `playOf(trick, pi).cards` 后团队判断自然落在正确的座位上。

实测：本提交点上竞技场自对弈指纹（203 / A 当庄 8 次）与客户端种子局（attackerPoints 140、17 墩）均不变。

**无新增测试**，引擎 772 项 + arena 67 项 + CLI 80 项 + client 201 项 = 1120 项通过。

- **影响文件**：`packages/engine/src/model.ts`、`packages/engine/src/ai/helpers.ts`

## 2026-09-17 00:06

### 修复 cli/round-result.test.ts 的 Suit 枚举类型错误

**问题**：`Suit` 是 TS 枚举（`enum Suit { Spades = 'S', ... }`），字符串字面量 `'S'` 与枚举成员值相同但类型不兼容，严格模式下不可赋给 `CardSuit`。该测试的辅助函数 `c(s: CardSuit, ...)` 类型标注本身没错，是 13 处调用方传了裸字面量 `c('S', ...)`，`packages/cli` 的 `tsc --noEmit` 报 TS2345 × 13（vitest 经 esbuild 转译不做类型检查，所以测试一直照常通过）。

**修复**：13 处 `c('S', ...)` 改为 `c(Suit.Spades, ...)`——文件本就 `import { Suit }` 并在 `cfg5`/`cfg1` 里用 `Suit.Spades`，属就地统一；运行时值不变（枚举成员即 `'S'`）。`createCard(s, r as any, i)` 的 `r as any` 保留：`Rank` 同样是枚举，测试刻意传裸数字，与 `ai-bottom-strategy.test.ts` 的同类辅助函数写法一致，不属本次错误。

**无新增测试**，引擎 772 项 + arena 67 项 + CLI 80 项 + client 201 项 = 1120 项通过（`packages/cli` 的 `tsc --noEmit` 由 13 错误转为 0）。

- **影响文件**：`packages/cli/src/__tests__/round-result.test.ts`

## 2026-09-16 23:14

### Elo 表按扣底口径一分为二；归档移除 ai-0719、删除 ai-0801 代码

**问题**：扣底口径修复（本日 19:33 那一条）改变了每个 AI 庄家的决策，README 的单张 Elo 表因此混了两套不可比的刻度——表里既有修复前测的分数，也（在此前）写着待重测的当前 `ai`，没有区分。另外 `ai-0801` 已于 2026-08-15 归档（移出竞技场注册），但代码一直留在 `packages/engine/src/ai-0801/`；`ai-0719` 在 33 张口径下还会越界扣出 21 张（见同日修复条目），已无对比价值。

**修复**：

- README 的 Elo 表拆成两套刻度：**现行刻度**（修复后实测，取整，锚点 `ai-0802` = 1082.7）与**旧刻度**（带扣底 bug 时测得，保留一位小数，锚点 1000），后者在表前注明不可比，并说明其中名为 `ai-0802` 的一行实为 `ai-0802-flawed`（同一份代码 + 修复前口径）。
- `elo-calc.ts`：锚点分数收成单一常量 `ANCHOR_ELO`（`GIVEN` 由它派生），替掉散在 5 处的字面量 1000。
- 归档 `ai-0719`：删除整目录（7 个文件）、引擎 `index.ts` 导出、竞技场适配器与 `strategyByName` 条目、`historical-strategies.test.ts` 的合法性用例；README 的 Elo 分数保留展示并移入归档列表。
- 一并删除 `ai-0801` 的残留目录（11 个文件）与引擎导出。
- 用于重测锚点的对照策略 `ai-0802-flawed`（ai-0802 代码 + 修复前扣底入口）在完成测量后删除，未进入提交。

**删除 1 项测试**（historical-strategies.test.ts：1 项）＝ 引擎 772 项 + arena 67 项 + CLI 80 项 + client 201 项 = 1120 项通过。

- **影响文件**：`README.md`、`packages/arena/scripts/elo-calc.ts`、`packages/arena/src/strategies.ts`、`packages/arena/src/__tests__/historical-strategies.test.ts`、`packages/engine/src/index.ts`、`packages/engine/src/ai-0719/`（删）、`packages/engine/src/ai-0801/`（删）

## 2026-09-16 19:33

### AI 庄家扣底改为按 33 张（拿进底牌后）决策

**问题**：规则是庄家先把 8 张底牌拿进手里（共 33 张），再从 33 张里扣 8 张入底；但四处 AI 调用点（arena `match.ts`、CLI `index.ts` / `test-run.ts`、GUI `gameStore.ts`）只把**发到的 25 张**交给策略，扣掉的 8 张必然来自自己发到的牌，之后再并入旧底牌——结构上等价于「先扣后拿」。25 张口径的可行集是 33 张的**真子集**（旧底牌 8 张必被强制留在手里），且决策时看不到底牌信息。策略自身（`bottom-strategy.ts`、`STRATEGY.md`）、引擎测试与人类/提示路径全都是 33 张口径，只有 AI 调用点喂错；两处注释（`gameStore.ts` 的 `(CLI semantics)` 与 `getBottomHint` 的「与 AI 庄家同口径」）把错的口径描述成了设计决定，人类路径又是另一段正确代码，所以长期未被发现。

**修复**：四处调用点统一改为「先并入 `bottomCards` 得到 33 张 → 扣 8 张 → 剩余 25 张」，防御性回退（`discard.length !== 8`）同样在 33 张上做；`match.ts` 的 `killSuitCount` 的 preHand 口径随之取 33 张（扣绝从庄家实际看到的牌算起）。`aiChooseBottomCards`（引擎对外入口）新增 33 张硬断言，喂错张数立刻抛错而不是静默降级；选牌算法本身（`aiChooseBottomCardsDetailed`）不断言，形状级单元测试仍可直接调用。

实测差异（seed 42，发牌序号 0–399，P0 当庄、无主、级牌 4）：两口径扣出的 8 张不同 395/400；33 张口径有 375/400 会把原底牌又埋回去（25 张口径结构上恒为 0）；「跨底牌对子」（一张发到手里、一张在底牌）共 772 个，25 张口径拆掉 315 个、33 张口径只拆 60 个；扣进底里的分数合计 330 vs 405（均值 0.82 vs 1.01，差异小）。

**连带发现（未修，已标注）**：`ai-0719` 的扣绝分支没有「整门 ≤8 张」前提，整门 >8 张时 `remaining.slice(0, 8 - n)` 是负数切片，实测返回 21 张 → arena 回退计 1 次 errors。该 bug 在 25 张口径下也已存在（seed 42 前 16 对触发 2 局），33 张口径下扩大到 9 局；快照冻结不修，其 Elo 分数最不可信。所有历史基线的强度一并变化，README 的 Elo 表已加失效标注（按既定决策只标注、不重测）。

**新增 4 项测试**（ai-bottom-strategy.test.ts：2 项、bottom-exchange-input.test.ts：2 项），**修改 3 项测试**（arena-e2e.test.ts：自对弈指纹 234 → 203、historical-strategies.test.ts：ai-0719 越界改为已知值、gameStore.test.ts：attackerPoints 135 → 140）＝ 引擎 772 项 + arena 68 项 + CLI 80 项 + client 201 项 = 1121 项通过。

- **影响文件**：`packages/arena/src/match.ts`、`packages/cli/src/index.ts`、`packages/cli/src/test-run.ts`、`packages/client/src/store/gameStore.ts`、`packages/engine/src/ai/bottom-strategy.ts`、`packages/engine/src/ai/index.ts`、`packages/engine/src/ai/STRATEGY.md`、`packages/engine/src/__tests__/ai-bottom-strategy.test.ts`、`packages/arena/src/__tests__/bottom-exchange-input.test.ts`（新）、`packages/arena/src/__tests__/arena-e2e.test.ts`、`packages/arena/src/__tests__/historical-strategies.test.ts`、`packages/client/src/__tests__/gameStore.test.ts`、`README.md`

## 2026-09-14 20:16

### 修复 AI 上下文把底牌发给四个座位（闲家可见底牌）

**问题**：`buildAIContext` 把 `state.bottomCards` 无差别写进四个座位的 `AIContext`（`context.ts:100`）。底牌是庄家自己扣的、只有庄家见过——闲家（含庄家的对家）拿到它即等于偷看底牌。此前只有 `nt-tracking`（`initTracking` 的 `isDeclarer` 分支）在消费端兜底，上下文本身一直带着泄漏值，任何新消费者都可能误用。

**修复**：把不变量放在唯一的取信入口——`buildAIContext` 只在 `isDeclarer` 时填底牌，其余座位（含庄家对家 P+2）为 `null`；`AIContext.bottomCards` 类型改为 `readonly Card[] | null`，把「谁看得到底牌」编码进类型；`computeNTTrumpState` 也只在庄家时收到底牌（闲家传空数组）。

**新增 5 项测试**（ai-context.test.ts：5 项），引擎 770 项 + arena 66 项 + CLI 80 项 + client 201 项 = 1117 项通过。

- **影响文件**：`packages/engine/src/ai/context.ts`、`packages/engine/src/ai/types.ts`、`packages/engine/src/__tests__/ai-context.test.ts`（新）

## 2026-09-14 19:52

### 闲家 40-75 分一档的术语由「保级」更正为「保庄」

**问题**：闲家 40-75 分一档在代码里被叫作「保级」，而该档的实际规则与行为是庄家**保住庄位并升 1 级**（`computeLevelChange(40..75)` = `defenderChange: 1`）——CLI 的实时比分（`闲家40+分，庄家保级`）与局末结算（`庄家保级（升1级）`）、client 结算面板（`庄家保级 +1 级`）都出现了「保级（升1级）」这种自相矛盾的写法（保级＝等级不变）。

**修复**：把该档统一改称「保庄」（与「大光/小光/上台」并列），行为不变——只改文案、注释与测试用例名。

- `packages/cli/src/index.ts`：实时比分改 `闲家40+分，庄家保庄（升1级）`；局末 label `保级` → `保庄`（输出变为 `庄家保庄（升1级）`）。
- `packages/client/src/components/game/GameTable.tsx`：结算面板 `庄家保级 +1 级` → `庄家保庄 +1 级`（字数不变，布局基线不受影响）。
- `packages/engine/src/scoring/index.ts`：模块头与等级档位注释改「保庄」。
- 测试用例名/注释同步更名（`保级` → `保庄`），断言未改。历史 Changelog 条目保留原写法，不回改。

**无新增测试**，引擎 765 项 + arena 66 项 + CLI 80 项 + client 201 项 = 1112 项通过。

- **影响文件**：`packages/cli/src/index.ts`、`packages/client/src/components/game/GameTable.tsx`、`packages/engine/src/scoring/index.ts`、`packages/engine/src/__tests__/scoring.test.ts`、`packages/engine/src/__tests__/round-outcome.test.ts`、`packages/engine/src/__tests__/advance-level.test.ts`、`packages/engine/src/__tests__/throw-penalty.test.ts`、`packages/cli/src/__tests__/round-result.test.ts`、`packages/arena/src/__tests__/advance-level.test.ts`、`packages/arena/src/__tests__/arena-e2e.test.ts`、`packages/arena/src/__tests__/stats.test.ts`

## 2026-09-14 19:38

### 客户端首局预定庄家由随机改为固定 P0

**问题**：client 的 `startGame` 随机挑首局预定庄家（种子局 `Math.floor(mulberry32(seed)() * 4)`、普通局 `Math.floor(Math.random() * 4)`），与 CLI（`gameLoop(0, ...)` 固定 P0）和 arena（`match.ts` 从 0 起）不一致。该值在亮主前就有作用——无人亮主时是兜底庄家，且 AI 亮主决策读 `ctx.isDeclarer`——随机值让同一副牌（`?seed=N`）之外的普通对局在亮主前不可复现。

**修复**：`startGame` 固定 `declarerIdx = 0`（`mulberry32` 导入随之移除）。作用域仅限首局亮主前：亮主者仍顶庄（`finalizeReveal(gs, roundNumber === 0)`），第二局起由 `startNewRound` 按上一局结果轮转庄家，不受此默认值影响。

**无新增测试**，引擎 765 项 + arena 66 项 + CLI 80 项 + client 201 项 = 1112 项通过。

- **影响文件**：`packages/client/src/store/gameStore.ts`

## 2026-09-13 10:40

### 新增扣底随机场景生成脚本：按细分场景枚举代表牌局

**问题**：扣底策略的分支组合众多（有主/NT × 主牌档位 × 扣绝门数与总分 × 填充桶），手写用例难以覆盖真实发牌下的场景分布，也看不出哪些细分场景从未被测试触及。

**修复**：新增 `packages/engine/scripts/gen-bottom-tests.ts`（开发脚本，`npx tsx` 运行，不进 tsc/vitest）——`seededShuffle` 发牌后取四家各 33 张庄家手牌，对 65 种主牌配置（级 2..14 × {♠♥♣♦, 无主}）逐一跑 `aiChooseBottomCardsDetailed`；每个 (种子, 庄家, 配置) 归入「细分场景」键（模式 × 主牌档 × 扣绝门数与总分 × 填充最深桶），同键去重取代表，输出代表牌局（亮主、分行手牌、控制张/逐门分数、扣底与扣后手牌）与分组统计，供人工审核后转写为 golden 断言。`--blocks` 输出候选清单，`--limit` 限流。

**无新增测试**，引擎 765 项 + arena 66 项 + CLI 80 项 + client 201 项 = 1112 项通过。

- **影响文件**：`packages/engine/scripts/gen-bottom-tests.ts`

## 2026-09-09 00:12

### 提取 ai-0816 基线（08-16 23:30，扣底策略重构前）

**问题**：扣底策略重构（09-07 00:45）后，重构前的 `ai/` 没有可对比的竞技场基线；README 中 1055 Elo 的测量对象（2026-08-17 实测，seed 43/44）正是 `ai/` 在 08-16 23:30 时的版本，尚未冻结为基线。

**修复**：`git archive` 提取 08-16 23:30 的 `ai/` 为 `packages/engine/src/ai-0816/`（14 文件），引擎注册 `ai0816` 命名空间、竞技场注册 `ai0816Strategy`（pair 16/17 合法性测试：无中止、无验牌回退）；README：Elo 表新增 `ai-0816` 行 = 1055（原 `ai` 行分数归此——08-17 实测时 ai/ 最后一次改动即 08-16 23:30），当前 `ai` 行标「待重测」，历史基线列表与 `--strategy-a/b` 可选列表两处同步（中英）。

**新增 1 项测试**（historical-strategies.test.ts：1 项）。

- **影响文件**：`packages/engine/src/ai-0816/`（新目录，14 文件）、`packages/engine/src/index.ts`、`packages/arena/src/strategies.ts`、`packages/arena/src/__tests__/historical-strategies.test.ts`、`README.md`

### 修复竞技场 --strategy-b 默认值指向已归档策略导致的崩溃

**问题**：`--strategy-b` 默认值仍为 `ai-0801`（2026-08-15 归档移除 ai-0801 时漏改），无参数运行 `npm run arena` 直接抛「未知策略: ai-0801」；README 记载的默认值是 `ai-0809`，代码与文档不一致。

**修复**：`run.ts` 默认值改为最新基线 `ai-0816`，usage 文本同步；README 默认值与示例命令（中英）同步。

**无新增测试**，引擎 765 项 + arena 66 项 + CLI 80 项 + client 201 项 = 1112 项通过。

- **影响文件**：`packages/arena/src/run.ts`、`README.md`

## 2026-09-07 00:45

### 扣底策略重构：控制张 tier 体系、留控扣绝、分档多门扣绝与双模式填充梯

**问题**：原扣底逻辑朴素——保留可甩组合后整门 ≤8 张无分/少分即扣绝一门，否则均匀扣分（分牌优先入底）；无"控制张/大牌价值"评估、主牌分上限只有两档（无 0 分档）、扣底分上限不约束多门累计、无主模式只认 ≤6 张无分门、主牌在有主模式下永不进底。庄家常把 A/拖拉机结构与分牌一起埋进底牌，牌型利用与保底意识不足。

**修复**：按规格重构扣底策略。

- **控制张（每门副牌）**：tier 1 = 顶张（一般为 A；A 为等级时 K，含单/对）+ 任意 ≥2 连对拖拉机（不必含顶张）+ worst-case 可甩牌（其余同门牌集中一家仍管不住者，与 `findThrowableOffSuitCombos` 同源，抽成 per-suit 导出）；tier 2 = tier 1 有 ≥2 对时其余所有对牌、恰 1 对时仅 rank ≥10 的对牌、0 对时无。
- **扣绝（留控制张）**：只扣该门 tier 1+tier 2 之外的非控制部分（≤8 张），控制张留手守门；每轮先看 0 分门、无则 5 分门、仍无才 10 分门（10 分门需主牌 ≥10），多门累计不超主牌档位上限（主 ≤8→0 分、9→≤5、≥10→≤10）；并列按 待扣张数少 → 待扣对子少 → 控制张少 → SHCD。
- **无主模式**：主牌永不进底；长花色（总 ≥9 且 控制 ≥6）只有一门（按 总+控制 → 总张数 → tier1 张数 → 总对数 → SHCD 取最大者，其余候选按普通花色）；总 ≤8 的门或总 ≥9 且 控制 <6 的弱长门可扣绝。
- **填充梯**：有主 ⑤（副非分单/对 → 分单 → 分对不拆 → 主 A 以下非分单 → 分对拆 → tier1 → 其他主牌）、无主 ⑧（非长杂牌 → 长花色杂牌 → tier2 → 分单/分对 → tier1），桶内从小到大、同张数 SHCD，精确凑 8 张（含最后拆对兜底）——主牌低张只在副牌垃圾耗尽后入底。
- **限额约束"跳桶进分单"的奇数槽**：0 分对整对放不下剩余空槽、梯子正要落到分单桶时（有主桶 3 / 无主桶 7），主牌档位加分限额（主 ≤8→0 分、9→5、≥10→10；无主 ≥3→5、<3→0，扣绝分计入累计）生效——取分单后累计仍 ≤ 限额才取；超限或已用尽则改拆最弱 0 分对（非控制对先于控制对）补槽，不再为凑满 8 张把 5/10/K 分单埋进底牌（修正前 ⑤/⑧ 字面执行是宁下分单也不拆 0 分对）。桶 4 及之后各级与其余路径不受限额约束。
- **桶 2（副牌非分对）内排序**：已排除 tier 1 后，**非 tier 2 控制张的对先于 tier 2 对**；同级内该门**总对数**（整门在手对数）少的花色优先填，总对数相同按对本身从小到大，再并列按 SHCD → id。无主只套用桶 2（非长非分非控制对），桶 4/5/6 不套用。
- **扣底理由格式**：改为两段式 `扣绝x花色（共x分）；填充N张（共x分）`——扣绝与填充按**最终结果整体归类**：一门副牌的非控制部分全部入底即计为扣绝（无论经扣绝门选中、还是填充恰好凑空整门，如 ♠ 的 K/9/4 由桶 1+桶 3 清空、♦ 的 10/K 由桶 3 清空），多门花色符号与分数合并展示（`扣绝♠♥♦花色（共15分）`）；空段写"无扣绝 / 无填充"；无主前缀 "NT: "。
- **常主与主分永不进底（有主）**：王、级牌与带分主牌（主花色 5/10/K 及分级牌）从填充池剔除——两类并集最多 18 张，33 张手牌恒有 ≥8 张其它牌可扣，无需动用（主牌 A 与非分主牌对子仍可扣，居梯尾）。
- **拆对兜底桶（有主 6 / 无主 4）**：整对放不下剩余空槽时由拆对桶补足——有主桶 6 与桶 2 成员相同（tier 2 对排桶内后段），只在无分单/主牌小单可填的奇数槽拆最弱 0 分副牌对半张；保留对子优先于拆对、0 分对拆对先于分对拆对。无主桶 4 拆非长非分非控制对，拆对先于限额内的分单牌（无主时 0 分对拆对优先于放分进底）。
- **桶 1 留保护牌（有主/NT）**：副牌非分单候选多于待填槽位、某门"脆弱"（不在扣绝门、无控制张、只剩单牌且带分，如 {10,2}）时，各留一张最小非分单保护牌，不再把该门抽成只剩分牌；取舍按 留手脆弱门总分少 → 受害门少 → 保留门 分多 → SHCD。仅候选确实多余、不保护就会抽光某门全部非分单张时才改选，其余照旧从小到大、各花色一视同仁。

竞技场 A==A 冒烟（seed 42）胜时对方平均等级 223→205→209→214→236→234（扣底重构 → 奇数槽限额 → 桶2 对排序 → 拆对桶 6/4 → 桶1 留保护牌）、client seed=42 全 AI 种子局闲家得分 145→135（扣底行为变化的既有基线位移；理由格式改动不影响弃牌行为）。

**新增 29 项、重写 9 项、修改 2 项测试**（bottom-controls.test.ts：新增 10 项；ai-bottom-strategy.test.ts：重写 9 项、新增 19 项；arena-e2e.test.ts：修改 1 项；gameStore.test.ts：修改 1 项）。

- **影响文件**：`packages/engine/src/ai/bottom-strategy.ts`、`packages/engine/src/ai/bottom-controls.ts`、`packages/engine/src/ai/throw-detector.ts`、`packages/engine/src/ai/STRATEGY.md`、`packages/engine/src/__tests__/bottom-controls.test.ts`、`packages/engine/src/__tests__/ai-bottom-strategy.test.ts`、`packages/arena/src/__tests__/arena-e2e.test.ts`、`packages/client/src/__tests__/gameStore.test.ts`

### 填充分单牌：整门只剩单张 5/10/K 时优先扣入底牌（扣掉即整门扣绝）

**问题**：扣底填充落到副牌分单牌（有主桶 3 / 无主桶 7）时，桶内按 rank 升序 → SHCD 平铺选取，不关心该门其余牌是否已全部入底。某门非分垃圾被桶 1 抽空、只剩单张分牌（如方块只剩 {K}）时，AI 仍按 SHCD 先扣别门的 K——把单张死分牌留在手里（跟牌必垫分或白耗主牌），也错过顺手扣绝一门的机会。

**修复**：分单桶内排序改为价值档 + 清门优先——按价值档 5 → 10/K 依次取（K 与 10 同级、同级先 10 后 K）；同档内**"扣掉即整门扣绝"的单张优先**：该门其余牌（非分单牌等）已全部入底、手中只剩这一张分牌时先扣它，把整门清空、不留单张死分牌。有主桶 3 与无主桶 7 同规则（实现 `pointSingleSort`，经 LadderGroup.singleSort 挂入梯子，分组时刻以当时池与已取集合判定"只剩这一张"）；并列仍按 SHCD → id。

**新增 5 项测试**（ai-bottom-strategy.test.ts：5 项，其中 4 项在旧排序下失败、1 项锁定并列规则），引擎 765 项 + arena 65 项 + CLI 80 项 + client 201 项 = 1111 项通过。

- **影响文件**：`packages/engine/src/ai/bottom-strategy.ts`、`packages/engine/src/ai/STRATEGY.md`、`packages/engine/src/__tests__/ai-bottom-strategy.test.ts`

## 2026-08-30 21:42

### 第三家垫主牌避分：盖不过时按第二家第 5 条优先级选牌，不垫分主牌

**问题**：主牌对子领出、第二家大、第三家盖不过时，垫牌按有效大小纯升序取最小（`matchTrumpPattern` 对子分支只对第二家做避分排序），分主牌（♠10 等）会被直接垫进必输的墩里送分。用户牌局实测：第 4 局第 6 墩 AI-4 垫 ♠6♠10，闲家得分 15→30（本局 K=10 分制，♠10=10 分）；若垫 ♠6♠Q 只丢 5 分（玩家1 的 ♠5），闲家 15→20——10 分差距逼近 40 台阶（小光 +2 级 vs 保级 +1 级的分界）。且代码标注 intent='avoid'（避分）与实际选牌矛盾。

**修复**：`trumpDumpKey` 重写为规格第二家第 5 条的主牌完整优先级（非分单 < 分单（级牌归保底类）< 非分对成员 < 分对成员 < A/级牌/王保底，新增对成员识别避免拆对）；第三家"盖不过前两家"的主牌单张分支由 `discardSort(false)` 改走同一优先级（原实现会把 ♠A/级牌排在分单之前垫出）；主牌对子分支的垫牌排序扩展到第三家（第二家大不能盖时避分，与拖拉机分支一致）与第四家（盖不过时避分，规格 2.3 第 2 条）；对子分支墩内有分但盖不过时恢复 pairKillSort 升序出最小对（原实现会垫最大对，违反"不能盖出最小"）。

修复后用户场景实测：AI-4 垫 ♠6♠Q（0 分），保留 ♠10♠K♠A♥2JOKER。竞技场 A==A 冒烟（seed 42）胜时对方平均等级 221→223（策略变更导致的既有基线位移，与注释历史模式一致）。

**新增 4 项、修改 1 项测试**（ai-follow.test.ts：新增 4 项；arena-e2e.test.ts：修改 1 项），引擎 731 项 + arena 65 项 + CLI 80 项 + client 201 项 = 1077 项通过。

- **影响文件**：`packages/engine/src/ai/follow-trump.ts`、`packages/engine/src/__tests__/ai-follow.test.ts`、`packages/arena/src/__tests__/arena-e2e.test.ts`

## 2026-08-23 21:27

### 座位卡 🚩 旗标显示本局庄家（首局定庄后出现，非首局常显）

**问题**：桌面上看不出谁是本局庄家——等级框只高亮庄家**队伍**，具体是哪个人要靠记忆或点开信息。

**修复**：playable.ts 新增 `declarerFlagSeat` 显示规则；PlayerSeat 座位卡左上角加绝对定位 🚩 旗标（不占布局，座位卡尺寸不变）；本地玩家无座位卡，旗标挂消息条容器左侧。显示规则：首局发牌/亮主阶段不显示（庄家未定），finalizeReveal 定庄后（扣底起）按 `trumpDeclaration.declarerIndex` 显示亮主者；非首局按轮转 `state.declarerIndex` 开局即显示。

E2E 实测：首局发牌无旗标 → 定庄后仅庄家座位有 🚩 且同座位跨场景尺寸 ≤1px 变化；非首局开局即显示轮转庄家；本地为庄时消息条旁 local 旗标、座位无重复。

**新增 3 项测试**（playable.test.ts：3 项），引擎 727 项 + arena 65 项 + CLI 80 项 + client 201 项 = 1073 项通过。布局回归通过。

- **影响文件**：`packages/client/src/components/game/playable.ts`、`packages/client/src/components/game/PlayerSeat.tsx`、`packages/client/src/components/game/GameTable.tsx`、`packages/client/src/components/game/GameTable.css`

## 2026-08-23 20:41

### 桌面当前最大牌整组橙描边实时标记；去皇冠

**问题**：当前墩谁领先要靠玩家自己心算（尤其毙牌/反超瞬间）；赢家靠名字旁的 👑 emoji 标记，与"选中蓝描边"的视觉语言不统一；对子/拖拉机只标最大一张也无法表达"这是领先的组合"。

**修复**：playable.ts 新增 `findLeadingCardIds`（未结算墩：引擎 `computeBestSoFar` 部分墩逐家比较取暂时领先者**组合的全部牌 id**，随每张落地实时更新）与 `findWinningCardIds`（已结算墩/回看：赢家组合全部牌）。CenterArea 经 PlayedStack 给组内每张加橙描边（复用既有 `.card.highlighted` 样式），甩牌失败被退回的灰牌不参与标记；移除当前墩与回看弹层的两处 👑。描边/阴影不影响布局。

E2E 实测：两家局面 ♥A 领、♠5 毙 → 仅 ♠5 橙描边、👑 消失；♣1010 领出、♦33 跟牌 → 两张 ♣10 全部橙描边、♦33 无标记。

**新增 6 项测试**（playable.test.ts：6 项）

### 回看上墩领出以玩家名下划线标明（无灰描边）

**问题**：回看上墩需同时辨明领出方与赢家组合——若给领出方整组加灰描边，与橙描边同形式叠加区分度差（两组合重叠时尤其混乱）。

**修复**：回看弹层内领出玩家名加 `lead-underline` 类（`.review-overlay .trick-pos-player.lead-underline { text-decoration: underline }`），只在弹层生效、不影响桌面实时视图；最终代码不含任何灰描边标记。

E2E 实测（seed=9 观战）：拦截"领出≠赢家"墩打开回看 → 领出 AI-4 名字恰好 1 处下划线（computed underline）、全页 0 张灰边牌、赢家 AI-1 整组 2 张橙描边不变。

无新增测试。引擎 727 项 + arena 65 项 + CLI 80 项 + client 198 项 = 1070 项通过。布局回归通过。

- **影响文件**：`packages/client/src/components/game/playable.ts`、`packages/client/src/components/game/CenterArea.tsx`、`packages/client/src/components/game/GameTable.css`

## 2026-08-23 20:37

### 启动面板新增"首局自动抢庄（无主除外）"勾选框（默认开），随发牌逐张评估与 AI 同节奏

**问题**：首局亮主全靠手动——有级牌要自己点亮、自保要点两次、他人亮主后想反也要盯紧 3 秒倒计时；而抓到对王（能亮无主）时又恰恰最该慢思考，不该被任何自动逻辑代劳。同时决策节奏必须与 AI 一致：规则是"后亮须严格更高"，若等 100 张发完、相位切到亮主后才评估一次，AI 发牌期用半截手牌抢先占的单张坑到发完时已是平级死局——满 25 张的"更全信息"换不来任何出手（离线复现 400 局：39 局旧节奏永远无法成庄；P0 成庄率旧 10% → 逐张节奏 19%）。

**修复**：SetupPanel 新增勾选框（形式同调试模式，默认勾选，可取消，非调试模式可用）；store 增加 `autoGrabDealer` 字段经 `startGame` 传入。新纯函数 `decideAutoGrabDealer`：手牌能亮/反无主（对王）→ 一律不动；否则无人亮主即亮枚举序第一门级牌、已自亮单张且同门有成对即自保、他人已亮且有力量严格更高的花色选项即反主。GameTable 自动化 effect 的相位守卫覆盖 Dealing + Revealing、依赖数组加本地手牌张数——发牌期间每落一张牌即评估一次（首亮单张/自保成对/能压则反，与引擎 `aiTryReveal` 同节奏），进入亮主阶段后再以完整手牌终评收敛并调 `humanReveal` 执行；仅首局生效，对王（无主除外）不代劳的口径不变。倒计时机制不变：动作重置 3 秒静默，走完仍进扣底。

E2E 实测（?seed 确定性）：seed=9 AI 亮单张 ♦ 后人类自动反 ♠ 并自保成对；seed=39 对王零动作；取消勾选零动作。逐张节奏实测（speed=50）：seed=10/66 为发完才决策必丢庄局，新节奏下发牌期 P0 首个亮主并成庄（[P0:H@1→P0:H@2] / [P0:D@1]）；seed=9 回归不变（P3:♦@1 → P0:♠@2 反主成庄）。布局回归：dealing 基线场景手牌含 ♠2，发牌期提前亮主使 `pos-bottom` 标签出现亮主徽记（宽 24→50px，居中对称展开），确认为新行为的预期呈现后重新 `--snapshot` 更新基线，其余 39 个组件 ≤1px。

**新增 11 项测试**（autoGrabDealer.test.ts：11 项），引擎 727 项 + arena 65 项 + CLI 80 项 + client 192 项 = 1064 项通过。

- **影响文件**：`packages/client/src/store/autoGrabDealer.ts`（新增）、`packages/client/src/store/gameStore.ts`、`packages/client/src/components/game/SetupPanel.tsx`、`packages/client/src/App.tsx`、`packages/client/src/components/game/GameTable.tsx`、`packages/client/scripts/layout-baseline.json`

## 2026-08-23 16:50

### 修复：亮主定庄后顶层 declarerIndex 未同步，AI 庄家身份判定失效

**问题**（用户实战牌局：AI-3 庄家第 2 墩领出 ♠2♠2♦2♦2 主拖拉机，违反"手牌 ≥20 不出 A 以上主拖拉机"）：第 1 局默认庄家随机产生（gameStore `Math.random()*4`），实际亮主者成为庄家后，`finalizeReveal` 只把实际庄家写进 `trumpDeclaration`，顶层 `state.declarerIndex` 停留在随机默认值。而 `buildAIContext` 的 `isDeclarer/isDeclarerPartner` 只读顶层字段——亮主者与默认庄家不同且默认庄家≠对家位（差 2）时，真庄家的两个身份标志**全为 false**，所有庄家/对家策略限制被整体跳过。

**修复**：`finalizeReveal` 把 `r.declarerIndex` 同步写入顶层 `state.declarerIndex`。无人亮主自动叫、后续局默认庄家即真庄家两种场景同步值与原值相同，无副作用。
实测复现链：构造该局面调 `aiLeadPlay` → 返回 ♠2♠2♦2♦2「出主拖拉机(2对)」，与用户牌局完全一致；修复后同局面经 finalizeReveal 流程 isDeclarer=true，限制生效改出 ♥ 对。顶层=0 的过期值则误挂"对家"身份走"永不出主拖拉机"分支——同样错误但表现不同。

**新增 4 项测试，修改 1 项测试**（revealing.test.ts：4 项；arena-e2e.test.ts：镜像冒烟锚点 210→221），引擎 727 项 + arena 65 项 + CLI 80 项 + client 181 项 = 1053 项通过。

- **影响文件**：`packages/engine/src/game/index.ts`

## 2026-08-23 15:56

### 最后一墩末家出牌后停顿再结算底牌

**问题**：末墩第 4 张牌打出的瞬间 RoundEnd 状态即被应用——底牌揭示与结果面板立刻弹出，整墩牌还没看清就被结算界面盖住；而前几家 AI 出牌之间都有 ~800ms 节奏，唯独最后一墩没有停顿。

**修复**：`submitPlay` 与 `runAiTurns`（AI 正常/fallback 两分支）在结果为 RoundEnd 时不再立即应用终态——先以 Playing 相位应用中间态让出牌落桌（settledTrick 四张 + 👑 展示、底牌/结果面板不出现），停顿 tick(800)（与前几家 AI 出牌间隔一致）后再应用真正终态（底牌揭示 + 结果面板 + 本局结束文案），4 秒后照旧开新局。debug 的 aiReasons 附在中间态上，延迟应用时并入终态避免丢失。

E2E 实测（人类/AI 两路径）：停顿期仍 Playing、无面板、四张已落桌且手牌已空；~800ms 后 RoundEnd 面板与文案出现；aiReasons 保留。

无新增测试。

- **影响文件**：`packages/client/src/store/gameStore.ts`

## 2026-08-23 15:50

### 领出只剩一张：自动选上并锁定，不自动打出

**问题**：领出阶段手牌只剩最后一张时，玩家还得手点这张唯一的牌再点出牌——与跟牌"唯一可出自动锁定"的体验不一致；但剩一对时仍需玩家自行决定拆单张还是成对领出，不应代劳。

**修复**：GameTable 新增 effect——轮到自己**领出**（trickPlays 为空）且手牌恰剩 1 张 → 自动选中并锁定（不可放下），出牌仍由玩家手动确认，不自动提交；剩一对（hand.length ≠ 1）不触发。与末墩自动打分支互斥（该分支仅跟牌 trickPlays 非空时生效）。

E2E 实测：末张领出自动选中+锁定、不自动打出；剩一对不代选；多张领出不代选。

无新增测试。

- **影响文件**：`packages/client/src/components/game/GameTable.tsx`

## 2026-08-23 15:35

### 跟单张强制拆对：可选恰为一对时自动选左张锁定，另一张灰显

**问题**：缺门后整手恰剩一对（如仅剩主对毙单、副对垫单）时，引擎对缺门玩家无必出约束——两张同 rank 牌都亮色可选，玩家还得手点一张拆对；而出哪张对结果毫无区别（引擎对两张副本对称处理）。

**修复**：playable.ts 新增 `detectForcedPairSplit`——跟**单张**领出且可选域（`computePlayableIds`，全可点 null 时回退整手）恰为两张同花色同点数的非王牌 → 返回显示序左边一张（sortHand 稳定序）。GameTable 接线：自动选中左张并锁定（不可放下），可选域收窄为该张使另一张灰显不可点；`computeSelectionMode` 新增 `playableOverride` 参数跳过引擎推导，选择模式与收窄后的可选域同源。
非缺门场景（同门仅剩一对跟单张）引擎 Rule 1.5 已归一化为必出左张、另一张 disabled，由既有必出锁定接管，检测函数在该场景返回 null 不重复触发；大小王两张不等价，不代选。引擎实测：同门一对 99 跟单张 → `locked=['H-9-1']`、`disabled=['H-9-2']`。

**新增 10 项测试**（playable.test.ts：10 项），引擎 723 项 + arena 65 项 + CLI 80 项 + client 181 项 = 1049 项通过。

- **影响文件**：`packages/client/src/components/game/playable.ts`、`packages/client/src/components/game/GameTable.tsx`

## 2026-08-23 10:41

### 悬停可选牌时同组伙伴一齐上浮（组粒度联动）

**问题**：分组选择实现后，悬停仍只有单卡 CSS `:hover` 上浮——对/拖拉机领出时悬停一张，同组的另一张（或整台）毫无反馈，与"点一张选一对"的组粒度语义不匹配。

**修复**：PlayerHand 记录悬停牌 id，交互生效（轮到自己 + 分组模式）时经 `selectionMode.groups` 取所在整组，伙伴 wrapper 加 `group-lift` 类；CSS 与 `.card:hover` 同幅度上浮（-4px + 阴影），`:not(:hover)` 排除悬停牌自身、`:not(.selected)` 保证已选中的 -12px 不被压低。free 模式、灰色牌、非自己回合、AI 手牌不生效。悬停清理挪到 handleMouseMove 真正超过拖拽阈值（4px）的时刻——普通点击不再让伙伴牌先降后升（-4px → -12px 平滑过渡），真拖拽仍然清；handleMouseUp 按光标下的可选牌恢复悬停，取消选择后悬停不失联。

E2E 实测：悬停 ♥3 一张 → 整对上浮；移到 ♠2 → 组切换；移到灰牌 → 无联动。

无新增测试。

- **影响文件**：`packages/client/src/components/game/PlayerHand.tsx`、`packages/client/src/components/game/GameTable.css`

## 2026-08-23 09:40

### 桌面出牌按力度归组显示：两对甩牌不再拆开（纯展示侧排序）

**问题**：`submitPlay` 按**手牌数组原始顺序**（发牌序）过滤选中牌写入 `trickPlays`——人类手牌数组里 9955 两对交错存放时，桌布与回看面板按原样渲染成 9-5-9-5，两对被拆开，严重影响可读性。AI 出的牌由引擎按结构构造所以不踩中。

**修复**：新增 `orderTrickCardsForDisplay`（playable.ts），CenterArea 当前墩与回看面板渲染前排序（**只改显示，不改 trickPlays 存储顺序/快照线格式**）：
① 领出（同花色）：按单牌力度从大到小；主牌内部为 大王、小王、主级牌、副级牌（多张按 SHCD）、A、K……——直接复用引擎 `sortHand` 全局序。
② 跟牌：最左为领出花色组，其后按 主牌、副牌 SHCD（不含领出花色）依次排列，各组内部同样大到小；领出花色中的级牌按主牌力度排在该组最前。实现 = sortHand 序 + 把领出花色提到最前。
③ 吊主与无主局直接用 sortHand 序（无主：大王、小王、级牌 SHCD、其余按花色 SHCD 点数降序）。

E2E 实测：注入交错序 `[9,5,9,5]` 的甩两对 → 桌面显示 `9,9,5,5` 归组。

**新增 5 项测试**（playable.test.ts：显示序），引擎 723 项 + arena 65 项 + CLI 80 项 + client 171 项 = 1039 项通过。布局回归通过。

- **影响文件**：`packages/client/src/components/game/playable.ts`、`packages/client/src/components/game/CenterArea.tsx`、`packages/client/src/__tests__/playable.test.ts`

## 2026-08-23 00:40

### 跟牌分组选择：单张/对整组替换，拖拉机互斥窗整机点击共享窗按整窗分组，无单甩牌按对累加

**问题**：跟牌选择只有逐张 toggle 与 XOR 框选——领出对子时点一张只选一张，需手动凑齐整对；拖拉机要逐张点四张；选多了也没有"点新自动放旧"。且初版实现与细化规则存在偏差（拖拉机一律整机组、未按必出后填对数分流、缺门闸门过宽）。

**修复**：新增 `computeSelectionMode`（playable.ts）按领出牌型推导选择模式，组枚举复用引擎口径（`findAllPairs`/`detectTractors`，与 classify/validateFollow 同源）：
① 单张/对子领出 → **replace 整组替换**：点击可选牌选中其所在整组并放旧组（再点同组放下；单张领出即"始终只选一张"）；对子仅一对（唯一可出）→ free 由自动锁定接管。
② 拖拉机领出按同长窗口集合三分流：窗口互斥（不相邻多台整机、无共有牌）→ **点一张选整个拖拉机**；有共有必出时扣除后恰剩一对要填 → 视同对牌（replace 按对）；还需填更多 → 视同甩牌（accumulate 按对）。同长窗口由 `detectTractors` 整链按对滑窗切出；必出取全部窗口交集（该场景引擎 `computeMandatoryFollow` 返回保守空集，实测校准）。
③ 不含单张的甩牌 → **accumulate 按对累加**，不自动放下；去掉必出后恰填一对 → 视同对牌（replace）。对子/甩牌的必出经引擎 `computeMandatoryFollow`——实测语义为"先跟足领出花色再填"：领出花色够数时其他花色不可用（唯一组合 → free），部分缺门时该门必出、余位由他花色填。
④ 拖拽为终点拾取：替换式模式下轨迹经过可选牌动态切换候选组、起点前已选在首次经过可选牌时被替换、终点落灰牌清空（空白保留候选）；累加式终点所在对加选。领出、含单张甩牌、**完全缺门**（垫牌/毙牌局）或凑不出对应组 → 回退 free；部分缺门仍适用组语义。锁定牌任何操作下保留（复用 store 锁保护）。

E2E 实测（♥ 主、P1 领红桃对、P0 持 ♥3 对 + ♠2 级牌对）：点一张全对亮、点另一对放旧、再点放下；拖拽途中未松开即切至终点对、落灰牌清空。布局回归通过。

**修复增量**（细化为与引擎口径一致的三次修正）：
① 部分缺门回退自由选择——领出多张而手牌同门只有一张（如主级牌黑桃2、领出方块 AA-10-10-9-9、手牌仅单张方块 J）时，该张锁定正确但其余垫牌只能逐张点选：原"无单甩牌 accumulate 按对"分支误组（拖拽只认终点一张/对、点对强制整对、其他花色对被误组），与引擎"组牌必出 + 余位任意填"口径（validateFollow 对拆对、混花色均合法）不符。缺门回退条件由 `ledCount === 0` 扩展为 `ledCount < lead.cards.length`（非单张领出），一律回退 free（XOR 框选拖拽）；必出锁定仍由 `computeFollowPlan` 接管。同步校正 3 处相悖断言（`♣4` 单张 / `♣33` 对填充原断 accumulate/replace → free）。
② 领出全对（含拖拉机）且手牌足够多对时整对选牌——主拖拉机领出（C-5,5 C-6,6）、手牌恰 3 个主对（H-3,3 / D-3,3 / C-2,2）时，原"无同长整机"（`wins.length === 0`）直接回退 free，可选中单张梅花2（被引擎拒绝；引擎口径为散对填充 minTotalPairs=2，拆对即非法）。改为落入公共"对子/无单甩牌"分支按对分组；公共分支再判"可选域是否全为对牌"：含散牌（引擎允许近似组合）→ 回退 free（必出对由 computeFollowPlan 锁定接管），全对牌 → 按对分组（replace/accumulate，杜绝点选单张）。
③ 拖拉机共享窗口改整窗分组 + ui-player 同步——同链多台同长窗口（♣55/66/77/99 领出 33/44）按"必出交集 + 按对填充"分组必死路（replace 只留一组凑不齐 4 张、accumulate 可点出 55+88 等非法组合）；wins > 1 一律按**完整窗口**分组（replace 整机，点专属牌整机进、同属多窗牌归先枚举窗），引擎口径每台窗口本身即一份合法跟出（4.1 提取同长/更长整机）。人类模拟器 ui-player 与 GameTable 同口径计算 `computeSelectionMode`/`computeFollowPlan`/`detectForcedPairSplit`（含 playableOverride），决策用 `applyGroupClick` 展开为逐组点击序列，可表达时按 group-click/group-drag 交互、表达不了才落 hint。

**新增 24 项测试**（playable.test.ts：24 项），引擎 723 项 + arena 65 项 + CLI 80 项 + client 166 项 = 1034 项通过。ui-player 实测 seed 3/5/7/11/42 全部 ALL GREEN（路径分布含 drag/group-click/group-drag/hint/manual）。

- **影响文件**：`packages/client/src/components/game/playable.ts`、`packages/client/src/components/game/PlayerHand.tsx`、`packages/client/src/components/game/GameTable.tsx`、`packages/client/src/__tests__/playable.test.ts`、`packages/client/scripts/ui-player.ts`

## 2026-08-22 20:40

### 非自己回合手牌不再置灰

**问题**：出牌阶段未轮到自己时，整手牌按 `dimInactive` 置灰（角标淡化），观感像"这些牌不能要"；且规则灰（`playableIds`）也未按回合门控，别人跟牌时自己的手牌同样被灰。

**修复**：① 删除 `PlayerHand` 的 `dimInactive` prop——置灰不再有"非激活回合全手灰"来源；② GameTable 仅在轮到自己出牌（Playing 且 currentPlayerIndex === localPlayerIndex）时传入规则灰 `playableIds`，其余时候传 null。交互不变：非自己回合点击/拖选由 PlayerHand 内部既有闸门（`!isActive || !isHuman` 早退）拦截，只是没有灰显。

E2E 实测：非自己回合手牌 0 张灰；轮到自己跟♠时 ♦4/♦6 规则灰、♠9 可选。

无新增测试。

- **影响文件**：`packages/client/src/components/game/PlayerHand.tsx`、`packages/client/src/components/game/GameTable.tsx`

## 2026-08-22 17:00

### 亮主阶段延长为 3 秒静默倒计时：数字倒计时显示于"回看上墩"槽位右侧，亮/反即重置

**问题**：亮主阶段自动确认的延时按"能否亮/反"区分——能亮等 3 秒、不能亮仅 1 秒就进扣底；且 `humanReveal` 在亮/反成功后同步立即 finalize，绕过一切等待窗口。全程无任何倒计时提示。

**修复**：
① GameTable 自动确认 effect 改为统一的 **3 秒静默倒计时**：发牌结束进入亮主即开始计时；任何人亮/反（`currentReveal` 变化触发 effect 重挂）即重置回 3 秒；走完仍无人动作才 `humanPassReveal` 进扣底。
② gameStore 的 `humanReveal` 删除同步 finalize 短路——亮/反成功只更新状态、停留亮主阶段，进扣底一律由倒计时接管（"倒计时内反主会刷新倒计时"的前提）；观战局（?auto）仍走 store 快速 finalize 不受影响。
③ 剩余秒数以数字 chip（3/2/1）显示在 `.table-actions` 右侧（"回看上墩"按键所在槽位），右缘经 calc 由 table-middle 布局常量推出、与桌布右缘精确对齐（实测 890.0 == 890.0）；绝对定位不参与文档流，任何阶段零布局影响。E2E 实测：无可亮时旧逻辑 1s 即过、新逻辑走满 3019ms 且 3→2→1 递减；注入反主场景停留亮主、chip 重置、2948ms 后才顶庄进扣底。

**修改 3 项测试**（gameStore.test.ts：humanReveal 断言适配倒计时流程），引擎 723 项 + arena 65 项 + CLI 80 项 + client 142 项 = 1010 项通过。

- **影响文件**：`packages/client/src/components/game/GameTable.tsx`、`packages/client/src/components/game/GameTable.css`、`packages/client/src/store/gameStore.ts`、`packages/client/src/__tests__/gameStore.test.ts`

## 2026-08-22 15:26

### 左上角闲家分牌超过 3 排不再截断，全部展开显示

**问题**：`.score-points` 设有 `max-height: 64px; overflow-y: auto`——每排约 20px，即最多显示 3 排（15 张）分牌，超出的部分被压进一个要滚动的小窗口里，对局中几乎不可发现还有分牌没看到。

**修复**：移除 `max-height` 与 `overflow-y`，分牌网格随数量自然向下生长（score-display 为 absolute 定位，生长只覆盖桌布空区，不挤压其他组件）。实测注入 24 张分牌（两副牌全部计分牌，8×10 + 8×K + 8×5）：24/24 全部渲染、5 排完整可见、无滚动无截断。

无新增测试。

- **影响文件**：`packages/client/src/components/game/GameTable.css`

## 2026-08-22 13:17

### 甩牌失败 UX：桌面全量展示尝试牌（退回置灰）+ 消息栏提示 + 罚分角标

**问题**：非调试模式下甩牌失败完全静默——引擎已做罚分与强制出牌（`forcedPlay`/`forceReason`），但客户端从不读取：只见强制出的牌出现在桌面，不知道甩牌失败、哪些牌被退回、罚了多少分。

**修复**：
① 新增 `failedThrow` 瞬态 store 字段（`playerIndex` + 原始尝试牌 + 强制打出 id + 预渲染文案）：`submitPlay`/`runAiTurns` 检测 `result.forcedPlay` 时构造。清空唯一责任方 = store——本墩结算（tricksPlayed 增加）、新局、开局、快照恢复时置 null；**墩内跟牌保留回显**。
② 桌面：领出座位展开为全部尝试牌，被退回的牌经 CardFace 新增 `dimmed` prop 弱化——视觉与手牌不可选样式（`.disabled`）一致：牌面不透明、无灰度（保留红桃红色），仅角标/花色淡化至 0.3；强制出的小牌排最右不被覆盖；结算横幅与回看只读 trickHistory 天然不含退回牌。
③ 提示：消息栏三优先级 `failedThrow ⚠ > errorMessage ❌ > message`，琥珀黄文案如"玩家1 甩牌失败！强制出 ♠K（闲家罚 1/3，-10 分）"；失败后下一次续打延时 ~2s 保证可读。不用 errorMessage 承载（ui-smoke 断言整局 errorMessage===null，AI 甩牌失败是常态）。罚分达上限 3 次时文案标注"已达上限不扣分"。
④ 左上角闲家得分改为**公式显示格式**：`闲家得分: 实际得分-闲家罚分+庄家方罚分`（如 `0-10`、`35+10`、`20-10+20`；无罚分仅数字）——由 `formatAttackerScore` 从引擎折算值反推实际分后拼接；不显示"庄家罚 n/3"角标。强制出的小牌在桌面牌叠中**排最右**（后画覆盖先画，灰牌在前保证永不遮盖强制出的牌）。
⑤ 快照持久化不受影响：failedThrow 不入白名单快照，restore 复位。
引擎零改动：普通模式甩牌失败的罚分（闲家 -10 / 庄家方 +10、上限各 3 次）与"最小被压子牌型强制出小"规则均为既有行为；被强制出的牌按定义是被压住的子牌型，大王/小王不可被压故永不为强制出牌。

**新增 20 项测试**（throwFailure.test.ts：15 项、gameStore.test.ts：5 项）、**修改 2 项测试**（persistence.test.ts：白名单/恢复断言适配），引擎 723 项 + arena 65 项 + CLI 80 项 + client 142 项 = 1010 项通过。

- **影响文件**：`packages/client/src/store/throwFailure.ts`、`packages/client/src/store/gameStore.ts`、`packages/client/src/store/persistence.ts`、`packages/client/src/components/cards/CardFace.tsx`、`packages/client/src/components/cards/CardFace.css`、`packages/client/src/components/game/CenterArea.tsx`、`packages/client/src/components/game/GameTable.tsx`、`packages/client/src/components/game/GameTable.css`、`packages/client/src/__tests__/throwFailure.test.ts`、`packages/client/src/__tests__/gameStore.test.ts`、`packages/client/src/__tests__/persistence.test.ts`

## 2026-08-22 12:01

### 发牌期间亮主绕过节流，快照立即落盘

**问题**：发牌阶段快照按 400ms 节流保存，亮主事件可能落在冷却窗口内。AI 座位的亮主回退后可由重放确定性恢复（同一副牌触发同样的 `aiTryReveal`），但**人类玩家在发牌阶段的亮主不在重放逻辑里**（`runDealStep` 只重放 AI 座位的自动亮主）——刷新若回退掉该事件，人类亮主即丢失。

**修复**：`attachPersistence` 订阅回调中跟踪 `reveals` 数量，变化即清除挂起的 trailing、重置节流冷却并立即 POST（新局开始时 reveals 归零同样触发，顺带让局边界即时落盘）。其余变更仍走原节流。

**新增 1 项测试**（persistence.test.ts：1 项），引擎 723 项 + arena 65 项 + CLI 80 项 + client 122 项 = 990 项通过。

- **影响文件**：`packages/client/src/store/persistence.ts`、`packages/client/src/__tests__/persistence.test.ts`

## 2026-08-22 11:50

### 启动体验：冷启动首开白屏改为绿底加载页；刷新恢复前不再闪现启动界面

**问题**：① 启动进程后初次打开浏览器白屏数秒——index.html 原本不链接任何 CSS、`#root` 为空，样式与引导内容全靠 main.tsx 注入，而其静态 import 链拖着整个 `@poker/engine`，vite 冷启动现场转换数百模块期间纯白；② 页面加载时 React 立即以 `mode='setup'` 渲染启动面板，快照恢复（异步 GET）完成后再切回牌局——刷新时闪现启动界面。

**修复**：① index.html `<head>` 直接 `<link>` global.css，`#root` 内预置 `.boot-loading`"加载中……"占位（React 首次 render 时整块替换），HTML+CSS 先行上色，模块在占位背后继续加载；main.tsx 移除重复 CSS import；补 🃏 data-URI favicon 消除 /favicon.ico 404；vite `server.warmup` 预转换客户端源码。实测（waitUntil:commit 起测）：冷启动响应后 ~347ms 出现绿底+加载文案，无纯白期。② main.tsx 改异步引导 bootstrap：先渲染加载页，`Promise.race` 800ms 兜底等待 restoreFromServer 后再渲染 App——有快照直接进牌局，无快照落 setup；restore 内部异常 catch 保证必然渲染；root 只创建一次、render 可重复调用。两阶段文案（加载中→恢复中）经评估放弃：恢复为同步操作撑不满一帧。?auto/?seed 自动化流不经引导页，行为不变。

无新增测试。

- **影响文件**：`packages/client/index.html`、`packages/client/src/main.tsx`、`packages/client/src/styles/global.css`、`packages/client/vite.config.ts`

## 2026-08-22 11:03

### 快照线格式改为 base64 编码，URL/F12 不再可见明文手牌

**问题**：牌局快照以明文 JSON 存取——浏览器地址栏输入 `/__poker-game-state` 或 F12 看网络请求体，即可直接读出全部四家手牌与底牌，普通用户手滑就被剧透。

**修复**：客户端 POST 前将快照 JSON 经 TextEncoder + base64 编码（分块 `String.fromCharCode` 避免大数组爆栈），线格式改为 `{version, data}`（版本号升至 2）；服务器解码做最小结构校验后原样存编码串（不理解内容）；GET 拉回后客户端解码恢复，损坏/版本不符落回 setup 界面。base64 是编码不是加密——只防普通用户误看，不防有意解码。

**新增 2 项测试**（persistence.test.ts：2 项）、**修改 3 项测试**（persistence.test.ts：线格式断言适配），引擎 723 项 + arena 65 项 + CLI 80 项 + client 121 项 = 989 项通过。

- **影响文件**：`packages/client/vite.config.ts`、`packages/client/src/store/persistence.ts`、`packages/client/src/__tests__/persistence.test.ts`

## 2026-08-22 09:34

### dev server 内存快照：刷新浏览器不丢当前牌局（进程存活期间）

**问题**：牌局状态全部存在浏览器内存（zustand store），刷新页面整局丢失；AI 出牌链靠 setTimeout 驱动，随页面一起销毁。需求语义：dev server 进程存活期间刷新可恢复，进程退出则不保留。

**修复**：vite dev server 新增内存快照中间件 `/__poker-game-state`（单槽，进程退出即消失）：客户端订阅 store，节流保存快照白名单字段（gameState、aiPlayers、roundNumber、teamLevels、matchOver、message、settledTrick、dealingDeck 等；首次变更立即落盘，持续变更期间每 400ms 至多一次——纯 trailing 防抖会被发牌的连续 set 无限顺延，整个发牌期间一次都存不出去）；页面加载时 GET 拉回恢复并按阶段续链——dealing 用随快照保存的洗牌堆从断点续发（runDealStep 原以闭包持有洗牌堆、刷新即丢，现提升为 store 字段 `dealingDeck`，扣底开始后清空），playing/round_end 重挂 runAiTurns 重建 AI 链，全 AI revealing 重挂 finalize 定时器，bottom_exchange 等人类操作。瞬态 UI 字段（选中/锁定/高亮/回看/错误）复位；选中与必出锁定由 GameTable effect 在人类回合重新推导。自动化流（?auto=1 / ?seed=N）完全绕过持久化，脚本确定性与人的存档互不干扰；快照结构校验（出牌阶段必有 trumpDeclaration、发牌阶段必有 108 张洗牌堆）防损坏数据崩启动。已知限制：多标签页共享单槽后写覆盖。

**新增 19 项测试**（persistence.test.ts：19 项），引擎 723 项 + arena 65 项 + CLI 80 项 + client 119 项 = 987 项通过。

- **影响文件**：`packages/client/vite.config.ts`、`packages/client/src/store/persistence.ts`、`packages/client/src/main.tsx`、`packages/client/src/store/gameStore.ts`、`packages/client/src/__tests__/persistence.test.ts`

## 2026-08-17 20:43

### 主牌信息改为亮主玩家座位旁的小号最终亮主牌，移除"主牌:"指示器

**问题**：桌布上方一直显示"主牌: ♠ 2 庄家: XXX"文字指示器；亮主过程展示（发牌/亮主阶段各亮主者位置的主牌、被反置灰）与最终主信息分离。

**修复**：
移除“主牌:”指示器（含庄家标签）；最终亮主（`currentReveal`）以 score-point 同款小号牌显示在亮主玩家座位卡内名字旁（PlayerSeat）：有主 = 级牌+花色（如 2♠，♥♦ 红字）；无主 = JO（大王，红）/ jo（小王，黑）；全阶段显示，只显示最终亮主（被反的不显示）；亮主过程展示保持不变；座位位置不变（小牌与名字同行，座位卡自适应宽度）。
对子亮主（strength ≥ 2，含对王无主）显示两张（如 2♠ 2♠、JO JO），单张亮一张；显示时机改为扣底（BottomExchange）开始后（含出牌阶段），发牌/亮主阶段不显示，本局结束（RoundEnd）清除。
小牌改为绝对定位在座位框外：AI-2/AI-4 → 框外右下（`top: 100%; right: 0`）；AI-3 → 框外右上（`left: 100%; top: 0`）；玩家1 → 消息 bar 上方居中（`bottom: 100%` + 水平居中）。
消息 bar 外包一层 `.message-wrap`（relative，高度 24px 不变），小牌移到 wrap 内、bar 之外，避免被 `overflow` 裁剪；玩家1 亮对♠2 小牌可见、2 张、位于消息 bar 上方居中。
新增 4 项测试（reveal.test.ts），引擎 723 项 + arena 65 项 + CLI 80 项 + client 100 项 = 968 项通过。

**新增 4 项测试**（reveal.test.ts：4 项），引擎 723 项 + arena 65 项 + CLI 80 项 + client 100 项 = 968 项通过。

- **影响文件**：`packages/client/src/components/game/GameTable.tsx`、`packages/client/src/components/game/GameTable.css`、`packages/client/src/components/game/PlayerSeat.tsx`、`packages/client/src/components/game/CenterArea.tsx`、`packages/client/src/__tests__/reveal.test.ts`、`packages/client/scripts/layout-baseline.json`

## 2026-08-16 23:51

### 修复：庄家扣底后桌布闪现上一局最后一墩

**问题**：上一局最后一墩结算后 `settledTrick` 保留；`startNewRound` 开新局时未重置（`lastTrickReview` 重置了，它漏了）——新局扣底完成进入 Playing、第一墩首张牌出现前，桌布按 `isSettled`（Playing + 无 trickPlays + settledTrick）显示上一局最后一墩（四方位牌 + 「赢家 👑 · N 分」），直到第一张牌出现或轮到人类领出才消失。

**修复**：`startNewRound` 的 `set()` 补 `settledTrick: null`。新增复现测试：4-AI 完整打到 RoundEnd（settledTrick 非空）→ 自动开新局 → 断言清零。

**新增 1 项测试**（gameStore.test.ts：1 项），引擎 723 项 + arena 65 项 + CLI 80 项 + client 96 项 = 964 项通过。

- **影响文件**：`packages/client/src/store/gameStore.ts`、`packages/client/src/__tests__/gameStore.test.ts`

## 2026-08-16 23:26

### 修复第四家吊主选牌：最小能盖过是单张→出最小单张；是对子→按「加分不拆对」优先级决定拆对或出更大单张

**问题**：第四家吊主单张、能盖过对手时，无 A 可盖的牌一律降序取最大——如手牌 ♠Q♠Q + ♠J、领出 ♠10，拆 ♠Q 对出 ♠Q，而 ♠J 单张（11 > 10）就能赢墩；「用最小牌盖」文案与实际行为不符。

**修复**：第四家能盖过对手（墩上有分/无分统一）：① 最小能盖过是单张 → 出最小单张（同等级单张优先于对子，不拆对）；② 最小能盖过是对子 X → 按「加分不拆对的垫牌优先级」（position-policy 的 add 模式类别）判断：X 类别 < 更大单张类别 → 拆 X 出一张盖过；否则出更大单张保留对子；③ 对子/拖拉机领出：优先选含最多分且能盖过的（10 对 > K/5 对），同分取最小能盖过；尽量不拆拖拉机（拖拉机外对子优先，没得选才拆）。实测：原场景（♠Q♠Q ♠J 盖 ♠10）现在建议 ♠J；引擎全量 723 项通过。

**新增 10 项测试**（ai-position-follow.test.ts：10 项）、**修改 1 项测试**（arena-e2e.test.ts：镜像对局走向变化，oppLevel 快照 229 → 210），引擎 723 项 + arena 65 项 + CLI 80 项 + client 95 项 = 963 项通过。

- **影响文件**：`packages/engine/src/ai/follow-trump.ts`、`packages/engine/src/ai/position-policy.ts`、`packages/engine/src/__tests__/ai-position-follow.test.ts`

## 2026-08-16 22:01

### 亮主面板改为 6 个固定宽白底胶囊框；亮主过程修复：无人亮主时只能单张亮，可自保成对

**问题**：亮主面板用文字按钮（"♠ 2 (对)"、"大王NT"）加提示文字，且手里有对级牌时可以直接亮一对——不符合"先单张亮、再自保成对"的亮主过程；面板每个胶囊框内有独立白色小圆片（圆圈），胶囊与圆圈两层结构冗余；花色与 NT/nt 字号不一致（14px / 11px）。

**修复**：① 面板改为 6 个固定宽胶囊框（左右弧形）：大王 NT（红）/ 小王 nt（黑）/ ♠♥♣♦，取消全部文字描述；不可亮置灰；图标数统一——没人亮过一律 1 个，有人亮过一律 2 个（亮单张后变 2 个，表示可自保）；无主框恒为 1 个（只有两个字母）；② 引擎 `tryReveal`（新增 `revealStrength`）与 AI（`aiTryReveal`）同步修复亮主过程：无人亮主时有主花色只能单张亮（不直接亮一对），对子仅用于自保（自己同花色巩固）或反主（他人已亮）；无主（对王）不受限；③ 人类亮单张后可自保：亮单张后停留亮主阶段（无自保可能时仍"亮主即确认"立即进入扣底；可自保时等 3s 自动确认兜底），再点同花色成对后进入扣底；④ 去掉内部圆圈——胶囊本身用原圆圈的背景色（#f5f5f5 白底），花色符号直接显示在胶囊上（2 个符号并排同胶囊），符号字号统一 24px（实测 2 符号并排最宽 36px、NT 两字母 38px，均 ≤ 胶囊内宽 54px，无溢出）。实测：浏览器注入 4 种状态图标数与可用性全部正确；ui-player 完整一场 32 局 685 断言全绿。

**新增 30 项测试**（revealing.test.ts：17 项；reveal-panel.test.ts：12 项；gameStore.test.ts：1 项），引擎 713 项 + arena 65 项 + CLI 80 项 + client 95 项 = 953 项通过。

- **影响文件**：`packages/engine/src/revealing/index.ts`、`packages/engine/src/game/index.ts`、`packages/engine/src/ai/index.ts`、`packages/client/src/components/game/revealPanel.ts`（新增）、`packages/client/src/components/game/GameTable.tsx`、`packages/client/src/components/game/GameTable.css`、`packages/client/src/store/gameStore.ts`、`packages/client/src/__tests__/reveal-panel.test.ts`（新增）、`packages/client/scripts/ui-player.ts`、`packages/client/scripts/layout-baseline.json`

## 2026-08-16 13:46

### 新增布局回归检查脚本：改组件位置后自动验证其他组件不变

**问题**：修改某个组件的位置后可能无意影响其他组件（如此前给 `.center-area` 加 `position: relative` 导致等级框掉到桌布上），每次人工逐项测量易遗漏。

**修复**：新增 `packages/client/scripts/layout-regression.ts`——向运行中的 GUI 注入 6 个代表性阶段（发牌/亮主/扣底/出牌/甩 10 张/局末），逐一测量 40 个关键组件的矩形，与基线 `layout-baseline.json` 比对，列出所有位移超过 1px 的组件及精确 delta（有位移时退出码 1）。基线在人工确认布局正确后 `--snapshot` 生成并随代码提交；此后每次 GUI 布局改动后跑一次检查即可。实测：将 `.score-display` top 8→28 后，检查在全部 6 个阶段报出 score-display/level-box/score-item/score-points 位移 +20（桌布/手牌/按键未误报）；还原后通过。

**无新增测试**，引擎 696 项 + arena 65 项 + CLI 80 项 + client 82 项 = 923 项通过。

- **影响文件**：`packages/client/scripts/layout-regression.ts`、`packages/client/scripts/layout-baseline.json`

## 2026-08-16 12:44

### 桌布左上角显示"局数/墩数"（1 起计数），位置与横幅底部对齐；等级框位置不变

**问题**：左上角只有"墩数: N"且从 0 开始（`tricksPlayed` 为已完成墩数）；位置在桌布布局顶部，低于阶段横幅。初版把定位基准放在 `.center-area` 上，`position: relative` 劫持了 `.score-display`（等级框，`top: 8px / left: 12px` 原本锚定 `.game-table`），等级框整体下移到 `.center-area` 内部（top ≈ 100px）压到桌布上；回看上墩/底牌弹层（`top: 40%/50%`）同样被劫持。

**修复**：① 改为"局数: x 墩数: x"——局数 = `roundNumber + 1`、墩数 = `tricksPlayed + 1`（均从 1 开始计数）；② 局数/墩数挂在 `.phase-banner` 内（横幅设 `position: relative` 作为唯一新增定位祖先），`bottom: 0` 使文字底部与横幅底部精确对齐（`line-height: 1` 避免继承横幅行高 28 造成字形悬空），`left: 0` 对齐横幅左缘。等级框与各弹层恢复锚定 `.game-table`，位置不变。实测：等级框回到画布左上（top 8 / left 12），局数/墩数底部 128 == 横幅底部 128（出牌阶段）、139 == 139（发牌阶段，无主牌指示器），桌布 top 150/139 不变。

**无新增测试**，引擎 696 项 + arena 65 项 + CLI 80 项 + client 82 项 = 923 项通过。

- **影响文件**：`packages/client/src/components/game/CenterArea.tsx`、`packages/client/src/components/game/GameTable.css`

## 2026-08-16 11:44

### 自保直接替换：亮主展示不再保留自保的旧单张（灰色）

**问题**：自保（单♠2 → 对♠2，同玩家同花色）后，亮主者位置显示 3 张等级牌——旧单张按"被反置灰"规则保留，实际冗余（同花色自保是巩固，不是换主）。

**修复**：新增 `displayReveals` 纯函数：成功链中，被**同一玩家同花色**的后续亮牌覆盖的记录直接不显示（自保替换）；其余被反记录（不同玩家 / 不同花色）仍保留原位置灰；当前主总是显示。实测注入自保链：P0 位置只显示对♠2 两张（无灰色）。

**新增 5 项测试**（reveal.test.ts：5 项），引擎 696 项 + arena 65 项 + CLI 80 项 + client 82 项 = 923 项通过。

- **影响文件**：`packages/client/src/components/game/CenterArea.tsx`、`packages/client/src/__tests__/reveal.test.ts`

## 2026-08-16 10:18

### 结算面板移除重复底牌：底牌只在桌布中央展示

**问题**：一局结束后底牌在两处同时显示——桌布中央的 `.bottom-reveal`（含底牌分×倍率/抠底标注）与结算面板（`.round-result` 的 `.round-bottom`）重复渲染同一份底牌。

**修复**：删除结算面板的 `.round-bottom` 底牌块（含 `bottom-cards` 渲染），底牌统一由桌布中央展示；结算面板保留胜负判定与闲家得分。实测注入 round_end 状态：`.bottom-reveal` 存在、`.round-bottom` 不存在、底牌 8 张仅一处。

**无新增测试**，引擎 696 项 + arena 65 项 + CLI 80 项 + client 77 项 = 918 项通过。

- **影响文件**：`packages/client/src/components/game/GameTable.tsx`

## 2026-08-16 10:07

### 左上角信息区改造：等级框（数值列左对齐、当庄高亮）+ 闲家得分 + 分牌；墩数移到桌布左上角

**问题**：左上角只显示"级别: X 闲家得分: N 墩数: M"一行，看不出双方等级与当庄方；等级数值紧跟标签（"我方等级 5"）未显式成列。

**修复**：① 新增等级框（`.level-box`）：两行"我方等级 5 / 对方等级 3"（team = index % 2，`levelBoxState` 纯函数计算），标签定宽（`.level-label` 56px）数值列左对齐，当前当庄一方高亮（金色加粗 + 淡金底；trumpDeclaration 未定时按预定庄家 declarerIndex 高亮，null 不高亮）；② 等级框下方"闲家得分: 35"（样式不变），再下方分牌展示（样式不变）；③ "墩数: N"移到桌布（`.trick-position-layout`）左上角（`.trick-count` 绝对定位）。实测注入 declarer 3（队 1）+ teamLevels [5,3]：对方等级高亮、闲家得分在框下、墩数: 7 在桌布左上角；等级 10 与 3 数值同列（x=89）。

**新增 6 项测试**（level-box.test.ts：6 项），引擎 696 项 + arena 65 项 + CLI 80 项 + client 77 项 = 918 项通过。

- **影响文件**：`packages/client/src/components/game/CenterArea.tsx`、`packages/client/src/components/game/GameTable.css`、`packages/client/src/__tests__/level-box.test.ts`

## 2026-08-16 00:29

### 闲家分牌移到分数行正下方，保持自然宽度

**问题**：左上角分数行是 flex 行，闲家已获得的分牌跟在"级别: 2 闲家得分: 0 墩数: 0"右边，随分牌增多横向延伸；改为换行时（`flex-basis: 100%`）分数框又被撑到分牌行宽度（310px）过宽。

**修复**：分数项（级别/闲家得分/墩数）包进 `.score-line` 行容器，`.score-display` 改为左对齐 flex 列——分牌作为独立行在分数行正下方，保持自然宽度（110px）；分数框宽度 = 两行自然宽度较大者（188px）。分数区为绝对定位，不影响桌布/手牌位置。实测：分数行底 y=29，分牌行 y=35 正下方、x=22 左对齐。

**无新增测试**（CenterArea.tsx：0 项），引擎 696 项 + arena 65 项 + CLI 80 项 + client 71 项 = 912 项通过。

- **影响文件**：`packages/client/src/components/game/CenterArea.tsx`、`packages/client/src/components/game/GameTable.css`

## 2026-08-15 23:40

### 桌布与手牌位置固定：座位单元格、中间行、按键槽位三级固定

**问题**：① 桌布内部座位随出牌位移——网格行高 `auto 1fr auto` 随该行内容伸缩、挤压中间行，各座位在行内居中随之位移（实测 P1 出 1 张后右座位 y 248→238）；② 桌布整体随下方组件跳动——中间行 `flex: 1`，玩家1 回合有出牌按钮（48px）时 396px、出牌后膨胀到 444px，桌布下移 24px；③ 手牌随按钮槽位条件渲染跳动 48px（y 508 ↔ 556）。

**修复**：① 网格三行等宽固定 + 座位单元格固定高度 86px（label 14 + 牌 70），内容变化只发生在单元格内部；② `.table-middle` 固定高度 396px（= 720 − top 58 − message 24 − action 48 − debug 30 − bottom 164），不再 `flex: 1`；③ 新增常驻 `.table-actions` 槽位（48px，内容可空），亮主面板与出牌/扣底按键统一放其中，扣底主牌警告行改绝对定位覆盖层（`pointer-events: none` 不挡点击）。实测三态（玩家1回合 / 出牌后 AI 回合 / 扣底含主牌警告）：桌布 y 恒 150、手牌 y 恒 556、debug-bar y 恒 526；注入三种出牌状态四座位 y 完全一致（bottom 324 / right 238 / top 152 / left 238）。

**无新增测试**，引擎 696 项 + arena 65 项 + CLI 80 项 + client 71 项 = 912 项通过。

- **影响文件**：`packages/client/src/components/game/GameTable.tsx`、`packages/client/src/components/game/GameTable.css`

## 2026-08-15 21:34

### 亮主规则：禁止自反，允许有主自保（同花色巩固）

**问题**：`canOverride` 只比较 strength——同一玩家可以用更强的牌反自己的主（单张→对子、对小王→对大王），应禁止"自反"（换花色/换主）；但同花色的巩固（自保）是合理规则，应允许。

**修复**：`canOverride` 同玩家时要求花色非空、与当前相同且力量更高才允许（自保仅限：单张→同花色对子）；换花色即拒绝，无主不可自保（对小王无主→对大王无主视为自反，禁止——无主没有花色概念，实际也无必要）。`aiTryReveal` 当前主是自己亮的时只提出有主自保（同花色对子），不再反自己的主。客户端亮主面板选项本就经 `canOverride` 过滤，自保选项出现、自反选项消失。规则改变 AI 亮主时机，竞技场 seed-42 冒烟对局走向变化（oppLevel 210 → 213 → 229，同步更新期望值）。

**新增 10 项测试**（engine revealing.test.ts：10 项）、修改 1 项测试（arena），引擎 696 项 + arena 65 项 + CLI 80 项 + client 71 项 = 912 项通过。

- **影响文件**：`packages/engine/src/revealing/index.ts`、`packages/engine/src/ai/index.ts`、`packages/engine/src/__tests__/revealing.test.ts`、`packages/arena/src/__tests__/arena-e2e.test.ts`

## 2026-08-15 20:05

### 桌布覆盖发牌/亮主/扣底/出牌四阶段（固定 262px）+ 亮主牌显示与收回

**问题**：深绿色桌布（出牌方位布局）只在出牌阶段渲染，发牌/亮主时中央区域明显缩小，布局跳变；且高度随内容浮动（亮主行出现/消失、出牌张数），各阶段大小不一；亮主只显示在顶部文字指示里，看不出谁亮的、亮了几张；亮主牌在出牌阶段仍显示在桌面上。

**修复**：① 桌布（trick-position-layout）覆盖发牌/亮主/扣底/出牌四阶段，高度固定 262px（= 四家全出牌自然高度 名字 14 + 叠放 70 = 86 × 3 行 + 内边距 4）——四阶段一样大，不随亮主/反主变化，任何阶段不裁剪（262 即内容最大值）；② 亮主牌放在亮主者方位（`trick-pos-reveal` 行，单张 1 张、对牌 2 张并排，无主 = 对大王/对小王各 2 张），只在发牌/亮主阶段显示，庄家拿底（扣底阶段起）后全部收回；被反的主牌不收回：`successfulReveals` 按 strength 严格递增过滤引擎 reveals 历史（失败尝试/同力量重复会被追加进历史，需过滤），非当前记录加 `.reveal-overridden` 置灰保留在原位。实测注入 P0 亮单张♠2 → P2 反主对♥2：P0 面前 1 张灰色♠2、P2 面前 2 张♥2；四阶段桌布恒 262px、亮主牌 发牌 3 张 / 亮主 3 张 / 扣底 0 / 出牌 0，全部在画布内。

**新增 11 项测试**（reveal.test.ts：11 项），引擎 686 项 + arena 65 项 + CLI 80 项 + client 71 项 = 902 项通过。

- **影响文件**：`packages/client/src/components/game/CenterArea.tsx`、`packages/client/src/components/game/GameTable.css`、`packages/client/src/__tests__/reveal.test.ts`

## 2026-08-15 19:36

### 出牌区布局改造：移除其他玩家手牌示意图，打出牌叠放（甩 10 张也整叠可见）

**问题**：出牌区域太小——打出牌不叠放（每张完整 50px + 间隙），甩 10 张时牌行宽 500px+，远超中央方位轨道（实测 156px），牌被挤到框外不可见；其他玩家座位旁的手牌示意图（8 张牌背扇形）占用中间行垂直空间。

**修复**：① 移除 `seat-hand-fan` 手牌示意图（座位只留名字/张数，已出牌统一在中央方位显示）；② 打出牌叠放（与手牌同视觉）：`playedStackStrip` 纯函数按轨道宽自适应计算露出条（`clamp(floor((W-50)/(n-1)), 4, 18)`），`PlayedStack` 组件测量 `.trick-position-layout` 宽度取轨道宽（布局改为三列等宽 `minmax(0,1fr)`，轨道宽不再随牌数伸缩）；25 张手牌上限内 strip ≥ 4px、整叠 ≤ 轨道宽恒成立。实测注入 P0 甩 10 张红桃：10 张全部在画布内、整叠 149px ≤ 轨道 156px、露出条 11px。

**新增 6 项测试**（layout.test.ts：6 项），引擎 686 项 + arena 65 项 + CLI 80 项 + client 60 项 = 891 项通过。

- **影响文件**：`packages/client/src/components/game/CenterArea.tsx`、`packages/client/src/components/game/GameTable.css`、`packages/client/src/components/game/PlayerSeat.tsx`、`packages/client/src/__tests__/layout.test.ts`

## 2026-08-15 17:07

### 人类模拟器：扣底 50% 点建议/50% 手动，出牌目标相邻时 50% 拖拽框选

**问题**：模拟器只覆盖"点建议出牌"与"手动逐张选"两条路径，扣底只有手动；且引用已移除的 clear-btn（重选按钮）与 trump-confirm 对话框——GUI 改造后运行即卡死。

**修复**：① 扣底 50% 点"建议扣底"（AI 推荐 8 张直接选中）→ 扣底，50% 按 AI 决策手动逐张选（非法回退启发式），移除 trump-confirm 残留逻辑；② 出牌时目标牌在展示手牌中相邻（连续区间）且 50% 概率走真实 mouse 拖拽框选（起止点取展示序首末张的露出区，XOR 反选前先逐张点击清空非锁定选中），其余维持 hint/手动 50/50；③ clear-btn 引用改为逐张点击已选牌反选清空（锁定牌点击 no-op 自动保留）。实跑种子 42-48 全部 ALL GREEN，hint/手动/拖拽/建议扣底各路径均被覆盖。

**无新增测试**（ui-player.ts：0 项）

- **影响文件**：`packages/client/scripts/ui-player.ts`

### 修复拖拽后首个真实点击被吞（PlayerHand suppressClick 限时失效）

**问题**：拖拽 mouseup 后浏览器合成的 click 落在 mousedown/mouseup 目标的共同祖先（跨卡拖拽时是容器，无 onClick），不消费 suppressClickRef——该标记一直残留，吞掉之后第一次真实点牌（模拟器实测：拖拽后下一个手动选牌回合首张点击无效）。

**修复**：mouseup 置标记后 150ms 自动失效——只吞 mouseup 同帧合成的 click（点同张牌结束拖拽时），之后的真实点击正常。

**无新增测试**（PlayerHand.tsx：0 项）

- **影响文件**：`packages/client/src/components/game/PlayerHand.tsx`

### 修复亮主面板 大王NT/小王NT 同时可选时重复 key（React 警告）

**问题**：两手都亮 NT 选项时 suit 同为 null，key 同为 'NT'——React 重复 key 警告（模拟器 console.error 检查捕获）。

**修复**：key 含 strength 区分（`NT-${o.strength}`），testid 不变（`reveal-btn-NT`，模拟器点首个）。

**无新增测试**（GameTable.tsx：0 项），引擎 686 项 + arena 65 项 + CLI 80 项 + client 54 项 = 885 项通过。

- **影响文件**：`packages/client/src/components/game/GameTable.tsx`

## 2026-08-15 15:43

### 扣底阶段主要按键改造：扣底/回看上墩双键 + 含主牌黄色警告 + 建议扣底

**问题**：扣底界面只有单个"确认扣底"按钮，含主牌时弹二次确认对话框，交互与出牌阶段不一致；无建议扣底，AI 扣底思路无从参考。

**修复**：扣底阶段改用与出牌一致的 action-bar 槽位双主键——左边"扣底 (x/8)"（与出牌键同位同尺寸），右边"回看上墩"（灰色不可选）；未选满 8 张时扣底键灰色。所选底牌含主牌时扣底键变黄并在下方显示"⚠️ 选了 x 张主牌"小字（`bottomExchangeStatus` 判定），取消二次确认，点击直接扣。调试栏新增"建议扣底"（与建议出牌同位置同尺寸），`getBottomHint` 调 `aiChooseBottomCards` 从 33 张手牌选推荐 8 张直接选中。移除旧扣底面板与 trump-confirm 对话框及无用样式。

**新增 7 项测试**（playable.test.ts：6 项，gameStore.test.ts：1 项），引擎 686 项 + arena 65 项 + CLI 80 项 + client 54 项 = 885 项通过。

- **影响文件**：`packages/client/src/components/game/ActionBar.tsx`、`packages/client/src/components/game/GameTable.tsx`、`packages/client/src/components/game/GameTable.css`、`packages/client/src/components/game/playable.ts`、`packages/client/src/store/gameStore.ts`、`packages/client/src/__tests__/playable.test.ts`、`packages/client/src/__tests__/gameStore.test.ts`

## 2026-08-15 14:55

### 重构：client 测试文件移入 src/__tests__/ 目录，与其他包统一

**问题**：engine/cli 的测试集中在 `src/__tests__/`，client 的 4 个测试文件分散在源码树（`src/store/`、`src/components/game/`）——目录结构不统一，查找与统计不便。

**修复**：`git mv` 将 4 个测试文件（gameStore/playable/export-game/drag-select）移入 `packages/client/src/__tests__/`，相对 import 同步修正（`./playable.js` → `../components/game/playable.js` 等）。`vitest.config.ts` 的 `src/**/*.test.ts` 收集模式天然覆盖，无需改动；顺带消除因 import 解析失败产生的 8 个 TS7006（implicit any）。

**无新增测试**，引擎 686 项 + arena 65 项 + CLI 80 项 + client 47 项 = 878 项通过。

- **影响文件**：`packages/client/src/__tests__/gameStore.test.ts`、`packages/client/src/__tests__/playable.test.ts`、`packages/client/src/__tests__/export-game.test.ts`、`packages/client/src/__tests__/drag-select.test.ts`（均自原路径移动）

## 2026-08-15 13:40

### 重构：elo-verify.ts 更名 elo-calc.ts——根据实测胜率计算一组策略的 Elo（WLS 锚定），非验证

**问题**：脚本实际用途已从"验证给定 Elo 分是否准确"变为"根据竞技场报告实测胜率计算一组策略的 Elo"，名称与注释语义不符。

**修复**：更名 `elo-calc.ts`；锚点改为常量 `ANCHOR`（当前 `ai-0802` = 1000），`MATCHES` 表存放对决数据，输出逐边 ΔR、WLS 拟合 Elo（权重 = 对局数 n）、拟合残差（自洽性检查）。用法与补充新数据的修改方法见脚本头部注释。

**无新增测试**，引擎 686 项 + arena 65 项 + CLI 80 项 + client 47 项 = 878 项通过。

- **影响文件**：`packages/arena/scripts/elo-verify.ts` → `elo-calc.ts`（更名）、`README.md`

## 2026-08-15 10:37

### 新增：提取 ai-0809 基线（08-14 22:12, 第二家避分修复前），归档移除 ai-0801

**问题**：README 中 1035 Elo 的测量对象是 08-14 时刻的 `ai`（此后第二家避分、断门策略等修复改变了策略），需要把该时刻策略冻结为基线供竞技场对比；`ai-0801`（08-01 重构前）已无对比价值。

**修复**：① `git archive` 提取 08-14 22:12 的 `ai/` 为 `packages/engine/src/ai-0809/`，引擎注册 `ai0809` 命名空间、竞技场注册 `ai0809Strategy`（pair 14/15 合法性测试：无中止、无验牌回退）；② 移除 `ai0801Strategy` 注册与对应测试（归档）；③ README：Elo 表 `ai-0809` 行 = 1035（原 `ai` 行），当前 `ai` 行标"待重测"，`ai-0801` 行保留 992.2 分数并移入归档列表，`--strategy-a/b` 可选列表与默认 B（`ai-0809`）同步更新。

**新增 1 项测试、删除 1 项测试（arena）**，引擎 686 项 + arena 65 项 + CLI 80 项 + client 47 项 = 878 项通过。

- **影响文件**：`packages/engine/src/ai-0809/`（新目录，14 文件）、`packages/engine/src/index.ts`、`packages/arena/src/strategies.ts`、`packages/arena/src/__tests__/historical-strategies.test.ts`、`README.md`

## 2026-08-15 10:01

### 调整策略：第三/四家加分垫牌优先断含分花色——整门垫出，这一墩后该花色出绝（闲家跨 40 台阶例外）

**问题**：第三/四家队友已大可加分时，垫牌按分牌大小分散选择（10>K>5），不会主动把某一门含分花色整体垫出——含分花色留在手里，后续被领出时还要垫分；且张数最少的非分门反而会被优先垫掉。

**修复**：① `selectFillers` add 模式（第三/四家加分）副牌花色排序改为**含分门优先**（同含分按张数升序），张数 <= 可垫张数的含分门整门垫出（断门）；full 模式（闲家近/跨 40 台阶）改为 `pickDiscards` 分散全力加分（不优先断门）；② `pickBestAddCards`（缺门能毙加分路径）新增 `pickVoidSuitCards`：取张数最少的可出绝含分门整门垫出 + 其余加分垫；闲家时保留全力加分跨 40 台阶比较（跨台阶则用全力加分）。例：领出 ♥，第四家缺 ♥，♣K 单张 + ♦10 及非分若干 → 出 ♣K（断 ♣ 门）；♣5 单张时一般出 ♣5，除非出 ♦10 能跨 40 台阶。断门改变了 A==A 镜像对局走向（胜时对方平均等级 206/20 → 210/20），arena-e2e 冒烟 oppLevel 断言同步更新（此前 NT 垫牌保留王后为 206、第四家不盖修复后为 221）。

**新增 6 项测试**（ai-position-follow.test.ts：6 项）、**修改 1 项测试**（arena-e2e.test.ts），引擎 686 项 + arena 65 项 + CLI 80 项 + client 47 项 = 878 项通过。

- **影响文件**：`packages/engine/src/ai/position-policy.ts`、`packages/engine/src/__tests__/ai-position-follow.test.ts`、`packages/arena/src/__tests__/arena-e2e.test.ts`

## 2026-08-15 09:39

### 修复：发牌/第 1 墩 UI——不显示建议出牌、手牌亮色、回看上墩第 1 墩灰色不可点

**问题**：① 调试模式下建议出牌按钮在发牌/亮主/扣底阶段也显示，但该阶段无出牌可建议；② 发牌阶段手牌全部置灰（isActive 仅在出牌/扣底回合为 true），看牌不清晰；③ 回看上墩按钮第 1 墩（尚无历史墩）直接隐藏，应显示但置灰提示不可用。

**修复**：① debug-bar 的建议出牌按钮加 `isPlaying` 条件——仅出牌阶段显示；② PlayerHand 新增 `dimInactive` prop 分离"视觉置灰"与"可点"——发牌阶段传 false（手牌亮色展示），点击/拖拽仍由 isActive 控制不可选（selectCard 无 phase 检查，误选会残留到 Playing 前才被清空）；③ ActionBar 回看上墩按钮改为第 1 墩也显示、`disabled={!canReview}` 灰色不可点（发牌阶段 ActionBar 不渲染，仍不显示）。

**无新增测试**，引擎 680 项 + arena 65 项 + CLI 80 项 + client 47 项 = 872 项通过。

- **影响文件**：`packages/client/src/components/game/GameTable.tsx`、`packages/client/src/components/game/PlayerHand.tsx`、`packages/client/src/components/game/ActionBar.tsx`

## 2026-08-14 22:58

### 修复：第二家跟牌避分补齐——主牌拖拉机/双对填单张与单张领出均改用 trumpDumpKey（主 A/王保底）

**问题**：庄家领出主牌拖拉机（如 ♠AA ♠KK，主牌序列 A-K 连续），玩家 1（第二家，手牌 >15 张）跟出唯一主对后，填充单张只按大小升序选牌，选了分牌 ♠5（5 分）而非非分 ♠8；排查全部跟牌路径后发现主牌单张第二家跟牌（出最小主牌）同样按纯大小升序——庄家领出 ♠A 时 P1 会垫出最小的分牌 ♠5 而非非分 ♠6+。两处均违反"第二家手牌 >15 张时尽量不加分"策略，白送庄家 5 分。

**修复**：新增 `trumpDumpKey` 垫出优先级（小非分 < 级牌常主 < 分牌 < 主 A/王保底——非分单张不足时宁垫分牌也不垫 A/王），应用于三处第二家避分路径：主牌拖拉机"无拖拉机可跟"填充、双对 rest 填充、单张领出出最小主牌；reason 同步标注"不加分"。<=15 张行为不变。用户场景建议由 ♠4♠4 ♠5 ♠6 变为 ♠4♠4 ♠6 ♠8。

**新增 5 项测试**（ai-position-follow.test.ts：5 项），引擎 680 项 + arena 65 项 + CLI 80 项 + client 47 项 = 872 项通过。

- **影响文件**：`packages/engine/src/ai/follow-trump.ts`、`packages/engine/src/__tests__/ai-position-follow.test.ts`

## 2026-08-14 22:12

### 新增：回看上墩提升为主要按键（出牌右侧），改为弹层展示；移除重选按钮；查看底牌 5 秒自动消失

**问题**：① 拖拽已支持反选，"重选"按钮失去意义；② 回看上墩藏在 debug-bar 次级按钮里，且是文字一行（按出牌顺序从左到右），与出牌时的方位展示不一致；③ 查看底牌弹层只能手动点按钮隐藏，不会自动消失。

**修复**：① ActionBar 移除重选按钮，新增"回看上墩"主按键（出牌右侧，金色描边，第 1 墩无历史时隐藏）；② 回看改为弹层（与查看底牌同风格 overlay），各家出的牌放在各家对应方位（复用当前墩的 trick-position-layout 布局），中央标注赢家与得分，✕ 手动关闭、5 秒自动消失（store 已有）；③ 查看底牌弹层加 5 秒自动消失（手动按钮仍可隐藏）；④ debug-bar 仅在调试模式或人类庄家时渲染（原回看按钮移走后不再无条件占位）。

**无新增测试**，引擎 675 项 + arena 65 项 + CLI 80 项 + client 47 项 = 867 项通过。

- **影响文件**：`packages/client/src/components/game/ActionBar.tsx`、`packages/client/src/components/game/GameTable.tsx`、`packages/client/src/components/game/CenterArea.tsx`、`packages/client/src/components/game/GameTable.css`

## 2026-08-14 21:53

### 新增：拖拽框选反选——轨迹覆盖已选牌则放下（XOR 语义，与点击 toggle 一致）

**问题**：拖拽框选只能"覆盖即选中"，已选中的牌被跳过；误选后须先点掉再拖，无法直接框住已选牌放下。

**修复**：拖拽改为 XOR 语义——mousedown 快照初始选中集合，轨迹覆盖的牌取反（初始已选 → 放下、初始未选 → 选中），覆盖外保持初始状态。提取 `applyDragSelection` 纯函数：每帧重算期望状态，仅对实际变化的牌调用 select/deselect（幂等，mousemove 连续触发不会反复 toggle 抖动）。灰色不可选牌仍不参与。

**新增 6 项测试**（drag-select.test.ts：6 项），引擎 675 项 + arena 65 项 + CLI 80 项 + client 47 项 = 867 项通过。

- **影响文件**：`packages/client/src/components/game/PlayerHand.tsx`、`packages/client/src/components/game/drag-select.test.ts`

## 2026-08-14 21:28

### 修复：拖拽框选按可见（露出）区域判定——非最后一张认左侧露出区，最右一张全露可选

**问题**：手牌重叠摆放（下一张 marginLeft -34px 盖住本张右侧 34px），可见区域是左侧露出条（最右一张全露）；但拖拽判定把左 34px 当被盖、按右侧判定，导致：① 轨迹只划过右侧被盖区也误选中（应不选）；② 最右一张只覆盖左侧露出区反而选不中（应全露可选）。

**修复**：提取 `isCardCoveredByDrag(x1,y1,x2,y2,rect,isLastCard,overlapPx)` 纯函数——非最后一张可见右缘 = `right - 34`（露出左侧），最后一张可见右缘 = `right`（全露），轨迹与可见区相交才选中；PlayerHand 的 handleMouseMove 改用该函数判定。

**新增 12 项测试**（drag-select.test.ts：12 项），引擎 675 项 + arena 65 项 + CLI 80 项 + client 41 项 = 861 项通过。

- **影响文件**：`packages/client/src/components/game/PlayerHand.tsx`、`packages/client/src/components/game/drag-select.test.ts`

## 2026-08-14 20:22

### 新增：出牌按钮灰色判定——跟牌张数/牌型不合法、领出不同花色时禁用

**问题**：出牌按钮仅在未选牌时灰色；跟牌张数不对或牌型不符合要求（如对子领出需跟对子）、领出选了不同花色时按钮仍可点，点击后被校验打回（errorMessage）。

**修复**：playable 新增 `canSubmitPlay(selected, hand, trickPlays, trump)`：领出 = 单张或同组（同花色非主 / 全部主牌）；跟牌 = 张数与领出相等且 `validateFollow` 通过。ActionBar 出牌按钮 `disabled={!canSubmitPlay}`（与 0 张同样式），GameTable 传入所选牌/手牌/主牌声明。

**新增 9 项测试**（playable.test.ts：9 项），引擎 675 项 + arena 65 项 + CLI 80 项 + client 29 项 = 849 项通过。

- **影响文件**：`packages/client/src/components/game/playable.ts`、`packages/client/src/components/game/ActionBar.tsx`、`packages/client/src/components/game/GameTable.tsx`、`packages/client/src/components/game/playable.test.ts`

## 2026-08-13 23:54

### 新增：GUI 对局导出增加初始手牌段（扣底后各家 25 张），当前手牌保留

**问题**：调试"AI 建议某张牌"等场景需要开局手牌（如从第 1 墩驱动模拟），但导出只有当前手牌，开局手牌须从"当前手牌 + 已出牌"反推——反推依赖描述完整且易出错（曾出现小王 3 张超张、视角错位等）。

**修复**：① GameState 新增可选字段 `initialHands`（扣底后各家初始手牌）；② 庄家扣底完成的两处（finalizeRevealAndBottom AI 庄 / submitBottomExchange 人类庄）在进入 Playing 时记录各玩家 25 张手牌；③ 导出在"底牌"与"出牌历史"之间增加 `--- 初始手牌 ---` 段（各家 25 张），当前手牌段保留。

**修改 1 项测试**（export-game.test.ts），引擎 675 项 + arena 65 项 + CLI 80 项 + client 20 项 = 840 项通过。

- **影响文件**：`packages/engine/src/types.ts`、`packages/client/src/store/gameStore.ts`、`packages/client/src/components/game/export-game.ts`、`packages/client/src/components/game/export-game.test.ts`

## 2026-08-13 21:46

### 修复：移除中间区域重复的"闲家已得分牌"展示（左上角已有点数分牌行）

**问题**：闲家得分分牌此前已移至左上角（score-display 内一行文字，10/K 在前、5 在后、按花色 SHCD），但中间区域仍保留旧版 point-collection 卡片列表（"闲家已得分牌 (N张):" + CardFace 小卡），两处重复显示。

**修复**：删除 CenterArea 的 point-collection 渲染块及 GameTable.css 对应样式（.point-collection/.point-label/.point-cards），保留左上角唯一展示。

**无新增测试**，引擎 675 项 + arena 65 项 + CLI 80 项 + client 20 项 = 840 项通过。

- **影响文件**：`packages/client/src/components/game/CenterArea.tsx`、`packages/client/src/components/game/GameTable.css`

## 2026-08-13 20:04

### 新增：GUI 跟牌必出牌自动选中锁定 + 同花色不可选置灰（computeMandatoryFollow 集成）

**问题**：唯一可出之外，跟牌时部分牌必出（如领出 3 连对、手牌只有 2 连对 + 两对 → 2 连对必出），同花色内部分牌不可选（领出无单牌时单牌不可选、对数小于理想最短对数的子牌型不可选）——GUI 既不会自动选中必出牌，也不会把不可选牌置灰。

**修复**：① playable.ts 的 computePlayableIds 叠加引擎不可选集合（可点 = computeFollowableCards 排除 disabledIds），新增 computeFollowPlan 返回必出牌 id；② gameStore 新增 lockCards（追加选中 + 锁定，不覆盖用户已选的牌）；③ GameTable 跟牌 effect 由"唯一可出"扩展为"必出牌自动选中锁定"（每墩一次、不因手动选牌跳过、deselect/clear 保留锁定、出牌后释放）；④ 引擎新增 AI 一致性测试——AI 建议出牌必含全部必出牌、不含任何不可选牌（例 3/4/5、理想降级、2 连对 + 独立对 + 单 五个场景）；⑤ 模拟器（seed 42）2 局 53 断言 0 失败验证交互不卡死。

**新增 3 项测试**（playable.test.ts：3 项）

- **影响文件**：`packages/client/src/components/game/playable.ts`、`packages/client/src/components/game/GameTable.tsx`、`packages/client/src/store/gameStore.ts`、`packages/client/src/components/game/playable.test.ts`、`packages/engine/src/__tests__/mandatory-follow.test.ts`

### 修复：computeMandatoryFollow 单张领出误锁对子（classify single 的 pairCount 占位）

**问题**：classify 对单张领出的约定 pairCount=1（占位），computeMandatoryFollow 的"领出含单牌"判断（leadLen > 2×对数）因此误判 false，单张领出被当作"全对领出"处理 → 理想跟牌把级牌对（如 S-2×2）锁为必出 → GUI 选中 3 张、出牌被拒（模拟器 r1 暴露：吊主单张 + 手牌一对级牌）。

**修复**：按牌型类型特判——type === 'single' 时直接返回无必出无不可选（跟牌自由）。

**新增 2 项测试**（mandatory-follow.test.ts：2 项）

- **影响文件**：`packages/engine/src/following/index.ts`、`packages/engine/src/__tests__/mandatory-follow.test.ts`

### 修复：AI 拖拉机跟牌匹配失败时拆开拖拉机出非法组合

**问题**：AI 跟拖拉机领出（如 3 连对）而手牌只有更短拖拉机（如 2 连对）时，tryMatchTractorSlots 找不到足够长的拖拉机返回 null → 落入"垫对子"分支把拖拉机拆成对子出牌（1010+99+77 跟 3 连对）→ validateFollow 拒绝（"must play a tractor with 2 or more pairs"），AI 建议出牌不合法且缺必出的 2 连对（AI 一致性测试捕获）。

**修复**：tryMatchTractorSlots 在无 ≥req 拖拉机时降级取最长的可用拖拉机（与 computeIdealFollow 的 closest-shorter 一致）+ 对子优先填充，组合恒合法；移除"拆拖拉机"路径。

**新增 5 项测试**（mandatory-follow.test.ts：5 项），引擎 675 项 + arena 65 项 + CLI 80 项 + client 20 项 = 840 项通过。

- **影响文件**：`packages/engine/src/ai/helpers.ts`、`packages/engine/src/__tests__/mandatory-follow.test.ts`

## 2026-08-13 00:24

### 新增：引擎部分必出跟牌计算——computeMandatoryFollow 返回锁定（必出）与不可选（置灰）牌 id

**问题**：唯一可出之外，跟牌时部分牌必出（例 3：领出 3 连对、手牌只有一套 2 连对 + 两对 → 2 连对必出），同花色内部分牌不可选（领出无单牌时单牌不可选、对数小于 Ideal 最短对数的子牌型不可选），GUI 无法自动选中与置灰。

**修复**：following 新增 `computeMandatoryFollow(hand, leadCards, config)` → `{ lockedIds, disabledIds }`。流程：组牌张数 ≤ 领出 → 同花色全锁；唯一可出（isOnlyLegalPlay）→ 锁唯一组合（qualifies 对子；单领出锁 1 张），其余同花色不可选；否则手牌总对数 == Ideal 总对数 → 所有对必出、单牌自由（理想降级时张数缺口由单牌填充）；手牌总对数 > Ideal → 循环 k=1..n 递增找首个 l1(k)==l2(k) 锁对数 ≥ k 的子牌型，领出含单牌 → 无不可选，否则单牌不可选 + 对数 < Ideal 最短对数的子牌型不可选。子牌型 = detectTractors 最大不重叠连续块 + 独立对牌。例 3（2 连对必出）、例 4（主牌红桃2+AAKK 3 连对必出、44 不可选）、例 5 修正版（4 连对 + 一对，无必出无不可选）均验证通过。

**新增 14 项测试**（mandatory-follow.test.ts：14 项）

- **影响文件**：`packages/engine/src/following/index.ts`、`packages/engine/src/__tests__/mandatory-follow.test.ts`

### 修复：detectTractors 跨组链合并顺序致 3 连对漏检；isOnlyLegalPlay 理想降级误判唯一

**问题**：① mergeChains 以先出现的链为锚，跨组链（副级牌 2 + 主花色 A）排在同花色链之后，无法吸收共享尾对的主花色链（副级牌2+A 与 A+K 共享 AA）→ 以跨组为基底的 3 连对（例 4 的红桃2+AA+KK）识别不出，computeIdealFollow 随之降级。② isOnlyLegalPlay Rule 3b 只比对子总数：理想跟牌降级（minTotalPairs < 领出对数）时，张数缺口由单牌自由填充 → 组合不唯一却判为唯一，会把不在组合中的对子误锁。

**修复**：① detectTractors 将 crossGroup 链前置为合并锚链（先于同花色链 push）；② Rule 3b 唯一判定增加张数条件——2 × idealTotal == 领出张数（缺口由单牌填充即不唯一）。

**新增 2 项测试**（pattern.test.ts：1 项 + following.test.ts：1 项），引擎 668 项 + arena 65 项 + CLI 80 项 + client 17 项 = 830 项通过。

- **影响文件**：`packages/engine/src/pattern/index.ts`、`packages/engine/src/following/index.ts`、`packages/engine/src/__tests__/pattern.test.ts`、`packages/engine/src/__tests__/following.test.ts`

## 2026-08-09 21:20

### 新增：GUI 交互完善——NT 大王/小王区分、跟牌张数分母、分牌展示、调试菜单扩展（手牌/底牌/历史/记牌器）、唯一可出自动选中锁定、庄家查看底牌

**问题**：无主不区分大王/小王；跟牌按钮不显示应出张数；左上角墩数显示 /25 分母（一局不一定是 25 墩）；闲家得分只有数字没有分牌；调试菜单只有导出；人类庄家无法查看底牌；唯一可出时仍需手动选牌；建议出牌与回看上轮分两行。

**修复**：① NT 区分——strength≥4 大王（红 NT）/≤3 小王（黑 NT），亮主按钮与主牌指示均区分；② 建议出牌（调试）+ 回看上轮合并一行，与跟牌/重选对齐；③ 跟牌按钮显示"跟牌（已选/应出 张）"；④ 导出按钮在调试菜单关闭时重置为"导出"（onToggle）；⑤ 拖拽多选只认露出部分（手牌 overlap 被盖的左 34px 不计）；⑥ 回看上轮无历史时提示"暂无历史墩"；⑦ 墩数去掉分母；⑧ 左上角闲家得分显示分牌——一行 5 张，10/K 档在前、5 在后、同档按花色 SHCD（实测 `K♥10♥K♣K♦K♦10♦10♦5♣5♣5♦`=85 分匹配）；⑨ 调试菜单新增 其他玩家手牌（二级：玩家列表）、底牌（非庄家可见）、历史出牌、记牌器（无主，移植 CLI showOneTracker，二级：玩家视角），全部文字输出；⑩ 人类庄家增加"查看底牌"按钮（非调试模式可用，弹层显示 8 张底牌）；⑪ 非最后一墩且唯一可出（引擎 isOnlyLegalPlay）→ 自动选中并**锁定不可放下**（deselect/clear 均保留，出牌后释放；最后一墩自动打保留）——实测 seed 42/7/123 自动选中 4/2/1 张且点击不取消。

**无新增测试**，引擎 652 项 + arena 65 项 + CLI 80 项 + client 17 项 = 814 项通过。

- **影响文件**：`packages/client/src/store/gameStore.ts`、`packages/client/src/components/game/GameTable.tsx`、`packages/client/src/components/game/GameTable.css`、`packages/client/src/components/game/CenterArea.tsx`、`packages/client/src/components/game/PlayerHand.tsx`、`packages/client/src/components/game/ActionBar.tsx`、`packages/client/scripts/lib/driver.ts`

## 2026-08-09 20:05

### 修复：GUI 显示细节——主牌对子双花色符号、不可选牌字体半透明且悬停无效果、回看上墩改文字一行

**问题**：① 对子亮主时主牌仍显示单个花色符号（如 ♠ 2，应为 ♠♠ 2）；② 不可选牌视觉上区分度不足（grayscale 灰化不明显），且悬停时仍会上浮（hover 效果未对 disabled 屏蔽）；③ 回看上墩渲染为卡片列表（每行一人），非"文字一行按出牌顺序"。

**修复**：trump-indicator 从 `gameState.reveals` 末条取 strength——对子亮主（strength≥2 且花色匹配）显示双花色符号（实测 seed 9："♠ 2 (对)" → `主牌:♠♠ 2`）；不可选牌改为**牌面不透明 + 仅字体/花色符号 opacity 0.3**（`.card.disabled:hover` 取消 transform/shadow，悬停无任何效果，实测 hover 后 transform=none）；回看上墩改为文字一行按出牌顺序从左到右（`AI-3K♥ K♥→AI-49♥ Q♥→玩家14♥ 4♥→AI-2👑A♥ A♥得分: 20`，赢家 👑 高亮）。

**无新增测试**，引擎 652 项 + arena 65 项 + CLI 80 项 + client 17 项 = 814 项通过。

- **影响文件**：`packages/client/src/components/game/CenterArea.tsx`、`packages/client/src/components/game/GameTable.css`、`packages/client/src/components/cards/CardFace.css`

## 2026-08-09 18:35

### 修复：模拟点击日志带坐标与组件名；computeFollowableCards 甩牌全对不足时降级可点（模拟整场发现）

**问题**：① 模拟器点击日志无坐标与组件信息，无法核对点击位置；② 模拟完整一场（seed 42）在第 12 局第 6 墩失败——领出为甩牌 2 对（♥ 对 + ♣ 对）时，手牌 ♣ 组只有 1 对，`computeFollowableCards` 的"lead 全对 → 仅对子牌可点"未考虑手牌无法匹配时的降级（标准规则允许垫同张数近似组合，validateFollow 的 computeIdealFollow 本就允许），UI 可点集合过窄导致模拟器无合法组合可出（"must play 4 cards"）。

**修复**：safeClick 每次点击输出 `click: [组件] @(x,y)`（box 中心坐标，stderr 实时落盘）；`computeFollowableCards` 的 lead 全对分支增加"手牌对子/拖拉机总量 ≥ lead 需求"判断——足够时仅对子牌可点，不足时组牌全可点（可垫近似组合）。**seed 42 完整一场复测：31 局 match over（14:8），684 项断言全绿，1614 次点击日志（全部在画布内），83 次调试菜单试用，exit 0**。

**新增 2 项测试**（followable.test.ts：2 项），引擎 652 项 + arena 65 项 + CLI 80 项 + client 17 项 = 814 项通过。

- **影响文件**：`packages/engine/src/following/index.ts`、`packages/engine/src/__tests__/followable.test.ts`、`packages/client/scripts/lib/driver.ts`、`packages/client/scripts/ui-player.ts`

## 2026-08-09 18:01

### 新增：GUI 交互与显示完善——引擎可出牌集合、调试菜单右上角、墩结算融入中央、拖拽选牌、最后一墩自动出、局末底牌倍率

**问题**：初始界面（setup 面板）不在画布中央（重写 App 时丢失居中容器）；调试菜单在右下角且不可选中（debug-bar overflow 裁切）；墩结算新开独立框挤压中央区；跟对子/拖拉机时非对牌仍可选（playable 简化花色规则与引擎不一致）；回看上轮藏在调试菜单里、非调试模式不可用；不可选牌半透明（opacity 0.5）不可辨识；手牌只能逐张点击、无法拖拽多选；最后一墩人类跟出仍需手动确认；局末底牌不显示抠底倍率（庄家保底时未归零）。

**修复**：恢复 `.app-container` 居中容器（setup 面板回到画布中央，实测 x=430/552）；调试菜单移到画布右上角（absolute，展开不覆盖手牌），回看上轮独立按钮常驻居中（非调试模式也提供），建议出牌保持调试模式；墩结算不再新开框——沿用四方位布局在中央格显示"赢家 👑 · N 分"（`settled-center`）；引擎新增 `computeFollowableCards`（返回能出现在某合法跟牌组合中的牌，与 validateFollow 同口径：缺门/组牌不足 null 全可点、恰等仅组牌、全对 lead 仅对子/拖拉机牌），client playable 委托引擎；不可选牌改为不透明灰（grayscale 替代半透明）；手牌支持拖拽框选（轨迹矩形覆盖的牌全部选中，单击不误吞——仅真位移后抑制 click）；最后一墩（跟出张数 == 出牌前手牌数，非领出）停留 1 秒自动打出全部手牌（seed 7 实测自动触发）；局末中央展示底牌 + "底牌 N 分 ×倍率"（闲家抠底用引擎 multiplier、庄家保底显示 ×0）；ui-player 以 15% 概率展开调试菜单随机点功能（导出/AI 日志）后关闭再出牌，验证菜单不覆盖手牌。

**新增 12 项测试**（followable.test.ts：12 项），引擎 650 项 + arena 65 项 + CLI 80 项 + client 17 项 = 812 项通过。

- **影响文件**：`packages/engine/src/following/index.ts`、`packages/engine/src/__tests__/followable.test.ts`（新）、`packages/client/src/components/game/playable.ts`、`packages/client/src/App.tsx`、`packages/client/src/components/game/GameTable.tsx`、`packages/client/src/components/game/GameTable.css`、`packages/client/src/components/game/CenterArea.tsx`、`packages/client/src/components/game/PlayerHand.tsx`、`packages/client/src/components/cards/CardFace.css`、`packages/client/src/components/game/SetupPanel.tsx`、`packages/client/scripts/ui-player.ts`

## 2026-08-09 17:04

### 修复：ui-player 进度日志实时落盘与 round_end 可靠捕获——stderr 输出、页面内 subscribe hook、轻量轮询

**问题**：① Node 17 下 stdout 重定向到文件有块缓冲，每局进度日志不实时落盘（后台跑完整一场时无法实时查看进度）；② 外部轮询（80ms 全量/15ms 轻量）都观察不到 round_end 状态——speed 高时 startNewRound 延迟 tick(3000) 被压缩到 ~100ms，CDP evaluate 在浏览器主线程排队错过整个窗口，导致每局结算记录缺失、转局断言从未执行、maxRounds 完成条件永不满足；③ 全量 DOM 快照每 15ms 轮询会占满页面主线程，游戏定时器饥饿。

**修复**：进度/结果日志全部改走 stderr（同步无缓冲，实时落盘）；页面内注入 zustand `subscribe` hook（回调在 store set 内同步执行，不丢状态）在 phase 变为 round_end 瞬间捕获完整结算快照（`__POKER_LAST_ROUND_END__`），模拟器读取 hook 记录每局结算并触发转局断言与完成条件；主循环改为轻量轮询（每 15ms 只读 phase/roundNumber 等字段，~1ms），仅在墩推进/局结束/人类回合时做全量快照；阶段动作（亮主/扣底/出牌路径）加 stderr 实时日志。**seed 42 实测完整一场：31 局，match over（庄家队 A=14 打赢闲家队 8），680 项断言全绿，exit 0**——32 行进度日志全部实时可见，31 局转局断言全部执行。

**无新增测试**，引擎 638 项 + arena 65 项 + CLI 80 项 + client 17 项 = 800 项通过。

- **影响文件**：`packages/client/scripts/ui-player.ts`

## 2026-08-09 16:25

### 修复：ui-player 模拟点击跑完竞技场完整一场（2→A，31 局）——matchOver 完成条件、--speed 参数、每局日志

**问题**：模拟器限定 `--max-rounds` 时，庄家队打到 A 级打赢（matchOver，不再开新局）后主循环完成条件（局数达到上限）永不满足，死等 1 小时超时；完整一场平均 ~35 局，默认 speed=8 太慢；每局日志无等级信息，诊断困难。

**修复**：matchOver（`st.matchOver`）时无条件结束并打印 `match over (team won at round N)`；新增 `--speed N` 参数（AI 回合/发牌速度缩放，默认 8）；每局 ended 日志补充 `level` 与两队等级。**用 seed 42 实测跑完完整一场：31 局，庄家队（A=14）打赢闲家队（8），1221 项断言全绿，exit 0**——覆盖亮主/反主、扣底（33 选 8 + 扣主警告）、跟对子/拖拉机/甩牌、结算轮转、A 级胜出全流程。

**无新增测试**，引擎 638 项 + arena 65 项 + CLI 80 项 + client 17 项 = 800 项通过。

- **影响文件**：`packages/client/scripts/ui-player.ts`

## 2026-08-09 14:33

### 新增：GUI 固定画布 1280×720——窗口过小警告、布局按画布重排、调试越界检查与人类模拟器

**问题**：组件位置随窗口自适应不确定，小窗口无提示且部分功能不可用；座位扇子（8 张背面卡 204px）超出 140px 座位列宽、扣底 33 张手牌超出 1280 宽；跟对子/拖拉机时 UI 只允许选 lead 花色，与引擎"组牌不足必须全出+任意填"规则不一致，用户选不满张数无法出牌。

**修复**：固定画布 1280×720 绝对居中（大屏保持绿色桌布留白），窗口任一边小于画布时显示警告横幅（"超出画布区域不可见/不可点击，请放大窗口"）；布局改为固定高度分配（顶部 58px / 中央 ~396px / 消息 24px / 面板 48px / 手牌 164px），CenterArea 内部子块限高滚动；座位扇子 overlap -40px、手牌 -34px；ActionBar 补 data-testid；调试基建升级——ui-dump 默认 1280×720 视口、新增 --viewport/--resize 参数与 bounds 越界检查段（被滚动容器裁切的元素不算画布越界）、ui-smoke 每墩断言所有元素在画布内 + 小视口警告横幅断言；新增 ui-player 人类模拟器——真实 page.click 驱动完整对局（亮主/扣底/出牌/结算/轮转），每墩确定性随机走"建议出牌"或"手动选牌"路径，出牌决策以 UI 可点集合为约束（组合搜索偏好 AI 决策的合法组合）；playable.ts 与引擎 validateFollow 规则对齐（组牌数 < lead 张数全可点、相等/更大仅组牌）。

**新增 3 项测试**（playable.test.ts：3 项），引擎 638 项 + arena 65 项 + CLI 80 项 + client 17 项 = 800 项通过。

- **影响文件**：`packages/client/src/components/WindowSizeWarning.tsx`（新）、`packages/client/src/App.tsx`、`packages/client/src/styles/global.css`、`packages/client/src/components/game/GameTable.css`、`packages/client/src/components/game/playable.ts`、`packages/client/src/components/game/playable.test.ts`、`packages/client/src/components/game/ActionBar.tsx`、`packages/client/scripts/ui-player.ts`（新）、`packages/client/scripts/ui-dump.ts`、`packages/client/scripts/ui-smoke.ts`、`packages/client/scripts/lib/driver.ts`

## 2026-08-09 12:50

### 修复：GUI 布局与显示——亮主玩家、调试菜单右上角、出牌方位布局、发牌提速、墩结算不占位

**问题**：亮主面板不显示亮主玩家；调试菜单居中且点开挤压布局；建议出牌藏在菜单里；发牌 18 秒过慢；AI 已出牌在座位旁与中央重复显示两次；候选牌上移被截断；当前墩纵向列表不贴近玩家方位；玩家1大时本墩结算不消失挤出手牌区。

**修复**：亮主面板显示"XX 亮主: 主牌（可反主）"；🔧 调试菜单移到右上角（absolute，点开不挤压布局），建议出牌独立按钮居中（去掉"（直接选中）"）；发牌每张 180→120ms（约 12 秒发完）；移除座位旁 playedCards（已出牌统一中央显示）；候选牌容器加 padding-top 防截断；当前墩改为四方位布局（上/左/右/下对应玩家，没出就空着）；轮到人类时清除 settledTrick + 限高 150px 滚动，防手牌被挤出。

**新增 0 项测试**，引擎 638 项 + arena 65 项 + CLI 80 项 + client 14 项 = 797 项通过。

- **影响文件**：`packages/client/src/components/game/GameTable.tsx`、`packages/client/src/components/game/CenterArea.tsx`、`packages/client/src/components/game/PlayerSeat.tsx`、`packages/client/src/components/game/GameTable.css`、`packages/client/src/store/gameStore.ts`

## 2026-08-09 11:37

### 修复：GUI 调试菜单与导出——折叠菜单（含 AI 日志）、一键复制对局信息

**问题**：调试按钮平铺挤压界面；无法便捷导出对局信息供复盘。

**修复**：调试区改为折叠菜单（🔧 调试，含 回看上轮/建议出牌/导出/AI 日志，菜单内容 40vh 滚动）；新增导出按钮——点击将本局亮主信息、底牌、历史出牌、当前墩、所有玩家手牌以 CLI 紧凑格式复制到剪贴板（新增 `export-game.ts` 格式化纯函数）。

**新增 2 项测试**（export-game.test.ts：2 项），引擎 638 项 + arena 65 项 + CLI 80 项 + client 14 项 = 797 项通过。

- **影响文件**：`packages/client/src/components/game/export-game.ts`（新）、`packages/client/src/components/game/export-game.test.ts`（新）、`packages/client/src/components/game/GameTable.tsx`、`packages/client/src/components/game/GameTable.css`

## 2026-08-09 11:27

### 修复：GUI 亮主流程——发牌中可亮主/反主，亮主即确认，3 秒自动确认

**问题**：亮主面板只在发牌完成后显示（发牌中无法亮主/反主）；人类亮主/反主后仍需点"确定"；无操作时没有自动确认，人类不点就永久停等。

**修复**：亮主面板在发牌中（Dealing）即显示，可随时亮主/反主（发牌中 AI 后续仍可反）；亮主/反主即确认——Revealing 阶段点亮主按钮直接进入扣底；能亮/反但没点 → 3 秒后自动确认；不能亮/反 → 1 秒后自动确认（无需人类操作）；面板移除"确定"按钮，空选项时显示等待提示。humanReveal 支持 Dealing 阶段。

**新增 0 项测试**，引擎 638 项 + arena 65 项 + CLI 80 项 + client 12 项 = 795 项通过。

- **影响文件**：`packages/client/src/components/game/GameTable.tsx`、`packages/client/src/store/gameStore.ts`、`packages/client/src/store/gameStore.test.ts`

## 2026-08-09 11:07

### 修复：GUI 交互——灰色禁选、建议直接选中、回看 5 秒、第四家停顿、手牌固定、日志滑动

**问题**：不符合规则的牌仍可选中；提示与建议出牌是两个按钮且不选中候选牌；上轮回看无自动关闭；第四家出牌瞬间被下一墩覆盖（trickPlays 清空即消失）；中间内容挤压手牌区；AI 日志过高挤压界面。

**修复**：新增 `computePlayableIds` 纯函数（领出全可选/跟牌同花色限定/吊主有主必出主/缺门全可选），不符合规则的牌灰色不可选；建议出牌按钮合一并直接选中候选牌；上轮回看 5 秒后自动关闭；新增墩结算显示（settledTrick：第四家出牌后保留上一墩到下一墩第一张牌出现，含👑赢家与得分）；手牌区 `flex-shrink: 0` 固定；AI 日志压缩为 120px 滑动窗口。

**新增 8 项测试**（playable.test.ts：5 项，gameStore.test.ts：3 项），引擎 638 项 + arena 65 项 + CLI 80 项 + client 12 项 = 795 项通过。

- **影响文件**：`packages/client/src/components/game/playable.ts`（新）、`packages/client/src/components/game/playable.test.ts`（新）、`packages/client/src/components/game/GameTable.tsx`、`packages/client/src/components/game/PlayerHand.tsx`、`packages/client/src/components/game/CenterArea.tsx`、`packages/client/src/components/game/GameTable.css`、`packages/client/src/store/gameStore.ts`、`packages/client/src/store/gameStore.test.ts`

## 2026-08-09 10:21

### 修复：GUI 信息显示——AI 日志命名、庄家显示、发牌进度、得分左上角

**问题**：AI 日志显示内部编号 P1-P4（应为 玩家1/AI-2/AI-3/AI-4）；主牌指示无庄家信息；发牌进度分母为 100（应为本地手牌 25）；闲家得分在中央、字号偏大挤压界面。

**修复**：AI 日志改按 `players[i].name` 显示（玩家1/AI-2/AI-3/AI-4）；主牌指示新增"庄家: X"（data-testid=declarer-label）；发牌进度改 `发牌中... N/25`（本地玩家手牌数）；闲家得分固定左上角（absolute 12,8、12px、data-testid=score-display）；上轮回看字号小一号（12px）。

**新增 0 项测试**，引擎 638 项 + arena 65 项 + CLI 80 项 + client 4 项 = 787 项通过。

- **影响文件**：`packages/client/src/store/gameStore.ts`、`packages/client/src/components/game/GameTable.tsx`、`packages/client/src/components/game/CenterArea.tsx`、`packages/client/src/components/game/GameTable.css`

## 2026-08-09 09:37

### 新增：提取历史基线 ai-0808（08-08 16:09 快照）

**问题**：当前 ai 在 08-08 16:09 后做了第四家不盖过、NT 垫牌保留王等策略修复，该时刻的策略（README 中 Elo 1012 的测量对象）需要冻结为基线用于对比。

**修复**：提取 08-08 16:09 的 ai/ 完整树（14 文件）为 `packages/engine/src/ai-0808`，注册引擎命名空间导出（`ai0808`）与竞技场策略（`--strategy-a/b ai-0808`），新增合法性测试（无中止、无验牌回退）。README 基线列表与 Elo 表更新：1012 归 `ai-0808`，当前 `ai` 标注待重测。ai-0808 的 helpers.ts 同步死代码清理（行为与快照一致，仅消除 TS2367）。

**新增 1 项测试**（historical-strategies.test.ts：1 项），引擎 638 项 + arena 65 项 + CLI 80 项 + client 4 项 = 787 项通过。

- **影响文件**：`packages/engine/src/ai-0808/`（新）、`packages/engine/src/index.ts`、`packages/arena/src/strategies.ts`、`packages/arena/src/__tests__/historical-strategies.test.ts`、`README.md`

## 2026-08-09 00:05

### 修复：NT 无主垫牌垫掉小王——级牌4是最小主牌应优先垫

**问题**：4NT 无主场景（用户反馈）：玩家1领对大王，AI-3/AI-4 跟牌时垫出小王+级牌4，而手牌还有多余的级牌4可垫。无主时主牌只有王与级牌（无普通主牌），级牌4是**最小**主牌，垫小王属浪费强牌。

**修复**：`discardSort` 的"级牌排后"规则（意图保留常主）仅在有主花色时生效——NT 无主（`trumpSuit === null`）时跳过该规则，按牌面等级升序垫牌（级牌4先于小王）。有主场景行为不变。

**新增 2 项测试**（ai-follow.test.ts：2 项），更新 arena A==A 镜像值（221→206，NT 垫牌策略改变对局走向），引擎 638 项 + arena 64 项 + CLI 80 项 + client 4 项 = 786 项通过。

- **影响文件**：`packages/engine/src/ai/utils.ts`、`packages/engine/src/__tests__/ai-follow.test.ts`、`packages/arena/src/__tests__/arena-e2e.test.ts`

## 2026-08-08 22:44

### 修复：第四家队友已大不盖过——加分优先，没分出最小（不局限吊主）

**问题**：第四家且队友已大（tmWin）时，多处跟牌路径仍"盖过队友"：单张吊主 `hasPoints` 无条件出最大主牌（用户场景：方块主 level 2，手牌 H2 级牌/DA/DJ 全大于队友 D9，建议出级牌 H2 浪费最强主牌）；拖拉机/对子分支第四家找不到最小匹配时去找能盖的组合盖队友；NT 单张同样缺"不盖"逻辑。违反"队友已大不需要盖过"原则。

**修复**：统一原则（第四家 tmWin，吊主与领副通用）：① 加分优先——手牌有分牌出最小分牌（不盖过更好）；② 没分可加 → 出最小的不盖过的主牌/副牌（垫，让队友赢）；③ 手牌全部大于 currentMax（被迫盖）→ 出最小能盖的，保留大牌。覆盖 7 处：follow-trump.ts 单张吊主、吊主拖拉机（不找盖）、吊主对子（不降序、不找盖对）、NT 单张；follow-offsuit.ts 跟副拖拉机、跟副对子。跟副单张原有"加分/避分"逻辑已符合，未动。用户场景修复后出 DJ（保留 H2 级牌与 DA）；有分牌场景（队友 A 大、手牌 SK）出 SK 加分且不盖。

**新增 2 项测试**（ai-follow.test.ts：2 项），更新 1 项旧断言（盖队友→垫最小）+ arena A==A 镜像值（214→221，第四家策略改变对局走向），引擎 636 项 + arena 64 项 + CLI 80 项 + client 4 项 = 784 项通过。

- **影响文件**：`packages/engine/src/ai/follow-trump.ts`、`packages/engine/src/ai/follow-offsuit.ts`、`packages/engine/src/__tests__/ai-follow.test.ts`、`packages/arena/src/__tests__/arena-e2e.test.ts`

## 2026-08-08 20:10

### 修复：引擎类型检查全绿，`npm run build` 首次完整通过

**问题**：引擎 `tsc --noEmit` 报 63 个类型错误——① `ai/helpers.ts` 的 `mode === 'forbid'` 比较：本函数内 mode 仅产生 avoid/open/add/full，第一个比较后 TS 收窄使 'forbid' 永远不可达（TS2367）；② 62 个测试文件错误：引擎类型重构后 `createCard('S', ...)`/`pair('H')` 等仍用字符串字面量传 `CardSuit` 参数。这些错误使引擎 build 与根 `npm run build`（tsc && vite build）一直失败。

**修复**：helpers.ts 删除死代码比较（forbid 仅来自 follow-offsuit 的 fillMode，此处不可能出现），注释注明口径；测试文件改用枚举 `Suit.Spades/Hearts/Clubs/Diamonds` 与 `SpecialSuit.Joker`（ai-follow.test.ts 41 处、round-outcome.test.ts 17 处、revealing.test.ts 4 处）。行为零变化，`npm run build` 完整通过。

**新增 0 项测试**，引擎 634 项 + arena 64 项 + CLI 80 项 + client 4 项 = 782 项通过。

- **影响文件**：`packages/engine/src/ai/helpers.ts`、`packages/engine/src/__tests__/ai-follow.test.ts`、`packages/engine/src/__tests__/round-outcome.test.ts`、`packages/engine/src/__tests__/revealing.test.ts`

## 2026-08-08 19:23

### 新增：client store 单测（种子局全流程/亮主等待/33 张扣底/matchOver 停局）

**问题**：GUI 的 store 编排逻辑（发牌/亮主/扣底/结算/轮转）无任何自动化测试，回归只能靠 ui-smoke 浏览器断言。

**修复**：client 新增 vitest 配置与 `gameStore.test.ts` 4 项测试（fake timers + mock dev 参数锁定 seed=42）：①4 AI 种子局完整打到 RoundEnd（得分 145 与 smoke 已知结果一致、甩牌局 17 墩提前耗尽）；②有人类时亮主阶段等待人工操作不自动 finalize；③人类亮无主顶庄 → 33 张选 8 扣底 → 25 张出牌；④庄家 A 打赢 → matchOver 停局不再续局。dev.ts 增加非浏览器环境容错。

**新增 4 项测试**（gameStore.test.ts：4 项），引擎 634 项 + arena 64 项 + CLI 80 项 + client 4 项 = 782 项通过。

- **影响文件**：`packages/client/vitest.config.ts`、`packages/client/src/store/gameStore.test.ts`、`packages/client/src/dev.ts`

## 2026-08-08 19:15

### 修复：GUI 可玩——store 编排重写（亮主/扣底/结算/轮转）+ 引擎甩牌早结束

**问题**：client 有多处致命缺陷——① finalizeReveal 后 phase 停在 BottomExchange 从未置 Playing，第一局发完即卡死；② 人类扣底面板条件 `hand.length===33` 永不成立（底牌从未并入人类手牌）；③ 人类亮主只有 1.5 秒窗口且被自动 finalize 抢跑；④ 局间升级/庄家轮转是近似实现（dealerIndex 不存在、未用 computeRoundOutcome 口径）；⑤ 引擎 RoundEnd 只看 `tricksPlayed>=25`，甩牌局单墩多张时手牌提前耗尽仍要求出牌 → AI 空手牌卡死（GUI 种子局第 17 墩复现，CLI 同样会触发）。

**修复**：
- 引擎：`advanceAfterPlay` 的 RoundEnd 判定增加"所有玩家手牌为空"（game/index.ts），新增 round-end-early 测试 2 项。
- client store 重写：finalize/扣底统一走 `finalizeRevealAndBottom`（人类确定 → finalize → AI 庄家 25 张自动扣底 / 人类庄家底牌并入 33 张待选，两分支显式置 `phase: Playing`）；人类亮主面板等待人工操作（不再被抢跑），`humanPassReveal` = 亮主完毕；startNewRound 用引擎 computeRoundOutcome + advanceLevel（必打 K/A）正确升级/轮转/结算 matchOver。
- UI：局末结算面板（大光/小光/保级/上台、底牌翻出×倍数、抠底、胜利屏，与 CLI showRoundResult 同口径）；座位限制（仅南座人类 + 4AI 观战）；观战模式隐藏本地手牌；全组件 data-testid/data-card-id 铺底；玩家命名对齐 `玩家1`/`AI-2`；`?speed=` 参数独立于 auto 生效。
- ui-dump：动作按命令行顺序执行（wait/click 交错）、waitForSelector 防渲染竞态、新增 `--click-testid`。

**新增 2 项测试**（round-end-early.test.ts：2 项），引擎 634 项 + arena 64 项 + CLI 80 项 = 778 项通过。ui-smoke 种子局 359 断言全绿（含双跑指纹一致）。

- **影响文件**：`packages/engine/src/game/index.ts`、`packages/engine/src/__tests__/round-end-early.test.ts`、`packages/client/src/store/gameStore.ts`、`packages/client/src/components/game/GameTable.tsx`、`packages/client/src/components/game/SetupPanel.tsx`、`packages/client/src/components/game/PlayerSeat.tsx`、`packages/client/src/components/game/CenterArea.tsx`、`packages/client/src/components/cards/CardFace.tsx`、`packages/client/src/dev.ts`、`packages/client/scripts/ui-dump.ts`

## 2026-08-08 18:28

### 重构：结算口径下沉引擎（computeRoundOutcome/advanceLevel 唯一来源）

**问题**：上台判定与等级变更口径散落在 CLI（round-result.ts）与 arena（advance-level.ts，必打 K/A 规则）两处，GUI 开发又需要同一口径——继续复刻将是第三份拷贝。

**修复**：`computeRoundOutcome`/`RoundOutcome` 迁入 `packages/engine/src/scoring/round-outcome.ts`，`advanceLevel`/`LEVEL_K`/`LEVEL_A` 迁入 `scoring/advance-level.ts`，经 scoring/index 导出；CLI 与 arena 的源文件改为 re-export shim，行为零变化（两包测试原样通过）。

**新增 18 项测试**（round-outcome.test.ts：9 项，advance-level.test.ts：9 项），引擎 632 项 + arena 64 项 + CLI 80 项 = 776 项通过。

- **影响文件**：`packages/engine/src/scoring/round-outcome.ts`、`packages/engine/src/scoring/advance-level.ts`、`packages/engine/src/scoring/index.ts`、`packages/cli/src/round-result.ts`、`packages/arena/src/advance-level.ts`

## 2026-08-08 18:25

### 新增：无视觉 AI 的 GUI 调试基建（ui-dump/ui-smoke）

**问题**：开发 GUI 时模型不支持图片输入，无法通过截图调试界面；且调试需要可复现的牌局。

**修复**：client 暴露 `window.__POKER_STORE__`（自动化可读完整 GameState）；新增 `?seed=N`/`?auto=1`/`?speed=n` 开发参数（种子化发牌 + 4AI 观战 + 加速）；新增 playwright-core 脚本 `scripts/ui-dump.ts`（驱动系统 Chrome 无头输出 DOM/布局/状态文本 dump，无视觉模型的"眼睛"）与 `scripts/ui-smoke.ts`（种子化逐墩断言 + 同种子双跑指纹比对）。依赖 playwright-core@1.48.2（兼容 Node 17，系统 Chrome channel 免下载）。

- **影响文件**：`packages/client/src/dev.ts`、`packages/client/src/main.tsx`、`packages/client/src/store/gameStore.ts`、`packages/client/scripts/ui-dump.ts`、`packages/client/scripts/ui-smoke.ts`、`packages/client/scripts/lib/driver.ts`

### 修复：client 无法编译（引擎 API 已改名）

**问题**：`packages/client` 引用引擎已不存在的导出（`dealCards`/`getLeadSuit`/`isPointCard`/`cardPoints`）与字段（`dealerIndex`），`tsc --noEmit` 报 8 个类型错误，应用无法加载（浏览器端 vite 编译直接抛错）。

**修复**：映射到现行引擎 API——`getLeadSuit(pattern)` → `PlayedCards.leadSuit` 字段、`isPointCard` → `isPointRank`、`cardPoints` → `cardPointsFromRank`、`dealerIndex` → `trumpDeclaration.declarerIndex ?? declarerIndex`；删除未使用的 `dealCards` 导入；AI 命名对齐 `AI-2`（CLAUDE.md 约定）。client 自身类型检查恢复干净。

- **影响文件**：`packages/client/src/store/gameStore.ts`、`packages/client/src/components/game/CenterArea.tsx`

## 2026-08-08 16:09

### 修复：缺门垫牌全是主牌时理由应为"垫主牌"

**问题**：第 13 墩场景（P2 领 ♥9♥9，P0 第二家手牌全主、无主对不能毙对子），/hint 建议 ♠Q♠A 理由显示"垫牌"——垫出的全是主牌，应显示"垫主牌"（finishTeammateWin 已有此区分，discardNonTrump 缺门路径漏了）。

**修复**：`discardNonTrump` 的 reason base 按垫出牌判定——全部是主牌 → 「垫主牌」，否则「垫牌」（与 finishTeammateWin 的 hasNonTrump 判定一致）。STRATEGY.md 后缀表「垫主牌」语义同步扩展。

**新增 1 项测试**（ai-follow.test.ts：1 项），引擎 614 项 + arena 64 项 + CLI 80 项 = 758 项通过。

- **影响文件**：`packages/engine/src/ai/helpers.ts`、`packages/engine/src/__tests__/ai-follow.test.ts`、`packages/engine/src/ai/STRATEGY.md`

## 2026-08-08 15:48

### 修复：第四家出牌理由恒标注加分/不加分

**问题**：第四家的决策完全围绕加不加分，但多个路径的 reason 缺标注（实测矩阵枚举）：主牌单张队友大盖过、对手大有分盖过（「同花色出大」无后缀）；副牌单张队友大 70 禁分（「同花色出小」）；void 垫牌（「垫牌」）；毙牌盖不过（「盖不过，垫副牌」）；NT 甩主牌多张与拖拉机垫牌（「垫同花色/垫主牌」）——与 short 路径的「（盖不过，不加分）」不一致。

**修复**：第四家各路径 intent 补齐——能盖过：队友大 → 加分（add），对手大 → 抢分（beat_points）；盖不过/禁分/void 垫牌/毙牌盖不过/NT 多张/拖拉机垫 → 不加分（avoid）。fast path（唯一可出/最后 N 张必出）豁免。第二/三家与 lead fallback 行为不变；跨 40 台阶冲分场景维持现状（add 后缀会错标"队友已大"，文案体系未新增冲分后缀）。

**新增 8 项测试**（ai-follow.test.ts：8 项，第四家 reason 恒标注矩阵），引擎 613 项 + arena 64 项 + CLI 80 项 = 757 项通过。

- **影响文件**：`packages/engine/src/ai/follow-trump.ts`、`packages/engine/src/ai/follow-offsuit.ts`、`packages/engine/src/ai/helpers.ts`、`packages/engine/src/__tests__/ai-follow.test.ts`

## 2026-08-08 14:44

### 修复：getCompareKey 兜底顺序漏拖拉机——本可盖毙却垫牌

**问题**：14:29 修复（拖拉机覆盖领出对子时崩溃）的兜底顺序为 `fc.pairs → fc.singles → maxCard(follow)`，跳过了拖拉机成分。当 AI 用「拖拉机+单」盖毙（如 NT 下 小王对+♥11对+♠11，最大 900）对付最大 800 的对方毙牌时，填充后 key 取单张（800）与对方打平，被误判盖不过——**本可盖毙却垫牌**。用户追问"第四家试图用对小王盖毙，但他实际上盖不过"暴露了这一点（原崩溃场景对方有 2 大王，AI 确实盖不过、正确垫牌；但无大王的场景会被误判）。

**修复**：`getCompareKey` throw 分支在 fc.pairs 为空时**先取 fc.tractors 最大牌**（与 matchPattern 的对数折算一致），再 singles、最后 follow 整体兜底。原崩溃场景行为不变（盖不过仍垫牌）。

**新增 1 项测试**（ai-follow.test.ts：1 项，修复前失败——垫牌 [2,3,8,5,5] 而非盖毙），引擎 605 项 + arena 64 项 + CLI 80 项 = 749 项通过。

- **影响文件**：`packages/engine/src/comparing/index.ts`、`packages/engine/src/__tests__/ai-follow.test.ts`

## 2026-08-08 14:29

### 修复：竞技场崩溃——拖拉机覆盖领出对子时 getCompareKey 对空数组求 maxCard

**问题**：`npm run arena -- --pairs 5000 --seed 43 --strategy-b ai-0801` 跑 7000 场后崩溃 `Reduce of empty array with no initial value`（PAIR 3547 复现）。根因：NT 模式（级牌 11），领出 ♠A♠A♠Q♠Q♠K（两对+单甩），玩家 2 用 2 大王+♦11♦11+♣11 全主盖毙；第四家 AI 手上有小王对+♥11对（NT 常主跨组拖拉机），盖毙时 `trumpKill` 把拖拉机当两个独立对选出，`compareTwo` 双方都匹配领出后进入 `getCompareKey`——领出含对（lc.pairs 非空）而 follow 的成分全被拖拉机吞掉（fc.pairs 空）→ `maxCard([])` 崩溃。另：闲家 60 分 + 领出 10 分 = 70 触发禁分（不走加分路径），才走到盖毙崩溃路径。

**修复**：`getCompareKey` throw 分支对空成分兜底——fc.pairs 为空时依次尝试 fc.singles、最后用 follow 整体最大牌（`maxCard(follow)`），不再对空数组求值。该分支仅在拖拉机覆盖领出对（或纯主牌毙）时触发，其余路径行为不变。

**验证**：seed 43 崩溃对决（PAIR 3547）修复后正常（AI 盖不过垫牌）；新增 2 项测试（ai-follow.test.ts：2 项）——修复前均崩溃（空数组 reduce），修复后通过。引擎 604 项 + arena 64 项 + CLI 80 项 = 748 项通过。

- **影响文件**：`packages/engine/src/comparing/index.ts`、`packages/engine/src/__tests__/ai-follow.test.ts`、`packages/arena/src/__tests__/arena-e2e.test.ts`

## 2026-08-08 12:54

### 修复：第三家盖不过主牌单张时垫分牌而非非分牌

**问题**：第三家跟主牌单张、盖不过前两家时（规格第 4 条"出最小主牌且不加分"），实现按有效大小纯排序取最小，把 10 分的主牌垫出（有非分 ♥Q 却出了 ♥10），"不加分"未落实——不加分应参照第二家第 5 条避分优先级（主牌 A 以下非分单先于分单，级牌归"主牌 A 或更大"末类）。

**修复**：`followTrumpLead` 第三家盖不过分支改用避分排序（`discardSort(false)`）选牌——非分主牌先于分牌主牌，级牌后置；reason 仍为「同花色出小（尽量少加分）」。其余分支不变。

**新增 1 项测试**（ai-follow.test.ts：1 项），引擎 602 项 + arena 64 项 + CLI 80 项 = 746 项通过。另同步更新 arena A==A 冒烟精确断言（224 → 214——本修复改变了 seed 42 对局走向）。

- **影响文件**：`packages/engine/src/ai/follow-trump.ts`、`packages/engine/src/__tests__/ai-follow.test.ts`、`packages/engine/src/ai/STRATEGY.md`

## 2026-08-07 19:27

### 归档移除基线策略 ai-0707 / ai-0712 / ai-0726

**移除**：删除三个已归档基线策略的完整目录（`packages/engine/src/ai-0707/`、`ai-0712/`、`ai-0726/`），引擎 `index.ts` 导出、竞技场适配器与 `strategyByName` 条目同步移除；`historical-strategies.test.ts` 删除对应 3 项合法性测试。竞技场默认策略 B 从 `ai-0726` 改为 `ai-0801`（现存最近基线）。README 历史基线列表与选项表移除三项（标注归档），**Elo 表完整保留仅作展示**（`ai-0726` = 988.1、`ai-0712` = 463.6、`ai-0707` = -528.5），`elo-verify.ts` 不受影响（独立数学验证，复跑通过）。

**删除 3 项测试**（historical-strategies.test.ts：3 项），引擎 601 项 + arena 64 项 + CLI 80 项 = 745 项通过。

- **影响文件**：`packages/engine/src/ai-0707/`、`packages/engine/src/ai-0712/`、`packages/engine/src/ai-0726/`（删除）、`packages/engine/src/index.ts`、`packages/arena/src/strategies.ts`、`packages/arena/src/run.ts`、`packages/arena/src/__tests__/historical-strategies.test.ts`、`packages/arena/src/__tests__/progress.test.ts`、`README.md`

## 2026-08-06 23:26

### 新增：竞技场报告指标"胜出时对方平均等级"

**问题**：竞技场报告有胜率与各等级台上/台下胜率，但没有衡量"赢得的对局有多快/多压倒"的指标——同样是 60% 胜率，对方平均被压在第 5 级和第 12 级时含金量完全不同。

**修复**：新增指标"胜出时对方平均等级"——每场我方胜出（庄家 A 级打赢）时记录对方终局等级，累计 Σ对方等级/胜场数。`playMatch` 在 `MatchResult` 增加 `finalLevels`（双方终局等级，封顶平局也记录）；`addMatchOutcome` 增加该参数并累计 `matches.oppLevel`；报告在胜率行下输出（如 `10.5000 (42/4)`）；JSON 导出/检查点随 `toJSON` 自动包含。统计口径与已有 per-level 表一致（L2–L14，A=14）。

**修改 4 处测试断言**（stats.test.ts：3 处，arena-e2e.test.ts：1 处），总数不变：引擎 601 项 + arena 67 项 + CLI 80 项 = 748 项通过。

- **影响文件**：`packages/arena/src/types.ts`、`packages/arena/src/match.ts`、`packages/arena/src/stats.ts`、`packages/arena/src/run-pairs.ts`、`packages/arena/src/run.ts`、`packages/arena/src/__tests__/stats.test.ts`、`packages/arena/src/__tests__/arena-e2e.test.ts`

## 2026-08-06 22:02

### 提取历史基线策略 ai-0802（08-02 21:21）

**新增**：从 git 历史提取 08-02 21:21（分位置跟牌重构提交）时的 `ai/` 完整目录为 `ai-0802`（15 个文件），注册进竞技场（`--strategy-a/b ai-0802`），合法性测试覆盖（pairs 10、11），README 策略列表同步更新。用于 PK 重构效果（与重构前基线 ai-0801 对比）。

**新增 1 项测试**（historical-strategies.test.ts：1 项），引擎 601 项 + arena 67 项 + CLI 80 项 = 748 项通过。

- **影响文件**：`packages/engine/src/ai-0802/`、`packages/engine/src/index.ts`、`packages/arena/src/strategies.ts`、`packages/arena/src/__tests__/historical-strategies.test.ts`、`README.md`

## 2026-08-06 21:30

### 策略：修正加分垫牌优先级与毙牌/盖毙选牌（第三家⑥ + 第四家）

**问题**：实现与规格存在多处偏差——加分垫牌类别缺"副牌分对"两级（非拖拉机/拆拖拉机）细分、主牌分对未限非常主、A 以下主牌非分单/对与常主分单未细分；毙牌各牌型不优先选分牌（有 ♠4 就出 ♠4 不出 ♠5）；盖毙不保证对子槽位盖过对方最大对应子牌型；40 台阶判定只看已得分、不含本墩已出分。

**修复**：
- **加分垫牌（第三家⑥/第四家③）**：`catOf 'add'` 重写为 14 级——副10/副K/副5/副牌分对(非拖拉机，类内10>K>5)/其他非分副/副牌分对(拆拖拉机)/主10·K·5(非常主)/主牌分对(非常主)/A以下主牌非分单/A以下主牌非分对/常主分单/其他主牌(小→大)。副牌分对按是否处于拖拉机中区分（单元标记 inTractor）。
- **毙牌优先选分牌（第四家原则6注）**：第四家身后无人、加分安全——单张毙/多牌毙的对子与填充均分牌优先（10>K>5，级牌除外，同分取小，独立对先于拖拉机对）；第二/三家身后有人可盖毙，保持最小。盖毙单张分最多优先否则最小能盖。
- **盖毙对子（第四家原则6注）**：对子槽位先选能盖过对方最大对应子牌型的（分最多优先，否则最小能盖），其余按分最多、最小；拖拉机槽位同样分最多优先。
- **40 台阶判定**：`attackerNearThreshold` 计入本墩已出分（visibleTrickPoints），与"全力加分能跨过40台阶"规则一致（如 60 分 + 领出 10 分 → 80 台阶触发全力加分）。

**验证**：用户原始场景（毙 ♣A♣A♣J♣J♣K）建议从 ♠6♠6♠K♠K♠3 变为 ♠6♠6♠K♠K♠5——"用分牌盖"落到实处；第二家毙牌三档回归测试保持通过。

**新增 10 项测试**（ai-position-policy.test.ts：5 项，ai-follow.test.ts：5 项），引擎 601 项 + arena 66 项 + CLI 80 项 = 747 项通过。

- **影响文件**：`packages/engine/src/ai/position-policy.ts`、`packages/engine/src/ai/follow-trump.ts`、`packages/engine/src/ai/follow-offsuit.ts`、`packages/engine/src/ai/helpers.ts`、`packages/engine/src/ai/index.ts`、`packages/engine/src/__tests__/ai-position-policy.test.ts`、`packages/engine/src/__tests__/ai-follow.test.ts`

## 2026-08-05 22:50

### 修复：毙牌填充单张分牌优先（落实"用分牌盖"）

**问题**：毙甩牌时注记是"用分牌盖"（beat_points/add），但填充单张按最小有效 rank 选择，完全忽略分牌——实测领出 ♣A♣A♣J♣J♣K 时建议 ♠6♠6 ♠K♠K ♠3，手上有 ♠5（5 分）却填了 ♠3（0 分），意图与行为不一致。

**修复**：`trumpKill` 对子分支的填充排序改为分牌优先：10 分 > K/5 的 5 分，同分取小（保存大牌），无分再按最小。级牌（rank=level）不算分牌——常主只在跨 40 分台阶时出，不作填充优先。对子部分不受影响（hasPoints 时仍反转取大对/分对，4 个主对时 ♥K♥K 仍入选）。

**新增 3 项测试**（ai-follow.test.ts：3 项，等级用 6 使 ♥5 为普通分牌而非级牌），引擎 591 项 + arena 66 项 + CLI 80 项 = 737 项通过。

- **影响文件**：`packages/engine/src/ai/follow-trump.ts`、`packages/engine/src/__tests__/ai-follow.test.ts`

## 2026-08-05 22:13

### 改进：亮主阶段交互——不可亮/反时不提示，可亮/反时只显示可用选项

**问题**：亮主阶段无条件展示完整选项列表（"可以亮主: ♣5(对) -> 草花主 ..."）和提示，即使当前主牌下这些选项全部无效（如当前对子时，对子与单张都不能反），玩家仍需手动回车跳过；提示固定写 S/H/C/D 四种花色，与手牌实际可亮花色脱节。

**修复**：
- 新增 `usableRevealOptions`（手牌选项按反主规则过滤 + 按花色去重，对大小王同花色 null 保留强者）与 `revealHint`（缩写=花色名，如 `C=草花主`）纯函数。
- 不可亮/反（无可用选项）时静默跳过，直接输出亮主结果；可亮/反时提示只列可用选项，如 `亮主? (C=草花主, N=大王无主, 回车跳过): `。
- N 仅在对王可用时出现，并标注所用王对（`N=大王无主` / `N=小王无主`）；同时有对大小王时 N 用对大王亮（strength 4 优先，与 tryReveal 行为一致）。

**新增 7 项测试**（parse.test.ts：7 项），引擎 588 项 + arena 66 项 + CLI 80 项 = 734 项通过。

- **影响文件**：`packages/cli/src/parse.ts`、`packages/cli/src/index.ts`、`packages/cli/src/__tests__/parse.test.ts`

## 2026-08-05 21:53

### 修复：亮主状态显示分不清单张与对子

**问题**：对子亮主时"当前主"只显示一张（AI-3 用 ♥5♥5 亮主却显示 `当前主: ♥5`），单张外观让人误判为单张亮主——单张与对子的反主规则不同（对子只能被更强牌型反），显示歧义会导致玩家做出错误决策。

**修复**：新增 `revealLabel` 纯函数——单张亮主显示 `♥5`，对子亮主显示 `♥5♥5`，对大王/对小王显示 `JOKER JOKER` / `joker joker`（与手牌显示大小写一致），`showRevealStatus` 改用该函数（发牌中与亮主阶段共用）。

**新增 5 项测试**（parse.test.ts：5 项），引擎 588 项 + arena 66 项 + CLI 73 项 = 727 项通过。

- **影响文件**：`packages/cli/src/parse.ts`、`packages/cli/src/index.ts`、`packages/cli/src/__tests__/parse.test.ts`

## 2026-08-05 19:30

### 修复：NT 跟拖拉机领出时拆对出非法牌

**问题**：`followNTTrumpLead` 多张分支的 `neededPairs` 只算 `leadCombo.pairCount`，纯拖拉机领出（如 NT 下对小王 + A级牌对，pairCount=0）时一个对子都不出，把对子拆成单张跟牌（"must play at least 1 pairs"），CLI 全降级失败后对局中止。通过 arena ai-0801 合法性测试中止定位。

**修复**：对子需求 = 独立对子 + 拖拉机包含的对子数（`leadCombo.pairCount + Σ tractors.pairCount`）。

**新增 8 项测试**（revealing.test.ts：7 项——canOverride 反主边界 3 项 + aiTryReveal 4 项；ai-follow.test.ts：1 项 NT 拖拉机跟牌），引擎 588 项 + arena 66 项 + CLI 68 项 = 722 项通过。

- **影响文件**：`packages/engine/src/ai/follow-trump.ts`、`packages/engine/src/__tests__/ai-follow.test.ts`、`packages/engine/src/__tests__/revealing.test.ts`

## 2026-08-04 23:42

### 修复：CLI 各选项非法输入弹警告

**问题**：除人类玩家数量外，其余 CLI 提示对非法输入一律静默处理——存档编号越界静默不加载、续玩墩号非法静默回退、调试模式输入非 y 静默按 n、首局等级花色无法识别静默默认 2 级、继续下一局输入非 n 静默继续。用户无从得知输入被修正或忽略。

**修复**：新增纯函数 `parseYesNo` / `parseSaveChoice` / `parseTrickNumber`（parse.ts），`parseLevelSuit` 增加 `warning` 字段（等级 <2 或 >14 钳制并警告、完全无法识别警告，`NT` 单独出现合法不警告）。CLI 各提示点接入，非法输入统一弹 `⚠️` 黄色警告；指定庄家与亮主的既有无效文案统一为 ⚠️ 样式。

**新增 21 项测试**（parse.test.ts：15 项，parse-level.test.ts：6 项），引擎 580 项 + arena 66 项 + CLI 68 项 = 714 项通过。

- **影响文件**：`packages/cli/src/parse.ts`、`packages/cli/src/parse-level.ts`、`packages/cli/src/index.ts`、`packages/cli/src/__tests__/parse.test.ts`、`packages/cli/src/__tests__/parse-level.test.ts`

## 2026-08-04 23:29

### 修复：人类玩家数量输入超范围时弹警告

**问题**：`人类玩家数量 (0-4, 默认1)` 输入 5 或 -1 时被静默钳制（5→4、-1→0），没有任何说明，用户无从得知输入被修正。

**修复**：解析逻辑抽为纯函数 `parseHumanCount`：有效输入 (0-4) 原样返回；超范围钳制并警告 `⚠️ 输入超出范围 (0-4)，已按 N 处理`；非数字警告 `⚠️ 无效输入，默认 1`；空输入静默取默认 1。

**新增 7 项测试**（parse.test.ts：7 项），引擎 580 项 + arena 66 项 + CLI 47 项 = 693 项通过。

- **影响文件**：`packages/cli/src/parse.ts`、`packages/cli/src/index.ts`、`packages/cli/src/__tests__/parse.test.ts`

## 2026-08-04 23:12

### 修复：扣底重复选牌损坏牌局，出牌失败陷入死循环

**问题**：扣底输入可含重复编号（实测 "22 23 24 25 20 21 18 21"，21 出现两次）——`parseCards` 对重复索引不做校验，返回同一张牌多次："选 8 张"实际只移走 7 张，庄家手牌剩 26 张而非 25 张，总牌数不再守恒；后续 AI 出牌被拒且全部降级失败时，CLI 打印"崩溃, 跳过"后直接 return，本墩永远无法推进，游戏无限循环（实测第 502795 墩仍未结束，而正常对局最多 25 墩）。

**修复**：
- `parseCards` 拒绝重复编号（报 `重复编号: N（同一张牌只能选一次）`）。扣底与出牌共用此解析器，出牌输入的同类问题一并修复（引擎领出/跟牌验证本已拒绝重复牌，但扣底路径由 CLI 手动算牌、绕过引擎验证）。
- AI 出牌被拒的降级链改为：手牌前 N 张 → 暴力搜索任意合法组合（字典序，上限 20 万次）→ 仍失败则抛错终止对局（外层 catch 转储现场），不再静默跳过。

**新增 6 项测试**（parse.test.ts：6 项），引擎 580 项 + arena 66 项 + CLI 40 项 = 686 项通过。

- **影响文件**：`packages/cli/src/parse.ts`、`packages/cli/src/index.ts`、`packages/cli/src/__tests__/parse.test.ts`

## 2026-08-02 23:02

### 提取历史基线策略 ai-0712 与 ai-0719

**新增**：从 git 历史提取早期策略——07-12 23:12 → `ai-0712`、07-19 16:44 → `ai-0719`（完整目录复制，早期"index + 辅助文件"结构），注册进竞技场（`--strategy-a/--strategy-b ai-0712/ai-0719`），合法性测试覆盖，README 策略列表同步更新。

**修复**（提取时发现的历史 bug，最小改动保持策略意图）：
- `ai-0712`：跟对子领出时对子不足（`myPairs.length >= pairCount`）跳过带对分支 → 0 对子非法跟牌（与 08-02 16:06 的 ai/ 同类）；NT 下跟常主对/拖拉机无对子匹配（`followNTTrumpLead` 多张分支只按大小垫最小常主）。
- `ai-0719`：`followOffSuitMulti` 对子分支同款 bug；07-19 16:44 上游编译错误（`shouldAvoid` 未定义、`hasPoints` 类型、`Reveal.cards` 已随 Reveal 类型移除）；NT 记牌器 `possibleTrumps` 由旧 `string[]` 结构适配为当前引擎的 `Record<key, count>` 结构（3 个读取端重写）。

**新增 2 项测试**（historical-strategies.test.ts：2 项），引擎 580 项 + arena 66 项 + CLI 34 项 = 680 项通过。

- **影响文件**：`packages/engine/src/ai-0712/`、`packages/engine/src/ai-0719/`、`packages/engine/src/index.ts`、`packages/arena/src/strategies.ts`、`packages/arena/src/__tests__/historical-strategies.test.ts`、`README.md`

## 2026-08-02 21:21

### 重构：跟牌策略改为分位置决策（第二家/第三家/第四家）

**问题**：原跟牌策略为"牌型驱动"（单张/对子/拖拉机/甩牌 + tmWin + isMaxPattern 判断），与新的分位置规格冲突：第二家避分按领出牌型而非手牌数、第三家加分条件粗糙（甩牌恒加分）、第四家加分优先级缺"非分副牌先于主分"与"非常主"限定、缺 70/75 禁分与 80 防御。

**修复**：按分位置规格重构整个跟牌模块——新增 `ai/position-policy.ts`（跨类别垫牌排序 avoid/open/add/full/forbid、强后续判断、可见分统计、80 防御、拆对跨 40 台阶判定）；`follow-trump.ts`/`follow-offsuit.ts`/`index.ts` 按位置分支重写（第二家手牌数避分与拆对、字面最大盖过、毙牌三档 killMode、第三家领出大不毙与强牌抢权、主牌单 A+ 规则、甩牌内容感知加分、70/75 禁分、第四家 catAdd 优先级与跨 40 全力加分）；`reason.ts` 文案体系不变。NT（无主）逻辑保持原样；快照 ai-0801/ai-0726/ai-0707 不受影响。

**新增 60 项测试**（ai-position-policy.test.ts：22 项、ai-position-follow.test.ts：38 项），引擎 580 项 + arena 64 项 + CLI 34 项 = 678 项通过。

- **影响文件**：`packages/engine/src/ai/position-policy.ts`（新）、`follow-offsuit.ts`、`follow-trump.ts`、`helpers.ts`、`index.ts`、`utils.ts`、`STRATEGY.md`、`__tests__/ai-follow.test.ts`、`__tests__/ai-position-policy.test.ts`（新）、`__tests__/ai-position-follow.test.ts`（新）

## 2026-08-02 16:08

### 竞技场：复制当前策略快照 ai-0801

**新增**：当前 `ai/` 的副本（2026-08-01 快照，含当日修复）作为 `ai-0801`，经 `export * as ai0801` 暴露并注册进竞技场（`--strategy-a/--strategy-b ai-0801`），用于未来策略更新后的对比基线；合法性测试覆盖，README 策略列表同步更新。

**新增 1 项测试**（historical-strategies.test.ts：1 项），引擎 520 项 + arena 64 项 + CLI 34 项 = 618 项通过。

- **影响文件**：`packages/engine/src/ai-0801/`、`packages/engine/src/index.ts`、`packages/arena/src/strategies.ts`、`packages/arena/src/__tests__/historical-strategies.test.ts`、`README.md`

## 2026-08-02 16:06

### 修复：甩牌带对子跟牌时对子不足导致 0 对子非法跟牌

**问题**：竞技场合法性检测发现整场对局中止——跟 5 张甩牌（2 对 + 1 单）时，跟牌者手上有 1 对但少于领出的 2 对，ai 的 `followOffSuitMulti` 因 `myPairs.length >= leadCombo.pairCount` 不成立而跳过"带对子"分支，落到"出最小"产生 0 对子的非法跟牌；两级回退也失败（多张领出无法用单张跟），对局中止。此前 ai-0707 测试中的中止也是同一根因。

**修复**：`followOffSuitMulti` 的对子分支条件放宽为 `myPairs.length > 0`——甩牌含对子时只要有对子就带出（数量不足时用单张填充），与引擎规则（有对子必须带出至少 1 对）一致。

**新增 1 项测试**（ai-follow.test.ts：1 项，level=12 下 S-55 为真副牌对子），引擎 520 项 + arena 63 项 + CLI 34 项 = 617 项通过。

- **影响文件**：`packages/engine/src/ai/follow-offsuit.ts`、`packages/engine/src/__tests__/ai-follow.test.ts`

## 2026-08-02 14:37

### 竞技场：修复升级账本与扣底负数切片两个 bug

**问题**：用户通过升级记录发现——第 8 手闲家 B 上台 2->3 后，第 9 手 B 的等级仍是 2。

**修复**：
- **升级账本记错队伍**：playMatch 用庄家等级调用 `advanceLevel` 并写回庄家的等级桶；闲家上台时升级应作用于闲家队（用闲家自己的等级）。修复后同一对局手 8→9：B 2->3、第 9 手庄家 B 等级 3
- **扣底负数切片**：`tryVoidSuit` 扣绝的门超过 8 张时，`remaining.slice(0, 8 - length)` 的负数 end 会返回大量多余牌，discard 膨胀到 18 张、庄家扣后仅剩 15 张牌导致对局崩溃（升级账本修复改变了等级序列，暴露了这一潜在 bug）。修复：超过 8 张的门不作为扣绝候选；竞技场 playHand 增加防御——扣底非 8 张时回退均匀扣底并计入 errors

**影响**：此前所有竞技场结果（升级节奏、技术指标与胜负）均受等级账本 bug 污染，需重新运行 PK。

**新增 3 项测试**（ai-bottom-strategy.test.ts：2 项；arena-e2e.test.ts：1 项等级账本一致性不变式），引擎 519 项 + arena 63 项 + CLI 34 项 = 616 项通过。

- **影响文件**：`packages/arena/src/match.ts`、`packages/engine/src/ai/bottom-strategy.ts`、`packages/arena/src/__tests__/arena-e2e.test.ts`、`packages/engine/src/__tests__/ai-bottom-strategy.test.ts`

## 2026-08-02 14:12

### 竞技场：新增升级记录查看（--detail-pair）

**新增**：`--detail-pair N` 输出第 N 个对决的镜像两场升级记录后退出——同一小局序数的两场使用同一副牌，可直接对比相同牌局在两套策略下的走向。每行输出：小局序数、庄家（A/B）、策略A等级、策略B等级（均为小局开始时）、闲家得分、升级结果（只显示胜利一方；闲家上台不升级输出 x->x；庄家在 A(14) 打赢输出 x->胜出）。

**新增 5 项测试**（upgrade-log.test.ts：5 项），引擎 517 项 + arena 62 项 + CLI 34 项 = 613 项通过。

- **影响文件**：`packages/arena/src/run.ts`、`packages/arena/src/upgrade-log.ts`（新增）、`packages/arena/src/__tests__/upgrade-log.test.ts`（新增）

## 2026-08-02 13:19

### 竞技场：进度基准动态化——按当前胜率推算显著所需场数

**修改**：进度条的分母（目标场数）不再固定为 `--max-matches` 上限：
- 达到最小样本（2×pairs，默认 10000 场）前，基准固定为最小样本
- 之后若未显著，假设当前胜率维持不变，推算达到显著所需的总场数（向上取整到 `stepMatches` 的整数倍），作为新的进度基准；胜率未过半时基准取上限并注明"显著性不可达"；推算超过上限时按上限计并注明
- 基准变化时在进度行说明原因（如"目标调整: 10000 → 17000 场（按当前 p̂=0.5100 推算显著所需）"）
- ETA 同步按动态基准计算

**修复**：`requiredMatchesForSignificance` 中平局分被双重计入——先把 0.5×平局合并进分数、再整体缩放后传入 `checkSignificance`，函数内部又加一次 0.5×平局，导致推算出的 p̂ 被放大（平局越多偏差越大）。改为按原始 wins/draws 分别缩放，平局比例一致性测试兜底。

**新增 5 项测试**（significance.test.ts：5 项），引擎 517 项 + arena 57 项 + CLI 34 项 = 608 项通过。

- **影响文件**：`packages/arena/src/run.ts`、`packages/arena/src/significance.ts`、`packages/arena/src/__tests__/significance.test.ts`

## 2026-08-02 12:51

### 竞技场：每满 1000 场输出显著性结果

**修改**：进度条每满 `stepMatches` 场（默认 1000）输出显著性结果（leader、p̂、99% CI 下界、是否显著），此前仅在 ≥10000 场后输出；停止判定不变——达到最小样本（默认 10000 场）且显著才停止，未达最小样本时即使显著也标注"未达最小样本，继续"。检查点写入与显著性输出同步。默认策略 B 修正为 ai-0726（原 ai-v2 已移除）。

无新增测试，总数 603 项通过。

- **影响文件**：`packages/arena/src/run.ts`

## 2026-08-02 12:19

### 竞技场：提取 07-08 基线 ai-0707，移除 ai-v2

**新增**：
- 基线策略 **ai-0707**（07-08 00:02）：单文件版 ai，与当前引擎直接兼容；100 场验证 0 中止、0 验牌回退，合法性测试通过（2 项）
- HandEvent 新增 `errors` 计数（引擎验牌回退次数），用于策略合法性检测

**移除**：
- **ai-v2**（ai/ 的复制副本）及其差异测试——竞技场工作流已转向提取历史基线，副本不再需要（引擎测试 523 → 517）

**新增 2 项测试**（historical-strategies.test.ts：2 项），引擎 517 项 + arena 52 项 + CLI 34 项 = 603 项通过。

- **影响文件**：`packages/engine/src/ai-0707/`、`packages/engine/src/index.ts`、`packages/arena/src/strategies.ts`、`packages/arena/src/types.ts`、`packages/arena/src/match.ts`、`packages/arena/src/__tests__/historical-strategies.test.ts`（新增）、`packages/arena/src/__tests__/arena-e2e.test.ts`、`packages/arena/src/__tests__/stats.test.ts`

## 2026-08-02 11:53

### 竞技场：进度条、检查点与 SIGINT 优雅退出

**新增**：
- **进度条**：每 100 场更新一行（已完赛场数、进度百分比、已用时间、预估剩余时间；显著性检查行也附带 ETA）
- **检查点**：每 1000 场（500 对决）写入 `results/checkpoint.json`（运行元数据 + 双方累计统计），任何时刻 kill 都有最近一批的完整数据；不再需要恢复功能，每次从 0 开始
- **SIGINT 优雅退出**：Ctrl+C 时先写检查点、导出部分报告（含当前胜率/99% CI/各项指标）、终止全部子进程后以 130 退出，不丢数据

**修复**：0 场（中止于起步阶段）时胜率显示 NaN → 显示 `—`；子进程注册表改为全局静态，池创建中途中断也能全部终止。

**新增 7 项测试**（progress.test.ts：7 项），引擎 523 项 + arena 50 项 + CLI 34 项 = 607 项通过。

- **影响文件**：`packages/arena/src/run.ts`、`packages/arena/src/progress.ts`、`packages/arena/src/__tests__/progress.test.ts`

## 2026-08-02 10:37

### 竞技场：提取 2026-07-26 基线策略 ai-0726 用于新旧对比

**新增**：从提交 07-26 19:25（NT 记牌器时期）提取 `ai/` 策略到 `packages/engine/src/ai-0726/`（12 个 .ts 文件，与当前引擎结构兼容），经 `export * as ai0726` 暴露；竞技场新增策略名 `ai-0726`，可通过 `--strategy-a/--strategy-b ai-0726` 与当前策略镜像对决。

无新增测试（顺带修复 ai-v2-differential.test.ts 一处数组→元组的类型转换），总数 600 项通过。

- **影响文件**：`packages/engine/src/ai-0726/*`、`packages/engine/src/index.ts`、`packages/arena/src/strategies.ts`、`packages/engine/src/__tests__/ai-v2-differential.test.ts`

## 2026-08-02 09:59

### 竞技场：NT 指标改为胜率，新增抠底频率与抠底成功频率

**修改**：
- 庄家扣底成功（赢最后墩）频率 → **庄家保底频率**
- 台上/台下打NT频率 → **台上/台下打NT胜率**（无主小局中的胜率，n=胜局数、d=无主小局数；替代原先"无主占比"口径）

**新增**：
- **抠底频率**：当闲家赢最后一墩的比例（n=赢最后墩局数、d=闲家小局数）
- **抠底成功频率**：底牌有分的小局中，闲家赢最后一墩的比例（对方保底失败频率；n=底牌有分且赢最后墩、d=底牌有分小局）

**新增 2 项测试**（stats.test.ts：2 项），引擎 523 项 + arena 43 项 + CLI 34 项 = 600 项通过。

- **影响文件**：`packages/arena/src/stats.ts`、`packages/arena/src/run.ts`、`packages/arena/src/__tests__/stats.test.ts`

## 2026-08-02 00:09

### CLI：上台判定与庄家轮换统一用含抠底的闲家最终分

**问题**：`showRoundResult` 用含抠底的最终分算等级变更，但 `gameLoop` 的上台判定与庄家轮换用未含抠底的原始分（`attackerPoints >= 80`），口径不一致——闲家靠抠底把分数推过 80 时（如原始 75 + 抠底 20），展示显示"闲家上台"，实际却按庄家保级轮换。另外 `showRoundResult` 用预定的 `declarerIndex` 而非实际庄家（首局亮主者顶替时抠底归属算错）。

**修复**：提取纯函数 `computeRoundOutcome`（`packages/cli/src/round-result.ts`）作为唯一口径——上台判定 = 闲家最终分（含抠底底分×倍数）≥ 80；等级变更、庄家轮换、抠底归属全部使用它，且抠底归属改用实际庄家（`trumpDeclaration.declarerIndex`）。

**新增 8 项测试**（round-result.test.ts：8 项），CLI 34 项 + 引擎 523 项 + arena 41 项 = 598 项通过。

- **影响文件**：`packages/cli/src/index.ts`、`packages/cli/src/round-result.ts`、`packages/cli/src/__tests__/round-result.test.ts`

## 2026-08-01 23:46

### 策略竞技场：镜像对决、必打 K/A、统计显著性判定

**新增**：
- 新包 `@poker/arena`（`npm run arena -w packages/arena`）：两套策略在完整对局（2→A）中镜像对决——每对决两场对局（A 坐 0/2 号位一场 + 反转一场），两场第 i 小局共享同一副牌（`seededShuffle(deck, hashMix(seed, pair, handIndex))`，P0 两场拿到相同的 25 张）
- 必打 K/A 升级规则：庄家打赢升级量 N——原级<13 → min(原级+N, 13)；原级=13 → 升到 14；原级=14 → 该方胜出；闲家上台（等级 N≤K、升级量 M）→ min(N+M, K)，K 必须台上打赢才能到 A；竞技场自身的对局循环统一用含抠底的闲家最终分做上台判定与升级（CLI 的对应修复见 2026-08-02 00:09 条目）
- 显著性判定：p̂ = (胜 + 0.5×平)/n（平局 = 单场 200 小局上限），99% Wilson 区间下界 > 0.5 即显著；默认至少 10000 场，之后每 +1000 场检查，上限 100000 场
- 17+ 项技术指标（每项带分子/分母）：台上/台下胜率与各等级胜率、有主胜率、NT 胜率、平均失分、扣底平均分数（底牌分数）、扣绝一门频率、每墩胜率、领出统计等（NT 胜率与抠底频率口径的调整见 2026-08-02 09:59 条目）
- 引擎新增 `mulberry32`/`seededShuffle`（确定性洗牌）；`ai/` 复制为 `ai-v2/`（策略 B 载体，差异测试保证逐字节一致）；并行用子进程（tsx loader 在 Node 17.5 的 worker_threads 下不可靠）

**新增 53 项测试**（seeded-shuffle.test.ts：6 项；ai-v2-differential.test.ts：6 项；arena 六文件：41 项），引擎 523 项 + arena 41 项 + CLI 26 项 = 590 项通过。

- **影响文件**：`packages/arena/`（package.json、tsconfig.json、vitest.config.ts、src/*、src/__tests__/*）、`packages/engine/src/model.ts`、`packages/engine/src/index.ts`、`packages/engine/src/ai-v2/*`、`packages/engine/src/__tests__/seeded-shuffle.test.ts`、`packages/engine/src/__tests__/ai-v2-differential.test.ts`、根 `package.json`、`.gitignore`

## 2026-08-01 12:53

### 记牌器：自我亮主后剩余常主消失，亮主牌在他人视角丢失

**问题**：无主模式下，AI-2 亮单张 ♦5 后，AI-2 自己的记牌器里第二张 ♦5 从所有其他玩家/底牌的可能列表消失（「AI-2视角少一张方块5」）；AI-3（手中持有另一张 ♦5）的视角里 AI-2 完全没有方块5（「AI-3视角下AI-2没有方块5」）。同样地，玩家1 用对大王亮无主后，其他视角的可能列表里也看不到这两张确定的大王。

**修复**：
- 自我亮主分支：亮主牌已在 `initTracking` 中通过 `myCount` 排除（就在自己手牌里），`totalUnseen` 与底牌计数改为只减 `needed`（未在手牌中确认的部分），避免双重扣除
- 可能列表重加确定牌（亮主牌）时不再要求 `totalUnseen > 0`：计数已被 cap 钳制到 `totalUnseen`，全部副本已定位（如自己持有另一张）时确定牌必须无条件重加，否则亮主牌从该视角消失

**新增 3 项测试**（ai-nt-tracking.test.ts：3 项），CLI 26 项 + 引擎 511 项 = 537 项通过。

- **影响文件**：`packages/engine/src/ai/nt-tracking.ts`、`packages/engine/src/__tests__/ai-nt-tracking.test.ts`

## 2026-08-01 00:22

### 记牌器：已打出的亮主牌不再残留为幽灵常主

**问题**：庄家亮主后，`applyReveals` 的 self 分支每次都会把亮主牌补回 `knownTrumpsPerPlayer`（用当前手牌算 `alreadyKnown`）。亮主牌一旦打出，手牌中已没有它，`needed > 0` 触发补牌，已打出的牌被重新加回「手牌常主」。例如玩家1 用对大王亮无主，第 1 墩打出对大王后，第 3 墩自己的记牌器仍显示「手牌常主: ♥2 ♥2 JOKER JOKER」。

**修复**：牌张打出时从 `knownTrumpsPerPlayer` 中移除（removal 阶段）。对自己只移除超出当前手牌持有数量的部分——手牌常主每次调用由 `myTrumpCards` 重建，自然消失，无需移除；被补回的已打出亮主牌（幽灵）才是移除对象。`definitiveCount` 吸收逻辑不变，`totalUnseen` 不因幽灵移除而重复扣除。

**新增 2 项测试**（ai-nt-tracking.test.ts：2 项），CLI 26 项 + 引擎 508 项 = 534 项通过。

- **影响文件**：`packages/engine/src/ai/nt-tracking.ts`、`packages/engine/src/__tests__/ai-nt-tracking.test.ts`

## 2026-07-30 22:14

### CLI：修复首局等级指定不生效

**问题**：CLI 调试模式下输入「5NT」等首局等级，`targetLevel` 解析正确但 `gameLoop` 中 `levelAC`/`levelBD` 始终初始化为固定值 2，未使用解析结果。

**修复**：`levelAC`/`levelBD` 初始化改为 `targetLevel ?? currentLevel`。提取 `parseLevelSuit` 为独立函数。

**新增 12 项测试**（parse-level.test.ts：12 项），CLI 26 项 + 引擎 506 项 = 532 项通过。

- **影响文件**：`packages/cli/src/index.ts`、`packages/cli/src/parse-level.ts`（新增）、`packages/cli/src/__tests__/parse-level.test.ts`（新增）

## 2026-07-30 19:50

### 第四家队友大：统一牌张选择，垫主牌加对子保护和 A 阈值

**问题**：垫主牌仅按 effRank 从小到大选，没有对子保护（可能拆对）、没有 A 阈值（可能垫大主牌）、没有副牌+主牌混合出牌逻辑。

**修复**：
- 新增 `sortTrumpsForDiscard`：A 以下单牌优先 → A 以上单牌 → 对子牌（不拆对）。只有必须垫 A 以上时才允许拆对
- 新增 `selectCardsForTeammateWin`：按「副10>副K>副5>主10>主K>主5>副非分>主非分」统一排序出牌，支持副牌+主牌混合。闲家跨 40 分台阶时主10/K 可越过副5
- 毙牌 filler 加对子保护：分牌 filler 仅闲家跨台阶时拆对，非分 filler 永不拆对（有 fallback）
- 理由判断：全主+牌型匹配+盖过队友才是盖毙，否则垫牌/垫主牌

**新增 7 项测试**（ai-follow.test.ts：7 项），总数 520 项通过。

- **影响文件**：`packages/engine/src/ai/index.ts`、`packages/engine/src/ai/follow-trump.ts`、`packages/engine/src/__tests__/ai-follow.test.ts`

## 2026-07-29 21:48

### 第四家队友大时不毙牌，全主时垫主牌；盖毙统一用 beat_points 标注

**问题**：第四家缺门时，即使队友已大（`tmWin=true`），仍走 `trumpKill` 毙牌，浪费主牌。

**修复**：
- `index.ts` 缺门路径：第四家 + 队友大时，仅当分牌能盖过（加分优先）或最小主牌能盖过（免费超毙）才毙牌，否则 `垫主牌`。垫主牌时若手牌有分，标注 `（队友已大，加分）`
- `killReason`：盖毙统一用 `beat_points` 意图（`用分牌盖`/`用最小牌盖`），`用主牌毙` 才按 tmWin 区分

**新增 4 项测试**（ai-follow.test.ts：4 项），总数 513 项通过。

- **影响文件**：`packages/engine/src/ai/index.ts`、`packages/engine/src/ai/follow-trump.ts`、`packages/engine/src/__tests__/ai-follow.test.ts`

## 2026-07-29 21:22

### 毙牌路径接入 annotateReason，毙牌含分标注「用分牌盖」，无分标注「用最小牌盖」

**问题**：毙牌（`trumpKill`/`trumpKillSingle`）所有返回路径直接使用裸字符串（`'用主牌毙'`、`'盖毙'`），不经过 `annotateReason`。毙牌缺乏牌张选择策略的标注。此外，`followTrumpLead` 第二家留牌、无主垫牌等 3 处路径同样绕过 `annotateReason`。

**修复**：
- `trumpKillSingle`：新增 `leadCombo` 参数，毙牌/盖毙经 `killReason` 走 `annotateReason`——`tmWin` 时 `intent='add'`（队友已大），否则 `intent='beat_points'`（自己盖过）
- `trumpKill`：多牌毙牌同样经 `killReason` 走 `annotateReason`
- `followTrumpLead` 第二家留牌、无主垫牌 → `annotateReason(intent='none')`
- `followNTTrumpLead` 无主垫牌 → `annotateReason(intent='none')`

**新增 9 项测试**（ai-follow.test.ts：9 项），**更新 16 项已有测试期望**。总数 509 项通过。

- **影响文件**：`packages/engine/src/ai/follow-trump.ts`、`packages/engine/src/__tests__/ai-follow.test.ts`

## 2026-07-28 23:48

### 修复第四家出牌理由「同花色出大」却标注「盖不过」的矛盾

**问题**：第四家跟主牌对子时，`shouldAvoid` 无条件为真（`position === 'fourth' && !tmWin`），即使玩家的对子能盖过当前赢家。导致出牌理由是「同花色出大（盖不过，不加分）」——逻辑矛盾。同样问题存在于副牌对子跟牌。

**修复**：将 `shouldAvoid` 计算移到 `beating` 确定之后，第四家条件增加 `&& !beating`——能盖过就不应是 avoid 模式。

**新增 3 项测试**（ai-follow.test.ts：3 项），总数 500 项通过。

- **影响文件**：`packages/engine/src/ai/follow-trump.ts`、`packages/engine/src/ai/follow-offsuit.ts`、`packages/engine/src/__tests__/ai-follow.test.ts`

## 2026-07-26 19:25

### NT 记牌器：修复 totalUnseen 扣减逻辑，definitive 副本不再错误扣减 unseen 池

**问题**：card removal 中直接 `totalUnseen -= playedCount`，未考虑打出的是已知副本（reveal 确定的牌、手牌）。例如 P0 打出手牌中的 D-2（已知在自己手中，不在 unseen 池），却扣减了 `totalUnseen`，导致其他玩家对该牌的可能性被错误清零。

**修复**：
- card removal 扣减 `totalUnseen` 时，先用 `definitiveCount`（`knownTrumpsPerPlayer` 中该玩家的确定副本数）吸收打出量，仅超出部分才从 unseen 池扣除
- self-reveal 的牌记录到 `knownTrumpsPerPlayer[myIndex]`，避免 self 出牌时 `definitiveCount=0`
- `buildState` 添加 definite copies 时排除 void 玩家（`totalPossible(counts, p) === 0`）
- 适配 4 个测试断言（`all 12 trumps`、`full scenario` P3 视角、`trick 2` P0/P1/P3 视角的 sumPossible 和 has 断言）

**测试**：497 项全部通过（save-file 场景 P1 有大王断言通过）。

- **影响文件**：`packages/engine/src/ai/nt-tracking.ts`、`packages/engine/src/__tests__/ai-nt-tracking.test.ts`

## 2026-07-26 17:33

### NT 记牌器：从虚拟副本 ID 改为计数追踪，修复 pairDeduction 副本不一致 bug

**问题**：旧实现用 virtual copy ID（如 `J-16-0`、`J-16-1`）追踪每张常主可能的位置。`applyNoPairDeduction` 从 `cids[length-1]`（最后副本）删除玩家，但 card removal Pass 2 遍历 `possibleLocations.keys()` 删除第一个匹配。两处操作不同的 virtual copy，导致 player coverage 丢失——玩家从全部同 suit-rank 副本中被抹去。

**修复**：将 `possibleTrumps` 从 `(readonly string[] | null)[]` 改为 `(Readonly<Record<string, number>> | null)[]`，每个 (suitRank, location) 记录最大可能张数而非具体副本。无对推断规则：count=2 → 1；count=1 且已出该花色 → 0。底牌不受无对规则影响。

**影响文件**：
- `packages/engine/src/ai/types.ts`：`possibleTrumps` 类型变更
- `packages/engine/src/ai/nt-tracking.ts`：核心重写（~350 行增量）
- `packages/engine/src/__tests__/ai-nt-tracking.test.ts`：全部断言适配新格式
- `packages/engine/src/__tests__/ai-follow.test.ts`：mock 适配
- `packages/cli/src/index.ts`：显示逻辑适配

**测试**：497 项通过，2 项待修正（`full scenario` 和 `trick 2` 断言需适配新规则）。

## 2026-07-26 00:53

### NT 记牌器：新增对局复现测试，确认 pairDeduction 与 card removal 副本不一致 bug

**问题**：`applyNoPairDeduction` 从 `cids[length-1]`（最后副本）删除玩家，但 Phase 2 card removal 的 Pass 2 遍历 `possibleLocations.keys()` 删除第一个匹配。两处操作不同的 virtual copy，导致 player coverage 丢失——玩家从全部同 suit-rank 副本中被抹去。

复现场景（保存文件 `shengji-2026-07-25T11-17-04-042Z.json`）：5 墩 NT 对局，AI-3 和 AI-4 视角下 AI-2 丢失大王。

**新增 1 项测试**（ai-nt-tracking.test.ts：保存文件完整场景），待修复。

- **影响文件**：`packages/engine/src/__tests__/ai-nt-tracking.test.ts`

## 2026-07-25 16:50

### 加分拆对策略：攻击方跨台阶才拆对，庄家永不拆对

**问题**：加分时无差别选分牌，不会考虑拆对代价。例如闲家 D-10 对子 + D-5 单张，只需垫 1 张时，若当前分差不足以跨过 40 分台阶，不应拆对出 D-10。

**修复**：
- 新增 `shouldAvoidBreakingPair(card, hand, ctx)`：检查拆对条件——庄家永不拆对、闲家仅当拆对后能跨 40 分台阶才拆
- 新增 `visibleTrickPoints(ctx)`：从 bestSoFar 统计已可见的墩分
- `discardSort` 和 `fillerSort` 新增 `hand`、`ctx`、`needed` 可选参数：仅当 `needed < 2`（必须拆对才够填）时触发拆对惩罚

**新增 3 项测试**（ai-follow.test.ts：fill-1 闲家 55 分不拆对 + 闲家 60 分拆对 + fill-2 不拆对直接出对），496 项通过。

- **影响文件**：`packages/engine/src/ai/utils.ts`、`follow-trump.ts`、`follow-offsuit.ts`、`helpers.ts`、`index.ts`、`__tests__/ai-follow.test.ts`

## 2026-07-25 16:20

### 修复加分时分牌排序优先级：10 > K > 5

**问题**：`discardSort` 和 `fillerSort` 在加分模式下，分牌之间用 rank 降序排列（K > 10 > 5）。但正确优先级应为 10 > K > 5：
- 10（10分，rank=10）：分大牌小，优先垫出
- K（10分，rank=13）：分大牌大，保留后续墩用
- 5（5分）：分少，最后垫出

**修复**：新增 `pointDumpPriority` 函数（10→0, K→1, 5→2），`discardSort` 和 `fillerSort` 均使用该函数替代简单 rank 降序。

**新增 3 项测试**（ai-follow.test.ts：AAKQQ 甩牌填写 fill-1/fill-2/fill-3），493 项通过。

- **影响文件**：`packages/engine/src/ai/utils.ts`、`packages/engine/src/__tests__/ai-follow.test.ts`

## 2026-07-25 15:40

### 修复 4 处 canAddPoints 加分标注缺失

**问题**：全面审计 `canAddPoints` 调用点，发现 4 处 intent 只在 avoid/none 之间选择，不调用 `canAddPoints`：

1. `_aiFollowPlay` 短牌分支（同花色不够）
2. `padWithDiscards`（主牌不够垫副牌）
3. `followOffSuitThrow` 部分短牌路径
4. `fillerSort` 加分模式下分牌之间未降序排列（选 D-5 而非 D-10）

**修复**：
- 前三处 `intent = shouldAvoid ? 'avoid' : 'none'` 改为 `intent = shouldAvoid ? 'avoid' : (addPoints ? 'add' : 'none')`
- `fillerSort` 加分模式下同分牌降序排列（大分优先），与 `discardSort` 对齐

**新增 3 项测试**（ai-follow.test.ts：AAKK 短牌加分标注 + 大王对主牌不够 + AAKQ 甩牌部分短牌），490 项通过。

- **影响文件**：`packages/engine/src/ai/index.ts`、`helpers.ts`、`follow-offsuit.ts`、`utils.ts`、`__tests__/ai-follow.test.ts`

## 2026-07-25 14:16

### 实现 3 项缺失的 AI 策略

**问题**：策略记忆文档 `strategy-rules.md` 列出 9 项未实现策略，经逐项审查确认 3 项真实缺失。

**修复**：

1. **NT 第二家抢牌权**：`followNTTrumpLead` 单张能盖过分支持新增第二家检测——有拖拉机抢最大、有甩牌抢≥A、否则出小。与花色主 `followTrumpLead` 行为对齐。

2. **攻击方拆对跨 40 分台阶**：新增 `attackerNearThreshold(ctx)` 辅助函数，攻击方当前分差 ≤10 分时覆盖 `shouldAvoid`。所有 shouldAvoid 计算位置（index.ts、follow-trump.ts、follow-offsuit.ts、helpers.ts 共 7 处）统一覆盖，`followOffSuitSingle` 盖不过路径同步覆盖选牌排序。

3. **庄家方避 80 分门槛**：`canAddPoints` 新增守卫——庄家方且 `attackerPoints ∈ [75,80)` 时返回 false，宁垫主也不送对手上台。

**新增 8 项测试**（ai-follow.test.ts：NT 第二家×3 + 跨台阶×1 + 避80×1，ai-leading.test.ts：最后手牌×3），487 项通过。

- **影响文件**：`packages/engine/src/ai/follow-trump.ts`、`follow-offsuit.ts`、`helpers.ts`、`index.ts`、`__tests__/ai-follow.test.ts`、`__tests__/ai-leading.test.ts`

## 2026-07-25 11:10

### 修复 86 项 TypeScript 编译错误（0→0）

**问题**：`tsc --noEmit` 有 92 项错误（4 源文件 + 88 测试文件），长期未修复。

**修复**：
- `follow-trump.ts`：`hasPoints` 类型 `boolean | null` → `|| false` 收敛
- `helpers.ts`：`rev.cards` 在 `Reveal` 类型上不存在 → 移除死代码段
- `game/index.ts`：`nextState` 不在 `PlayResult` 中 → `state: nextState`
- `model/serialize.ts`：缺少 `throwPenalties` 字段 → 补 `[0, 0]`
- `ai/index.ts`：`aiFollowPlay`/`_aiFollowPlay` 的 `leadSuit` 类型 `CardSuit` → `CardSuit | null`（与调用点一致）
- 测试文件：77 处字符串字面量 `'S'/'H'` → `Suit.Spades` 枚举，重复 import 移除，`as const` 类型转换修复

`tsc --noEmit` 零错误，479 项测试通过。

- **影响文件**：`packages/engine/src/ai/index.ts`、`follow-trump.ts`、`helpers.ts`、`game/index.ts`、`model/serialize.ts`、`ai-follow.test.ts`、`ai-nt-tracking.test.ts`、`throw-penalty.test.ts`

## 2026-07-25 10:48

### 重构 AI 模块：拆分 index.ts 为 5 个子模块

**问题**：`ai/index.ts` 共 1800 行、40+ 函数，包含领牌、跟牌、毙牌、垫牌、出牌理由、共享辅助等全部职责，难以维护。

**修复**：按职责拆分为 5 个子模块，`index.ts` 精简至 305 行（顶层编排 + 公共 API）。
- `lead.ts`（371 行）：领牌策略（10 个函数，自包含子树）
- `follow-trump.ts`（583 行）：跟主牌 + 毙牌 + 无主跟牌（7 个函数）
- `follow-offsuit.ts`（316 行）：跟副牌 + 垫牌 + 甩牌（5 个函数）
- `helpers.ts`（213 行）：共享策略判断（8 个函数）
- `reason.ts`（72 行）：出牌理由注解（2 个函数，纯展示层）

无循环依赖，向后兼容。

- **影响文件**：`packages/engine/src/ai/`

## 2026-07-25 00:07

### 修正 ai-nt-tracking.test.ts 中 P4 引用为 P0-P3 内部编号

**问题**：测试用例中存在 `P4` 引用（外部编号），与代码中的 `P0-P3` 内部编号不一致。

**修复**：将含 `P4` 的测试用例统一转换为 P0-P3 内部编号：P1→P0、P2→P1、P3→P2、P4→P3。同时修正两处注释中 P3→P2 编号错误（1161行 `P3(AI-3)` → `P2(AI-3)`、1191行 `P3 has no ♥2` → `P2(AI-3) has no ♥2`），对应变量同步更新。涉及 5 处，479 项测试通过。

- **影响文件**：`packages/engine/src/__tests__/ai-nt-tracking.test.ts`

## 2026-07-24 23:28

### 记牌器输出使用玩家名称替代 P1-P4

**问题**：记牌器中所有标签使用内部编号 `P1-P4`，与用户视角的"玩家1-4"不一致。`/hand` 和 `/tracker` 接受 0-3 也与直觉不符。

**修复**：
1. 新增 `playerLabel()` 函数，非 AI 显示"玩家n"，AI 显示"AI-n"
2. 记牌器所有 P1-P4 标签替换为 `playerLabel(p)`
3. 新增 `playerNum()` 将 1-4 转换为 0-3，`/hand` 和 `/tracker` 调用时自动转换

- **影响文件**：`packages/cli/src/index.ts`

## 2026-07-24 23:18

### 新增 NT 记牌器第二墩测试：毙副牌后常主分布

**新增测试**：在首墩 SJ 对之后，第二墩 P3 领出 ♠A（副牌），P0 用 ♦2 毙牌，P1 垫副牌，P2 跟副牌。验证毙牌后各视角常主分布。

Trick 2 后关键变化：♦2 总数减 1（P0 打出），P1/P3 视角中 P0 的 ♦2 从 2 张降为 1 张（只能形成 S-2 对，不能形成 D-2 对）。P0 视角 P2 的 S-2+H-2 不变。P2（庄家）视角 P0 只有 S-2+C-2（H-2、D-2 已排除）。

**新增 1 项测试**（ai-nt-tracking.test.ts：50 项），479 项通过。

- **影响文件**：`packages/engine/src/__tests__/ai-nt-tracking.test.ts`

## 2026-07-24 22:44

### 修复 NT 记牌器两项 bug：当前墩自出牌误删副本 + 对子推断顺序错误

**问题**：
1. 当前墩自己出常主时，Phase 2 按 suitRank 匹配会找到并删除代表另一玩家手中同名副本的 virtual copy，导致记牌器少算一张。自己手牌已在 Phase 1 排除，virtual copy 代表的是别处的牌。
2. 对子推断（`applyNoPairDeduction`）在卡牌移除**之后**执行。玩家领出对子、某玩家跟单张时，该玩家每种 rank 应最多持有 1 张，再扣掉打出的一张后归零。但旧顺序先扣牌再推断，导致打出 ♣2 后仍显示可能持有 ♣2。

**修复**：
1. 当前墩通过 `isCurrentTrick` 判断，skip self 的全部移除（Pass 1 + Pass 2）。已完成的历史墩不受影响。
2. 对子推断移到卡牌移除之前执行。先限每种 rank 至多 1 张，再减去打出部分，正确推出归零。

**综合场景测试**：4 视角（P0 亮主者、P1 void、P2 庄家、P3 void）× 每视角逐牌验证 6 种 suit-rank × 非void玩家 + 底牌。P1/P3 视角验证 P0 对子推断：S-2×2→有对、D-2×2→有对、H-2×1→无对、C-2×1→无对。P2 无对（pair dedup）。底牌不受对子推断影响（S×2,D×2,H×1,C×1）。44 长度断言 + 22 计数断言。478 项通过。

- **影响文件**：`packages/engine/src/ai/nt-tracking.ts`
- **影响文件**：`packages/engine/src/__tests__/ai-nt-tracking.test.ts`

## 2026-07-22 23:30

### 修复第三家对手赢墩时缺少"不加分"标注

**问题**：`shouldAvoid` 逻辑只覆盖了第二家（且领出为最大牌型）和第四家（对手赢墩），遗漏了第三家。第三家盖不过时，如果对手已经赢墩，即使随不出牌型也应避分。

**修复**：所有 `shouldAvoid` 位置增加 `position === 'third' && !tmWin` 条件。涉及 `followOffSuit`（短门）、`followOffSuitMulti`（多张 fallback）、`followTrumpLead`、`followNTTrumpLead`、`matchTrumpPattern`、`padWithDiscards` 等共 11 处。

**新增 1 项测试**（ai-follow.test.ts：104 项），476 项通过。

- **影响文件**：`packages/engine/src/ai/index.ts`
- **影响文件**：`packages/engine/src/__tests__/ai-follow.test.ts`

## 2026-07-22 00:33

### 新增回归测试：确认 NT 主对跟牌 filler 不会误垫 joker

**问题**：用户反馈修复垫大王后仍出现垫小王。经分析，`matchTrumpPattern` 对子 fallback 的 filler 排序在前次修复中已改为 `getEffectiveRank` 升序（joker 900 > level 800），逻辑正确。测试以精确场景（NT 模式，第四家，领出 ♣2♣2 对，手牌 joker+♠2+♦2+♥2 无对子）还原，确认 joker 不会被选中。

**新增 1 项测试**（ai-follow.test.ts：103 项），475 项通过。

- **影响文件**：`packages/engine/src/__tests__/ai-follow.test.ts`

## 2026-07-22 00:13

### 修复纯拖拉机被甩牌策略抢先标注为"甩牌"

**问题**：`_aiLeadPlay` 中甩牌策略（Strategy 4）排在拖拉机策略（Strategy 3）之前。当手牌是纯拖拉机（如 ♠J♠J♠10♠10）时，甩牌检测器也判定它能甩，直接返回 `甩♠副牌(4张)`，拖拉机策略没机会执行。

**修复**：`tryLeadThrowOffSuit` 返回前检查 `classify`——如果甩牌组合是纯拖拉机（无多余单牌/对子），改用拖拉机标签。

**新增 1 项测试**（ai-leading.test.ts），474 项通过。

- **影响文件**：`packages/engine/src/ai/index.ts`
- **影响文件**：`packages/engine/src/__tests__/ai-leading.test.ts`

## 2026-07-21 23:44

### 修复 NT 记牌器未反映当前墩已出牌

**问题**：`computeNTTrumpState` 只处理 `trickHistory`（已完成的墩），不包含当前墩已打出的牌。导致 `buildAIContext` 和 `/tracker` 显示的记牌器信息滞后一整墩。例如 AI-3 打出 ♥2 后，记牌器仍认为 ♥2 可能在 AI-3 或其他玩家手中。

**修复**：
1. `computeNTTrumpState` 新增可选参数 `currentTrickPlays` 和 `currentLeadPlayerIndex`，在 Phase 2.5 中处理当前墩已出的牌：移除已打出的主牌、对垫牌者应用 void 扣减
2. `buildAIContext` 传递 `state.trickPlays` 和 `state.leadPlayerIndex`

**新增 4 项测试**（ai-nt-tracking.test.ts），471 项通过。

- **影响文件**：`packages/engine/src/ai/nt-tracking.ts`
- **影响文件**：`packages/engine/src/ai/context.ts`
- **影响文件**：`packages/engine/src/__tests__/ai-nt-tracking.test.ts`

## 2026-07-21 22:57

### 修复抠底时底牌分数未计入升级计算

**问题**：`showRoundResult()` 手动计算并显示底牌分数，但从未在调用 `computeLevelChange` 前将其加到闲家得分中。导致闲家抠底成功却不加分，应该上台却判定为保级。同时底牌倍数硬编码为 `×2`，未使用 `bottomMultiplier` 根据最后一墩领出牌型计算正确倍数。

**修复**：
1. CLI 导入 `bottomMultiplier`、`countBottomPoints`、`finalizeAttackerPoints`
2. `showRoundResult()` 中取最后一墩领出牌型计算正确倍数，判断闲家是否赢得最后一墩决定是否抠底加分
3. 用加分后的终分调用 `computeLevelChange`

**新增 1 项测试**（scoring.test.ts），467 项通过。

- **影响文件**：`packages/cli/src/index.ts`
- **影响文件**：`packages/engine/src/__tests__/scoring.test.ts`

## 2026-07-21 22:31

### 修复 matchTrumpPattern 和 padWithDiscards 缺失避分/垫牌逻辑

**问题**：
1. `matchTrumpPattern` 对子领出的 fallback（无对子匹配时）只用 `getEffectiveRank` 升序取最小主牌，不检查 `shouldAvoid`；且用 `canBeat` 判断理由，两单牌盖不过对子却可能误判为“出大”。后续 fillers 排序用了 `discardSort`，该函数设计给副牌垫牌用——避分时优先非级牌，导致主牌中大王排在级牌前被浪费。
2. `padWithDiscards` 硬编码返回 `'主牌不够，垫副牌'`，不走 `annotateReason`，导致第四家避分时缺失“不加分”标注。

**修复**：
1. `matchTrumpPattern` pair 路径：增加 `shouldAvoid`/`addPt` 判断；fillers 用 `getEffectiveRank` 升序始终出最小主牌；检查 `formsPair` 判断是否匹配牌型，不匹配则理由为“垫同花色”。
2. `padWithDiscards`：增加 `position`、`leadCombo` 参数，用 `annotateReason` 标注意图。

**新增 2 项测试**（ai-follow.test.ts：102 项），466 项通过。

- **影响文件**：`packages/engine/src/ai/index.ts`
- **影响文件**：`packages/engine/src/__tests__/ai-follow.test.ts`

## 2026-07-21 21:50

### 修复 fast path 用 canBeat 判断理由导致"同花色出大"误报

**问题**：`canBeat` 只比较 max effectiveRank，不检查牌型是否匹配。领出对子、手牌只有两张单牌时，即使单牌 rank 更高也无法盖过对子，但 `canBeat(11 > 5) = true` 误判为"同花色出大"。

**修复**：fast path 改用 `matchPattern` 先检查手牌是否匹配领出牌型。不匹配则理由为"垫同花色"，匹配才用 `compareTwo` 进行牌型感知的 rank 比较。同样修复了主牌跟牌 fast path。

**新增 1 项测试**（ai-follow.test.ts：100 项），464 项通过。

- **影响文件**：`packages/engine/src/ai/index.ts`
- **影响文件**：`packages/engine/src/__tests__/ai-follow.test.ts`

## 2026-07-21 00:43

### 修复 NT 记牌器所有卡牌追踪信息错误（ID 不匹配）

**问题**：`enumerateNTTrumpIds` 用 `cardId(suit, rank, 0)` 和 `cardId(suit, rank, 1)` 生成追踪 key（如 `J-16-0`、`S-2-1`），但 `createFullDeck()` 用连续递增 idx 创建实牌（小丑 idx=52,106，大丑 idx=53,107）。Phase 1（排除手牌）和 Phase 2（移除已出牌）的 `possibleLocations.has(id)` / `delete(id)` 全部失败，导致记牌器信息全部错误：自己的手牌显示为可能常主、已打出的牌未移除。

**修复**：用 suitRank key 替代全 ID 进行匹配。新增 `countBySuitRank` 辅助函数。Phase 1 和 Phase 2 都采用两步移除：先精确 ID 匹配（兼容测试），再按 suitRank key 移除剩余未知副本。`buildState` 移除不再需要的 `myHandIds`/`bottomIds` 参数。

463 项测试通过。

- **影响文件**：`packages/engine/src/ai/nt-tracking.ts`
- **影响文件**：`packages/engine/src/__tests__/ai-nt-tracking.test.ts`

## 2026-07-21 00:01

### 优化记牌器可能常主显示：牌面格式替换原始 ID

**问题**：记牌器中 `可能常主` 显示原始 ID 格式（如 `S-2`、`C-14`、`J-16`），不够直观。

**修复**：新增 `possibleTrumpLabel` 函数，将 `S-2` 转换为 `♠2`、`J-16` 转换为 `JOKER`，与手牌显示风格一致（不带序号）。不影响测试。

- **影响文件**：`packages/cli/src/index.ts`

## 2026-07-20 23:22

### 修复 NT 吊主导致程序崩溃（`shouldAvoid` 未定义）

**问题**：`followNTTrumpLead` 单张盖不过分支使用了 `shouldAvoid` 变量但从未声明，导致 `ReferenceError` 崩溃。该变量在 `followTrumpLead` 中有声明，但 NT 分支遗漏。

**修复**：在 `followNTTrumpLead` 的盖不过分支前添加 `shouldAvoid` 声明，逻辑与 `followTrumpLead` 一致。

**新增 1 项测试**（ai-follow.test.ts：99 项），463 项通过。

- **影响文件**：`packages/engine/src/ai/index.ts`
- **影响文件**：`packages/engine/src/__tests__/ai-follow.test.ts`

## 2026-07-20 22:58

### 扩展"唯一可出"检测：单张领出、手牌仅有一对

**问题**：单张领出时，手牌同花色只有一对（两张同点），两块牌完全等价，选哪张都一样，应判为唯一可出。此前 Rule 2（含单张即返回 false）直接跳过。

**修复**：
1. `isOnlyLegalPlay` 新增 Rule 1.5：当 `leadLen === 1` 且手牌同花色恰好一对时返回 true
2. `followTrumpLead` 单张路径传递 `myTrump` 替代 `[]` 给 `annotateReason`，使主牌唯一可出检测生效
3. `followOffSuitSingle` fallback 路径改为走 `annotateReason`，使副牌唯一可出检测生效

**新增 6 项测试**（following.test.ts：64 项，ai-follow.test.ts：98 项），462 项通过。

- **影响文件**：`packages/engine/src/following/index.ts`
- **影响文件**：`packages/engine/src/ai/index.ts`
- **影响文件**：`packages/engine/src/__tests__/following.test.ts`
- **影响文件**：`packages/engine/src/__tests__/ai-follow.test.ts`

## 2026-07-20 22:44

### 修复主牌跟牌 fast path 未标注"唯一可出"

**问题**：`followTrumpLead` fast path 正确调用 `isOnlyLegalPlay` 判断唯一可出，但传给 `annotateReason` 的 `leadSuitCards` 是空数组 `[]`。`annotateReason` 内部重新检查 `isOnlyLegalPlay` 时因空数组直接返回 false，导致主牌唯一可出时缺失标注。

**修复**：fast path 传递 `myTrump` 作为 `leadSuitCards`，使 `annotateReason` 的主牌唯一可出检测正常生效。

**新增 1 项测试**（ai-follow.test.ts：96 项），456 项通过。

- **影响文件**：`packages/engine/src/ai/index.ts`
- **影响文件**：`packages/engine/src/__tests__/ai-follow.test.ts`

## 2026-07-20 22:23

### 修复 discardSort 加分模式下降序排列误垫大牌

**问题**：`discardSort(tmWin=true)` 对所有卡牌统一降序排列。初衷是加分时优先出 K/10（大分）而非 5（小分），但副作用是非分牌也降序，导致 ♥A 被优先垫掉而非保留到后续墩次。

**修复**：降序仅对分牌生效（`isPointRank(a) && isPointRank(b)`），非分牌始终升序（优先出小，保留大牌）。

**新增 2 项测试**（ai-follow.test.ts：95 项），455 项通过。

- **影响文件**：`packages/engine/src/ai/utils.ts`
- **影响文件**：`packages/engine/src/__tests__/ai-follow.test.ts`
- **影响文件**：`CLAUDE.md`

## 2026-07-19 16:44

### 扩展 canAddPoints/isMaxPattern 支持主牌最大牌型判断

**问题**：`canAddPoints` 和 `isMaxPattern` 仅通过 `isBigOffSuitCard` 判断副牌最大牌型，对主牌（大王/小王对）无效。同时 `followTrumpLead` 和 `followNTTrumpLead` 盖不过分支未调用 `canAddPoints`，第三家无法标注加分。

**修复**：

1. 新增 `isTrumpMax`：大王单张/对子始终为最大牌型；小王对在我方有大王时为最大牌型
2. 新增 `sideHasBigJoker`：NT 模式用记牌器判断，花色模式通过历史出牌和亮主记录推断
3. `canAddPoints` 和 `isMaxPattern` 中先判断领出是否为主牌，是则调用 `isTrumpMax`
4. `followTrumpLead` 和 `followNTTrumpLead` 盖不过分支增加 `canAddPoints`，可加分时用 `discardSort(true)` 选分牌

**新增 3 项测试**（ai-follow.test.ts：93 项），453 项通过。

- **影响文件**：`packages/engine/src/ai/index.ts`
- **影响文件**：`packages/engine/src/__tests__/ai-follow.test.ts`

## 2026-07-19 15:53

### 修复 discardNonTrump 第三家加分判断 + followOffSuitThrow 缺门加分

**问题 1**：`discardNonTrump` 的 intent 仅判断 `position === 'fourth'`，第三家即使 `canAddPoints` 成立也得不到加分标注。

**问题 2**：`followOffSuitThrow` 缺门路径直接调 `trumpKill`，没有检查队友已大+可加分。

**修复**：
1. `discardNonTrump` 改为调用 `canAddPoints(tmWin, position, combo, ctx)` 判断 intent
2. `followOffSuitThrow` 缺门路径增加 `tmWin && canAddPoints` 检查，队友已大时优先垫分
3. 所有 `discardNonTrump` 调用方传入 `leadCombo`
4. 两处加分路径增加 `nonTrump.length >= leadLen` 守卫

**新增 1 项测试**（ai-follow.test.ts：90 项），450 项通过。

- **影响文件**：`packages/engine/src/ai/index.ts`
- **影响文件**：`packages/engine/src/__tests__/ai-follow.test.ts`

## 2026-07-19 13:41

### 移动 isOnlyLegalPlay 测试从 ai-follow 到 following

`isOnlyLegalPlay` 已移至 following 模块，相关测试也应跟随。5 项测试从 `ai-follow.test.ts`（89 项）移到 `following.test.ts`（58 项），改为直接调用 `isOnlyLegalPlay()`。

- **影响文件**：`packages/engine/src/__tests__/ai-follow.test.ts`
- **影响文件**：`packages/engine/src/__tests__/following.test.ts`

## 2026-07-19 13:33

### following.test.ts 增加唯一可出测试（DA+HA+KK + 10109988 主牌领出）

6 pairs + 2 singles → 唯一可出；多加一对大王 → 不唯一。449 项通过。

- **影响文件**：`packages/engine/src/__tests__/following.test.ts`

## 2026-07-19 13:18

### 移动 isOnlyLegalPlay 到 following 模块，AI 增加唯一可出快速路径

`isOnlyLegalPlay` 是跟牌规则而非 AI 策略，移至 `following/index.ts` 并导出。签名简化为 `(leadSuitCards, leadLen, leadCombo, config)`，移除未使用的参数。

AI 策略在 `_aiFollowPlay` 和 `followTrumpLead` 中先调用该判断：若同花色张数等于领出张数且唯一可出，直接打出排序后的强制牌，跳过策略逻辑。447 项通过。

- **影响文件**：`packages/engine/src/following/index.ts`
- **影响文件**：`packages/engine/src/ai/index.ts`

## 2026-07-19 12:57

### 简化标注文字：尽量加分→加分，尽量不加分→不加分

尽量少加分保持不变。

- **影响文件**：`packages/engine/src/ai/index.ts`
- **影响文件**：`packages/engine/src/__tests__/ai-follow.test.ts`

## 2026-07-19 12:38

### 甩牌跟牌理由统一为垫同花色

**问题**：领出是甩牌时，跟牌理由用了"同花色出大/出小"，不符合甩牌语义——甩牌是多牌型混合，跟出方匹配牌型即可，无所谓盖过。

**修复**：`matchTrumpPattern` 和 `followOffSuitMulti` 中检测 `leadCombo.type === 'throw'`，甩牌跟牌理由统一用"垫同花色"（纯拖拉机仍用出大/出小）。

- **影响文件**：`packages/engine/src/ai/index.ts`
- **影响文件**：`packages/engine/src/__tests__/ai-follow.test.ts`

## 2026-07-19 12:29

### 拖拉机跟牌增加加分/避分排序

**问题**：`tryMatchTractorSlots` 始终选最小拖拉机填充，不考虑加分/避分策略。第三家队友已大时应优先含分牌，第四家应避免含分牌。

**修复**：`tryMatchTractorSlots` 新增 `pointsStrategy` 参数（'add' | 'avoid'）。add 时含分拖拉机优先，avoid 时含分拖拉机置后。`matchTrumpPattern` 和 `followOffSuitMulti` 两个调用方在选取前计算策略并传入。`trumpKill` 不改（有自己的抢分逻辑）。

**新增 2 项测试**（ai-follow.test.ts：94 项），447 项通过。

- **影响文件**：`packages/engine/src/ai/index.ts`
- **影响文件**：`packages/engine/src/__tests__/ai-follow.test.ts`

## 2026-07-19 11:59

### 修复 checkTractorOrThrowFollow：大拖拉机可满足小拖拉机要求

**问题**：级牌跳跃导致 detectTractors 合并拖拉机时（如 level=6 时 88775544 合并为 4 对拖拉机），validateFollow 的 `checkTractorOrThrowFollow` 要求每个拖拉机对数精确匹配，拒绝大拖拉机满足小要求的合法跟牌。

**修复**：替换精确匹配为贪心分配——一个 N 对的拖拉机可满足 ≤N 对的要求，剩余对数计入 fill。例如 [4] 可满足 [2, 2]（分别分配 2+2），[5] 可满足 [3, 2]（分配 3+2，剩余 0）。

**新增 2 项测试**（ai-follow.test.ts：92 项）+ **6 项 validation 测试**（following.test.ts：53 项），445 项通过。

- **影响文件**：`packages/engine/src/following/index.ts`
- **影响文件**：`packages/engine/src/__tests__/ai-follow.test.ts`
- **影响文件**：`packages/engine/src/__tests__/following.test.ts`

## 2026-07-19 01:34

### 重写 isOnlyLegalPlay 唯一可出判断

**问题**：旧逻辑依赖 `tryMatchTractorSlots` 精确定位唯一匹配，对含单牌的甩牌判断过于宽松，拖拉机分支无法正确区分多选情况。

**新规则**：

1. 手牌同花色张数 = 领出张数 → 唯一可出（全强制）
2. 领出含有单牌 → 不唯一（单牌可自由选）
3. 领出仅含对/拖拉机：
   - 领出/手牌无拖拉机 → 比较总对数
   - 双方均有拖拉机 → 调用 `computeIdealFollow`，滤掉不足长度的对/拖拉机后比较总对数

**新增 `computeIdealFollow` import**：从 `following/index.ts` 复用已有函数。

**新增 5 项测试**（ai-follow.test.ts：90 项），437 项通过。

- **影响文件**：`packages/engine/src/ai/index.ts`
- **影响文件**：`packages/engine/src/__tests__/ai-follow.test.ts`

## 2026-07-18 17:29

### 统一跟牌理由，消除硬编码标注和死代码

**问题**：多个跟牌分支绕过 `annotateReason` 直接硬编码标注，导致理由不一致。

**修复**：

1. `discardNonTrump`：`垫牌（队友已大，尽量加分）` 和 `垫牌(含主牌)` 改为走 `annotateReason('垫牌', ...)`
2. `followTrumpThrow`：`垫主牌` 改为 `同花色出小`（跟主牌就是跟同花色）+ `annotateReason` 标注
3. `padWithDiscards`：`主牌不足，补垫牌` 与 `主牌不够，垫副牌` 统一为后者
4. 删除 `followTrumpThrow` 中 `padWithDiscards` 的死代码调用

- **影响文件**：`packages/engine/src/ai/index.ts`

## 2026-07-18 17:10

### 吊主单张盖不过分支增加 shouldAvoid + 弃分配非分优先

**问题 1**：`followTrumpLead`/`followNTTrumpLead` 单张盖不过分支始终不标注"尽量不加分"。

**问题 2**：shouldAvoid 时选牌应优先非分牌（`discardSort(false)`），否则最小牌是分牌时不必要的送了分。

**修复**：shouldAvoid 时用 `discardSort(false)` 排序，标注 `intent='avoid'`。

**新增 1 项测试**（ai-follow.test.ts：85 项），432 项通过。

- **影响文件**：`packages/engine/src/ai/index.ts`
- **影响文件**：`packages/engine/src/__tests__/ai-follow.test.ts`

## 2026-07-18 16:54

### 修正 isOnlyLegalPlay + 对子跟牌分支缺少 shouldAvoid

**问题 1**：甩牌含对子+单张时，`isOnlyLegalPlay` 误判为唯一可出（pairCount=1 且只有 1 对），忽略多张单张可选。

**问题 2**：`followOffSuitMulti` 对子跟牌分支缺少 `shouldAvoid` 逻辑，第二家/第四家对子盖不过时不标注"尽量不加分"。

**修复**：
- `isOnlyLegalPlay`：pairCount=1+pairs.length=1 时，增加 leadLen===pairSlots 或 leadSuitCards===leadLen 的精确条件
- `followOffSuitMulti`：对子跟牌分支增加 `shouldAvoid` 判断，第二家+max pattern+!tmWin 或第四家+!tmWin 时标注 avoid

**新增 1 项测试**（ai-follow.test.ts：84 项），431 项通过。

- **影响文件**：`packages/engine/src/ai/index.ts`
## 2026-07-18 16:05

### 完善吊主跟牌规则 + 新增测试

**新增 11 项测试**（ai-follow.test.ts：83 项），430 项通过。

覆盖：
- 吊主单张第二家出小、有拖拉机抢最大、有甩牌抢 ≥A
- 吊主单张有分用最大、无分用 ≥A、无 ≥A 用最大
- 吊主对子有分用最大对子
- 第四家跟副牌单张优先分牌盖
- 跟牌拖拉机最小不能盖时扫描更大者
- 缺门第三家队友已大垫分牌不加分时毙

**影响文件**：`packages/engine/src/ai/index.ts`
**影响文件**：`packages/engine/src/__tests__/ai-follow.test.ts`

## 2026-07-18 12:30

### 跟牌策略完善：吊主盖过规则 + 第四家单张优先分牌

**问题 1**：第四家跟副牌单张盖过时，选最小能盖过的牌（如 ♣Q），未优先用分牌（如 ♣K）。

**问题 2**：吊主跟牌缺少"有分用最大，无分单张用 ≥A"规则，以及第二家抢领出权逻辑。

**修复**：

1. **第四家单张分牌优先**（`followOffSuitSingle`）：第四家盖过时，优先选能盖过的分牌。

2. **吊主单张盖过规则**（`followTrumpLead`）：
   - 第二家：一般出小；有拖拉机→用最大抢；有甩牌→用 ≥A 抢
   - 其他家：有分→用最大盖；无分→用 ≥A 盖（无 ≥A 则用最大）

3. **吊主对子盖过规则**（`matchTrumpPattern`）：有分→用最大对子盖。

**影响文件**：`packages/engine/src/ai/index.ts`

## 2026-07-18 12:15

### 修正：缺门且队友已大可加分时不应毙牌

**问题**：缺门时无条件进 `trumpKill`，即使队友已经赢了。例如队友领出副牌 A（最大），对手跟小牌，自己是第三家缺门——应通过垫分牌加分而非浪费主牌毙。

**修复**（`followOffSuit` void 分支）：缺门时先检查 `tmWin && canAddPoints`——队友已大可安全加分则垫分牌；否则正常毙牌。

**影响文件**：`packages/engine/src/ai/index.ts`

## 2026-07-18 12:00

### 修正：不指定花色时不应跳过人类亮主

**问题**：`doReveal` 的 `skipPlayer` 参数始终设为 `forcedDeclarer`，导致未指定花色时（不自动亮主）也跳过人类玩家的亮主提示。

**修复**：仅在 `autoReveal` 为 true（明确指定了花色）时才跳过该玩家。

- **影响文件**：`packages/cli/src/index.ts`

## 2026-07-18 11:40

### 拖拉机跟牌修复：扫描能盖过的拖拉机

**问题**：`tryMatchTractorSlots` 选取最短/最小的拖拉机，若不能盖过则直接放弃，不检查其他拖拉机能否盖过。

**修复**（`matchTrumpPattern`、`followOffSuitMulti`、`trumpKill`）：所选拖拉机不能盖过时，反向排序重试找能盖过的。

**影响文件**：`packages/engine/src/ai/index.ts`

## 2026-07-18 00:25

### 对子跟牌修复：扫描能盖过的对子 + 第四家优先用分牌盖

**问题**：`pairKillSort` 选取最小对子后，若不能盖过则直接放弃，从不检查其他对子能否盖过。例如 AI 有 ♣4♣4 和 ♣10♣10，跟 ♣8♣8 时选 ♣4♣4 盖不过，就垫了。

**修复**：

1. **扫描能盖过的对子**（`followOffSuitMulti`、`followTrumpLead`）：最小对子不能盖过时，扫描其余对子，选最小的能盖过的对子。

2. **第四家优先用分牌盖**（`followOffSuitMulti`、`followTrumpLead`）：第四家能盖过时，有分对子则用分对子盖（最小），无分则用最小能盖过的。

3. **毙牌对子扫描**（`trumpKill`）：毙牌时选中的对子不能毙则扫描其余能毙的。

**新增 4 项测试**（ai-follow.test.ts：72 项），419 项通过。

- **影响文件**：`packages/engine/src/ai/index.ts`
- **影响文件**：`packages/engine/src/__tests__/ai-follow.test.ts`

## 2026-07-17 23:50

### 调试模式首局设定：指定等级花色和庄家

**功能**：调试模式下新增首局设定 prompt，可指定等级花色和庄家，被指定的庄家发牌时自动获得亮主需要的牌。

**Prompt 1 — 等级花色**（例如 `2C`、`KNT`）：
- 等级支持数字（2-10）和 J/Q/K/A，大小写不敏感
- 花色 S/H/C/D → 对应花色，NT → 无主，不填 → 随机

**Prompt 2 — 指定庄家**：
- `p0`-`p3` 指定，`n` 不指定（自然亮主），回车 = 自己
- 大小写不敏感

**rigDeck()**：发牌前洗牌，找到亮主需要的牌（NT→随机王对，花色→级牌 1~2 张随机），swap 到庄家的发牌位置，保证庄家能亮主。未指定花色时系统随机分配花色并 rig 发牌，但不自动亮主。

**自动亮主**：仅当用户明确指定花色（如 `2C`）时才自动 `tryReveal`。不指定花色但指定庄家时，庄家仍然能亮主但自主决定是否亮。不指定庄家（n）时不做任何干预。

- **影响文件**：`packages/cli/src/index.ts`

## 2026-07-17 21:03

### 新增 exhaustive 逐卡验证：4 视角 × 3 玩家 × 12 常主逐卡归属检查

**新增**：Post-trick 多视角测试补充 exhaustive 逐卡验证——4 视角 × 3 玩家 × 12 常主 = 144 次逐卡归属检查（含底牌共 180 次），出牌前后各一轮。

**新增 3 项测试**（ai-nt-tracking.test.ts：41 项），415 项通过。

- **影响文件**：`packages/engine/src/__tests__/ai-nt-tracking.test.ts`

## 2026-07-17 19:50

### Post-trick 多视角无对扣除推理测试 + void-after-play 修复

**场景**：P1 吊 SJ 对后，P2（1张，不足2张）和 P3（2张，未跟对）均受扣除，P0 出 H-2 对无扣除。

**新增 void-after-play 规则**：多张吊主时，跟牌者打出 M < N 张主牌，说明只有 M 张主，打出后手牌无常主 → 所有视角下该玩家的 `possibleTrumps` 清空。

**关键验证**：
- P2 1张 < 2张 → void-after-play 清空（所有视角 `possibleTrumps[2] = []`）
- P3 未跟对 → no-pair 扣失去一张 C-2（C-2-0 和 C-2-1 可凑对）
- P0 视角下每个 suit-rank 最多 1 张 → 不触发 no-pair 扣除
- P1（庄家）视角仅剩 BJ-0, C-2-0 两张在 {0,3} 间模糊

**P3 出牌前视角计数修正**：`possibleTrumps` 从 9/10/8/10 修正为 8/9/7/9

**场景细节**：P0(4)→H-2-0,H-2-1,BJ-0,C-2-0 | P1(4)+S-2-0底→SJ-0,SJ-1,D-2-0,C-2-1 | P2(1)→D-2-1 | P3(2)→S-2-1,BJ-1

**新增 1 项测试**（ai-nt-tracking.test.ts：39 项），413 项通过。

- **影响文件**：`packages/engine/src/ai/nt-tracking.ts`
- **影响文件**：`packages/engine/src/__tests__/ai-nt-tracking.test.ts`

## 2026-07-17 00:15

### 多视角亮主推理测试：直接验证 possibleTrumps 具体内容

**场景构造**：P0 亮红桃 2 单张，P1 用对小王反无主（庄家）。全部分配：
- P0 手牌：H-2-0, H-2-1, BJ-0, C-2-0（4张）
- P1 手牌：SJ-0, D-2-0, D-2-1, C-2-1；底牌 SJ-1（4+1张）
- P2 手牌：BJ-1（1张）
- P3 手牌：S-2-0, S-2-1（2张）

**6 项多视角测试**，直接验证每个玩家视角下其他玩家的 `possibleTrumps` 具体包含/不包含哪些 card ID：

- `knownTrumpsPerPlayer`：手牌常主在已知列表，非庄家亮主者的牌确定在其手牌
- P0 视角：P1/bottom 含 2 张 SJ，P2/P3 不含 SJ
- P1（庄家）视角：bottom 为 null，H-2-0 只在 P0，所有位置无 SJ
- P2 视角：P1/bottom 含 SJ，P3 无 SJ 无 H-2-0
- P3 视角：对称验证
- 跨视角一致性：非 P1 视角一致同意只有 P1/bottom 可以含 SJ

**新增 6 项测试**（ai-nt-tracking.test.ts：38 项），412 项通过。

- **影响文件**：`packages/engine/src/__tests__/ai-nt-tracking.test.ts`

## 2026-07-16 23:00

### 新增 /tracker 命令，/hand 支持显示所有手牌

**`/tracker [n]`（别名 `/tr`）**：显示常主记牌器（仅无主模式 + debug 模式）：
- 指定玩家（0-3）：从该玩家视角显示手牌常主、各位置可能常主（按 suit-rank 分组）、汇总行（无主标记、分布确定、王控制）、详情行（有对、可能有王）、计数行（对手常主下限、剩余王、张数范围）
- 不指定：循环显示 4 个玩家的记牌器

**`/hand [n]` 增强**：不带参数时循环显示全部 4 个玩家的手牌

- **影响文件**：`packages/cli/src/index.ts`

## 2026-07-16 22:30

### 亮主信息推理：基于公开亮主记录推断常主归属

**亮主信息是公共信息**，所有玩家均可基于亮主记录推断其他玩家是否可能持有特定常主：

- **王对亮主（strength ≥ 3）**：揭示者持有全部两张对应等级的王
- **级牌对亮主（strength ≥ 2）**：揭示者持有全部两张该花色级牌
- **单张亮主（strength = 1）**：揭示者持有一张，另一张仍不确定
- **提前亮主被反**：先亮主者（非庄家）的牌不确定仍在手牌中
- **庄家亮主**：最后亮主的是庄家，亮出的牌在 `{庄家, 底牌}`，非 `{庄家}` 确定

**修正**：
- `remainingBigJokers`/`remainingSmallJokers` 只统计模糊牌（`locs.size > 1`），已确定归属的不计入
- `allUnseenJokersOnOurSide` 将庄家队友的底牌视为我方
- `isOurSideLoc` 考虑底牌归属：庄家是队友时底牌是我方

**新增 9 项测试**（ai-nt-tracking.test.ts：23→32 项），392 项通过。

- **影响文件**：`packages/engine/src/ai/nt-tracking.ts`
- **影响文件**：`packages/engine/src/__tests__/ai-nt-tracking.test.ts`

## 2026-07-15 23:00

### NT 常主记牌器与吊主策略

**常主记牌器**：
- `possibleTrumps`（5 个位置，自己为 null，庄家底牌为 null）
- `isFullyDetermined`（12 张全部确定归属）、`canFormPair`（是否还能形成对子）
- `canHaveJoker`/`canHaveBigJoker`/`canHaveSmallJoker`（王的可能性）
- `minTrumpCounts`/`maxTrumpCounts`（手中常主张数范围）

**追牌算法**：
- 初始化：手牌和底牌（庄家已知）的常主从可能列表排除
- 打出常主→从所有可能中删除（已不在手牌）
- 吊主对/拖拉机且玩家未跟对→无对扣除（每 (suit,rank) 组合最多留 1 张）
- 吊主时垫副牌→该玩家可能列表清空（已无常主）
- 底牌位置不受无对扣除和清空规则影响

**推断辅助函数**：
- `canPlayerBeatSingle/Pair` / `canAnyOpponentBeatSingle/Pair`
- `canFormJokerPair` / `opponentsHaveTrump`

**NT 吊主策略**：规则 ②③④⑤⑥ 全部实现
- ⑤ 小王对+级牌对拖拉机且对手无法管→出拖拉机
- ③ 级牌对+对手无王对→出级牌对
- ④ 单大王+对手有主→出大王；单小王+大王全在我方→出小王
- ② 剩余王全在我方→上级牌清主
- ⑥ 对手无对→安全吊单张；否则不吊

**跟牌增强**：`followNTTrumpLead` 多张跟牌时优先匹配对子，使用 `pairKillSort` 避免拆拖拉机

**修复**：`nt-tracking.ts` 第 67 行同义反复 bug（`cards === cards` 恒为 true）

**新增 14 项测试**（ai-nt-tracking.test.ts：23 项），383 项通过。

- **影响文件**：`packages/engine/src/ai/types.ts`
- **影响文件**：`packages/engine/src/ai/nt-tracking.ts`
- **影响文件**：`packages/engine/src/ai/context.ts`
- **影响文件**：`packages/engine/src/ai/index.ts`
- **影响文件**：`packages/engine/src/__tests__/ai-nt-tracking.test.ts`

## 2026-07-15 20:29

### 取消"用拖拉机跟牌"理由，统一为同花色出大/出小

**跟拖拉机理由统一**：
- `followTrumpLead` 和 `followOffSuitLead` 中拖拉机匹配分支，固定的 `用拖拉机跟牌` 改为基于 `canBeat` 动态判断 `同花色出大` / `同花色出小`
- 与对子、单张跟牌的理由体系保持一致

**策略文档修正**：
- `strategy-rules.md` 2.3 节移除「不能匹配但能盖过」的矛盾描述（不匹配拖拉机就无法盖过）
- 理由列表中移除 `用拖拉机跟牌`

- **影响文件**：`packages/engine/src/ai/index.ts`

## 2026-07-14 11:55

### 毙牌逻辑修复：按分数选择最小/最大牌

**毙牌大小选择**：
- 无分数 → 用最小能毙的主牌（单张/对子/拖拉机），其余从小到大填充
- 有分数 → 纯单牌用不小于A级的主牌（无则用最大），含对子/拖拉机直接出最大
- 盖毙 → 始终用最小能盖过前人的牌

**填充牌统一从小到大**：关键毙牌之外的填充牌按 rank 升序排列，不调用 discardSort。

**修正 `getEffectiveRank` 参数**：计算 Ace 有效牌力时需传入主花色，否则返回裸 rank 14 导致所有主牌都判定为≥A。

**新增 6 项测试**（ai-follow.test.ts：68 项）：
- 无分 → 最小牌毙
- 无分 → 最小对子毙
- 有分单张 → >=A 牌毙
- 有分单张 → 无>=A 时用最大
- 有分对子 → 最大对子毙
- 盖毙 → 忽略分数，最小能盖过

- **影响文件**：`packages/engine/src/ai/index.ts`
- **影响文件**：`packages/engine/src/__tests__/ai-follow.test.ts`

## 2026-07-13 23:57

### 唯一可出判断 + 位置感知避分修复 + 吊主 canBeat 用 bestSoFar

**唯一可出判断重写**：`isOnlyLegalPlay` 改为基于牌型分析——单张时同花色只有1张、对子时只有1个对子、拖拉机时只有1套匹配拖拉机，均判定为唯一可出。

**位置感知避分修复**：
- 第三家+tmWin+非最大牌型 → 不附加加分/不加分
- 第四家+!tmWin → 总是避分
- `discardSort` 所有调用点补齐 `ctx` 参数传递
- **`discardSort` 排序逻辑修复**：`teammateWinning=true` 时非分牌未正确降权（与分牌同为 priority 0），导致加分时选不到分牌。修复为分牌 priority 0、非分牌 priority 100

**吊主单张 canBeat 修复**：`followTrumpLead` 和 `followNTTrumpLead` 单张分支改用 `bestSoFar` 的 `currentMax` 而非 `leadMax`。

**新增 5 项测试**：
- 第三家+tmWin+小牌 → 无标注
- 第四家+!tmWin+对子 → 避分
- 吊主第三家不能盖过前家已出大牌
- 吊主第三家全部盖不过
- 第三家+tmWin+拖拉机+仅1对+有分牌 → 加分包含分牌

- **影响文件**：`packages/engine/src/ai/index.ts`、`packages/engine/src/ai/utils.ts`
- **影响文件**：`packages/engine/src/__tests__/ai-follow.test.ts`

## 2026-07-12 23:12

### 吊主单张跟牌：用 bestSoFar 而非 leadMax 判断能否盖过

`followTrumpLead` 和 `followNTTrumpLead` 单张分支之前用 `leadMax`（领出牌 rank）判断是否盖过，忽略前面玩家已经出更大的牌。改为用 `bestSoFar` 的当前最大值 `currentMax`，正确判断能否盖过当前最佳。

修复前：P0 吊 S-7，P1 跟 S-9(盖过)，P2 的 S-8 仍被判定为"能盖过"（S-8 > S-7），实际 S-8 < S-9 盖不过。修复后正确判断。

**新增 2 项测试**（ai-follow.test.ts：62 项）：
- 第三家 S-8 不能盖过已有 S-9 → 用最小能盖过的 S-10
- 第三家全部盖不过 → 出最小牌

- **影响文件**：`packages/engine/src/ai/index.ts`
- **影响文件**：`packages/engine/src/__tests__/ai-follow.test.ts`

## 2026-07-12 22:28

### 甩牌 void 毙牌修复 + 毙牌理由统一 + 对子跟牌理由区分同花色出大/出小

**甩牌 void 毙牌修复**：`followOffSuitThrow` void 分支之前直接取前 N 张主牌乱毙，不检查是否匹配甩牌的对子/拖拉机牌型。改为委托 `trumpKill`，确保毙牌出牌能正确匹配领出牌型，不匹配时弃牌。

**毙牌理由统一**：毙牌理由统一为两种——首毙用 `用主牌毙`，盖过前人毙牌用 `盖毙`。去掉 `用主牌对子毙`、`用主牌拖拉机毙` 等细分理由。

**对子跟牌理由**：对子跟牌分支新增 `canBeat` 判断，能盖过用 `同花色出大`，不能盖过用 `同花色出小`。加分时 base reason 改为 `同花色出小`（队友已大无需盖过）。

**新增 1 项测试**（ai-follow.test.ts：60 项）：
- 甩牌两对 + void + 主牌对子不够 → 弃牌，不谎称毙牌

- **影响文件**：`packages/engine/src/ai/index.ts`
- **影响文件**：`packages/engine/src/__tests__/ai-follow.test.ts`

## 2026-07-12 19:08

### 短牌填充避免浪费常主（级牌）

`fillerSort` 和 `discardSort` 新增级牌降权：同优先级主牌中，非级牌优先于级牌（常主）。修复前全主牌填充按 rank 升序 → S-2(常主) 排在最前被浪费；修复后非级牌优先 → S-3 排在 S-2 前面。

discardSort 签名新增可选 `config` 参数，各调用点传入 ctx。

**新增 1 项测试**（ai-follow.test.ts：59 项）：
- 全主牌填充选 S-3 不选 S-2(常主) 和 S-10(分牌)

- **影响文件**：`packages/engine/src/ai/utils.ts`、`packages/engine/src/ai/index.ts`
- **影响文件**：`packages/engine/src/__tests__/ai-follow.test.ts`

## 2026-07-12 18:44

### 主牌跟牌理由统一为副牌跟牌理由体系

主牌跟牌理由不再使用独立命名的理由字符串，改为与副牌跟牌相同的体系：
- "用最小能盖过的主牌" → "同花色出大"
- "盖不过，出最小主牌" → "同花色出小"
- "用最小主牌拖拉机跟牌" → "用拖拉机跟牌"
- "用最小主牌对子跟牌" → "用对子跟牌"
- "跟主牌"/"出最小主牌" → "垫同花色"

同时为主牌跟牌各分支补充了位置感知的加分/不加分附加说明。

NT 主牌跟牌同理统一。

- **影响文件**：`packages/engine/src/ai/index.ts`

## 2026-07-12 18:35

### 无拖拉机填对子时补充位置感知理由和排序

`followOffSuitMulti` 的无拖拉机填对子分支之前硬编码了理由和填充排序，导致第二家加分、第三家没分可加时缺少标注。

修复后填充排序根据位置调整（第二/四家避分、第三家加分），理由通过 `annotateReason` 生成。

**新增 2 项测试**（ai-follow.test.ts：57 项）：
- 第二家无拖拉机填对子 → 避用分牌，附加尽量不加分
- 第三家无拖拉机填对子但没分 → 附加但没分可加

- **影响文件**：`packages/engine/src/ai/index.ts`
- **影响文件**：`packages/engine/src/__tests__/ai-follow.test.ts`

## 2026-07-12 18:29

### 第二/第四家跟牌最大牌型时应附加尽量不加分

新增 `isMaxPattern` 辅助函数（单张/对子大牌、含拖拉机、甩牌）。第二/第四家不能盖过最大牌型领出时，出牌理由附加 `（盖不过，尽量不加分）`。

修复分支：`followOffSuitSingle` 不能盖过、`followOffSuitMulti` 兜底、`followOffSuitThrow` 部分填充、标准短牌填充，共 4 处。

**新增 2 项测试**（ai-follow.test.ts：55 项）：
- AI-2 短牌+第二家+甩牌 → 避用分牌填充
- AI-4 第四家+甩牌 → 避用分牌

- **影响文件**：`packages/engine/src/ai/index.ts`
- **影响文件**：`packages/engine/src/__tests__/ai-follow.test.ts`

## 2026-07-12 17:11

### 甩牌检测：单张检查改为遍历全部最坏情况牌

单张可甩判断之前只检查 `worstComps.singles`，但对手可以拆对出单张。改为遍历全部 worstCase 牌（包括在对子/拖拉机中的牌），正确判断是否有任何对手牌能盖过我方单张。

修复前 KKQQ10 被建议甩 5 张（含被 A 挡住的 10），修复后正确返回 4 张（仅 KKQQ 拖拉机）。

**新增 2 项测试**（ai-throw-detector.test.ts：40 项）：
- KKQQ10 → 4 张可甩（KKQQ 拖拉机），10 被 A 挡住
- AAKK → 4 张可甩（AAKK 拖拉机）

- **影响文件**：`packages/engine/src/ai/throw-detector.ts`
- **影响文件**：`packages/engine/src/__tests__/ai-throw-detector.test.ts`

## 2026-07-12 13:58

### 跟牌理由重构：加分/不加分改为附加说明

跟牌理由格式改为"主理由（附加说明）"，不再把加分策略作为独立理由。

**新增辅助函数**：
- `isOnlyLegalPlay` — 判断出牌是否唯一合法（同花色刚好匹配张数/对子/拖拉机且无需跨花色填充）
- `annotateReason` — 根据位置、领出牌型、意图和实际出牌计算附加说明

**附加说明类型**：
- 唯一合法 → `（唯一可出）`
- 加分成功 → `（队友已大，尽量加分）` / `（队友出拖拉机，尽量加分）`
- 加分失败 → `（但没分可加）`
- 避免加分 → `（盖不过，尽量不加分）`
- 避免失败 → `（尽量少加分）`
- 分牌盖过 → `（用分牌盖）` / `（用最小牌盖）`

**修改点**：
- `followOffSuitSingle` — 4处理由改为 base+annotation
- `followOffSuitMulti` — 3处理由改为 base+annotation
- `discardNonTrump` — 1处理由改为 base+annotation
- `followOffSuit` — 签名增加 trumpCards 参数

**新增 5 项测试**：第三家加分/拖拉机加分/不加分、第二家不加分

- **影响文件**：`packages/engine/src/ai/index.ts`
- **影响文件**：`packages/engine/src/__tests__/ai-follow.test.ts`

## 2026-07-12 11:05

### 毙牌/跟牌避免拆拖拉机对子

新增 `pairKillSort` 排序器，毙牌和跟牌选择对子时优先不拆拖拉机对子。排序：非拖拉机对子 > 拖拉机对子 > 同档内非分对子 > 最小有效rank。

兜底：所有对子都在拖拉机内时，选择最小的拖拉机对子。

修复点数：`trumpKill`、`aiFollowTrumpOnly`、`followOffSuitMulti`（2处），共4处对子选择点。

**新增 2 项测试**（ai-follow.test.ts：50 项）：
- 有拖拉机对子+独立对子时选独立对子不拆拖拉机
- 无独立对子时兜底选最小拖拉机对子

- **影响文件**：`packages/engine/src/ai/index.ts`
- **影响文件**：`packages/engine/src/__tests__/ai-follow.test.ts`

## 2026-07-12 00:52

### 毙牌正确性修复：区分毙和盖毙 + 增加11项毙牌测试

**毙 vs 盖毙区分**：毙牌理由现在根据是否已有人主牌毙过来正确区分——用主牌杀副牌叫「毙」，前面的毙牌需要更大主牌盖过叫「盖毙」。此前用分牌有无（`hasPoints`）错误判断。

**新增 `canTrumpKillBeat`**：用引擎 `compareTwo` 权威比较毙牌是否真正能击败当前最佳，确保所有毙牌理由都成立。

**新增 `isOverkill`**：判断 `bestSoFar` 是否已含主牌，决定是否需要在毙牌理由前加「盖」。

**多项修复**：
- 多张毙牌无法匹配牌型或盖不过时不再落到纯单牌分支（之前的错误）
- 领出对子、主牌无对子时改为弃牌（之前用单张主牌毙对子，非法）
- 单张毙牌：已有人毙过时盖不过改为弃牌

**新增 11 项毙牌测试**（ai-follow.test.ts：48 项）：
- 单张毙/盖毙各 2 项
- 对子毙/盖毙各 2 项
- 拖拉机毙/盖毙各 2 项
- 甩牌毙/盖毙各 2 项
- 毙牌失败弃牌 3 项

- **影响文件**：`packages/engine/src/ai/index.ts`
- **影响文件**：`packages/engine/src/__tests__/ai-follow.test.ts`

## 2026-07-12 00:15

### 位置感知加分规则修复 + 短牌填充理由修正

**位置感知加分**：新增 `canAddPoints` 辅助函数。第四家队友已大总是加分；第三家仅在领出最大牌型（单张/对子大牌、含拖拉机、甩牌）时加分。修正了三处调用点（单张跟牌、对牌填充、无法匹配牌型兜底）。

**单张跟牌修复**：队友已大时不尝试盖过队友，直接出小/加分。

**对子填充修复**：对牌匹配后，填充牌按加分规则排序，而非整手早退。

**`discardSort` 修复**：加分时改为降序排列（优先甩大分牌），避免排序为升序时优先垫小分牌。

**短牌填充理由**：根据填充牌内容动态选择——含主牌时 `同花色不够，垫主牌`、含其他花色时 `同花色不够，垫其他花色`、全同花色时 `垫同花色`。

**新增 8 项测试**（ai-follow.test.ts：32 项）：
- 第三家+甩牌/AA对子/单A大牌 → 加分
- 第三家+小牌 → 不加分
- 短牌填充理由（垫主牌/垫其他花色/垫同花色）

- **影响文件**：`packages/engine/src/ai/index.ts`、`packages/engine/src/ai/utils.ts`
- **影响文件**：`packages/engine/src/__tests__/ai-follow.test.ts`

## 2026-07-11 22:21

### 调试模式异常转储

调试模式下 `doPlayPhase` 捕获 `doPlayerTurn` 抛出的异常，打印错误信息和调用栈，并将完整游戏状态（手牌、出牌历史、主牌配置、分数等）序列化为 JSON 保存到 `crashes/` 目录，便于排查。

- **影响文件**：`packages/cli/src/index.ts`

## 2026-07-11 22:16

### computeBestSoFar 越界崩溃修复

`computeBestSoFar` 在只有 2-3 家出牌时调用了 `determineWinner`，该函数固定遍历 4 家导致 `plays[i]` 为 `undefined` 引发 `TypeError`。
修复：出齐 4 家时用 `determineWinner`，未出齐时直接用 `compareTwo` 遍历已有出牌。

- **影响文件**：`packages/engine/src/ai/context.ts`

## 2026-07-11 22:09

### AI 模块重构：模块拆分 + 策略全面重写 + 68 项新测试

**架构重构**：AI 模块从单文件 675 行拆分为 7 个文件：
- `index.ts` — 公共 API（领出策略优先级链、跟牌策略按领出类型+位置感知分支）
- `types.ts` — `AIContext`（扩展 `TrumpDeclaration`，含角色、分数、手牌数、牌局历史、NT 跟踪）、`NTTrumpState`、`PlayPosition`
- `context.ts` — `buildAIContext(state,idx)` 从 GameState 构建完整决策上下文；`computeBestSoFar` 从 CLI 移入引擎复用
- `nt-tracking.ts` — NT 牌跟踪纯函数（枚举 12 张主牌、追踪已出/已知位置、推断对手主牌数和王分布）
- `throw-detector.ts` — 甩副牌检测（构造"其余牌全在一家"最坏情况，从大到小判断单牌/对子/拖拉机是否可甩）
- `bottom-strategy.ts` — 扣底策略（有主优先扣绝一门、NT <=6 张无分扣绝、均匀扣底）
- `utils.ts` — 共享辅助函数（位置判断、排序器、显示名称）

**领出策略（按优先级链 4>1>3>2>5>6>7）**：
- 4: 甩副牌（检测必然可甩的组合）
- 1: 出副牌大牌 A/K 单张或对子（级牌时 K/A 为顶张）
- 3: 出拖拉机（主/副均可，庄家>=20 张不领出主拖拉机、庄家对家永不出主拖拉机）
- 2: 出对牌（主/副均可，副牌 J+ 优先，同上庄家限制）
- 5: 吊主（最小主牌）
- 6: 副牌单张小牌
- 7: 最后一张

**跟牌策略**：按领出类型+位置感知分支（同花色/毙牌/垫牌、位置加减分规则、NT 吊主规则）

**CLI 集成**：AI 调用改为 `buildAIContext(state, idx)` 传入完整上下文；删除 CLI 本地 `computeBestSoFar`（已移至引擎）

**新增测试**（15 文件、324 项）：
- `ai-throw-detector.test.ts`：38 项
- `ai-leading.test.ts`：14 项
- `ai-nt-tracking.test.ts`：9 项
- `ai-bottom-strategy.test.ts`：7 项

- **影响文件**：`packages/engine/src/ai/*.ts`（7 文件新增/重构）
- **影响文件**：`packages/engine/src/__tests__/ai-*.test.ts`（4 文件新增）
- **影响文件**：`packages/cli/src/index.ts`（上下文传入）

## 2026-07-08 00:02

### 缺门多张毙牌时匹配领出牌型：用主牌对子/拖拉机毙

多张缺门时，AI 现在优先用主牌对子/拖拉机匹配领出牌型，而非盲目取最强主单牌：
- 领出对牌 → 用最小非分主牌对子毙（`用主牌对子毙`）
- 领出拖拉机 → 用最小主牌拖拉机毙（`用主牌拖拉机毙`）
- 领出单牌 → 用最强主牌毙

- **影响文件**：`packages/engine/src/ai/index.ts`

## 2026-07-07 23:51

### 修复缺门时浪费主牌的问题 + pairSortAsc 对牌排序

**缺门主牌盖毙/毙牌优化**：
- 单张缺门时，先判断能否盖过当前最大牌，不能则改为垫副牌而非浪费主牌
- 两种例外：全主手牌盖不过时必然出主牌；保留分牌优先垫非分副牌
- 多张缺门时用最小主牌而非最大（盖毙效果相同，保留大主牌）
- 理由区分：`用主牌盖毙`（能盖过）、`盖不过，垫副牌`（不能盖且有副牌）、`盖不过，出最小主牌`（全主手牌）、`无领出花色，出最小主牌`（首跟缺门）

**`pairSortAsc` 通用化**：对牌选择统一为非分对牌优先、同组取最小有效 rank，防止盲目垫分牌对。

- **影响文件**：`packages/engine/src/ai/index.ts`

## 2026-07-07 23:37

### AI 对牌跟牌优化：优先出非分对牌

`aiFollowMulti` 的无拖拉机对牌填充分支和标准对牌跟牌分支，对牌排序均改为 `pairSortAsc`：非分对牌优先、同组取最小有效 rank。避免盲目垫分牌对（如 ♦10♦10），保留分牌对到后续墩收割。

新增通用 `pairSortAsc` 辅助函数（已在 `aiFollowTrumpOnly` 中复用）。

- **影响文件**：`packages/engine/src/ai/index.ts`

## 2026-07-07 23:20

### AI 出牌策略优化

**领出优化**：
- L1 理由改为「领出拖拉机（N对）」（去掉「清主牌」后缀，因拖拉机不分主副）
- L4 新增 K 领出：A 是级牌时 K 是副牌最大，也可用来清副牌

**跟牌优化**：
- F1/T4：队友已大垫分时确保选的是分牌（5/10/K），而非任意大牌
- F10 改为「垫副牌」、F11 改为「垫牌(含主牌)」，区分是否混合了主牌
- T2/T3：打最小主牌时避免浪费常主（优先选非分、低 rank 的单牌）
- F6/T7/T9：填对子时优先非分对牌，避免盲目垫分数对
- `fillerSort`：短牌填充时优先垫副牌（非主牌），避免无故垫主牌
- `discardSort` 重构：统一逻辑，优先选非分牌

- **影响文件**：`packages/engine/src/ai/index.ts`

## 2026-07-06 20:18

### 调试模式恢复原有出牌提示

调试模式下提示恢复为「编号或 /debug 命令:」，因为调试模式支持的命令不止 `/hint` `/score` `/bottom`。非调试模式维持限制版提示。

- **影响文件**：`packages/cli/src/index.ts`

## 2026-07-06 20:14

### 输入校验 + 测试：拒绝无效手牌编号

`parseCards` 重构为独立模块 `cli/src/parse.ts`，新增完整参数校验：所有编号必须为数字且在范围内。

**新增 14 项 CLI 测试**（`cli/src/__tests__/parse.test.ts`）：
- 3 项有效编号（单个、多个、最大号）
- 空输入返回空
- null trump 配置可用
- 5 项无效编号（超出范围、负数、非数字、混合、极大值）
- 空手牌
- 扣底场景（33 张手牌，8 张选择）

- **影响文件**：`packages/cli/src/parse.ts`（新增）、`packages/cli/src/__tests__/parse.test.ts`（新增）、`packages/cli/src/index.ts`

## 2026-07-06 20:07

### 修复 parseCards 接受无效编号：越界/非数字直接拒绝并提示重试

**问题**：`parseCards` 对无效编号（越界、非数字）静默忽略，可能导致实际打出的牌与输入不符；扣底流程同样缺少校验。

**修复**：`parseCards` 返回前验证全部编号——越界或非数字直接报错并要求重试；扣底（33 选 8）流程同步加校验。

**无新增测试**，256 项测试通过。

- **影响文件**：`packages/cli/src/index.ts`

## 2026-07-06 19:57

### 手牌排序优化：同 rank 同组按花色 S-H-C-D 展示

`sortHand` 新增花色 tiebreaker：同组同 rank 的牌（如副级牌 ♥2♣2♠2♥2）现在按 ♠♥♣♦ (S-H-C-D) 顺序展示，而非之前的随机顺序。

- **影响文件**：`packages/engine/src/model.ts`

## 2026-07-06 00:14

### AI 跟牌回归测试：新增 4 项方块主 level=2 真实场景

复现用户反馈的崩溃场景，确保 AI 跟牌始终合法：

1. **主拖拉机 D2D2H2H2** → AI 用对小王+最小主单牌跟牌
2. **甩牌：大王对 + 主拖拉机 D2D2H2H2** → AI 匹配拖拉机槽位 + 填对子
3. **黑桃 AQQ** → AI 有对必跟对
4. **草花 AKK** → AI 有对必跟对

- **影响文件**：`packages/engine/src/__tests__/ai-follow.test.ts`

## 2026-07-06 00:08

### 修复全主牌领出时 AI 跟牌崩溃

**根因**：3 个 bug 叠加导致 AI 无法跟出合法牌型，进而触发降级链最终崩溃。

1. **CLI `leadSuit` 空指针覆盖**：全主牌领出时 `leadSuit` 为 `null`，`null || cards[0].suit` 把 `null` 覆盖为方块花色，导致 AI 跟牌按「有方块牌必须跟」处理，只出了 4 张方块单牌。

2. **`aiFollowTrumpOnly` 无拖拉机时不填对子**：领出拖拉机（2 对）但手牌只有 1 对小王无拖拉机时，直接出 4 张最小单牌，不符合「有对子必须尽力配对」的跟牌规则。

3. **`aiFollowMulti` 同样问题**：纯拖拉机领出时 `leadPairs.length === 0`，无拖拉机可用后直接退到单牌路径。

**修复**：
- `leadSuit` 改用 `!= null` 判断避免空指针覆盖
- 两个 AI 函数在无拖拉机可用时主动用对子填充

- **影响文件**：`packages/cli/src/index.ts`、`packages/engine/src/ai/index.ts`

## 2026-07-05 23:52

### 调试模式：人类庄家时 AI 在发牌阶段不亮主

当人类玩家（P0）是第一局庄家时（`DEBUG && declarerIndex === 0`），AI 在发牌阶段不主动亮主，等人类在亮主阶段放弃亮主后，AI 才亮主。人类亮主后 AI 仍可反主。

- **影响文件**：`packages/cli/src/index.ts`

## 2026-07-05 22:15

### 非调试模式 UX 改进

**命令限制**：非调试模式下只保留 `/score`（查看得分）和 `/hint`（出牌建议），其他 debug 命令（`/hand`、`/history`、`/bottom`、`/dump` 等）不再可用。

**提示文本**：出牌输入提示从「编号或 /debug 命令」改为「编号或/hint查看提示、/score查看目前得分」。

**/score 不暴露底牌**：非调试模式下 `/score` 不再显示底牌内容和底牌分数（保留闲家得分和已拿分数牌）。

**甩牌失败提示**：人类玩家甩牌失败时，CLI 显示黄色提示和灰色罚分详情：
- `甩牌失败！强制出: ♦8♦8♦7♦7`
- `→ throw failed — must play longest tractor (2 pairs) (attacker penalty 1/3)`

- **影响文件**：`packages/cli/src/index.ts`

## 2026-07-05 21:59

### 修复跟牌 vs 垫牌比较：跟牌始终大于垫牌

**Bug**：非主牌领出时，`compareTwo` 未区分跟牌和垫牌，直接通过 `cardGreater` 比较 rank。垫牌的 rank 若大于跟牌则错误胜出（如领出 ♦8，跟 ♦Q 为 12，垫 ♥K 为 13 → ♥K 被判最大）。

**修复**：在 `compareTwo` 中新增 `inLeadGroup` 检查——非主牌领出且双方均无主牌时，跟随领出花色组的一方始终大于垫牌方。

**新增测试**：领出 ♦8，玩家跟 ♦Q、垫 ♥K、跟 ♦3 → 验证 ♦Q 获胜而非 ♥K。

- **影响文件**：`packages/engine/src/comparing/index.ts`、`packages/engine/src/__tests__/comparing.test.ts`

## 2026-07-05 21:45

### 幻影对牌测试：验证逐玩家检测也消除跨玩家幻影对牌

**问题**：甩 A+JJ 时，如果 KK 的两张 K 分属两个不同玩家，合并后会被检测为更高对牌挡住 JJ。

**修复**：之前的逐玩家检测已一并解决此问题（`extractComponents` 对每个玩家独立调用）。新增 2 项测试确认：
- KK 分散两人 → 甩牌通过
- KK 在同一人手中 → 甩牌被拦截

- **影响文件**：`packages/engine/src/__tests__/throw-validation.test.ts`

## 2026-07-05 17:59

### 概念重命名：dealer → declarer（庄家）

「庄家」和「发牌者」是同一个身份——拿到并处理底牌的人、领出第一墩的人。不存在独立的「发牌人」概念。

**变更**：`GameState.dealerIndex` → `declarerIndex`，`gameLoop(dealerIndex)` → `gameLoop(firstDeclarer)`，`finalize(dealerIndex)` → `finalize(declarerIndex)`，相关参数、注释、序列化字段全部统一。

**新增 5 项完整两局场景测试**：模拟 P0 初始庄家、P2 亮主、庄家保级后 dealer 轮换的完整链路。

- **影响文件**：`packages/engine/src/types.ts`、`packages/engine/src/revealing/index.ts`、`packages/engine/src/game/index.ts`、`packages/engine/src/model/serialize.ts`、`packages/cli/src/index.ts`、`packages/engine/src/__tests__/declarer-rotation.test.ts`

## 2026-07-05 16:58

### 修复 dealer 轮换逻辑：始终从当局庄家计算下局 dealer

**问题**：之前 `gameLoop` 维护独立的 `dealer` 变量，每次增量更新（`dealer + 1` 或 `dealer + 2`），与当局庄家无关。这导致首局亮主者抢走庄家后，下局 dealer 仍从初始发牌者计算，而非从当局的实际庄家计算。

**修复**：`nextDealer` 始终从 `gameState.trumpDeclaration.declarerIndex` 计算，不再沿用旧 dealer 值。首局庄家由亮主结果确定后，后续局 dealer 均由此派生。

- **影响文件**：`packages/cli/src/index.ts`

## 2026-07-05 16:33

### 修复甩牌验证中的跨玩家幻影拖拉机检测

**Bug**：`validateThrow` 和 `resolveThrowFailure` 将所有其他玩家的牌合并后再检测拖拉机/对子，导致跨玩家产生幻影牌型。例如 ♦Q 在 AI-2 手中，♦Q 在 AI-4 手中，♦J♦J 在 AI-2 手中——合并后检测出 QQJJ 拖拉机，实际上任何单个玩家都没有这个拖拉机。

**修复**：改为逐个玩家独立检测。每个其他玩家的手牌分别过滤、分别 extract 组件、分别与领出的子牌型比较。只有单个玩家持有的拖拉机/对子/单牌才能拦截甩牌。

**新增 2 项测试**（`throw-validation.test.ts`）：
- Q+J 分散在多个玩家 → 甩牌通过（无幻影拖拉机）
- 单个玩家持有 QQJJ → 甩牌被拦截

- **影响文件**：`packages/engine/src/leading/index.ts`、`packages/engine/src/__tests__/throw-validation.test.ts`

## 2026-07-05 12:52

### 庄家轮换修正 + 11 项测试

**修复**：`gameLoop` 中庄家保级时的 dealer 轮换逻辑从 `不变` 改为 `轮换到对家（队友）`。

**正确规则**：
- 闲家上台（attacker ≥ 80）→ dealer +1 → 另一方做庄
- 庄家保级（attacker < 80）→ dealer +2 → 队友做庄

**新增 `declarer-rotation.test.ts`**（11 项测试）：

**第一局**（`isFirstRound=true`）：
- 玩家亮主 → 亮主者即为庄家
- 反主 → 最终反主者为庄家
- 无人亮主 → dealer 叫主并成为庄家

**后续局**（`isFirstRound=false`）：
- 有人亮主/反主 → 庄家始终是 dealer，亮主者只决定主花色
- 无人亮主 → dealer 叫主并成为庄家
- 庄家保级 → dealer 轮换到对家（队友）
- 闲家上台 → dealer 轮换到下一家

- **影响文件**：`packages/cli/src/index.ts`、`packages/engine/src/__tests__/declarer-rotation.test.ts`（新增）

## 2026-07-05 12:28

### 拖拉机检测修复：级牌与非级牌同花色使用 effective rank 判断连续性

**修复**：之前仅用 `isTrump` 检查无法区分同为主牌的级牌与非级牌（如红桃主时 ♥3 和 ♥2 都是 trump），需用 `getEffectiveRank` 判断两者的 trump 排序是否相邻。

**逻辑**：`areConsecutiveSameSuit` 中，涉及级牌的配对改用 `Math.abs(getEffectiveRank(a) - getEffectiveRank(b)) === 1` 判断。

### 拖拉机链全面测试：新增 57 项跨等级/主牌测试

**新增 `tractor-chains.test.ts`**：覆盖 4 种等级配置下的同花色和跨组拖拉机链：

| 等级 | 主牌 | 测试数 | 关键场景 |
|------|------|--------|----------|
| 2 | 红桃 | 14 | H-33+22 否（级牌断链）、BJ-SJ-H2 3p、H2-S2-HA 3p |
| A(14) | 黑桃 | 23 | S-AA+KK 否、SJ+SA+HA 3p、SA+HA/DA/CA √、HA+DA/CA 否、多 Ace 否 |
| 10 | 草花 | 11 | C-1010+99 否、C-99+88/JJ+99√（跳过 10） |
| K(13) | NT | 9 | S-KK+QQ 否、S-AA+QQ√（跳过 K）、BJ+SJ+HK 3p |

- **影响文件**：`packages/engine/src/pattern/index.ts`、`packages/engine/src/__tests__/tractor-chains.test.ts`（新增）

## 2026-07-05 12:02

### 庄家轮换修正：后续局亮主者不自动成为庄家

**修复**：第一局亮主者即为庄家，但后续局庄家由上一局结果确定（闲家上台则轮换），亮主者只决定主花色，不改变庄家归属。

**之前**：`finalize` 始终将亮主者设为 `declarerIndex`，导致 AI-4 亮主后错误地成为第二局庄家。

**之后**：`finalize` / `finalizeReveal` 新增 `isFirstRound` 参数。第一局行为不变；后续局庄家始终是 dealer，亮主者只贡献 trump suit。

- **影响文件**：`packages/engine/src/revealing/index.ts`、`packages/engine/src/game/index.ts`、`packages/cli/src/index.ts`

### 拖拉机检测修复：级牌与非级牌同花色不能形成拖拉机

**修复**：级牌属于主牌组，非级牌属于其原始花色组，两者在 `areConsecutiveSameSuit` 中不应被视为同一花色组的连续对。例：♣3♣3♣2♣2（♣2 是级牌时）不再误判为拖拉机。

**之前**：`areConsecutiveSameSuit` 只检查 suit 相同即视为同花色，未排除级牌的 suit group 差异。

**之后**：新增 `isTrump(a) !== isTrump(b)` 检查，级牌对与非级牌对不能形成同花色拖拉机（它们属于不同的 suit group）。

- **影响文件**：`packages/engine/src/pattern/index.ts`

## 2026-07-05 10:51

### 甩牌罚分测试：新增 7 项测试覆盖罚分全部场景

**新增 `throw-penalty.test.ts`**（7 项测试）：

| 测试 | 场景 | 验证点 |
|------|------|--------|
| attacker fails | 闲家（P1）甩牌失败 | `attackerPoints: -10`，`throwPenalties: [0,1]` |
| defender fails | 庄家（P0）甩牌失败 | `attackerPoints: +10`，`throwPenalties: [1,0]` |
| attacker 超 3 次 | 预置 3 次罚分后再失败 | 不罚分，`max penalties reached` |
| defender 超 3 次 | 预置 3 次罚分后再失败 | 不罚分，`max penalties reached` |
| -10 clamp | `computeLevelChange(-10)` | 大光 +3 |
| -30 clamp | `computeLevelChange(-30)` | 大光 +3（理论最大罚分） |
| 75→85 上台 | 庄家甩牌失败 +10，75→85 | 闲家从保级跨过 80 分门槛上台 |

- **影响文件**：`packages/engine/src/__tests__/throw-penalty.test.ts`（新增）

## 2026-07-05 09:52

### 甩牌失败罚分规则

**规则**：
- 闲家甩牌失败一次，闲家得分 **-10**（扣 10 分）
- 庄家（含队友）甩牌失败一次，闲家得分 **+10**（加 10 分）
- 每方最多罚 **3 次**，超出不罚
- 可能产生负分，一局结束时 **负分视为 0 分**（`computeLevelChange` clamp）
- 调试模式下不触发罚分（甩牌失败直接报错让玩家重选）

**引擎实现**：
- `GameState` 新增 `throwPenalties: readonly [number, number]`（[庄家方罚次数, 闲家方罚次数]）
- `playLead` 甩牌失败时：判断玩家属于庄家方/闲家方 → 检查是否达上限 → 未达则更新 `throwPenalties` 和 `attackerPoints`
- `computeLevelChange` 改为 `Math.max(0, rawPoints)` clamp 负分
- `advanceAfterPlay` 不变，甩牌失败强制出牌与正常出牌走同一条路径

**CLI 适配**：
- `showRoundResult` 使用 `Math.max(0, attackerPoints)` 计算升级，同时显示罚分前原始得分

**`forceReason` 增强**：附加罚分信息，如 `(defender penalty 2/3)` 或 `(max penalties reached)`

- **影响文件**：`packages/engine/src/types.ts`、`packages/engine/src/game/index.ts`、`packages/engine/src/scoring/index.ts`、`packages/cli/src/index.ts`

## 2026-07-05 00:00

### 新增测试：梅花主 K 级多拖拉机拦截强制出场景

**新增 1 项测试**（leading.test.ts）：梅花主K级——领出小王+方块K+梅花AAQQ7766553322（全主），对方持 JJ10109988（4 对拖拉机）拦截 C-776655（3 对拖拉机），验证引擎强制出 776655（最长被拦截拖拉机）。

- **影响文件**：`packages/engine/src/__tests__/leading.test.ts`

## 2026-07-04 22:55

### 甩牌失败强制出小规则

**新增规则**：甩牌未通过 `validateThrow` 校验时，不再简单拒绝，而是强制打出被拦截子牌型中的最小项。

**仅针对被拦截的牌型**：例：甩 A+55（等级 2），其他玩家有对 6 挡住 55，则强制出对 5，而不是 A。

**优先级**（从高到低，仅限被拦截的牌型）：
1. **拖拉机** → 强制出连对数最多的拖拉机（同长度取最低 rank）
2. **对牌** → 强制出 rank 最小的被挡对牌
3. **单牌** → 强制出 rank 最小的被挡单牌

**调试模式 vs 正常模式**：
- 调试模式：甩牌失败视为不符合出牌规则，返回 error 让玩家重新选择
- 正常模式：甩牌失败不提示错误，直接强制打出被挡子牌型

**引擎实现**：
- **`validateThrow` 重构**：抽取 `collectOtherCards`、`checkTractorBlock`、`checkPairBlock`、`checkSingleBlock` 为可复用辅助函数
- **`resolveThrowFailure(thrown, otherHands, config)`** — 新增函数，逐个判断子牌型是否被拦截，按优先级返回 `{ forcedPlay, reason }`
- **`playCards`/`playLead`** — 甩牌失败时，`state.debug ? reject : forcePlay`

**CLI 适配**：检测 `result.forcedPlay`，显示「甩牌失败」+ 实际打出的牌。

**新增 6 项测试**（`leading.test.ts`）：
- 拖拉机被挡 + 其他正常 → 强制出拖拉机
- 两套拖拉机（3p+2p）均被挡 → 强制出 3-pair
- 对牌被挡 + 顶单未挡 → 强制出最小被挡对牌
- level=2 A+55 被 66 挡 → 强制出 55
- 仅单牌被挡 → 强制出最小被挡单牌
- 主牌拖拉机被挡 → 强制出拖拉机

- **影响文件**：`packages/engine/src/leading/index.ts`、`packages/engine/src/game/index.ts`、`packages/cli/src/index.ts`、`packages/engine/src/__tests__/leading.test.ts`

## 2026-07-04 18:00

### AI 跟牌合规性验证：新增 21 项测试确保建议始终符合规则

**新增 `ai-follow.test.ts`**：21 项测试覆盖 AI 跟牌函数在所有场景下产出均通过 `validateFollow` 校验。

| 场景分类 | 测试数 | 覆盖内容 |
|----------|--------|----------|
| 非主牌领出（黑桃） | 8 | 对牌/拖拉机/甩牌 领出，足够/短牌/缺花 |
| 短牌/缺花 | 5 | 对牌/拖拉机 领出时的全部打出+垫牌 |
| 主牌领出（cfg5） | 4 | 拖拉机领出、单张领出能盖/不能盖 |
| 主牌甩牌（方块A级） | 1 | 12 张两套拖拉机甩牌 |
| 单张非主牌 | 2 | 能盖/队友已大垫分 |
| 王领出 | 1 | 单张大王者跟牌 |

引擎层已有 `playCards` → `validateFollow`/`validateThrow` 验证层，AI 出牌失败会自动降级（lines 534-548），但此前 AI 函数无独立合规性测试，错误依赖降级掩盖。现在每个 AI 跟牌调用都先经引擎校验通过。

- **影响文件**：`packages/engine/src/__tests__/ai-follow.test.ts`（新增）

## 2026-07-04 17:39

### AI 跟牌/hint 建议修复：确保建议始终符合跟牌规则

**问题**：`/hint` 命令直接调用 AI 跟牌函数，但 AI 函数存在多处规则违反，未被验证就对用户输出错误建议。

**AI 跟牌修复**（3 处）：

- **`aiFollowMulti`**：拖拉机/甩牌领出时，原逻辑仅匹配第一条同长度拖拉机（`myTractors[0].length === leadLen`），无法处理多拖拉机甩牌和长截取。改为按 lead 的每个 tractor slot 依次匹配（优先最短可用拖拉机），并用对牌（非单牌）填充剩余位置。

- **`aiFollowTrumpOnly`**：同上问题——多张主牌领出时只取第一条拖拉机，导致甩牌场景返回张数不足。改为按 slot 匹配 + 对牌填充。

- **`aiFollowPlay`**：短牌场景（同花色牌数 < 领出张数）被当作缺花色处理，导致跟牌花色错误。新增短牌分支：全部同花色牌打出 + 垫其他花色。

**hint 安全网**：

- 在 `showHint` 中新增 `validateFollow` 验证层：AI 建议先经引擎规则校验，不通过则触发 fallback（打全部同花色牌 + 垫最小牌），fallback 也校验后再输出。
- 导出 `validateFollow`、`validateLead`、`classify` 供 CLI 使用。

- **影响文件**：`packages/engine/src/ai/index.ts`、`packages/engine/src/following/index.ts`、`packages/cli/src/index.ts`

## 2026-07-04 17:14

### 甩牌验证测试：全面覆盖副牌和主牌甩牌场景

**新增 24 项 `validateThrow` 测试**（cfg5：红桃主，等级 5），覆盖 4 种甩牌类型 × 副牌/主牌两个维度，每种场景含 pass 和 fail 用例：

| 甩牌类型 | 副牌（黑桃） | 主牌（红桃+王） |
|----------|-------------|----------------|
| 纯单牌 | 1 pass + 1 fail | 1 pass + 1 fail |
| 对牌+单牌 | 1 pass + 2 fail | 1 pass + 2 fail |
| 拖拉机+单牌 | 1 pass + 2 fail | 1 pass + 2 fail |
| 拖拉机+独立对 | 1 pass + 3 fail | 1 pass + 3 fail |

**失败场景覆盖 4 种被挡原因**：
- 更高的同长度拖拉机
- 更高的独立对牌
- 更高拖拉机内的牌挡住独立对
- 更高的单牌

测试文件同时清理了不必要的注释，保持代码简洁。

- **影响文件**：`packages/engine/src/__tests__/throw-validation.test.ts`

## 2026-07-04 16:24

### 跟牌验证：复杂拖拉机跟牌 + 模式检测修复

**新增 5 项复杂跟牌测试**（方块主，A 为等级）：

1. 领出 4 连对拖拉机 77665544：
   - 手牌对大王+对小王+对梅花A+883322 → 必须出对王+3322 拖拉机，不能出梅花A+88+3322
   - 手牌 KK+1010+99+88+33+22 → 可出 1010+99+88 拖拉机+22 补对，不能出 99+88+33+22

2. 领出 DA+HA+KK + 10109988 两套拖拉机（共 6 对）：
   - 手牌对大王+对小王+对梅花A+QQJJ+77553322 → 可出 QQJJ77553322，也可出对王+QQJJ3322

**模式检测修复**（3 处 bug）：

- **mergeChains**：合并重叠链（如 10-9 + 9-8）时，共享的 9 对被重复计入，产生 4-pair 而非正确的 3-pair。新增 ID 去重逻辑，合并时跳过已存在的卡牌。

- **crossGroupTractors**：当等级 = A 时，`tLev`（主牌级牌 A）与 `tA`（主牌 A）为同一对牌，导致 `tLev+offLev+tA` 链中 DA 被使用两次。新增 `tAisTLev` 检查，跳过重复链。

- **classify**：计算 standalone 对数时使用了全部拖拉机（含重叠）的卡牌 ID，导致未被选中的对牌也被排除。改为仅使用 `distinctTractors` 的卡牌 ID。

**computeIdealFollow 改进**：

- 拖拉机槽位匹配改为循环填充：当手牌没有足够长的单条拖拉机时，用多条短拖拉机组合填充（`remaining >= 2` 时继续尝试），使 minTotalPairs 计算更准确。
- 避免将 1-pair 的拖拉机截取（实质为普通对牌）当作拖拉机要求。

- **影响文件**：`packages/engine/src/following/index.ts`、`packages/engine/src/pattern/index.ts`、`__tests__/following.test.ts`

## 2026-07-04 13:25

### checkTractorOrThrowFollow：拖拉机个数检查提前到循环外
- **重构**：将「已出拖拉机个数 ≥ 理想个数」的检查从 for 循环内提到循环外，与逐个比对连对数的循环分离。
- **影响文件**：`packages/engine/src/following/index.ts`

## 2026-07-04 13:11

### 短牌/等牌跟牌：移除不必要的牌型检测
- **修复**：当手牌中同花色数 ≤ 领出张数时，玩家必须打出该花色全部牌，不足部分垫其他花色。此场景下玩家对该花色牌的选择没有余地，不应进行牌型匹配检测。
- **移除**：`handInGroup.length <= leadCards.length` 分支中错误的 `matchPattern` 调用——之前短牌时仍要求匹配拖拉机/对子，导致仅有单牌的玩家被错误拒绝。
- **逻辑**：短牌/等牌分支现在只验证该花色牌是否全部打出，不检查牌型。
- **新增测试**（7 项）：`short-suited / exact-count (no pattern check)` 分组：
  - exact-count + 拖拉机领出，牌全是单牌 → 合法
  - exact-count + 对牌领出，单牌 → 合法
  - short + 拖拉机领出，只有一对不要求拖拉机 → 合法
  - short + 甩牌（拖拉机+单）领出，只有单牌 → 合法
  - short + 甩牌（拖拉机+对）领出，只有一对一单 → 合法
  - short 主牌 + 拖拉机领出，主牌全是单牌 → 合法
  - exact-count + 拖拉机领出，恰好成拖拉机 → 合法
- 总计 41 项跟牌测试，107 项引擎测试全部通过。
- **影响文件**：`packages/engine/src/following/index.ts`、`__tests__/following.test.ts`

## 2026-07-03 00:05

### 测试修正：消除 lead 与 hand 的牌面重复 + 甩牌合法性校验
- **修复**：多组测试中 lead 和 hand 使用了相同的 (suit, rank) 组合，违反每张牌最多出现两次的约束。重分配所有牌面使 lead 和 hand 的 rank 互不重叠。
- **修复**：「甩牌拖拉机+对」的 lead AAKK+QQ 实际上 A-K-Q 连续（14-13-12），被 `classify` 判定为纯 3 对拖拉机而非甩牌。改为 AAKK+1010（10 与 K 不连续，有 J、Q 间隔），使其正确归类为甩牌（tractor + standalone pair）。
- **修复**：「无拖拉机全补对子」测试中 hand 的 8877 在 level=5 下是拖拉机（8-7 连续）。改为 Q-9-6（均不连续）。
- **修复**：「主牌拖拉机必须跟」拒绝用例中 hand 只有 1 张 ♥10 却试图构造 ♥1010 对子。改为 pair + 2 singles 作为拒绝场景。
- 总计 34 项测试，100 项全部通过。
- **影响文件**：`packages/engine/src/__tests__/following.test.ts`

## 2026-07-02 23:19

### 新增 26 项跟牌测试

**新增 26 项测试**（following.test.ts），覆盖全部领出牌型 × 足够同花色/短花色/缺花色场景：
- **对牌领出**（5）：足够同花色有对/无对、短花色有对/无对、缺花色
- **拖拉机领出非主牌**（6）：精确匹配、长截取、无拖拉机有对、无对无对、短花色、短花色有对
- **拖拉机领出主牌**（3）：短主牌、足够主牌精确匹配、无主牌
- **甩牌纯单牌**（3）：足够、短花色、缺花色
- **甩牌对+单**（4）：足够有对、足够无对、短有对、短无对
- **甩牌拖拉机+单**（3）：足够有拖拉机、足够无拖拉机有对、短有拖拉机
- **甩牌拖拉机+对**（2）：足够匹配拖拉机+对、无拖拉机全补对子
- 原有 7 项保留至 basic 分组，总计 33 项测试

- **影响文件**：`packages/engine/src/following/index.ts`、`packages/engine/src/__tests__/following.test.ts`

## 2026-07-02 22:18

### 跟牌规则全面重写

**总前提**：
- 同花色牌数 ≤ 领出张数：该花色全部打出，不足部分垫其他花色
- 同花色牌数 > 领出张数：必须全出该花色，且牌型尽可能匹配领出牌型

**拖拉机跟牌**：
- 优先出相同对数的拖拉机（exact 或从 longer 截取，两者同等有效）
- 都没有时出对数最接近的短拖拉机，再用其他拖拉机拆对、普通对牌补足

**对牌跟牌**：
- 手牌有对子（含拖拉机内的对子）则必须出对牌

**甩牌跟牌**：
- 将甩牌拆为拖拉机（从长到短）和对牌，依次应用上述规则

**新增 `computeIdealFollow` / `pickBestTractor`**：计算手牌能达到的最佳跟牌结构（tractor 对数 + 最小总对数），然后与实际出牌比对验证。

**影响文件**：`packages/engine/src/following/index.ts`

## 2026-07-02 00:20

### 跟牌验证修复：主牌不足时必须出全部主牌
- **修复**：领出多张主牌时，跟牌者主牌数不足领出张数的场景，之前完全跳过了主牌检测（`trumpInHand.length >= leadCards.length` 条件为 false 就直接放行），导致人类玩家可以用全副牌绕过规则。
- **修复**：改为 `mustPlay = Math.min(trumpInHand.length, leadCards.length)`，手上有几主牌就必须出几主牌，不够的部分才能用副牌填补。
- **新增测试**：`partial trump — must play all available trump when lead is multi-trump`（3张主牌面对4张主牌领出，打4张副牌被拒）
- **新增测试**：`partial trump — allowed when all available trump are played`（3主+1副正确通过）
- **影响文件**：`packages/engine/src/following/index.ts`、`__tests__/following.test.ts`

## 2026-07-01 22:00

### 创建 game 状态转换模块
- 新建 `engine/src/game/index.ts` — 纯函数状态胶水层：
  - `tryReveal(state, playerIndex, suit)` — 亮主/反主
  - `finalizeReveal(state)` — 结束亮主阶段，无人亮则庄家自动叫主
  - `playCards(state, playerIndex, cards)` — 领出/跟牌验证 + 牌型分类 + 墩结算
- **影响文件**：`packages/engine/src/game/index.ts`、`packages/engine/src/index.ts`

### 统一 ValidationResult 类型
- 将 `ValidationResult` 接口从 `leading` 和 `following` 的本地定义移至 `types.ts` 作为共享导出，消除两个模块重复导出的歧义。
- **影响文件**：`packages/engine/src/types.ts`、`leading/index.ts`、`following/index.ts`

### 类型修复
- `model.ts` — `createCard` 签名收紧为 `CardSuit`（移除字面量 `'J'`）
- `model/serialize.ts` — `comboToJSON` 修复 readonly tractors 类型错误
- **影响文件**：`packages/engine/src/model.ts`、`model/serialize.ts`

### AI 模块适配
- 修复 `ai/index.ts` 对已删除模块 `../types/play.js` 的残留引用
- 函数名 `detectTractor` → `detectTractors`（匹配 pattern 模块导出）
- 添加缺失的 `ComboClass` 和 `detectTractors` 导入
- **影响文件**：`packages/engine/src/ai/index.ts`

### CLI 适配新 engine API
- 重写 `packages/cli/src/index.ts`：函数名对齐（`cardPointsFromRank` as `cardPoints`，`isPointRank` as `isPointCard`），导入显式指定 `Suit`、`Rank`，移除废弃的 `dealCards` 导入
- 新建 `tsconfig.json`（cli、utility）支持类型检查
- **影响文件**：`packages/cli/src/index.ts`、`tsconfig.json`、`packages/utility/tsconfig.json`

### 验证
- 71 项测试全部通过
- Engine 编译无错误
- CLI 启动正常

## 2026-07-01 21:02

### 清理旧 engine 文件
- **删除**：旧 `types/card.ts`、`types/game.ts`、`types/play.ts`、`model/card.ts`、`model/deck.ts`、`model/rank.ts`、`rules/comparison.ts`、`rules/tractor.ts`、`rules/validation.ts`、`game/state.ts`（共 10 个文件）。
- **更新**：`ai/index.ts` 和 `model/serialize.ts` 改为从新 `types.ts` 和 `model.ts` 导入。
- **更新**：`serialize.ts` 中 ComboClass 的序列化适配新的 `tractors` 数组字段。
- **影响文件**：`packages/engine/src/ai/index.ts`、`packages/engine/src/model/serialize.ts`

## 2026-07-01 20:55

### comparing/index.ts: replace LeadType with ComboClass['type']
- **重构**：移除内联的 `LeadType` 类型别名和 `determineLeadType()`。
- **重构**：移除 `isPair()` 和 `isTractor()` 内联函数。
- 改用 `getLeadType()` 委托 `classify()` from pattern 模块。
- `leadType` 现在类型为 `ComboClass['type']`，不再重复定义。
- **影响文件**：`packages/engine/src/comparing/index.ts`

## 2026-06-30 23:43

### 大规模重构：engine 拆分为 10 个纯函数子模块

**新结构**：
- `types.ts` — 统一类型定义（ComboClass 新增 tractors 数组支持多拖拉机）
- `model.ts` — 卡牌工厂、牌组、等级排序、手牌排序
- `dealing/` — 发牌（随机/给定牌组）
- `revealing/` — 亮主/反主（strength: 对大王4 > 对小王3 > 对级牌2 > 单张级牌1）
- `bottom-exchange/` — 扣底策略 + 主牌警告检查
- `leading/` — 领出验证 + 甩牌检测（validateThrow）
- `following/` — 跟出验证（matchPattern 伪代码实现）
- `pattern/` — 牌型检测（classify/detectTractors/findAllPairs，支持跨组拖拉机）
- `comparing/` — 大小比较（compareTwo/determineWinner，完整甩牌+拖拉机比较逻辑）
- `scoring/` — 得分管道（一墩得分、抠底倍率、闲家累积、升级规则）

**升级规则修正**：
- 0=大光(+3)，5-35=小光(+2)，40-75=保级(+1)，80-115=上台(0)，≥120=每40分台阶+1级(不封顶)

**抠底倍率**：
- 单张×2，对子×4，拖拉机(n对)×2^(n+1)，甩牌取子牌型最高倍率

**庄家轮换**：
- 只有闲家≥80才下台，<80守庄。gameLoop 独立追踪 TeamAC/TeamBD 级别。

**新增 utility 包**：
- `compact.ts` — JSON→紧凑文本转换工具（`shortCard`/`compactRound`/`compactMatch`/`convertFile`）

**测试**：71 个新测试覆盖全部新模块（revealing/pattern/leading/following/comparing/scoring/throw-validation）。

**影响文件**：packages/engine/src/ 全面重构，新增 packages/utility/，删除旧 test 文件。

## 2026-06-28 23:56

### 计分规则重写 + 庄家轮换修正
- **计分规则**：0 分=大光(庄+3)，1-35=小光(庄+2)，40-75=保级(庄+1)，80-115=上台不升级，≥120=上台每 40 分台阶多升 1 级(不封顶)。
- **庄家轮换**：只有闲家 ≥80 才下台，否则守庄。
- **两队级别独立追踪**：`gameLoop` 分别追踪 TeamAC 和 TeamBD 的级别，结束条件为任意一方超过 A(14)。
- **影响文件**：`packages/engine/src/game/state.ts` — `computeLevelChange()`
- **影响文件**：`packages/cli/src/index.ts` — `gameLoop()`、`showRoundResult()`
- **影响文件**：`packages/cli/src/test-run.ts` — 庄家轮换逻辑

## 2026-06-28 23:00

### AI 主牌跟牌策略：默认出最小，仅必要时出大
- **修复**：`aiFollowTrumpOnly` 的主牌排序从降序改为升序（弱牌优先）。单张主牌跟牌时先尝试最小能盖过的，盖不过出最小；多张跟牌时优先匹配最小拖拉机/对子。
- 消除了「浪费大王跟大王」的问题——AI 现在只在需要盖过对方时才出强牌。
- **影响文件**：`packages/engine/src/ai/index.ts`

## 2026-06-28 22:45

### 连续对局 + 观战完整比赛流程
- **新增**：`gameLoop()` — 单局结束后自动进入下一局循环。
- **人类模式**：每局结束显示升级结果，询问「继续下一局？」（回车默认继续，n 退出）。只要人类都同意，可无限进行。
- **观战模式**：自动连续对局直至一方超过 A（14→15），无需人工干预。全程数据导出到单个 `saves/match-<时间戳>.json` 文件。
- **移除**：`startNewRound()` 内部重复调用 `showRoundResult`，统一由 `gameLoop` 管理。
- **影响文件**：`packages/cli/src/index.ts` — `main()`、`gameLoop()`、`showRoundResult()`、`sleep()`

## 2026-06-28 21:33

### AI 跟牌策略改进
- **规则 1**：跟牌时发现自己盖不过已出最大牌→出最小牌保留大牌。
- **规则 2**：跟牌时队友（同墩第二个玩家）已最大→安全垫分牌（优先出分牌）。
- **引擎**：`aiFollowPlay()` 新增可选参数 `bestSoFar` 和 `myIdx`，分发到 `aiFollowSingle`、`aiFollowMulti`、`aiFollowTrumpOnly` 子函数。
- **CLI**：新增 `computeBestSoFar()`，在 AI 跟牌和提示时传入当前墩最优信息。
- **影响文件**：`packages/engine/src/ai/index.ts`、`packages/cli/src/index.ts`

## 2026-06-28 21:09

### 人类玩家数量解析修复
- **修复**：输入 0 个人类玩家时，`parseInt("0") || 1` 把 `0` 当作 falsy 退到默认值 1，导致观战模式下仍然出现「玩家1」。
- 改为 `isNaN(parsed) ? 1 : Math.max(0, Math.min(4, parsed))`。
- **影响文件**：`packages/cli/src/index.ts`

## 2026-06-28 21:05

### 观战模式自动存档
- **新增**：4AI全自动对局结束后，自动 dump 到 `saves/shengji-auto-<时间戳>.json`，便于复盘。
- 新游戏和读档继续两种路径均覆盖。
- **影响文件**：`packages/cli/src/index.ts` — `autoDumpIfSpectator()`

## 2026-06-28 21:01

### 手牌数不等的防御性处理
- **修复**：最后一墩AI空手牌出牌 + `/hint` 崩溃的问题。根因是引擎未强制要求每墩后四家手牌数相等。
- **引擎**：`resolveTrick()` 新增不变式检查——每墩结算后检查四家手牌数是否相等，不等则提前结束本轮以避免级联崩溃。
- **CLI**：`doPlayPhase()` 每墩开始前检查全员手牌是否为空，提前退出循环。
- **CLI**：`showHint()` 对 `trickPlays` 为空或首张卡缺失增加 guard，避免 `cards[0]` 访问崩溃。
- **影响文件**：`packages/engine/src/game/state.ts`、`packages/cli/src/index.ts`

## 2026-06-28 20:35

### 主牌领出必须跟主牌（规则修复）
- **修复**：领出主牌（无论几张）时，跟牌者如果有主牌就必须跟主牌，不能垫副牌。之前只检查了多张（对子/拖拉机）的情况，单张主牌领出时漏检。
- **引擎验证**：`leadIsTrumpLead` 分支移到最前面，单张主牌领出时如果玩家有主牌但未出主牌则拒绝。
- **AI 跟牌**：主牌领出时优先用最小能盖过的主牌，盖不过也出最小主牌，只有真正无主牌时才垫副牌。
- **新增测试**：`trump-lead.test.ts` — 3 项测试（拒绝非主牌跟牌、非主牌领出时允许主杀、真无主牌时允许垫牌）
- **影响文件**：`packages/engine/src/game/state.ts` — `playCards()` 验证顺序
- **影响文件**：`packages/engine/src/ai/index.ts` — `aiFollowPlay()` 主牌领出分支

## 2026-06-28 20:22

### 存档/读档功能
- **新增**：`/dump` 调试命令，将当前对局导出到 `saves/` 目录（JSON 格式）。
- **新增**：启动时自动扫描 `saves/` 目录，列出可用存档，可选择导入。
- **新增**：读档时可选择从第几墩继续（回放或修复）。
- **引擎**：新增 `serialize` / `deserialize` / `resumeFromTrick` 函数。
- **影响文件**：`packages/engine/src/model/serialize.ts`（新增）
- **影响文件**：`packages/engine/src/index.ts`
- **影响文件**：`packages/cli/src/index.ts` — `main()`、`handleDump()`、`getSaveFiles()`

## 2026-06-28 20:15

### 闲家（攻击方）得分修正
- **修复**：引擎用 `dealerIndex`（发牌轮庄）计算攻击方团队，导致亮主/叫主玩家与发牌轮庄不是同一人时得分算错。改为用 `trumpDeclaration.declarerIndex` 计算防御方和攻击方。
- **新增测试**：`Scoring: attacker points use declarer team` — P1 叫主为庄家，P2（攻击方）赢得含 ♠5♠5（10 分）的墩，验证 `attackerPoints` 正确 = 10。
- **影响文件**：`packages/engine/src/game/state.ts` — `resolveTrick()`、`endRound()`
- **影响文件**：`packages/cli/src/index.ts` — `showScoreDetail()`
- **影响文件**：`packages/cli/src/test-run.ts` — level change 计算

## 2026-06-28 19:58

### 引擎比较逻辑修复
- **修复**：非主牌同花色之间现在正确比较 rank，高牌赢低牌（之前错误地将所有非主牌视为「垫牌」直接判先出者赢）。
- **修复**：非主牌跟领出花色 vs 垫其他花色，跟牌者胜。
- **新增测试**：`higher pair beats lower pair in same non-trump suit`（level=2）
- **新增测试**：`pair beats non-pair in same non-trump suit`
- **影响文件**：`packages/engine/src/game/state.ts` - `comparePlays()`

### AI 跟牌策略优化
- **修复**：无法匹配领出牌型时，改为出最小的牌（保留大牌），优先垫非分牌。
- **修复**：对子跟牌补单牌时，改为出最小单牌。
- **新增测试**：`AI plays smallest cards when cannot match pair pattern`
- **新增测试**：`AI discards smallest non-point when void in lead suit`
- **影响文件**：`packages/engine/src/ai/index.ts` - `aiFollowMulti()`

## 2026-06-28 19:27

### 扣底庄家手牌修正
- **修复**：人类庄家扣底时手牌只有25张的问题。现在先合并底牌（25+8=33张），展示后再选8张扣入，剩余25张。
- **影响文件**：`packages/cli/src/index.ts` - `doBottomExchange()`

### CLI 人类出牌鲁棒性
- 出牌输入支持空格分隔编号（如 `5 8`）
- 出牌前显示已选牌和张数
- 非领出时提示需跟牌张数
- 引擎拒绝时打印原因，回到选牌循环
- AI 出牌加三层降级：补/裁张数 → 手牌前N张 → 单张 → 跳过

## 2026-06-28 17:52

### 亮无主规则修正
- **修复**：必须对王（两张大王或两张小王）才能亮无主，一张大王+一张小王不能亮。
- **影响文件**：`packages/engine/src/game/state.ts`、`packages/engine/src/ai/index.ts`

### 主牌领出跟牌逻辑修正
- **修复**：NT 或花色主模式下，领出全是主牌时，跟牌者无需跟花色，但需匹配牌型（对子/拖拉机）。
- **引擎**：`state.ts` 增加 `leadIsTrumpLead` 判断
- **AI**：`aiFollowTrumpOnly()` 重写，支持对子/拖拉机匹配

### 卡牌 ID 去重
- **修复**：两副牌的同张牌（两个♠A）现在有唯一 ID（`S-14-0`, `S-14-1`），不再误判为重复出牌。
- **影响文件**：`packages/engine/src/model/deck.ts`

### findPairs 修复
- **修复**：NT 模式下不同花色的级牌不再误判为对子，增加 suit 检查。
- **影响文件**：`packages/engine/src/game/state.ts`

### 回合结束判定
- **修复**：改为「所有手牌出完」而非固定25墩。
- **影响文件**：`packages/engine/src/game/state.ts`

### 引擎比较逻辑简化
- 去除无意义的 suit 判断，主牌 vs 主牌用 effective rank，副牌 discarding 先出者胜。
- **影响文件**：`packages/engine/src/game/state.ts` - `comparePlays()`

## 2026-06-28 13:00

### 项目初始化
- Monorepo 结构（engine + client + cli）
- 双升引擎核心：Card 模型、Deck、等级排序、拖拉机检测、牌型比较、跟牌验证
- 状态机：发牌→亮主→扣底→出牌→算分
- AI 规则引擎：亮主、扣底、领出、跟牌
- React 前端：牌桌布局、牌面渲染、调试面板
- CLI 版本：交互式人类/AI 混战 + 调试命令（`/hand`, `/history`, `/score`, `/hint`）
