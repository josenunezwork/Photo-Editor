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

describe('check strip group line copy', () => {
  it('names the count and the decision, and counts what it skipped', () => {
    expect(COPY.groupOriginal(37)).toBe('Use Original for all 37 like this');
    expect(COPY.groupLeftOut(37)).toBe('Leave Out all 37');
    expect(COPY.groupDecided(34, 'original', 3)).toBe('34 set to Use Original · 3 could not be decided here. Press U to undo.');
    expect(COPY.groupDecided(37, 'left-out', 0)).toBe('37 set to Leave Out. Press U to undo.');
    expect(COPY.groupUndone(2, 1)).toBe('2 photos need a check again. 1 photo decided again since was left as it is.');
    expect(COPY.groupUndone(1, 2)).toBe('1 photo needs a check again. 2 photos decided again since were left as they are.');
  });
});
