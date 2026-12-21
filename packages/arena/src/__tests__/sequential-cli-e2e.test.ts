import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '../../../../');
const ARENA_ROOT = path.resolve(HERE, '../..');
// 测试进程的 execArgv 没有 tsx loader，显式复用仓库内 tsx（与 record-e2e 同一套）。
const TSX_PREFLIGHT = path.join(REPO_ROOT, 'node_modules', 'tsx', 'dist', 'preflight.cjs');
const TSX_LOADER = pathToFileURL(path.join(REPO_ROOT, 'node_modules', 'tsx', 'dist', 'loader.mjs')).href;

interface CliResult { code: number; stdout: string; stderr: string }

function runCli(script: string, args: string[]): Promise<CliResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [
      '--require', TSX_PREFLIGHT, '--loader', TSX_LOADER,
      path.join(ARENA_ROOT, 'src', script), ...args,
    ], { cwd: ARENA_ROOT });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString(); });
    child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString(); });
    child.on('error', reject);
    child.on('exit', code => resolve({ code: code ?? -1, stdout, stderr }));
  });
}

function tmpJson(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'poker-seq-e2e-'));
  return path.join(dir, 'result.json');
}

describe('序贯判定 CLI e2e', () => {
  it('综合：JSON 含 meta.significance / history / outcome.decision 字段', async () => {
    const out = tmpJson();
    const r = await runCli('run.ts', [
      '--pairs', '1', '--max-matches', '2', '--step-matches', '2', '--workers', '1',
      '--strategy-a', 'ai-latest', '--strategy-b', 'ai-latest',
      '--skip-follow-verify', '--seed', '0x0000000000000001', '--out', out,
    ]);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain('显著性: 序贯常数边界 zc=');
    expect(r.stdout).toContain('已完赛');
    expect(r.stdout).toContain('leader=');
    expect(r.stdout).toContain('p̂=');

    const doc = JSON.parse(fs.readFileSync(out, 'utf-8'));
    expect(doc.meta.significance.method).toBe('sequential-constant-boundary');
    expect(doc.meta.significance.sides).toBe(2);
    expect(doc.meta.significance.alphaOneSided).toBe(0.005);
    expect(doc.meta.significance.nominalZ).toBe(2.576);
    expect(doc.meta.significance.looks).toBe(1);
    expect(doc.meta.significance.checkpoints).toEqual([2]);
    expect(doc.meta.significance.history).toHaveLength(1);
    expect(doc.meta.significance.history[0].n).toBe(2);
    expect(doc.meta.significance.history[0].scoreA).toBe(1);
    expect(doc.outcome.decisionZ).toBe(doc.meta.significance.zc);
    expect(doc.outcome.looks).toBe(1);
    expect(doc.outcome.nominalZ).toBe(2.576);
    expect(doc.outcome.z).toBe(2.576);

    const seqLine = r.stdout.split('\n').find(l => l.includes('序贯判定:'));
    expect(seqLine).toBeDefined();
    expect(seqLine).not.toContain('leader=');
  }, 180_000);

  it('综合自适应：大 δ 小样本秒级结束，JSON 含 C/p_min/stopReason', async () => {
    const out = tmpJson();
    const r = await runCli('run.ts', [
      '--until-significant', '--pairs', '50', '--step-matches', '100',
      '--min-effect', '0.2', '--workers', '1',
      '--strategy-a', 'ai-latest', '--strategy-b', 'ai-latest',
      '--skip-follow-verify', '--seed', '0x0000000000000001', '--out', out,
    ]);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain('自适应 until-significant');
    expect(r.stdout).toContain('pilot n=100');
    expect(r.stdout).toContain('停止原因:');
    expect(r.stdout).not.toContain('目标调整:');

    const doc = JSON.parse(fs.readFileSync(out, 'utf-8'));
    const sig = doc.meta.significance;
    expect(sig.mode).toBe('adaptive-until-significant');
    expect(sig.minEffect).toBe(0.2);
    expect(sig.pMin).toBeCloseTo(0.7, 12);
    expect(sig.cap).toBe(100);
    expect(sig.looks).toBe(1);
    expect(sig.possibleCheckpoints).toEqual({ first: 100, last: 100, step: 100, count: 1 });
    expect(sig.pilot.n).toBe(100);
    expect(sig.futility.rate).toBeCloseTo(0.7, 12);
    expect(sig.futility.triggered).toBe(true);
    expect(sig.history).toHaveLength(1);
    expect(sig.history[0].n).toBe(100);
    expect(doc.meta.minMatches).toBe(100);
    expect(doc.meta.maxMatches).toBe(100);
    expect(doc.outcome.stopReason).toBe('futility-rate');
    expect(doc.outcome.cap).toBe(100);
    expect(doc.outcome.pMin).toBeCloseTo(0.7, 12);
    expect(doc.outcome.looksTested).toBe(1);
    expect(doc.outcome.verdict).toContain('无法分辨');
  }, 180_000);

  it('自适应模式拒绝 --max-matches', async () => {
    const r = await runCli('run.ts', [
      '--until-significant', '--pairs', '50', '--max-matches', '2000',
      '--workers', '1', '--strategy-a', 'ai-latest', '--strategy-b', 'ai-latest',
      '--skip-follow-verify', '--seed', '0x0000000000000001', '--no-json',
    ]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain('自适应模式的 C 由 --min-effect 反解');
  }, 60_000);

  it('发牌自适应：大 δ 小样本，JSON 含 C/p_min/stopReason', async () => {
    const out = tmpJson();
    const r = await runCli('deal-run.ts', [
      '--until-significant', '--min-deals', '25', '--step-deals', '25',
      '--min-effect', '0.2', '--level', '2', '--declarer-seats', '0', '--workers', '1',
      '--strategy-a', 'ai-latest', '--strategy-b', 'ai-latest',
      '--skip-follow-verify', '--seed', '0x0000000000000001', '--out', out,
    ]);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain('自适应 until-significant');
    expect(r.stdout).toContain('停止原因:');

    const doc = JSON.parse(fs.readFileSync(out, 'utf-8'));
    const sig = doc.meta.significance;
    expect(sig.mode).toBe('adaptive-until-significant');
    expect(sig.minEffect).toBe(0.2);
    expect(sig.pMin).toBeCloseTo(0.7, 12);
    expect(sig.cap).toBe(50);
    expect(sig.looks).toBe(2);
    expect(sig.possibleCheckpoints).toEqual({ first: 25, last: 50, step: 25, count: 2 });
    expect(sig.pilot.n).toBe(25);
    expect(doc.meta.minDeals).toBe(25);
    expect(doc.meta.maxDeals).toBe(50);
    expect(doc.outcome.cap).toBe(50);
    expect(['futility-rate', 'adaptive-max', 'cap', 'significant']).toContain(doc.outcome.stopReason);
    expect([25, 50]).toContain(doc.stats.acceptedDeals);
  }, 300_000);

  it('发牌自适应模式拒绝 probe', async () => {
    const r = await runCli('deal-run.ts', [
      '--until-significant', '--min-deals', '25', '--probe-module', '/nonexistent.js',
      '--workers', '1', '--strategy-a', 'ai-latest', '--strategy-b', 'ai-latest',
      '--no-json', '--seed', '0x0000000000000001',
    ]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain('probe 第一版不支持自适应');
  }, 60_000);

  it('deal：JSON 含单侧序贯字段与 history；报告标名义', async () => {
    const out = tmpJson();
    const r = await runCli('deal-run.ts', [
      '--min-deals', '25', '--step-deals', '25', '--max-deals', '25',
      '--level', '2', '--declarer-seats', '0', '--workers', '1',
      '--strategy-a', 'ai-latest', '--strategy-b', 'ai-latest',
      '--skip-follow-verify', '--seed', '0x0000000000000001', '--out', out,
    ]);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain('显著性: 序贯常数边界 zc=');
    expect(r.stdout).toContain('单侧 99% 下界（名义）');
    expect(r.stdout).toContain('序贯判据:');
    expect(r.stdout).toContain('99%显著性（名义）');
    expect(r.stdout).toContain('leader=');

    const doc = JSON.parse(fs.readFileSync(out, 'utf-8'));
    expect(doc.meta.significance.method).toBe('sequential-constant-boundary');
    expect(doc.meta.significance.sides).toBe(1);
    expect(doc.meta.significance.alphaOneSided).toBe(0.01);
    expect(doc.meta.significance.nominalZ).toBe(2.3263);
    expect(doc.meta.significance.looks).toBe(1);
    expect(doc.meta.significance.checkpoints).toEqual([25]);
    expect(doc.meta.significance.history).toHaveLength(1);
    expect(doc.meta.significance.history[0].n).toBe(25);
    expect(doc.meta.significance.history[0].scoreA).toBe(12.5);
    expect(doc.meta.significance.history[0].probe).toBeNull();
    expect(doc.outcome.decisionZ).toBe(doc.meta.significance.zc);
    expect(doc.outcome.looks).toBe(1);
    expect(doc.outcome.nominalZ).toBe(2.3263);
    expect(doc.outcome.sides).toBe(1);
    expect(doc.stats.acceptedDeals).toBe(25);
  }, 300_000);

  it('发牌 CLI 校验：min/max 必须整除 step；已删除 probe 参数报未知；默认 min=3000', async () => {
    const r1 = await runCli('deal-run.ts', ['--min-deals', '2500', '--no-json', '--seed', '0x1']);
    expect(r1.code).toBe(1);
    expect(r1.stderr).toContain('--min-deals');
    expect(r1.stderr).toContain('整数倍');
    const r2 = await runCli('deal-run.ts', [
      '--min-deals', '3000', '--max-deals', '3500', '--no-json', '--seed', '0x1',
    ]);
    expect(r2.code).toBe(1);
    expect(r2.stderr).toContain('--max-deals');
    expect(r2.stderr).toContain('整数倍');
    const r3 = await runCli('deal-run.ts', [
      '--probe-affected-rate', '0.1', '--no-json', '--seed', '0x1',
    ]);
    expect(r3.code).toBe(1);
    expect(r3.stderr).toContain('未知参数');
    expect(r3.stderr).toContain('--probe-affected-rate');
    const r4 = await runCli('deal-run.ts', ['--max-deals', '2000', '--no-json', '--seed', '0x1']);
    expect(r4.code).toBe(1);
    expect(r4.stderr).toContain('--min-deals（3000）');
  }, 60_000);

  it('发牌 probe 固定预算 e2e：min-deals 处估算单次检查、报告口径与 JSON meta', async () => {
    const out = tmpJson();
    const r = await runCli('deal-run.ts', [
      '--min-deals', '25', '--step-deals', '25', '--max-deals', '25',
      '--level', '2', '--declarer-seats', '0', '--workers', '1',
      '--strategy-a', 'ai-latest', '--strategy-b', 'ai-1122',
      '--probe-module', 'src/__tests__/fixtures/probe-fixture.mjs',
      '--no-skip-legs', '--probe-check', '0', '--skip-follow-verify',
      '--seed', '0x0000000000000001', '--out', out,
    ]);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain('probe 预算: s=');
    expect(r.stdout).toContain('min-deals 处确定');
    expect(r.stdout).toContain('主结论（报告口径：probe·受影响发牌）');
    expect(r.stdout).toContain('全场景数据（全样本，仅供参考）');
    expect(r.stdout).toContain('probe 统计（判据：受影响发牌）');
    const doc = JSON.parse(fs.readFileSync(out, 'utf-8'));
    const b = doc.meta.probeBudget;
    expect(b.fixedBudget).toBe(true);
    expect(b.singleBoundaryCheck).toBe(true);
    expect(b.inert).toBe(false);
    expect(b.s).toBeGreaterThan(0);
    expect(b.aPre).toBeGreaterThan(0);
    expect(b.maxAffected).toBe(b.aPre);
    expect(b.looks).toBe(1);
    expect(b.checkpoints).toEqual([b.aPre]);
    expect(b).not.toHaveProperty('affectedRate');
    expect(b).not.toHaveProperty('stepAffectedSource');
    expect(doc.meta.probeSignificance.looks).toBe(1);
    expect(doc.meta.probeSignificance.zc).toBeCloseTo(2.3263, 3);
    expect(doc.meta.probeSignificance.testedLooks).toBe(1);
    expect(doc.outcome.reportScope).toBe('probe');
    expect(['probe-positive', 'probe-harmful', 'probe-affected-cap'])
      .toContain(doc.outcome.stopTrigger);
    expect(doc.probe.dealSignificance.looks).toBe(1);
    expect(doc.stats.acceptedDeals).toBe(25);
  }, 180_000);

  it('发牌 probe s=0 e2e：A==B 无改牌，min-deals 处立即停止（probe-inert）', async () => {
    const out = tmpJson();
    const r = await runCli('deal-run.ts', [
      '--min-deals', '25', '--step-deals', '25', '--max-deals', '25',
      '--level', '2', '--declarer-seats', '0', '--workers', '1',
      '--strategy-a', 'ai-latest', '--strategy-b', 'ai-latest',
      '--probe-module', 'src/__tests__/fixtures/probe-fixture.mjs',
      '--no-skip-legs', '--probe-check', '0', '--skip-follow-verify',
      '--seed', '0x0000000000000001', '--out', out,
    ]);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain('probe 预算: s=0');
    expect(r.stdout).toContain('主结论（报告口径：probe·受影响发牌）: s=0：前 25 副无/几乎无实际改牌，提前停止');
    const doc = JSON.parse(fs.readFileSync(out, 'utf-8'));
    expect(doc.meta.probeBudget.inert).toBe(true);
    expect(doc.meta.probeBudget.s).toBe(0);
    expect(doc.meta.probeBudget.aPre).toBe(0);
    expect(doc.meta.probeBudget.checkpoints).toEqual([]);
    expect(doc.outcome.stopTrigger).toBe('probe-inert');
    expect(doc.outcome.reportScope).toBe('probe');
    expect(doc.meta.significance.history).toEqual([]);
    expect(doc.stats.acceptedDeals).toBe(25);
  }, 180_000);
});
