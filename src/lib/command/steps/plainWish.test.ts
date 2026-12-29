import { describe, expect, it } from 'vitest';
import { readCreativeAssignmentCompoundStepsV1 } from '@/lib/automation/agent/creativePartner/compoundSteps';
import { sayNextPlainly } from './plainFollowUp';
import { readPlacedWish, sayPlainly } from './plainWish';

describe('sayPlainly', () => {
  it('takes a wish out of its reasons and keeps its place', () => {
    expect(sayPlainly("the chair's kinda dark and dull, can you bump the brightness up a little")).toBe('make the chair a little brighter');
    expect(sayPlainly('Sofa could use a bit more pop, push it up maybe twenty percent')).toBe('more pop at: the sofa');
  });

  it('never changes the whole photo for a thing named after other words, nor takes a dark color for less light', () => {
    expect(sayPlainly('wait one more thing the hay looks a bit too bright can u tone that down')).toBe('make the hay darker');
    expect(sayPlainly('Make it dark green and keep the cloth shine, the pink sheen should go but the silk gloss has to stay')).toBeNull();
  });

  it('never drops a named place', () => {
    expect(readPlacedWish('more pop at: the sofa')).toMatchObject({ say: 'more pop', place: 'the sofa' });
  });

  it('never drops a look asked for after another wish, and still takes a sunrise for the reason of it', () => {
    for (const look of ['like a painting', 'like a cartoon', 'like she is on a beach', 'vintage']) expect(sayPlainly(`warmer and make it look ${look}`)).toBeNull();
    expect(sayPlainly('way warmer, make it look like a sunrise')).toBe('much warmer');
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

describe('a limit', () => {
  // What Ask does with the words as they are typed: the steps, the part left out, and what is named as not held.
  const limited = (words: string) => readCreativeAssignmentCompoundStepsV1(sayPlainly(words) ?? words);

  it('is never lost without a word, however it is said', () => {
    for (const words of ['cooler but the background should stay the same', 'cooler but leave the white background as it is', 'cooler everywhere but the background', 'cooler, not the background'])
      expect(limited(words), words).toMatchObject({ steps: ['cooler'], exclusion: { target: 'subject' } });
    expect(limited('warmer, but the shirt has to stay white').steps).toEqual(['warmer', 'keep the shirt as it is']);
    expect(limited('make the background white and keep the shadow').steps).toEqual(['make the background white', 'keep the shadow']);
  });

  it('on how far a wish may go makes it a small one', () => {
    for (const words of ['sharper but not crunchy', "sharpen it but don't overdo it", 'sharper, nothing crazy']) expect(sayPlainly(words), words).toBe('a little sharper');
  });

  it('said first leaves the wish after it, and alone asks for nothing', () => {
    expect(sayPlainly('dont remove the shadow just make it softer')).toBe('make the shadow softer');
    expect(sayPlainly('dont crop it just make it smaller')).toBe('make it smaller');
    expect(sayPlainly('white background without shadow')).toBe('white background');
    for (const words of ["don't crop it", 'do not make it brighter', "don't touch the bottle", 'no', 'no thanks']) expect(sayPlainly(words), words).toBeNull();
  });
});

describe('readPlacedWish', () => {
  it('finds a place, and none in two changes', () => {
    expect(readPlacedWish('make the napkin on the right warmer')).toEqual({ say: 'warmer', place: 'the napkin on the right' });
    for (const words of ['make it warmer and sharper', 'make the napkin warmer and brighter', 'make it a bit warmer but darker']) expect(readPlacedWish(words)).toBeNull();
  });
});

describe('what Ask\'s own readers hear', () => {
  it.each(['darken it but not the background', 'more contrast but keep the background as it is', 'make it warmer, but keep the label readable', 'undo the warmth and make it brighter', 'undo the warmth, now sepia', 'undo darkness, film grain, warmth', 'go back to the first one', 'the bag is the product, put it on white instead', 'brighter on the right and a bit warmer overall'])('leaves "%s" to them', words => {
    expect(sayPlainly(words)).toBeNull();
    expect(sayNextPlainly(words, 'make it warmer')).toBeNull();
  });
});

describe('sayNextPlainly', () => {
  it.each(['add a red hat on her head', 'Remove the blue logo in the bottom-right corner', 'can you make the color of the chair green?', 'I do not want a white background', 'make the background a lighter gray', 'crop to square and remove the background', 'color the small, old wooden stool deep walnut brown'])('never paints the background, or takes it back, for "%s"', words => {
    expect(sayNextPlainly(words, 'make the background white')).toBeNull();
  });

  it('takes another color for the background, and no other wish with it', () => {
    expect(sayNextPlainly('no, not white, more like a soft cream please', 'make the background white')).toBe('make the background cream');
    for (const words of ['black and white and crop it square', 'do not make it black and white', 'make the uploaded logo bigger']) expect(sayNextPlainly(words, 'make it warmer')).toBeNull();
  });

  it('keeps to the side that is wrong now', () => {
    expect(sayNextPlainly('no, now the left side is too dark, make only that one lighter.', 'make the edges look a little worn')).toBe('brighter at: the left side');
  });

  it('leaves an undo that keeps one step to the reader of steps', () => {
    expect(sayNextPlainly('undo that but keep the crop', 'crop it square and make it warmer')).toBeNull();
  });
});
