import { describe, expect, it } from 'vitest';
import { ASK_MORE_MOODS, ASK_STARTERS } from './askCopy';
import { askRequestParts, askRequestPartStarter, wordingsOfLatest } from './askRequestParts';

describe('askRequestParts', () => {
  it.each([
    ['warm golden hour glow with a soft vignette', ['warm golden hour glow', 'a soft vignette']],
    ['Please make it brighter, add grain and a vignette.', ['make it brighter', 'add grain', 'a vignette']],
    ['black and white with a vignette', ['black and white', 'a vignette']],
  ])('splits %s into its changes', (words, parts) => {
    expect(askRequestParts(words)).toEqual(parts);
  });

  it.each(['make it warmer', 'black and white', 'golden hour', '', 'a, b, c, d, e'])('leaves a single change (or too many) alone: %s', words => {
    expect(askRequestParts(words)).toBeNull();
  });

  it('matches a part to the on-device starting point it names, longest label first, and nothing unrelated', () => {
    const starters = [...ASK_STARTERS, ...ASK_MORE_MOODS];
    expect(askRequestPartStarter('warm golden hour glow', starters)?.id).toBe('golden-hour');
    expect(askRequestPartStarter('a soft vignette', starters)?.id).toBe('vignette');
    expect(askRequestPartStarter('a dreamy haze', starters)).toBeNull();
  });

  it('asks about the latest message only, not a clause an earlier turn left open', () => {
    const open = ['sharpen the label', 'more contrast only on the product'];
    expect(wordingsOfLatest(open, 'More contrast, only on the product.')).toEqual(['more contrast only on the product']);
    expect(wordingsOfLatest(open, 'warmer')).toEqual([]);
    expect(wordingsOfLatest(open, '')).toEqual(open);
  });
});
