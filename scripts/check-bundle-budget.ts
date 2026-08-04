import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

// Bundle-size budget over the STANDALONE production build's JavaScript.
//
// vite.config.ts's `chunkSizeWarningLimit: 900` only prints a warning — the
// build still exits 0 while an overweight entry chunk sails past it. This
// script turns a size regression into a hard CI failure.
//
// Reconciled 2026-08-04 (IMP13 Lane D), after Lanes A + B split the automation
// library and the editor chrome out of the boot path. Measured on that build
// (`npm run build`, node `gzipSync`, kB = 1000 bytes, matching vite's report):
//   • entry chunk (`assets/index-*.js`):                269.05 kB gzip
//   • boot-critical set (entry + index.html preloads):  455.46 kB gzip
//   • all `dist/assets/*.js` combined:                  953.51 kB gzip across 31 chunks
//
// What each budget means — they answer different questions:
//   • ENTRY fences the hub's cold boot. 340 kB is ~26% above the measured
//     269.05: room for normal churn, red before an eagerly-imported subsystem
//     lands. Lowered from 420 (the pre-split monolith's fence) so the win the
//     splits bought cannot silently erode back.
//   • BOOT fences everything index.html loads before first paint (the entry
//     `<script>` plus every `<link rel="modulepreload">`). This is the figure
//     a user actually waits for; ENTRY alone would miss a regression that
//     merely shuffles weight into a preloaded vendor chunk.
//   • TOTAL fences the whole app, including chunks a hub-only session never
//     executes (editor chrome, automation workspaces, agent runs). RAISED
//     720 → 1050 with the justification the old failure message demanded:
//     the 953 kB sum is what the shipped feature set weighs, IMP13 A + B
//     proved splitting moves bytes between chunks but cannot shrink their sum
//     (943 → 954 across the two lanes), and the boot cost that the 720 figure
//     was really guarding is now guarded directly and more tightly by ENTRY +
//     BOOT. TOTAL exists to catch runaway dependency growth, nothing else.
//
// Shape guard: byte budgets cannot see a single careless `import` that drags a
// split subsystem back into the entry chunk while staying under the cap. The
// entry chunk's sourcemap must therefore contain no sources from the
// directories Lanes A and B evicted.
const KB = 1000;
export const ENTRY_GZIP_BUDGET_BYTES = 340 * KB;
export const BOOT_GZIP_BUDGET_BYTES = 520 * KB;
export const TOTAL_JS_GZIP_BUDGET_BYTES = 1050 * KB;
// NOT the whole of src/lib/automation: canvas pixel ops and the command
// manifest legitimately keep `agent/`, `core/`, `spatial/`, and the two small
// recipe plumbing files (`executionGate`, `editorCommands`) in entry — that is
// the shape Lane A shipped. The prefixes below are the graphs the lanes
// actually evicted.
export const ENTRY_FORBIDDEN_SOURCE_PREFIXES = [
  // IMP13 Lane A: LLM provider protocols load with the lazy AutomationRoot.
  'src/lib/automation/provider/',
  // IMP13 Lane A: procedure/project graphs live in the automation chunks.
  'src/lib/automation/procedure/',
  'src/lib/automation/project/',
  // IMP13 Lane B: the 105 kB recipe catalog is menu-action data, loaded on
  // demand inside MenuBar's callbacks (file-level prefix: recipes.ts).
  'src/lib/automation/recipe/recipes.',
  // IMP13 Lane B: the panel graph loads with the lazy EditorChrome barrel.
  'src/ui/panels/',
] as const;

export interface BundleReport {
  /** File name of the entry chunk referenced by index.html's module `<script>`. */
  entryChunk: string;
  /** gzip byte size of every `dist/assets/*.js` chunk, keyed by file name. */
  chunkGzipBytes: Record<string, number>;
  /**
   * The boot-critical chunk set: the entry chunk plus every JS chunk
   * index.html eagerly references via `<link rel="modulepreload">`.
   */
  bootChunks: string[];
  /**
   * Repo-relative source paths from the entry chunk's sourcemap, for the
   * shape guard. Empty when the sourcemap is missing (which is itself an
   * error — the guard must not silently stop guarding).
   */
  entrySources: string[];
}

export interface BundleBudget {
  entryGzipBytes: number;
  bootGzipBytes: number;
  totalGzipBytes: number;
  /** Directory prefixes that must not appear among the entry chunk's sources. */
  forbiddenEntrySourcePrefixes: readonly string[];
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

  const bootBytes = report.bootChunks.reduce(
    (sum, name) => sum + (report.chunkGzipBytes[name] ?? 0),
    0,
  );
  if (bootBytes > budget.bootGzipBytes) {
    errors.push(
      `Boot-critical JavaScript (entry + ${(report.bootChunks.length - 1).toString()} preloads) is ${kb(
        bootBytes,
      )} gzip, over the ${kb(budget.bootGzipBytes)} budget by ${kb(bootBytes - budget.bootGzipBytes)}.`,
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

  // Shape guard: byte budgets cannot see a careless import re-pinning a split
  // subsystem into entry while staying under the cap.
  if (report.entrySources.length === 0) {
    errors.push(
      `Entry chunk ${report.entryChunk} has no sourcemap sources — the shape guard cannot run. Is the .js.map missing?`,
    );
  } else {
    for (const prefix of budget.forbiddenEntrySourcePrefixes) {
      const offenders = report.entrySources.filter((source) => source.startsWith(prefix));
      if (offenders.length > 0) {
        errors.push(
          `Entry chunk ${report.entryChunk} reaches ${offenders.length.toString()} source file(s) under ${prefix} (split out in IMP13 — a static import has re-pinned it). First: ${offenders[0]}.`,
        );
      }
    }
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

  const bootChunks = [entryChunk];
  const preloadPattern = /<link\b[^>]*\brel=["']modulepreload["'][^>]*\bhref=["']([^"']+\.js)["']/gi;
  for (let match = preloadPattern.exec(indexHtml); match; match = preloadPattern.exec(indexHtml)) {
    bootChunks.push(basename(match[1]));
  }

  const assetsDir = resolve(dist, 'assets');
  const chunkGzipBytes: Record<string, number> = {};
  if (existsSync(assetsDir)) {
    for (const name of readdirSync(assetsDir)) {
      if (!name.endsWith('.js')) continue;
      chunkGzipBytes[name] = gzipSync(readFileSync(resolve(assetsDir, name))).length;
    }
  }

  let entrySources: string[] = [];
  const entryMapPath = resolve(assetsDir, entryChunk + '.map');
  if (existsSync(entryMapPath)) {
    const map = JSON.parse(readFileSync(entryMapPath, 'utf8')) as { sources?: string[] };
    entrySources = (map.sources ?? []).map((source) => source.replace(/^(\.\.\/)+/, ''));
  }

  return { entryChunk, chunkGzipBytes, bootChunks, entrySources };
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
      bootGzipBytes: BOOT_GZIP_BUDGET_BYTES,
      totalGzipBytes: TOTAL_JS_GZIP_BUDGET_BYTES,
      forbiddenEntrySourcePrefixes: ENTRY_FORBIDDEN_SOURCE_PREFIXES,
    };
    const errors = evaluateBundleBudget(report, budget);
    const total = Object.values(report.chunkGzipBytes).reduce((sum, bytes) => sum + bytes, 0);
    const boot = report.bootChunks.reduce(
      (sum, name) => sum + (report.chunkGzipBytes[name] ?? 0),
      0,
    );

    if (errors.length > 0) {
      console.error('Bundle-size budget exceeded:');
      for (const error of errors) console.error(`- ${error}`);
      console.error(
        `\nBudgets: entry <= ${kb(ENTRY_GZIP_BUDGET_BYTES)}, boot <= ${kb(
          BOOT_GZIP_BUDGET_BYTES,
        )}, total <= ${kb(
          TOTAL_JS_GZIP_BUDGET_BYTES,
        )} gzip; entry must not reach ${ENTRY_FORBIDDEN_SOURCE_PREFIXES.join(
          ' or ',
        )}. Split code or, if intentional, change the constants in scripts/check-bundle-budget.ts with justification.`,
      );
      process.exitCode = 1;
    } else {
      console.log(
        `Bundle-size budget OK: entry ${report.entryChunk} ${kb(
          report.chunkGzipBytes[report.entryChunk] ?? 0,
        )}, boot ${kb(boot)}, total ${kb(total)} gzip (budgets ${kb(ENTRY_GZIP_BUDGET_BYTES)} / ${kb(
          BOOT_GZIP_BUDGET_BYTES,
        )} / ${kb(TOTAL_JS_GZIP_BUDGET_BYTES)}); shape guard clean.`,
      );
    }
  }
}

// CLI entrypoint (vite-node scripts/check-bundle-budget.ts). Vitest imports the
// pure evaluator without touching dist/ on disk.
if (!process.env.VITEST) run();
