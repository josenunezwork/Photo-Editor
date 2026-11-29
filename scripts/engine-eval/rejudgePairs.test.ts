import { describe, expect, it } from 'vitest';
import { parsePairSpecs, rubricPreference } from './rejudgePairs';

const spec = { id: 'test', left: '/dev/arm-1', right: '/dev/arm-2', leftKey: 'T5-mailbox__r3', rightKey: 'T5-mailbox__r4' };

describe('archived pairwise replay', () => {
  it('defaults to three repeats on the specified receipts', () => {
    expect(parsePairSpecs([spec])).toEqual([{ ...spec, repeats: 3, overviewControl: false }]);
  });

  it.each([
    [{ leftKey: '../heldout' }],
    [{ id: '../output' }],
    [{ repeats: 0 }],
    [{ overviewControl: 'true' }],
    [{ focus: { x: 0, y: 0, width: -1, height: 1 } }],
  ])('rejects invalid pair metadata %o', change => {
    expect(() => parsePairSpecs([{ ...spec, ...change }])).toThrow();
  });

  it('rejects duplicated result keys', () => {
    expect(() => parsePairSpecs([spec, spec])).toThrow();
  });

  it('keeps an unresolved rubric distinct from a tied, scoreable rubric', () => {
    expect(rubricPreference({ passed: 2 }, null)).toBeNull();
    expect(rubricPreference({ passed: 2 }, { passed: 2 })).toBe('tie');
    expect(rubricPreference({ passed: 2 }, { passed: 3 })).toBe('right');
  });
});
