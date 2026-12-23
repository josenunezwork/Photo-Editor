import { describe, expect, it } from 'vitest';

import { listFiles } from '../gate.mjs';
import { RELATED_FILE_LIMIT, planRelatedTests } from './relatedTests.mjs';

describe('the related tests of a push', () => {
  const files = [...listFiles(process.cwd(), 'src'), ...listFiles(process.cwd(), 'scripts'), ...listFiles(process.cwd(), 'tests')];

  it('runs the tests that import a changed module, in the editor and in the pipelines', () => {
    expect(planRelatedTests({ changed: ['src/lib/automation/generalImage/colorRegionQuery.ts'], files }).selected)
      .toContain('src/lib/automation/generalImage/colorRegionQuery.test.ts');
    expect(planRelatedTests({ changed: ['scripts/catalogue/batchSupervisor.ts'], files }).selected)
      .toContain('scripts/catalogue/batchSupervisor.test.ts');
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
