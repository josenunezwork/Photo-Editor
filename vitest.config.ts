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
      // its own surface; the newly included engine/tools/app globs are
      // deliberately ungated this round (see the TODO block).
      processingConcurrency: 1,
      thresholds: {
        '{src/lib/**,src/state/**,src/model/**,src/engine/ops/{registry,presets}.ts}': {
          statements: 78,
          branches: 85,
          functions: 80,
          lines: 78,
        },
        // Initial measured UI coverage is 17.41 statements/lines, 73.78
        // branches, and 43.38 functions. The conservative floor starts a
        // ratchet without pretending the pre-existing UI suite is core-level.
        //
        // Kept as the aggregate backstop, but it is no longer the only UI gate.
        // See the two globs below for why.
        'src/ui/**': {
          statements: 15,
          branches: 70,
          functions: 40,
          lines: 15,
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
          statements: 60,
          branches: 78,
          functions: 70,
          lines: 60,
        },
        // `!(automation)` rather than a hand-listed directory set: a new
        // `src/ui/<thing>/` must be gated the day it appears, not the day
        // someone remembers to add it here.
        'src/ui/!(automation)/**': {
          statements: 34,
          branches: 78,
          functions: 42,
          lines: 34,
        },
        // TODO(owner): set measured floors after the next coverage run.
        // These three globs are reported but ungated on purpose: no coverage
        // run has ever measured them, and inventing a floor would either be a
        // rubber stamp (too low to ratchet) or an instant red build (too high).
        // Run `npm run test:coverage`, read the per-glob numbers, then
        // uncomment each block with the measured value rounded DOWN — the same
        // way the `src/ui/**` floor above was established. Nothing here lowers
        // an existing threshold.
        //
        // 'src/engine/**': {
        //   statements: 0, // TODO(owner): measured floor
        //   branches: 0,   // TODO(owner): measured floor
        //   functions: 0,  // TODO(owner): measured floor
        //   lines: 0,      // TODO(owner): measured floor
        // },
        // 'src/tools/**': {
        //   statements: 0, // TODO(owner): measured floor
        //   branches: 0,   // TODO(owner): measured floor
        //   functions: 0,  // TODO(owner): measured floor
        //   lines: 0,      // TODO(owner): measured floor
        // },
        // 'src/app/**': {
        //   statements: 0, // TODO(owner): measured floor
        //   branches: 0,   // TODO(owner): measured floor
        //   functions: 0,  // TODO(owner): measured floor
        //   lines: 0,      // TODO(owner): measured floor
        // },
      },
    },
  },
});
