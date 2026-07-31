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
    __LOCAL_AGENT_RUNS__: JSON.stringify(true),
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
      ],
      reporter: ['text-summary', 'html'],
      // Keep the established core gate independent from the UI's deliberately
      // newly-instrumented surface. A global threshold would average the two,
      // letting UI coverage dilute the core contract (or making the initial UI
      // rollout impossible to land). Every included source file belongs to one
      // of these aggregate glob gates.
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
        'src/ui/**': {
          statements: 15,
          branches: 70,
          functions: 40,
          lines: 15,
        },
      },
    },
  },
});
