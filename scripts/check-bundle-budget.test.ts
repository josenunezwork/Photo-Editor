import { describe, expect, it } from 'vitest';

import {
  type BundleBudget,
  type BundleReport,
  BOOT_GZIP_BUDGET_BYTES,
  ENTRY_FORBIDDEN_SOURCE_PREFIXES,
  ENTRY_GZIP_BUDGET_BYTES,
  TOTAL_JS_GZIP_BUDGET_BYTES,
  evaluateBundleBudget,
} from './check-bundle-budget';

const KB = 1000;

const budget: BundleBudget = {
  entryGzipBytes: 420 * KB,
  bootGzipBytes: 620 * KB,
  totalGzipBytes: 720 * KB,
  forbiddenEntrySourcePrefixes: ['src/lib/automation/', 'src/ui/panels/'],
};

/** A minimal in-budget report the failure cases below perturb one axis at a time. */
function cleanReport(overrides: Partial<BundleReport> = {}): BundleReport {
  return {
    entryChunk: 'index-abc.js',
    chunkGzipBytes: {
      'index-abc.js': 383 * KB,
      'vendor-def.js': 200 * KB,
    },
    bootChunks: ['index-abc.js', 'vendor-def.js'],
    entrySources: ['src/main.tsx', 'src/ui/layout/AppShell.tsx'],
    ...overrides,
  };
}

describe('evaluateBundleBudget', () => {
  it('passes when the entry, boot set, and total are under budget', () => {
    expect(evaluateBundleBudget(cleanReport(), budget)).toEqual([]);
  });

  it('passes when every metric sits exactly at its budget', () => {
    const report = cleanReport({
      chunkGzipBytes: {
        'index-abc.js': 420 * KB,
        'vendor-def.js': 200 * KB,
        'lazy-ghi.js': 100 * KB,
      },
    });
    // 420 entry == entry budget; 620 boot == boot budget; 720 total == total
    // budget. Every boundary is inclusive.
    expect(evaluateBundleBudget(report, budget)).toEqual([]);
  });

  it('fails when the entry chunk is over budget', () => {
    const report = cleanReport({
      chunkGzipBytes: { 'index-abc.js': 421 * KB },
      bootChunks: ['index-abc.js'],
    });
    const errors = evaluateBundleBudget(report, budget);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('Entry chunk');
    expect(errors[0]).toContain('over');
  });

  it('fails when the preloaded boot set is over budget even though the entry is fine', () => {
    const report = cleanReport({
      chunkGzipBytes: {
        'index-abc.js': 300 * KB,
        'vendor-def.js': 200 * KB,
        'engine-ghi.js': 200 * KB,
      },
      bootChunks: ['index-abc.js', 'vendor-def.js', 'engine-ghi.js'],
    });
    const errors = evaluateBundleBudget(report, budget);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('Boot-critical');
    expect(errors[0]).toContain('2 preloads');
  });

  it('ignores lazy chunks when weighing the boot set', () => {
    const report = cleanReport({
      chunkGzipBytes: {
        'index-abc.js': 300 * KB,
        'vendor-def.js': 200 * KB,
        // Heavier than the whole boot budget, but loaded on demand.
        'EditorChrome-xyz.js': 700 * KB,
      },
      bootChunks: ['index-abc.js', 'vendor-def.js'],
    });
    // Loosen only the total budget so this test isolates the boot metric.
    const errors = evaluateBundleBudget(report, { ...budget, totalGzipBytes: 1300 * KB });
    expect(errors).toEqual([]);
  });

  it('fails when the combined total is over budget even if the entry is fine', () => {
    const report = cleanReport({
      chunkGzipBytes: {
        'index-abc.js': 400 * KB,
        'vendor-def.js': 200 * KB,
        'extra-ghi.js': 200 * KB,
      },
    });
    const errors = evaluateBundleBudget(report, budget);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('Total JavaScript');
  });

  it('reports every violation when several budgets blow at once', () => {
    const report = cleanReport({
      chunkGzipBytes: {
        'index-abc.js': 500 * KB,
        'vendor-def.js': 300 * KB,
      },
    });
    const errors = evaluateBundleBudget(report, budget);
    expect(errors).toHaveLength(3);
    expect(errors.join('\n')).toContain('Entry chunk');
    expect(errors.join('\n')).toContain('Boot-critical');
    expect(errors.join('\n')).toContain('Total JavaScript');
  });

  it('fails when a forbidden source directory re-enters the entry chunk', () => {
    const report = cleanReport({
      entrySources: [
        'src/main.tsx',
        'src/lib/automation/recipe/recipes.ts',
        'src/ui/panels/PropertiesPanel.tsx',
      ],
    });
    const errors = evaluateBundleBudget(report, budget);
    expect(errors).toHaveLength(2);
    expect(errors[0]).toContain('src/lib/automation/');
    expect(errors[0]).toContain('recipes.ts');
    expect(errors[1]).toContain('src/ui/panels/');
  });

  it('fails loudly when the entry sourcemap is missing instead of skipping the shape guard', () => {
    const report = cleanReport({ entrySources: [] });
    const errors = evaluateBundleBudget(report, budget);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('shape guard');
  });

  it('flags a missing entry chunk rather than silently passing', () => {
    const report = cleanReport({
      entryChunk: 'index-missing.js',
      chunkGzipBytes: { 'vendor-def.js': 200 * KB },
      bootChunks: ['index-missing.js', 'vendor-def.js'],
    });
    const errors = evaluateBundleBudget(report, budget);
    expect(errors.join('\n')).toContain('missing');
  });

  it('flags an empty assets directory', () => {
    const report = cleanReport({ chunkGzipBytes: {}, bootChunks: [] });
    const errors = evaluateBundleBudget(report, budget);
    expect(errors.join('\n')).toContain('No JavaScript chunks');
  });

  it('keeps the shipped budgets above the measured baseline', () => {
    // IMP13 Lane D baseline: entry 269.05 kB, boot 455.46 kB, total 953.51 kB
    // gzip. Guard against someone tightening the constants below the real
    // build (which would red-CI main).
    expect(ENTRY_GZIP_BUDGET_BYTES).toBeGreaterThan(270 * KB);
    expect(BOOT_GZIP_BUDGET_BYTES).toBeGreaterThan(456 * KB);
    expect(TOTAL_JS_GZIP_BUDGET_BYTES).toBeGreaterThan(954 * KB);
    // And the split-era fence directions hold: entry tighter than the 420 kB
    // monolith fence, with the shape guard's prefixes still in force.
    expect(ENTRY_GZIP_BUDGET_BYTES).toBeLessThan(420 * KB);
    expect(ENTRY_FORBIDDEN_SOURCE_PREFIXES.length).toBeGreaterThan(0);
  });
});
