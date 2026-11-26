# @poker/ai

AI 策略的统一入口：现行 `ai-latest` 策略 + 冻结的历史基线。

- **现行策略**位于 `src/ai-latest/`（2026-11-26 从 `packages/engine/src/ai-latest/` 整体迁入），由 arena / cli / client 从 `@poker/ai` 导入。engine 只负责游戏流程，**不得反向依赖本包**。
- **历史基线**位于 `src/ai-XXXX/`，从 `git archive` 原样落地，不改写 import；`src/index.ts` 以命名空间显式导出。
- `src/` 根下的 7 个 shim（`types.ts`、`model.ts`、`pattern/`、`comparing/`、`following/`、`leading/`、`revealing/`）把 `../xxx.js` 映射到 `@poker/engine` 的公开导出。它们同时服务冻结快照与现行策略，保证两者的源码不动；shim 只做 `export *`，不要加逻辑。
- 测试位于 `src/__tests__/`，用 `npm run test -w packages/ai` 运行；根目录 `npm run test:all` 已包含本包。

每次提取新基线时归档一条最旧的基线；冻结快照只读，提取流程见 `extract-ai-baseline` skill。

> 拉取本包后先跑一次 `npm install`：`node_modules/@poker/ai` 的工作区链接由它建立，`check-commits` 的 worktree 垫片也依赖该链接。
