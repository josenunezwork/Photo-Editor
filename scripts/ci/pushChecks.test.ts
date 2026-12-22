import { describe, expect, it } from 'vitest';

import { listFiles } from '../gate.mjs';
import { comparisonBase, needsHostedDatabase } from './pushScope.mjs';
import { RELATED_FILE_LIMIT, planRelatedTests } from './relatedTests.mjs';

const GREEN = 'a'.repeat(40);
const BEFORE = 'b'.repeat(40);

describe('the range of a push', () => {
  it('starts at the last green run, so pushes that failed or were dropped stay in it', () => {
    expect(comparisonBase({ lastGreen: GREEN, before: BEFORE, isAncestor: () => true })).toBe(GREEN);
  });

  it('starts at the commit before the push when no green run is in this history', () => {
    expect(comparisonBase({ lastGreen: null, before: BEFORE, isAncestor: () => true })).toBe(BEFORE);
    expect(comparisonBase({ lastGreen: GREEN, before: BEFORE, isAncestor: sha => sha !== GREEN })).toBe(BEFORE);
  });

  it('stops instead of comparing with nothing', () => {
    // A new branch reports forty zeros; anything else that is not a commit id must not reach a command line.
    for (const before of [undefined, '', '0'.repeat(40), 'main; true']) {
      expect(() => comparisonBase({ lastGreen: null, before, isAncestor: () => true })).toThrow(/No commit to compare/u);
    }
  });

  it('runs the hosted database for its own files, the packages and the workflows only', () => {
    for (const file of ['supabase/migrations/1.sql', 'package-lock.json', '.github/workflows/hosted-database.yml', 'scripts/ci/pushScope.mjs']) {
      expect(needsHostedDatabase([file]), file).toBe(true);
    }
    expect(needsHostedDatabase(['src/App.tsx', 'docs/supabase/x.md'])).toBe(false);
  });
});

describe('the related tests of a push', () => {
  const files = [...listFiles(process.cwd(), 'src'), ...listFiles(process.cwd(), 'scripts'), ...listFiles(process.cwd(), 'tests')];

  it('runs the mandatory guards even when nothing related changed', () => {
    const { selected, notes } = planRelatedTests({ changed: ['docs/DEPLOYMENT.md'], files });
    expect(selected).toContain('scripts/chunk-policy.test.ts');
    // Two shards need two files at least; the guards alone keep every shard filled.
    expect(selected.length).toBeGreaterThan(20);
    expect(notes).toEqual([]);
  });

  it('runs the tests that import a changed module, in the editor and in the pipelines', () => {
    expect(planRelatedTests({ changed: ['src/lib/automation/generalImage/colorRegionQuery.ts'], files }).selected)
      .toContain('src/lib/automation/generalImage/colorRegionQuery.test.ts');
    expect(planRelatedTests({ changed: ['scripts/catalogue/batchSupervisor.ts'], files }).selected)
      .toContain('scripts/catalogue/batchSupervisor.disconnect.test.ts');
  });

  it('says so when only a full run covers the change', () => {
    expect(planRelatedTests({ changed: ['package-lock.json'], files }).notes.join()).toContain('only the next full CI run');
  });

  it('keeps every changed test when a large change is capped', () => {
    const changed = files.filter(file => file.startsWith('src/ui/layout/')).slice(0, 200);
    const { selected } = planRelatedTests({ changed, files });
    for (const file of changed.filter(file => /\.test\.tsx?$/.test(file))) expect(selected).toContain(file);
    expect(RELATED_FILE_LIMIT).toBeLessThanOrEqual(300);
  });
});
