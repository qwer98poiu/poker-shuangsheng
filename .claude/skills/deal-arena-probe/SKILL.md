# Deal 竞技场 probe（先粗筛，再只统计实际改牌的发牌）

## 触发场景

- 任何策略/引擎改动要判断「是否更强」：先跑 3000 副全场景粗筛（第 0 节），再决定跑全场景确认还是 probe。
  **不要一上来就 probe。**
- 粗筛显示改动集中在窄分支（改判发牌占比小、但改判子集方向明确）时，用 probe 以远小于全量竞技场的样本判断。
- 需要确认「改动是否真的改牌」以及只在这批牌上算胜负。
- 策略类分析里的「该不该加分 / 为什么这么打」也可以先用 probe 定位命中面。

不要在以下场景用它：只看对局结果、不限定决策分支时，用 `arena:deal` 全场景。
**一般不运行对局竞技场（`arena`），除非用户明确要求。**

## 0. 粗筛与路由（先跑这个）

任何改动先花 3000 副全场景做一次粗筛。粗筛只用于分流，不是最终判据。

```bash
npm run arena:deal -- --min-deals 3000 --max-deals 3000 --seed <S1> \
  --strategy-a ai-latest --strategy-b <baseline> \
  --out /tmp/screen-<slug>.json
```

默认口径：6 个等级（2,5,10,Q,K,A）、固定 P0。粗筛与后续正式 run 必须同口径；
改动涉及其他庄位时，显式加 `--declarer-seats`，并让后续步骤保持一致。

读数用 JSON 里的 `stats.dealOutcome`（**不要用 `outcome.pHat`**）：

- `n = outcome.n`，`a/b/draw = stats.dealOutcome`
- `pA = (a + 0.5*draw) / n`（A 的分数；`outcome.pHat` 是 leader 的分数）
- `d = (a + b) / n`（改判发牌占比）
- `n_sub = a + b`，`q = a / n_sub`
- `q_90LB = wilsonInterval(a, n_sub, 1.282).lower`（单侧 90%）

分流：

1. `leader === 'B'` 或 `pA <= 0.5` → 停，报告无收益/回归。
2. `n_sub < 50`：
   - 纯注释/类型/重构，或明确不会改变决策 → 停。
   - 否则跑小 pilot：1000 副、新 seed、6 级、P0、无 filter、`--probe-check 1000`。
     - `affectedDeals === 0` → inert，停。
     - `affectedDeals > 0` → 只报告 `affectedRate`、`p̂_aff`、受影响发牌 A/B/平；**不自动升级**，
       正式 probe 由用户手动授权。
3. `n_sub >= 50` 且 `q_90LB > 0.5`：
   - `d >= 0.10`（影响面宽）→ **全场景分支**：

     ```bash
     npm run arena:deal -- --min-deals 3000 --max-deals 20000 --seed <S2> \
       --strategy-a ai-latest --strategy-b <baseline> \
       --out packages/arena/results/deal-arena-<slug>-confirm.json
     ```

     显著即停；到 20000 仍未显著 → 报告 `pA`、`n_F`、所需样本，不自动 probe。这是正式运行。
   - `d < 0.10`（集中改动）→ **probe 分支**：
     1. probe pilot：3000 副、新 seed S2、6 级、P0、无 filter、宽条件、`--probe-check 600`。
        读 `probe.affectedDeals`、`affectedRate = affectedDeals / acceptedDeals`、`p̂_aff`。
        `p̂_aff <= 0.5` → 报告并停（子集内无方向性证据）。
        否则估算 `n_aff`、`total_est` 写进报告，继续第 2 步。
     2. 正式 probe：`--min-deals 10000 --max-deals 20000`、新 seed S3、同条件、`--probe-check 600`（预算在 min-deals 处自动估算，无需旧参数）。
        达到 10000 副后，受影响发牌的序贯判定显著即早停（单侧每方向 99%；非 until 下 zc 由 min-deals 处
        估算的受影响网格独立校准；也可加 `--until-significant` 走固定 16 点网格 + probe 双网格，见「能力」）；到 20000 未显著 →
        报告并等手动授权，不扩大样本。这是正式运行。
4. `n_sub >= 50` 且 `q_90LB <= 0.5` → 停，报告「3000 副内改判子集无方向性证据，低于 3000 分辨率」，
   不 probe（宽而弱）。若 diff 明确指向稀有分支、3000 副没碰到，改走第 2 条的小 pilot。

估算公式（诊断用；z 取启动头/JSON `meta.significance.zc`，是名义估算，实际以序贯判定为准；until 固定 `zc=3.02`）：

- `n_F ≈ ceil((z*0.5/(pA-0.5))^2)`：全场景显著所需发牌（默认全场景 2.5k..20k 的 z≈2.95）。
- `p̂_aff = (dealA + 0.5*dealDraw) / affectedDeals`（A 的分数；`dealSignificance.pHat` 是 leader 的）。
- `n_aff ≈ ceil((z*0.5/(p̂_aff-0.5))^2)`；`total_est ≈ ceil(n_aff / affectedRate)`。
  正式 probe（10k..20k）用 z≈2.74。

统计边界：

- q 的 90% 检验只做 triage：它条件在「结果已改变」上，可能高估分支效应；**不是项目 99% 判据，
  不能写进 Changelog 的显著性**。
- 固定 0.5030 已废弃：它只约等于 `d≈5.6%` 时的 90% 粗筛值，不是通用门槛。
- `d` 是「改判发牌占比」，不是 probe 的「实际改牌率」；两者不可混用。

Seeds 与记录：

- **每次新开竞技场都换 seed**；粗筛、pilot、正式 run 各不相同。
- **只有正式 run**（全场景确认或正式 probe）的结果写 Changelog；粗筛、a/b 初判、pilot 都不写。

## 能力

- `arena:deal --probe-module PATH`：A 侧包装器只在 `hit(decision)` 命中时再调用 B 并比较牌；
  只有「实际改牌」的发牌/三元组进入 probe 统计。
- **单腿短路**（probe 模式下默认开启，`--no-skip-legs` 关闭）：每（副, 等级, 庄位）先打 `[B,B]`，
  沿这条轨迹对两个奇偶座位影子调用 A：领出/跟牌只在 `hit` 命中时比较，**亮主与扣底无条件比较**。
  影子判定未改牌的腿直接用 `[B,B]` 的事件合成平局，不再真打 `[A,B]`/`[B,A]`；改牌的腿照常真打。
  `probe.hits/changedDecisions` 与不短路时同口径；`stats.handsPlayed/tricksPlayed` 只计实际执行的腿，
  `stats.skippedLegs/skippedTriples` 记合成量。合成腿与真打逐字段相同，统计口径不变。
  **代价**：跳过判定依赖条件无假阴性——条件漏掉的改牌会把非平局静默记成平局（不只是样本偏小）。
  因此短路开启时 `--probe-check 0` 会被拒绝。
- 双网格与早停（probe 受影响时钟）：`--min-deals` 之前不做显著性判定，只输出总副数 step 格点
  参考行（状态列 `参考（未判定）`）。到达 `--min-deals` 边界时运行时估算受影响网格：
  `m = min-deals/step-deals`、`T = max-deals/step-deals`、`A_pre` 为前 min-deals 副的累计受影响数、
  `s = round(A_pre / m)`。
  - `s = 0`：立即停止（`probe-inert`，口径 probe，结论写明「s=0：前 min-deals 副无/几乎无
    实际改牌，提前停止」，不判定显著）。
  - 固定预算（`--min-deals == --max-deals`，`m = T`）：不取整、不多格点、不续跑；在边界对实际
    受影响前缀 `A_pre` 做一次检查（`K=1`，`probeZc = calibrateZ([A_pre], 0.01)`），小样本由
    Wilson 区间处理；非显著则到受影响上限停止（`probe-affected-cap`）。
  - 非固定预算且 `s ≥ 50`：`stepAffected = s`、`maxAffected = T·s`，检查点
    `{m·s, (m+1)·s, …, T·s}`（`K_probe = K_global`）；首格点若在 min-deals 前已到达则在边界补判。
  - 非固定预算且 `1 ≤ s < 50`：`stepAffected = 50`、`maxAffected = ceil(T·s/50)·50`，跳过已越过的
    `floor(A_pre/50)` 个格点，剩余检查点为 `{(skipped+1)·50, …, maxAffected}`；`looks` 少于
    `K_global`，`probeZc` 按剩余检查点在 min-deals 处校准——这是近似 FPR（非严格事先固定口径），
    已在文档写明。剩余检查点为 0 时退化为边界实际前缀单次检查（`K=1`）。
  - 全场景与 probe 各自独立校准 `zc`（不互相借用）；判定只用恰好落在检查点上的受影响前缀
    （由逐副 `ProbeDealRecord` 重放）；零散余数不单独判定，若某计划前缀满足停止判据且还有余数，
    把余数加入复判，仍满足才停。
  - min-deals 之后两套网格独立：全场景只在总副数 step 格点判定；probe 每跨过一个受影响检查点
    即判定，未触发停止的检查点不输出；触发停止（正向/有害或 affected-cap）时先输出一行带 CI
    的进度条（probe 侧用该前缀精确快照），再输出停止判定行并停止（同一批跨过多个按顺序判定，
    第一个触发停止即停）。同一评估事件 probe 检查点静默时照常输出全局判定行；probe 检查点
    停止时该行与全局判定合并为一行输出。
  - 停止判据（全场景与 probe 共用）：
    - 正向停止：净升级 A 显著（序贯 zc）**且** 得分差 A 正向显著（单侧名义 99%，`z=2.3263`）。
    - 有害停止：净升级 B 显著（zc）**或** 得分差 B 显著（单侧名义 99%）；任一 B 显著早停并报有害。
  - 达到 `--max-deals` 后全场景显著性到此为止、全局数字冻结（outcome、history、场景聚合、报告
    数字不再变化）；probe 尚未停止（未显著且未到受影响上限）则继续发牌只算 probe，最多再发
    `max-deals` 副（总上限 `2 × max-deals`），此后每个 probe 格点都输出带 CI 的进度条（含
    非显著），仍未完成以 `probe-extra-cap` 停止（口径 probe，
    结论后缀「（达到额外发牌上限，受影响上限未到）」）。
  - 报告口径：`global-positive`/`global-harmful` → 全场景；probe 触发停止（`probe-positive`/
    `probe-harmful`/`probe-affected-cap`/`probe-inert`/`probe-extra-cap`）→ 受影响发牌；
    同一评估事件两者都触发 → 全局优先。
  - 报告把主结论放在最前并标明口径（`主结论（报告口径：probe·受影响发牌）` 或
    `主结论（报告口径：全场景）`），随后是 `全场景数据（全样本，仅供参考）:` 块（冻结时注明
    「全场景统计冻结于 max-deals 副」），再后面是 `probe 统计（判据：受影响发牌）:` 明细。
- `--until-significant` + probe（固定 16 点网格双时钟；可与 `--probe-module` 同用）：
  M 处按受影响时钟胜率用固定 `zc=3.02`（标准 16 点网格校准 2.8734，按数据依赖 M→d
  规则 H0 MC 校准至单侧误报率约 1%）推算 `d_aff`（向上取整到 10、下限 100），建 0.5d–2.0d 共 16 点受影响网格
  （min 侧用 `A_pre` 截断并补边界；max 侧用 `maxAffected = floor(max-deals × A_pre / min-deals)`
  截断并补上限；空则「无法分辨」）。全局网格同规则（d 取整 1000）。两网格各自判定，计划终点
  换算总副数较小者为主网格（相等时受影响为主）；`--min-deals` 处 B 领先/平局/`A_pre=0`/
  主网格被裁空立即停「无法分辨」；到 `--max-deals` 若主网格为受影响且未到终点则冻结全场景并
  可追加到 `2×max-deals`。`--max-deals` 默认 800000 且须大于 `--min-deals`，min/max 不要求
  整除 `--step-deals`；`--min-effect` 已删除；`meta.significance` 为
  `mode: "until-significant-grid"` + `canonicalGrid` + `global`/`probe` 网格计划 +
  `primaryGrid`/`stopReason`/`history`，`outcome.stopReason` 为新枚举（`significant`/`harmful`/
  `inconclusive-*`/`sigint`）。
- `--probe-check N`：正式跑前在前 N 副对**每个决策**同时查询 A/B，统计：
  - 真阳性：改牌且命中
  - **假阴性：改牌但未命中（必须为 0）**
  - 假阳性：命中但同牌（无害，只说明条件偏宽）
  - 真阴性
  假阴性 > 0 时 arena 打印样例并以非零码退出。
- `--probe-check` 同时做**影子真打校验**（短路开启时）：自检不短路、全部真打，逐三元组断言
  「影子判等价的腿 ⇒ 真打事件与 `[B,B]` 逐字段一致」。输出 `短路校验：影子等价 X 条腿，真打不一致 0`，
  不一致 > 0 时打印样例并以非零码退出。
- probe 统计跨 worker 合并，最终写入结果 JSON 的 `probe` 字段，并在控制台打印：
  命中 / 实际改牌 / 受影响发牌与三元组 / A-B-平 / 发牌 p̂ 与单侧 99% 下界（名义）+
  序贯判据（zc/K/decisionLower）/ 三元组胜率 / 均值 tier、pts。
  三元组的区间也会打印，但仅作诊断（名义双侧 99%，JSON `basis:"nominal"`）——
  三元组之间不独立，不是显著性单位。

条件模块是**一次性**的（每次改动的分支不同），放 `/tmp`，不提交。

## 口径（必须遵守）

1. **基线**：写进 Changelog 的数据必须用该提交在 main 上的**父提交**作 B；合成基线（A 去掉某处改动）
   只用于探索，Changelog 不写，或明确标注不可从 main 复现。
2. **覆盖**：一个提交里有多处行为改动时，条件必须覆盖全部改动的并集；窄条件会把真实改牌漏掉（假阴性）。
   短路开启时这条是**正确性**要求：漏掉的改牌会让影子把那条腿合成平局，而不只是缩小样本。
3. **只统计实际改牌**：A/B/平在受影响发牌/三元组上算；**显著性只对受影响发牌**（发牌是独立单位；三元组共享牌局，不独立）。全量 arena 的数字是另一个口径，别混用。
4. **预算与固定样本**：非 until 下 `min-deals`/`max-deals` 都必须是 `step-deals` 的整数倍（默认
   `3000 / 1000 / 10000`，`K_global = 8`）；until 下默认 max-deals=800000、须 > min-deals，不要求整除。
   旧的 `--probe-affected-rate` / `--probe-step-affected` / `--probe-max-affected` / `--min-effect` 已删除。
   非 until 下受影响的网格、上限与 `probeZc` 全部在 min-deals 边界按前
   min-deals 副的受影响密度估算（`s = round(A_pre / m)`），无需手调预算参数；until 下按固定 16 点网格。
   未显著但有趋势时报告趋势与样本，**不扩大样本**。
   - `s = 0` 立即停止（`probe-inert`），说明条件在该密度下无改牌。
   - 固定预算用 `--min-deals == --max-deals` 表达：边界对实际受影响前缀单次检查（`K=1`，
     `zc = calibrateZ([A_pre], 0.01)`），不续跑；小样本由 Wilson 区间处理。
   - `s ≥ 50` 网格 `{m·s, …, T·s}`（`K_probe = K_global`）；`1 ≤ s < 50` 用 50 步长并跳过已越过
     格点，`looks` 变少、zc 按剩余检查点校准（FPR 近似，文档已注明）。
   - 到 `--max-deals` 全局冻结；probe 未停则继续追加最多 `max-deals` 副，仍未完成以
     `probe-extra-cap` 停止。`probe-affected-cap` 到上限做最终检查点（未达联合显著则报未显著）。
   - 判据：JSON `outcome.coreKind`/`outcome.adoptable`/`outcome.subScenarioBSignificant`；
     probe 口径看 `probe.dealSignificance.significant`（净升级 zc）与 `outcome.pts`
     （得分差单侧名义）；采纳要求 `adoptable=true`（联合正向显著且无 B 显著子场景）。
     控制台的单侧 99% 下界只是名义展示值。
5. **A==B 冒烟**：先跑 `--strategy-a ai-latest --strategy-b ai-latest`，probe 的「实际改牌」必须为 0。
6. **提速开关**：`--skip-follow-verify` 只允许出现在正式候选的大样本 run（全场景确认 / 正式 probe）；
   粗筛（3000 副）与 pilot（1000/3000 副）**不得传**。它只跳过 `validateFollow`，领出与甩牌判据保留，
   但会失去跟牌合法性的兜底；JSON 的 `meta.followVerify=false` 标明该结果。pilot 用不同 seed，
   不能替代正式 seed 的合法性检查。

## 步骤

### 1. 锁定行为差异

```bash
git log --oneline <main 父提交>..HEAD
git diff <main 父提交>..HEAD --stat
# 2026-11-26 起策略在 packages/ai；更早的提交改用 packages/engine/src/ai-latest
git diff <main 父提交>..HEAD -- packages/ai/src/ai-latest
```

列出所有可能改牌的决策路径（领出/跟牌/对子/拖拉机/无主）。基线 = 该提交在 main 上的父提交，
用 `git merge-base --is-ancestor <sha> origin/main` 确认可达。

### 2. 准备基线策略

- 基线已是注册策略（`ai-XXXX`）→ 直接 `--strategy-b ai-XXXX`。
- 否则从提交解出临时快照并注册（**不提交**）：

```bash
# 2026-11-26 起用 packages/ai/src/ai-latest；更早的提交改用 packages/engine/src/ai-latest
AI_LATEST=packages/ai/src/ai-latest
rm -rf /tmp/base-ai && mkdir -p /tmp/base-ai
git archive <baseline-sha> "$AI_LATEST" | tar -x -C /tmp/base-ai
rm -rf packages/ai/src/ai-probe-base
cp -R "/tmp/base-ai/$AI_LATEST" packages/ai/src/ai-probe-base
```

在 `packages/arena/src/strategies.ts` 加一个临时 adapter 和 `strategyByName` 分支（名字如 `probe-base`），
import 路径写 `../../ai/src/ai-probe-base/index.js`。临时快照放在 `packages/ai/src/` 下，它的
`../types.js` 会像现行策略一样解析到 `@poker/ai` 的 shim。
注意：arena 的 `rootDir` 不覆盖 `../../ai/src/...`，临时注册期间 `npm run typecheck` 会报 TS6059，
属预期；收口时撤销。

### 3. 粗筛与分流

按第 0 节跑 3000 副粗筛并计算 `pA / d / n_sub / q_90LB`。只有路由到 probe 分支才继续第 4 步；
路由到全场景或停止时，不要为了「顺手」再跑 probe。

### 4. 写临时条件模块

放到 `/tmp/poker-probe-<slug>.ts`（tsx 支持 TS 动态 import）。模板：

```ts
import { isTrump } from '/Users/jia/Documents/project/poker/packages/engine/src/model.ts';
import type { ProbeDecision } from '/Users/jia/Documents/project/poker/packages/arena/src/probe.ts';

export const name = 'second-seat-single-trump';
export function hit(d: ProbeDecision): boolean {
  if (d.kind !== 'follow') return false;
  if (d.config.playCount !== 1) return false;      // 第二家
  if (d.leadCards.length !== 1) return false;      // 单张领出
  const myTrump = d.hand.filter(c => isTrump(c, d.config));
  return myTrump.length >= 2;                       // 宁宽勿窄；fast path 单张主牌不受策略影响
}
```

要点：

- `d.kind` 为 `'lead'` 或 `'follow'`；`d.leadCards`、`d.leadSuit`、`d.config`（AIContext）都可用。
- 条件只负责圈定「可能改牌」的决策面；改牌与否由 arena 实际比较 A/B 的牌决定。
- **宁可宽**：假阳性无害（同牌不计入受影响样本）；窄条件会漏判（假阴性），统计直接失真。

### 5. 自检

```bash
npm run arena:deal -- --step-deals 250 --min-deals 250 --max-deals 250 --seed 0x... \
  --strategy-a ai-latest --strategy-b <baseline> \
  --probe-module /tmp/poker-probe-<slug>.ts --probe-check 600 --workers 4 --no-json
```

- 假阴性必须为 0；有样例会打印发牌号、墩、座位、手牌与 A/B 出牌。
- 短路开启时还会打印 `短路校验：影子等价 X 条腿，真打不一致 0`；不一致 > 0 说明影子判定错了，
  不能用这次正式跑。想先确认短路开销/行为可用 `--no-skip-legs` 跑同一 seed 做差分（统计应逐项相同）。
- `--probe-check 600` 在 6 级下约 100 个牌组；小 pilot（1000 副）用 `--probe-check 1000`。
- 自检前缀没碰到稀有分支不代表覆盖：必要时加大 `--probe-check N`，或先看命中数。
- `--probe-check 0` 只用于调试，正式测量不要跳过；短路开启时会被直接拒绝。

### 6. 正式跑（min-deals 处自动估算双网格）

```bash
npm run arena:deal -- --min-deals 10000 --max-deals 20000 --seed <S3> \
  --strategy-a ai-latest --strategy-b <baseline> \
  --probe-module /tmp/poker-probe-<slug>.ts --probe-check 600 \
  --workers 2 --out packages/arena/results/deal-arena-<slug>-probe.json
```

- 必须显式写 `--strategy-b`（默认值通常不是你要的基线）。
- `--min-deals` / `--max-deals` 必须是 `--step-deals` 的整数倍（默认 `3000/1000/10000`）；
  不再有 probe 预算参数：到达 min-deals 时按前 min-deals 副的受影响密度自动估算 `s`、
  受影响检查点、`maxAffected` 与 `probeZc`。固定预算用 `--min-deals == --max-deals`
  （如 `--min-deals 10000 --max-deals 10000`，单次检查 K=1）。
- min-deals 前只打印 step 格点参考行（状态 `参考（未判定）`），不判定显著性；到达边界会打印
  `probe 预算: s=… stepAffected=… maxAffected=… K=… zc=…（单侧整体 1%，min-deals 处确定）`，
  核对估算值符合预期；`s=0` 会立即停止并报告。
- 大样本可加 `--skip-follow-verify` 提速；粗筛与 pilot 不要加（见口径第 6 条）。
- 达到 `--min-deals` 后，两套网格独立判定：全场景只在总副 step 格点判定；probe 每到一个受影响
  检查点即判定，未触发停止时不输出，触发停止（净升级 A 显著且得分差 A 显著正向早停；任一 B
  显著早停报有害；或 affected-cap）时先输出带 CI 的进度条再停。到 `--max-deals` 全场景冻结，
  probe 未停则最多再追加 `max-deals` 副，此后每个 probe 格点都输出（含非显著），仍未停以
  `probe-extra-cap` 停止。不自行加样本。
- `--workers` 可用；probe 统计跨 worker 合并（逐副 probe 记录按顺序合并，最终 JSON 不含逐副记录），
  注意 worker 数一般不超过开发机物理核数。
- 中断会写 `"partial": true` 的 JSON，probe 统计包含已跑部分；固定预算重跑用同一 seed。
- 正式 run 的 seed、等级、庄位、实际发牌、发牌 p̂/CI 写 Changelog；三元组只写计数、A/B/平、胜率与均值，不写下界与显著性。新条目不写粗筛、a/b 初判、pilot。
- 子场景两张表（净升级与得分差）均为单侧名义 99%；任一非核心子场景出现 B 显著时报告会
  打印 `⚠️ 子场景存在 B 显著（单侧名义 99%）`，结论需指出「策略效果需要进一步分析」，
  `outcome.adoptable=false`（不满足「采纳不能有 B 显著」）。

### 7. 读结果

控制台：

```
Probe: /tmp/poker-probe-xxx.ts (name)
  命中 …, 实际改牌 …；受影响发牌 …/…，三元组 …
  发牌 A/B/平 …  p̂=…  单侧 99% 下界（名义）…  序贯判据 zc=…/K=…/decisionLower=…  显著/未显著
  三元组 A/B/平 …  胜率 …（控制台仍会打印 CI，仅诊断，不作结论）
  均值 tierNorthStar …  ptsNorthStar …
```

JSON 的 `probe` 字段同时含 `check`（自检计数、假阴性样例与影子校验
`shadowChecks/shadowMismatches`）与 `dealSignificance` / `tripleSignificance`；
`dealSignificance.looks` 是 probe 自己的 looks。
`meta.significance`（非 until）含 method/alphaOneSided/sides/nominalZ/looks/zc/checkpoints/history/approximate；
until 时为 `mode:"until-significant-grid"` + `canonicalGrid`/`global`/`probe`/`primaryGrid`/`stopReason`/`history`
（`outcome.stopReason` 同时给出 `significant|harmful|inconclusive-*|sigint`）；
probe 模式另有 `meta.probeBudget`（s/aPre/fixedBudget/singleBoundaryCheck/inert/stepAffected/
maxAffected/skipped/looks/checkpoints/zc）与 `meta.probeSignificance`
（`informationClock:"affected-deals"`、affected 网格 checkpoints、looks、zc、approximate、testedLooks），
以及 `meta.actualDeals` / `meta.globalFrozenAt`（实际总发牌与全场景冻结点）。
`outcome` 含 `verdict`、`reportScope`（`"probe"`/`"global"`）、`stopTrigger`
（`global-positive|global-harmful|probe-positive|probe-harmful|probe-affected-cap|probe-inert|probe-extra-cap|deals-cap`）、
`pts`（得分差单侧名义：significant/leader/mean/lower/upper/z）、`coreKind`
（`positive|harmful|null`）、`adoptable`、`subScenarioBSignificant`（`{table,label}` 列表）；
probe 口径停止时 `stats.probeScenarios` 为判定前缀快照。
`dealSignificance` 与 `outcome` 的判定字段是 `decisionZ`/`decisionLower`（`significant` 用 zc，
pHat/ciLower 为名义展示）；`tripleSignificance.basis = "nominal"`。
报告口径规则：probe 停止（含 `probe-inert`/`probe-extra-cap`）→ 指标/表用受影响发牌；probe 开启
但全局早停 → 用全场景；同一评估事件两者都触发 → 全局优先。控制台结论会标明 `报告口径` 与 `停止源`。
报告首部是 `主结论（报告口径：probe·受影响发牌）` 或 `主结论（报告口径：全场景）`（按口径取数），
其后固定有 `全场景数据（全样本，仅供参考）:` 块与 `probe 统计（判据：受影响发牌）:` 明细块；
全场景冻结时头部显示实际总发牌并注明「全场景冻结于 max-deals 副」。
`stats.skippedLegs/skippedTriples` 是短路合成量；`stats.handsPlayed/tricksPlayed` 只计实际执行的腿，
不能再用「handPlayed = 3 × 三元组」反推三元组数。
`tripleSignificance` 仅作诊断：三元组不独立，不能用于结论或写进 Changelog；Changelog 只写三元组计数、A/B/平、胜率与均值。
`dealSignificance.pHat` 与 `ciLower` 是 **leader** 口径；要报告「A 是否更好」，用
`p̂_aff = (dealA + 0.5*dealDraw) / affectedDeals` 与 `leader` 一起判断；
显著性看 `dealSignificance.significant`，需要数值时看 `decisionLower`（用 zc）。

### 8. 写 Changelog

结果分**必要指标**与**可选指标**：必要指标按顺序逐条列出，缺一条就不能算证明策略提升（a66a76 起正向停止要求净升级 A 显著**且**得分差 A 显著）；可选指标只作描述，不能替代必要指标。

**发牌竞技场 probe**（只统计实际改牌的发牌）：

```markdown
**验证（发牌竞技场 probe，只统计实际改牌的发牌）**：A=本提交 ai-latest，B=上一提交 ai-latest 的临时快照；seed `0x…`，6 级 2/5/10/Q/K/A，固定 P0，probe 条件为…；`--probe-check N` 假阴性 0、影子校验一致；实际发牌 N 副，probe 正向停止（`adoptable=true`，无 B 显著子场景）：

- 受影响发牌 X（Z%）：A/B/平 = …, p̂=…，**序贯判定显著（zc=…，K=…，decisionLower=…）**，单侧 99% 下界（名义）…。
- 受影响发牌得分差均值 +…（单侧名义 99% 下界 +…，显著）。
- 全场景同口径：A/B/平 = …，p̂=…，单侧 99% 下界（名义）…；序贯判定（zc=…，K=…）。
- 受影响三元组 W 个：A/B/平 = …，胜率 …。
- 受影响三元组均值：净升级 …、得分差 …。
```

**发牌竞技场全场景**（非 probe）：

```markdown
**验证（发牌竞技场，全场景）**：A=本提交 ai-latest，B=上一提交 ai-latest 的临时快照；seed `0x…`，6 级 2/5/10/Q/K/A，固定 P0；实际发牌 N 副，正向停止（`adoptable=true`，无 B 显著子场景）：

- 发牌 A/B/平 = …（改判 X 副，d%），p̂=…，**序贯判定显著（zc=…，K=…）**，单侧 99% 下界（名义）…。
- 发牌得分差均值 +…（单侧名义 99% 下界 +…，显著）。
```

**对局竞技场**（一般不跑，见注意事项）：

```markdown
**验证（对局竞技场）**：A=本提交 ai-latest，B=上一提交 ai-latest 的临时快照；seed `0x…`，固定 N 场（N/2 对决，M 小手）。胜率 A/B/平 = …，p̂=…，99% Wilson 下界=…（双侧 99%，名义判定）。
```

- **条件行只写**：A/B 是什么策略、seed、等级、probe 条件、实际发牌；自检压成一句。不写
  `--min-deals/--max-deals`、早停、`--skip-follow-verify`、命中次数、实际改牌决策数、`无 filter`。
  `adoptable`、有无 B 显著子场景等采纳状态写在标题行尾。
- **必要指标（按顺序，缺一不可）**：
  1. 净升级（发牌口径）：probe 写「受影响发牌 X（Z%）：…」，全场景写「发牌 …（改判 X 副，d%）：…」，
     含 A/B/平、p̂、序贯判定（zc、K、decisionLower）与单侧 99% 下界（名义）。
  2. 得分差（发牌口径）：取 `outcome.pts`（probe 口径为受影响发牌的配对得分差，单侧名义 99%，
     z=2.3263）的 `mean`/`lower`/`significant`/`leader`，格式固定为
     `受影响发牌得分差均值 +…（单侧名义 99% 下界 +…，显著）`（probe）或
     `发牌得分差均值 +…（单侧名义 99% 下界 +…，显著）`（全场景）。它和三元组均值不是同一个数
     （后者是 `ptsNorthStar` 的三元组均值，只进可选指标）。该行的口径词写进指标名本身。
  3. probe 时加「全场景同口径」：只写数字，不写「显著/未显著」。
- **可选指标**（不能替代必要指标）：受影响三元组计数、A/B/平、胜率；受影响三元组均值
  （净升级 `tierNorthStar`、得分差 `ptsNorthStar`）；改牌决策数。三元组只写计数、A/B/平、胜率
  与均值，不判显著，不写下界或「显著/未显著」。粗筛/消融/pilot/离线录像复核不属于结果指标，
  仅用于验证策略不改变或性能指标时才写。
- **数据分条**：每条 `- ` 只写一类指标、一个 seed（S19）；必要指标在前，可选指标在后。
- **多种子合并**：条件行列 seed；每个种子一条只写「发牌 N 副，受影响发牌 X 副」；
  合并数据按受影响发牌、受影响三元组、受影响三元组均值各占一条，胜率与均值只写合并后的。
  若写显著性，必须附「给定第一次阴性的条件 FPR」与「全流程 FPR」，标 `exact:false`（见下节）。
- **只写正式 run**；新条目不写粗筛、a/b 初判、probe pilot 的数字（除非用于验证策略不改变或性能指标）。
- **改写不新增信息**：缺失的字段保持缺失，不补算、不补测。
- 均值用中文名：**净升级**（`tierNorthStar` 的均值）、**得分差**（`ptsNorthStar` 的均值）；
  分母是受影响三元组数，格式固定为 `受影响三元组均值：净升级 …、得分差 …`。控制台与 JSON
  仍用英文字段名。
- **不写提交哈希**（S11），用日期指代历史。
- 未显著但有趋势：写清 p̂、名义下界、序贯 zc/decisionLower 与已测样本，不扩大样本，
  不重测 Elo（若刻度行已是「待重测」）。

### 9. 收口清理

- 把本任务生成的 `/tmp/poker-probe-*.ts`、临时快照目录移到废纸篓（`~/.Trash/`），不直接 `rm`；
  任务开始前已存在的文件不动。
- 撤销 `packages/arena/src/strategies.ts` 的临时注册。
- `git status` 只剩原有未跟踪文件；重跑 `npm run typecheck` 与 `npm run test:all`。

## 两次运行临时合并（不进主线）

用户把两次运行的 JSON 临时交给 agent 时使用；不新增 CLI、不写主线代码/测试。脚本是一次性
`/tmp/merge-arena-runs.ts`（tsx），用完移入废纸篓。默认所提供运行与显著性无关、无筛选
（用户保证）；若前提不成立（看盘后决定停、只挑好看的跑），只作描述性。

**适用**：同一配置（strategies/levels/seats/probe module/followVerify/skipLegs/min/step 相同）、
不同 seed；第一次阴性（或用户保证的无结论/中断运行），第二次未显著。任一已显著 → 直接报告
该结果，不做「阴性基线」合并。

**判定（K-only）**：

1. 读两次 JSON 的 `meta.significance`（zc/alpha/nominalZ/checkpoints/history）与 `stats`。
   c1 = 第一次的 `zc`，c2 = 第二次的 `zc`；不按 A∪D 或合并时间轴重新校准。
2. 合并检查点 = 第二次 `checkpoints` 各加实际 n1；合并计数 = 第一次最终计数 + 第二次该点累计计数。
   主口径用 `history[].n/scoreA`，probe 用 `history[].probe.n/scoreA`。
3. 用 `sequentialSignificance(..., c2, nominalZ)` 在合并时间轴重放，首次越界即合并结论
   （不是只看最终点）。
4. 条件 FPR：`q = (P(前段或后段越界) − α1)/(1−α1)`，前段用 c1、后段用 c2；用同一分段递推
   在脚本里算。给定第一次阴性的参考值：deal≈0.44%（n1=上限；n1 越小越接近 1%，
   仍 ≤1%）。实际合并还条件在第二次阴性上，值更低。
5. 全流程 FPR ≈ α1+(1−α1)(α2+(1−α2)q)≈2.3%（含两次运行自身的检查）。报告写
   「以第一次阴性为条件的合并 FPR ≤1%；全流程 FPR=X%」，标 `exact:false`，不能写「99% 显著」。
   要整体控制 1%，只能开跑前把 `--max-*` 设大，不能事后无损补。
6. 中断：不因 `partial` 拒绝；按实际 n1 与实际检查点重放，并注明「数据与显著性无关」的前提。

**until run 不参与合并**：`--until-significant` 用固定 `zc=3.02` 与 M 处按胜率生成的数据依赖
16 点网格，`history` 只记录实际判定的检查点（不一定是完整计划序列）；不能套用上面的 K-only
规则合并。`--until-significant` 可与 `--probe-module` 同用（受影响时钟按同一固定 16 点网格，
见「能力」），until 口径单独立项。

**脚本输出**：combined n、p̂、名义区间、首次越界点、合并结论、条件 FPR、全流程 FPR、
`exact:false`。不提交、不做成 CLI。

## 注意事项（踩过的坑）

- **先粗筛再 probe**：3000 副全场景都看不出改判子集有方向性时，probe 通常也救不回来；
  宽而弱的改动应停下报告，而不是换更窄的条件重跑。
- **一般不运行对局竞技场（`arena`）**：除非用户明确要求；判断策略强弱先用发牌竞技场 probe。
- **q 的 90% 检验只做 triage**：不是项目 99% 判据，不能写进 Changelog 显著性。
- **三元组不独立**：三元组共享牌局与决策，不能当独立样本做显著性；项目判据只对发牌。
  Changelog 只写三元组计数、A/B/平、胜率与均值（净升级/得分差），不写下界、「显著/未显著」
  或括号说明（「三元组不独立」只写在本节，不进 Changelog）。
- **3000 副的单位是（牌组 × 等级）**：6 级约 500 个牌组，跨级之间相关；`n_F / q` 只作规划参考。
- **两种「受影响」不可混用**：probe 的受影响子集是决策级、在结果之前定义；a/b 的 q 是结果级、
  在结果之后，可能高估分支效应。
- **早停用序贯 zc + 得分差单侧名义**：单侧 99% 名义下界只作展示；非 until 下改 min/step/max 会改 zc，
  开跑前定好；严格固定预算用 `--min-deals = --max-deals`（K=1）。until 下用固定 zc=3.02 与
  0.5d–2.0d 16 点网格（probe 为双时钟），可与 probe 同用；默认 max-deals 800000、须 > min-deals。
  非 until probe 的检查点是 min-deals 处估算的受影响发牌网格（不是总副数），
  `s/A_pre/checkpoints/looks/zc` 会写进 JSON 的 `meta.probeBudget` 与 `meta.probeSignificance`；
  `s<50` 按实际剩余 looks 校准，FPR 近似。非 until 下 `--min-deals`/`--max-deals` 必须整除 `--step-deals`。
- **基线必须在 main 上**：历史重排后旧提交会失效；用父提交做对比，否则 Changelog 数字不可复现。
- **多改动提交**：例如同时含「能盖过才出最大」和「按结构选牌」时，条件要覆盖两者；
  只写「盖不过分支」会漏掉前者（假阴性）。
- **`--probe-check` 必要但不充分**：它只检查前 N 副；稀有分支可能没出现。看命中数，必要时加大 N。
- **短路把假阴性的后果放大了**：不短路时条件漏判只是样本偏小；短路开启时，漏判的改牌会让影子
  把非平局合成为平局，静默写进全量统计。条件要「宁可宽」；`shadowMismatches > 0` 或 pilot 里
  `--no-skip-legs` 差分出现统计差异时，先修条件再跑正式。
- **临时注册会导致 typecheck 报 TS6059**：arena 的 `rootDir` 不覆盖 engine 源码；这是临时状态，别提交。
- **默认 `--strategy-b` 不是你的基线**：必须显式指定。
- **A==B 冒烟**：实际改牌必须为 0，否则说明条件/包装器有问题。
- **不要用多个 seed 挑显著的**：先定预算与 seed，到上限即停。
