/**
 * Deal until-significant 固定网格 zc 校准 / H0 蒙特卡洛验证（dev 脚本，不参与 CLI）。
 *
 *   npx tsx packages/arena/scripts/calibrate-sequential.ts --mc 100000 --seed 1
 *   npx tsx packages/arena/scripts/calibrate-sequential.ts --mc 200000 --check
 *
 * 默认：
 *   - 标准 16 点网格（0.5d, 0.6d, …, 2.0d）按单侧 α=0.01 校准 zc（期望 2.873…）；
 *   - H0 MC 按线上纯函数重放数据依赖规则：M 处抽 Z_M ~ N(0,1) → p̂_M = 0.5 +
 *     Z_M/(2√M) → B 领先/平局即停 → 用 zc 的 requiredAtRate 算 d → 截断网格 →
 *     在检查点按条件高斯过程取样并判显著；未考虑平局（保守）。
 *   - 受影响时钟按代表性受影响率 r 与 A_pre = round(M·r)、maxAffected = floor(maxDeals·r)
 *     单独模拟，覆盖 min 边界补点与 max 裁空。
 * --check 在任一配置经验误报率超过 1% + 3 MCSE 时以非零码退出。
 */
import { calibrateZ } from '../src/sequential.js';
import { checkSignificance } from '../src/significance.js';
import {
  buildUntilGrid, CANONICAL_GRID_RATIOS, CANONICAL_GRID_ZC, DEAL_UNTIL_ALPHA,
  DEAL_UNTIL_ZC, affectedUntilD, globalUntilD,
} from '../src/deal-until-grid.js';

interface Args {
  mc: number;
  seed: number;
  check: boolean;
  minDeals: number;
  maxDeals: number;
  rates: number[];
  bernoulli: number;
  /** 覆盖校准 zc（缺省用 DEAL_UNTIL_ZC）。 */
  zc: number;
}

function parseArgs(argv: string[]): Args {
  const args: Args = {
    mc: 100000,
    seed: 12345,
    check: false,
    minDeals: 3000,
    maxDeals: 800000,
    rates: [0.02, 0.05, 0.1, 0.3, 0.6],
    bernoulli: 0,
    zc: DEAL_UNTIL_ZC,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const val = (): string => {
      const v = argv[i + 1];
      if (v === undefined) throw new Error(`${a} 需要参数值`);
      i += 1;
      return v;
    };
    switch (a) {
      case '--mc': args.mc = parseInt(val(), 10); break;
      case '--seed': {
        const v = val();
        args.seed = v.startsWith('0x') ? parseInt(v, 16) : parseInt(v, 10);
        break;
      }
      case '--min-deals': args.minDeals = parseInt(val(), 10); break;
      case '--max-deals': args.maxDeals = parseInt(val(), 10); break;
      case '--rates': args.rates = val().split(',').map(Number).filter(Number.isFinite); break;
      case '--bernoulli': args.bernoulli = parseInt(val(), 10); break;
      case '--zc': args.zc = parseFloat(val()); break;
      case '--check': args.check = true; break;
      case '-h':
      case '--help':
        console.log('用法: calibrate-sequential.ts [--mc N] [--seed S] [--min-deals M] '
          + '[--max-deals C] [--rates r1,r2,...] [--bernoulli N] [--zc Z] [--check]');
        process.exit(0);
        break;
      default: throw new Error(`未知参数: ${a}`);
    }
  }
  if (args.mc <= 0) throw new Error('--mc 必须 > 0');
  return args;
}

// ---- 固定种子 RNG（mulberry32 + Box-Muller） ----

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeNormal(rnd: () => number): () => number {
  return () => {
    const u = Math.max(rnd(), 1e-12);
    const v = rnd();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
}

interface McResult {
  falsePos: number;
  trials: number;
  rate: number;
  mcse: number;
  checked: number;
  empty: number;
  stopAtM: number;
}

/**
 * 数据依赖规则下的 H0 单侧 FPR（高斯过程近似）。
 * clock = 'global' 时 M 为 minDeals；clock = 'affected' 时 M 为 A_pre。
 */
function simulateClock(
  clock: 'global' | 'affected',
  mAt: number,
  maxBound: number,
  zc: number,
  trials: number,
  seed: number,
): McResult {
  const rnd = mulberry32(seed);
  const normal = makeNormal(rnd);
  let falsePos = 0;
  let checked = 0;
  let empty = 0;
  let stopAtM = 0;
  for (let t = 0; t < trials; t++) {
    const zM = normal();
    if (zM <= 0) { stopAtM += 1; continue; }
    const pM = 0.5 + zM / (2 * Math.sqrt(mAt));
    const winsA = pM * mAt;
    const winsB = (1 - pM) * mAt;
    const d = clock === 'global'
      ? globalUntilD(winsA, winsB, 0, mAt, maxBound, zc)
      : affectedUntilD(winsA, winsB, 0, mAt, maxBound, zc);
    const cps = buildUntilGrid(d, mAt, maxBound);
    if (cps.length === 0) { empty += 1; continue; }
    checked += 1;
    let prev = mAt;
    let z = zM;
    let hit = false;
    for (const cp of cps) {
      if (cp > prev) {
        const rho = Math.sqrt(prev / cp);
        z = rho * z + Math.sqrt(1 - rho * rho) * normal();
        prev = cp;
      }
      const p = 0.5 + z / (2 * Math.sqrt(cp));
      const wA = p * cp;
      if (checkSignificance(wA, cp - wA, 0, cp, zc).significant) {
        hit = true;
        break;
      }
    }
    if (hit) falsePos += 1;
  }
  const rate = falsePos / trials;
  return {
    falsePos, trials, rate,
    mcse: Math.sqrt(rate * (1 - rate) / trials),
    checked, empty, stopAtM,
  };
}

/** 逐副 Bernoulli 精确核对（仅全场景时钟；真 p=0.5；较慢）。 */
function simulateBernoulli(
  mAt: number,
  maxBound: number,
  zc: number,
  trials: number,
  seed: number,
): McResult {
  const rnd = mulberry32(seed);
  let falsePos = 0;
  let checked = 0;
  let empty = 0;
  let stopAtM = 0;
  for (let t = 0; t < trials; t++) {
    // 先模拟前 mAt 副的 A 胜数。
    let wins = 0;
    for (let i = 0; i < mAt; i++) if (rnd() < 0.5) wins += 1;
    if (wins * 2 <= mAt) { stopAtM += 1; continue; }
    const d = globalUntilD(wins, mAt - wins, 0, mAt, maxBound, zc);
    const cps = buildUntilGrid(d, mAt, maxBound);
    if (cps.length === 0) { empty += 1; continue; }
    checked += 1;
    let total = mAt;
    let hit = false;
    for (const cp of cps) {
      while (total < cp) {
        if (rnd() < 0.5) wins += 1;
        total += 1;
      }
      if (checkSignificance(wins, total - wins, 0, total, zc).significant) {
        hit = true;
        break;
      }
    }
    if (hit) falsePos += 1;
  }
  const rate = falsePos / trials;
  return {
    falsePos, trials, rate,
    mcse: Math.sqrt(rate * (1 - rate) / trials),
    checked, empty, stopAtM,
  };
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const cal = calibrateZ(CANONICAL_GRID_RATIOS, DEAL_UNTIL_ALPHA);
  console.log(
    `标准 16 点网格校准 zc=${CANONICAL_GRID_ZC.toFixed(6)}（calibrateZ 复核 ${cal.zc.toFixed(6)}，`
    + `approx=${cal.approximate}）；应用 zc=${args.zc.toFixed(2)}`
    + `（H0 数据依赖规则校准值，缺省 DEAL_UNTIL_ZC=${DEAL_UNTIL_ZC}）；`
    + `α=${DEAL_UNTIL_ALPHA}；M=${args.minDeals} maxDeals=${args.maxDeals}`,
  );

  let failed = false;
  const target = DEAL_UNTIL_ALPHA;
  const report = (label: string, r: McResult): void => {
    const diff = Math.abs(r.rate - target);
    console.log(
      `  ${label}: FP=${r.falsePos}/${r.trials} (${(r.rate * 100).toFixed(4)}%, `
      + `MCSE ${(r.mcse * 100).toFixed(4)}%; 判定 ${r.checked}, 空网格 ${r.empty}, `
      + `M 停 ${r.stopAtM})`,
    );
    if (args.check && r.rate > target + 3 * r.mcse && diff > 0) {
      console.log(`    ❌ 超过目标 ${(target * 100).toFixed(2)}% + 3 MCSE`);
      failed = true;
    }
  };

  const g = simulateClock('global', args.minDeals, args.maxDeals, args.zc, args.mc, args.seed);
  report('全局时钟', g);
  let idx = 1;
  for (const rate of args.rates) {
    const aPre = Math.max(1, Math.round(args.minDeals * rate));
    const maxAffected = Math.max(0, Math.floor(args.maxDeals * rate));
    if (maxAffected <= 0) continue;
    const r = simulateClock('affected', aPre, maxAffected, args.zc, args.mc, args.seed + idx);
    report(`受影响时钟 r=${rate} (A_pre=${aPre}, max=${maxAffected})`, r);
    idx += 1;
  }
  if (args.bernoulli > 0) {
    const b = simulateBernoulli(args.minDeals, args.maxDeals, args.zc, args.bernoulli, args.seed + 100);
    report(`Bernoulli 精确核对（全局，N=${args.bernoulli}）`, b);
  }
  if (failed) process.exitCode = 1;
}

main();
