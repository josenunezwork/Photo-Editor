import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildSpeedOptions, terserWorkerCount } from '../vite.config';

describe('buildSpeedOptions', () => {
  it('keeps release options unless GIMPSHOP_FAST_BUILD=1', () => {
    for (const env of [{}, { GIMPSHOP_FAST_BUILD: '0' }, { GIMPSHOP_FAST_BUILD: 'true' }]) {
      expect(buildSpeedOptions(env)).toEqual({
        fast: false,
        minify: 'terser',
        terserOptions: { safari10: false, compress: { passes: 2 }, maxWorkers: terserWorkerCount(undefined) },
        sourcemap: 'hidden',
        reportCompressedSize: false,
      });
    }
  });

  it('skips minify and sourcemaps in fast mode', () => {
    expect(buildSpeedOptions({ GIMPSHOP_FAST_BUILD: '1' })).toEqual({
      fast: true,
      minify: false,
      terserOptions: undefined,
      sourcemap: false,
      reportCompressedSize: false,
    });
  });

  it('build:fast sets the flag and skips the duplicate tsc pass', () => {
    const scripts = (JSON.parse(readFileSync(resolve(import.meta.dirname, '../package.json'), 'utf8')) as { scripts: Record<string, string> }).scripts;
    expect(scripts['build:fast']).toBe('GIMPSHOP_FAST_BUILD=1 node node_modules/vite/bin/vite.js build');
    expect(scripts.build).toBe('node scripts/gate/typecheck.mjs app && node node_modules/vite/bin/vite.js build');
  });
});
