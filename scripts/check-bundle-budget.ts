import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

// Bundle-size budget over the STANDALONE production build's JavaScript.
//
// vite.config.ts's `chunkSizeWarningLimit: 900` only prints a warning — the
// build still exits 0 while the 1,463 kB entry chunk sails past it. This
// script turns a size regression into a hard CI failure.
//
// Measured baseline (`npm run build`, vite v6, node `gzipSync` which matches
// vite's reported gzip to the hundredth of a kB):
//   • entry chunk (`assets/index-*.js`): 383.52 kB gzip
//   • all `dist/assets/*.js` combined:   657.17 kB gzip
//
// The budgets below sit ~10% above that baseline: enough headroom to absorb
// normal churn, tight enough that an accidental regression (e.g. an eager
// import that drags a heavy library into the entry chunk) fails the build.
//
// NOTE: the task that introduced this script proposed a 640 kB total budget
// against a stale "~578 kB" baseline; the real standalone build is 657 kB, so
// the total budget is set above today's genuine measurement instead.
//
// LOWER THESE once the automation-panel code-split lands and shrinks the entry
// chunk. The headroom exists to fence in today's monolith, not to bless
// further growth.
const KB = 1000;
export const ENTRY_GZIP_BUDGET_BYTES = 420 * KB;
export const TOTAL_JS_GZIP_BUDGET_BYTES = 720 * KB;

export interface BundleReport {
  /** File name of the entry chunk referenced by index.html's module `<script>`. */
  entryChunk: string;
  /** gzip byte size of every `dist/assets/*.js` chunk, keyed by file name. */
  chunkGzipBytes: Record<string, number>;
}

export interface BundleBudget {
  entryGzipBytes: number;
  totalGzipBytes: number;
}

const kb = (bytes: number): string => `${(bytes / KB).toFixed(2)} kB`;

/**
 * Pure budget evaluation: given the gzip sizes of each JS chunk and which one
 * is the entry, return a list of human-readable budget violations (empty when
 * everything is within budget).
 */
export function evaluateBundleBudget(report: BundleReport, budget: BundleBudget): string[] {
  const errors: string[] = [];
  const chunks = Object.entries(report.chunkGzipBytes);

  if (chunks.length === 0) {
    errors.push('No JavaScript chunks were found in dist/assets — did the build run?');
    return errors;
  }

  const entryBytes = report.chunkGzipBytes[report.entryChunk];
  if (entryBytes === undefined) {
    errors.push(
      `Entry chunk "${report.entryChunk}" (from index.html) is missing from dist/assets.`,
    );
  } else if (entryBytes > budget.entryGzipBytes) {
    errors.push(
      `Entry chunk ${report.entryChunk} is ${kb(entryBytes)} gzip, over the ${kb(
        budget.entryGzipBytes,
      )} budget by ${kb(entryBytes - budget.entryGzipBytes)}.`,
    );
  }

  const totalBytes = chunks.reduce((sum, [, bytes]) => sum + bytes, 0);
  if (totalBytes > budget.totalGzipBytes) {
    errors.push(
      `Total JavaScript is ${kb(totalBytes)} gzip across ${chunks.length.toString()} chunks, over the ${kb(
        budget.totalGzipBytes,
      )} budget by ${kb(totalBytes - budget.totalGzipBytes)}.`,
    );
  }

  return errors;
}

function readBundleReport(dist: string): BundleReport {
  const indexHtml = readFileSync(resolve(dist, 'index.html'), 'utf8');
  const entryMatch = /<script\b[^>]*\bsrc=["']([^"']+\.js)["']/i.exec(indexHtml);
  if (!entryMatch) {
    throw new Error('Could not find the entry module <script> tag in dist/index.html.');
  }
  const entryChunk = basename(entryMatch[1]);

  const assetsDir = resolve(dist, 'assets');
  const chunkGzipBytes: Record<string, number> = {};
  if (existsSync(assetsDir)) {
    for (const name of readdirSync(assetsDir)) {
      if (!name.endsWith('.js')) continue;
      chunkGzipBytes[name] = gzipSync(readFileSync(resolve(assetsDir, name))).length;
    }
  }

  return { entryChunk, chunkGzipBytes };
}

function run(): void {
  const dist = resolve(import.meta.dirname, '..', 'dist');
  if (!existsSync(dist)) {
    console.error('dist/ not found — run `npm run build` before checking the bundle budget.');
    process.exitCode = 1;
  } else {
    const report = readBundleReport(dist);
    const budget: BundleBudget = {
      entryGzipBytes: ENTRY_GZIP_BUDGET_BYTES,
      totalGzipBytes: TOTAL_JS_GZIP_BUDGET_BYTES,
    };
    const errors = evaluateBundleBudget(report, budget);
    const total = Object.values(report.chunkGzipBytes).reduce((sum, bytes) => sum + bytes, 0);

    if (errors.length > 0) {
      console.error('Bundle-size budget exceeded:');
      for (const error of errors) console.error(`- ${error}`);
      console.error(
        `\nBudgets: entry <= ${kb(ENTRY_GZIP_BUDGET_BYTES)}, total <= ${kb(
          TOTAL_JS_GZIP_BUDGET_BYTES,
        )} gzip. Split code or, if intentional, raise the constants in scripts/check-bundle-budget.ts with justification.`,
      );
      process.exitCode = 1;
    } else {
      console.log(
        `Bundle-size budget OK: entry ${report.entryChunk} ${kb(
          report.chunkGzipBytes[report.entryChunk] ?? 0,
        )}, total ${kb(total)} gzip (budgets ${kb(ENTRY_GZIP_BUDGET_BYTES)} / ${kb(
          TOTAL_JS_GZIP_BUDGET_BYTES,
        )}).`,
      );
    }
  }
}

// CLI entrypoint (vite-node scripts/check-bundle-budget.ts). Vitest imports the
// pure evaluator without touching dist/ on disk.
if (!process.env.VITEST) run();
