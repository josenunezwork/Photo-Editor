import { describe, expect, it } from 'vitest';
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
});

describe('sayNextPlainly', () => {
  it('leaves an undo that keeps one step to the reader of steps', () => {
    expect(sayNextPlainly('undo that but keep the crop', 'crop it square and make it warmer')).toBeNull();
  });
});
