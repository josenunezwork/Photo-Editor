import { describe, expect, it } from 'vitest';
import { listBackgroundColourWords, resolveBackgroundColourName } from '@/lib/selection/subjectBackgroundColours';
import {
  describeColorFillLabelV1,
  describeRequestedFillV1,
  readBackgroundReplacementRequestV1,
  readFloorShadowRequestV1,
  readProductFramingRequestV1,
} from './backgroundReplacement';

describe('backgroundReplacement', () => {
  it.each([
    ['make the background white', 'solid', [255, 255, 255], 'White', true],
    ['pure white background', 'solid', [255, 255, 255], 'White', true],
    ['plain background', 'solid', [255, 255, 255], 'White', true],
    ['clean studio background', 'solid', [255, 255, 255], 'White', true],
    ['make the background black', 'solid', [0, 0, 0], 'Black', false],
    ['make the background grey', 'solid', [158, 162, 168], 'Gray', false],
    ['light grey background', 'solid', [226, 228, 231], 'Light gray', false],
    ['make the background gray', 'solid', [158, 162, 168], 'Gray', false],
    ['light gray background', 'solid', [226, 228, 231], 'Light gray', false],
    ['make the background blue', 'solid', [45, 114, 210], 'Blue', false],
    ['put the product on a pastel pink background', 'solid', [245, 195, 216], 'Pastel pink', false],
    ['make the background transparent', 'transparent', [0, 0, 0], 'Transparent', false],
    ['transparent background', 'transparent', [0, 0, 0], 'Transparent', false],
    ['remove the background', 'transparent', [0, 0, 0], 'Transparent', false],
  ] as const)('parses "%s" cleanly', (wording, kind, rgb, label, isWhiteStudio) => {
    const parsed = readBackgroundReplacementRequestV1(wording);
    expect(parsed).toEqual({ kind, rgb, label, isWhiteStudio });
  });

  it('leaves gentle whiten/clean-up, blur, and black-and-white desaturation requests untouched', () => {
    for (const wording of [
      'make the background whiter',
      'clean up the background',
      'make the background black and white',
      'blur the background',
      'brighter background',
    ]) {
      expect(readBackgroundReplacementRequestV1(wording)).toBeNull();
    }
    expect(describeColorFillLabelV1(255, 255, 255, 0)).toBe('White');
    expect(describeColorFillLabelV1(226, 228, 231, 0)).toBe('Light gray');
    expect(describeColorFillLabelV1(0, 0, 0, 1000)).toBe('Transparent');
  });

  // Every word and shade the request parser accepts, so a new colour word is covered without editing this list.
  const colourWords = listBackgroundColourWords();
  const shades = ['light', 'pale', 'pastel', 'soft', 'dark', 'deep'].flatMap(shade => colourWords.map(word => `${shade} ${word}`))
    .filter(words => resolveBackgroundColourName(words) !== null);

  it('covers the words people use', () => {
    expect(colourWords).toEqual(expect.arrayContaining(['white', 'grey', 'navy', 'sky blue', 'pink', 'beige']));
    expect(shades).toEqual(expect.arrayContaining(['light pink', 'light blue', 'pale yellow', 'dark green', 'deep red']));
  });

  it.each([...new Set([...colourWords, ...shades])])('names the background as the person did: %s', words => {
    const { rgb, label, isWhiteStudio } = resolveBackgroundColourName(words)!;
    const expected = isWhiteStudio ? 'white' : words;
    expect(describeRequestedFillV1(`make the background ${words}`, ...rgb, 0).toLowerCase()).toBe(expected);
    // Without the words (an earlier request, a saved chip) the colour itself still gets a name that means the same colour.
    expect(describeColorFillLabelV1(rgb[0], rgb[1], rgb[2], 0)).toBe(label.replace('Pastel', 'Light'));
  });

  it('names the colour on the photo when the words name another one or none', () => {
    expect(describeRequestedFillV1('make the background blue', 245, 195, 216, 0)).toBe('Light pink');
    expect(describeRequestedFillV1('a bit more', 245, 195, 216, 0)).toBe('Light pink');
    expect(describeRequestedFillV1('put the mug on a pale pink background', 245, 195, 216, 0)).toBe('Pale pink');
    expect(describeRequestedFillV1('remove the background', 0, 0, 0, 1000)).toBe('Transparent');
  });

  it.each([[[240, 240, 240], 'Light gray'], [[236, 236, 236], 'Light gray'], [[90, 90, 92], 'Gray'], [[252, 252, 252], 'White'],
    [[244, 190, 212], 'Light pink'], [[20, 90, 50], 'Dark green']] as const)('gives %j the plain name %s', (rgb, label) => {
    expect(describeColorFillLabelV1(rgb[0], rgb[1], rgb[2], 0)).toBe(label);
  });

  it('parses product framing, square extension, and grounded floor shadow requests', () => {
    expect(readProductFramingRequestV1('centre the product with an even margin')).toEqual({ kind: 'frame-subject', marginPermille: 75, square: 0 });
    expect(readProductFramingRequestV1('center the subject with even margins')).toEqual({ kind: 'frame-subject', marginPermille: 75, square: 0 });
    expect(readProductFramingRequestV1('product fills 80% of the frame')).toEqual({ kind: 'frame-subject', marginPermille: 100, square: 0 });
    expect(readProductFramingRequestV1('extend to square')).toEqual({ kind: 'frame-subject', marginPermille: 75, square: 1 });
    expect(readProductFramingRequestV1('pad to square')).toEqual({ kind: 'frame-subject', marginPermille: 75, square: 1 });
    expect(readProductFramingRequestV1('fit in a square')).toEqual({ kind: 'frame-subject', marginPermille: 75, square: 1 });
    expect(readProductFramingRequestV1('crop to square')).toBeNull();

    expect(readFloorShadowRequestV1('add a soft floor shadow')).toEqual({ kind: 'floor-shadow', strengthPermille: 500 });
    expect(readFloorShadowRequestV1('add a subtle contact shadow')).toEqual({ kind: 'floor-shadow', strengthPermille: 300 });
    expect(readFloorShadowRequestV1('add a strong ground shadow')).toEqual({ kind: 'floor-shadow', strengthPermille: 750 });
    expect(readFloorShadowRequestV1('cast a dramatic sunset shadow across the wall')).toBeNull();
    expect(readFloorShadowRequestV1('lift the shadows')).toBeNull();
  });
});
