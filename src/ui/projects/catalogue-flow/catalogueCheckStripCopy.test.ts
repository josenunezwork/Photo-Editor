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

describe('catalogueCheckAdvice: click-the-product line', () => {
  it('is distinct from the plain line for every reason and names the full review', () => {
    for (const kind of kinds) {
      const plain = catalogueCheckAdvice(kind, true);
      const click = catalogueCheckAdvice(kind, true, true);
      expect(click).not.toBe(plain);
      expect(click).toContain('click the product');
      expect(click).not.toMatch(/editor|set aside/i);
    }
  });
  it('keeps one-argument callers unchanged and words the person flag as a possibility', () => {
    expect(catalogueCheckAdvice('person-or-animal', false)).toMatch(/^This may show a person or animal\./);
    expect(catalogueCheckAdvice('person-or-animal', false, false)).toBe(catalogueCheckAdvice('person-or-animal', false));
    expect(new Set(kinds.map(kind => catalogueCheckAdvice(kind, false))).size).toBeGreaterThan(5);
  });
});
