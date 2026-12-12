/**
 * 序贯常数边界校准 / 蒙特卡洛复核（dev 脚本，不参与 arena CLI）。
 *
 *   npx tsx packages/arena/scripts/calibrate-sequential.ts --arena all --check
 *   npx tsx packages/arena/scripts/calibrate-sequential.ts --arena deal --mc 200000 --seed 1
 *
 * 默认配置：
 *   general  min=10000 step=1000 max=100000  alpha=0.005/方向（双侧整体 1%）
 *   deal     min=2500  step=1000 max=10000   alpha=0.01（单侧 1%）
 *
 * --min/--step/--max/--alpha 覆盖所选竞技场（--arena all 时同时作用于两者）。
 * --mc N 用固定种子模拟计划检查点，打印经验越界率与 MCSE、以及 legacy
 * z=2.576 的越界率；--check 在经验值与目标相差超过 3 MCSE 时以非零码退出
 * （未给 --mc 时默认 200000）。
 */
import {
  calibrateZ, dealCheckpoints, generalArenaCheckpoints,
} from '../src/sequential.js';

const LEGACY_Z = 2.576;

interface ArenaSpec {
  name: 'general' | 'deal';
  sides: 1 | 2;
  alphaOneSided: number;
  checkpoints: number[];
}

interface Args {
  arena: 'general' | 'deal' | 'all';
  min: number | null;
  step: number | null;
  max: number | null;
  alpha: number | null;
  mc: number;
  seed: number;
  check: boolean;
}

function parseArgs(argv: string[]): Args {
  const args: Args = {
    arena: 'all', min: null, step: null, max: null, alpha: null,
    mc: 0, seed: 12345, check: false,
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
      case '--arena': {
        const v = val();
        if (v !== 'general' && v !== 'deal' && v !== 'all') throw new Error(`未知 --arena: ${v}`);
        args.arena = v;
        break;
      }
      case '--min': args.min = parseInt(val(), 10); break;
      case '--step': args.step = parseInt(val(), 10); break;
      case '--max': args.max = parseInt(val(), 10); break;
      case '--alpha': args.alpha = parseFloat(val()); break;
      case '--mc': args.mc = parseInt(val(), 10); break;
      case '--seed': {
        const v = val();
        args.seed = v.startsWith('0x') ? parseInt(v, 16) : parseInt(v, 10);
        break;
      }
      case '--check': args.check = true; break;
      case '-h':
      case '--help':
        console.log('用法: calibrate-sequential.ts [--arena general|deal|all] '
          + '[--min N] [--step N] [--max N] [--alpha A] [--mc N] [--seed S] [--check]');
        process.exit(0);
        break;
      default: throw new Error(`未知参数: ${a}`);
    }
  }
  if (args.check && args.mc === 0) args.mc = 200000;
  if (args.mc < 0) throw new Error('--mc 必须 ≥ 0');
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

function simulate(spec: ArenaSpec, zc: number, trials: number, seed: number): {
  crossed: number;
  legacyCrossed: number;
  mcse: number;
} {
  const rnd = mulberry32(seed);
  const normal = (): number => {
    const u = Math.max(rnd(), 1e-12);
    const v = rnd();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  const pts = spec.checkpoints;
  const twoSided = spec.sides === 2;
  let crossed = 0;
  let legacyCrossed = 0;
  for (let t = 0; t < trials; t++) {
    let z = normal();
    let hit = twoSided ? Math.abs(z) >= zc : z >= zc;
    let legacyHit = twoSided ? Math.abs(z) >= LEGACY_Z : z >= LEGACY_Z;
    for (let k = 1; k < pts.length; k++) {
      const rho = Math.sqrt(pts[k - 1] / pts[k]);
      z = rho * z + Math.sqrt(1 - rho * rho) * normal();
      if (!hit) hit = twoSided ? Math.abs(z) >= zc : z >= zc;
      if (!legacyHit) legacyHit = twoSided ? Math.abs(z) >= LEGACY_Z : z >= LEGACY_Z;
    }
    if (hit) crossed += 1;
    if (legacyHit) legacyCrossed += 1;
  }
  const p = crossed / trials;
  return { crossed: p, legacyCrossed: legacyCrossed / trials, mcse: Math.sqrt(p * (1 - p) / trials) };
}

function specsFor(args: Args): ArenaSpec[] {
  const out: ArenaSpec[] = [];
  const wantGeneral = args.arena === 'general' || args.arena === 'all';
  const wantDeal = args.arena === 'deal' || args.arena === 'all';
  if (wantGeneral) {
    const min = args.min ?? 10000;
    const step = args.step ?? 1000;
    const max = args.max ?? 100000;
    out.push({
      name: 'general',
      sides: 2,
      alphaOneSided: args.alpha ?? 0.005,
      checkpoints: generalArenaCheckpoints(min, step, max, 100),
    });
  }
  if (wantDeal) {
    const min = args.min ?? 2500;
    const step = args.step ?? 1000;
    const max = args.max ?? 10000;
    out.push({
      name: 'deal',
      sides: 1,
      alphaOneSided: args.alpha ?? 0.01,
      checkpoints: dealCheckpoints(min, step, max),
    });
  }
  return out;
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  let failed = false;
  for (const spec of specsFor(args)) {
    const { zc, approximate } = calibrateZ(spec.checkpoints, spec.alphaOneSided);
    const target = spec.alphaOneSided * spec.sides;
    console.log(
      `${spec.name}: min=${spec.checkpoints[0] ?? '-'} max=${spec.checkpoints[spec.checkpoints.length - 1] ?? '-'} `
      + `K=${spec.checkpoints.length} zc=${zc.toFixed(4)} approx=${approximate} `
      + `sides=${spec.sides} alphaOneSided=${spec.alphaOneSided} target=${(target * 100).toFixed(3)}%`,
    );
    if (args.mc > 0) {
      if (spec.checkpoints.length === 0) {
        console.log('  MC: 无检查点，跳过');
        continue;
      }
      const r = simulate(spec, zc, args.mc, args.seed + (spec.name === 'deal' ? 1 : 0));
      const diff = Math.abs(r.crossed - target);
      console.log(
        `  MC N=${args.mc} seed=${args.seed}: crossing=${(r.crossed * 100).toFixed(4)}% `
        + `(MCSE ${(r.mcse * 100).toFixed(4)}%) legacy z=${LEGACY_Z}=${(r.legacyCrossed * 100).toFixed(4)}%`,
      );
      if (args.check && diff > 3 * r.mcse) {
        console.log(`  ❌ 经验越界率与目标相差 ${(diff * 100).toFixed(4)}% > 3 MCSE`);
        failed = true;
      }
    }
  }
  if (failed) process.exitCode = 1;
}

main();
