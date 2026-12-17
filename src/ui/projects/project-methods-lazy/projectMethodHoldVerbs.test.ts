import { expect, it } from 'vitest';
import { CATALOGUE_CHECK_STRIP_COPY as STRIP } from '@/ui/projects/catalogue-flow/catalogueCheckStripCopy';
import { PROJECT_METHOD_FIX_COPY as FIX } from './projectMethodFixCopy';
import { PROJECT_METHOD_GROUP_DECISION_COPY as GROUP } from './projectMethodGroupDecisionCopy';
import { PROJECT_METHODS_COPY } from './projectMethodsCopy';

// One decision on a held photo has one name on the check strip, in Review's Fix menu and on the group row.
it('names the Ask decision with one string on all three screens', () => {
  expect(STRIP.ask).toBe('Fix with Ask');
  expect(FIX.ask).toBe(STRIP.ask);
  expect(PROJECT_METHODS_COPY.openInAsk).toBe(STRIP.ask);
});

it('names the single-photo original and leave-out the same on the strip and the Fix menu', () => {
  expect(STRIP.original).toBe(FIX.original);
  expect(STRIP.leftOut).toBe(FIX.leftOut);
});

it.each([1, 2, 37])('words the strip group buttons as Review does for %i photos', count => {
  expect(STRIP.groupOriginal(count)).toBe(GROUP.original(count));
  expect(STRIP.groupLeftOut(count)).toBe(GROUP.omit(count));
});

it('confirms a group decision with the words its button carries', () => {
  const originalWords = GROUP.original(3).replace(/ \(3\)$/, '');
  const omitWords = GROUP.omit(3).replace(/ \(3\)$/, '');
  expect(STRIP.groupOriginal(3)).toContain(originalWords);
  expect(STRIP.groupLeftOut(3)).toContain(omitWords);
  expect(STRIP.groupDecided(3, 'original', 0)).toContain(originalWords);
  expect(STRIP.groupDecided(3, 'left-out', 0)).toContain(omitWords);
});
