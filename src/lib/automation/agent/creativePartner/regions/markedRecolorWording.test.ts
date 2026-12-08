import { describe, expect, it } from 'vitest';
import { readSubjectBackgroundRequest } from './subjectBackgroundRequest';
import { readMarkedSubjectRecolorWordingV1 } from './subjectRecolor';

type Route = 'recolour' | 'tweak' | 'background';

/** The reading the canvas host makes while an object is marked (creativePartnerCanvasHost, before its subject targets). */
function markedRoute(words: string): Route {
  const marked = readSubjectBackgroundRequest(words, 'local') === null ? readMarkedSubjectRecolorWordingV1(words) : null;
  const reading = readSubjectBackgroundRequest(marked ?? words, 'local');
  if (reading?.some(request => request.recolor)) return 'recolour';
  if (reading?.some(request => request.target === 'background')) return 'background';
  return 'tweak';
}

const TABLE: readonly (readonly [string, Route, string?])[] = [
  ['make this blue', 'recolour', 'blue'],
  ['make it green', 'recolour', 'green'],
  ['Make it green.', 'recolour', 'green'],
  ['turn it green', 'recolour', 'green'],
  ['change it to green', 'recolour', 'green'],
  ['change it into green', 'recolour', 'green'],
  ['paint it green', 'recolour', 'green'],
  ['colour it orange', 'recolour', 'orange'],
  ['recolour it green', 'recolour', 'green'],
  ['make these white', 'recolour', 'white'],
  ['make them blue', 'recolour', 'blue'],
  ['turn these navy', 'recolour', 'navy'],
  ['paint them red', 'recolour', 'red'],
  ['make both of them red', 'recolour', 'red'],
  ['make it dark green', 'recolour', 'dark green'],
  ['green', 'recolour', 'green'],
  ['Green please', 'recolour', 'green'],
  ['in green', 'recolour', 'green'],
  ['I want it green', 'recolour', 'green'],
  ["I'd like them red", 'recolour', 'red'],
  ['can you make it green?', 'recolour', 'green'],
  ['a bit more green', 'tweak'],
  ['make it a bit more green', 'tweak'],
  ['more green', 'tweak'],
  ['make it greener', 'tweak'],
  ['less red', 'tweak'],
  ['warmer', 'tweak'],
  ['make it warmer', 'tweak'],
  ['make it brighter', 'tweak'],
  ['make it black and white', 'tweak'],
  ['make it pop', 'tweak'],
  ['make it transparent', 'tweak'],
  ['make the background green', 'background'],
  ['turn the background white', 'background'],
];

describe('colour words with an object marked', () => {
  it.each(TABLE.map(([words, route, colour]): [string, Route, string] => [words, route, colour ?? '']))('%j takes the %s route', (words, route, colour) => {
    expect(markedRoute(words)).toBe(route);
    if (colour) {
      const marked = readMarkedSubjectRecolorWordingV1(words) ?? words;
      expect(readSubjectBackgroundRequest(marked, 'local')?.[0]?.recolor?.destinationText).toBe(colour);
    }
  });

  it('reads the pronoun phrasings as an object recolour only because of the mark', () => {
    // The cause: without the marked reading, these were never a recolour, so a mark fell to a tint over the stroke.
    for (const [words, route] of TABLE) {
      if (route !== 'recolour' || /\b(?:this|recolou?r)\b/u.test(words)) continue;
      expect(readSubjectBackgroundRequest(words, 'local')?.some(request => request.recolor) ?? false, words).toBe(false);
    }
  });

  it('never rewrites words that are not a plain colour for the object', () => {
    for (const [words, route] of TABLE) {
      if (route !== 'recolour') expect(readMarkedSubjectRecolorWordingV1(words), words).toBeNull();
    }
    expect(readMarkedSubjectRecolorWordingV1('navy instead')).toBeNull();
    expect(readMarkedSubjectRecolorWordingV1('make it clean')).toBeNull();
  });
});
