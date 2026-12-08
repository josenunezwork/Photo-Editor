import { describe, expect, it } from 'vitest';
import { PROJECT_METHOD_NEED_CHECK_GROUPS } from '@/ui/projects/project-methods-lazy/projectMethodsCopy';
import type { ProjectMethodNeedCheckGroupKind } from '@/ui/projects/project-methods-lazy/projectMethodNeedCheckModel';
import { CATALOGUE_CHECK_STRIP_COPY as COPY, catalogueCheckAdvice } from './catalogueCheckStripCopy';

const kinds = [...Object.keys(PROJECT_METHOD_NEED_CHECK_GROUPS), 'storage-full'] as ProjectMethodNeedCheckGroupKind[];

describe('catalogueCheckAdvice: one true line per check reason', () => {
  it.each(kinds)('%s names only what the strip offers', kind => {
    for (const askOffered of [true, false]) {
      const line = catalogueCheckAdvice(kind, askOffered);
      expect(line.length).toBeGreaterThan(10);
      // The strip has no editor button, and Review's "select in the project to set aside" has no counterpart here.
      expect(line).not.toMatch(/editor|select in the project|set aside/i);
      if (!askOffered) expect(line).not.toContain(COPY.ask);
    }
  });
});
