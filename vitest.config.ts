import { defineConfig } from 'vitest/config';

// Unit tests target the pure-function core (color/tone math, registry/model integrity,
// auto-enhance, encode, validation). These run in a Node environment — no DOM required.
export default defineConfig({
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
    alias: {
      '@': decodeURIComponent(new URL('./src', import.meta.url).pathname),
    },
  },
  test: {
    environment: 'node',
    include: [
      'src/**/*.test.ts',
      'src/**/*.test.tsx',
      'scripts/**/*.test.ts',
      'tests/e2e/agent-run-live-score.test.ts',
    ],
    setupFiles: ['./src/test/setup.ts'],
    // Headroom above the 5 s default so the sync-archive object-cap test — which
    // zips a >50 MiB high-entropy buffer expressly to defeat compression — clears
    // its slowest path when v8 coverage instrumentation is active under the full
    // suite. Ordinary unit tests run in milliseconds, so this only ever matters
    // for that deliberately-heavy case; it never masks a genuinely hung test.
    testTimeout: 30_000,
    coverage: {
      provider: 'v8',
      reportsDirectory: './coverage',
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
        // and the tools/app layers have 23 more between them. Instrumenting
        // them makes the gap a number instead of an assumption.
        //
        // `src/engine/**` subsumes the two `src/engine/ops/*` entries above,
        // which are kept verbatim (as `src/lib/hosted/**` is) so the existing
        // core threshold glob keeps exactly the file set it gates today.
        'src/engine/**',
        'src/tools/**',
        'src/app/**',
      ],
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
        'src/ui/**': {
          statements: 54,
          branches: 78,
          functions: 58,
          lines: 54,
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
        // IMP58: 34.24 -> 49.45 statements, 42.60 -> 49.13 functions. The gap
        // this split was created to expose — automation nearly twice as well
        // covered as the editor's own UI — has narrowed from 26 points to 12.
        'src/ui/!(automation)/**': {
          statements: 49,
          branches: 79,
          functions: 49,
          lines: 49,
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
        //   src/app/**      76.61        79.31     58.98
        //
        // `src/engine/**` reads low and is not: the uncovered half is the code
        // that needs a real GL context — Compositor 43%, ops/executor 18.8%,
        // LayerStyleRenderer 17.4% — which a Node runner cannot execute at all.
        // What proves that half is `blend.parity.browser.spec.ts`,
        // `lut3d.parity.browser.spec.ts`, and the editor canaries, on a real
        // GPU. Do not chase this number with jsdom stubs; a stub that returns
        // plausible pixels is worse than an honest 64.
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
        'src/app/**': {
          statements: 76,
          branches: 79,
          functions: 58,
          lines: 76,
        },
      },
    },
  },
});
