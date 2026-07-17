import { defineConfig } from 'vitest/config';

// Unit tests target the pure-function core (color/tone math, registry/model integrity,
// auto-enhance, encode, validation). These run in a Node environment — no DOM required.
export default defineConfig({
  resolve: {
    alias: {
      '@': decodeURIComponent(new URL('./src', import.meta.url).pathname),
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'scripts/**/*.test.ts'],
    setupFiles: ['./src/test/setup.ts'],
    coverage: {
      provider: 'v8',
      reportsDirectory: './coverage',
      include: ['src/lib/**', 'src/engine/ops/registry.ts', 'src/engine/ops/presets.ts', 'src/model/**'],
      reporter: ['text-summary', 'html'],
      // A floor (set below current ~82%/90%) so a regression that drops core
      // coverage fails CI rather than landing silently.
      thresholds: {
        statements: 78,
        branches: 85,
        functions: 80,
        lines: 78,
      },
    },
  },
});
