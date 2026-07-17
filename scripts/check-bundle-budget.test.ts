import { describe, expect, it } from 'vitest';

import {
  type BundleBudget,
  type BundleReport,
  ENTRY_GZIP_BUDGET_BYTES,
  TOTAL_JS_GZIP_BUDGET_BYTES,
  evaluateBundleBudget,
} from './check-bundle-budget';

const KB = 1000;

const budget: BundleBudget = {
  entryGzipBytes: 420 * KB,
  totalGzipBytes: 720 * KB,
};

describe('evaluateBundleBudget', () => {
  it('passes when the entry and total are under budget', () => {
    const report: BundleReport = {
      entryChunk: 'index-abc.js',
      chunkGzipBytes: {
        'index-abc.js': 383 * KB,
        'vendor-def.js': 200 * KB,
      },
    };
    expect(evaluateBundleBudget(report, budget)).toEqual([]);
  });

  it('passes when both metrics sit exactly at the budget', () => {
    const report: BundleReport = {
      entryChunk: 'index-abc.js',
      chunkGzipBytes: {
        'index-abc.js': 420 * KB,
        'vendor-def.js': 300 * KB,
      },
    };
    // 420 kB entry == entry budget; 720 kB total == total budget. Boundary is inclusive.
    expect(evaluateBundleBudget(report, budget)).toEqual([]);
  });

  it('fails when the entry chunk is over budget', () => {
    const report: BundleReport = {
      entryChunk: 'index-abc.js',
      chunkGzipBytes: {
        'index-abc.js': 421 * KB,
      },
    };
    const errors = evaluateBundleBudget(report, budget);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('Entry chunk');
    expect(errors[0]).toContain('over');
  });

  it('fails when the combined total is over budget even if the entry is fine', () => {
    const report: BundleReport = {
      entryChunk: 'index-abc.js',
      chunkGzipBytes: {
        'index-abc.js': 400 * KB,
        'vendor-def.js': 200 * KB,
        'extra-ghi.js': 200 * KB,
      },
    };
    const errors = evaluateBundleBudget(report, budget);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('Total JavaScript');
  });

  it('reports both violations when entry and total both blow past budget', () => {
    const report: BundleReport = {
      entryChunk: 'index-abc.js',
      chunkGzipBytes: {
        'index-abc.js': 500 * KB,
        'vendor-def.js': 300 * KB,
      },
    };
    const errors = evaluateBundleBudget(report, budget);
    expect(errors).toHaveLength(2);
    expect(errors.join('\n')).toContain('Entry chunk');
    expect(errors.join('\n')).toContain('Total JavaScript');
  });

  it('flags a missing entry chunk rather than silently passing', () => {
    const report: BundleReport = {
      entryChunk: 'index-missing.js',
      chunkGzipBytes: {
        'vendor-def.js': 200 * KB,
      },
    };
    const errors = evaluateBundleBudget(report, budget);
    expect(errors.join('\n')).toContain('missing');
  });

  it('flags an empty assets directory', () => {
    const report: BundleReport = { entryChunk: 'index-abc.js', chunkGzipBytes: {} };
    const errors = evaluateBundleBudget(report, budget);
    expect(errors.join('\n')).toContain('No JavaScript chunks');
  });

  it('keeps the shipped budgets above the measured baseline', () => {
    // Baseline: entry 383.52 kB, total 657.17 kB gzip. Guard against someone
    // tightening the constants below today's real build (which would red-CI main).
    expect(ENTRY_GZIP_BUDGET_BYTES).toBeGreaterThan(384 * KB);
    expect(TOTAL_JS_GZIP_BUDGET_BYTES).toBeGreaterThan(658 * KB);
  });
});
