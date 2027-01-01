---
name: extract-ai-baseline
description: 把某历史提交时刻的 AI 策略冻结为竞技场基线（ai-XXXX，如 ai-0808）——提取快照（新基线放入 @poker/ai）、注册 facade 与竞技场、补合法性测试、更新 README；归档旧基线时同步移除 elo-matches.json 中该基线的全部记录。参照既有的 ai-0802 / ai-0808 流程。
---

# 提取历史 AI 策略基线（ai-XXXX）

## 触发场景

当前 `ai-latest/` 策略经过多次修复后，需要把某历史提交时刻的策略冻结为基线（`ai-0719`/`ai-0801`/`ai-0802`/`ai-0808` 模式），供竞技场 `--strategy-a/b` 对比。

## 命名与位置

- 名字一般由**用户直接指定**，以用户给的为准。
- 自行命名时用 `ai-MMDD`，MMDD 取**来源提交 author date 的 UTC 日期**（不是本地日期，也不是提取提交的日期）。如来源提交 2026-11-15 → `ai-1115`。核对：

  ```bash
  TZ=UTC0 git show -s --format="%ad" --date=format-local:%Y-%m-%d <commit>
  ```
- **基线**目录统一在 `packages/ai/src/ai-XXXX/`；命名空间：`aiXXXX`；竞技场策略名：`ai-XXXX`。engine 中已无任何 AI 基线。
- 每次提取新基线时归档一条最旧的基线，基线总数保持不变。

## 操作步骤

1. **确认来源提交**（策略冻结点）与文件数：

   ```bash
   # 2026-11-26 起策略在 @poker/ai；更早的提交仍在 engine
   git ls-tree --name-only <commit> packages/ai/src/ai-latest/
   git ls-tree --name-only <commit> packages/engine/src/ai-latest/
   git show -s --format="%h %ai %s" <commit>
   ```
   两者只有一个存在：按提交年代选路径。2026-11 包名改名前更早的提交用 `packages/engine/src/ai/`。

2. **提取快照**（必须在仓库内执行，`/tmp` 下 git archive 需 `--output`；不能复制当前 ai/）：

   ```bash
   # 2026-11-26 起用 packages/ai/src/ai-latest；更早的提交改用
   # packages/engine/src/ai-latest（2026-11 改名前的更早提交用 packages/engine/src/ai）
   AI_LATEST=packages/ai/src/ai-latest
   mkdir -p /tmp/ai-extract && git archive --output=/tmp/ai-XXXX.tar <commit> "$AI_LATEST"
   tar -xf /tmp/ai-XXXX.tar -C /tmp/ai-extract
   mv "/tmp/ai-extract/$AI_LATEST" packages/ai/src/ai-XXXX
   ```

   **不要改写快照里的 import**。`packages/ai/src/` 根下的 7 个 shim（`types.ts`、`model.ts`、`pattern/index.ts`、`comparing/index.ts`、`following/index.ts`、`leading/index.ts`、`revealing/index.ts`）会把快照的 `../xxx.js` 映射到 `@poker/engine` 的公开导出；这样快照文件保持 `git archive` 原样。若该历史 `ai/` 依赖了这 7 个之外的父模块，先补对应 shim。

3. **注册基线命名空间**（`packages/ai/src/index.ts`，注释注明来源提交与语义；**不要**注册到 `packages/engine/src/index.ts`）：

   ```ts
   export * as aiXXXX from './ai-XXXX/index.js'; // ai/ as of <commit> (YYYY-MM-DD), <语义>
   ```

4. **注册竞技场策略**（`packages/arena/src/strategies.ts`）：从 `@poker/ai` import 命名空间 + `aiXXXXStrategy`（四方法委托）+ `strategyByName` 分支 + 抛错信息可选列表。
   - **亮主上下文透传**：若快照的 `aiTryReveal` 带第 6 个参数 `context?: RevealContext`（ai-1226 起），`aiXXXXStrategy.tryReveal` 必须把 `ctx` 原样转发（与 `engineStrategy` 一致）；漏传会让快照静默退回 5 参旧亮主逻辑（能亮就亮、对王早亮无主），与它的 Elo 测量及 `STRATEGY.md` 不符，并污染竞技场对比。用 `naturalDeclaration` 在 `historical-strategies.test.ts` 钉一条精确主牌断言（参照 ai-1226 用例的 `deckForHand(11, 0, 0/2)`），确保非首局亮主与 `engineStrategy` 一致。更早的快照只有 5 参，按原样不传 `ctx` 委托。
   - **同步竞技场默认策略 B**：`packages/arena/src/run.ts` 与 `deal-run.ts` 的 `--strategy-b` usage 文本和 `strategyB` 默认值都应指向**最新基线**；`packages/arena/README.md` 的默认行与示例命令一并同步。该默认值没有测试覆盖（`parseArgs` 未导出），漏改 `deal-run.ts` 不会被任何测试抓到。CLAUDE.md 的规则不依赖这个默认值——比较策略改动时必须显式传 `--strategy-b <改动前基线>`。

5. **补合法性测试**（`packages/arena/src/__tests__/historical-strategies.test.ts`）：import 策略，加用例——`playMatch({ seed: 42, pairIndex: [N, N+1], strategies: [aiXXXXStrategy, engineStrategy], captureEvents: true })`，断言 `abortedHands === 0` 且所有事件 `errors === 0`。pair 号用未占用的（现有：0719=8,9；0801=4,5；0802=10,11；0808=12,13）。

6. **更新文档**（只改英文 Elo 表；中文部分引用英文）：
   - 根 `README.md` Elo 表（Strategy Elo Ratings）：**提取时刻的 Elo 归新基线行**；当前 `ai-latest` 行标注 `—（待重测）`（如果 ai 之后有更新）
   - `packages/arena/README.md`：`--strategy-a NAME` 参数说明（英文表 + 中文表）加入新基线

7. **类型检查**：`cd packages/ai && npx tsc --noEmit`。历史快照可能含旧代码的编译错误（如 ai-0808 的 helpers.ts TS2367 死代码比较）——**同步死代码清理**（注释注明「行为与 <commit> 快照一致，仅消除 TS2367」），不得做其他修改（基线必须保留历史行为）。**不得为了修类型而改写 import**；需要新名字就补 shim。

8. **验证与提交**：
   - `npm run test -w packages/ai && npm run test -w packages/arena`（arena 总数 +1）
   - 提交类型 `feat:`；提交信息含测试数行（`新增 1 项测试，引擎 X 项 + ai X 项 + arena X 项 + CLI X 项 + client X 项 = X 项通过。`）
   - **Changelog 时间 = 提交时刻**（写 Changelog 前先 `date "+%Y-%m-%d %H:%M"`，或用提交后的 author date 对齐）

## 归档基线（与提取成对）

「归档」= **从代码库移除**（不是移进某个归档目录）。提取新基线后通常在同一次提交里归档最旧的一条，基线总数保持不变。

基线一律在 `packages/ai/src/ai-XXXX/`。要动的文件：

1. **删除快照目录**。
2. **删除注册**：删 `packages/ai/src/index.ts` 的命名空间导出。
3. **`packages/arena/src/strategies.ts`**：删 import、`aiXXXXStrategy`、`strategyByName` 分支与抛错信息里的可选列表。
4. **`packages/arena/src/__tests__/historical-strategies.test.ts`**：删该基线的合法性用例。
5. **`packages/arena/src/__tests__/baseline-facade.test.ts`**：该用例断言 engine 不导出任何 `aiXXXX` 快照；归档包内基线不需要改它。
6. **`packages/arena/scripts/elo-matches.json`：删掉所有 `a` 或 `b` 等于该基线名的行**——两个方向的边都要删，不能只删一侧。删完运行 `npx tsx packages/arena/scripts/elo-calc.ts`，确认剩余图仍连通、锚点仍能解出（矩阵奇异会直接报错）；若归档的恰好是 `ANCHOR`，先按 Elo 章节的决策流程换锚点，不能直接删。README 的 Elo 行可以保留展示（历史分数），但 JSON 里的测量记录不再保留。
7. **文档**：`packages/arena/README.md` 的 `--strategy-a` 可选列表（英文表 + 中文表）去掉它；根 `README.md` 的 Elo 行保留展示（历史分数）。

Changelog 的「影响文件」必须列 `packages/arena/scripts/elo-matches.json`；不要再写「elo-matches.json 的边保留不动」——旧约定已废止。

## 注意事项

- 提取必须用 `git archive` 精确还原历史文件（含当时的 STRATEGY.md），不要复制当前 ai-latest/ 目录。
- 当前策略代码在 `packages/ai/src/ai-latest/`（2026-11-26 从 engine 迁入）；提取新基线时按提交年代选源路径，不要复制工作区的 ai-latest。
- **快照文件逐字节保持原样**：只允许编译错误清理（死代码，行为不变）与注释；import 改写由 `packages/ai/src/` 的 shim 承担。任何行为修改都会污染基线对比。
- `engine` 不得反向依赖 `@poker/ai`；否则形成环。
- 每次提取都要归档一条最旧的包内基线，基线总数保持不变。
- `check-commits` 的 S14 现在同时保护 `packages/{engine,ai}/src/ai-XXXX/`；跨根搬迁必须逐字节一致，否则报 error。
- README 的 Elo 归属是易错点：提取时刻测量的是「当时的 ai」，提取后该分数归新基线名；当前 ai 若已有策略变更则标「待重测」，不要沿用旧分数。
- 竞技场测试的 pair 号避免与现有基线重复（可查测试文件）。
