import { configDefaults, defineConfig } from 'vitest/config';
import { AG_PSD_SOURCE_ALIAS, PAKO_CODEC_ALIAS } from './scripts/psd-package-aliases';
import { resolveCiReporters } from './tests/runner/ci-reporters';
import { withIsolatedSerialProjects } from './tests/runner/isolated-projects';

// Under CI only, swap vitest's default reporter for the dot reporter (plus the
// GitHub annotations reporter vitest would otherwise have appended for us).
// This keeps the main thread's per-update work to the cheapest path vitest
// ships, so a worker's `onTaskUpdate` birpc call is less likely to exceed the
// hard-coded 60 s ceiling that failed an otherwise all-green coverage run.
// `tests/runner/ci-reporters.ts` carries the full reading of the vitest source,
// with file:line. Outside CI this is `undefined` and nothing is set.
const ciReporters = resolveCiReporters();

// Unit tests target the pure-function core (color/tone math, registry/model integrity,
// auto-enhance, encode, validation). These run in a Node environment — no DOM required.
// `VITEST_MAX_WORKERS=<n>` caps the worker pool (default Vitest is availableParallelism() - 1, ~17 on
// this Mac). Unset keeps Vitest's own default, so the landing gate is unchanged. The qualified parallel
// config refuses it on purpose and is not touched.
const maxWorkers = Number(process.env.VITEST_MAX_WORKERS);
const workerCap = Number.isSafeInteger(maxWorkers) && maxWorkers >= 1 ? { maxWorkers } : {};

export default defineConfig(withIsolatedSerialProjects({
  // Mirror the build-identity defines from vite.config.ts so any module that
  // references these globals resolves under the test runner. Tests get inert
  // 'test' sentinels rather than a real git sha.
  define: {
    __APP_VERSION__: JSON.stringify('0.0.0'),
    __BUILD_SHA__: JSON.stringify('test'),
    __AGENT_RUNS__: JSON.stringify(true),
    __LOCAL_AI_COMPANION__: JSON.stringify(true),
    __LOCAL_MCP_INBOX__: JSON.stringify(true),
    // True under test so the ADR 0046 browser-provider modules and their gated
    // UI are reachable by unit tests at all; the artifact-level guarantee is
    // proven by the dist inspector, not by this runner-side sentinel.
    __AGENTIC_PROVIDERS__: JSON.stringify(true),
  },
  resolve: {
    alias: [
      AG_PSD_SOURCE_ALIAS,
      PAKO_CODEC_ALIAS,
      { find: '@', replacement: decodeURIComponent(new URL('./src', import.meta.url).pathname) },
    ],
  },
  test: {
    environment: 'node',
    ...workerCap,
    ...(ciReporters ? { reporters: [...ciReporters] } : {}),
    include: [
      'src/**/*.test.ts',
      'src/**/*.test.tsx',
      'scripts/**/*.test.ts',
      'tests/unit/**/*.test.ts',
    ],
    // Vitest's default `exclude` ends with a tool-config glob,
    // `**/{karma,rollup,webpack,vite,vitest,…}.config.*` — and `vite.config.*`
    // also matches `scripts/vite.config.chunk-policy.test.ts`, the registration
    // test deliberately named after the file it covers. Left excluded, that test would
    // sit in the tree never running — green by absence, which is the precise
    // failure mode it exists to catch. `include` above is an explicit
    // `*.test.ts` allowlist, so dropping the config glob cannot collect a real
    // config file; it only stops hiding tests. Every other default exclusion
    // (node_modules, dist, cypress, dot-directories) is kept verbatim.
    // `*.heavy.test.ts(x)` holds the few full-size cases; only `npm run test:heavy` collects them.
    exclude: [
      ...configDefaults.exclude.filter((pattern) => !pattern.includes('.config.*')),
      ...(process.env.HEAVY_TESTS === '1' ? [] : ['**/*.heavy.test.{ts,tsx}']),
    ],
    setupFiles: ['./src/test/setup.ts'],
    // Headroom above the 5 s default so the sync-archive object-cap test — which
    // zips a >50 MiB high-entropy buffer expressly to defeat compression — clears
    // its slowest path when v8 coverage instrumentation is active under the full
    // suite. Ordinary unit tests run in milliseconds, so this only ever matters
    // for that deliberately-heavy case; it never masks a genuinely hung test.
    // The long tests get three minutes, here and in their own limits: a case that takes 30 s took over 60 on a Mac with
    // many jobs, and a good change was called broken. The limit is there to end a test that hangs, not to measure speed.
    testTimeout: process.env.HEAVY_TESTS === '1' ? 180_000 : 30_000,
    coverage: {
      provider: 'v8',
      reportsDirectory: './.artifacts/coverage',
      // Otherwise one red test hides whether the thresholds below hold.
      reportOnFailure: true,
      include: [
        'src/lib/**',
        'src/lib/hosted/**',
        'src/state/**',
        'src/engine/ops/registry.ts',
        'src/engine/ops/presets.ts',
        'src/model/**',
        'src/ui/**',
        // The rendering engine, the tool layer, and the app coordinators were
        // invisible to the report until now — roughly 18k lines, including the
        // 2.4k-line Compositor. That was *unmeasured*, not unguarded: the
        // engine already ships 19 unit files plus real-browser WebGL canaries,
        // and the tools/runtime layers have 23 more between them. Instrumenting
        // them makes the gap a number instead of an assumption.
        //
        // `src/engine/**` subsumes the two `src/engine/ops/*` entries above,
        // which are kept verbatim (as `src/lib/hosted/**` is) so the existing
        // core threshold glob keeps exactly the file set it gates today.
        'src/engine/**',
        'src/tools/**',
        'src/automationRuntime/**',
      ],
      // `hooks/interactionTypes.ts` is 279 lines of `import type` and `export
      // interface` with ZERO executable code — every importer uses `import
      // type`, so it is erased at compile time and no production path can load
      // it. v8's untested-file backfill nonetheless reports it as 0/279 RAW
      // SOURCE LINES, inflating the `src/ui/!(automation)/**` denominator with
      // statements that cannot be covered by any test that could ever be
      // written. Writing one that imports it to harvest the number would be
      // exactly the coverage-theatre IMP58 finding 1 rules out.
      //
      // Excluding it corrects a measurement artifact, and the floors below are
      // raised by the same amount it gives back, so this buys no free credit:
      // the gate demands at least as many covered statements after as before.
      exclude: ['src/ui/canvas/hooks/interactionTypes.ts'],
      reporter: ['text-summary', 'html'],
      // Keep the established core gate independent from the UI's deliberately
      // newly-instrumented surface. A global threshold would average the two,
      // letting UI coverage dilute the core contract (or making the initial UI
      // rollout impossible to land). Each gated glob below is an aggregate over
      // its own surface. As of IMP58 every instrumented glob is also gated —
      // engine, tools and app included — so "measured" and "guarded" finally
      // mean the same thing here.
      processingConcurrency: 1,
      thresholds: {
        '{src/lib/**,src/state/**,src/model/**,src/engine/ops/{registry,presets}.ts}': {
          statements: 78,
          branches: 85,
          functions: 80,
          lines: 78,
        },
        // The aggregate backstop, kept, but no longer the only UI gate — see the
        // two globs below for why.
        //
        // First measured at 17.41 statements/lines, 73.78 branches, 43.38
        // functions, and floored deliberately low so the ratchet could start
        // without pretending the pre-existing UI suite was core-level.
        // Ratcheted by IMP58 from 15/70/40/15 to the numbers below: eleven
        // components no unit test had ever loaded — LayersPanel (2,460 lines),
        // ToolOptionsBar (2,039), ExportDialog (1,215), the whole of
        // `src/ui/hosted`, and six others, every one at literally 0% — now sit
        // between 82% and 100%. The conservative start has been earned out.
        //
        // IMP59 ratchets this AGAIN, and splits the rule by axis — see the block
        // above `src/ui/!(automation)/**` for why the function axis cannot be
        // ratcheted the same way as the others.
        'src/ui/**': {
          statements: 56,
          branches: 79,
          functions: 60,
          lines: 56,
        },
        // The aggregate above was hiding a real gap, because more than half of
        // `src/ui` is one subsystem. Measured 2026-08-19 (IMP55):
        //
        //   src/ui/**  (261 files)   46.15 stmts  78.48 br  55.55 fn
        //   src/ui/automation/**     60.81        78.32     70.92   (115 files)
        //   everything else          34.24        78.74     42.60   (146 files)
        //
        // Automation is 51.8% of `src/ui` by line count and nearly twice as well
        // covered as the editor's own UI, so the combined figure is carried by
        // it: the canvas, panels, layout, dialogs and hub could fall from 34%
        // to the 15% floor and the single aggregate would still be green. Two
        // globs, each at its own measured floor rounded DOWN, keep one
        // subsystem's coverage from paying for another's.
        //
        // Neither floor is lower than the aggregate it splits.
        'src/ui/automation/**': {
          statements: 61,
          branches: 78,
          functions: 71,
          lines: 61,
        },
        // `!(automation)` rather than a hand-listed directory set: a new
        // `src/ui/<thing>/` must be gated the day it appears, not the day
        // someone remembers to add it here.
        // IMP58: 34.24 -> 49.45 statements, 42.60 -> 49.13 functions.
        // IMP59: 49.45 -> 51.59 statements, 49.13 -> 56.11 functions. The gap
        // this split was created to expose — automation nearly twice as well
        // covered as the editor's own UI — has narrowed from 26 points to 9.
        //
        // ── WHY THE FUNCTION FLOOR IS NOT SET TO THE MEASURED VALUE ──────────
        //
        // Every other axis here is floored at measured-rounded-down, because a
        // statement/line/branch denominator is fixed by the source: a new test
        // can only move the numerator. The FUNCTION denominator is not. Under
        // the v8 provider it GROWS WITH EXECUTION — a component no test has
        // ever rendered contributes a placeholder `fn 0/1`, and the moment a
        // test mounts it, its real closure count enters the denominator. So a
        // render-only test can LOWER this percentage while covering more code.
        //
        // IMP58 floored functions at measured (49.13 -> 49) and that left FIVE
        // net-uncovered functions of headroom across the whole glob. The
        // consequence was not theoretical: it made the next round's obvious
        // work illegal. Mounting `CanvasView` (91 `useCallback` sites),
        // `LayerStylesSection` (~68 closures) or `LayerPositionSection` (~45)
        // would each have reddened the build on arrival, however good the test.
        // IMP59's first round existed largely to dig out of that hole, by
        // covering seven pure modules whose functions were ALREADY in the
        // denominator.
        //
        // Setting this floor to the new measured 56 would put us straight back
        // in the hole — two functions of headroom, and R4 blocked again. So the
        // function floor is deliberately set BELOW measured, leaving a stated
        // budget: 1106/1971 covered, floor 53 => ~62 net-uncovered functions
        // for the next round to spend on mounting something worth mounting.
        //
        // This is not a softer gate. It is the same gate applied to an axis
        // that behaves differently, and it still ratchets: 49 -> 53. If a later
        // round covers what it mounts, raise it again — and if a round wants to
        // spend the budget, that is what the budget is for. What must never
        // happen is lowering it.
        // IMP59 R2-R7: statements 51.59 -> 52.73, ratcheted to 52. That rise is
        // larger than the 0.29 points the `interactionTypes.ts` exclusion above
        // gave back, so the exclusion is fully paid for: this gate now demands
        // more covered statements than it did before the file was excluded.
        //
        // FUNCTIONS DELIBERATELY STAY AT 53 while measuring 55.86 — see the
        // long note above. R4 mounted the AdjustPanel effect stack and the
        // AutomationPanel command surface, and the function figure went DOWN
        // (56.11 -> 55.86) even though both are well covered, because mounting
        // grows the denominator. That is the axis behaving exactly as
        // documented. 1124/2012 against a floor of 53 leaves ~58 net-uncovered
        // functions of budget, which is what `LayerStylesSection` (~68 closures)
        // and `LayerPositionSection` (~45) were explicitly deferred to spend.
        // Ratcheting functions to 55 here would re-block them and undo the
        // reason R0 was run at all.
        'src/ui/!(automation)/**': {
          statements: 52,
          branches: 80,
          functions: 53,
          lines: 52,
        },
        // IMP58 closed the TODO that stood here. These three globs were
        // instrumented but ungated because no coverage run had ever measured
        // them, and inventing a floor would either rubber-stamp (too low to
        // ratchet) or redden the build (too high). Measured 2026-08-21 over the
        // full suite, then rounded DOWN, exactly as the `src/ui/**` floor above
        // was established:
        //
        //   src/engine/**   64.31 stmts  82.82 br  55.44 fn
        //   src/tools/**    92.84        85.78     94.29
        //   src/automationRuntime/**      76.61        79.31     58.98
        //
        // `src/engine/**` reads low and is not: the uncovered half is the code
        // that needs a real GL context — Compositor 43%, ops/executor 18.8%,
        // LayerStyleRenderer 17.4% — which a Node runner cannot execute at all.
        // The retained WebGL Vitest tests request an actual Chromium context.
        // A jsdom stub cannot establish pixel parity.
        'src/engine/**': {
          statements: 64,
          branches: 82,
          functions: 55,
          lines: 64,
        },
        'src/tools/**': {
          statements: 92,
          branches: 85,
          functions: 94,
          lines: 92,
        },
        'src/automationRuntime/**': {
          statements: 76,
          branches: 79,
          functions: 58,
          lines: 76,
        },
      },
    },
  },
}));
