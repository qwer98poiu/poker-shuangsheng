#!/usr/bin/env -S npx tsx
/**
 * check-commits — 逐提交校验提交序列是否满足 CLAUDE.md 的提交规范。
 *
 * 默认范围 origin/main..HEAD，可传 range / 单个 rev / --last N。
 * 见同目录 REFERENCE.md 的检查项清单与判定口径。
 *
 * 用法：
 *   npx tsx .claude/skills/check-commits/check-commits.ts [range] [options]
 */

import { execFileSync, spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';

// ────────────────────────────────────────────────────────────
// 常量
// ────────────────────────────────────────────────────────────

const PKGS = ['engine', 'ai', 'arena', 'cli', 'client'] as const;
type Pkg = (typeof PKGS)[number];

const VALID_PREFIXES = ['fix', 'feat', 'strategy', 'refactor', 'test', 'docs', 'chore', 'skill'];
/** 纯文档前缀：不写 Changelog、不改代码、不跑测试 */
const DOC_PREFIXES = ['docs', 'skill'];

/**
 * 纯数据文件：JSON 结构上只能装数据、装不下逻辑，「是数据」因此是**可验证的事实**
 * 而不是自报的意图——`packages/` 下的 `.json` 由这里从「代码/配置」口径中摘出，
 * 改动它不触发 S3/S5（重测换几个数不必写 Changelog）。
 *
 * 两个例外：`package.json`（脚本入口）与 `tsconfig*.json`（编译配置）同为 JSON，
 * 改的却是行为与构建，仍算代码/配置。
 */
function isDataFile(f: string): boolean {
  return f.endsWith('.json')
    && !/(^|\/)package(-lock)?\.json$/.test(f)
    && !/(^|\/)tsconfig[^/]*\.json$/.test(f);
}

/**
 * 「代码/配置」路径口径：S5 判纯文档提交越界、S3 判是否该写 Changelog，共用一套。
 *
 * 数据文件（`.json`）与 **`.md`** 都不计：`.md` 放哪儿都是文档——`packages/engine/src/ai-latest/
 * STRATEGY.md` 曾因「路径以 `packages/` 开头」被算成代码，于是 `docs:` 提交改它被判 S5
 * 「提交改动了代码/配置（纯文档提交应只动 .md）」，一句话里自相矛盾。
 */
function codeFilesOf(files: string[]): string[] {
  return files.filter((f) => !isDataFile(f) && !f.endsWith('.md')
    && (f.startsWith('packages/') || f === 'package.json' || /^tsconfig.*\.json$/.test(f)));
}

/**
 * 冻结快照目录（extract-ai-baseline 产物），创建后只读。
 * 过渡期存量在 engine，新基线在 ai；两条路径都要保护。
 */
const SNAPSHOT_ROOTS = ['packages/engine/src/', 'packages/ai/src/'] as const;
const SNAPSHOT_DIR_RE = /^(packages\/(?:engine|ai)\/src\/(ai-\d+))\//;

/** 快照允许的两类例外（见 extract-ai-baseline/SKILL.md 的「注意事项」） */
const SNAPSHOT_EXCEPTION_NOTE =
  '快照只允许「死代码清理（行为不变）」与「注释」两类改动，其余任何修改都会污染基线对比';

const MODE = { ERROR: 'error', WARN: 'warn', INFO: 'info' } as const;
type Level = (typeof MODE)[keyof typeof MODE];

const LEVEL_ORDER: Level[] = [MODE.ERROR, MODE.WARN, MODE.INFO];
const LEVEL_GLYPH: Record<Level, string> = { error: '✗', warn: '⚠', info: '·' };

/** 英文单词里混进来的 [0-9a-f]{7,40} 假阳性（S11） */
const HEX_STOPWORDS = new Set(['defaced', 'effaced', 'facaded', 'decafed']);

/**
 * 出处字段——S11 的**例外之二**（与下面的快照出处注释并列）。
 *
 * 生成物里记录「依据哪个提交生成/测量」的机器可读字段，如布局基线的
 * `"commit": "e2a0158"`（由 `layout-regression.ts --snapshot` 写入）。它与快照出处注释
 * 同源：值只有是哈希才具备定位能力——日期到分钟仍可能与同日多次改写混淆——而这类字段
 * 行内没有「快照/基线」字样可依赖，只能按**键名**判。
 *
 * 判据比对注释类更严（据此收窄误报面）：键名须含 commit/revision 语义，值须是
 * 7–40 位十六进制串（日期、布尔、普通字符串都匹配不到）。与注释类例外相同，仍要求
 * 该 token 能解析成 commit 对象、且**在 main 上可达**（见 isMainReachable）——后者不可达
 * 时按 error 报，不豁免。
 */
const PROVENANCE_FIELD_RE = /"[A-Za-z_]*(?:commit|revision)[A-Za-z_]*"\s*:\s*"[0-9a-f]{7,40}"/i;

/**
 * 快照出处注释——S11 的**例外之一**。
 *
 * 冻结基线（`packages/{engine,ai}/src/ai-XXXX/`）的出处注释必须同时给出「出处提交的哈希」与
 * 「日期」：目录名只到日，且快照日与提取提交往往不同日（`ai-0808` ← 133900d 是 08-08，
 * 提取提交在 08-09；`ai-0809` ← b77a7b1 是 08-14，提取在 08-15），只留日期无法唯一定位
 * 提取源。同理适用于 `ai/ as of <hash>` 形式的导出注释与 `it('ai-XXXX（<hash>, …）')`
 * 这类把出处写进测试名的写法。
 *
 * 判据宽松是有意的：只要求同一行里出现快照标识（`ai-XXXX`）或出处用词（快照/基线/
 * `as of`）。哈希出现在可执行代码里本就极罕见，而误报一个出处注释的代价（逼人删掉追溯
 * 信息）高于漏报一个前提是「这行同时还是个快照出处注释」的哈希引用。
 *
 * 宽松只针对「这行算不算出处注释」；例外成立另有一项前提：该哈希必须在 main 上可达
 * （见 isMainReachable），不可达时报 error 而非 info。
 */
const SNAPSHOT_PROVENANCE_RE = /快照|基线|snapshot|baseline|as of|ai-\d{4}/i;

/** 测试数解析：vitest 每包只输出一行 `Tests  N passed (N)` */
const TESTS_PASSED_RE = /Tests\s+(\d+)\s+passed/;
const TESTS_FAILED_RE = /Tests\s+(\d+)\s+failed/;

/**
 * 去掉 ANSI 转义序列。vitest 即使给了 FORCE_COLOR=0 / CI=true 仍会着色，
 * 摘要行实际是 `Tests  \x1b[1m\x1b[32m772 passed`，不去色则数字前有转义码，正则匹配不到。
 */
const ANSI_RE = new RegExp("\\u001b\\[[0-9;]*[A-Za-z]", "g");
function stripAnsi(s: string): string {
  return s.replace(ANSI_RE, '');
}

// ────────────────────────────────────────────────────────────
// 基础工具
// ────────────────────────────────────────────────────────────

const ROOT = path.resolve(__dirname, '..', '..', '..');

function git(args: string[], opts: { cwd?: string; allowFail?: boolean } = {}): string {
  try {
    return execFileSync('git', args, {
      cwd: opts.cwd ?? ROOT,
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (e) {
    if (opts.allowFail) return '';
    const err = e as { stderr?: Buffer | string; message: string };
    const stderr = err.stderr ? String(err.stderr).trim() : '';
    throw new Error(`git ${args.join(' ')} 失败：${stderr || err.message}`);
  }
}

function readFileAt(rev: string, file: string): string | null {
  const out = git(['show', `${rev}:${file}`], { allowFail: true });
  return out === '' ? null : out;
}

function jsonAt<T>(rev: string, file: string): T | null {
  const raw = readFileAt(rev, file);
  if (raw === null) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

// ────────────────────────────────────────────────────────────
// 命令行参数
// ────────────────────────────────────────────────────────────

interface Options {
  range: string;
  /** 用户传的是单个 rev（而非 range）时记下来，解析成 `rev^..rev` */
  single: string | null;
  runTests: boolean;
  runTypecheck: boolean;
  jobs: number;
  json: boolean;
  out: string | null;
  keep: boolean;
  verbose: boolean;
}

function parseArgs(argv: string[]): Options {
  const opts: Options = {
    range: '',
    single: null,
    runTests: true,
    runTypecheck: true,
    jobs: 2,
    json: false,
    out: null,
    keep: false,
    verbose: false,
  };
  let positional: string | null = null;
  let last: number | null = null;

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--last') {
      last = Number(argv[++i]);
      if (!Number.isInteger(last) || last <= 0) throw new Error('--last 需要一个正整数');
    } else if (a === '--no-tests') opts.runTests = false;
    else if (a === '--no-typecheck') opts.runTypecheck = false;
    else if (a === '--jobs') {
      opts.jobs = Number(argv[++i]);
      if (!Number.isInteger(opts.jobs) || opts.jobs < 1) throw new Error('--jobs 需要一个正整数');
    } else if (a === '--json') opts.json = true;
    else if (a === '--out') opts.out = argv[++i];
    else if (a === '--keep') opts.keep = true;
    else if (a === '--verbose') opts.verbose = true;
    else if (a.startsWith('--')) throw new Error(`未知选项：${a}`);
    else if (positional === null) positional = a;
    else throw new Error(`多余的参数：${a}`);
  }

  if (last !== null && positional !== null) throw new Error('--last 与位置参数不能同时使用');
  if (last !== null) {
    opts.range = `HEAD~${last}..HEAD`;
  } else if (positional === null) {
    opts.range = 'origin/main..HEAD';
  } else if (positional.includes('..')) {
    opts.range = positional;
  } else {
    // 单个 rev：解析成 rev^..rev，只检查这一个提交。
    // 不能直接把裸 rev 交给 rev-list——那会列出它的全部祖先。
    opts.single = positional;
    opts.range = positional;
  }
  return opts;
}

/** 把 range 解析成自旧到新的 sha 列表 */
function resolveRange(opts: Options): string[] {
  let range = opts.range;
  if (opts.single !== null) {
    const hasParent =
      git(['rev-parse', '--verify', '--quiet', `${opts.single}^`], { allowFail: true }) !== '';
    if (git(['rev-parse', '--verify', '--quiet', `${opts.single}^{commit}`], { allowFail: true }) === '') {
      throw new Error(`无法把 ${opts.single} 解析为提交（检查拼写，或改用 A..B 形式指定范围）`);
    }
    if (!hasParent) return [git(['rev-parse', opts.single]).trim()]; // 根提交，没有父可比
    range = `${opts.single}^..${opts.single}`;
    opts.range = range; // 报告里显示实际范围
  }
  const shas = git(['rev-list', '--reverse', range], { allowFail: true }).trim();
  if (shas === '') {
    throw new Error(
      `范围 ${range} 内没有提交。若默认的 origin/main 不存在，请显式指定范围，` +
        `例如：check-commits.ts HEAD~10..HEAD`,
    );
  }
  return shas.split('\n');
}

// ────────────────────────────────────────────────────────────
// 提交元数据采集
// ────────────────────────────────────────────────────────────

interface CommitInfo {
  sha: string;
  short: string;
  authorDate: Date;
  authorDateStr: string; // 'YYYY-MM-DD HH:MM'
  subject: string;
  body: string; // %B 全文
  prefix: string | null;
  isDoc: boolean;
  parent: string | null;
  isMerge: boolean;
  /** 本次改动文件，含状态：M/A/D/R */
  changes: { status: string; file: string }[];
  files: string[];
  /** 本提交在 CHANGELOG.md 里新增/删除的行 */
  clAdded: string[];
  clRemoved: string[];
  /** 本提交新增的 `## 时间` 小节 */
  addedSections: { time: string; title: string }[];
}

function collectCommit(sha: string): CommitInfo {
  const meta = git(['show', '-s', '--format=%H%x01%h%x01%aI%x01%ad%x01%P%x01%s%x01%B', '--date=format:%Y-%m-%d %H:%M', sha]);
  const [, short, isoDate, dateStr, parents, subject, ...bodyParts] = meta.split('\x01');
  const body = bodyParts.join('\x01');

  const nameStatus = git(['show', '--name-status', '--format=', '--no-renames', sha]);
  const changes: { status: string; file: string }[] = [];
  for (const line of nameStatus.split('\n')) {
    const m = line.match(/^([A-Z])\t(.+)$/);
    if (m) changes.push({ status: m[1], file: m[2] });
  }

  // CHANGELOG 的增删行：只认本提交引入的文本（不翻旧账）
  const clDiff = git(['show', '--format=', '--unified=0', sha, '--', 'CHANGELOG.md']);
  const clAdded: string[] = [];
  const clRemoved: string[] = [];
  for (const line of clDiff.split('\n')) {
    if (line.startsWith('+++') || line.startsWith('---')) continue;
    if (line.startsWith('+')) clAdded.push(line.slice(1));
    else if (line.startsWith('-')) clRemoved.push(line.slice(1));
  }

  // `## ` 小节 = 标题行 + 紧随其后的 `### ` 行
  const addedSections: { time: string; title: string }[] = [];
  let current: { time: string; title: string } | null = null;
  for (const line of clAdded) {
    const h2 = line.match(/^##\s+(\d{4}-\d{2}-\d{2} \d{2}:\d{2})\s*$/);
    const h3 = line.match(/^###\s+(.+?)\s*$/);
    if (h2) {
      current = { time: h2[1], title: '' };
      addedSections.push(current);
    } else if (h3 && current) {
      if (current.title === '') current.title = h3[1];
    }
  }

  const prefixMatch = subject.match(/^([a-z]+):\s/);
  const prefix = prefixMatch ? prefixMatch[1] : null;

  return {
    sha,
    short,
    authorDate: new Date(isoDate),
    authorDateStr: dateStr,
    subject,
    body,
    prefix,
    isDoc: prefix !== null && DOC_PREFIXES.includes(prefix),
    parent: parents.trim() === '' ? null : parents.trim().split(' ')[0],
    isMerge: parents.trim().split(' ').filter(Boolean).length > 1,
    changes,
    files: changes.map((c) => c.file),
    clAdded,
    clRemoved,
    addedSections,
  };
}

// ────────────────────────────────────────────────────────────
// 检查结果
// ────────────────────────────────────────────────────────────

interface Finding {
  id: string;
  level: Level;
  sha: string | null;
  message: string;
  /** 期望值 vs 实测值，报告里单独一行 */
  detail?: string;
}

const findings: Finding[] = [];

function report(
  id: string,
  level: Level,
  sha: string | null,
  message: string,
  detail?: string,
): void {
  findings.push({ id, level, sha, message, detail });
}

// ────────────────────────────────────────────────────────────
// 结构类检查 S1–S20
// ────────────────────────────────────────────────────────────

function checkS1Dates(commits: CommitInfo[]): void {
  for (let i = 1; i < commits.length; i++) {
    const prev = commits[i - 1];
    const cur = commits[i];
    if (cur.authorDate.getTime() <= prev.authorDate.getTime()) {
      report(
        'S1',
        MODE.ERROR,
        cur.short,
        'author date 未晚于前一个提交',
        `${prev.short} ${prev.authorDateStr}  →  ${cur.short} ${cur.authorDateStr}`,
      );
    }
  }
}

function checkS2Prefix(c: CommitInfo): void {
  if (c.prefix === null) {
    report('S2', MODE.WARN, c.short, '提交信息缺少 `<type>: ` 前缀', `subject: ${c.subject}`);
  } else if (!VALID_PREFIXES.includes(c.prefix)) {
    report(
      'S2',
      MODE.WARN,
      c.short,
      `提交信息前缀 \`${c.prefix}:\` 不在白名单内`,
      `合法前缀：${VALID_PREFIXES.join(' / ')}`,
    );
  }
}

function checkS3S4S5(c: CommitInfo): void {
  if (c.isDoc) {
    // S4：纯文档提交不得新增 Changelog 条目（`## 时间` 行）；修正既有正文不受限
    if (c.addedSections.length > 0) {
      report('S4', MODE.ERROR, c.short, `${c.prefix}: 提交新增了 CHANGELOG.md 小节（规范：纯文档提交不写 Changelog 条目）`);
    }
    // S5：纯文档提交不得改代码。两段口径：
    //   ① 代码/配置——`codeFilesOf`（与 S3 共用），`docs:` 与 `skill:` 都不得碰；
    //   ② 技树——`.claude/skills/**` **整条路径归 `skill:`**，含技能自己的 `SKILL.md`，
    //      所以只有 `docs:` 受这一条约束（`skill:` 改技树是它的本职）。
    // 技树那一段不并进 `codeFilesOf`：后者同时是 S3 的判据（「改了代码就得写 Changelog」），
    // 而技树改动按规范不写 Changelog（`skill:` 属纯文档前缀）。
    const codeFiles = codeFilesOf(c.files);
    if (codeFiles.length > 0) {
      report(
        'S5',
        MODE.ERROR,
        c.short,
        `${c.prefix}: 提交改动了代码/配置（纯文档提交应只动 .md）`,
        codeFiles.slice(0, 8).join('、') + (codeFiles.length > 8 ? ` 等 ${codeFiles.length} 个` : ''),
      );
    }
    const skillFiles = c.prefix === 'docs' ? c.files.filter((f) => f.startsWith('.claude/skills/')) : [];
    if (skillFiles.length > 0) {
      report(
        'S5',
        MODE.ERROR,
        c.short,
        `docs: 提交改动了技树（\`.claude/skills/\` 整条路径归 skill: 前缀）`,
        skillFiles.slice(0, 8).join('、') + (skillFiles.length > 8 ? ` 等 ${skillFiles.length} 个` : ''),
      );
    }
    return;
  }

  // S3：改了代码的提交必须新增至少一个 `## ` 小节（只碰 .md/.gitignore 的 chore 之类不在此列）
  if (codeFilesOf(c.files).length > 0 && c.addedSections.length === 0) {
    const addedH3 = c.clAdded.filter((l) => /^###\s+/.test(l));
    report(
      'S3',
      MODE.ERROR,
      c.short,
      addedH3.length > 0
        ? `提交只往别人的小节里插了 ${addedH3.length} 个 ###，没有新增自己的 \`## 时间\` 小节`
        : '改了代码的提交没有新增 Changelog 小节',
    );
  }
}

/** S6：新增的 `## ` 必须在文件顶部连续区域（新条目置顶） */
function checkS6(c: CommitInfo, changelogAtCommit: string | null): void {
  if (c.addedSections.length === 0 || changelogAtCommit === null) return;
  const fileHeads = changelogAtCommit
    .split('\n')
    .map((l) => l.match(/^##\s+(\d{4}-\d{2}-\d{2} \d{2}:\d{2})\s*$/))
    .filter((m): m is RegExpMatchArray => m !== null)
    .map((m) => m[1]);

  for (const s of c.addedSections) {
    const idx = fileHeads.indexOf(s.time);
    if (idx !== 0) {
      report(
        'S6',
        MODE.WARN,
        c.short,
        `新增的小节 \`## ${s.time}\` 不在文件首个 \`## \` 位置（实际第 ${idx + 1} 个）`,
        'Changelog 为时间倒序，新条目应置顶',
      );
    }
  }
}

/** S7/S8：Changelog 全文的时间倒序与孤立时间行（在范围最新提交处检查一次） */
function checkS7S8(changelogTip: string | null, tipSha: string): void {
  if (changelogTip === null) {
    report('S7', MODE.ERROR, tipSha, '找不到 CHANGELOG.md');
    return;
  }
  const lines = changelogTip.split('\n');

  const orphans = lines
    .map((l, i) => ({ l, i }))
    .filter(({ l }) => /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}\s*$/.test(l));
  if (orphans.length > 0) {
    report(
      'S8',
      MODE.ERROR,
      null,
      `Changelog 有 ${orphans.length} 行缺少 \`## \` 前缀的孤立时间行`,
      orphans.map((o) => `L${o.i + 1}: ${o.l}`).join('\n'),
    );
  }

  const heads = lines
    .map((l, i) => ({ m: l.match(/^##\s+(\d{4}-\d{2}-\d{2} \d{2}:\d{2})\s*$/), i }))
    .filter((x): x is { m: RegExpMatchArray; i: number } => x.m !== null);
  for (let i = 1; i < heads.length; i++) {
    const prev = heads[i - 1].m[1];
    const cur = heads[i].m[1];
    if (cur >= prev) {
      report(
        'S7',
        MODE.ERROR,
        null,
        'Changelog 未按时间倒序排列',
        `L${heads[i - 1].i + 1} \`${prev}\` 之后是 L${heads[i].i + 1} \`${cur}\``,
      );
    }
  }
}

/** S9：每个新增 `## 时间` 行只能由一个提交引入 */
function checkS9(commits: CommitInfo[]): void {
  const owners = new Map<string, string[]>();
  for (const c of commits) {
    for (const s of c.addedSections) {
      const list = owners.get(s.time) ?? [];
      list.push(c.short);
      owners.set(s.time, list);
    }
  }
  for (const [time, shas] of owners) {
    if (shas.length > 1) {
      report('S9', MODE.ERROR, shas[0], `小节 \`## ${time}\` 被多个提交重复引入`, shas.join('、'));
    }
  }
}

/** S10：Changelog 时间不得晚于提交时间 */
function checkS10(c: CommitInfo): void {
  for (const s of c.addedSections) {
    const t = new Date(s.time.replace(' ', 'T') + ':00');
    if (Number.isNaN(t.getTime())) continue;
    const deltaMin = Math.round((c.authorDate.getTime() - t.getTime()) / 60000);
    if (deltaMin < 0) {
      report(
        'S10',
        MODE.ERROR,
        c.short,
        `Changelog 时间 \`${s.time}\` 晚于提交时间`,
        `提交 author date: ${c.authorDateStr}（条目比提交早 ${-deltaMin} 分钟，方向反了）`,
      );
    } else if (deltaMin > 40) {
      report(
        'S10',
        MODE.WARN,
        c.short,
        `Changelog 时间 \`${s.time}\` 比提交时间早 ${deltaMin} 分钟`,
        `提交 author date: ${c.authorDateStr}；差 >40 分钟多半是条目与提交映射错了`,
      );
    }
  }
}

// ────────────────────────────────────────────────────────────
// S11：禁止引用提交哈希
// ────────────────────────────────────────────────────────────

function hexTokens(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(/\b[0-9a-f]{7,40}\b/g)) {
    if (!HEX_STOPWORDS.has(m[0])) out.add(m[0]);
  }
  return [...out];
}

/**
 * 只关心成败、不关心输出的 git 调用。
 *
 * 别用 `git(...) !== ''` 判断——`git cat-file -e` 成功时**什么都不打印**（只给退出码），
 * 那种写法会把成功一律判成失败（此前的 isCommitish 正是如此，导致代码扫描恒不命中）。
 */
function gitOk(args: string[]): boolean {
  try {
    execFileSync('git', args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
    return true;
  } catch {
    return false;
  }
}

/** 该 token 能否解析成仓库里的 commit 对象（含 backup 分支与悬空对象） */
const resolvableCache = new Map<string, boolean>();
function isCommitish(token: string): boolean {
  const hit = resolvableCache.get(token);
  if (hit !== undefined) return hit;
  const ok = gitOk(['cat-file', '-e', `${token}^{commit}`]);
  resolvableCache.set(token, ok);
  return ok;
}

/**
 * 主线基准：出处哈希还必须**在 main 上可达**，例外才成立。
 *
 * 例外允许哈希的唯一理由是「只留日期无法唯一定位提取源」——定位能力就是它的全部价值。
 * 指向被改写掉的旧对象的哈希，眼下 `git show <hash>:<path>` 仍能读出内容，但那只是 GC
 * 之前的假象：它既无法在 main 上 checkout 复现，对象一被回收，`git show` 也彻底失效。
 *
 * 基准取**本地 `main`** 而不是 `origin/main`：出处可以指向尚未 push 的提交（基线提取的
 * 源提交往往就是本地主线刚提交不久的那个），用远端主线会把这类正常引用误报。`main`
 * 取不到时依次回退 `origin/main`、`HEAD`；三者都取不到则**跳过**本项判定——宁可不报，
 * 也不要让每个出处哈希一起误报。
 */
let mainRefCache: string | null | undefined;
function mainRef(): string | null {
  if (mainRefCache !== undefined) return mainRefCache;
  for (const ref of ['main', 'origin/main', 'HEAD']) {
    if (gitOk(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])) {
      mainRefCache = ref;
      return ref;
    }
  }
  mainRefCache = null;
  return null;
}

/** 该 token 是否在主线可达。基准本身取不到时返回 true（不判定，见 mainRef）。 */
const reachableCache = new Map<string, boolean>();
function isMainReachable(token: string): boolean {
  const ref = mainRef();
  if (ref === null) return true;
  const key = `${ref}:${token}`;
  const hit = reachableCache.get(key);
  if (hit !== undefined) return hit;
  const ok = gitOk(['merge-base', '--is-ancestor', token, ref]);
  reachableCache.set(key, ok);
  return ok;
}

function checkS11(c: CommitInfo, codeAddedLines: Map<string, { file: string; line: string }[]>): void {
  // 载体一：提交信息（散文语境，十六进制串基本只可能是 hash）
  for (const token of hexTokens(c.body)) {
    report('S11', MODE.ERROR, c.short, `提交信息引用了提交哈希 \`${token}\``, '指代历史请用日期');
  }

  // 载体二：Changelog 新增行
  for (const token of hexTokens(c.clAdded.join('\n'))) {
    report('S11', MODE.ERROR, c.short, `Changelog 引用了提交哈希 \`${token}\``, '指代历史请用日期');
  }

  // 载体三：代码新增行——只在能解析成 commit 时报，避免把颜色/ID 当哈希
  for (const { file, line } of codeAddedLines.get(c.sha) ?? []) {
    // 两类出处例外（见 SNAPSHOT_PROVENANCE_RE / PROVENANCE_FIELD_RE 注释）。豁免成立时报
    // info 而非静默跳过，免得将来误把整行其他位置的哈希也一并豁免时无人察觉；例外还有一项
    // 前提——哈希必须在 main 上可达（见 isMainReachable），不可达时按 error 报。
    const provenance = SNAPSHOT_PROVENANCE_RE.test(line)
      ? '快照出处注释'
      : PROVENANCE_FIELD_RE.test(line)
        ? '出处字段'
        : null;
    if (provenance !== null) {
      for (const token of hexTokens(line)) {
        if (!isCommitish(token)) continue;
        const where = `${file}: ${line.trim().slice(0, 100)}`;
        if (!isMainReachable(token)) {
          report(
            'S11',
            MODE.ERROR,
            c.short,
            `${provenance}的提交哈希 \`${token}\` 不在 main 上`,
            `指向被改写掉的旧对象：无法在 main 上复现，GC 后 \`git show\` 也失效——改指 main 上同一提交的哈希。${where}`,
          );
        } else {
          report(
            'S11',
            MODE.INFO,
            c.short,
            `${provenance}含提交哈希 \`${token}\``,
            `已豁免（${provenance}例外）：${where}`,
          );
        }
      }
      continue;
    }
    for (const token of hexTokens(line)) {
      if (isCommitish(token)) {
        report(
          'S11',
          MODE.ERROR,
          c.short,
          `代码里出现提交哈希 \`${token}\``,
          `${file}: ${line.trim().slice(0, 120)}`,
        );
      }
    }
  }
}

/**
 * 一次性取出范围内所有新增的代码行，按提交分组（避免逐提交起 git 进程）。
 *
 * 解析要点：`+++ b/<path>` 之后紧跟着的就是 `@@ … @@` hunk 头，**不能**把「非 +/-/空格
 * 开头」一律当成「出了 hunk」——那样刚记下的文件名会被 hunk 头立刻清空，其后所有新增行
 * 全被丢掉。实测旧写法收集到 0 行、丢弃 142 行，等于代码这一路从未生效。
 * 只有 `diff --git` 才代表进入下一个文件（`Binary files differ` 之类没有新增行，无需处理）。
 */
function collectCodeAddedLines(range: string): Map<string, { file: string; line: string }[]> {
  const out = new Map<string, { file: string; line: string }[]>();
  const raw = git(['log', '-p', '--unified=0', '--format=%x01%H', range]);
  let cur: string | null = null;
  let file: string | null = null;
  for (const line of raw.split('\n')) {
    if (line.startsWith('\x01')) {
      cur = line.slice(1).trim();
      file = null;
      continue;
    }
    if (line.startsWith('diff --git ')) {
      file = null; // 进入下一个文件；路径由随后的 `+++ ` 行给出
      continue;
    }
    if (line.startsWith('+++ ')) {
      const p = line.slice(4).trim();
      file = p === '/dev/null' ? null : p.replace(/^b\//, '');
      continue;
    }
    if (line.startsWith('+') && cur && file) {
      const list = out.get(cur) ?? [];
      list.push({ file, line: line.slice(1) });
      out.set(cur, list);
    }
  }
  return out;
}

// ────────────────────────────────────────────────────────────
// S12：提交信息格式
// ────────────────────────────────────────────────────────────

const CJK_RE = /[　-〿一-鿿＀-￯]/;

function checkS12(c: CommitInfo): void {
  // merge 提交没有类型前缀，也不是正常的 LLM+harness 提交；与 S15 一致跳过。
  if (c.isMerge) return;
  const lineLevel: Level = c.isDoc ? MODE.INFO : MODE.WARN;
  // 署名：docs 可能是人工编辑，不强制；其余类型（含 skill）一律要求。
  const trailerLevel: Level = c.prefix === 'docs' ? MODE.INFO : MODE.ERROR;
  const lines = c.body.split('\n');

  // 尾行单独整篇找：中文简述排在 Co-Authored-By 之前，用「遇到 CJK 就停」的循环会
  // 在抵达尾行前就退出，把每个提交都误报成缺尾行。
  const trailerLine = lines.find((l) => /^Co-Authored-By:\s+.+<[^>]+>\s*$/.test(l)) ?? null;

  // 英文正文行数：从正文开始，到第一行含 CJK 的行为止（或到尾行/其它 trailer 为止）
  let englishLines = 0;
  for (let i = 1; i < lines.length; i++) {
    const l = lines[i];
    if (/^[A-Za-z-]+:\s/.test(l)) break; // trailer 段开始
    if (CJK_RE.test(l)) break;
    if (l.trim() !== '') englishLines++;
  }

  if (englishLines > 12) {
    report(
      'S12',
      lineLevel,
      c.short,
      `英文正文 ${englishLines} 行，超过 12 行上限`,
      '更长的解释写进 Changelog 对应小节，不堆在提交信息里',
    );
  }
  if (trailerLine === null) {
    report('S12', trailerLevel, c.short, '提交信息缺少 `Co-Authored-By:` 尾行');
  }
}

// ────────────────────────────────────────────────────────────
// S14：冻结快照只读
// ────────────────────────────────────────────────────────────

/** 目录内每个文件的 blob 哈希（相对路径 → object id），用于验证搬迁逐字节一致。 */
function snapshotBlobsAt(rev: string, dir: string): Map<string, string> {
  const raw = git(['ls-tree', '-r', rev, '--', `${dir}/`], { allowFail: true });
  const out = new Map<string, string>();
  for (const line of raw.split('\n')) {
    const m = line.match(/^\d+ \w+ ([0-9a-f]+)\t(.+)$/);
    if (m) out.set(m[2].slice(dir.length + 1), m[1]);
  }
  return out;
}

function snapshotDirsAt(rev: string): Set<string> {
  const raw = git(['ls-tree', '-r', '--name-only', rev, '--', ...SNAPSHOT_ROOTS], { allowFail: true });
  const out = new Set<string>();
  for (const f of raw.split('\n')) {
    const m = f.match(SNAPSHOT_DIR_RE);
    if (m) out.add(m[1]);
  }
  return out;
}

function checkS14(c: CommitInfo): void {
  if (c.parent === null) return; // 根提交没有父可比
  const before = snapshotDirsAt(c.parent);
  const after = snapshotDirsAt(c.sha);
  const basenameOf = (dir: string) => dir.slice(dir.lastIndexOf('/') + 1);

  for (const dir of before) {
    const prefix = `${dir}/`;
    const touched = c.changes.filter((ch) => ch.file.startsWith(prefix));
    if (touched.length === 0) continue;

    if (!after.has(dir)) {
      const movedTo = [...after].find((d) => d !== dir && basenameOf(d) === basenameOf(dir));
      if (movedTo) {
        // 跨根搬迁：要求内容逐字节一致，否则等同改写冻结快照
        const oldBlobs = snapshotBlobsAt(c.parent, dir);
        const newBlobs = snapshotBlobsAt(c.sha, movedTo);
        const changed = [...oldBlobs].filter(([rel, blob]) => newBlobs.get(rel) !== blob);
        const added = [...newBlobs.keys()].filter((rel) => !oldBlobs.has(rel));
        if (changed.length === 0 && added.length === 0) {
          report('S14', MODE.INFO, c.short, `快照 \`${dir}\` 迁到 \`${movedTo}\`（${touched.length} 个文件，内容逐字节一致）`);
        } else {
          const detail = [
            ...changed.map(([rel]) => `内容改变 ${rel}`),
            ...added.map((rel) => `新增 ${rel}`),
          ].join('、');
          report('S14', MODE.ERROR, c.short, `快照 \`${dir}\` 搬迁时内容被改动`, detail);
        }
        continue;
      }
      // 整体删除：归档是合规操作
      report('S14', MODE.INFO, c.short, `归档移除快照 \`${dir}\`（${touched.length} 个文件，合规）`);
      continue;
    }
    const detail = touched
      .map((t) => `${t.status === 'M' ? '修改' : t.status === 'A' ? '新增' : '删除'} ${t.file.slice(prefix.length)}`)
      .join('、');
    report(
      'S14',
      MODE.ERROR,
      c.short,
      `冻结快照 \`${dir}\` 被改动（${touched.length} 个文件）`,
      `${detail}\n  ${SNAPSHOT_EXCEPTION_NOTE}`,
    );
  }

  for (const dir of after) {
    if (before.has(dir)) continue;
    const movedFrom = [...before].find((d) => d !== dir && basenameOf(d) === basenameOf(dir));
    if (movedFrom) continue; // 搬迁已在上面报告
    const n = c.changes.filter((ch) => ch.file.startsWith(`${dir}/`)).length;
    report('S14', MODE.INFO, c.short, `新增快照 \`${dir}\`（${n} 个文件，提取基线）`);
  }
}

// ────────────────────────────────────────────────────────────
// S15：动机与范围必须以 main 为参照系（不得引用分支名）
// ────────────────────────────────────────────────────────────

/**
 * 分支名样式：`dev/nt-ab`、`backup/xxx-pre` 这类。
 *
 * 用**通用样式**而不是「当前分支列表」——分支被删掉之后引用往往还留在历史里，那正是
 * 要抓的情形（10-03 18:24 那条「冻结 ai-1004 作为 dev/nt-ab 基线」的条目就是：它把一条
 * main 上不存在的工作线当参照系，读者在 main 上找不到它）。
 * 前导 `(?<![\w/-])` 挡住路径里的同名片段（`packages/dev/...`）。
 *
 * **`origin/` 有意不在其列**：本项判据是「以 main 上存在的东西为参照系」，而
 * `origin/main` 就是 main 本身，报了是误报；`origin/dev/x` 仍会被 `dev/` 这一支命中。
 */
const BRANCH_TOKEN_RE = /(?<![\w/-])(?:dev|backup|feature|hotfix)\/[A-Za-z0-9._-]{2,}/g;

/**
 * 文档必须能**点名反例**——CLAUDE.md / SKILL.md 要写「不要写 `dev/xxx`」，那一行自己
 * 就会命中。判据宽松是有意的（照 S11 例外一的先例：误报一行的代价高于漏报一行）。
 */
const BRANCH_EXAMPLE_RE = /✗|反例|反面例子/;

/** 逐行取分支名 token，跳过「反例」行。 */
function branchTokensByLine(text: string): string[] {
  const out = new Set<string>();
  for (const line of text.split('\n')) {
    if (BRANCH_EXAMPLE_RE.test(line)) continue;
    for (const m of line.matchAll(BRANCH_TOKEN_RE)) out.add(m[0]);
  }
  return [...out];
}

/**
 * S15：提交信息与 Changelog 增行里不得出现分支名。
 *
 * 「本提交移植了 `dev/xxx` 的 …」「对齐 `dev/xxx` 的结果」把动机与范围挂在一条 main 上
 * 不存在的工作线上——读者在 main 上无从建立上下文。改法：**从问题出发，不从来源出发**，
 * 把「从哪来的」翻译成「为什么需要它」。被禁的是参照系而不是结论，「被毙率 18.1% → 12.0%」
 * 这类自足的数字照写无妨。
 *
 * 有意放宽两处：跳过 merge 提交（`Merge branch 'dev/x'` 是合法的分支叙述）；跳过含
 * 「✗/反例/反面例子」的行。**不扫代码增行**（与 S11 不同）：这一族的载体是「提交条目
 * 怎么叙述」，且 CLAUDE.md 里的示例会自伤。
 */
function checkS15(c: CommitInfo): void {
  if (c.isMerge) return;
  for (const token of branchTokensByLine(c.body)) {
    report('S15', MODE.ERROR, c.short, `提交信息引用了分支名 \`${token}\``,
      '动机与范围只需 main 就能理解：从问题出发，不从来源出发');
  }
  for (const token of branchTokensByLine(c.clAdded.join('\n'))) {
    report('S15', MODE.ERROR, c.short, `Changelog 引用了分支名 \`${token}\``,
      '动机与范围只需 main 就能理解：从问题出发，不从来源出发');
  }
}

/**
 * 已知不是测量值的浮点形态：三段式版本号（`4.16.5`、`17.5.0`）、版本区间
 * （`4.17+`、`~4.16`）、领出阶梯的层级标识（`tier 4.5`）。先剥掉它们，
 * 剩下的浮点才作为「疑似测试数据」报出来。
 */
const NON_MEASURE_FLOAT_RE = /\d+\.\d+\.\d+(?:[-+][\w.-]+)?|\d+\.\d+\+|~\d+\.\d+(?![\w.])|\btiers?\s+\d+\.\d+\b/gi;
/**
 * 疑似测量值的浮点：前后只排除「半个数字/标识符」（前一个字符不能是字母数字或点，
 * 后一个字符不能是数字）。**不排除字母后缀**——`56.8s`、`2.96M`、`39.6%` 正是要抓的
 * 形态；版本号已在 `NON_MEASURE_FLOAT_RE` 里剥掉。
 */
const FLOAT_TOKEN_RE = /(?<![\w.])\d+\.\d+(?!\d)/g;

/** 提交信息里疑似测试数据的浮点 token（跳过署名 trailer）。 */
function measuredDataTokens(message: string): string[] {
  // 署名里的 `V4.1` 不是测试数据；不剔除 trailer 会让每个提交都命中。
  const text = message.split('\n')
    .filter((line) => !/^Co-Authored-By:/i.test(line))
    .join('\n')
    .replace(NON_MEASURE_FLOAT_RE, ' ');
  return [...new Set([...text.matchAll(FLOAT_TOKEN_RE)].map((m) => m[0]))];
}

/**
 * S16 的生效基线：该提交自己的树里已经含有 S16 规则（同 T8 的自描述门禁），
 * 不追溯引入之前的提交。
 */
function hasS16Rule(sha: string): boolean {
  const src = readFileAt(sha, '.claude/skills/check-commits/check-commits.ts');
  return src !== null && src.includes('function checkS16MeasuredData');
}

/**
 * S16：提交信息不写测试数据（浮点数为疑似信号）。
 *
 * 规范要求测量值（耗时、p̂/CI、胜率、Elo、样本量）写 Changelog，提交信息只写改动本身。
 * 机器判不了「这个数是不是测量值」，因此按 **info** 报出浮点 token 供作者反思：
 * 确认不是测试数据（版本、层级名等）可忽略。只检查改代码的提交——`docs:` 的 Elo 表
 * 更新以 subject 记录实测值，且纯文档提交不写 Changelog，数值没有别处可放。
 * 已知漏报：Elo、样本量、测试数常是整数，浮点检测覆盖不到；本项只作提示，不是穷尽。
 */
function checkS16MeasuredData(c: CommitInfo): void {
  if (!hasS16Rule(c.sha) || codeFilesOf(c.files).length === 0) return;
  for (const token of measuredDataTokens(c.body)) {
    report('S16', MODE.INFO, c.short, `提交信息含浮点数 \`${token}\`，疑似测试数据`,
      '测量值（耗时、p̂/CI、胜率、Elo、样本量）写 Changelog；确认不是测试数据可忽略');
  }
}

/**
 * S17：提交信息单行宽度上限。
 *
 * 72 列是 git 提交信息的通行上限；中文按**每个非 ASCII 字符 2 列**计，与终端
 * 显示宽度一致。`Co-Authored-By:` 是署名行，长度由模型名与邮箱决定，不受此限。
 *
 * 与 S16/T8 一样按自描述门禁生效：只检查「自己的树里已含本规则」的提交，
 * 不追溯引入之前的提交——历史里的长行不因此被翻出来重写。
 */
const MAX_COMMIT_LINE_WIDTH = 72;

/** 显示宽度：非 ASCII 一律计 2 列（按本项约定，不细分 East Asian Width）。 */
function commitLineWidth(line: string): number {
  let width = 0;
  for (const ch of line) width += (ch.codePointAt(0) ?? 0) > 0x7f ? 2 : 1;
  return width;
}

function hasS17Rule(sha: string): boolean {
  const src = readFileAt(sha, '.claude/skills/check-commits/check-commits.ts');
  return src !== null && src.includes('function checkS17CommitLineWidth');
}

function checkS17CommitLineWidth(c: CommitInfo): void {
  if (c.isMerge || !hasS17Rule(c.sha)) return;
  const lines = c.body.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (/^Co-Authored-By:/i.test(lines[i])) continue;
    const width = commitLineWidth(lines[i]);
    if (width > MAX_COMMIT_LINE_WIDTH) {
      report(
        'S17',
        MODE.ERROR,
        c.short,
        `提交信息第 ${i + 1} 行宽 ${width} 列，超过 ${MAX_COMMIT_LINE_WIDTH} 列上限`,
        `实际：${lines[i].length > 60 ? `${lines[i].slice(0, 60)}…` : lines[i]}`,
      );
    }
  }
}

/**
 * S18：提交信息不用 bullet。需要枚举时用数字序号（`1. `、`2. `）——纯文本终端里
 * 更易读，也不会与 diff 的 `-`/`+` 混淆。
 */
const COMMIT_BULLET_RE = /^[\s　]*([-*•])[\s　]+/;

function hasS18Rule(sha: string): boolean {
  const src = readFileAt(sha, '.claude/skills/check-commits/check-commits.ts');
  return src !== null && src.includes('function checkS18NoBullets');
}

function checkS18NoBullets(c: CommitInfo): void {
  if (c.isMerge || !hasS18Rule(c.sha)) return;
  const lines = c.body.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(COMMIT_BULLET_RE);
    if (m) {
      report(
        'S18',
        MODE.ERROR,
        c.short,
        `提交信息第 ${i + 1} 行使用了列表符号「${m[1]}」`,
        '提交信息不用 bullet；需要枚举时用数字序号（1. 2. 3.）',
      );
    }
  }
}

/**
 * S19：deal 竞技场结果数据的排版（error）与指标完备性/顺序（info）。
 *
 * 数据没有固定格式，不能按语法解析；按「常见种类词 + 数值证据」识别结果数据，
 * 再查布局（error）：
 *   1. 结果数据不能写在 `**验证（发牌竞技场…）**` 标题行或普通段落里，必须写成
 *      `- ` 列表项（标题行只放 seed / 等级 / 庄位 / probe 条件 / 实际发牌数等复现参数）。
 *   2. 同一条列表项里不能混写两类结果（受影响发牌 / 三元组 / 均值 / 全场景），
 *      也不能把多次 seed 的结果挤在一条里。
 * 指标完备性与顺序（info，口径以 deal-arena-probe 第 8 节为准）：
 *   1. 必要指标：净升级发牌口径、得分差发牌口径（指标名带口径：probe 为
 *      「受影响发牌得分差均值」，全场景为「发牌得分差均值」）、probe 块的全场景同口径；
 *      必要指标须排在可选指标（三元组、粗筛、消融、pilot、离线、改牌 N 个决策）之前。
 *   2. adoptable / 无 B 显著子场景等采纳状态写在标题行尾而非列表项。
 *   只报 info：结果块不一定用于证明策略提升（如其他等级无回归、行为等价验证）。
 * `**问题**`/`**修复**` 叙述里提到指标名或旧数据不算（它们不是结果列表）。
 * 与 S16/S17/T8 相同按自描述门禁生效，只查本提交新增的 Changelog 小节，不追溯。
 */
const DEAL_ARENA_MARKER_RE = /发牌竞技场|deal\s*竞技场|arena:deal/i;

/** 结果统计的数值证据（按形状识别，不绑定固定句式）。 */
const DEAL_RESULT_EVIDENCE_RE = /A\/B\/平\s*=|p[̂^]\s*=|pA\s*=|胜率\s*[=:]?\s*0?\.\d|下界[^。；\n]{0,16}\d|Wilson[^。；\n]{0,12}\d|(?:净升级|得分差)[^。；，\n]{0,10}[+−-]\s*\d|zc\s*=\s*\d|K\s*=\s*\d/;

/** 常见结果种类（指标口径词先归一，避免同时命中两类）。 */
function dealDataKindsOf(text: string): string[] {
  const t = text
    .replace(/(?:受影响发牌|发牌)得分差均值/g, '得分差均值')
    .replace(/(?:受影响)?三元组均值/g, '均值');
  const kinds: string[] = [];
  if (/均值|净升级|得分差/.test(t)) kinds.push('均值');
  if (/三元组/.test(t)) kinds.push('三元组');
  if (/受影响发牌|改判发牌/.test(t)) kinds.push('受影响发牌');
  if (/全场景|全局|同口径/.test(t)) kinds.push('全场景');
  return kinds;
}

function hasS19Rule(sha: string): boolean {
  const src = readFileAt(sha, '.claude/skills/check-commits/check-commits.ts');
  return src !== null && src.includes('function checkS19DealArenaBullets');
}

const DEAL_OPTIONAL_METRIC_RE = /三元组|粗筛|消融|pilot|离线|改牌\s*\d[\d, ]*\s*个决策/i;
const DEAL_PTS_SCOPED_RE = /^(?:受影响发牌|发牌)得分差均值/;
const NARRATIVE_LEAD_RE = /^\*\*(?:问题|修复)\*\*[:：]/;
const BOLD_LEAD_RE = /^\*\*/;

function checkS19DealArenaBullets(c: CommitInfo): void {
  if (c.isMerge || !hasS19Rule(c.sha) || c.addedSections.length === 0) return;
  const clAt = readFileAt(c.sha, 'CHANGELOG.md');
  if (clAt === null) return;
  const sections = parseChangelogSections(clAt)
    .filter((s) => c.addedSections.some((a) => a.time === s.time));
  for (const sec of sections) {
    let inDealBlock = false;
    let block: { header: string; bullets: string[] } | null = null;
    const metricBlocks: { header: string; bullets: string[] }[] = [];
    for (const raw of sec.text.split('\n')) {
      const line = raw.trimEnd();
      if (line.trim() === '') continue;
      if (/^#{2,3}\s/.test(line)) {
        inDealBlock = false;
        block = null;
        continue;
      }
      if (BOLD_LEAD_RE.test(line)) {
        if (NARRATIVE_LEAD_RE.test(line)) {
          inDealBlock = false;
          block = null;
          continue;
        }
        inDealBlock = DEAL_ARENA_MARKER_RE.test(line);
        block = inDealBlock ? { header: line, bullets: [] } : null;
        if (block) metricBlocks.push(block);
        if (inDealBlock && DEAL_RESULT_EVIDENCE_RE.test(line)) {
          report(
            'S19',
            MODE.ERROR,
            c.short,
            `小节 \`## ${sec.time}\` 的 deal 竞技场结果数据写在了标题/段落行里`,
            `结果统计须逐项写成「- 」列表项；标题行只放复现参数\n实际：${line.slice(0, 160)}`,
          );
        }
        continue;
      }
      const isBullet = /^- /.test(line);
      if (!isBullet) {
        if ((inDealBlock || DEAL_ARENA_MARKER_RE.test(line)) && DEAL_RESULT_EVIDENCE_RE.test(line)) {
          report(
            'S19',
            MODE.ERROR,
            c.short,
            `小节 \`## ${sec.time}\` 的 deal 竞技场结果数据未分条列出`,
            `结果统计须逐项写成「- 」列表项\n实际：${line.slice(0, 160)}`,
          );
        }
        continue;
      }
      if (!inDealBlock && !DEAL_ARENA_MARKER_RE.test(line)) continue;
      const body = line.slice(2);
      if (block) block.bullets.push(body);
      const kinds = new Set<string>();
      for (const seg of body.split(/[；。]/)) {
        if (DEAL_RESULT_EVIDENCE_RE.test(seg)) {
          for (const k of dealDataKindsOf(seg)) kinds.add(k);
        }
      }
      if (kinds.size >= 2) {
        report(
          'S19',
          MODE.ERROR,
          c.short,
          `小节 \`## ${sec.time}\` 的一条 deal 竞技场数据混写了 ${kinds.size} 类结果`,
          `不同种类（${[...kinds].join(' / ')}）须各占一条「- 」列表项\n实际：${line.slice(0, 160)}`,
        );
      }
      const seeds = new Set([...body.matchAll(/0x[0-9a-f]{4,}/gi)].map((m) => m[0].toLowerCase()));
      const hasDealCount = /受影响发牌\s*\d|改判发牌\s*\d|发牌\s*\d[\d ]*\s*副/.test(body);
      if (seeds.size >= 2 && (DEAL_RESULT_EVIDENCE_RE.test(body) || hasDealCount)) {
        report(
          'S19',
          MODE.ERROR,
          c.short,
          `小节 \`## ${sec.time}\` 的一条 deal 竞技场数据合并了 ${seeds.size} 个 seed 的结果`,
          `每个 seed 的结果须各占一条「- 」列表项\n实际：${line.slice(0, 160)}`,
        );
      }
    }
    for (const b of metricBlocks) {
      if (b.bullets.length === 0) continue;
      const probe = /probe/i.test(b.header);
      const isPts = (x: string) => /得分差均值/.test(x);
      const isFull = (x: string) => /全场景|全局|同口径/.test(x) && !/三元组/.test(x);
      const isTriple = (x: string) => /三元组/.test(x);
      const isNet = (x: string) => /A\/B\/平\s*=/.test(x) && !isPts(x) && !isFull(x) && !isTriple(x);
      const netIdx = b.bullets.findIndex(isNet);
      const ptsIdx = b.bullets.findIndex(isPts);
      const fullIdx = b.bullets.findIndex(isFull);
      const optIdx = b.bullets.findIndex((x) => DEAL_OPTIONAL_METRIC_RE.test(x));
      const why = new Set<string>();
      if (netIdx < 0) why.add('缺净升级（发牌口径）指标条');
      if (ptsIdx < 0) {
        why.add('缺发牌口径得分差指标条（受影响发牌得分差均值/发牌得分差均值）');
      } else if (!DEAL_PTS_SCOPED_RE.test(b.bullets[ptsIdx])) {
        why.add('得分差指标条未标注口径（应写受影响发牌得分差均值/发牌得分差均值）');
      } else if (probe && !/^受影响发牌得分差均值/.test(b.bullets[ptsIdx])) {
        why.add('probe 结果块的得分差指标条应写「受影响发牌得分差均值」');
      } else if (!probe && !/^发牌得分差均值/.test(b.bullets[ptsIdx])) {
        why.add('全场景结果块的得分差指标条应写「发牌得分差均值」');
      }
      if (probe && fullIdx < 0) why.add('probe 结果块缺全场景同口径指标条');
      const needed = [netIdx, ptsIdx, ...(probe ? [fullIdx] : [])].filter((i) => i >= 0);
      if (optIdx >= 0 && needed.some((i) => i > optIdx)) {
        why.add('必要指标应排在可选指标（三元组等）之前');
      }
      if (b.bullets.some((x) => /`?adoptable`?|无 B 显著子场景/.test(x))) {
        why.add('采纳状态（adoptable/无 B 显著子场景）应写在标题行尾，而非结果列表项');
      }
      if (why.size > 0) {
        report(
          'S19',
          MODE.INFO,
          c.short,
          `小节 \`## ${sec.time}\` 的 deal 竞技场结果块指标格式：${[...why].join('；')}`,
          `必要指标见 deal-arena-probe 第 8 节（仅提示，不阻断）\n标题：${b.header.slice(0, 160)}`,
        );
      }
    }
  }
}

/**
 * S20 词表：不规范写法的前缀/后缀与规范写法。
 *
 * 前缀与后缀连写（含省略后缀词的写法）即命中，例如「副牌」「主牌」后面接「级」
 * 及其后续写法是不规范用语，应分别写作「副级牌」「主级牌」。前缀与后缀分开存放，
 * 避免检查器源码自身的新增行命中本规则。新增禁用词时在词表追加条目即可，不改判定
 * 逻辑。
 */
interface DiscouragedWording {
  /** 违规写法的前缀（如「副牌」）。 */
  prefix: string;
  /** 违规写法的后缀（与前缀连写即命中，如「级」）。 */
  suffix: string;
  /** 规范写法（如「副级牌」）。 */
  good: string;
}

const DISCOURAGED_WORDINGS: readonly DiscouragedWording[] = [
  { prefix: '副牌', suffix: '级', good: '副级牌' },
  { prefix: '主牌', suffix: '级', good: '主级牌' },
];

/** 把词表的前缀与后缀拼成运行时匹配串（源码不出现连写形式）。 */
const DISCOURAGED_WORDING_RULES = DISCOURAGED_WORDINGS.map((w) => ({
  bad: w.prefix + w.suffix,
  good: w.good,
}));

/**
 * S20 模式词表：无法穷举成固定词条的违规写法（如本机家目录绝对路径）。
 *
 * 正则源码拆成片段存放、运行时拼接——检查器源码与说明文档的新增行不得出现会被
 * 命中的字面。目前一类：本机家目录绝对路径（macOS 的 Users、Linux 的 home 目录
 * 前缀）。左边界 `(?<![\w.-])` 要求斜杠是路径起点，排除仓库内相对路径的目录段
 * 与 URL 路径（如 `https://example.com/home/x`：目录段前是字母，不会被命中）。
 */
interface DiscouragedPattern {
  /** 正则源码片段，依次拼接后构造 RegExp（拆开避免自身命中）。 */
  reParts: readonly string[];
  /** 报告里的规则名称（不得含会被命中的字面）。 */
  label: string;
  /** 规范写法 / 替代改法。 */
  good: string;
}

const DISCOURAGED_PATTERNS: readonly DiscouragedPattern[] = [
  {
    reParts: ['(?<![\\w.-])/', '(?:Use', 'rs|ho', 'me)/'],
    label: '本机家目录绝对路径',
    good: '仓库内相对路径（临时脚本用占位符或 /tmp）',
  },
];

const DISCOURAGED_PATTERN_RULES = DISCOURAGED_PATTERNS.map((p) => ({
  re: new RegExp(p.reParts.join('')),
  label: p.label,
  good: p.good,
}));

/**
 * S20：禁用不规范措辞与本机绝对路径。
 *
 * 规则集中在 `DISCOURAGED_WORDINGS`（固定词条，前缀 + 后缀）与
 * `DISCOURAGED_PATTERNS`（模式条目，如本机家目录绝对路径，见上）。扫描本提交新增
 * 文本：提交信息、Changelog 新增行，以及改动文件的新增行（跳过 CHANGELOG.md，该
 * 文件已由 Changelog 一路覆盖）。
 * 与 S16–S19 相同按自描述门禁生效，只检查自己的树里已含本规则的提交，不追溯；
 * 改动实现时不要改名 checkS20DiscouragedTerms，否则本项会整体失效。
 */
function hasS20Rule(sha: string): boolean {
  const src = readFileAt(sha, '.claude/skills/check-commits/check-commits.ts');
  return src !== null && src.includes('function checkS20DiscouragedTerms');
}

function checkS20DiscouragedTerms(
  c: CommitInfo,
  codeAddedLines: Map<string, { file: string; line: string }[]>,
): void {
  if (!hasS20Rule(c.sha)) return;
  const seen = new Set<string>();
  const scanLine = (line: string, where: string): void => {
    for (const { bad, good } of DISCOURAGED_WORDING_RULES) {
      if (!line.includes(bad)) continue;
      const key = `${where} ${line} ${bad}`;
      if (seen.has(key)) continue;
      seen.add(key);
      report(
        'S20',
        MODE.ERROR,
        c.short,
        `使用了不规范措辞「${bad}」`,
        `应写作「${good}」；${where}：${line.trim().slice(0, 100)}`,
      );
    }
    for (const { re, label, good } of DISCOURAGED_PATTERN_RULES) {
      if (!re.test(line)) continue;
      const key = `${where} ${line} ${label}`;
      if (seen.has(key)) continue;
      seen.add(key);
      report(
        'S20',
        MODE.ERROR,
        c.short,
        `使用了${label}`,
        `应改为${good}；${where}：${line.trim().slice(0, 100)}`,
      );
    }
  };
  const scanText = (text: string, where: string): void => {
    text.split('\n').forEach((line, i) => scanLine(line, `${where}第 ${i + 1} 行`));
  };
  scanText(c.body, '提交信息');
  scanText(c.clAdded.join('\n'), 'Changelog ');
  for (const { file, line } of codeAddedLines.get(c.sha) ?? []) {
    if (file === 'CHANGELOG.md') continue;
    scanLine(line, file);
  }
}

// ────────────────────────────────────────────────────────────
// 实测：worktree 隔离跑测试 / 类型检查
// ────────────────────────────────────────────────────────────

interface Measurement {
  counts: Partial<Record<Pkg, number>>;
  testsOk: boolean;
  testsNote: string;
  typecheckOk: boolean | null; // null = 该提交没有 typecheck 脚本
  typecheckNote: string;
  /** 非快照目录下的未使用声明（`file:symbol`，已排序去重）；null = 未实测 */
  unused: string[] | null;
}

const WT_ROOT = path.join(ROOT, '.git', 'cc-check-wt');
const CACHE_ROOT = path.join(ROOT, '.git', 'cc-check-cache');

/** 主仓库的 tsc（worktree 垫片里的 .bin 也指向它，直接调省一层 npx） */
const TS_BIN = path.join(ROOT, 'node_modules', '.bin', 'tsc');

/** 逐提交跑 `--noUnusedLocals` 时覆盖的配置（提交里存在才跑） */
const TS_CONFIGS = [
  'tsconfig.skills.json',
  ...PKGS.flatMap((p) => [`packages/${p}/tsconfig.json`, `packages/${p}/tsconfig.scripts.json`]),
];

/** `tsc --noUnusedLocals` 的报错行：TS6133 未读的值、TS6196 未用的类型声明 */
const UNUSED_DECL_RE = /^(.+?)\((\d+),(\d+)\): error TS(?:6133|6196): '(.+?)' is declared/gm;

/** 冻结快照目录（`ai-0802/` 等），按路径段匹配，兼容相对/绝对两种报错路径 */
const SNAPSHOT_ANYWHERE_RE = /(?:^|\/)(ai-\d{4})\//;

/**
 * 改实测口径（解析方式、要跑的命令等）时必须 +1，否则旧缓存会被当成有效结果复用。
 * v1 → v2：解析测试数前先去掉 ANSI 转义序列。
 * v2 → v3：垫片补上 `packages/<pkg>/node_modules`（漏掉它会让 client 的 playwright-core
 *           解析不到，把干净的提交误判成 typecheck 失败）。
 * v3 → v4：新增 `unused`（T7 的未使用声明实测），旧缓存没有该字段。
 * v4 → v5：`PKGS` 增加第五个测试包 `ai`，旧缓存的 counts 里没有它。
 */
const CACHE_VERSION = 5;

function cacheFile(sha: string, runTests: boolean, runTypecheck: boolean): string {
  return path.join(
    CACHE_ROOT,
    `v${CACHE_VERSION}-${sha}.${runTests ? 't' : 'n'}${runTypecheck ? 'y' : 'n'}.json`,
  );
}

function loadCache(sha: string, runTests: boolean, runTypecheck: boolean): Measurement | null {
  try {
    return JSON.parse(fs.readFileSync(cacheFile(sha, runTests, runTypecheck), 'utf8')) as Measurement;
  } catch {
    return null;
  }
}

function saveCache(sha: string, runTests: boolean, runTypecheck: boolean, m: Measurement): void {
  fs.mkdirSync(CACHE_ROOT, { recursive: true });
  fs.writeFileSync(cacheFile(sha, runTests, runTypecheck), JSON.stringify(m, null, 2));
}

/** 这两类目录是构建/依赖缓存，软链过去会让历史提交复用主仓库的缓存 */
const SHIM_SKIP = new Set(['.vite', '.cache']);

/**
 * 把一个主仓库的 node_modules 目录镜像成 worktree 里的真实目录 + 符号链接。
 *
 * 主仓库里 `node_modules/@poker/engine -> ../../packages/engine` 是**相对**链接——直接
 * 软链整个 node_modules 会让 worktree 跑到主仓库的包（也就是当前代码而不是历史代码）。
 * 所以除 @poker 外全部用绝对链接指回主仓库，@poker/* 用相对链接解析到 worktree 自己。
 *
 * @poker 作用域的名字不能只取主仓库现有的那批：包被改名后（如 `ai-baselines` →
 * `ai`），历史 worktree 仍依赖旧名字，而主仓库已没有对应条目，照搬会缺链接、把本来
 * 干净的提交误判为失败。因此再按 worktree 各包 `package.json` 的 `name` 补齐。
 */
function linkModules(mainDir: string, wtDir: string, wt: string): void {
  if (fs.existsSync(wtDir)) fs.rmSync(wtDir, { recursive: true, force: true });
  fs.mkdirSync(wtDir, { recursive: true });

  for (const entry of fs.readdirSync(mainDir)) {
    if (SHIM_SKIP.has(entry)) continue;
    const target = path.join(wtDir, entry);
    if (entry !== '@poker') {
      fs.symlinkSync(path.join(mainDir, entry), target);
      continue;
    }
    // @poker 作用域：指向 worktree 自己的包。相对路径按本层深度算，根和 packages/*/ 深度不同
    const scopeDir = target;
    fs.mkdirSync(scopeDir);
    const relPackages = path.relative(scopeDir, path.join(wt, 'packages'));
    const names = new Set(fs.readdirSync(path.join(mainDir, entry)));
    for (const name of worktreeScopedPackageNames(wt)) names.add(name);
    for (const name of names) {
      // 老提交里可能还没有这个包（如 arena 是后加的），链过去会是悬空链接
      if (!fs.existsSync(path.join(wt, 'packages', name))) continue;
      fs.symlinkSync(path.join(relPackages, name), path.join(scopeDir, name));
    }
  }
}

/** worktree 各包 package.json 里声明的 `@poker` 包名（去掉作用域前缀）。 */
function worktreeScopedPackageNames(wt: string): string[] {
  const pkgsDir = path.join(wt, 'packages');
  if (!fs.existsSync(pkgsDir)) return [];
  const names: string[] = [];
  for (const dir of fs.readdirSync(pkgsDir)) {
    const pkgJson = path.join(pkgsDir, dir, 'package.json');
    if (!fs.existsSync(pkgJson)) continue;
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgJson, 'utf8')) as { name?: unknown };
      const name = typeof pkg.name === 'string' ? pkg.name : '';
      if (name.startsWith('@poker/')) names.push(name.slice('@poker/'.length));
    } catch {
      // 损坏的 package.json 与垫片无关，忽略
    }
  }
  return names;
}

/**
 * 建 worktree 的 node_modules 垫片，返回所有被创建的真实目录（清理时要先删它们）。
 *
 * 光镜像**根** node_modules 不够：主仓库里有些依赖没被提升到根，而是装在
 * `packages/<pkg>/node_modules/`（例如 client 的 `playwright-core`）。漏掉它会让
 * `tsc -p tsconfig.scripts.json` 报 TS2307「找不到模块」，把本来干净的提交误判成类型检查失败。
 */
function buildShim(wt: string, mainRoot: string): string[] {
  const dirs: string[] = [];
  const rootNm = path.join(wt, 'node_modules');
  linkModules(path.join(mainRoot, 'node_modules'), rootNm, wt);
  dirs.push(rootNm);

  const pkgsDir = path.join(wt, 'packages');
  if (fs.existsSync(pkgsDir)) {
    for (const pkg of fs.readdirSync(pkgsDir)) {
      const mainPkgNm = path.join(mainRoot, 'packages', pkg, 'node_modules');
      if (!fs.existsSync(mainPkgNm)) continue;
      const wtPkgNm = path.join(pkgsDir, pkg, 'node_modules');
      linkModules(mainPkgNm, wtPkgNm, wt);
      dirs.push(wtPkgNm);
    }
  }
  return dirs;
}

/**
 * 清理前逐个断言垫片目录安全（CLAUDE.md：误删软链路径会毁掉主仓库）。
 *
 * 两道关卡：(1) 每个垫片目录本身必须是真实目录而非符号链接——否则 `rm -rf` 会顺着
 * 链接删到主仓库里去；(2) @poker/* 必须解析在 worktree 内部。
 */
function assertShimSafe(wt: string, moduleDirs: string[]): void {
  const realWt = fs.realpathSync(wt);
  for (const dir of moduleDirs) {
    if (!fs.existsSync(dir)) continue;
    if (!dir.startsWith(realWt + path.sep)) {
      throw new Error(`安全检查失败：垫片目录 ${dir} 不在 worktree 内，拒绝删除`);
    }
    const st = fs.lstatSync(dir);
    if (st.isSymbolicLink() || !st.isDirectory()) {
      throw new Error(`安全检查失败：${dir} 不是真实目录，拒绝递归删除`);
    }
    const scope = path.join(dir, '@poker');
    if (!fs.existsSync(scope)) continue;
    if (fs.lstatSync(scope).isSymbolicLink()) {
      throw new Error(`安全检查失败：${scope} 不应是符号链接`);
    }
    for (const entry of fs.readdirSync(scope)) {
      const link = path.join(scope, entry);
      if (!fs.lstatSync(link).isSymbolicLink()) {
        throw new Error(`安全检查失败：${link} 不是符号链接，拒绝删除`);
      }
      // 词法解析链接目标即可：realpathSync 要求目标存在，而老提交里包可能还不存在
      const target = path.resolve(scope, fs.readlinkSync(link));
      if (target !== realWt && !target.startsWith(realWt + path.sep)) {
        throw new Error(`安全检查失败：${link} 指向 worktree 之外（${target}），拒绝删除`);
      }
    }
  }
}

function cleanupWorktree(wt: string, moduleDirs: string[]): void {
  if (!wt.startsWith(WT_ROOT + path.sep)) throw new Error(`拒绝清理 worktree 之外的路径：${wt}`);
  try {
    // 先断言、再删除：断言确保每个垫片目录是真实目录（不是指向主仓库的链接），
    // 否则 `rm -rf` 会顺着链接把主仓库的 node_modules 删掉
    assertShimSafe(wt, moduleDirs);
    for (const dir of moduleDirs) {
      if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
    }
  } finally {
    git(['worktree', 'remove', '--force', wt], { allowFail: true });
    git(['worktree', 'prune'], { allowFail: true });
  }
}

interface RunResult {
  ok: boolean;
  code: number | null;
  out: string;
}

function run(cmd: string, args: string[], cwd: string): Promise<RunResult> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd, env: { ...process.env, FORCE_COLOR: '0', CI: 'true' } });
    let out = '';
    child.stdout.on('data', (d: Buffer) => (out += d.toString()));
    child.stderr.on('data', (d: Buffer) => (out += d.toString()));
    child.on('error', (e) => resolve({ ok: false, code: null, out: String(e) }));
    child.on('close', (code) => resolve({ ok: code === 0, code, out }));
  });
}

function tail(s: string, n = 2500): string {
  const t = s.trim();
  return t.length <= n ? t : '…' + t.slice(-n);
}

/**
 * 跑一遍 `tsc --noEmit --noUnusedLocals`（各包 src + scripts + skills），收齐未使用声明，
 * 返回 `file:symbol` 的排序去重列表。T7 拿它与上一个非纯文档提交比对。
 *
 * **冻结快照 `packages/{engine,ai}/src/ai-XXXX/` 排除在外**：它们是 `git archive` 产物，自带
 * 历史、本就含大量未使用声明，且 S14 规定只读——不排除的话每个提交都会刷屏。
 */
async function measureUnused(wt: string): Promise<string[]> {
  const found = new Set<string>();
  for (const cfg of TS_CONFIGS) {
    if (!fs.existsSync(path.join(wt, cfg))) continue;
    const r = await run(TS_BIN, ['--noEmit', '--noUnusedLocals', '-p', cfg], wt);
    for (const m of stripAnsi(r.out).matchAll(UNUSED_DECL_RE)) {
      if (SNAPSHOT_ANYWHERE_RE.test(m[1])) continue;
      found.add(`${m[1]}:${m[4]}`);
    }
  }
  return [...found].sort();
}

async function measure(
  sha: string,
  opts: Options,
  verbose: (msg: string) => void,
): Promise<Measurement> {
  const cached = loadCache(sha, opts.runTests, opts.runTypecheck);
  if (cached) {
    verbose(`${sha.slice(0, 7)} 命中缓存`);
    return cached;
  }

  const wt = path.join(WT_ROOT, sha);
  git(['worktree', 'remove', '--force', wt], { allowFail: true });
  fs.rmSync(wt, { recursive: true, force: true });
  fs.mkdirSync(WT_ROOT, { recursive: true });
  git(['worktree', 'add', '--detach', wt, sha]);

  const result: Measurement = {
    counts: {},
    testsOk: true,
    testsNote: '',
    typecheckOk: null,
    typecheckNote: '',
    unused: null,
  };

  let moduleDirs: string[] = [];
  try {
    moduleDirs = buildShim(wt, ROOT);

    if (opts.runTests) {
      const notes: string[] = [];
      for (const pkg of PKGS) {
        const pkgJson = jsonAt<{ scripts?: Record<string, string> }>(sha, `packages/${pkg}/package.json`);
        if (pkgJson === null) {
          notes.push(`${pkg}: 该提交尚无此包`);
          continue;
        }
        if (!pkgJson.scripts?.test) {
          notes.push(`${pkg}: 无 test 脚本`);
          continue;
        }
        const r = await run('npm', ['run', 'test', '-w', `packages/${pkg}`], wt);
        const out = stripAnsi(r.out);
        const passed = TESTS_PASSED_RE.exec(out);
        const failed = TESTS_FAILED_RE.exec(out);
        if (passed) result.counts[pkg] = Number(passed[1]);
        const green = r.ok && failed === null && passed !== null;
        if (!green) {
          result.testsOk = false;
          notes.push(`${pkg}: ${failed ? `${failed[1]} 项失败` : `退出码 ${r.code}`}\n${tail(out)}`);
        }
        verbose(`${sha.slice(0, 7)} ${pkg} ${passed ? passed[1] : '?'} 项 ${green ? '✓' : '✗'}`);
      }
      result.testsNote = notes.join('\n');
    }

    if (opts.runTypecheck) {
      const rootPkg = jsonAt<{ scripts?: Record<string, string> }>(sha, 'package.json');
      if (!rootPkg?.scripts?.typecheck) {
        result.typecheckNote = '该提交的根 package.json 尚无 typecheck 脚本，跳过';
      } else {
        const r = await run('npm', ['run', 'typecheck'], wt);
        result.typecheckOk = r.ok;
        result.typecheckNote = r.ok ? '' : tail(stripAnsi(r.out));
      }
      // T7 的实测：与 T2 同一前提（两者都要跑 tsc，`--no-typecheck` 一并跳过）
      result.unused = await measureUnused(wt);
      verbose(`${sha.slice(0, 7)} 未使用声明 ${result.unused.length} 处`);
    }
  } finally {
    if (opts.keep) {
      verbose(`保留 worktree：${wt}`);
    } else {
      cleanupWorktree(wt, moduleDirs);
    }
  }

  saveCache(sha, opts.runTests, opts.runTypecheck, result);
  return result;
}

async function measureAll(
  shas: string[],
  opts: Options,
  verbose: (msg: string) => void,
): Promise<Map<string, Measurement>> {
  const out = new Map<string, Measurement>();
  const queue = [...shas];
  let done = 0;
  const total = queue.length;

  const worker = async (): Promise<void> => {
    for (;;) {
      const sha = queue.shift();
      if (sha === undefined) return;
      const m = await measure(sha, opts, verbose);
      out.set(sha, m);
      done++;
      process.stderr.write(`\r实测进度 ${done}/${total}  `);
    }
  };
  await Promise.all(Array.from({ length: Math.min(opts.jobs, total) }, worker));
  process.stderr.write('\n');
  return out;
}

// ────────────────────────────────────────────────────────────
// T3–T6：解析提交信息 / Changelog 里的测试断言
// ────────────────────────────────────────────────────────────

interface TestDelta {
  /** 各动词的项数，如 {新增: 34, 重写: 9, 修改: 2} */
  verbs: Record<string, number>;
  /** 期望的净增量 = Σ新增 − Σ删除 − Σ移除（改/重写是计数中性的） */
  netDelta: number;
  /** 期望的逐包增量；null = 无法唯一反推，只能校验总数 */
  perPkg: Partial<Record<Pkg, number>> | null;
  /**
   * 「修改/重写」子句括号里出现的子包（T8 用来核对被修改的测试是否已声明）；
   * 空集 = 没有任何修改/重写声明；null = 有这类子句但括号无法归属到子包。
   */
  modifiedPkgs: Set<Pkg> | null;
}

const VERBS = ['新增', '修改', '删除', '重写', '移除'];
const CHANGING_VERBS = ['新增', '删除', '移除'];

/**
 * 解析括号里的逐包分解。
 *   `engine 2 + ai 2` → {engine:2, ai:2}
 *   `engine`          → 裸包名，表示该子句的全部项数都归这个包（返 sum=null 由调用方补）
 *   其它（如按文件名细分的 `x.test.ts：新增 10 项；…`）→ null
 */
function parseBreakdown(inner: string): { per: Partial<Record<Pkg, number>>; sum: number; bare: Pkg | null } | null {
  const trimmed = inner.trim();
  if (/^(engine|ai|arena|cli|client)$/.test(trimmed)) {
    return { per: {}, sum: -1, bare: trimmed as Pkg };
  }
  const per: Partial<Record<Pkg, number>> = {};
  const parts = trimmed.split(/[+＋]/);
  for (const part of parts) {
    const pm = part.trim().match(/^(engine|ai|arena|cli|client)\s*(\d+)\s*项?$/);
    if (!pm) return null;
    per[pm[1] as Pkg] = (per[pm[1] as Pkg] ?? 0) + Number(pm[2]);
  }
  const sum = Object.values(per).reduce((a, b) => a + b, 0);
  return { per, sum, bare: null };
}

function parseTestDelta(text: string): TestDelta | null {
  // 先把所有 （…） 组抹成等长空白再抓子句：括号里常是按文件的细分
  // （`新增 29 项测试（x.test.ts：新增 10 项；…）`），不抹掉会把细分数再算一遍。
  // 用等长替换是为了保持子句的字符下标，后续才能把分解括号对回它前面的子句。
  let masked = text;
  const groups: { start: number; per: Partial<Record<Pkg, number>>; sum: number; bare: Pkg | null }[] = [];
  for (const m of text.matchAll(/（([^（）]*)）/g)) {
    const start = m.index ?? 0;
    masked = masked.slice(0, start) + ' '.repeat(m[0].length) + masked.slice(start + m[0].length);
    const parsed = parseBreakdown(m[1]);
    if (parsed) groups.push({ start, ...parsed });
  }

  interface Clause {
    verb: string;
    count: number;
    pos: number;
    per: Partial<Record<Pkg, number>> | null;
    /** 该子句括号里出现过的子包（只用于 T8 的覆盖核对，不参与项数归属） */
    pkgs: Set<Pkg> | null;
    claimed: boolean;
  }
  const clauses: Clause[] = [];
  const clauseRe = new RegExp(`(${VERBS.join('|')})\\s*(\\d+)\\s*项`, 'g');
  for (const m of masked.matchAll(clauseRe)) {
    clauses.push({
      verb: m[1], count: Number(m[2]), pos: m.index ?? 0, per: null, pkgs: null, claimed: false,
    });
  }

  if (clauses.length === 0) {
    return /无新增测试/.test(text)
      ? { verbs: {}, netDelta: 0, perPkg: {}, modifiedPkgs: new Set() }
      : null;
  }

  // 行末的单子包括号覆盖全部子句：`新增 2 项测试、修改 2 项测试（engine）。`
  // 括号里只有一个裸包名、且位于所有子句之后时，每个子句的项数都归这个包。
  // 单子句时这与下面的「归给前面最近的子句」等价，不走这个分支。
  const sole = groups.length === 1 ? groups[0] : null;
  const ambiguous = new Set<Clause>();
  if (
    sole !== null && sole.bare !== null && clauses.length > 1 &&
    clauses.every((cl) => cl.pos < sole.start)
  ) {
    const pkg = sole.bare;
    for (const cl of clauses) {
      cl.claimed = true;
      cl.per = { [pkg]: cl.count };
      cl.pkgs = new Set([pkg]);
    }
  } else {
    // 其余情况：每个分解括号归给紧邻在它前面的、尚未被认领的子句；该项数对不上括号合计时，
    // 说明这个括号横跨了多个子句（如「新增 34 项、重写 9 项、修改 2 项测试（engine 43 + …）」），
    // 此时无法拆出逐包增量。
    for (const g of groups) {
      let target: Clause | null = null;
      for (let i = clauses.length - 1; i >= 0; i--) {
        const cl = clauses[i];
        if (cl.pos < g.start && !cl.claimed) {
          target = cl;
          break;
        }
      }
      if (!target) continue;
      target.claimed = true;
      if (g.bare) {
        target.per = { [g.bare]: target.count };
        target.pkgs = new Set([g.bare]);
      } else {
        target.pkgs = new Set(Object.keys(g.per) as Pkg[]);
        if (g.sum === target.count) {
          target.per = g.per;
        } else {
          ambiguous.add(target);
        }
      }
    }
  }

  const verbs: Record<string, number> = {};
  for (const cl of clauses) verbs[cl.verb] = (verbs[cl.verb] ?? 0) + cl.count;

  let netDelta = 0;
  for (const v of CHANGING_VERBS) netDelta += v === '新增' ? verbs[v] ?? 0 : -(verbs[v] ?? 0);

  // 逐包只有在每个「计数会变的」子句都拿到了自己的分解时才能反推
  const changing = clauses.filter((cl) => CHANGING_VERBS.includes(cl.verb));
  let perPkg: Partial<Record<Pkg, number>> | null = {};
  for (const cl of changing) {
    if (cl.per === null || ambiguous.has(cl)) {
      perPkg = null;
      break;
    }
    const sign = cl.verb === '新增' ? 1 : -1;
    for (const [p, n] of Object.entries(cl.per)) {
      perPkg[p as Pkg] = (perPkg[p as Pkg] ?? 0) + sign * n;
    }
  }

  // T8 的覆盖核对：修改/重写子句里出现过哪些子包（不要求括号能对上项数——
  // 「新增 34 项、重写 9 项、修改 2 项测试（engine 43 + …）」这种横跨写法也认得）
  let modifiedPkgs: Set<Pkg> | null = new Set<Pkg>();
  for (const cl of clauses) {
    if (cl.verb !== '修改' && cl.verb !== '重写') continue;
    if (cl.pkgs === null) {
      modifiedPkgs = null;
      break;
    }
    for (const p of cl.pkgs) modifiedPkgs.add(p);
  }

  return { verbs, netDelta, perPkg, modifiedPkgs };
}

// ────────────────────────────────────────────────────────────
// T8：被修改的测试必须被声明
// ────────────────────────────────────────────────────────────

const TEST_FILE_RE = /^packages\/(engine|ai|arena|cli|client)\/(?:.+\/)?[^/]+\.(?:test|spec)\.tsx?$/;
const TEST_DECL_RE = /^\s*(?:it|test)(?:\.(?:each|skip|only|todo|concurrent|fails))?\s*\(/;
const EXPECT_CALL_RE = /(^|[^.\w])expect\s*\(/;

interface TestEdits {
  addedTests: number;
  removedTests: number;
  addedExpects: number;
  removedExpects: number;
}

/** 单个测试文件在本提交里的增删行统计（只用来区分「改既有断言」与「增删用例」）。 */
function testEditsOf(sha: string, file: string): TestEdits {
  const diff = git(['show', '--format=', '--unified=0', sha, '--', file]);
  const out: TestEdits = { addedTests: 0, removedTests: 0, addedExpects: 0, removedExpects: 0 };
  for (const line of diff.split('\n')) {
    if (line.startsWith('---') || line.startsWith('+++')) continue;
    if (line.startsWith('-')) {
      const body = line.slice(1);
      if (TEST_DECL_RE.test(body)) out.removedTests += 1;
      else if (EXPECT_CALL_RE.test(body)) out.removedExpects += 1;
    } else if (line.startsWith('+')) {
      const body = line.slice(1);
      if (TEST_DECL_RE.test(body)) out.addedTests += 1;
      else if (EXPECT_CALL_RE.test(body)) out.addedExpects += 1;
    }
  }
  return out;
}

/**
 * 本提交「修改既有用例」的子包 → 文件列表。
 *
 * 判据：文件里没有增删 `it(`/`test(` 声明，却增删了 `expect(` 行——即既有用例的断言
 * 被改（典型：策略指纹跟着策略走）。整块搬移/新增用例会同时有声明增删，归 T3 的计数
 * 口径；只加断言（`+` 行、无用例声明变化）也算修改。
 */
function modifiedTestPkgs(c: CommitInfo): Map<Pkg, string[]> {
  const out = new Map<Pkg, string[]>();
  for (const ch of c.changes) {
    if (ch.status !== 'M') continue;
    const m = ch.file.match(TEST_FILE_RE);
    if (!m) continue;
    const e = testEditsOf(c.sha, ch.file);
    const modified = e.removedTests === 0
      && (e.removedExpects > 0 || (e.addedTests === 0 && e.addedExpects > 0));
    if (!modified) continue;
    const pkg = m[1] as Pkg;
    out.set(pkg, [...(out.get(pkg) ?? []), ch.file]);
  }
  return out;
}

/**
 * T8 的生效基线：该提交自己的树里已经含有 T8 规则。
 *
 * 规则只对「T8 已存在之后」的提交生效，不追溯旧账——与 S11 只扫新增行、T7 只判增量
 * 同一个取向。判据是**自描述**的（检查该提交树里检查器是否有 `checkT8ModifiedTests`），
 * 不写固定哈希：哈希会随历史改写失效，而且 T8 引入提交本身就是纯文档提交，不需要
 * 被它自己检查。
 */
function hasT8Rule(sha: string): boolean {
  const src = readFileAt(sha, '.claude/skills/check-commits/check-commits.ts');
  return src !== null && src.includes('function checkT8ModifiedTests');
}

/**
 * 从 Changelog 小节的测试数行提取按文件明细。
 * 现代格式（每个测试数行都是 `**…**（file.test.ts：…）`）返回带「修改/重写」计数的
 * 文件基名集合；任一测试数行不是现代格式时返回 null，调用方退回旧版按子包括号的
 * 核对（不追溯旧格式提交）。
 */
function changelogModifiedDetailFiles(sections: readonly { text: string }[]): {
  testLines: number;
  files: Set<string> | null;
} {
  let testLines = 0;
  const files = new Set<string>();
  let modern = true;
  for (const sec of sections) {
    for (const raw of sec.text.split('\n')) {
      const line = raw.trim();
      if (!/^\*\*[^*]*项测试[^*]*\*\*/.test(line)) continue;
      testLines += 1;
      const headerM = line.match(/^\*\*([^*]+)\*\*/);
      if (headerM === null) { modern = false; continue; }
      const detailM = line.slice(headerM[0].length).match(/^（([^（）]*)）/);
      if (detailM === null) { modern = false; continue; }
      const { details, error } = parseFileDetails(detailM[1]);
      if (error !== null) { modern = false; continue; }
      for (const d of details) {
        if ((d.counts.get('修改') ?? 0) + (d.counts.get('重写') ?? 0) > 0) files.add(d.file);
      }
    }
  }
  return { testLines, files: modern && testLines > 0 ? files : null };
}

/**
 * T8：被修改的测试必须被声明。
 *
 * 提交规范要求测试数行写「新增/修改/删除」——但 T3 只核对新增/删除的净增量（修改是
 * 计数中性的），于是「只改了既有断言的测试」可以完全不提。实测：10-18 的领出阶梯
 * 重写同时改了 arena/client 的三个种子断言，提交信息只写「新增 91 项（engine）、
 * 删除 5 项（engine）」，check-commits 全绿。
 *
 * 项数无法从 diff 反推（一处断言改动算一项还是多「项」，规范没有定义），所以本项只
 * 核对声明是否覆盖被修改的测试：提交信息没有文件名，其「修改/重写」子句的括号须
 * 覆盖被修改测试所属的子包；Changelog 有按文件明细，按文件基名核对——每个被修改的
 * 测试文件须在明细里带「修改/重写」计数（旧格式无明细时退回按子包括号核对）。
 * N 由作者按实际条目数填写。
 *
 * 生效范围见 hasT8Rule：T8 之前的提交不检查。
 */
function checkT8ModifiedTests(c: CommitInfo): void {
  if (c.isDoc || !hasT8Rule(c.sha)) return;
  const modified = modifiedTestPkgs(c);
  if (modified.size === 0) return;
  const pkgs = [...modified.keys()];
  const detail = pkgs.map((p) => `${p}: ${modified.get(p)!.join('、')}`).join('\n');

  const reportMissing = (source: string, delta: TestDelta | null): void => {
    if (delta === null) {
      report('T8', MODE.ERROR, c.short, `修改了测试但${source}没有可解析的测试数行`, detail);
      return;
    }
    if (delta.modifiedPkgs === null) {
      report(
        'T8',
        MODE.INFO,
        c.short,
        `${source}的「修改/重写」声明没有逐包归属，无法核对被修改的测试是否已声明`,
        detail,
      );
      return;
    }
    const missing = pkgs.filter((p) => !delta.modifiedPkgs!.has(p));
    if (missing.length > 0) {
      report(
        'T8',
        MODE.ERROR,
        c.short,
        `${source}缺少覆盖被修改测试的「修改/重写 N 项测试」声明`,
        `未声明：${missing.join('、')}\n${detail}`,
      );
    }
  };

  reportMissing('提交信息', parseTestDelta(c.body));

  if (c.addedSections.length === 0) return;
  const clAt = readFileAt(c.sha, 'CHANGELOG.md');
  if (clAt === null) return;
  const own = parseChangelogSections(clAt)
    .filter((s) => c.addedSections.some((a) => a.time === s.time));
  if (own.length === 0) return;

  const info = changelogModifiedDetailFiles(own);
  if (info.testLines === 0) {
    report('T8', MODE.ERROR, c.short, '修改了测试但Changelog没有可解析的测试数行', detail);
    return;
  }
  if (info.files === null) {
    reportMissing('Changelog', parseTestDelta(own.map((s) => s.text).join('\n')));
    return;
  }
  const missingFiles: string[] = [];
  for (const files of modified.values()) {
    for (const f of files) {
      const base = f.split('/').pop() ?? f;
      if (!info.files.has(base)) missingFiles.push(f);
    }
  }
  if (missingFiles.length > 0) {
    report(
      'T8',
      MODE.ERROR,
      c.short,
      'Changelog 的测试明细缺少被修改测试的「修改/重写」声明',
      `未列出：${missingFiles.join('、')}\n${detail}`,
    );
  }
}

// ────────────────────────────────────────────────────────────
// T9/T10：测试数行的格式
// ────────────────────────────────────────────────────────────

/** 测试增量行里的一个子句：`新增 7 项测试（engine）` */
interface TestLineClause {
  verb: string;
  count: number;
  /** 括号里的子包列表；null = 该子句没写括号 */
  pkgs: { name: Pkg; count: number | null }[] | null;
}

const VERB_ITEM_RE = /^(新增|删除|修改|重写|移除)\s*(\d+)\s*项测试/;

/** 解析 `engine 5 + ai 1` 这类子包括号；不是合法子包列表时返回 null */
function parsePkgList(inner: string): { name: Pkg; count: number | null }[] | null {
  const parts = inner.split(/[+＋、，,]/).map((p) => p.trim()).filter((p) => p.length > 0);
  if (parts.length === 0) return null;
  const out: { name: Pkg; count: number | null }[] = [];
  for (const part of parts) {
    const m = part.match(/^(engine|ai|arena|cli|client)(?:\s*(\d+)\s*项?)?$/);
    if (!m) return null;
    out.push({ name: m[1] as Pkg, count: m[2] === undefined ? null : Number(m[2]) });
  }
  return out;
}

/** 单个子句的括号校验：单子包不带数量，多子包每个都带数量。 */
function clauseParenError(cl: TestLineClause): string | null {
  if (cl.pkgs === null) return null;
  if (cl.pkgs.length === 1 && cl.pkgs[0].count !== null) {
    return `「${cl.verb} ${cl.count} 项测试」的括号里只有一个子包，不写数量（写成「（${cl.pkgs[0].name}）」）`;
  }
  if (cl.pkgs.length >= 2 && cl.pkgs.some((p) => p.count === null)) {
    return `「${cl.verb} ${cl.count} 项测试」的括号里列了多个子包，每个子包都要带数量（如「engine 5 + arena 1」）`;
  }
  return null;
}

/**
 * 提交信息的测试增量行（合法返回 null）：
 *   `新增 14 项测试（engine）、删除 40 项测试（engine）、修改 6 项测试（engine 5 + arena 1）。`
 *   `新增 2 项测试、修改 2 项测试（engine）。`（行末单括号：全部子句都归这一个子包）
 *   `无新增测试。`
 *
 * 约束：必须以全角句号「。」结尾；不写总量。括号有两种合法形态——
 *   ① 行末只有一个子包（不写数量），表示**所有**子句的增量都归这个子包；
 *   ② 每个子句后各写一个括号，括号内列 ≥2 个子包时每个都要带数量，
 *      只有一个子包时不写数量。
 * 单子句时两种形态重合，单个括号内仍可写多子包分解（如 `（engine 2 + arena 2）`）；
 * 多子句共用一个括号时则不能拆包——否则无法判断各动词分别属于哪些子包。
 */
function messageTestLineError(line: string): string | null {
  if (!line.endsWith('。')) return '测试数行须以全角句号「。」结尾';
  if (/^无新增测试。$/.test(line)) return null;
  if (/项通过|合计|总数|总量/.test(line)) return '提交信息不写测试总数（总量只写在 Changelog）';
  const text = line.slice(0, -1);
  const clauses: TestLineClause[] = [];
  let rest = text;
  while (rest.length > 0) {
    const m = rest.match(VERB_ITEM_RE);
    if (!m) return `无法解析「${rest}」：每个子句须形如「新增 3 项测试」`;
    const verb = m[1];
    const count = Number(m[2]);
    rest = rest.slice(m[0].length);
    let pkgs: TestLineClause['pkgs'] = null;
    if (rest.startsWith('（')) {
      const pm = rest.match(/^（([^（）]*)）/);
      if (!pm) return '测试数行的括号里不能再嵌套括号';
      pkgs = parsePkgList(pm[1]);
      if (pkgs === null) {
        return `括号内应为子包名（engine/ai/arena/cli/client），或用「+」连接的多子包：「${pm[1]}」`;
      }
      rest = rest.slice(pm[0].length);
    }
    clauses.push({ verb, count, pkgs });
    if (rest.length === 0) break;
    const sep = rest.match(/^[、，,]\s*/);
    if (!sep) return `子句之间只能用「、」「，」或「,」分隔：「${rest}」`;
    rest = rest.slice(sep[0].length);
    if (rest.length === 0) return '测试数行末尾多了一个分隔符';
  }
  if (clauses.length === 0) return '缺少测试增量子句';
  const withParen = clauses.filter((cl) => cl.pkgs !== null);
  if (withParen.length === 0) {
    return '至少一个子句要用括号注明涉及的子包（如「（engine）」）';
  }
  // 单子句：括号只能属于它，按常规逐子句规则校验（允许 `（engine 2 + arena 2）`）。
  if (clauses.length === 1) return clauseParenError(clauses[0]);
  // 多子句共用一个括号：该括号必须写在行末、只含一个子包、不写数量，
  // 语义是「所有子句的增量都归这个子包」。
  if (withParen.length === 1) {
    const only = withParen[0];
    const pkgs = only.pkgs;
    if (pkgs === null) return null;
    if (only !== clauses[clauses.length - 1]) {
      return '多个子句共用一个括号时，括号须写在行末（否则无法区分它属于哪一项）';
    }
    if (pkgs.length > 1) {
      return '多个子句共用一个括号时，括号内只能有一个子包——要逐包归属请在每个子句后分别写括号';
    }
    if (pkgs[0].count !== null) {
      return `多个子句共用一个括号时不写数量（写成「（${pkgs[0].name}）」）`;
    }
    return null;
  }
  // 有括号时每个子句都必须带一个（不允许部分子句带、部分不带）。
  if (withParen.length !== clauses.length) {
    return '有多个括号时每个子句后都要写括号（或只在行末写一个覆盖全部子句的单子包括号）';
  }
  for (const cl of clauses) {
    const err = clauseParenError(cl);
    if (err !== null) return err;
  }
  return null;
}

/** Changelog 测试数行里的文件明细 */
interface FileDetail {
  file: string;
  counts: Map<string, number>;
}

/** 解析 `file.test.ts：新增 2 项；other.test.ts：修改 1 项——…` */
function parseFileDetails(inner: string): { details: FileDetail[]; error: string | null } {
  const details: FileDetail[] = [];
  for (const raw of inner.split('；')) {
    const seg = raw.trim();
    if (seg.length === 0) continue;
    const m = seg.match(/^([^：；\s]+\.(?:test|spec)\.tsx?)\s*：(.+)$/);
    if (!m) {
      return { details, error: `明细须按文件写「file.test.ts：新增 1 项」，无法解析「${seg}」` };
    }
    const counts = new Map<string, number>();
    for (const cm of m[2].matchAll(/(新增|删除|修改|重写|移除)\s*(\d+)\s*项/g)) {
      counts.set(cm[1], (counts.get(cm[1]) ?? 0) + Number(cm[2]));
    }
    if (counts.size === 0) {
      return { details, error: `「${m[1]}」的明细里没有「新增/删除/修改 N 项」` };
    }
    details.push({ file: m[1], counts });
  }
  if (details.length === 0) return { details, error: '测试增量必须按文件列出改动的测试文件' };
  return { details, error: null };
}

/** 解析 Changelog 测试数行的加粗子句：`**新增 1 项测试、修改 2 项测试**` */
function parseBoldClauses(header: string): { clauses: { verb: string; count: number }[]; error: string | null } {
  const clauses: { verb: string; count: number }[] = [];
  for (const raw of header.split(/[、，,]/)) {
    const part = raw.trim();
    if (part.length === 0) continue;
    const m = part.match(/^(新增|删除|修改|重写|移除)\s*(\d+)\s*项测试$/);
    if (!m) return { clauses, error: `加粗部分须只含「新增/删除/修改 N 项测试」子句，无法解析「${part}」` };
    clauses.push({ verb: m[1], count: Number(m[2]) });
  }
  if (clauses.length === 0) return { clauses, error: '加粗部分没有测试增量子句' };
  return { clauses, error: null };
}

/** T9/T10 的生效基线：该提交自己的树里已含这两项规则（与 T8 同口径，不追溯旧账） */
function hasTestLineFormatRule(sha: string): boolean {
  const src = readFileAt(sha, '.claude/skills/check-commits/check-commits.ts');
  return src !== null && src.includes('function checkStrictTestLines');
}

/** T9 纯文档分支的生效基线：独立判据，避免追溯标记引入前的旧提交 */
function hasDocNoTestLineRule(sha: string): boolean {
  const src = readFileAt(sha, '.claude/skills/check-commits/check-commits.ts');
  return src !== null && src.includes('function checkDocNoTestLine');
}

/**
 * T9（纯文档分支）：`docs:`/`skill:` 提交不写测试增量——它们不改代码，测试数
 * 必然不变，写「无新增测试」只会与真正改代码的提交混淆。
 */
function checkDocNoTestLine(c: CommitInfo): void {
  if (!c.isDoc || c.isMerge || !hasDocNoTestLineRule(c.sha)) return;
  if (parseTestDelta(c.body) !== null) {
    report('T9', MODE.ERROR, c.short, '纯文档提交不写测试数行');
  }
}

/** T11 的生效基线：自描述，只对树里已含 `checkNoChangelogPkgBreakdown` 的提交生效。 */
function hasNoChangelogPkgBreakdownRule(sha: string): boolean {
  const src = readFileAt(sha, '.claude/skills/check-commits/check-commits.ts');
  return src !== null && src.includes('function checkNoChangelogPkgBreakdown');
}

/**
 * T11：Changelog 的测试数行不得写「（arena）」「（ai 19 + arena 2）」这类子包归属括号——
 * 包名可由按文件明细的文件名反推；逐包归属只写在提交信息的测试数行（T9）。
 * 只查本提交新增的 Changelog 小节。
 */
function checkNoChangelogPkgBreakdown(c: CommitInfo): void {
  if (c.isDoc || c.isMerge || c.addedSections.length === 0) return;
  if (!hasNoChangelogPkgBreakdownRule(c.sha)) return;
  const clAt = readFileAt(c.sha, 'CHANGELOG.md');
  if (clAt === null) return;
  const own = parseChangelogSections(clAt)
    .filter((s) => c.addedSections.some((a) => a.time === s.time));
  for (const sec of own) {
    const testLines = sec.text
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => /^\*\*[^*]*项测试[^*]*\*\*/.test(l));
    for (const line of testLines) {
      for (const m of line.matchAll(/（([^（）]*)）/g)) {
        if (parseBreakdown(m[1]) === null) continue;
        report(
          'T11',
          MODE.ERROR,
          c.short,
          `小节 \`## ${sec.time}\` 的测试数行含子包归属括号「${m[0]}」`,
          'Changelog 只写按文件明细（包名由文件名反推）；逐包归属写在提交信息的测试数行',
        );
      }
    }
  }
}

/**
 * T9：提交信息的测试增量行必须是正文最后一行（`Co-Authored-By` 之前）、单独占一行、
 * 不写总量、以全角句号「。」结尾；括号要么是行末单子包括号（不写数量，覆盖全部
 * 子句），要么每个子句后各写一个（≥2 个子包时每个带数量，单子包不写数量）。
 *
 * T10：Changelog 的测试增量行必须按文件列出改动，项数与加粗部分一致；末小节同时给出
 * 子包总量（与测试数行同一行）。
 */
function checkStrictTestLines(c: CommitInfo): void {
  if (c.isDoc || c.isMerge || !hasTestLineFormatRule(c.sha)) return;

  // ── T9：提交信息
  const lines = c.body.replace(/\s+$/, '').split('\n');
  let i = lines.length - 1;
  // 多模型署名：跳过末尾连续的全部 Co-Authored-By 行。
  while (i >= 0 && /^Co-Authored-By:/.test(lines[i].trim())) i--;
  while (i >= 0 && lines[i].trim() === '') i--;
  const last = i >= 0 ? lines[i].trim() : '';
  if (last === '') {
    report('T9', MODE.ERROR, c.short, '提交信息缺少测试数行');
  } else {
    const err = messageTestLineError(last);
    if (err !== null) {
      report('T9', MODE.ERROR, c.short, '提交信息的测试数行不符合格式', `${err}\n实际：${last}`);
    }
  }

  // ── T10：Changelog
  if (c.addedSections.length === 0) return;
  const clAt = readFileAt(c.sha, 'CHANGELOG.md');
  if (clAt === null) return;
  const sections = parseChangelogSections(clAt)
    .filter((s) => c.addedSections.some((a) => a.time === s.time));
  if (sections.length === 0) return;
  for (let si = 0; si < sections.length; si++) {
    const sec = sections[si];
    const isLastSection = si === sections.length - 1;
    const testLines = sec.text
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => /^\*\*[^*]*项测试[^*]*\*\*/.test(l));
    const noChange = /(^|\n)\s*\*\*?无新增测试/.test(sec.text);
    if (isLastSection && parseChangelogCounts(sec.text) === null) {
      report(
        'T10',
        MODE.ERROR,
        c.short,
        `小节 \`## ${sec.time}\` 缺少子包总量`,
        '末小节必须写「引擎 X 项 + ai X 项 + arena X 项 + CLI X 项 + client X 项 = X 项通过」',
      );
    }
    if (testLines.length === 0) {
      if (!noChange) {
        report(
          'T10',
          MODE.ERROR,
          c.short,
          `小节 \`## ${sec.time}\` 缺少测试数行`,
          '每个 Changelog 小节都要写测试增量（或「无新增测试」），并写在一个加粗行里',
        );
      }
      continue;
    }
    for (let li = 0; li < testLines.length; li++) {
      const line = testLines[li];
      const headerM = line.match(/^\*\*([^*]+)\*\*/);
      if (headerM === null) continue;
      const { clauses, error: headerErr } = parseBoldClauses(headerM[1]);
      if (headerErr !== null) {
        report('T10', MODE.ERROR, c.short, `小节 \`## ${sec.time}\` 的测试数行格式不对`, `${headerErr}\n实际：${line}`);
        continue;
      }
      const after = line.slice(headerM[0].length);
      if (!after.startsWith('（')) {
        report(
          'T10',
          MODE.ERROR,
          c.short,
          `小节 \`## ${sec.time}\` 的测试数行缺少按文件的明细`,
          `须写成「**…**（file.test.ts：新增 N 项；…）」，不能用子包汇总代替文件明细\n实际：${line}`,
        );
        continue;
      }
      const detailM = after.match(/^（([^（）]*)）/);
      if (detailM === null) {
        report(
          'T10',
          MODE.ERROR,
          c.short,
          `小节 \`## ${sec.time}\` 的测试明细括号内不能再嵌套括号`,
          `嵌套会让测试增量解析重复计数（T5）\n实际：${line}`,
        );
        continue;
      }
      const { details, error: detailErr } = parseFileDetails(detailM[1]);
      if (detailErr !== null) {
        report('T10', MODE.ERROR, c.short, `小节 \`## ${sec.time}\` 的测试明细不符合格式`, `${detailErr}\n实际：${line}`);
        continue;
      }
      const declared = new Map<string, number>();
      for (const cl of clauses) declared.set(cl.verb, (declared.get(cl.verb) ?? 0) + cl.count);
      const detailed = new Map<string, number>();
      for (const d of details) {
        for (const [v, n] of d.counts) detailed.set(v, (detailed.get(v) ?? 0) + n);
      }
      const mismatch = [...new Set([...declared.keys(), ...detailed.keys()])]
        .filter((v) => (declared.get(v) ?? 0) !== (detailed.get(v) ?? 0));
      if (mismatch.length > 0) {
        report(
          'T10',
          MODE.ERROR,
          c.short,
          `小节 \`## ${sec.time}\` 的测试明细与加粗部分的项数不符`,
          mismatch.map((v) => `${v}：加粗 ${declared.get(v) ?? 0} 项，明细 ${detailed.get(v) ?? 0} 项`).join('\n'),
        );
      }
      if (isLastSection && li === testLines.length - 1 && parseChangelogCounts(line) === null) {
        report(
          'T10',
          MODE.ERROR,
          c.short,
          `小节 \`## ${sec.time}\` 的测试数行缺少子包总量`,
          `末小节的测试数行要同时写「引擎 X 项 + ai X 项 + arena X 项 + CLI X 项 + client X 项 = X 项通过」\n实际：${line}`,
        );
      }
    }
  }
}

/**
 * Changelog 里的测试数行：
 * `引擎 X 项 + ai X 项 + arena X 项 + CLI X 项 + client X 项 = X 项通过`。
 * `ai` 是 2026-11 起的第五个测试包；旧的四包行（引擎 + arena + CLI + client）
 * 仍按同一正则解析，T4 只在实测存在 ai 计数时要求写它。
 */
interface ClCounts {
  counts: Partial<Record<Pkg, number>>;
  total: number;
}

function parseChangelogCounts(section: string): ClCounts | null {
  const m = section.match(
    /引擎\s*(\d+)\s*项\s*\+\s*(?:ai\s*(\d+)\s*项\s*\+\s*)?arena\s*(\d+)\s*项\s*\+\s*CLI\s*(\d+)\s*项(?:\s*\+\s*client\s*(\d+)\s*项)?\s*=\s*(\d+)\s*项通过/,
  );
  if (!m) return null;
  const counts: Partial<Record<Pkg, number>> = {
    engine: Number(m[1]),
    arena: Number(m[3]),
    cli: Number(m[4]),
  };
  if (m[2] !== undefined) counts.ai = Number(m[2]);
  if (m[5] !== undefined) counts.client = Number(m[5]);
  return { counts, total: Number(m[6]) };
}

interface Section {
  time: string;
  /** 该 `## ` 小节的全部文本 */
  text: string;
  /** 小节内的 `### ` 标题 */
  subs: string[];
}

/** 解析某个 revision 的 Changelog，按 `## 时间` 切段 */
function parseChangelogSections(content: string): Section[] {
  const out: Section[] = [];
  let cur: Section | null = null;
  for (const line of content.split('\n')) {
    const h2 = line.match(/^##\s+(\d{4}-\d{2}-\d{2} \d{2}:\d{2})\s*$/);
    if (h2) {
      cur = { time: h2[1], text: '', subs: [] };
      out.push(cur);
      continue;
    }
    if (cur === null) continue;
    cur.text += line + '\n';
    const h3 = line.match(/^###\s+(.+?)\s*$/);
    if (h3) cur.subs.push(h3[1]);
  }
  return out;
}

/** 多小节条目：只有最后一个 `###` 带总数行 */
function checkS13(sec: Section, sha: string): void {
  if (sec.subs.length < 2) return;
  // 按 `### ` 切分，检查除最后一段外是否出现总数行
  const parts = sec.text.split(/^###\s+/m).slice(1);
  for (let i = 0; i < parts.length - 1; i++) {
    if (/=\s*\d+\s*项通过/.test(parts[i])) {
      report(
        'S13',
        MODE.ERROR,
        sha,
        `小节 \`## ${sec.time}\` 的第 ${i + 1} 个 ### 带了测试总数行`,
        `只有最后一个 ###（共 ${parts.length} 个）才写「引擎 X 项 + … = X 项通过」`,
      );
    }
  }
}

// ────────────────────────────────────────────────────────────
// T6：影响文件比对（宽松）
// ────────────────────────────────────────────────────────────

function expandBraces(pattern: string): string[] {
  const m = pattern.match(/^(.*?)\{([^{}]+)\}(.*)$/);
  if (!m) return [pattern];
  return m[2]
    .split(',')
    .flatMap((alt) => expandBraces(m[1] + alt.trim() + m[3]));
}

function patternToRegExp(raw: string): RegExp {
  const isDir = raw.endsWith('/');
  const body = raw.replace(/\/+$/, '');
  const escaped = body
    .split('/')
    .map((seg) => {
      if (seg === '**') return '(?:.*)';
      if (seg === '*') return '[^/]*';
      return seg.replace(/[.+^${}()|[\]\\?]/g, '\\$&').replace(/\*\*/g, '.*').replace(/\*/g, '[^/]*');
    })
    .join('/');
  // `a/**/b` 里的 `**/` 应能匹配零层目录
  const re = escaped.replace(/\/\(\?:\.\*\)\//g, '/(?:.*/)?');
  return new RegExp('^' + re + (isDir ? '/' : '$'));
}

/** `- **影响文件**：\`a\`、\`b\`，及 \`c\`。` → 展开 brace 后的路径模式列表 */
function impactPatterns(line: string): string[] {
  const listed = [...line.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
  return listed.flatMap((p) => expandBraces(p));
}

/** 该提交改动的文件里，没有任何一个匹配这些模式的一批 */
function uncoveredFiles(c: CommitInfo, patterns: string[]): string[] {
  const changed = c.files.filter((f) => f !== 'CHANGELOG.md');
  const regexes = patterns.map(patternToRegExp);
  return changed.filter((f) => !regexes.some((r) => r.test(f)));
}

/** 这些模式里，在本提交的改动中一个文件都没匹配上的 */
function patternsWithNoMatch(c: CommitInfo, patterns: string[]): string[] {
  const changed = c.files.filter((f) => f !== 'CHANGELOG.md');
  return patterns.filter((p) => !changed.some((f) => patternToRegExp(p).test(f)));
}

// ────────────────────────────────────────────────────────────
// 报告
// ────────────────────────────────────────────────────────────

function pad(s: string, n: number): string {
  const w = [...s].reduce((acc, ch) => acc + (ch.charCodeAt(0) > 0x2e80 ? 2 : 1), 0);
  return s + ' '.repeat(Math.max(0, n - w));
}

function countsLine(m: Measurement | undefined): string {
  // `counts` 为空 = 这一档没跑测试：`--no-tests`，或纯文档提交只被 T7 专测（技能不在测试
  // 范围内）。这时印 `合计=0` 是在说「这棵树没有测试」——按未实测显示。
  if (!m || Object.keys(m.counts).length === 0) return '（未实测）';
  const parts = PKGS.map((p) => `${p}=${m.counts[p] ?? '—'}`);
  const total = PKGS.reduce((acc, p) => acc + (m.counts[p] ?? 0), 0);
  return parts.join(' ') + ` 合计=${total}`;
}

function buildReport(
  opts: Options,
  commits: CommitInfo[],
  measurements: Map<string, Measurement>,
  globalNotes: string[],
): string {
  const L: string[] = [];
  const errs = findings.filter((f) => f.level === MODE.ERROR);
  const warns = findings.filter((f) => f.level === MODE.WARN);
  const infos = findings.filter((f) => f.level === MODE.INFO);

  const docs = commits.filter((c) => c.isDoc).length;
  L.push(`check-commits  ${opts.range}`);
  L.push(
    `${commits.length} 个提交：${commits.length - docs} 个改代码 / ${docs} 个纯文档` +
      `　·　error ${errs.length} / warn ${warns.length} / info ${infos.length}`,
  );
  L.push('');

  const bySha = new Map<string, Finding[]>();
  for (const f of findings) {
    if (f.sha === null) continue;
    const list = bySha.get(f.sha) ?? [];
    list.push(f);
    bySha.set(f.sha, list);
  }

  L.push('逐提交');
  for (const c of commits) {
    const fs_ = bySha.get(c.short) ?? [];
    const worst = LEVEL_ORDER.find((lv) => fs_.some((f) => f.level === lv));
    const mark = worst ? LEVEL_GLYPH[worst] : '✓';
    const m = measurements.get(c.sha);
    L.push(
      `  ${mark} ${c.short}  ${c.authorDateStr}  ${pad(c.isDoc ? '[纯文档]' : '', 8)} ${c.subject.slice(0, 46)}`,
    );
    if (opts.runTests || opts.runTypecheck) {
      L.push(`      ${countsLine(m)}${m && m.typecheckOk === false ? '   typecheck ✗' : ''}`);
    }
    for (const f of fs_) {
      L.push(`      ${LEVEL_GLYPH[f.level]} ${f.id} ${f.message}`);
      if (f.detail) for (const d of f.detail.split('\n')) L.push(`          ${d}`);
    }
  }
  L.push('');

  const globals = findings.filter((f) => f.sha === null);
  if (globals.length > 0 || globalNotes.length > 0) {
    L.push('范围级检查');
    for (const f of globals) {
      L.push(`  ${LEVEL_GLYPH[f.level]} ${f.id} ${f.message}`);
      if (f.detail) for (const d of f.detail.split('\n')) L.push(`      ${d}`);
    }
    for (const n of globalNotes) L.push(`  · ${n}`);
    L.push('');
  }

  if (errs.length + warns.length > 0) {
    L.push('汇总');
    for (const [label, list] of [
      ['错误', errs],
      ['警告', warns],
    ] as [string, Finding[]][]) {
      if (list.length === 0) continue;
      L.push(`  ${label}（${list.length}）`);
      for (const f of list) {
        L.push(`    ${f.sha ?? '—'}  ${f.id}  ${f.message}`);
        if (f.detail && f.level === MODE.ERROR) {
          for (const d of f.detail.split('\n').slice(0, 4)) L.push(`        ${d}`);
        }
      }
    }
    L.push('');
  }

  if (errs.length === 0) L.push(`结果：通过（无 error）`);
  else L.push(`结果：失败（${errs.length} 个 error）`);
  return L.join('\n');
}

// ────────────────────────────────────────────────────────────
// 主流程
// ────────────────────────────────────────────────────────────

async function main(): Promise<number> {
  const opts = parseArgs(process.argv.slice(2));
  const verbose = (msg: string): void => {
    if (opts.verbose) process.stderr.write(`  ${msg}\n`);
  };

  const shas = resolveRange(opts);
  verbose(`范围 ${opts.range}：${shas.length} 个提交`);

  const commits = shas.map(collectCommit);

  // 范围内的提交直接查表；范围外的祖先（算 T3 增量要用）按需采集并缓存
  const infoCache = new Map<string, CommitInfo>(commits.map((c) => [c.sha, c]));
  const infoOf = (sha: string): CommitInfo => {
    const hit = infoCache.get(sha);
    if (hit) return hit;
    const info = collectCommit(sha);
    infoCache.set(sha, info);
    return info;
  };
  /** 自身或最近的祖先里，第一个非纯文档提交 */
  const nearestNonDoc = (c: CommitInfo, includeSelf: boolean): CommitInfo | null => {
    let cur: CommitInfo | null = includeSelf ? c : c.parent ? infoOf(c.parent) : null;
    let guard = 0;
    while (cur && cur.isDoc && guard++ < 500) cur = cur.parent ? infoOf(cur.parent) : null;
    return cur;
  };

  /**
   * T7 口径下的「可能改动未使用声明集合」的提交。判据是**事实**——这次动没动过
   * `.ts/.tsx`，而不是前缀：非纯文档提交一律算；纯文档提交里只有 `skill:` 改技能代码
   * 这一种会命中（`docs:`/`skill:` 都改不到 `packages/**`，见 S5）。
   *
   * 为什么不沿用 `nearestNonDoc`：T7 的实测含 `tsconfig.skills.json`（`TS_CONFIGS`），
   * 而 `nearestNonDoc` 会跳过 `skill:` 提交（`DOC_PREFIXES` 含它）。两者相乘就把技能
   * 代码里的未使用声明算到了**下一个非文档提交**头上——明明是 `skill:` 那笔引入的。
   */
  const t7Relevant = (c: CommitInfo): boolean =>
    !c.isDoc || c.files.some((f) => /\.tsx?$/.test(f));

  /** 自身或最近的祖先里，第一个 `t7Relevant` 的提交（T7 的基准链，与 T3 的链不同） */
  const nearestT7 = (c: CommitInfo, includeSelf: boolean): CommitInfo | null => {
    let cur: CommitInfo | null = includeSelf ? c : c.parent ? infoOf(c.parent) : null;
    let guard = 0;
    while (cur && !t7Relevant(cur) && guard++ < 500) cur = cur.parent ? infoOf(cur.parent) : null;
    return cur;
  };

  // ── 结构类
  checkS1Dates(commits);
  for (const c of commits) {
    checkS2Prefix(c);
    checkS3S4S5(c);
    checkS10(c);
    checkS12(c);
    checkS14(c);
    checkS15(c);
    checkS16MeasuredData(c);
    checkS17CommitLineWidth(c);
    checkS18NoBullets(c);
    checkS19DealArenaBullets(c);
    checkS6(c, readFileAt(c.sha, 'CHANGELOG.md'));
    checkT8ModifiedTests(c);
    checkStrictTestLines(c);
    checkNoChangelogPkgBreakdown(c);
    checkDocNoTestLine(c);
  }
  checkS9(commits);
  const tip = commits[commits.length - 1];
  const changelogTip = readFileAt(tip.sha, 'CHANGELOG.md');
  checkS7S8(changelogTip, tip.short);

  const codeAdded = collectCodeAddedLines(opts.range);
  for (const c of commits) checkS11(c, codeAdded);
  for (const c of commits) checkS20DiscouragedTerms(c, codeAdded);

  // ── 实测类：先算出需要实测哪些提交
  //
  // 需要实测的是两类：范围内每个提交的「基准」（自身或最近的非 docs 祖先，纯文档提交
  // 的测试数就等于它——docs 不改代码），以及每个非 docs 提交的「前一个非 docs 提交」
  // （T3 的增量要和它比）。后者可能是范围外的提交（范围首提交的父），也要测。
  //
  // 再叠一条 T7 自己的链（`t7Relevant`/`nearestT7`）：改过 `.ts` 的纯文档提交（典型是
  // `skill:` 改技能的 `check-commits.ts`）既是被检查者、也是后面提交的基准，必须自身
  // 实测——否则它引入的未使用声明会被算到下一个非文档提交头上。
  const measureSet = new Set<string>();
  const docT7Set = new Set<string>();
  const addMeasure = (c: CommitInfo): void => {
    measureSet.add(c.sha);
    if (c.isDoc) docT7Set.add(c.sha);
  };
  for (const c of commits) {
    const self = nearestNonDoc(c, true);
    if (self) measureSet.add(self.sha);
    if (!c.isDoc) {
      const prev = nearestNonDoc(c, false);
      if (prev) measureSet.add(prev.sha);
    }
    if (t7Relevant(c)) {
      addMeasure(c);
      const t7Prev = nearestT7(c, false);
      if (t7Prev) addMeasure(t7Prev);
    }
  }
  const measureList = [...measureSet];

  const measurements = new Map<string, Measurement>();
  if (opts.runTests || opts.runTypecheck) {
    // T7 专测的纯文档提交只跑 typecheck 那一档：技能不在四包测试的范围内，为它跑一遍
    // 测试纯属白跑（结果必然等于其祖先）。`--no-tests` 时两类本就等价，不必拆。
    const split = opts.runTests && docT7Set.size > 0;
    const measured = await measureAll(
      split ? measureList.filter((sha) => !docT7Set.has(sha)) : measureList,
      opts,
      verbose,
    );
    for (const [k, v] of measured) measurements.set(k, v);
    if (split) {
      const docMeasured = await measureAll([...docT7Set], { ...opts, runTests: false }, verbose);
      for (const [k, v] of docMeasured) measurements.set(k, v);
    }
  }

  /** 某提交的测试数：纯文档提交递归取最近的非 docs 祖先 */
  const countsFor = (c: CommitInfo): Measurement | undefined => {
    const base = nearestNonDoc(c, true);
    return base ? measurements.get(base.sha) : undefined;
  };
  const prevNonDoc = (c: CommitInfo): CommitInfo | null => nearestNonDoc(c, false);

  /**
   * T7 的「末端」：被检查范围最后一个提交所在那棵树的未使用声明集合。纯文档提交不改
   * 代码，所以取它自己（改过 `.ts` 的 `skill:`）或其最近 `t7Relevant` 祖先的实测即可。
   *
   * 末端取不到实测时退化成空集——即全部按 info 报。宁可不拦，也不要凭一个取不到的
   * 集合去误报 error（与 S11 出处哈希那处「三者都取不到时跳过」同一个取向）。
   */
  const tipT7 = nearestT7(tip, true);
  const tipUnused = new Set(tipT7 ? (measurements.get(tipT7.sha)?.unused ?? []) : []);

  for (const c of commits) {
    // ── T1：测试全绿
    // 纯文档提交没有被自己实测（其测试数继承自最近的非 docs 祖先），不重复报 T1/T2
    const m = c.isDoc ? undefined : measurements.get(c.sha);
    if (opts.runTests && m && !m.testsOk) {
      report('T1', MODE.ERROR, c.short, '该提交的测试未全绿', m.testsNote);
    }

    // ── T2：类型检查
    if (opts.runTypecheck && m) {
      if (m.typecheckOk === false) {
        report('T2', MODE.ERROR, c.short, '该提交 `npm run typecheck` 有错误', m.typecheckNote);
      }
    }

    // ── T7：未使用声明（不得由本提交留下）
    // 与「上一个可能改动过未使用声明集合的提交」（`nearestT7`）比集合差：老提交里早就
    // 存在的未使用声明不追溯，只判本提交**新引入**的那些（含删掉最后一处使用后留下的
    // 空壳）。基准链走 `nearestT7` 而非 `prevNonDoc`：后者跳过 `skill:` 提交，会把技能
    // 代码里的未使用声明算到下一个非文档提交头上。
    //
    // 级别按「末端还在不在」分：还在被检查范围的末端 → error（可行动，在末端删掉即可）；
    // 已在范围内被后续提交清掉 → info（记录在案，无需处理——那笔债在范围内已经还了）。
    // 归因不变，报的都是引入它的那个提交。
    if (opts.runTypecheck && t7Relevant(c)) {
      const m7 = measurements.get(c.sha);
      const prevT7 = nearestT7(c, false);
      const prevM = prevT7 ? measurements.get(prevT7.sha) : undefined;
      if (m7?.unused && !prevM?.unused) {
        if (prevT7) report('T7', MODE.INFO, c.short, `${prevT7.short} 未实测未使用声明，跳过增量比对`);
      } else if (m7?.unused && prevM?.unused) {
        const before = new Set(prevM.unused);
        const added = m7.unused.filter((x) => !before.has(x));
        const left = added.filter((x) => tipUnused.has(x));
        const cleared = added.filter((x) => !tipUnused.has(x));
        if (left.length > 0) {
          report(
            'T7',
            MODE.ERROR,
            c.short,
            `本提交新增 ${left.length} 处未使用声明（冻结快照 ai-XXXX/ 除外）`,
            left.join('\n'),
          );
        }
        if (cleared.length > 0) {
          report(
            'T7',
            MODE.INFO,
            c.short,
            `本提交新增的 ${cleared.length} 处未使用声明已在范围内清除（无需处理）`,
            cleared.join('\n'),
          );
        }
      }
    }

    const prev = prevNonDoc(c);
    const curM = countsFor(c);
    const prevM = prev ? countsFor(prev) : undefined;

    // ── T3：提交信息的测试增量
    if (!c.isDoc && opts.runTests) {
      const delta = parseTestDelta(c.body);
      if (delta === null) {
        if (/测试/.test(c.body)) {
          report('T3', MODE.WARN, c.short, '提交信息提到测试但没有可解析的增量声明');
        }
      } else if (curM && prevM) {
        const actualTotal =
          PKGS.reduce((acc, p) => acc + (curM.counts[p] ?? 0), 0) -
          PKGS.reduce((acc, p) => acc + (prevM.counts[p] ?? 0), 0);
        if (actualTotal !== delta.netDelta) {
          report(
            'T3',
            MODE.ERROR,
            c.short,
            `提交信息声明的测试增量与实测不符`,
            `声明：${delta.netDelta >= 0 ? '+' : ''}${delta.netDelta} 项（` +
              Object.entries(delta.verbs).map(([k, v]) => `${k} ${v}`).join('、') +
              `）　实测：${actualTotal >= 0 ? '+' : ''}${actualTotal} 项\n` +
              PKGS.map((p) => `${p} ${prevM.counts[p] ?? '—'}→${curM.counts[p] ?? '—'}`).join('　'),
          );
        }
        // 逐包：能唯一反推时硬校验；推不出来（括号横跨多个动词）时只提示人工核对
        const actualPerPkg = (p: Pkg): number => (curM.counts[p] ?? 0) - (prevM.counts[p] ?? 0);
        const expected = delta.perPkg;
        if (expected !== null) {
          const declared = (p: Pkg): number => expected[p] ?? 0;
          const bad = PKGS.filter((p) => declared(p) !== actualPerPkg(p));
          if (bad.length > 0) {
            report(
              'T3',
              MODE.ERROR,
              c.short,
              '提交信息的逐包分解与实测不符',
              bad.map((p) => `${p}: 声明 ${declared(p)}，实测 ${actualPerPkg(p)}`).join('\n'),
            );
          }
        } else {
          report(
            'T3',
            MODE.INFO,
            c.short,
            '测试增量无法唯一反推逐包分配（括号横跨多个动词），请人工核对',
            '实测逐包 Δ：' + PKGS.map((p) => `${p} ${actualPerPkg(p)}`).join('　'),
          );
        }
      }
    }

    // ── T4/T5/T6：Changelog 断言（用该提交时的文件内容定位小节）
    if (c.addedSections.length === 0) continue;
    const clAt = readFileAt(c.sha, 'CHANGELOG.md');
    if (clAt === null) continue;
    const sections = parseChangelogSections(clAt);
    const own = sections.filter((s) => c.addedSections.some((a) => a.time === s.time));
    if (own.length === 0) continue;

    /** 本提交所有小节的「影响文件」模式，用于提交级的漏列统计 */
    const allImpactPatterns: string[] = [];

    // 最后一个小节才是带总数行的那个
    for (let i = 0; i < own.length; i++) {
      const sec = own[i];
      checkS13(sec, c.short);

      const parsed = parseChangelogCounts(sec.text);
      const isLast = i === own.length - 1;
      if (isLast && curM && opts.runTests) {
        if (parsed === null) {
          report('T4', MODE.ERROR, c.short, `小节 \`## ${sec.time}\` 缺少「引擎 X 项 + … = X 项通过」测试数行`);
        } else if (curM.counts.ai !== undefined && parsed.counts.ai === undefined) {
          report(
            'T4',
            MODE.ERROR,
            c.short,
            `小节 \`## ${sec.time}\` 的测试数行缺少 ai 包`,
            '该提交已有 packages/ai 的 test 脚本，末小节须写「引擎 X 项 + ai X 项 + arena X 项 + CLI X 项 + client X 项 = X 项通过」',
          );
        } else {
          const mismatched = PKGS.filter(
            (p) => parsed.counts[p] !== undefined && parsed.counts[p] !== (curM.counts[p] ?? -1),
          );
          const sum = PKGS.reduce((acc, p) => acc + (parsed.counts[p] ?? 0), 0);
          if (mismatched.length > 0) {
            report(
              'T4',
              MODE.ERROR,
              c.short,
              `小节 \`## ${sec.time}\` 的测试数与实测不符`,
              `Changelog 写 ${parsed.total} 项，实测 ${PKGS.reduce((a, p) => a + (curM.counts[p] ?? 0), 0)} 项：` +
                mismatched.map((p) => `${p} ${parsed.counts[p]}≠${curM.counts[p] ?? '—'}`).join('、'),
            );
          } else if (sum !== parsed.total) {
            report(
              'T4',
              MODE.ERROR,
              c.short,
              `小节 \`## ${sec.time}\` 的测试数总分不自洽`,
              `${PKGS.map((p) => parsed.counts[p]).join(' + ')} = ${sum}，但写了 ${parsed.total}`,
            );
          }
        }
      } else if (!isLast && parsed !== null) {
        // 非末小节不该有总数行（S13 已覆盖，这里只提示）
      }

      // ── T6：影响文件（硬错误按小节判——谁列错谁负责）
      // 一个 `##` 下可能有多条 `###`（同一提交的多方面改动），每条各自带一行「影响文件」，
      // 所以要 matchAll 取全部，不能只取第一行。
      for (const impact of sec.text.matchAll(/^-\s+\*\*影响文件\*\*：(.+)$/gm)) {
        const patterns = impactPatterns(impact[1]);
        allImpactPatterns.push(...patterns);
        const missing = patternsWithNoMatch(c, patterns);
        if (missing.length > 0) {
          report(
            'T6',
            MODE.ERROR,
            c.short,
            `小节 \`## ${sec.time}\` 的「影响文件」列出了本次未改动的路径`,
            missing.map((p) => `\`${p}\``).join('、'),
          );
        }
      }
    }

    // T6 的「漏列」按整个提交判：多小节条目会把不同文件写在不同小节，逐小节算会互相误报
    if (allImpactPatterns.length > 0) {
      const uncovered = uncoveredFiles(c, allImpactPatterns);
      if (uncovered.length > 0) {
        report(
          'T6',
          MODE.INFO,
          c.short,
          `${uncovered.length} 个改动文件未被「影响文件」覆盖`,
          uncovered.slice(0, 8).join('、') + (uncovered.length > 8 ? ` 等 ${uncovered.length} 个` : ''),
        );
      }
    }

    // ── T5：Changelog 的测试增量声明与提交信息一致
    // 多小节条目里，增量声明可能分散在各小节（如「新增 1 项」在前、「无新增测试」在后），
    // 所以按整个条目拼起来解析，而不是只看最后一个小节。
    if (!c.isDoc && opts.runTests && curM && prevM) {
      const clDelta = parseTestDelta(own.map((s) => s.text).join('\n'));
      const msgDelta = parseTestDelta(c.body);
      if (clDelta && msgDelta && clDelta.netDelta !== msgDelta.netDelta) {
        report(
          'T5',
          MODE.WARN,
          c.short,
          'Changelog 的测试增量与提交信息不一致',
          `Changelog: ${clDelta.netDelta}　提交信息: ${msgDelta.netDelta}`,
        );
      }
    }
  }

  // ── 报告
  const globalNotes: string[] = [];
  if (opts.runTests) {
    const failed = [...measurements.values()].filter((m) => !m.testsOk).length;
    globalNotes.push(
      `实测 ${measurements.size} 个提交（含范围首个提交的父提交，缓存于 .git/cc-check-cache/）` +
        (failed > 0 ? `，其中 ${failed} 个提交测试未通过` : '，全部测试通过'),
    );
  } else {
    globalNotes.push('已用 --no-tests 跳过实测（T1/T3/T4/T5 未运行）');
  }

  const text = buildReport(opts, commits, measurements, globalNotes);
  if (opts.json) {
    const payload = {
      range: opts.range,
      commits: commits.map((c) => ({
        sha: c.sha,
        short: c.short,
        authorDate: c.authorDate.toISOString(),
        subject: c.subject,
        prefix: c.prefix,
        isDoc: c.isDoc,
        // 纯文档提交没有被自己实测，用最近的非 docs 祖先的数（与报告里的口径一致）
        counts: countsFor(c)?.counts ?? null,
        sections: c.addedSections,
      })),
      findings,
    };
    if (opts.out) fs.writeFileSync(opts.out, JSON.stringify(payload, null, 2));
    else process.stdout.write(JSON.stringify(payload, null, 2) + '\n');
  } else {
    process.stdout.write(text + '\n');
    if (opts.out) fs.writeFileSync(opts.out, text + '\n');
  }

  return findings.some((f) => f.level === MODE.ERROR) ? 1 : 0;
}

main()
  .then((code) => process.exit(code))
  .catch((e: unknown) => {
    process.stderr.write(`\n检查器出错：${e instanceof Error ? e.message : String(e)}\n`);
    process.exit(2);
  });
