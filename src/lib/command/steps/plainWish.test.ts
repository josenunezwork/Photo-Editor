import { describe, expect, it } from 'vitest';
import { readCreativeAssignmentCompoundStepsV1 } from '@/lib/automation/agent/creativePartner/compoundSteps';
import { sayNextPlainly } from './plainFollowUp';
import { readPlacedWish, sayPlainly } from './plainWish';

describe('sayPlainly', () => {
  it('takes a wish out of its reasons and keeps its place', () => {
    expect(sayPlainly("the chair's kinda dark and dull, can you bump the brightness up a little")).toBe('make the chair a little brighter');
    expect(sayPlainly('Sofa could use a bit more pop, push it up maybe twenty percent')).toBe('more pop at: the sofa');
  });

  it('never drops a named place', () => {
    expect(readPlacedWish('more pop at: the sofa')).toMatchObject({ say: 'more pop', place: 'the sofa' });
  });

  it('takes a share of the whole photo as a figure, not as a place', () => {
    expect(sayPlainly('make the whole picture a third brighter')).toBe('brightness +33%');
    expect(readPlacedWish('make the whole picture a third brighter')).toBeNull();
    expect(readPlacedWish('make the left half brighter')).toMatchObject({ place: 'the left half' });
  });

  it('keeps the side in the name of a thing to mark', () => {
    const wish = sayPlainly('the napkin on the right looks so gray and cold to me, warm it up a lot please')!;
    expect(readCreativeAssignmentCompoundStepsV1(wish)).toEqual({ steps: ['much warmer at: the napkin on the right'], unboundProtection: null });
  });
});

describe('sayNextPlainly', () => {
  it('leaves an undo that keeps one step to the reader of steps', () => {
    expect(sayNextPlainly('undo that but keep the crop', 'crop it square and make it warmer')).toBeNull();
  });
});
