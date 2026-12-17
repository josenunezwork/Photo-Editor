// Measured minifier trial: builds the app once per run with each minifier into scratch out dirs under .tmp/ and
// prints minify-stage seconds, total build seconds, raw and gzip bytes per boot chunk, and the boot total against
// the bundle-budget ceiling. A trial, not a switch: vite.config.ts is never edited. The minifier is chosen with
// Vite's own `--minify <name>` CLI flag, which overrides the config; the scratch dir comes from the config's
// `GIMPSHOP_BUILD_OUT_DIR`. The default build (terser, passes: 2) is the control.
//
//   vite-node scripts/bench/minifierTrial.ts [--runs 3] [--variants terser,esbuild,none] [--keep] [--oxc]
//
// The minify stage is the difference between a minified build and the `none` build (no minify at all), because the
// config has no per-stage timer. `--oxc` adds one attempt with rolldown-vite 7.3.1 (record-only: it fails on worker
// bundles today, so the trial prints its exit code and the last error line instead of numbers).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';

export const TRIAL_VARIANTS = ['terser', 'esbuild', 'none'] as const;
export type TrialVariant = (typeof TRIAL_VARIANTS)[number];
export const TRIAL_BASELINE_VARIANT = 'terser' satisfies TrialVariant;
export const DEFAULT_TRIAL_RUNS = 3;
/**
 * The Vite the release build uses (`npm run build` runs this file). Not `node_modules/.bin/vite`: in this repo that
 * symlink can point at rolldown-vite, which is not the release bundler.
 */
export const VITE_BIN = 'node_modules/vite/bin/vite.js';
const BUILD_TIMEOUT_MS = 15 * 60_000;
const OXC_TIMEOUT_MS = 4 * 60_000;
/** Scratch root for the trial's out dirs. `.tmp/` is the only git-ignored scratch folder. */
export const TRIAL_ROOT = '.tmp/minifier-trial';

export interface TrialArgs {
  readonly runs: number;
  readonly variants: readonly TrialVariant[];
  readonly keep: boolean;
  readonly oxc: boolean;
}

export function parseTrialArgs(argv: readonly string[]): TrialArgs {
  let runs = DEFAULT_TRIAL_RUNS;
  let variants: readonly TrialVariant[] = TRIAL_VARIANTS;
  let keep = false;
  let oxc = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '--runs') {
      const value = Number(argv[++i]);
      if (!Number.isInteger(value) || value < 1 || value > 9) throw new Error('--runs takes a whole number from 1 to 9');
      runs = value;
    } else if (arg === '--variants') {
      const names = (argv[++i] ?? '').split(',').filter(Boolean);
      const bad = names.filter((name) => !(TRIAL_VARIANTS as readonly string[]).includes(name));
      if (names.length === 0 || bad.length > 0) throw new Error(`--variants takes a comma list of ${TRIAL_VARIANTS.join(', ')}`);
      variants = names as TrialVariant[];
    } else if (arg === '--keep') keep = true;
    else if (arg === '--oxc') oxc = true;
    else throw new Error(`unknown argument ${arg}`);
  }
  return { runs, variants, keep, oxc };
}

/** The `vite build` arguments that pick a minifier for one variant. Terser is the config's own default: no flag. */
export function minifyFlagFor(variant: TrialVariant): readonly string[] {
  if (variant === 'terser') return [];
  return ['--minify', variant === 'none' ? 'false' : variant];
}

export function outDirFor(variant: string, run: number): string {
  return `${TRIAL_ROOT}/${variant}-${run}`;
}

export function median(values: readonly number[]): number {
  if (values.length === 0) throw new Error('median of nothing');
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export interface BootMetrics {
  readonly rawBytes: number;
  readonly gzipBytes: number;
  readonly perChunk: Readonly<Record<string, { raw: number; gzip: number }>>;
}

export interface VariantRun {
  readonly variant: TrialVariant;
  readonly run: number;
  readonly buildSeconds: number;
  readonly exitCode: number;
  readonly boot: BootMetrics | null;
  /** Exit code and first failure line of `check-bundle-budget.ts` on this dist, or null when it did not run. */
  readonly budget: { exitCode: number; firstFailure: string | null } | null;
}

export interface VariantSummary {
  readonly variant: TrialVariant;
  readonly runs: number;
  readonly totalSeconds: number;
  /** Median total minus the median `none` total; null for `none` itself or when `none` was not run. */
  readonly minifySeconds: number | null;
  readonly bootRaw: number | null;
  readonly bootGzip: number | null;
  readonly budgetOk: boolean | null;
}

export function summarize(results: readonly VariantRun[]): VariantSummary[] {
  const ok = results.filter((r) => r.exitCode === 0);
  const names = [...new Set(ok.map((r) => r.variant))];
  const medianTotal = (variant: TrialVariant) => median(ok.filter((r) => r.variant === variant).map((r) => r.buildSeconds));
  const noneTotal = names.includes('none') ? medianTotal('none') : null;
  return names.map((variant) => {
    const rows = ok.filter((r) => r.variant === variant);
    const boots = rows.map((r) => r.boot).filter((b): b is BootMetrics => b !== null);
    const budgets = rows.map((r) => r.budget).filter((b): b is NonNullable<VariantRun['budget']> => b !== null);
    const total = medianTotal(variant);
    return {
      variant,
      runs: rows.length,
      totalSeconds: total,
      minifySeconds: variant === 'none' || noneTotal === null ? null : Math.max(0, total - noneTotal),
      bootRaw: boots.length > 0 ? median(boots.map((b) => b.rawBytes)) : null,
      bootGzip: boots.length > 0 ? median(boots.map((b) => b.gzipBytes)) : null,
      budgetOk: budgets.length > 0 ? budgets.every((b) => b.exitCode === 0) : null,
    };
  });
}

const kb = (bytes: number | null): string => (bytes === null ? 'n/a' : `${(bytes / 1000).toFixed(2)} kB`);
const secs = (value: number | null): string => (value === null ? 'n/a' : value.toFixed(1));
const signed = (value: number | null, base: number | null, digits = 2): string => {
  if (value === null || base === null) return 'n/a';
  const delta = (value - base) / 1000;
  return `${delta >= 0 ? '+' : ''}${delta.toFixed(digits)} kB (${(((value - base) / base) * 100).toFixed(2)}%)`;
};

/** The printed table: one row per variant, medians over its runs, boot bytes against the terser control and the ceiling. */
export function formatTrialTable(summaries: readonly VariantSummary[], bootCeilingGzip: number): string {
  const control = summaries.find((s) => s.variant === TRIAL_BASELINE_VARIANT) ?? null;
  const header = ['variant', 'runs', 'total s', 'minify s', 'boot raw', 'boot gzip', 'gzip vs terser', 'vs 950 kB cap', 'budget'];
  const rows = summaries.map((s) => [
    s.variant,
    String(s.runs),
    secs(s.totalSeconds),
    secs(s.minifySeconds),
    kb(s.bootRaw),
    kb(s.bootGzip),
    s.variant === TRIAL_BASELINE_VARIANT ? 'control' : signed(s.bootGzip, control?.bootGzip ?? null),
    s.bootGzip === null ? 'n/a' : `${((bootCeilingGzip - s.bootGzip) / 1000).toFixed(2)} kB headroom`,
    s.budgetOk === null ? 'not run' : s.budgetOk ? 'PASS' : 'FAIL',
  ]);
  const widths = header.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i]!.length)));
  const line = (cells: readonly string[]) => cells.map((c, i) => c.padEnd(widths[i]!)).join('  ').trimEnd();
  return [line(header), line(widths.map((w) => '-'.repeat(w))), ...rows.map(line)].join('\n');
}

/** Refuses any path that reaches a held-out or photo-fixture folder; the trial never reads photos. */
export function refuseHeldOutPath(path: string): string {
  if (/holdout|heldout|tests[\\/]fixtures[\\/]photos/iu.test(path)) throw new Error(`refusing path ${path}`);
  return path;
}

// ── world: builds, measurements, budget check ───────────────────────────────────────────────────────────────

function lastLines(text: string, count: number): string {
  return text.trim().split('\n').slice(-count).join('\n');
}

async function measureBoot(repoRoot: string, outDir: string): Promise<BootMetrics> {
  // check-bundle-budget.ts runs its CLI on import unless VITEST is set; set it only for this import.
  const had = process.env.VITEST;
  process.env.VITEST = '1';
  const budget = await import('../check-bundle-budget');
  if (had === undefined) delete process.env.VITEST;
  const dist = resolve(repoRoot, refuseHeldOutPath(outDir));
  const report = budget.readBundleReport(dist);
  const perChunk: Record<string, { raw: number; gzip: number }> = {};
  let rawBytes = 0;
  let gzipBytes = 0;
  for (const name of report.bootChunks) {
    const bytes = readFileSync(resolve(dist, 'assets', name));
    perChunk[name] = { raw: bytes.length, gzip: budget.measureGzipBytes(bytes) };
    rawBytes += bytes.length;
    gzipBytes += perChunk[name]!.gzip;
  }
  return { rawBytes, gzipBytes, perChunk };
}

function runBudgetCheck(repoRoot: string, outDir: string): { exitCode: number; firstFailure: string | null } {
  const result = spawnSync('npx', ['vite-node', 'scripts/check-bundle-budget.ts', outDir], { cwd: repoRoot, encoding: 'utf8', maxBuffer: 64 << 20 });
  const text = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
  const failure = /^- .+$/mu.exec(text)?.[0] ?? null;
  return { exitCode: result.status ?? 1, firstFailure: failure };
}

function build(repoRoot: string, variant: TrialVariant, outDir: string): { seconds: number; exitCode: number; tail: string } {
  rmSync(resolve(repoRoot, outDir), { recursive: true, force: true });
  const start = performance.now();
  const result = spawnSync('node', [VITE_BIN, 'build', ...minifyFlagFor(variant)], {
    cwd: repoRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: BUILD_TIMEOUT_MS,
    maxBuffer: 256 << 20,
    env: { ...process.env, GIMPSHOP_BUILD_OUT_DIR: outDir },
  });
  return { seconds: (performance.now() - start) / 1000, exitCode: result.status ?? 1, tail: lastLines(`${result.stdout ?? ''}\n${result.stderr ?? ''}`, 6) };
}

/** One record-only rolldown-vite attempt; prints the exit code and the last output lines. */
function oxcAttempt(repoRoot: string): void {
  const entry = 'node_modules/rolldown-vite/bin/vite.js';
  if (!existsSync(resolve(repoRoot, entry))) {
    console.log('oxc: rolldown-vite is not installed; nothing to try.');
    return;
  }
  const outDir = `${TRIAL_ROOT}/oxc-1`;
  rmSync(resolve(repoRoot, outDir), { recursive: true, force: true });
  const start = performance.now();
  const result = spawnSync('node', [entry, 'build', '--minify', 'oxc'], {
    cwd: repoRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: OXC_TIMEOUT_MS,
    maxBuffer: 256 << 20,
    env: { ...process.env, GIMPSHOP_BUILD_OUT_DIR: outDir },
  });
  const seconds = ((performance.now() - start) / 1000).toFixed(1);
  console.log(`oxc (rolldown-vite 7.3.1): exit ${String(result.status)} (signal ${String(result.signal)}) after ${seconds} s`);
  console.log(lastLines(`${result.stdout ?? ''}\n${result.stderr ?? ''}`, 8));
}

async function main(): Promise<void> {
  const args = parseTrialArgs(process.argv.slice(2));
  const repoRoot = resolve(import.meta.dirname, '..', '..');
  mkdirSync(resolve(repoRoot, TRIAL_ROOT), { recursive: true });
  const results: VariantRun[] = [];
  // Interleave the variants per round so machine drift hits every variant alike.
  for (let run = 1; run <= args.runs; run += 1) {
    for (const variant of args.variants) {
      const outDir = outDirFor(variant, run);
      const built = build(repoRoot, variant, outDir);
      console.error(`run ${run} ${variant}: exit ${built.exitCode}, ${built.seconds.toFixed(1)} s`);
      if (built.exitCode !== 0) console.error(built.tail);
      let boot: BootMetrics | null = null;
      let budget: VariantRun['budget'] = null;
      if (built.exitCode === 0 && variant !== 'none') {
        boot = await measureBoot(repoRoot, outDir);
        budget = runBudgetCheck(repoRoot, outDir);
      }
      results.push({ variant, run, buildSeconds: built.seconds, exitCode: built.exitCode, boot, budget });
      if (!args.keep) rmSync(resolve(repoRoot, outDir), { recursive: true, force: true });
    }
  }
  const budgetModule = await (async () => {
    process.env.VITEST = '1';
    try {
      return await import('../check-bundle-budget');
    } finally {
      delete process.env.VITEST;
    }
  })();
  console.log(formatTrialTable(summarize(results), budgetModule.BOOT_HARD_CEILING_GZIP_BYTES));
  for (const r of results.filter((x) => x.budget && x.budget.exitCode !== 0)) {
    console.log(`budget ${r.variant} run ${r.run}: ${r.budget!.firstFailure ?? 'failed'}`);
  }
  console.log('\nper-run seconds:');
  for (const variant of args.variants) {
    console.log(`  ${variant}: ${results.filter((r) => r.variant === variant).map((r) => r.buildSeconds.toFixed(1)).join(', ')}`);
  }
  if (args.oxc) oxcAttempt(repoRoot);
}

if (!process.env.VITEST) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
