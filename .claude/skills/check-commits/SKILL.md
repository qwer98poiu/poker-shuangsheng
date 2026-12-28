---
name: check-commits
description: 逐提交校验提交序列是否满足 CLAUDE.md 规范——每个提交测试全绿、author date 递增、Changelog 时间与数值断言属实、影响文件属实、不引用提交哈希、冻结快照只读、提交信息宽度与排版合规。默认范围 origin/main..HEAD，可指定任意范围。
---

# 提交序列一致性检查

**通常只需要执行脚本，按报告改。** 检查项清单、判据口径、缓存与 worktree 机制、已知局限都在同目录 `REFERENCE.md`——只有要改检查器、怀疑误报，或确认某条格式细则（CLAUDE.md 里「以 check-commits 的 T/S 项为准」的出处）时才去读它。

## 触发场景

用户要求「检查提交序列」「校验最近的提交」「查最近几个提交合不合规」「检查 Changelog 数字对不对」时执行。

默认检查 `origin/main..HEAD`；用户给了范围（`HEAD~5..HEAD`、某个 hash、`--last N`）时按给定范围检查。

## 用法

```bash
# 以下命令在仓库根目录执行

# 默认：origin/main..HEAD
npx tsx .claude/skills/check-commits/check-commits.ts

# 指定范围
npx tsx .claude/skills/check-commits/check-commits.ts HEAD~5..HEAD
npx tsx .claude/skills/check-commits/check-commits.ts HEAD~1          # 单个提交（等价于 HEAD~1^..HEAD~1）
npx tsx .claude/skills/check-commits/check-commits.ts --last 10

# 只跑结构检查，不跑测试（秒级返回）
npx tsx .claude/skills/check-commits/check-commits.ts --no-tests --no-typecheck

# 其它
--jobs N             并发 worktree 数（默认 2）
--json / --out FILE  机器可读输出
--keep               保留 worktree 便于排查
--verbose            打印每个提交每个包的实测过程
```

退出码：有 error → `1`，否则 `0`；检查器自身出错 → `2`。pre-push 门禁跑的是 `--no-tests --no-typecheck`。

**耗时**：每个提交要跑五包测试 + 类型检查，实测（4 核机器、`--jobs 2`）约 1.5~2 分钟/个。结果按 sha 缓存在 `.git/cc-check-cache/`，重跑秒回。急着看结构问题就先跑 `--no-tests --no-typecheck`。实测的提交数可能比提交数多（额外实测范围首提交的父提交、改过 `.ts` 的纯文档提交等），原因见 `REFERENCE.md` 的「实测范围」。

## 报告解读

- 每个提交一行摘要 + 五包实测数；下面缩进列出该提交的每个非 PASS 发现，**失败项都带期望值 vs 实测值**，可直接拿去改。
- `范围级检查` 是 S7/S8 这类整文件检查（不属于某个提交）。
- 末尾 `汇总` 按 error/warn 分组，便于一次看完要改什么。
- **error 与 warn 一并清零**：复查未推送范围时，用户要的是这段历史整体干净，不是「门禁不拦就算过」。汇报时两类都列出并给修复方案。
- 纯文档提交的 S12 info（`docs:` 缺 `Co-Authored-By`）是预期噪音，不必处理；`skill:` 与其他类型缺失署名是 error。

修复时配合既有技能：Changelog 时间不对用 `fix-changelog-time`；条目与提交对不上用 `gen-changelog-map` 人工核对；要改历史用 `edit-history`。

检查项总表（S1–S20 结构类、T1–T11 实测类）与全部判据口径见 `REFERENCE.md`。
